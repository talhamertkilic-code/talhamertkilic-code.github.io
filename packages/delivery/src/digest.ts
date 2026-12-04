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
  /**
   * The approved text in the client's language (English or German), when this
   * entry was approved with one. The client's digest shows it; an entry without
   * one is shown in Turkish and says so.
   */
  translatedSubject?: string | null;
  translatedBody?: string | null;
  sourceNameTr: string;
  /** Citable URL at the institution, so the client can check it themselves. */
  sourceUrl: string;
  officialRef?: string | null;
  publishedAt?: Date | null;
  isCritical?: boolean;
}

/** The languages a client's letter is written in. */
export type DigestLanguage = 'tr' | 'en' | 'de';

export interface DigestInput {
  entries: readonly DigestEntry[];
  unsubscribeUrl: string;
  /** The client's language. English and German readers get their language around every entry. */
  language?: DigestLanguage;
  /**
   * The firm's colour: a thin rule above the letter and the colour of its links.
   * The whole of the letterhead we hold - no name, address or signature is
   * stored (red line 6); the message comes from the firm's own mailbox and
   * carries its name from there.
   */
  brandColor?: string | null;
  /**
   * `weekly` for a firm that sends one compilation a week: the subject and the
   * opening say "this week" rather than naming a day.
   */
  cadence?: 'daily' | 'weekly';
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
export function digestSubject(
  entries: readonly DigestEntry[],
  now: Date = new Date(),
  language: DigestLanguage = 'tr',
  cadence: 'daily' | 'weekly' = 'daily',
): string {
  if (language !== 'tr') return foreignSubject(FOREIGN[language], entries, now, cadence);
  const first = entries[0];
  if (cadence === 'weekly') {
    const head = `Bu haftanın mevzuat değişiklikleri — ${formatDate(now)}`;
    return entries.some((e) => e.isCritical) ? `Acil: ${head}` : head;
  }
  if (entries.length === 1 && first) {
    return first.isCritical ? `Acil: ${first.title}` : first.title;
  }
  const critical = entries.some((e) => e.isCritical);
  const head = `${entries.length} mevzuat değişikliği — ${formatDate(now)}`;
  return critical ? `Acil: ${head}` : head;
}

/**
 * A colour for a style attribute, or nothing. The database already refuses
 * anything but lower-case hex; this is the second lock on the same door, since
 * a value that reaches `style="…"` unchecked is markup.
 */
export function brandColorOrNull(value: string | null | undefined): string | null {
  return value && /^#[0-9a-f]{6}$/i.test(value) ? value.toLowerCase() : null;
}

export function renderDigest(input: DigestInput): RenderedDigest {
  const now = input.now ?? new Date();
  if (input.language === 'en' || input.language === 'de') return renderForeign(FOREIGN[input.language], input, now);
  // No name is held for a client, so the greeting is the same for everyone.
  // A firm that wants a personal opening writes one into the summary, where
  // it is their words rather than a field we made them fill in.
  const greeting = 'Merhaba,';

  const weekly = input.cadence === 'weekly';
  const intro =
    input.entries.length === 1
      // A letter from their lawyer, not a newsletter. "Bülten" and "abonelik"
      // are the words a marketing list uses, and a client who reads them stops
      // reading the message as advice - which is the whole thing the firm is
      // paying for.
      ? `${weekly ? 'Bu hafta sizi' : 'Sizi'} ilgilendirdiğini düşündüğümüz bir mevzuat değişikliğini bilginize sunarız:`
      : `${weekly ? 'Bu hafta sizi' : 'Sizi'} ilgilendirdiğini düşündüğümüz ${input.entries.length} mevzuat değişikliğini bilginize sunarız:`;

  return {
    subjectTr: digestSubject(input.entries, now, 'tr', input.cadence ?? 'daily'),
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

  // Required by ETK and, just as practically, by the reader: somebody who cannot
  // find the way out uses the spam button instead, and that lands on the firm's
  // own domain reputation rather than ours.
  //
  // It says what the link does, because since 2026-09-25 it does more than stop
  // the mail: confirming it erases the reader's record at the firm. A link that
  // quietly deleted somebody's data would be the wrong kind of surprise, and
  // KVKK's transparency duty is not discharged by a link labelled "stop".
  parts.push('Bu bilgilendirmeleri almak istemiyorsanız tek tıkla durdurabilirsiniz.');
  parts.push('Onayladığınızda e-posta adresiniz bu listeden silinir:');
  parts.push(input.unsubscribeUrl);

  if (input.privacyNoticeUrl) {
    parts.push('');
    parts.push(`Kişisel verilerinizin işlenmesi hakkında: ${input.privacyNoticeUrl}`);
  }

  return parts.join('\n');
}

/** The letterhead's one line, and the link colour that goes with it. */
function brandStyles(input: DigestInput): { rule: string; link: string } {
  const color = brandColorOrNull(input.brandColor);
  return color
    ? { rule: `border-top:3px solid ${color};padding-top:20px;`, link: ` style="color:${color}"` }
    : { rule: '', link: '' };
}

function renderHtml(input: DigestInput, greeting: string, intro: string): string {
  const brand = brandStyles(input);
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
        `<a href="${safeHref(entry.sourceUrl)}"${brand.link}>Resmî metni görüntüle</a></p>`,
        '</li>',
      ].join('');
    })
    .join('');

  return [
    '<div style="font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;',
    `font-size:15px;line-height:1.6;color:#1a1a1a;max-width:640px;${brand.rule}">`,
    `<p>${escapeHtml(greeting)}</p>`,
    `<p>${escapeHtml(intro)}</p>`,
    `<ol style="padding-left:18px;margin:24px 0">${items}</ol>`,
    '<hr style="border:none;border-top:1px solid #e5e5e5;margin:24px 0">',
    '<p style="font-size:12px;color:#777">',
    'Bu bilgilendirmeleri almak istemiyorsanız ',
    `<a href="${safeHref(input.unsubscribeUrl)}">tek tıkla durdurabilirsiniz</a>; `,
    'onayladığınızda e-posta adresiniz bu listeden silinir.',
    input.privacyNoticeUrl
      ? ' Kişisel verilerinizin işlenmesi hakkında bilgi için ' +
        `<a href="${safeHref(input.privacyNoticeUrl)}">aydınlatma metnini</a> inceleyebilirsiniz.`
      : '',
    '</p>',
    '</div>',
  ].join('');
}

