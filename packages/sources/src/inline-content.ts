import { decodeEntities, htmlToText } from './announcement.js';

/**
 * What to do with a post body that arrived inside the list answer.
 *
 * Three shapes, measured on the Hazine ve Maliye Bakanlığı portal 2026-09-12:
 *
 *   - Real text. MASAK's announcements carry their whole body; HMB's cash
 *     realisation notices are three hundred characters of genuine content.
 *   - A wrapper around one PDF. "Duyuruyu indirmek için tıklayınız." - thirty-
 *     four characters and a link. The document is the PDF.
 *   - Neither: no text worth reading and no single attachment to follow.
 *
 * The thresholds are lower than the page extractor's on purpose. That one is
 * guarding against a scraped page's navigation passing for content; an API
 * body has no navigation in it, so a short body is a short announcement rather
 * than a menu.
 */

export type InlineContent =
  | { kind: 'text'; bodyText: string }
  | { kind: 'attachment'; url: string }
  | { kind: 'unreadable'; reasonTr: string };

/** Enough prose that the post is the announcement, whatever else it links to. */
const SUBSTANTIAL = 200;
/** Short, but a sentence or two of real content rather than a link label. */
const MINIMUM = 80;

export function readInlineContent(html: string, baseUrl: string): InlineContent {
  const bodyText = htmlToText(html);
  const pdfs = pdfLinksIn(html, baseUrl);

  // Substantial text is the announcement even when it also links an annex: it
  // is the institution's own wording, and the annex is what it refers to.
  if (bodyText.length >= SUBSTANTIAL) return { kind: 'text', bodyText };

  // "Click here to download" and a single file. The file is the document.
  if (pdfs.length === 1) return { kind: 'attachment', url: pdfs[0]! };

  if (bodyText.length >= MINIMUM) return { kind: 'text', bodyText };

  return {
    kind: 'unreadable',
    reasonTr:
      pdfs.length > 1
        ? `Gönderide metin yok, ${pdfs.length} ekli PDF var — hangisi olduğu belirsiz, okunmadı`
        : 'Gönderide okunabilir metin ve ekli belge yok',
  };
}

function pdfLinksIn(html: string, baseUrl: string): string[] {
  const links = new Set<string>();
  for (const match of html.matchAll(/href="([^"]+\.pdf[^"]*)"/gi)) {
    try {
      links.add(new URL(decodeEntities(match[1]!), baseUrl).toString());
    } catch {
      // A malformed href is not worth a throw; the body may still be readable.
    }
  }
  return [...links];
}
