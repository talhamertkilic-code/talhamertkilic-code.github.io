import { z } from 'zod';
import { isComputedBasis, loggableError, pseudonymiseEmail, type Config } from '@mr/core';
import {
  alreadySent,
  digestFingerprint,
  dueDeadlineReminders,
  dueNotifications,
  dueWatchedLawNotices,
  markNotified,
  notificationLines,
  raiseAlert,
  recordDeadlineReminders,
  recordWatchedLawNotices,
  resolveAlert,
  type Database,
  type DueNotification,
  type DueReminder,
  type DueWatchedLawNotice,
} from '@mr/db';
import {
  EmailSendError,
  renderDeadlineReminder,
  renderNotification,
  renderWatchedLawNotice,
  type EmailSender,
} from '@mr/delivery';
import type { Handler } from '../consumer.js';

/**
 * Telling a lawyer there is something waiting.
 *
 * This is a service notification about somebody's own account, not a commercial
 * electronic message: it goes to a user of the product, from us, and no ETK
 * consent applies. The client digest is the opposite on every one of those
 * points, which is why the two share a MIME builder and nothing else.
 *
 * The rule that shapes it: **no client personal data leaves the product**. A
 * lawyer's mailbox sits outside our tenant isolation, syncs to a phone and is
 * often read by an assistant, so the message carries counts and the titles of
 * public legislation. Who a draft is addressed to stays behind authentication.
 */

const notifyPayloadSchema = z.object({
  job: z.enum(['pending-drafts', 'deadline-reminders', 'watched-law-notices']),
});

export interface NotifyDeps {
  db: Database;
  config: Config;
  log: (event: Record<string, unknown>) => void;
  /**
   * Our own outbound mail. Null when SMTP is not configured, which is a valid
   * way to run: a deployment doing crawl and summarisation only needs nothing
   * here, and the handler says so rather than failing every quarter of an hour.
   */
  sender: EmailSender | null;
  /** The address the firm sees. */
  from: { address: string; name: string };
  /** Injected in tests; production wants the real clock. */
  now?: () => Date;
}

/** Istanbul's calendar date, which is what "seven days before" means to a Turkish firm. */
function istanbulToday(now: Date): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Istanbul',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
}

export function createNotifyHandler(deps: NotifyDeps): Handler {
  return async (message) => {
    const parsed = notifyPayloadSchema.safeParse(message.payload);
    // The notify queue also carries the DSR deadline and silence-check jobs; the
    // maintenance handler takes those and hands the rest here.
    if (!parsed.success) {
      return { ok: false, permanent: true, error: 'notify payload not understood' };
    }

    if (!deps.sender) {
      // Once, not every fifteen minutes: the dedupe on the alert is what keeps
      // this from becoming the noise that gets the channel muted.
      await raiseAlert(deps.db, {
        dedupeKey: 'notify:not-configured',
        severity: 'p2',
        messageTr:
          'Hukukçu bildirimleri gönderilemiyor: SMTP yapılandırılmamış. ' +
          'SMTP_URL ve NOTIFY_FROM_ADDRESS ayarlanana kadar taslaklar bekliyor ' +
          'ama kimse haberdar edilmiyor.',
      });
      deps.log({ event: 'notify_skipped', reason: 'smtp_not_configured' });
      return { ok: true };
    }

    // Closed by the first pass that has a sender. Nothing else would close it:
    // raised 2026-09-09, it would have sat on the board after SMTP was set up,
    // saying the one thing that was no longer true.
    await resolveAlert(deps.db, 'notify:not-configured', 'SMTP yapılandırıldı; bildirimler gönderilebiliyor.');

    if (parsed.data.job === 'deadline-reminders') {
      return remindDeadlines(deps, deps.sender);
    }

    if (parsed.data.job === 'watched-law-notices') {
      return announceWatchedLaws(deps, deps.sender);
    }

    const due = await dueNotifications(deps.db);
    let sent = 0;
    let unchanged = 0;
    let failed = 0;

    for (const person of due) {
      const outcome = await notifyOne(deps, person);
      if (outcome === 'sent') sent += 1;
      else if (outcome === 'unchanged') unchanged += 1;
      else failed += 1;
    }

    deps.log({ event: 'notify_done', due: due.length, sent, unchanged, failed });

    if (failed > 0) {
      await raiseAlert(deps.db, {
        dedupeKey: 'notify:send-failures',
        severity: 'p2',
        messageTr:
          `${failed} hukukçu bildirimi gönderilemedi. Taslaklar bekliyor ama ` +
          'ilgili kişiler haberdar edilmiyor — SMTP sağlayıcısını kontrol edin.',
      });
    } else if (sent > 0) {
      // Only a pass that actually delivered proves the fault gone; one with
      // nobody due says nothing about the provider.
      await resolveAlert(deps.db, 'notify:send-failures', 'Bildirimler yeniden gönderilebiliyor.');
    }

    // The queue job succeeded even when individual sends did not: retrying the
    // whole pass would re-notify everybody it already reached.
    return { ok: true };
  };
}