/* -------------------------------------------------------------------------- */
/* English and German                                                         */
/* -------------------------------------------------------------------------- */

/**
 * Everything a letter in English or German says around the lawyer's text. One
 * table per language, one renderer: the German letter is the English letter
 * with its words changed, not a second implementation that could drift from it.
 */
interface ForeignWords {
  lang: 'en' | 'de';
  locale: string;
  greeting: string;
  intro: (count: number, weekly: boolean) => string;
  weeklySubject: (date: string) => string;
  countSubject: (count: number, date: string) => string;
  urgentPrefix: string;
  urgentTag: string;
  officialTitle: string;
  notPrepared: string;
  source: string;
  number: string;
  published: string;
  viewOfficial: string;
  unsubscribeText: (url: string) => string;
  unsubscribeHtml: (link: string) => string;
  privacyText: (url: string) => string;
  privacyHtml: (link: string) => string;
}

const FOREIGN: Record<'en' | 'de', ForeignWords> = {
  en: {
    lang: 'en',
    locale: 'en-GB',
    greeting: 'Hello,',
    intro: (count, weekly) =>
      count === 1
        ? `We would like to bring to your attention a regulatory change${weekly ? ' this week' : ''} we believe is relevant to you:`
        : `We would like to bring to your attention ${count} regulatory changes${weekly ? ' this week' : ''} we believe are relevant to you:`,
    weeklySubject: (date) => `This week's regulatory updates — ${date}`,
    countSubject: (count, date) => `${count} regulatory updates — ${date}`,
    urgentPrefix: 'Urgent: ',
    urgentTag: 'URGENT',
    officialTitle: 'Official title (Turkish)',
    notPrepared: 'An English version of this update was not prepared. The Turkish text follows.',
    source: 'Source',
    number: 'No.',
    published: 'Published',
    viewOfficial: 'View the official text',
    unsubscribeText: (url) =>
      `To stop receiving these updates, use this one-click link. Confirming it also erases your ` +
      `address from this list: ${url}`,
    unsubscribeHtml: (link) =>
      `To stop receiving these updates, <a href="${link}">unsubscribe with one click</a>; ` +
      'confirming it also erases your address from this list.',
    privacyText: (url) => `How your personal data is processed: ${url}`,
    privacyHtml: (link) => ` For how your personal data is processed, see the <a href="${link}">privacy notice</a>.`,
  },
  de: {
    lang: 'de',
    locale: 'de-DE',
    greeting: 'Guten Tag,',
    intro: (count, weekly) =>
      count === 1
        ? `wir möchten Sie auf eine Rechtsänderung${weekly ? ' aus dieser Woche' : ''} aufmerksam machen, die Sie nach unserer Einschätzung betrifft:`
        : `wir möchten Sie auf ${count} Rechtsänderungen${weekly ? ' aus dieser Woche' : ''} aufmerksam machen, die Sie nach unserer Einschätzung betreffen:`,
    weeklySubject: (date) => `Rechtsänderungen dieser Woche — ${date}`,
    countSubject: (count, date) => `${count} Rechtsänderungen — ${date}`,
    urgentPrefix: 'Dringend: ',
    urgentTag: 'DRINGEND',
    officialTitle: 'Amtlicher Titel (Türkisch)',
    notPrepared: 'Eine deutsche Fassung dieser Mitteilung wurde nicht erstellt. Es folgt der türkische Text.',
    source: 'Quelle',
    number: 'Nr.',
    published: 'Veröffentlicht',
    viewOfficial: 'Amtlichen Text ansehen',
    unsubscribeText: (url) =>
      'Wenn Sie diese Mitteilungen nicht mehr erhalten möchten, können Sie sie mit einem Klick ' +
      `abbestellen. Mit der Bestätigung wird Ihre Adresse aus dieser Liste gelöscht: ${url}`,
    unsubscribeHtml: (link) =>
      'Wenn Sie diese Mitteilungen nicht mehr erhalten möchten, können Sie sie ' +
      `<a href="${link}">mit einem Klick abbestellen</a>; mit der Bestätigung wird Ihre Adresse ` +
      'aus dieser Liste gelöscht.',
    privacyText: (url) => `Zur Verarbeitung Ihrer personenbezogenen Daten: ${url}`,
    privacyHtml: (link) => ` Wie Ihre personenbezogenen Daten verarbeitet werden, lesen Sie in der <a href="${link}">Datenschutzerklärung</a>.`,
  },
};

