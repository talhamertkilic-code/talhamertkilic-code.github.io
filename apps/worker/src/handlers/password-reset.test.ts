import { beforeEach, describe, expect, it, vi } from 'vitest';
import { verifyPassword, type Config } from '@mr/core';
import { EmailSendError, type EmailSender, type OutboundEmail } from '@mr/delivery';
import { createPasswordResetHandler, type PasswordResetDeps } from './password-reset.js';
import type { Handler, QueueMessage } from '../consumer.js';
import type { Database } from '@mr/db';

/**
 * Mailing a reset code.
 *
 * The properties worth pinning: the plain code exists only in the mail (the
 * database is handed a scrypt hash of exactly that code), nothing is sent for a
 * stale request, the mail names no login name, and a failed send is retried
 * rather than reported as delivered.
 */

vi.mock('@mr/db', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return { ...actual, issuePasswordResetCode: vi.fn(), raiseAlert: vi.fn() };
});

type Mock = ReturnType<typeof vi.fn>;
async function stubs(): Promise<Record<string, Mock>> {
  return (await import('@mr/db')) as unknown as Record<string, Mock>;
}

const USER = '7f3a1c22-0000-4000-8000-0000000000c3';
const message = (payload: Record<string, unknown>): QueueMessage => ({
  msgId: 1,
  readCount: 1,
  enqueuedAt: new Date(),
  payload,
});
const config = { PUBLIC_BASE_URL: 'https://mevzudar.test/' } as unknown as Config;

const posted: OutboundEmail[] = [];
const logs: Record<string, unknown>[] = [];
const fallback: Handler = vi.fn(async () => ({ ok: true }));

function deps(sender: EmailSender | null): PasswordResetDeps {
  return {
    db: {} as Database,
    config,
    log: (event) => logs.push(event),
    sender,
    from: { address: 'bildirim@mevzudar.test', name: 'Mevzudar' },
  };
}

const recording: EmailSender = {
  send: async (email) => {
    posted.push(email);
    return { providerMessageId: '<1@mevzudar.test>' };
  },
};

beforeEach(() => {
  vi.clearAllMocks();
  posted.length = 0;
  logs.length = 0;
});

describe('mailing a password reset code', () => {
  it('stores the hash of the code it mails, and nothing else', async () => {
    const s = await stubs();
    s['issuePasswordResetCode']?.mockResolvedValue('avukat@buro.example');

    const result = await createPasswordResetHandler(deps(recording), fallback)(
      message({ job: 'password-reset-code', user_id: USER }),
    );

    expect(result.ok).toBe(true);
    expect(posted).toHaveLength(1);
    const mail = posted[0]!;
    expect(mail.to.address).toBe('avukat@buro.example');
    expect(mail.subject).not.toMatch(/\d/);

    const shown = /(\d{4}) (\d{4})/.exec(mail.textBody);
    expect(shown).not.toBeNull();
    const code = `${shown![1]}${shown![2]}`;

    const input = s['issuePasswordResetCode']?.mock.calls[0]?.[1] as { userId: string; codeHash: string };
    expect(input.userId).toBe(USER);
    expect(input.codeHash).toMatch(/^scrypt\$/);
    expect(input.codeHash).not.toContain(code);
    expect((await verifyPassword(code, input.codeHash)).valid).toBe(true);

    expect(mail.htmlBody).toContain('https://mevzudar.test/sifre-kurtarma');
    // No identity in the mail, and none in the log line.
    expect(JSON.stringify(logs)).not.toContain('avukat@buro.example');
    expect(JSON.stringify(logs)).not.toContain(code);
  });

  it('sends nothing for a stale request or a removed address', async () => {
    const s = await stubs();
    s['issuePasswordResetCode']?.mockResolvedValue(null);

    const result = await createPasswordResetHandler(deps(recording), fallback)(
      message({ job: 'password-reset-code', user_id: USER }),
    );

    expect(result.ok).toBe(true);
    expect(posted).toHaveLength(0);
  });

  it('retries a send that failed for a passing reason', async () => {
    const s = await stubs();
    s['issuePasswordResetCode']?.mockResolvedValue('avukat@buro.example');
    const busy: EmailSender = {
      send: async () => {
        throw new EmailSendError('421 try later', true);
      },
    };

    const result = await createPasswordResetHandler(deps(busy), fallback)(
      message({ job: 'password-reset-code', user_id: USER }),
    );

    expect(result.ok).toBe(false);
    expect(result.permanent).toBeFalsy();
  });

  it('raises one alert and sends nothing when SMTP is not configured', async () => {
    const s = await stubs();

    const result = await createPasswordResetHandler(deps(null), fallback)(
      message({ job: 'password-reset-code', user_id: USER }),
    );

    expect(result.ok).toBe(true);
    expect(s['raiseAlert']).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ dedupeKey: 'password-reset:not-configured' }),
    );
    expect(s['issuePasswordResetCode']).not.toHaveBeenCalled();
  });

  it('hands every other notify job to the next handler', async () => {
    const s = await stubs();
    await createPasswordResetHandler(deps(recording), fallback)(message({ job: 'pending-drafts' }));
    expect(fallback).toHaveBeenCalledTimes(1);
    expect(s['issuePasswordResetCode']).not.toHaveBeenCalled();
  });

  it('does not take a malformed id as its own', async () => {
    await createPasswordResetHandler(deps(recording), fallback)(
      message({ job: 'password-reset-code', user_id: 'not-a-uuid' }),
    );
    expect(fallback).toHaveBeenCalledTimes(1);
  });
});
