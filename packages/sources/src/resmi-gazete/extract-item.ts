import * as cheerio from 'cheerio';

/**
 * Extractor for a single Official Gazette item (`eskiler/YYYY/MM/YYYYMMDD-N.htm`).
 *
 * Two things about these pages drive the whole design.
 *
 * First, they are **not UTF-8**: they declare `charset=Windows-1254`. Decoding
 * them as UTF-8 silently mangles every Turkish character, and that damage would
 * travel all the way into a summary a lawyer signs off on. So we decode from
 * bytes using the declared charset rather than accepting a string.
 *
 * Second, they are Microsoft Word exports, so most of the markup is `mso-*`
 * styling and Office XML that has nothing to do with the legislation.
 */

/** Turkish government pages predate UTF-8; this is the right default here. */
const DEFAULT_CHARSET = 'windows-1254';

const CHARSET_ALIASES: Record<string, string> = {
  'iso-8859-9': 'windows-1254', // Latin-5: same repertoire for Turkish
  'windows-1254': 'windows-1254',
  'utf-8': 'utf-8',
  utf8: 'utf-8',
};

/** Marker inserted at element boundaries; absent from real content. */
const BLOCK_MARKER = '␞';

/**
 * Read the declared charset from the first bytes of the document.
 *
 * Scans the head as latin1 - safe because a meta tag is pure ASCII - so we can
 * learn the encoding before committing to one.
 */