async function notifyOne(
  deps: NotifyDeps,
  person: DueNotification,
): Promise<'sent' | 'unchanged' | 'failed'> {
  const lines = await notificationLines(deps.db, person.orgId);
  const fingerprint = digestFingerprint(lines, person.pendingCount);

  // Nothing has changed since the last message. Sending it again teaches the
  // reader that the notification means nothing, and then the day it does mean
  // something they have already stopped opening it.
  if (await alreadySent(deps.db, person.orgId, person.userId, fingerprint)) {
    return 'unchanged';
  }

  const base = deps.config.PUBLIC_BASE_URL.replace(/\/+$/, '');
  const rendered = renderNotification({
    pendingCount: person.pendingCount,
    drafts: lines,
    // The panel, not the API's route: `/taslaklar` answered 404 on the site.
    inboxUrl: `${base}/panel`,
    settingsUrl: `${base}/ayarlar/bildirimler`,
  });

  try {
    await deps.sender!.send({
      from: deps.from,
      to: { address: person.email },
      subject: rendered.subjectTr,
      textBody: rendered.textBody,
      htmlBody: rendered.htmlBody,
      // A service message still owes the reader a switch, and the mail providers
      // want the header regardless of whether the message is commercial. Not
      // one-click: the URL is a settings page behind sign-in and a POST to it
      // changes nothing, so the client's button would report a lie.
      unsubscribeUrl: `${base}/ayarlar/bildirimler`,
      oneClickUnsubscribe: false,
    });

    // Recorded after a successful send and also after a failure below, because a
    // provider outage that left this untouched would deliver an hour of repeats
    // the moment it recovered.
    await markNotified(deps.db, person.orgId, person.userId, fingerprint);

    deps.log({
      event: 'notified',
      orgId: person.orgId,
      // A pseudonym: the lawyer's address is personal data too, and a log line
      // is a copy of it sitting somewhere with weaker access rules.
      recipient: pseudonymiseEmail(person.email),
      pending: person.pendingCount,
      critical: person.criticalCount,
    });
    return 'sent';
  } catch (error) {
    const permanent = error instanceof EmailSendError ? !error.retryable : false;
    deps.log({
      event: 'notify_failed',
      orgId: person.orgId,
      recipient: pseudonymiseEmail(person.email),
      permanent,
      error: loggableError(error),
    });

    // A rejected address will be rejected again in fifteen minutes. Marking it
    // stops the loop; the alert above is what brings a person to look.
    if (permanent) {
      await markNotified(deps.db, person.orgId, person.userId, fingerprint);
    }
    return 'failed';
  }
}

/**
 * Seven days and one day before each date on a firm's calendar, one email per
 * person with every date due for them today.
 *
 * Recorded per date after the send, and after a permanent failure too, so a
 * rejected address does not get the same reminder every morning. A transient
 * failure is left unrecorded: tomorrow's run has a different "days before" and
 * will not retry it, which is the right trade for a reminder - a late one is
 * noise, a duplicate is worse.
 */
async function remindDeadlines(deps: NotifyDeps, sender: EmailSender): Promise<{ ok: true }> {
  const today = istanbulToday((deps.now ?? (() => new Date()))());
  const due = await dueDeadlineReminders(deps.db, today);

  const byPerson = new Map<string, DueReminder[]>();
  for (const reminder of due) {
    const key = `${reminder.orgId}:${reminder.userId}`;
    byPerson.set(key, [...(byPerson.get(key) ?? []), reminder]);
  }

  const base = deps.config.PUBLIC_BASE_URL.replace(/\/+$/, '');
  let sent = 0;
  let failed = 0;

  for (const reminders of byPerson.values()) {
    const first = reminders[0];
    if (!first) continue;

    const rendered = renderDeadlineReminder({
      lines: reminders.map((r) => ({
        subjectTr: r.subjectTr,
        documentTitle: r.documentTitle,
        sourceNameTr: r.sourceNameTr,
        officialRef: r.officialRef,
        kind: r.kind,
        dueOn: r.dueOn,
        daysBefore: r.daysBefore,
        computed: isComputedBasis(r.basis),
        recipientCount: r.recipientCount,
        url: `${base}/panel/mevzuat/${r.draftId}`,
      })),
      calendarUrl: `${base}/panel/takvim`,
      settingsUrl: `${base}/ayarlar/bildirimler`,
    });

    try {
      await sender.send({
        from: deps.from,
        to: { address: first.email },
        subject: rendered.subjectTr,
        textBody: rendered.textBody,
        htmlBody: rendered.htmlBody,
        unsubscribeUrl: `${base}/ayarlar/bildirimler`,
        oneClickUnsubscribe: false,
      });
      await recordDeadlineReminders(deps.db, first.orgId, reminders);
      sent += 1;
    } catch (error) {
      failed += 1;
      const permanent = error instanceof EmailSendError ? !error.retryable : false;
      deps.log({
        event: 'deadline_reminder_failed',
        orgId: first.orgId,
        recipient: pseudonymiseEmail(first.email),
        permanent,
        error: loggableError(error),
      });
      if (permanent) await recordDeadlineReminders(deps.db, first.orgId, reminders);
    }
  }

  deps.log({ event: 'deadline_reminders_done', today, people: byPerson.size, dates: due.length, sent, failed });

  if (failed > 0) {
    await raiseAlert(deps.db, {
      dedupeKey: 'notify:deadline-reminder-failures',
      severity: 'p2',
      messageTr:
        `${failed} uyum takvimi hatırlatması gönderilemedi. İlgili hukukçular yaklaşan ` +
        'yürürlük ve son tarihlerden haberdar edilmedi — SMTP sağlayıcısını kontrol edin.',
    });
  } else if (sent > 0) {
    await resolveAlert(deps.db, 'notify:deadline-reminder-failures', 'Hatırlatmalar yeniden gönderilebiliyor.');
  }
  return { ok: true };
}

