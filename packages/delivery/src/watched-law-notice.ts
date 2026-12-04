import { escapeHtml, safeHref } from './digest.js';
import { formatDueDateTr } from './deadline-reminder.js';

/**
 * The email that tells a lawyer a law their firm follows has been amended.
 *
 * A service notification, like the pending-drafts one and the deadline
 * reminder, and under the same rule: **no client personal data**. It carries a
 * law number, the title mevzuat.gov.tr printed and a date - all of it public,
 * none of it about anybody's client.
 *
 * What it deliberately does not do is summarise the change. We have not read
 * the new consolidated text at the moment this goes out; claiming to know what
 * changed would be the product's one unforgivable failure, which is sounding
 * certain about a law. So it says what happened, when, and links to the text -
 * and the firm decides whether to open it.
 */

export interface WatchedLawLine {
  lawNumber: number;
  /** As the documents cite it, or null when nothing has named it yet. */
  lawNameTr: string | null;
  /** `YYYY-MM-DD`. */
  updatedOn: string;
  title: string;
  /** The citable URL of the consolidated text at mevzuat.gov.tr. */
  url: string;
}

export interface WatchedLawNoticeInput {
  lines: readonly WatchedLawLine[];
  /** The firm's watch list, behind authentication. */
  watchListUrl: string;
  settingsUrl: string;
}

export interface RenderedWatchedLawNotice {
  subjectTr: string;
  textBody: string;
  htmlBody: string;
}

/** "6102 sayılı Türk Ticaret Kanunu", or just the number when nothing has named it. */
function name(line: WatchedLawLine): string {
  return line.lawNameTr ? `${line.lawNumber} sayılı ${line.lawNameTr}` : `${line.lawNumber} sayılı Kanun`;
}

function subject(lines: readonly WatchedLawLine[]): string {
  const laws = new Set(lines.map((l) => l.lawNumber));
  const first = lines[0];
  if (!first) return 'Takip ettiğiniz mevzuat';
  if (laws.size === 1) return `Takip ettiğiniz ${name(first)} değişti`;
  return `Takip ettiğiniz ${laws.size} kanunun metni değişti`;
}

export function renderWatchedLawNotice(input: WatchedLawNoticeInput): RenderedWatchedLawNotice {
  const { lines } = input;
  const laws = new Set(lines.map((l) => l.lawNumber));

  const lede =
    laws.size === 1
      ? 'Takip listenizdeki bir kanunun yürürlükteki metni değişti.'
      : `Takip listenizdeki ${laws.size} kanunun yürürlükteki metni değişti.`;

  const text: string[] = ['Merhaba,', '', lede, ''];
  for (const line of lines) {
    text.push(`— ${name(line)}`);
    text.push(`   ${formatDueDateTr(line.updatedOn)} tarihinde güncellendi.`);
    text.push(`   ${line.title}`);
    text.push(`   ${line.url}`);
    text.push('');
  }
  text.push(
    'Bu bildirim, kanunun konsolide metninin değiştiğini söyler; neyin değiştiğini',
    'söylemez. Metni kendiniz okumadan bir sonuç çıkarmayın.',
    '',
    `Takip listeniz: ${input.watchListUrl}`,
    `Bildirim ayarlarınız: ${input.settingsUrl}`,
  );

  const items = lines
    .map(
      (line) =>
        `<li style="margin-bottom:14px">` +
        `<strong>${escapeHtml(name(line))}</strong><br>` +
        `<span style="color:#555">${escapeHtml(formatDueDateTr(line.updatedOn))} tarihinde güncellendi.</span><br>` +
        `<span style="color:#555">${escapeHtml(line.title)}</span><br>` +
        `<a href="${safeHref(line.url)}">Yürürlükteki metni aç</a>` +
        `</li>`,
    )
    .join('');

  const html = [
    '<div style="font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;',
    'font-size:15px;line-height:1.6;color:#1a1a1a;max-width:640px">',
    '<p>Merhaba,</p>',
    `<p>${escapeHtml(lede)}</p>`,
    `<ul style="padding-left:18px;margin:24px 0;list-style:none">${items}</ul>`,
    '<hr style="border:none;border-top:1px solid #e5e5e5;margin:24px 0">',
    '<p style="font-size:12px;color:#777">',
    'Bu bildirim, kanunun konsolide metninin değiştiğini söyler; neyin değiştiğini söylemez. ',
    'Metni kendiniz okumadan bir sonuç çıkarmayın.',
    '</p>',
    '<p style="font-size:12px;color:#777">',
    `<a href="${safeHref(input.watchListUrl)}">Takip listeniz</a> · `,
    `<a href="${safeHref(input.settingsUrl)}">Bildirim ayarları</a>`,
    '</p>',
    '</div>',
  ].join('');

  return { subjectTr: subject(lines), textBody: text.join('\n'), htmlBody: html };
}
