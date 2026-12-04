/**
 * An approved text, as an article for the firm's own website - or a week of
 * them as one.
 *
 * Firms already publish their legal updates on their own site, and edit them
 * there. So the product does not publish anything: it hands the approved text
 * over in the shapes a website takes - HTML to paste into WordPress or Wix,
 * Markdown for a static site, a Word file for whoever runs the site - and the
 * firm's own editor, fonts and colours take it from there.
 *
 * Everything here runs in the browser. The letterhead that goes into a Word
 * file (a logo, the firm's name, a signature) never leaves it: the product
 * holds no names, addresses or signatures (CLAUDE.md red line 6), and an export
 * built on the firm's own device does not need us to.
 *
 * One block model, three writers: the same article reads the same in HTML,
 * Markdown and Word, and a fix to what an article contains is made once.
 */

export type Block =
  | { kind: 'title'; text: string }
  /** A small line under a title: where and when it was published. */
  | { kind: 'meta'; text: string }
  | { kind: 'heading'; text: string }
  | { kind: 'paragraph'; text: string }
  | { kind: 'list'; items: string[] }
  /** "Kaynak: <a>…</a>" - the way back to the official text. */
  | { kind: 'source'; lead: string; label: string; href: string }
  /** The information-only note; set apart, in italics. */
  | { kind: 'note'; text: string }
  | { kind: 'signature'; lines: string[] }
  /** Between the items of a compilation. */
  | { kind: 'rule' };

export type ExportLanguage = 'tr' | 'en' | 'de';

/** One approved text and what it is about. */
export interface ArticleSource {
  subject: string;
  /** The approved text; paragraphs separated by a blank line. */
  body: string;
  officialTitle: string;
  sourceNameTr: string;
  officialRef: string;
  sourceUrl: string;
  /** YYYY-MM-DD or an ISO timestamp. */
  publishedAt: string;
  /** From the compliance calendar: the dates the text itself gives. */
  dates: readonly { kind: 'effective' | 'deadline'; dueOn: string }[];
}

/** The firm's letterhead, from this browser only. */
export interface Letterhead {
  firmName: string;
  /** Lines under the article: a name, a title, a telephone - the firm's to write. */
  signature: string;
  /** A PNG or JPEG as a data URL; Word only. */
  logoDataUrl: string | null;
}

export interface ArticleOptions {
  language: ExportLanguage;
  includeSource: boolean;
  includeDates: boolean;
  includeDisclaimer: boolean;
  /** Null, or a letterhead whose name and signature close the article. */
  letterhead: Letterhead | null;
}

const MONTHS: Record<ExportLanguage, string[]> = {
  tr: ['Ocak', 'Şubat', 'Mart', 'Nisan', 'Mayıs', 'Haziran', 'Temmuz', 'Ağustos', 'Eylül', 'Ekim', 'Kasım', 'Aralık'],
  en: ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'],
  de: ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember'],
};

/**
 * A date as a citation writes it. Read from the string rather than through
 * `Date`, so a YYYY-MM-DD is the day it says whatever the viewer's time zone.
 */
export function formatDay(value: string, language: ExportLanguage): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(value);
  if (!m) return value;
  const [, y, mo, d] = m;
  // German writes the day as an ordinal: "1. Januar 2027".
  return `${Number(d)}${language === 'de' ? '.' : ''} ${MONTHS[language][Number(mo) - 1]} ${y}`;
}

const LABELS = {
  tr: {
    dates: 'Önemli tarihler',
    effective: 'Yürürlük',
    deadline: 'Son tarih',
    source: 'Kaynak:',
    disclaimer: 'Bu yazı genel bilgilendirme amaçlıdır; hukuki görüş niteliği taşımaz.',
  },
  en: {
    dates: 'Key dates',
    effective: 'In force',
    deadline: 'Deadline',
    source: 'Source:',
    disclaimer: 'This article is for general information only and does not constitute legal advice.',
  },
  de: {
    dates: 'Wichtige Termine',
    effective: 'Inkrafttreten',
    deadline: 'Frist',
    source: 'Quelle:',
    disclaimer: 'Dieser Beitrag dient ausschließlich der allgemeinen Information und stellt keine Rechtsberatung dar.',
  },
} as const;

