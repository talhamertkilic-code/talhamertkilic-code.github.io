import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Config } from '@mr/core';
import type { Database } from '@mr/db';
import { EmailSendError, type EmailSender, type OutboundEmail } from '@mr/delivery';
import { createNotifyHandler, type NotifyDeps } from './notify.js';
import type { QueueMessage } from '../consumer.js';

/**
 * Telling a lawyer there is something waiting.
 *
 * The rule that shapes this handler is narrower than the one on client delivery
 * and easier to break: no client personal data leaves the product. A lawyer's
 * mailbox sits outside our tenant isolation, syncs to a phone and is often read
 * by an assistant, so the message carries counts and the titles of public
 * legislation - who a draft is addressed to stays behind authentication.
 *
 * Nothing here was tested. The handler is also the one that runs every fifteen
 * minutes, which makes its two quiet behaviours - alerting once rather than
 * ninety-six times a day, and not re-sending an unchanged digest - the kind that
 * only show up as a muted channel weeks later.
 */

vi.mock('@mr/db', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    dueNotifications: vi.fn(),
    notificationLines: vi.fn(),
    digestFingerprint: vi.fn(),
    alreadySent: vi.fn(),
    markNotified: vi.fn(),
    raiseAlert: vi.fn(),
    resolveAlert: vi.fn(),
    dueDeadlineReminders: vi.fn(),
    recordDeadlineReminders: vi.fn(),
    dueWatchedLawNotices: vi.fn(),
    recordWatchedLawNotices: vi.fn(),
  };
});

type Mock = ReturnType<typeof vi.fn>;

async function stubs(): Promise<Record<string, Mock>> {
  return (await import('@mr/db')) as unknown as Record<string, Mock>;
}

const message = (payload: Record<string, unknown>): QueueMessage => ({
  msgId: 1,
  readCount: 1,
  enqueuedAt: new Date(),
  payload,
});

const config = { PUBLIC_BASE_URL: 'https://mevzudar.test' } as unknown as Config;

const lawyer = {
  orgId: '7f3a1c22-0000-4000-8000-0000000000a1',
  userId: '7f3a1c22-0000-4000-8000-0000000000c3',
  email: 'avukat@buro.example',
  pendingCount: 3,
  criticalCount: 1,
};

const logs: Record<string, unknown>[] = [];
const posted: OutboundEmail[] = [];

function senderThat(send: EmailSender['send']): EmailSender {
  return { send };
}

const recording = senderThat(async (email) => {
  posted.push(email);
  return { providerMessageId: 'smtp-1' };
});

function notify(over: Partial<NotifyDeps> = {}) {
  return createNotifyHandler({
    db: {} as Database,
    config,
    log: (event) => logs.push(event),
    sender: recording,
    from: { address: 'bildirim@mevzudar.test', name: 'Mevzudar' },
    ...over,
  });
}

beforeEach(async () => {
  vi.clearAllMocks();
  logs.length = 0;
  posted.length = 0;
  const s = await stubs();
  s['dueNotifications']?.mockResolvedValue([lawyer]);
  s['notificationLines']?.mockResolvedValue([
    {
      title: 'Ödeme Hizmetleri Yönetmeliğinde Değişiklik',
      sourceNameTr: 'Resmî Gazete',
      isCritical: true,
      // A count, never a list. The shape itself is the rule.
      recipientCount: 4,
    },
  ]);
  s['digestFingerprint']?.mockReturnValue('fp-1');
  s['alreadySent']?.mockResolvedValue(false);
  s['dueWatchedLawNotices']?.mockResolvedValue([]);
});

