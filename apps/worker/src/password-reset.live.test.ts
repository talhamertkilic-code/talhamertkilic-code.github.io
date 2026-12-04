import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { sql } from 'drizzle-orm';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { hashPassword, normaliseResetCode, verifyPassword, type Config } from '@mr/core';
import {
  beginSignIn,
  createDatabase,
  passwordResetCodeFor,
  register,
  requestPasswordReset,
  setNotificationPreference,
  setPassword,
  spendPasswordResetCode,
  type Database,
} from '@mr/db';
import {
  createSmtpSender,
  createSmtpTransport,
  readSinkMessage,
  startSmtpSink,
  type SmtpSink,
} from '@mr/delivery';
import { createPasswordResetHandler } from './handlers/password-reset.js';
import type { Handler, QueueMessage } from './consumer.js';

/**
 * A forgotten password, from the request to signing in with the new one.
 *
 * Every step runs for real except the network: the address is saved the way the
 * panel saves it, the request goes through the database function the API calls,
 * the queue message is the one the database wrote, the handler makes the code
 * and a real SMTP client logs in to a server on 127.0.0.1 and delivers it. The
 * code is then read out of the delivered mail - the only place it exists - and
 * spent the way `POST /sifre/kodla-sifirla` spends it, and the new password is
 * checked against what sign-in reads.
 *
 * The firm lives in a transaction that is rolled back; the queue message goes
 * with it. Nothing leaves the machine and nothing stays in the database.
 */

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');

function databaseUrl(): string | undefined {
  if (process.env['DATABASE_URL']) return process.env['DATABASE_URL'];
  try {
    const line = readFileSync(join(repoRoot, '.env'), 'utf8')
      .split(/\r?\n/)
      .find((l) => l.startsWith('DATABASE_URL='));
    return line?.slice('DATABASE_URL='.length).trim() || undefined;
  } catch {
    return undefined;
  }
}

const url = databaseUrl();
const handles = url ? createDatabase({ ownerUrl: url, max: 1 }) : null;

afterAll(async () => {
  await handles?.close();
});

class Rollback extends Error {}

async function inRolledBackTx(body: (tx: Database) => Promise<void>): Promise<void> {
  if (!handles) return;
  try {
    await handles.owner.transaction(async (tx) => {
      await body(tx as unknown as Database);
      throw new Rollback();
    });
  } catch (error) {
    if (!(error instanceof Rollback)) throw error;
  }
}

const config = { PUBLIC_BASE_URL: 'https://mevzudar.test' } as unknown as Config;
const from = { address: 'bildirim@mevzudar.test', name: 'Mevzudar' };
const login = { user: 'bildirim@mevzudar.test', pass: 'uygulamasifresi' };
const unhandled: Handler = async () => ({ ok: false, permanent: true, error: 'not mine' });

let sink: SmtpSink | null = null;
const transports: { close(): void }[] = [];

afterEach(async () => {
  for (const t of transports.splice(0)) t.close();
  await sink?.close();
  sink = null;
});

describe.skipIf(!handles)('a forgotten password, end to end', () => {
  it('mails a code that resets the password, once, and names nobody in the mail', async () => {
    await inRolledBackTx(async (tx) => {
      sink = await startSmtpSink({ credentials: login });
      const smtpUrl = sink.url(login);
      const transport = createSmtpTransport(smtpUrl);
      transports.push(transport);

      const username = `probe-forgot-${Date.now()}`;
      const oldHash = await hashPassword('eski parola cumlesi burada');
      const recoveryHash = await hashPassword('KURTARMAKODU');
      const firm = await register(tx, { username, passwordHash: oldHash, recoveryCodeHash: recoveryHash, planKey: 'solo' });
      await setNotificationPreference(tx, firm.orgId, firm.userId, { notifyEmail: 'avukat-unuttu@probe.test' });

      // What POST /sifre/kod-iste does.
      expect(await requestPasswordReset(tx, username)).toBe(true);

      const queued = await tx.execute<{ msg_id: number; message: Record<string, unknown> }>(sql`
        select msg_id, message from pgmq.q_notify
         where message->>'job' = 'password-reset-code' and message->>'user_id' = ${firm.userId}
      `);
      expect(queued).toHaveLength(1);
      const job: QueueMessage = {
        msgId: Number(queued[0]!.msg_id),
        readCount: 1,
        enqueuedAt: new Date(),
        payload: queued[0]!.message,
      };

      const handler = createPasswordResetHandler(
        {
          db: tx,
          config,
          log: () => undefined,
          sender: createSmtpSender({ url: smtpUrl, from, transport }),
          from,
        },
        unhandled,
      );
      expect(await handler(job)).toEqual({ ok: true });

      const mine = sink.messages.filter((m) => m.to.includes('avukat-unuttu@probe.test'));
      expect(mine).toHaveLength(1);
      expect(mine[0]?.auth).toEqual(login);
      const read = readSinkMessage(mine[0]?.data ?? '');
      expect(read.subject).toBe('Mevzudar şifre sıfırlama kodunuz');
      expect(read.text).not.toContain(username);
      const shown = /(\d{4}) (\d{4})/.exec(read.text);
      expect(shown).not.toBeNull();
      const code = normaliseResetCode(shown![0]);

      // What POST /sifre/kodla-sifirla does: read, verify, spend, set.
      const holder = await passwordResetCodeFor(tx, username);
      expect(holder?.userId).toBe(firm.userId);
      const wrong = `${(Number(code[0]) + 1) % 10}${code.slice(1)}`;
      expect((await verifyPassword(wrong, holder!.codeHash)).valid).toBe(false);
      expect((await verifyPassword(code, holder!.codeHash)).valid).toBe(true);
      expect(await spendPasswordResetCode(tx, { userId: firm.userId, expectedHash: holder!.codeHash })).toBe(true);
      await setPassword(tx, {
        userId: firm.userId,
        passwordHash: await hashPassword('yeni parola cumlesi burada'),
        reason: 'reset_code_used',
      });

      // Once only.
      expect(await passwordResetCodeFor(tx, username)).toBeNull();

      // Sign-in now accepts the new password and not the old one.
      const candidate = await beginSignIn(tx, username);
      expect((await verifyPassword('yeni parola cumlesi burada', candidate!.passwordHash!)).valid).toBe(true);
      expect((await verifyPassword('eski parola cumlesi burada', candidate!.passwordHash!)).valid).toBe(false);

      // The recovery code was not touched.
      const [user] = await tx.execute<{ recovery_code_hash: string }>(sql`
        select recovery_code_hash from users where id = ${firm.userId}::uuid
      `);
      expect(user?.recovery_code_hash).toBe(recoveryHash);
    });
  });
});
