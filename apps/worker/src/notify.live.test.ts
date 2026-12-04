import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { sql } from 'drizzle-orm';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { DEADLINE_EXTRACTOR_VERSION, extractDeadlines, type Config } from '@mr/core';
import { createDatabase, storeDeadlines, type Database } from '@mr/db';
import {
  createSmtpSender,
  createSmtpTransport,
  readSinkMessage,
  startSmtpSink,
  type SinkMessage,
  type SmtpSink,
} from '@mr/delivery';
import { createNotifyHandler } from './handlers/notify.js';
import type { QueueMessage } from './consumer.js';

/**
 * The lawyer notification, from the database to an SMTP server and back out as
 * a message somebody could read.
 *
 * Every other test of this path replaces one side of it: the handler test fakes
 * the database, the SQL tests stop at a row, and the sender had only met a fake
 * `sendMail`. Here the real queries choose who is due, the real handler renders
 * and sends, the real SMTP client logs in and talks to a server on 127.0.0.1,
 * and the test reads what arrived the way a mail client would. The firm lives
 * in a transaction that is rolled back; nothing leaves the machine and nothing
 * stays in the database.
 *
 * Written 2026-09-22, before a mailbox existed to send from, so that plugging
 * in the Google Workspace credentials is the only step left.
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

let sink: SmtpSink | null = null;
const transports: { close(): void }[] = [];

afterEach(async () => {
  for (const t of transports.splice(0)) t.close();
  await sink?.close();
  sink = null;
});

function handlerFor(tx: Database, smtpUrl: string, now?: () => Date) {
  const transport = createSmtpTransport(smtpUrl);
  transports.push(transport);
  return createNotifyHandler({
    db: tx,
    config,
    log: () => undefined,
    sender: createSmtpSender({ url: smtpUrl, from, transport }),
    from,
    ...(now ? { now } : {}),
  });
}

const job = (name: string): QueueMessage => ({ msgId: 1, readCount: 1, enqueuedAt: new Date(), payload: { job: name } });

interface Firm {
  orgId: string;
  userId: string;
  lawyerEmail: string;
}

/**
 * A Büro firm with one lawyer, and the preferences the membership trigger writes.
 *
 * The address is on `notification_preferences`, not on the user. Since
 * 2026-09-25 `users` holds a username and a password hash and no address at
 * all, so the only address this product has for a member is the one they typed
 * into the notification settings themselves - which is why the helper writes it
 * there and why a firm that skips it is owed nothing.
 */
async function firm(tx: Database, slug: string): Promise<Firm> {
  const org = await tx.execute<{ id: string }>(sql`
    insert into organizations (slug, dpa_accepted_at) values (${slug}, now()) returning id
  `);
  const orgId = String(org[0]?.id);
  await tx.execute(sql`
    insert into subscriptions (org_id, plan_id, status) select ${orgId}::uuid, id, 'active' from plans where key = 'buro'
  `);
  const lawyerEmail = `avukat-${slug}@probe.test`;
  const user = await tx.execute<{ id: string }>(sql`
    insert into users (id, username, password_hash)
    values (gen_random_uuid(), 'u' || substr(md5(${`probe-${slug}`}), 1, 24),
            'scrypt$65536$8$1$cHJvYmUtc2FsdA$cHJvYmUtaGFzaC1ub3QtYS1yZWFsLXBhc3N3b3Jk')
    returning id
  `);
  const userId = String(user[0]?.id);
  await tx.execute(sql`insert into memberships (org_id, user_id, role) values (${orgId}::uuid, ${userId}::uuid, 'lawyer')`);
  await tx.execute(sql`
    update notification_preferences set notify_email = ${lawyerEmail} where user_id = ${userId}::uuid
  `);
  return { orgId, userId, lawyerEmail };
}

let counter = 0;