describe('notifying a lawyer', () => {
  it('sends one message with what is waiting', async () => {
    const s = await stubs();

    const result = await notify()(message({ job: 'pending-drafts' }));

    expect(result).toEqual({ ok: true });
    expect(posted).toHaveLength(1);
    expect(posted[0]?.to.address).toBe('avukat@buro.example');
    expect(s['markNotified']).toHaveBeenCalledWith({}, lawyer.orgId, lawyer.userId, 'fp-1');
  });

  /**
   * The rule this handler exists under. The titles are public legislation; the
   * client list is not, and it must not reach a mailbox we do not control.
   */
  it('puts no client of the firm into the message', async () => {
    const s = await stubs();
    s['notificationLines']?.mockResolvedValue([
      {
        title: 'Ödeme Hizmetleri Yönetmeliğinde Değişiklik',
        sourceNameTr: 'Resmî Gazete',
        isCritical: false,
        recipientCount: 4,
      },
    ]);

    await notify()(message({ job: 'pending-drafts' }));

    const body = `${posted[0]?.textBody ?? ''}${posted[0]?.htmlBody ?? ''}${posted[0]?.subject ?? ''}`;
    // Counts and public titles, yes.
    expect(body).toContain('Ödeme Hizmetleri');
    // The client list, and any hint of it, no. The handler is never given one.
    expect(s['notificationLines']).toHaveBeenCalledWith({}, lawyer.orgId);
    expect(body).not.toMatch(/@(?!buro\.example|mevzudar\.test)[a-z0-9.-]+\.[a-z]{2,}/i);
  });

  /** The lawyer's own address is personal data too, and a log is a copy of it. */
  it('writes only a pseudonym of the recipient to the log', async () => {
    await notify()(message({ job: 'pending-drafts' }));

    const written = JSON.stringify(logs);
    expect(written).not.toContain('avukat@buro.example');
    expect(written).not.toContain('Deniz Arslan');
    expect(logs.some((l) => l['event'] === 'notified')).toBe(true);
  });

  /**
   * Sending the same message again teaches the reader it means nothing, and then
   * the day it does mean something they have already stopped opening it.
   */
  it('says nothing when nothing has changed since last time', async () => {
    const s = await stubs();
    s['alreadySent']?.mockResolvedValue(true);

    await notify()(message({ job: 'pending-drafts' }));

    expect(posted).toHaveLength(0);
    expect(s['markNotified']).not.toHaveBeenCalled();
    expect(logs.some((l) => l['unchanged'] === 1)).toBe(true);
  });

  /**
   * Running every fifteen minutes, this is the difference between one alert and
   * ninety-six a day - which is how an alert channel gets muted, after which
   * nothing works and nobody knows.
   */
  it('raises one deduplicated alert when SMTP is not configured, and sends nothing', async () => {
    const s = await stubs();

    const result = await notify({ sender: null })(message({ job: 'pending-drafts' }));

    expect(result).toEqual({ ok: true });
    expect(posted).toHaveLength(0);
    expect(s['raiseAlert']).toHaveBeenCalledTimes(1);
    expect(s['raiseAlert']?.mock.calls[0]?.[1]).toMatchObject({
      dedupeKey: 'notify:not-configured',
    });
    expect(s['dueNotifications']).not.toHaveBeenCalled();
    expect(s['resolveAlert']).not.toHaveBeenCalled();
  });

  /**
   * The not-configured alert was raised on 2026-09-09 and nothing closed it: it
   * would have stayed on the board after SMTP was set up, and an operator who
   * learns the board lies stops reading it.
   */
  it('closes the not-configured alert once there is a sender, and a failure alert once a send gets through', async () => {
    const s = await stubs();

    await notify()(message({ job: 'pending-drafts' }));

    const closed = s['resolveAlert']?.mock.calls.map((c) => c[1]);
    expect(closed).toEqual(['notify:not-configured', 'notify:send-failures']);
  });

  it('does not call a failure fixed on a pass that sent nothing', async () => {
    const s = await stubs();
    s['dueNotifications']?.mockResolvedValue([]);

    await notify()(message({ job: 'pending-drafts' }));

    expect(s['resolveAlert']?.mock.calls.map((c) => c[1])).toEqual(['notify:not-configured']);
  });

  /**
   * A rejected address will be rejected again in fifteen minutes. Marking it is
   * what stops the loop; the alert is what brings a person to look.
   */
  it('stops retrying an address the provider rejects outright', async () => {
    const s = await stubs();
    const rejecting = senderThat(() => {
      throw new EmailSendError('no such mailbox', false);
    });

    await notify({ sender: rejecting })(message({ job: 'pending-drafts' }));

    expect(s['markNotified']).toHaveBeenCalled();
    expect(s['raiseAlert']).toHaveBeenCalledWith({}, expect.objectContaining({
      dedupeKey: 'notify:send-failures',
    }));
    expect(s['resolveAlert']?.mock.calls.map((c) => c[1])).not.toContain('notify:send-failures');
  });

  /** A transient failure must stay retryable, or one bad minute skips a digest. */
  it('leaves a transient failure to be retried', async () => {
    const s = await stubs();
    const busy = senderThat(() => {
      throw new EmailSendError('greylisted', true);
    });

    await notify({ sender: busy })(message({ job: 'pending-drafts' }));

    expect(s['markNotified']).not.toHaveBeenCalled();
  });

  /**
   * The notify queue also carries the DSR deadline, the silence check and the
   * operator alert push. Anything unrecognised belongs to a sibling handler, and
   * retrying it here would only burn the retry budget.
   */
  it('refuses a payload that is not its own, without retrying it', async () => {
    const result = await notify()(message({ job: 'silence-check' }));
    expect(result).toMatchObject({ ok: false, permanent: true });
  });

  it('links to the panel, not to an API route the site answers with a 404', async () => {
    await notify()(message({ job: 'pending-drafts' }));
    expect(posted[0]?.textBody).toContain('https://mevzudar.test/panel');
    expect(posted[0]?.textBody).not.toContain('/taslaklar');
  });

  it('offers the settings page as a link, not as a one-click unsubscribe it cannot honour', async () => {
    await notify()(message({ job: 'pending-drafts' }));
    expect(posted[0]?.unsubscribeUrl).toBe('https://mevzudar.test/ayarlar/bildirimler');
    expect(posted[0]?.oneClickUnsubscribe).toBe(false);
  });
});

