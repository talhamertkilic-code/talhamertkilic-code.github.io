import { decodeEntities } from './announcement.js';

/**
 * The readable text of an institution's detail page.
 *
 * The Gazette gets its own extractor because its pages have a known container.
 * Everywhere else we are reading a different CMS each time, so this works by
 * removing what is definitely not the document - script, style, nav, header,
 * footer, aside - and then taking the largest remaining block of prose.
 *
 * Largest block rather than whole page, and that choice is load-bearing. These
 * sites wrap a four-paragraph announcement in nine hundred words of menu, and a
 * summariser handed the menu will faithfully summarise the menu. Worse, the
 * citation check would pass: every quote it produced really would appear in the
 * text we gave it.
 */

const STRIP_RE = [
  /<script[\s\S]*?<\/script>/gi,
  /<style[\s\S]*?<\/style>/gi,
  /<noscript[\s\S]*?<\/noscript>/gi,
  /<nav[\s\S]*?<\/nav>/gi,
  /<header[\s\S]*?<\/header>/gi,
  /<footer[\s\S]*?<\/footer>/gi,
  /<aside[\s\S]*?<\/aside>/gi,
  /<form[\s\S]*?<\/form>/gi,
  /<svg[\s\S]*?<\/svg>/gi,
  /<!--[\s\S]*?-->/g,
];

/** Containers a Turkish institution's CMS is likely to put the body in. */
const CONTENT_RE = [
  /<(?:main|article)\b[^>]*>([\s\S]*?)<\/(?:main|article)>/i,
  /<div[^>]*class="[^"]*(?:icerik|content|detay|detail|entry|post-body)[^"]*"[^>]*>([\s\S]*?)<\/div>\s*(?:<\/div>|<\/section>|<\/main>)/i,
];

export interface ArticleExtraction {
  title: string | null;
  bodyText: string;
  /** Which route produced the text, so a thin result can be explained later. */
  via: 'container' | 'largest-block' | 'whole-page';
  /**
   * PDFs linked from the page, absolute.
   *
   * Several of these institutions publish the announcement *as* a PDF and use
   * the HTML page only as a wrapper: SGK's detail pages carry a title, a
   * directorate, a date and a link, and nothing else. Without this the pass
   * reads the wrapper, finds no document, and reports a working source as
   * unreadable.
   */
  pdfLinks: string[];
}

export function extractArticle(html: string, baseUrl = ''): ArticleExtraction {
  let cleaned = html;
  for (const re of STRIP_RE) cleaned = cleaned.replace(re, ' ');

  const title = firstHeading(cleaned) ?? titleTag(html);
  const pdfLinks = collectPdfLinks(html, baseUrl);

  for (const re of CONTENT_RE) {
    const inner = re.exec(cleaned)?.[1];
    if (inner) {
      const text = blockText(inner);
      if (text.length >= MIN_ARTICLE_CHARS) {
        return { title, bodyText: text, via: 'container', pdfLinks };
      }
    }
  }

  // No recognised container. Take the densest paragraph run instead of the whole
  // page, because the whole page is mostly navigation.
  const largest = largestTextBlock(cleaned);
  if (largest.length >= MIN_ARTICLE_CHARS) {
    return { title, bodyText: largest, via: 'largest-block', pdfLinks };
  }

  return { title, bodyText: blockText(cleaned), via: 'whole-page', pdfLinks };
}

/** Roughly a short announcement. Below this we have captured furniture. */
const MIN_ARTICLE_CHARS = 400;

/**
 * Is this enough of a document to summarise?
 *
 * The success test for the fetch, in the same place every other source puts it.
 * Four hundred characters is roughly a short announcement; below that we have
 * almost certainly captured a menu or an error page, and a summary built on
 * either is worse than telling the lawyer we could not read it.
 */
export function looksLikeArticle(extraction: ArticleExtraction): boolean {
  // `whole-page` is never an article, however long it is.
  //
  // Measured on SGK: the fallback returned 1,189 characters that were the site's
  // main menu, the accessibility panel and a one-line title. It passed a plain
  // length check, went to the summariser, and the summariser did what it was
  // asked - it summarised a menu. The citation check even passed, because every
  // quote really did appear in the text we handed over.
  //
  // A length gate cannot catch that. Failing to find a content container *is*
  // the finding: we did not locate the document.
  return extraction.via !== 'whole-page' && extraction.bodyText.length >= MIN_ARTICLE_CHARS;
}

/* ------------------------------------------------------------------ */

function collectPdfLinks(html: string, baseUrl: string): string[] {
  const links = new Set<string>();
  for (const match of html.matchAll(/href="([^"]+\.pdf[^"]*)"/gi)) {
    const href = match[1];
    if (!href) continue;
    try {
      links.add(baseUrl ? new URL(decodeEntities(href), baseUrl).toString() : decodeEntities(href));
    } catch {
      // A malformed href is not worth a throw; the page may still be readable.
    }
  }
  return [...links];
}

function blockText(html: string): string {
  return decodeEntities(
    html
      .replace(/<\/(?:p|div|li|tr|h[1-6]|br)>/gi, '\n')
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<[^>]+>/g, ' '),
  )
    // Non-breaking space written as \u00a0: these pages are full of them, and a
    // literal one here is invisible in a diff.
    .replace(/[ \t\u00a0]+/g, ' ')
    .replace(/\n\s*\n\s*\n+/g, '\n\n')
    .split('\n')
    .map((line) => line.trim())
    .join('\n')
    .trim();
}

function largestTextBlock(html: string): string {
  // Paragraphs and list items are where prose lives on these sites; the menus
  // are anchors inside list items, which lose to real paragraphs on length.
  const blocks = [...html.matchAll(/<(p|div|section)\b[^>]*>([\s\S]*?)<\/\1>/gi)]
    .map((m) => blockText(m[2] ?? ''))
    .filter((text) => text.length > 0);

  let best = '';
  for (const block of blocks) if (block.length > best.length) best = block;
  return best;
}

function firstHeading(html: string): string | null {
  const match = /<h1\b[^>]*>([\s\S]*?)<\/h1>/i.exec(html);
  const text = match ? blockText(match[1] ?? '') : '';
  return text.length > 3 ? text.replace(/\s+/g, ' ') : null;
}

function titleTag(html: string): string | null {
  const match = /<title\b[^>]*>([\s\S]*?)<\/title>/i.exec(html);
  if (!match) return null;
  // "Başlık | Kurum Adı" - the institution's name is on every page and adds
  // nothing to a title the lawyer is about to read next to that institution's
  // name anyway.
  const text = decodeEntities(match[1] ?? '').replace(/\s+/g, ' ').trim();
  const head = text.split('|')[0]?.trim() ?? text;
  return head.length > 3 ? head : null;
}