/**
 * The other half of the watch list: the law itself now reads differently.
 *
 * Following a law already raises the priority of any draft that cites it, and
 * that is the event the inbox shows. This is the one it cannot: mevzuat.gov.tr
 * republishing the consolidated text, which is not a Gazette item we crawl into
 * a draft and was, until now, visible only to somebody who opened the watch
 * page and read a number.
 *
 * One email per person with every law due for them, exactly as the deadline
 * reminder groups dates - four separate messages about four laws is how a
 * notification channel gets muted.
 *
 * What it does not do is say what changed. We have not read the new text at the
 * moment this goes out, and a product about legislation sounding certain about
 * a law it has not read is the one failure it cannot come back from.
 */
async function announceWatchedLaws(deps: NotifyDeps, sender: EmailSender): Promise<{ ok: true }> {
  const due = await dueWatchedLawNotices(deps.db);

  const byPerson = new Map<string, DueWatchedLawNotice[]>();
  for (const notice of due) {
    const key = `${notice.orgId}:${notice.userId}`;
    byPerson.set(key, [...(byPerson.get(key) ?? []), notice]);
  }

  const base = deps.config.PUBLIC_BASE_URL.replace(/\/+$/, '');
  let sent = 0;
  let failed = 0;

  for (const notices of byPerson.values()) {
    const first = notices[0];
    if (!first) continue;

    const rendered = renderWatchedLawNotice({
      lines: notices.map((n) => ({
        lawNumber: n.lawNumber,
        lawNameTr: n.lawNameTr,
        updatedOn: n.updatedOn,
        title: n.title,
        url: n.url,
      })),
      watchListUrl: `${base}/panel/takip`,
      settingsUrl: `${base}/ayarlar/bildirimler`,
    });

    try {
      await sender.send({
        from: deps.from,
        to: { address: first.email },
        subject: rendered.subjectTr,
        textBody: rendered.textBody,
        htmlBody: rendered.htmlBody,
        // A service message about the firm's own account, so the header points
        // at the settings page and does not claim one-click: a POST there
        // changes nothing, and a client button reporting "unsubscribed" while
        // the mail keeps coming is worse than no header.
        unsubscribeUrl: `${base}/ayarlar/bildirimler`,
        oneClickUnsubscribe: false,
      });
      await recordWatchedLawNotices(deps.db, first.orgId, notices);
      sent += 1;
    } catch (error) {
      failed += 1;
      const permanent = error instanceof EmailSendError ? !error.retryable : false;
      deps.log({
        event: 'watched_law_notice_failed',
        orgId: first.orgId,
        recipient: pseudonymiseEmail(first.email),
        permanent,
        error: loggableError(error),
      });
      // A rejected address will be rejected again in an hour. Recording it stops
      // the loop; the alert below is what brings a person to look.
      if (permanent) await recordWatchedLawNotices(deps.db, first.orgId, notices);
    }
  }

  deps.log({ event: 'watched_law_notices_done', people: byPerson.size, laws: due.length, sent, failed });

  if (failed > 0) {
    await raiseAlert(deps.db, {
      dedupeKey: 'notify:watched-law-failures',
      severity: 'p2',
      messageTr:
        `${failed} takip bildirimi gönderilemedi. Takip edilen kanunların metni değişti ama ` +
        'ilgili hukukçular haberdar edilmedi — SMTP sağlayıcısını kontrol edin.',
    });
  } else if (sent > 0) {
    await resolveAlert(deps.db, 'notify:watched-law-failures', 'Takip bildirimleri yeniden gönderilebiliyor.');
  }

  return { ok: true };
}