describe('reminding a lawyer of a date on the calendar', () => {
  const reminder = (over: Record<string, unknown> = {}) => ({
    userId: lawyer.userId,
    orgId: lawyer.orgId,
    email: lawyer.email,
    documentId: 'doc-1',
    kind: 'effective',
    dueOn: '2027-01-01',
    daysBefore: 7,
    basis: 'explicit_date',
    documentTitle: 'Ödeme Hizmetleri Yönetmeliğinde Değişiklik',
    officialRef: 'RG 33364',
    sourceNameTr: 'Resmî Gazete',
    subjectTr: 'Uzaktan kimlik tespitinde canlılık doğrulaması zorunlu',
    draftId: 'draft-1',
    recipientCount: 4,
    ...over,
  });

  it('asks for today in Istanbul, and sends one message per person with every date due', async () => {
    const s = await stubs();
    s['dueDeadlineReminders']?.mockResolvedValue([
      reminder(),
      reminder({ documentId: 'doc-2', kind: 'deadline', dueOn: '2026-12-25', daysBefore: 1, basis: 'after_effective' }),
    ]);

    // 22:30 UTC on the 23rd is already the 24th in Istanbul.
    const result = await notify({ now: () => new Date('2026-12-23T22:30:00Z') })(message({ job: 'deadline-reminders' }));

    expect(result).toEqual({ ok: true });
    expect(s['dueDeadlineReminders']).toHaveBeenCalledWith({}, '2026-12-24');
    expect(posted).toHaveLength(1);
    expect(posted[0]?.subject).toBe('Uyum takvimi: yarın 1, bu hafta 2 tarih');
    expect(posted[0]?.textBody).toContain('süre hesabını teyit edin');
    expect(posted[0]?.textBody).toContain('https://mevzudar.test/panel/mevzuat/draft-1');
    expect(s['recordDeadlineReminders']).toHaveBeenCalledWith({}, lawyer.orgId, expect.arrayContaining([
      expect.objectContaining({ documentId: 'doc-1', daysBefore: 7 }),
      expect.objectContaining({ documentId: 'doc-2', daysBefore: 1 }),
    ]));
    expect(s['resolveAlert']?.mock.calls.map((c) => c[1])).toContain('notify:deadline-reminder-failures');
  });

  it('does not record a reminder a busy provider did not take, and records one it refused for good', async () => {
    const s = await stubs();
    s['dueDeadlineReminders']?.mockResolvedValue([reminder()]);

    const busy = senderThat(() => {
      throw new EmailSendError('greylisted', true);
    });
    await notify({ sender: busy })(message({ job: 'deadline-reminders' }));
    expect(s['recordDeadlineReminders']).not.toHaveBeenCalled();
    expect(s['raiseAlert']).toHaveBeenCalled();

    const refused = senderThat(() => {
      throw new EmailSendError('mailbox does not exist', false);
    });
    await notify({ sender: refused })(message({ job: 'deadline-reminders' }));
    expect(s['recordDeadlineReminders']).toHaveBeenCalledTimes(1);
  });
});

/**
 * The law a firm follows has been amended.
 *
 * The watch list's missing half, and the one event the inbox cannot show:
 * mevzuat.gov.tr republishing a law's consolidated text is not a Gazette item
 * we crawl into a draft. Until 2026-09-26 it was visible only to somebody who
 * opened the watch page and compared a number to the one they remembered.
 */
