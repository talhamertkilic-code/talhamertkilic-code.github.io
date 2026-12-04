/**
 * The email a client actually receives.
 *
 * One message a day rather than one per instrument. On a heavy Gazette day the
 * same client would otherwise get five separate emails from their lawyer, and
 * the complaint rate that produces is charged to the firm's own domain - the
 * mail leaves their mailbox, not ours.
 *
 * The recipient's name is put in here, at the very end of the pipeline, by us.
 * It never appears in a model prompt: the summaries were written from public
 * legislation alone (CLAUDE.md red line #1), and this is the boundary where
 * personal data and generated text finally meet.
 */

export interface DigestEntry {
  /** The instrument's title, as the institution published it. */
  title: string;
  /** The approved summary - the lawyer's edit if there is one, otherwise the model's. */
  bodyTr: string;
  sourceNameTr: string;
  /** Citable URL at the institution, so the client can check it themselves. */
  sourceUrl: string;
  officialRef?: string | null;
  publishedAt?: Date | null;
  isCritical?: boolean;
}

export interface DigestInput {
  /** Null is normal; plenty of client records carry only an address. */
  firmName: string;
  entries: readonly DigestEntry[];
  unsubscribeUrl: string;
  /** The firm's own sign-off, shown verbatim. */
  signatureTr?: string | null;
  /**
   * The firm's KVKK privacy notice, rendered when present.
   *
   * The duty to inform is the controller's, and the controller is the firm - so
   * the notice is theirs and this is only the slot that puts it in front of the
   * client. A commercial message that names its sender and offers no route to
   * "what do you hold about me, and why" produces the complaint rather than the
   * trust.
   */
  privacyNoticeUrl?: string | null;
  now?: Date;
}

export interface RenderedDigest {
  subjectTr: string;
  textBody: string;
  htmlBody: string;
}

const TZ = 'Europe/Istanbul';

/**
 * Escape before interpolating, always.
 *
 * Summary text is model output and titles come from a scraped page: neither is
 * trusted markup. An unescaped angle bracket here is script in somebody's mail
 * client, delivered by their own lawyer, which is about the worst delivery route
 * such a thing could take.
 */
export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Only http(s) survives.
 *
 * A `javascript:` or `data:` URL in an href is the same problem as unescaped
 * markup, arriving by a different door. Anything else becomes an inert anchor.
 */
export function safeHref(url: string): string {
  try {
    const parsed = new URL(url);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return escapeHtml(parsed.toString());
    }
  } catch {
    // Fall through: an unparseable URL is not a URL.
  }
  return '#';
}

function formatDate(date: Date): string {
  return new Intl.DateTimeFormat('tr-TR', {
    timeZone: TZ,
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  }).format(date);
}

/**
 * Turkish subject line. One item names itself; several are counted.
 *
 * Exported because the bundler needs the subject before it needs the body: it
 * stores one on the delivery row at grouping time, and the body is rendered
 * again at send time from whatever the delivery actually ended up containing.
 */
export function digestSubject(entries: readonly DigestEntry[], now: Date = new Date()): string {
  const first = entries[0];
  if (entries.length === 1 && first) {
    return first.isCritical ? `Acil: ${first.title}` : first.title;
  }
  const critical = entries.some((e) => e.isCritical);
  const head = `${entries.length} mevzuat değişikliği — ${formatDate(now)}`;
  return critical ? `Acil: ${head}` : head;
}

export function renderDigest(input: DigestInput): RenderedDigest {
  const now = input.now ?? new Date();
  // No name is held for a client, so the greeting is the same for everyone.
  // A firm that wants a personal opening writes one into the summary, where
  // it is their words rather than a field we made them fill in.
  const greeting = 'Merhaba,';

  const intro =
    input.entries.length === 1
      // A letter from their lawyer, not a newsletter. "Bülten" and "abonelik"
      // are the words a marketing list uses, and a client who reads them stops
      // reading the message as advice - which is the whole thing the firm is
      // paying for.
      ? 'Sizi ilgilendirdiğini düşündüğümüz bir mevzuat değişikliğini bilginize sunarız:'
      : `Sizi ilgilendirdiğini düşündüğümüz ${input.entries.length} mevzuat değişikliğini bilginize sunarız:`;

  return {
    subjectTr: digestSubject(input.entries, now),
    textBody: renderText(input, greeting, intro),
    htmlBody: renderHtml(input, greeting, intro),
  };
}