export function detectCharset(bytes: Uint8Array): string {
  const head = Buffer.from(bytes.subarray(0, 4096)).toString('latin1');
  const match =
    /charset\s*=\s*["']?\s*([\w-]+)/i.exec(head) ??
    /encoding\s*=\s*["']\s*([\w-]+)/i.exec(head);

  const declared = match?.[1]?.toLowerCase();
  if (declared && declared in CHARSET_ALIASES) {
    return CHARSET_ALIASES[declared] as string;
  }
  return DEFAULT_CHARSET;
}

export function decodeDocument(bytes: Uint8Array): string {
  const charset = detectCharset(bytes);
  try {
    return new TextDecoder(charset).decode(bytes);
  } catch {
    // An unknown label must not lose the document; Latin-5 keeps Turkish intact.
    return new TextDecoder(DEFAULT_CHARSET).decode(bytes);
  }
}

export interface GazetteItem {
  /** Heading of the instrument, e.g. the full name of the regulation. */
  title: string | null;
  /** YÖNETMELİK, TEBLİĞ, KARAR ... as printed on the page. */
  docType: string | null;
  /** Who issued it, e.g. "Türkiye Cumhuriyet Merkez Bankasından". */
  authority: string | null;
  /** Publication date as printed, e.g. "4 Eylül 2026". */
  publishedLabel: string | null;
  issueNumber: number | null;
  /**
   * The clean text of the instrument. This is what the summariser reads and what
   * the lawyer is shown beside the summary, so it must be faithful.
   */
  bodyText: string;
}

/**
 * Word's exports carry an XML island and a stylesheet before the real content,
 * which flatten into strings like
 * "Print 120 1 1 Clean Clean 21 false false false MicrosoftInternetExplorer4".
 * Left in, this noise leads the summariser and pollutes the text shown to the
 * lawyer.
 */
const WORD_PREAMBLE =
  /^[\s\S]{0,600}?(?=\d{1,2}\s+\p{L}+\s+\d{4}\s+\p{Lu}+\s+Resm)/u;

export function extractItem(bytes: Uint8Array): GazetteItem {
  const html = decodeDocument(bytes);
  const $ = cheerio.load(html);

  // Remove everything that is presentation or Office metadata, not content.
  $('script, style, xml, link, meta').remove();

  // Mark block boundaries before flattening. Word wraps lines mid-sentence, so
  // the source's own newlines are meaningless; only element boundaries say where
  // a paragraph really ends. Without this a phrase like "biyometrik yöntemlerle"
  // stays split across a line and no longer matches the source, which would also
  // break citation verification.
  $('p, div, br, tr, li, h1, h2, h3, h4').each((_, el) => {
    $(el).after(BLOCK_MARKER);
  });

  const raw = $('body').length ? $('body').text() : $.root().text();
  const text = normaliseWhitespace(raw).replace(WORD_PREAMBLE, '').trim();

  return {
    title: findTitle(text),
    docType: findDocType(text),
    authority: findAuthority(text),
    publishedLabel: /(\d{1,2}\s+\p{L}+\s+\d{4})/u.exec(text)?.[1] ?? null,
    issueNumber: readIssueNumber(text),
    bodyText: text,
  };
}

function normaliseWhitespace(text: string): string {
  return text
    // Every run of source whitespace collapses to a single space: the line breaks
    // Word leaves inside sentences carry no meaning.
    //
    // The non-breaking and zero-width spaces are load-bearing - the Gazette's
    // pages are Word exports and are full of both - but written as escapes
    // rather than as the characters themselves. A literal invisible character in
    // a character class is indistinguishable from a typo in review, and survives
    // a copy-paste through an editor that normalises it only by luck.
    .replace(/[\s\u00A0\u200B\uFEFF]+/g, ' ')
    // Only the markers we inserted at element boundaries become newlines.
    .replace(new RegExp(`\\s*${BLOCK_MARKER}\\s*`, 'g'), '\n')
    .replace(/\n{3,}/g, '\n\n')
    .split('\n')
    .map((line) => line.trim())
    .join('\n')
    .trim();
}

function readIssueNumber(text: string): number | null {
  const match = /Say[ıi]\s*:?\s*(\d{4,6})/i.exec(text);
  return match?.[1] ? Number(match[1]) : null;
}

const DOC_TYPES = [
  'CUMHURBAŞKANI KARARI', 'İLKE KARARI', 'YÖNETMELİK', 'TEBLİĞ',
  'GENELGE', 'YÖNERGE', 'ESASLAR', 'KANUN', 'KARAR',
];

function findDocType(text: string): string | null {
  // Longest first, so "CUMHURBAŞKANI KARARI" is not reported as "KARAR".
  for (const type of [...DOC_TYPES].sort((a, b) => b.length - a.length)) {
    if (text.includes(type)) return type;
  }
  return null;
}

/** "Türkiye Cumhuriyet Merkez Bankasından:" - the issuing body, before the title. */
function findAuthority(text: string): string | null {
  const match = /([\p{Lu}][\p{L}\s.]{4,80}?(?:ndan|nden|ından|inden|undan|ünden))\s*:/u.exec(text);
  return match?.[1]?.trim() ?? null;
}

/**
 * The instrument's own heading is set in capitals, immediately before the first
 * numbered article. Matching on that shape is far more robust than trusting
 * Word's class names, which differ from document to document.
 */
function findTitle(text: string): string | null {
  const flat = text.replace(/\n/g, ' ');
  const match = /([\p{Lu}][\p{Lu}\s,'’()-]{25,300}?)\s*(?=MADDE\s*\d)/u.exec(flat);
  const candidate = match?.[1]?.replace(/\s+/g, ' ').trim();
  if (!candidate) return null;
  // Drop a leading document-type heading that runs into the title.
  const cleaned = candidate.replace(new RegExp(`^(?:${DOC_TYPES.join('|')})\\s+`, 'u'), '');
  return cleaned.length >= 20 ? cleaned : candidate;
}

/**
 * Did extraction actually produce legislation, or an error page dressed as HTTP 200?
 *
 * This is the check behind the `empty_parse` failure kind. A crawler that trusts
 * the status code records success and produces nothing, and nobody finds out
 * until a client asks why they were not told about something.
 */
export function looksExtracted(item: GazetteItem): boolean {
  if (item.bodyText.length < 200) return false;
  // Every instrument published in the Gazette has numbered articles, or is a
  // decision that cites them.
  return /MADDE\s*\d|Madde\s*\d|KARAR\s|hükümlerini/u.test(item.bodyText);
}