describe('telling a firm a law it follows has changed', () => {
  const notice = (over: Record<string, unknown> = {}) => ({
    userId: lawyer.userId,
    orgId: lawyer.orgId,
    email: lawyer.email,
    lawNumber: 6102,
    lawNameTr: 'Türk Ticaret Kanunu',
    updatedOn: '2026-09-24',
    title: '6102 sayılı Türk Ticaret Kanunu',
    url: 'https://www.mevzuat.gov.tr/mevzuat?MevzuatNo=6102&MevzuatTur=1&MevzuatTertip=5',
    ...over,
  });

  it('sends one message naming the law, the date and the text', async () => {
    const s = await stubs();
    s['dueWatchedLawNotices']?.mockResolvedValue([notice()]);

    const result = await notify()(message({ job: 'watched-law-notices' }));

    expect(result).toEqual({ ok: true });
    expect(posted).toHaveLength(1);
    expect(posted[0]?.subject).toContain('6102');
    expect(posted[0]?.textBody).toContain('Türk Ticaret Kanunu');
    expect(posted[0]?.textBody).toContain('24 Eylül 2026');
    expect(posted[0]?.textBody).toContain('mevzuat.gov.tr');
  });

  /**
   * Four separate emails about four laws is how a notification channel gets
   * muted, and then the one that mattered is the one nobody opened.
   */
  it('groups every law due for one person into one message', async () => {
    const s = await stubs();
    s['dueWatchedLawNotices']?.mockResolvedValue([
      notice(),
      notice({ lawNumber: 6698, lawNameTr: 'Kişisel Verilerin Korunması Kanunu', updatedOn: '2026-09-25' }),
    ]);

    await notify()(message({ job: 'watched-law-notices' }));

    expect(posted).toHaveLength(1);
    expect(posted[0]?.subject).toContain('2 kanunun');
    expect(posted[0]?.textBody).toContain('6102');
    expect(posted[0]?.textBody).toContain('6698');
  });

  it('sends a separate message to each person, and records each', async () => {
    const s = await stubs();
    s['dueWatchedLawNotices']?.mockResolvedValue([
      notice(),
      notice({ userId: '7f3a1c22-0000-4000-8000-0000000000c4', email: 'ortak@buro.example' }),
    ]);

    await notify()(message({ job: 'watched-law-notices' }));

    expect(posted).toHaveLength(2);
    expect(s['recordWatchedLawNotices']).toHaveBeenCalledTimes(2);
  });

  /**
   * The product's one unforgivable failure would be sounding certain about a
   * law it has not read. We know the text changed; we have not read the new one.
   */
  it('says what happened and never what changed', async () => {
    const s = await stubs();
    s['dueWatchedLawNotices']?.mockResolvedValue([notice()]);

    await notify()(message({ job: 'watched-law-notices' }));

    expect(posted[0]?.textBody).toContain('neyin değiştiğini');
    expect(posted[0]?.textBody).toMatch(/kendiniz okumadan/i);
  });

  /** A service notification about the firm's own account: no ETK, no one-click. */
  it('points at the settings page rather than claiming one-click', async () => {
    const s = await stubs();
    s['dueWatchedLawNotices']?.mockResolvedValue([notice()]);

    await notify()(message({ job: 'watched-law-notices' }));

    expect(posted[0]?.oneClickUnsubscribe).toBe(false);
    expect(posted[0]?.unsubscribeUrl).toContain('/ayarlar/bildirimler');
  });

  /** Nothing to say is not a failure, and must not produce an empty email. */
  it('sends nothing when no followed law has moved', async () => {
    const s = await stubs();
    s['dueWatchedLawNotices']?.mockResolvedValue([]);

    expect(await notify()(message({ job: 'watched-law-notices' }))).toEqual({ ok: true });
    expect(posted).toHaveLength(0);
    expect(s['recordWatchedLawNotices']).not.toHaveBeenCalled();
  });

  /**
   * A rejected address will be rejected again in an hour. Recording it stops the
   * loop; the alert is what brings a person to look.
   */
  it('records a permanent failure so it is not retried every hour, and alerts', async () => {
    const s = await stubs();
    s['dueWatchedLawNotices']?.mockResolvedValue([notice()]);
    const sender = senderThat(async () => {
      throw new EmailSendError('550 5.1.1 unknown recipient', false);
    });

    await notify({ sender })(message({ job: 'watched-law-notices' }));

    expect(s['recordWatchedLawNotices']).toHaveBeenCalled();
    expect(s['raiseAlert']).toHaveBeenCalledWith(
      {},
      expect.objectContaining({ dedupeKey: 'notify:watched-law-failures' }),
    );
  });

  /** A transient one is left unrecorded, so the next hour tries again. */
  it('leaves a transient failure to be retried', async () => {
    const s = await stubs();
    s['dueWatchedLawNotices']?.mockResolvedValue([notice()]);
    const sender = senderThat(async () => {
      throw new EmailSendError('451 4.3.0 try again', true);
    });

    await notify({ sender })(message({ job: 'watched-law-notices' }));

    expect(s['recordWatchedLawNotices']).not.toHaveBeenCalled();
  });

  /** The lawyer's address is personal data too; a log line is a copy of it. */
  it('never writes the address to the log', async () => {
    const s = await stubs();
    s['dueWatchedLawNotices']?.mockResolvedValue([notice()]);

    await notify()(message({ job: 'watched-law-notices' }));

    expect(JSON.stringify(logs)).not.toContain('avukat@buro.example');
  });
});