function formatDateIn(words: ForeignWords, date: Date): string {
  return new Intl.DateTimeFormat(words.locale, { timeZone: TZ, day: 'numeric', month: 'long', year: 'numeric' }).format(date);
}

/**
 * The subject: one entry names itself by its translated subject, several are
 * counted. The Turkish title never leads the subject line - a reader deciding
 * whether to open it cannot read it.
 */
function foreignSubject(
  words: ForeignWords,
  entries: readonly DigestEntry[],
  now: Date,
  cadence: 'daily' | 'weekly' = 'daily',
): string {
  const first = entries[0];
  const urgent = entries.some((e) => e.isCritical);
  if (cadence === 'weekly') {
    const head = words.weeklySubject(formatDateIn(words, now));
    return urgent ? `${words.urgentPrefix}${head}` : head;
  }
  if (entries.length === 1 && first) {
    const head = first.translatedSubject ?? first.title;
    return first.isCritical ? `${words.urgentPrefix}${head}` : head;
  }
  const head = words.countSubject(entries.length, formatDateIn(words, now));
  return urgent ? `${words.urgentPrefix}${head}` : head;
}

/**
 * The digest for a client who reads English or German.
 *
 * Every entry shows the text the lawyer approved in that language. One approved
 * before the client read it has none, and is shown in Turkish under a sentence
 * that says so - sending a translation nobody approved is the thing approval
 * exists to prevent. The official title stays Turkish and is labelled as the
 * official title, because it is the name the client will be asked about.
 */