export function paragraphsOf(text: string): string[] {
  return text
    .replace(/\r\n/g, '\n')
    .split(/\n\s*\n/)
    .map((p) => p.trim())
    .filter((p) => p.length > 0);
}

function metaLine(src: ArticleSource, language: ExportLanguage): string {
  return [src.sourceNameTr, src.officialRef, formatDay(src.publishedAt, language)].filter(Boolean).join(' · ');
}

/** The body of one item: text, dates, source - shared by an article and a compilation. */
function itemBlocks(src: ArticleSource, options: ArticleOptions): Block[] {
  const labels = LABELS[options.language];
  const blocks: Block[] = paragraphsOf(src.body).map((text) => ({ kind: 'paragraph', text }));

  if (options.includeDates && src.dates.length > 0) {
    const sorted = [...src.dates].sort((a, b) => a.dueOn.localeCompare(b.dueOn));
    blocks.push({ kind: 'heading', text: labels.dates });
    blocks.push({
      kind: 'list',
      items: sorted.map((d) => `${d.kind === 'effective' ? labels.effective : labels.deadline}: ${formatDay(d.dueOn, options.language)}`),
    });
  }

  if (options.includeSource) {
    blocks.push({
      kind: 'source',
      lead: labels.source,
      label: `${src.officialTitle} (${src.sourceNameTr}, ${formatDay(src.publishedAt, options.language)})`,
      href: src.sourceUrl,
    });
  }
  return blocks;
}

function closingBlocks(options: ArticleOptions): Block[] {
  const blocks: Block[] = [];
  if (options.includeDisclaimer) blocks.push({ kind: 'note', text: LABELS[options.language].disclaimer });
  const lh = options.letterhead;
  if (lh) {
    const lines = [lh.firmName.trim(), ...lh.signature.split(/\r?\n/).map((l) => l.trim())].filter((l) => l.length > 0);
    if (lines.length > 0) blocks.push({ kind: 'signature', lines });
  }
  return blocks;
}

/** One approved text as an article. */
export function articleBlocks(src: ArticleSource, options: ArticleOptions): Block[] {
  return [
    { kind: 'title', text: src.subject },
    { kind: 'meta', text: metaLine(src, options.language) },
    ...itemBlocks(src, options),
    ...closingBlocks(options),
  ];
}

/** A week of approved texts as one article: a title, an opening, then each item under its own heading. */
export function compilationBlocks(
  title: string,
  intro: string,
  items: readonly ArticleSource[],
  options: ArticleOptions,
): Block[] {
  const blocks: Block[] = [{ kind: 'title', text: title }];
  for (const text of paragraphsOf(intro)) blocks.push({ kind: 'paragraph', text });
  items.forEach((item, index) => {
    if (index > 0 || blocks.length > 1) blocks.push({ kind: 'rule' });
    blocks.push({ kind: 'heading', text: item.subject });
    blocks.push({ kind: 'meta', text: metaLine(item, options.language) });
    // Dates inside a compilation go under the item, without a second heading level.
    for (const block of itemBlocks(item, options)) {
      blocks.push(block.kind === 'heading' ? { kind: 'paragraph', text: `${block.text}:` } : block);
    }
  });
  return [...blocks, ...closingBlocks(options)];
}

/** A file name a desktop and a CMS media library both accept. */
export function fileNameFor(title: string, extension: string): string {
  const map: Record<string, string> = { ç: 'c', ğ: 'g', ı: 'i', ö: 'o', ş: 's', ü: 'u', â: 'a', î: 'i', û: 'u' };
  const slug = title
    .toLocaleLowerCase('tr')
    .replace(/[çğıöşüâîû]/g, (c) => map[c] ?? c)
    // "7–13 Eylül" is a range; the dash keeps the numbers apart.
    .replace(/[–—]/g, '-')
    .normalize('NFKD')
    .replace(/[^\w\s-]/g, '')
    .trim()
    .replace(/[\s_]+/g, '-')
    .replace(/-+/g, '-')
    .slice(0, 72)
    .replace(/-$/, '');
  return `${slug || 'mevzuat'}.${extension}`;
}
