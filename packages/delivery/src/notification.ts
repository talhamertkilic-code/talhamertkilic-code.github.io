import { escapeHtml, safeHref } from './digest.js';

/**
 * The email that tells a lawyer there is something waiting.
 *
 * Deliberately separate from the client digest, because the two answer to
 * different rules. That one is a commercial electronic message under ETK and
 * needs consent, an opt-out and a sender the client recognises. This one is a
 * service notification to a user of the product about their own account: no ETK
 * consent applies, and the sender is us.
 *
 * The constraint that shapes the content: **no client personal data, ever**.
 * A lawyer's inbox is not inside our tenant isolation, is often synced to a
 * phone, and is sometimes read by an assistant. So the notification carries
 * counts and the titles of public legislation, and never a client's name or
 * address - if a firm wants to know who a draft is addressed to, they open the
 * product, where the answer is behind authentication.
 */

export interface PendingDraftLine {
  /** Public legislation. Safe to put in an email; it is already published. */
  title: string;
  sourceNameTr: string;
  isCritical: boolean;
  /** How many clients it is currently addressed to. A count, never a list. */
  recipientCount: number;
}

export interface NotificationInput {
  firmName: string;
  /** The lawyer's own name, from `users`. Their data, not a client's. */
  recipientName?: string | null;
  pendingCount: number;
  drafts: readonly PendingDraftLine[];
  /** Deep link into the product, where the details actually live. */
  inboxUrl: string;
  /** Where to turn these off. A service message still owes the reader a switch. */
  settingsUrl: string;
  now?: Date;
}

export interface RenderedNotification {
  subjectTr: string;
  textBody: string;
  htmlBody: string;
}

/**
 * The subject line does the whole job on a phone lock screen.
 *
 * Critical count first when there is one, because on a heavy Gazette day the
 * question a lawyer is answering at 07:40 is "do I need to open this now".
 */
function buildSubject(input: NotificationInput): string {
  const critical = input.drafts.filter((d) => d.isCritical).length;
  if (critical > 0) {
    return `Acil: ${critical} mevzuat değişikliği onayınızı bekliyor`;
  }
  if (input.pendingCount === 1) {
    return '1 mevzuat özeti onayınızı bekliyor';
  }
  return `${input.pendingCount} mevzuat özeti onayınızı bekliyor`;
}

export function renderNotification(input: NotificationInput): RenderedNotification {
  const greeting = input.recipientName ? `Sayın ${input.recipientName},` : 'Merhaba,';
  const shown = input.drafts.slice(0, 5);
  const remaining = Math.max(input.pendingCount - shown.length, 0);

  return {
    subjectTr: buildSubject(input),
    textBody: renderText(input, greeting, shown, remaining),
    htmlBody: renderHtml(input, greeting, shown, remaining),
  };
}

function line(draft: PendingDraftLine): string {
  const flag = draft.isCritical ? '[ACİL] ' : '';
  // "3 müvekkil" - the count is the useful part and the only part that is safe
  // to put in a mailbox we do not control.
  const audience =
    draft.recipientCount > 0 ? ` — ${draft.recipientCount} müvekkil için önerildi` : '';
  return `${flag}${draft.title} (${draft.sourceNameTr})${audience}`;
}

function renderText(
  input: NotificationInput,
  greeting: string,
  shown: readonly PendingDraftLine[],
  remaining: number,
): string {
  const parts: string[] = [
    greeting,
    '',
    input.pendingCount === 1
      ? 'Onayınızı bekleyen bir mevzuat özeti var:'
      : `Onayınızı bekleyen ${input.pendingCount} mevzuat özeti var:`,
    '',
  ];

  for (const draft of shown) parts.push(`  • ${line(draft)}`);
  if (remaining > 0) parts.push(`  • ve ${remaining} tane daha`);

  parts.push('');
  parts.push(`Gözden geçirmek için: ${input.inboxUrl}`);
  parts.push('');
  parts.push('Özetler siz onaylamadan hiçbir müvekkile gönderilmez.');
  parts.push('');
  parts.push(input.firmName);
  parts.push('');
  parts.push(`Bu bildirimleri kapatmak için: ${input.settingsUrl}`);

  return parts.join('\n');
}

function renderHtml(
  input: NotificationInput,
  greeting: string,
  shown: readonly PendingDraftLine[],
  remaining: number,
): string {
  // Escaped like everything else. A document title comes off a scraped page and
  // is not trusted markup, however official the institution that published it.
  const items = shown
    .map((draft) => {
      const flag = draft.isCritical
        ? '<span style="color:#9b1c1c;font-weight:600">ACİL</span> '
        : '';
      const audience =
        draft.recipientCount > 0
          ? `<span style="color:#666"> — ${draft.recipientCount} müvekkil için önerildi</span>`
          : '';
      return (
        `<li style="margin:0 0 10px">${flag}${escapeHtml(draft.title)}` +
        `<span style="color:#666"> (${escapeHtml(draft.sourceNameTr)})</span>${audience}</li>`
      );
    })
    .join('');

  return [
    '<div style="font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;',
    'font-size:15px;line-height:1.6;color:#1a1a1a;max-width:600px">',
    `<p>${escapeHtml(greeting)}</p>`,
    `<p>${
      input.pendingCount === 1
        ? 'Onayınızı bekleyen bir mevzuat özeti var:'
        : `Onayınızı bekleyen ${input.pendingCount} mevzuat özeti var:`
    }</p>`,
    `<ul style="padding-left:18px">${items}`,
    remaining > 0 ? `<li style="color:#666">ve ${remaining} tane daha</li>` : '',
    '</ul>',
    `<p><a href="${safeHref(input.inboxUrl)}" style="display:inline-block;padding:10px 18px;`,
    'background:#1a1a1a;color:#fff;text-decoration:none;border-radius:6px">Gözden geçir</a></p>',
    // Said in every notification, because it is the promise the product is built
    // around and the thing a lawyer needs to be sure of before trusting it.
    '<p style="color:#555;font-size:14px">Özetler siz onaylamadan hiçbir müvekkile gönderilmez.</p>',
    '<hr style="border:none;border-top:1px solid #e5e5e5;margin:24px 0">',
    `<p style="font-size:12px;color:#777">${escapeHtml(input.firmName)} · `,
    `<a href="${safeHref(input.settingsUrl)}">bildirimleri kapat</a></p>`,
    '</div>',
  ].join('');
}
