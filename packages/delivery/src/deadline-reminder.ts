import { escapeHtml, safeHref } from './digest.js';

/**
 * The email that tells a lawyer a date on their compliance calendar is close.
 *
 * A service notification, like the pending-drafts one, and under the same rule:
 * **no client personal data**. It carries the title of a public regulation, the
 * date, the sentence that set it and a count of clients - never who they are.
 *
 * Sent seven days and one day before. Seven is enough to act on a transition
 * period; one is the "is this done?" the week before was meant to prevent.
 */

export interface ReminderLine {
  /** The draft's subject as the firm last worded it; falls back to the regulation's title. */
  subjectTr: string;
  documentTitle: string;
  sourceNameTr: string;
  officialRef: string | null;
  kind: 'effective' | 'deadline';
  /** `YYYY-MM-DD`. */
  dueOn: string;
  daysBefore: 7 | 1;
  /** True when the date is counted from a period rather than written in the text. */
  computed: boolean;
  /** How many clients the draft is addressed to. A count, never a list. */
  recipientCount: number;
  /** Deep link to the draft, behind authentication. */
  url: string;
}

export interface DeadlineReminderInput {
  lines: readonly ReminderLine[];
  calendarUrl: string;
  settingsUrl: string;
}

export interface RenderedReminder {
  subjectTr: string;
  textBody: string;
  htmlBody: string;
}

const MONTHS_TR = ['Ocak', 'Şubat', 'Mart', 'Nisan', 'Mayıs', 'Haziran', 'Temmuz', 'Ağustos', 'Eylül', 'Ekim', 'Kasım', 'Aralık'];

/** "1 Ocak 2027" - how a Turkish reader writes a date, independent of the server's locale. */
export function formatDueDateTr(isoDate: string): string {
  const [y, m, d] = isoDate.split('-').map(Number);
  return `${d} ${MONTHS_TR[(m ?? 1) - 1]} ${y}`;
}

function what(line: ReminderLine): string {
  const when = line.daysBefore === 1 ? 'yarın' : '7 gün sonra';
  return line.kind === 'effective' ? `${when} yürürlüğe giriyor` : `için son tarih ${when}`;
}

function subject(lines: readonly ReminderLine[]): string {
  const tomorrow = lines.filter((l) => l.daysBefore === 1);
  const first = tomorrow[0] ?? lines[0];
  if (!first) return 'Uyum takvimi';
  if (lines.length === 1) {
    return first.kind === 'effective'
      ? `${first.daysBefore === 1 ? 'Yarın' : '7 gün sonra'} yürürlükte: ${first.subjectTr}`
      : `Son tarih ${first.daysBefore === 1 ? 'yarın' : '7 gün sonra'}: ${first.subjectTr}`;
  }
  return tomorrow.length > 0
    ? `Uyum takvimi: yarın ${tomorrow.length}, bu hafta ${lines.length} tarih`
    : `Uyum takvimi: 7 gün içinde ${lines.length} tarih`;
}

export function renderDeadlineReminder(input: DeadlineReminderInput): RenderedReminder {
  // Tomorrow first: the order a lawyer would read them in.
  const lines = [...input.lines].sort((a, b) => a.daysBefore - b.daysBefore || a.dueOn.localeCompare(b.dueOn));

  const text: string[] = ['Merhaba,', '', 'Uyum takviminizde yaklaşan tarihler:', ''];
  for (const line of lines) {
    const ref = line.officialRef ? ` · ${line.officialRef}` : '';
    text.push(`  • ${formatDueDateTr(line.dueOn)} — ${line.subjectTr} ${what(line)}`);
    text.push(`    ${line.documentTitle} (${line.sourceNameTr}${ref})`);
    if (line.computed) text.push('    Tarih, metindeki süreden hesaplandı; süre hesabını teyit edin.');
    if (line.recipientCount > 0) text.push(`    ${line.recipientCount} müvekkilinizi ilgilendiriyor.`);
    text.push(`    ${line.url}`);
    text.push('');
  }
  text.push(`Takvimin tamamı: ${input.calendarUrl}`, '', 'Mevzudar', '', `Bu bildirimleri kapatmak için: ${input.settingsUrl}`);

  const items = lines
    .map((line) => {
      const ref = line.officialRef ? ` · ${escapeHtml(line.officialRef)}` : '';
      const soon = line.daysBefore === 1 ? 'color:#9b1c1c;font-weight:600' : 'color:#1a1a1a;font-weight:600';
      return [
        '<li style="margin:0 0 16px">',
        `<span style="${soon}">${escapeHtml(formatDueDateTr(line.dueOn))}</span> — `,
        `<a href="${safeHref(line.url)}" style="color:#1a1a1a">${escapeHtml(line.subjectTr)}</a> ${escapeHtml(what(line))}`,
        `<br><span style="color:#666;font-size:13px">${escapeHtml(line.documentTitle)} (${escapeHtml(line.sourceNameTr)}${ref})</span>`,
        line.computed
          ? '<br><span style="color:#8a6d1d;font-size:13px">Tarih, metindeki süreden hesaplandı; süre hesabını teyit edin.</span>'
          : '',
        line.recipientCount > 0
          ? `<br><span style="color:#666;font-size:13px">${line.recipientCount} müvekkilinizi ilgilendiriyor.</span>`
          : '',
        '</li>',
      ].join('');
    })
    .join('');

  const html = [
    '<div style="font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;',
    'font-size:15px;line-height:1.6;color:#1a1a1a;max-width:600px">',
    '<p>Merhaba,</p>',
    '<p>Uyum takviminizde yaklaşan tarihler:</p>',
    `<ul style="padding-left:18px">${items}</ul>`,
    `<p><a href="${safeHref(input.calendarUrl)}" style="display:inline-block;padding:10px 18px;`,
    'background:#1a1a1a;color:#fff;text-decoration:none;border-radius:6px">Takvimi aç</a></p>',
    '<hr style="border:none;border-top:1px solid #e5e5e5;margin:24px 0">',
    '<p style="font-size:12px;color:#777">Mevzudar · ',
    `<a href="${safeHref(input.settingsUrl)}">bildirimleri kapat</a></p>`,
    '</div>',
  ].join('');

  return { subjectTr: subject(lines), textBody: text.join('\n'), htmlBody: html };
}