/** A published instrument and the firm's draft of its summary, created at `createdAt`. */
async function waitingDraft(
  tx: Database,
  orgId: string,
  input: { title: string; urgency: 'critical' | 'normal'; createdAt?: string; body?: string; subject?: string },
): Promise<{ draftId: string; documentId: string }> {
  counter += 1;
  const key = `notify-live-${counter}-${Date.now()}`;
  const source = await tx.execute<{ id: string }>(sql`select id from sources where key = 'resmi-gazete'`);
  const doc = await tx.execute<{ id: string }>(sql`
    insert into documents (source_id, source_url, title, retrieved_via, content_hash, body_text, published_at)
    values (${String(source[0]?.id)}::uuid, ${`https://example.test/${key}`}, ${input.title}, 'structured',
            ${createHash('sha256').update(key).digest('hex')}, ${input.body ?? 'Deneme metni.'}, '2026-09-10T00:00:00+03:00')
    returning id
  `);
  const documentId = String(doc[0]?.id);
  await tx.execute(sql`
    insert into document_tags (document_id, audience, topics, urgency, confidence, classifier_version)
    values (${documentId}::uuid, 'both', array['banking']::text[], ${input.urgency}, 95, 'v1')
  `);
  const summary = await tx.execute<{ id: string }>(sql`
    insert into summaries (document_id, style, audience, prompt_version, model, subject_tr, body_tr)
    values (${documentId}::uuid, 'flash', 'investor', 'v1', 'test', ${input.subject ?? `Özet ${key}`}, 'Özet metni.')
    returning id
  `);
  const draft = await tx.execute<{ id: string }>(sql`
    insert into drafts (org_id, document_id, summary_id, created_at)
    values (${orgId}::uuid, ${documentId}::uuid, ${String(summary[0]?.id)}::uuid,
            coalesce(${input.createdAt ?? null}::timestamptz, now()))
    returning id
  `);
  return { draftId: String(draft[0]?.id), documentId };
}

async function client(tx: Database, orgId: string, draftId: string, email: string): Promise<void> {
  const row = await tx.execute<{ id: string }>(sql`
    insert into recipients (org_id, email, segments, consent_source, unsubscribe_token)
    values (${orgId}::uuid, ${email}, array['investor'], 'web_form', ${`tok-${email}`})
    returning id
  `);
  await tx.execute(sql`
    insert into draft_recipients (org_id, draft_id, recipient_id)
    values (${orgId}::uuid, ${draftId}::uuid, ${String(row[0]?.id)}::uuid)
  `);
}

const to = (address: string) => (m: SinkMessage) => m.to.includes(address);

describe.skipIf(!handles)('the lawyer notification, from the database to an SMTP server', () => {
  it('tells the lawyer what is waiting, once, with counts and public titles and no client', async () => {
    await inRolledBackTx(async (tx) => {
      sink = await startSmtpSink({ credentials: login });
      const f = await firm(tx, `probe-notify-${Date.now()}`);
      await tx.execute(sql`update notification_preferences set cadence = 'immediate' where user_id = ${f.userId}::uuid`);

      const urgent = await waitingDraft(tx, f.orgId, { title: 'Ödeme Hizmetleri Yönetmeliğinde Değişiklik', urgency: 'critical' });
      await waitingDraft(tx, f.orgId, { title: 'Şirketler Hakkında Tebliğ', urgency: 'normal' });
      const clientEmail = `muvekkil-${Date.now()}@probe.test`;
      await client(tx, f.orgId, urgent.draftId, clientEmail);

      const notify = handlerFor(tx, sink.url(login));
      expect(await notify(job('pending-drafts'))).toEqual({ ok: true });

      const mine = sink.messages.filter(to(f.lawyerEmail));
      expect(mine).toHaveLength(1);
      const [message] = mine;
      expect(message?.auth).toEqual(login);
      expect(message?.from).toBe(from.address);

      const read = readSinkMessage(message?.data ?? '');
      expect(read.subject).toBe('Acil: 1 mevzuat değişikliği onayınızı bekliyor');
      expect(read.headers['from']).toBe('Mevzudar <bildirim@mevzudar.test>');
      expect(read.headers['list-unsubscribe']).toBe('<https://mevzudar.test/ayarlar/bildirimler>');
      // A settings page behind sign-in is not a one-click unsubscribe, and
      // saying it is makes Gmail report an unsubscribe that did not happen.
      expect(read.headers['list-unsubscribe-post']).toBeUndefined();
      expect(read.text).toContain('Onayınızı bekleyen 2 mevzuat özeti var');
      expect(read.text).toContain('[ACİL] Ödeme Hizmetleri Yönetmeliğinde Değişiklik (Resmî Gazete) — 1 müvekkil için önerildi');
      expect(read.text).toContain('Şirketler Hakkında Tebliğ');
      expect(read.text).toContain('https://mevzudar.test/panel');
      expect(read.html).toContain('Ödeme Hizmetleri Yönetmeliğinde Değişiklik');

      // The rule the message exists under: a count, never the client.
      expect(message?.data).not.toContain(clientEmail);
      expect(`${read.text}${read.html}`).not.toContain(clientEmail);

      const [pref] = await tx.execute<{ notified: boolean; hash: string | null }>(sql`
        select last_notified_at is not null as notified, last_digest_hash as hash
          from notification_preferences where user_id = ${f.userId}::uuid
      `);
      expect(pref?.notified).toBe(true);
      expect(pref?.hash).toBeTruthy();

      // An hour later, nothing new: nothing sent.
      expect(await notify(job('pending-drafts'))).toEqual({ ok: true });
      expect(sink.messages.filter(to(f.lawyerEmail))).toHaveLength(1);

      // Something new: told again. (A transaction's now() does not move, so the
      // new draft is dated a minute after the last message.)
      await waitingDraft(tx, f.orgId, {
        title: 'Bankacılık Kanunu Uygulama Yönetmeliği',
        urgency: 'normal',
        createdAt: new Date(Date.now() + 60_000).toISOString(),
      });
      await notify(job('pending-drafts'));
      const again = sink.messages.filter(to(f.lawyerEmail));
      expect(again).toHaveLength(2);
      expect(readSinkMessage(again[1]?.data ?? '').text).toContain('Onayınızı bekleyen 3 mevzuat özeti var');
    });
  });

  it('says nothing to a lawyer who turned notifications off', async () => {
    await inRolledBackTx(async (tx) => {
      sink = await startSmtpSink();
      const f = await firm(tx, `probe-notify-off-${Date.now()}`);
      await tx.execute(sql`
        update notification_preferences set cadence = 'off', critical_immediately = false where user_id = ${f.userId}::uuid
      `);
      await waitingDraft(tx, f.orgId, { title: 'Deneme Yönetmeliği', urgency: 'critical' });

      await handlerFor(tx, sink.url())(job('pending-drafts'));
      expect(sink.messages.filter(to(f.lawyerEmail))).toHaveLength(0);
    });
  });

  it('waits for the hour a daily reader chose', async () => {
    await inRolledBackTx(async (tx) => {
      sink = await startSmtpSink();
      const f = await firm(tx, `probe-notify-daily-${Date.now()}`);
      // Daily at the hour it is not in Istanbul right now, and no critical bypass.
      const istanbulHour = Number(
        new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Istanbul', hour: '2-digit', hour12: false }).format(new Date()),
      );
      await tx.execute(sql`
        update notification_preferences
           set cadence = 'daily', daily_hour_local = ${(istanbulHour + 1) % 24}, critical_immediately = false
         where user_id = ${f.userId}::uuid
      `);
      await waitingDraft(tx, f.orgId, { title: 'Deneme Tebliği', urgency: 'normal' });

      await handlerFor(tx, sink.url())(job('pending-drafts'));
      expect(sink.messages.filter(to(f.lawyerEmail))).toHaveLength(0);

      await tx.execute(sql`
        update notification_preferences set daily_hour_local = ${istanbulHour} where user_id = ${f.userId}::uuid
      `);
      await handlerFor(tx, sink.url())(job('pending-drafts'));
      expect(sink.messages.filter(to(f.lawyerEmail))).toHaveLength(1);
    });
  });

  it('on a refused login: nothing delivered, one alert, and no retry every hour', async () => {
    await inRolledBackTx(async (tx) => {
      sink = await startSmtpSink({ credentials: login });
      const f = await firm(tx, `probe-notify-refused-${Date.now()}`);
      await tx.execute(sql`update notification_preferences set cadence = 'immediate' where user_id = ${f.userId}::uuid`);
      await waitingDraft(tx, f.orgId, { title: 'Deneme Yönetmeliği', urgency: 'normal' });

      await handlerFor(tx, sink.url({ user: login.user, pass: 'yanlis' }))(job('pending-drafts'));
      expect(sink.messages).toHaveLength(0);

      const [alert] = await tx.execute<{ n: number }>(sql`
        select count(*)::int as n from operator_alerts where dedupe_key = 'notify:send-failures' and status <> 'resolved'
      `);
      expect(alert?.n).toBe(1);

      // Marked, so the next pass does not present the same wrong password again.
      const [pref] = await tx.execute<{ hash: string | null }>(sql`
        select last_digest_hash as hash from notification_preferences where user_id = ${f.userId}::uuid
      `);
      expect(pref?.hash).toBeTruthy();
    });
  });

  it('closes the "SMTP is not configured" alert on the first pass with a sender', async () => {
    await inRolledBackTx(async (tx) => {
      sink = await startSmtpSink();
      await tx.execute(sql`
        select app.raise_alert('notify:not-configured', 'p2'::alert_severity, 'Hukukçu bildirimleri gönderilemiyor: SMTP yapılandırılmamış.')
      `);

      await handlerFor(tx, sink.url())(job('pending-drafts'));

      const [open] = await tx.execute<{ n: number }>(sql`
        select count(*)::int as n from operator_alerts where dedupe_key = 'notify:not-configured' and status <> 'resolved'
      `);
      expect(open?.n).toBe(0);
    });
  });

  it('reminds of a date on the calendar seven days before, through the same server', async () => {
    await inRolledBackTx(async (tx) => {
      sink = await startSmtpSink({ credentials: login });
      const f = await firm(tx, `probe-notify-remind-${Date.now()}`);
      const text = 'MADDE 1 – (1) Bankalar, sistemlerini 31/12/2026 tarihine kadar bu Yönetmeliğe uygun hâle getirir.';
      const { documentId, draftId } = await waitingDraft(tx, f.orgId, {
        title: 'Deneme Yönetmeliği',
        urgency: 'normal',
        body: text,
        subject: 'Bankalar için uyum süresi',
      });
      await storeDeadlines(tx, documentId, DEADLINE_EXTRACTOR_VERSION, extractDeadlines(text, '2026-09-10'));

      // 09:00 in Istanbul on the 24th: seven days before the 31st.
      const notify = handlerFor(tx, sink.url(login), () => new Date('2026-12-24T06:00:00Z'));
      expect(await notify(job('deadline-reminders'))).toEqual({ ok: true });

      const mine = sink.messages.filter(to(f.lawyerEmail));
      expect(mine).toHaveLength(1);
      const read = readSinkMessage(mine[0]?.data ?? '');
      expect(read.subject).toBe('Son tarih 7 gün sonra: Bankalar için uyum süresi');
      expect(read.headers['list-unsubscribe-post']).toBeUndefined();
      expect(read.text).toContain(`https://mevzudar.test/panel/mevzuat/${draftId}`);

      // The same morning again: recorded, not repeated.
      await notify(job('deadline-reminders'));
      expect(sink.messages.filter(to(f.lawyerEmail))).toHaveLength(1);
    });
  });

  /**
   * The third notification, and the one the watch list waited for.
   *
   * Everything about it that could be wrong is wrong quietly: a law is followed
   * and nothing arrives, or the same amendment arrives every hour, or the mail
   * claims to know what changed. So all three are read off a real message here,
   * the same way the other two are.
   */
  it('says a followed law has changed, once per amendment, without claiming to know what changed', async () => {
    await inRolledBackTx(async (tx) => {
      sink = await startSmtpSink({ credentials: login });
      const f = await firm(tx, `probe-notify-watch-${Date.now()}`);

      await tx.execute(sql`
        insert into watched_laws (org_id, law_number, created_by_user_id)
        values (${f.orgId}::uuid, 6102, ${f.userId}::uuid)
      `);
      const source = await tx.execute<{ id: string }>(sql`select id from sources where key = 'resmi-gazete'`);
      const today = new Date().toISOString().slice(0, 10);
      await tx.execute(sql`
        insert into legislation_updates (source_id, mevzuat_no, mevzuat_tur, tertip, title, url, updated_on)
        values (${String(source[0]?.id)}::uuid, 6102, 1, 5, 'Türk Ticaret Kanunu',
                ${`https://www.mevzuat.gov.tr/probe?No=6102&t=${Date.now()}`}, ${today}::date)
      `);

      const notify = handlerFor(tx, sink.url(login));
      expect(await notify(job('watched-law-notices'))).toEqual({ ok: true });

      const mine = sink.messages.filter(to(f.lawyerEmail));
      expect(mine).toHaveLength(1);
      const read = readSinkMessage(mine[0]?.data ?? '');
      expect(read.subject).toContain('6102');
      expect(read.subject).toContain('değişti');
      expect(read.text).toContain('mevzuat.gov.tr');
      // It says the text changed. It does not say what changed, and nothing in
      // it is a client's.
      expect(read.text).toContain('neyin değiştiğini');
      expect(read.text).not.toContain('@probe.test');
      // A service message about the firm's own account: no one-click header.
      expect(read.headers['list-unsubscribe-post']).toBeUndefined();

      // An hour later, the same amendment: recorded, not repeated.
      await notify(job('watched-law-notices'));
      expect(sink.messages.filter(to(f.lawyerEmail))).toHaveLength(1);
    });
  });
});