/**
 * The plain-text part, which is not a fallback.
 *
 * It is what a screen reader reads, what a watch shows, and what a spam filter
 * scores. A legislation summary happens to be one of the few kinds of email that
 * reads perfectly well without markup, so it is written properly rather than
 * stripped from the HTML.
 */
function renderText(input: DigestInput, greeting: string, intro: string): string {
  const parts: string[] = [greeting, '', intro, ''];

  for (const [index, entry] of input.entries.entries()) {
    parts.push(`${index + 1}. ${entry.title}`);
    if (entry.isCritical) parts.push('   [ACİL]');
    parts.push('');
    parts.push(entry.bodyTr.trim());
    parts.push('');
    parts.push(`   Kaynak: ${entry.sourceNameTr}${entry.officialRef ? ` — Sayı ${entry.officialRef}` : ''}`);
    if (entry.publishedAt) parts.push(`   Yayım: ${formatDate(entry.publishedAt)}`);
    parts.push(`   ${entry.sourceUrl}`);
    parts.push('');
    parts.push('---');
    parts.push('');
  }

  if (input.signatureTr) parts.push(input.signatureTr, '');
  parts.push(input.firmName);
  parts.push('');
  // Required by ETK and, just as practically, by the reader: somebody who cannot
  // find the way out uses the spam button instead, and that lands on the firm's
  // own domain reputation rather than ours.
  parts.push('Bu bilgilendirmeleri almak istemiyorsanız tek tıkla');
  parts.push(`durdurabilirsiniz: ${input.unsubscribeUrl}`);

  if (input.privacyNoticeUrl) {
    parts.push('');
    parts.push(`Kişisel verilerinizin işlenmesi hakkında: ${input.privacyNoticeUrl}`);
  }

  return parts.join('\n');
}

function renderHtml(input: DigestInput, greeting: string, intro: string): string {
  const items = input.entries
    .map((entry) => {
      const meta = [
        escapeHtml(entry.sourceNameTr),
        entry.officialRef ? `Sayı ${escapeHtml(entry.officialRef)}` : null,
        entry.publishedAt ? escapeHtml(formatDate(entry.publishedAt)) : null,
      ]
        .filter((v): v is string => v !== null)
        .join(' &middot; ');

      // Paragraph breaks preserved, everything else escaped: the summary is
      // model output and the title came off a scraped page.
      const body = entry.bodyTr
        .trim()
        .split(/\n{2,}/)
        .map((p) => `<p style="margin:0 0 12px">${escapeHtml(p).replace(/\n/g, '<br>')}</p>`)
        .join('');

      return [
        '<li style="margin:0 0 28px">',
        entry.isCritical
          ? '<div style="font-weight:600;color:#9b1c1c;margin-bottom:6px">ACİL</div>'
          : '',
        `<h2 style="font-size:16px;margin:0 0 8px">${escapeHtml(entry.title)}</h2>`,
        body,
        `<p style="margin:0;font-size:13px;color:#555">${meta} &middot; `,
        `<a href="${safeHref(entry.sourceUrl)}">Resmî metni görüntüle</a></p>`,
        '</li>',
      ].join('');
    })
    .join('');

  return [
    '<div style="font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;',
    'font-size:15px;line-height:1.6;color:#1a1a1a;max-width:640px">',
    `<p>${escapeHtml(greeting)}</p>`,
    `<p>${escapeHtml(intro)}</p>`,
    `<ol style="padding-left:18px;margin:24px 0">${items}</ol>`,
    input.signatureTr
      ? `<p style="white-space:pre-line">${escapeHtml(input.signatureTr)}</p>`
      : '',
    `<p style="margin-top:24px">${escapeHtml(input.firmName)}</p>`,
    '<hr style="border:none;border-top:1px solid #e5e5e5;margin:24px 0">',
    '<p style="font-size:12px;color:#777">',
    'Bu bilgilendirmeleri almak istemiyorsanız ',
    `<a href="${safeHref(input.unsubscribeUrl)}">tek tıkla durdurabilirsiniz</a>.`,
    input.privacyNoticeUrl
      ? ' Kişisel verilerinizin işlenmesi hakkında bilgi için ' +
        `<a href="${safeHref(input.privacyNoticeUrl)}">aydınlatma metnini</a> inceleyebilirsiniz.`
      : '',
    '</p>',
    '</div>',
  ].join('');
}