function renderForeign(words: ForeignWords, input: DigestInput, now: Date): RenderedDigest {
  const brand = brandStyles(input);
  const intro = words.intro(input.entries.length, input.cadence === 'weekly');

  const text: string[] = [words.greeting, '', intro, ''];
  for (const [index, entry] of input.entries.entries()) {
    text.push(`${index + 1}. ${entry.translatedSubject ?? entry.title}`);
    if (entry.isCritical) text.push(`   [${words.urgentTag}]`);
    text.push(`   ${words.officialTitle}: ${entry.title}`, '');
    if (entry.translatedBody) {
      text.push(entry.translatedBody.trim());
    } else {
      text.push(`(${words.notPrepared})`, '', entry.bodyTr.trim());
    }
    text.push('');
    text.push(`   ${words.source}: ${entry.sourceNameTr}${entry.officialRef ? ` — ${words.number} ${entry.officialRef}` : ''}`);
    if (entry.publishedAt) text.push(`   ${words.published}: ${formatDateIn(words, entry.publishedAt)}`);
    text.push(`   ${entry.sourceUrl}`, '', '---', '');
  }
  text.push(words.unsubscribeText(input.unsubscribeUrl));
  if (input.privacyNoticeUrl) text.push('', words.privacyText(input.privacyNoticeUrl));

  const items = input.entries
    .map((entry) => {
      const meta = [
        escapeHtml(entry.sourceNameTr),
        entry.officialRef ? `${words.number} ${escapeHtml(entry.officialRef)}` : null,
        entry.publishedAt ? escapeHtml(formatDateIn(words, entry.publishedAt)) : null,
      ]
        .filter((v): v is string => v !== null)
        .join(' &middot; ');
      const paragraphs = (value: string) =>
        value
          .trim()
          .split(/\n{2,}/)
          .map((p) => `<p style="margin:0 0 12px">${escapeHtml(p).replace(/\n/g, '<br>')}</p>`)
          .join('');
      const body = entry.translatedBody
        ? paragraphs(entry.translatedBody)
        : `<p style="margin:0 0 12px;color:#8a6d1d">${escapeHtml(words.notPrepared)}</p>` +
          `<div lang="tr">${paragraphs(entry.bodyTr)}</div>`;
      return [
        '<li style="margin:0 0 28px">',
        entry.isCritical ? `<div style="font-weight:600;color:#9b1c1c;margin-bottom:6px">${words.urgentTag}</div>` : '',
        `<h2 style="font-size:16px;margin:0 0 4px">${escapeHtml(entry.translatedSubject ?? entry.title)}</h2>`,
        `<p style="margin:0 0 10px;font-size:13px;color:#555">${escapeHtml(words.officialTitle)}: <span lang="tr">${escapeHtml(entry.title)}</span></p>`,
        body,
        `<p style="margin:0;font-size:13px;color:#555">${meta} &middot; `,
        `<a href="${safeHref(entry.sourceUrl)}"${brand.link}>${escapeHtml(words.viewOfficial)}</a></p>`,
        '</li>',
      ].join('');
    })
    .join('');

  const html = [
    `<div lang="${words.lang}" style="font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;`,
    `font-size:15px;line-height:1.6;color:#1a1a1a;max-width:640px;${brand.rule}">`,
    `<p>${escapeHtml(words.greeting)}</p>`,
    `<p>${escapeHtml(intro)}</p>`,
    `<ol style="padding-left:18px;margin:24px 0">${items}</ol>`,
    '<hr style="border:none;border-top:1px solid #e5e5e5;margin:24px 0">',
    '<p style="font-size:12px;color:#777">',
    words.unsubscribeHtml(safeHref(input.unsubscribeUrl)),
    input.privacyNoticeUrl ? words.privacyHtml(safeHref(input.privacyNoticeUrl)) : '',
    '</p>',
    '</div>',
  ].join('');

  return {
    subjectTr: foreignSubject(words, input.entries, now, input.cadence ?? 'daily'),
    textBody: text.join('\n'),
    htmlBody: html,
  };
}
