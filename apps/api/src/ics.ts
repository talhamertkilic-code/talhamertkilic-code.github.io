import { isComputedBasis, type DeadlineBasis, type DeadlineKind } from '@mr/core';

/**
 * The compliance calendar as an iCalendar feed (RFC 5545), for Outlook, Google
 * Calendar and Apple Calendar to subscribe to.
 *
 * A pure function over the items, so the format - the part calendar apps are
 * strict about and silent when they reject - is tested byte for byte rather than
 * discovered in a customer's Outlook.
 *
 * What goes in is what the product already treats as safe to leave the product:
 * titles of public legislation, dates, the sentences that set them and a link
 * back into the panel. No client, and no count of clients either: a calendar is
 * shared more casually than a mailbox.
 */

export interface IcsItem {
  documentId: string;
  kind: DeadlineKind;
  dueOn: string;
  basis: DeadlineBasis;
  quote: string;
  documentTitle: string;
  officialRef: string | null;
  sourceNameTr: string;
  subjectTr: string;
  draftId: string;
}

export interface IcsOptions {
  /** The panel's origin, for the link on each event. */
  panelBaseUrl: string;
  now: Date;
}

/** Text as a property value: backslash, semicolon, comma and line breaks escaped. */
export function escapeText(value: string): string {
  return value
    .replace(/\\/g, '\\\\')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,')
    .replace(/\r\n|\r|\n/g, '\\n');
}

/**
 * Lines longer than 75 octets are folded: a CRLF and one space, then the rest.
 * Counted in UTF-8 bytes, and never inside a character - "ş" is two bytes, and a
 * fold between them is a line the calendar app cannot decode.
 */
export function foldLine(line: string): string {
  const out: string[] = [];
  let current = '';
  let bytes = 0;
  for (const ch of line) {
    const size = Buffer.byteLength(ch, 'utf8');
    // The first line may hold 75 octets; a continuation starts with a space,
    // which takes one of its 75.
    const limit = out.length === 0 ? 75 : 74;
    if (bytes + size > limit) {
      out.push(current);
      current = '';
      bytes = 0;
    }
    current += ch;
    bytes += size;
  }
  out.push(current);
  return out.join('\r\n ');
}

function stamp(now: Date): string {
  return now.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
}

function dateValue(isoDate: string): string {
  return isoDate.replace(/-/g, '');
}

function nextDay(isoDate: string): string {
  const d = new Date(`${isoDate}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}

export function renderIcs(items: readonly IcsItem[], options: IcsOptions): string {
  const base = options.panelBaseUrl.replace(/\/+$/, '');
  const lines: string[] = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Mevzudar//Uyum Takvimi//TR',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    `X-WR-CALNAME:${escapeText('Mevzudar · Uyum takvimi')}`,
    'X-WR-TIMEZONE:Europe/Istanbul',
    // A hint; Outlook and Google refresh on their own schedule regardless.
    'REFRESH-INTERVAL;VALUE=DURATION:PT6H',
    'X-PUBLISHED-TTL:PT6H',
  ];

  const seen = new Set<string>();
  for (const item of items) {
    // Stable across refreshes and across a better reader rewriting the rows, so
    // a calendar app updates the event instead of adding a second one.
    const uid = `${item.documentId}-${item.kind}-${item.dueOn}@mevzudar`;
    if (seen.has(uid)) continue;
    seen.add(uid);

    const what = item.kind === 'effective' ? 'Yürürlük' : 'Son tarih';
    const summary = `${what}: ${item.subjectTr}`;
    const url = `${base}/panel/mevzuat/${item.draftId}`;
    const ref = item.officialRef ? ` · ${item.officialRef}` : '';
    const description = [
      `${item.documentTitle} (${item.sourceNameTr}${ref})`,
      '',
      `“${item.quote}”`,
      ...(isComputedBasis(item.basis) ? ['', 'Tarih, metindeki süreden hesaplandı; süre hesabını teyit edin.'] : []),
      '',
      `Panelde aç: ${url}`,
    ].join('\n');

    lines.push(
      'BEGIN:VEVENT',
      `UID:${uid}`,
      `DTSTAMP:${stamp(options.now)}`,
      `DTSTART;VALUE=DATE:${dateValue(item.dueOn)}`,
      `DTEND;VALUE=DATE:${dateValue(nextDay(item.dueOn))}`,
      `SUMMARY:${escapeText(summary)}`,
      `DESCRIPTION:${escapeText(description)}`,
      `URL:${url}`,
      // An all-day marker on the calendar, not a busy block in the day.
      'TRANSP:TRANSPARENT',
      // An all-day event starts at midnight, so "-P1D" rings at midnight the
      // night before. Nine in the morning is when a lawyer can act on it: seven
      // days before is six days and fifteen hours before that midnight, one
      // day before is fifteen hours. (Google ignores a subscribed calendar's
      // alarms and applies its own; the email reminder does not depend on it.)
      'BEGIN:VALARM',
      'ACTION:DISPLAY',
      `DESCRIPTION:${escapeText(summary)}`,
      'TRIGGER:-P6DT15H',
      'END:VALARM',
      'BEGIN:VALARM',
      'ACTION:DISPLAY',
      `DESCRIPTION:${escapeText(summary)}`,
      'TRIGGER:-PT15H',
      'END:VALARM',
      'END:VEVENT',
    );
  }

  lines.push('END:VCALENDAR');
  return `${lines.map(foldLine).join('\r\n')}\r\n`;
}
