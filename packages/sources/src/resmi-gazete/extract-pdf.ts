import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';

/**
 * Reading a Gazette item that was published as a PDF.
 *
 * Half the relevant items in a typical issue are PDFs - measured on
 * 2026-09-04: two of four - and until now the pipeline skipped every one of
 * them. Those two were an EPDK board decision and a Court of Cassation ruling,
 * which is to say the parts a law firm would most want to hear about.
 *
 * The complication, measured on a real one (2026-09-09, issue 33365): the
 * Gazette's PDFs are produced by QuarkXPress and the body arrives as a
 * rasterised image mask. The header is real text; the substance is a picture of
 * text. So extraction has three possible answers, not two, and telling them
 * apart is the whole job:
 *
 *   text       - the body came out, and can be summarised and cited
 *   image_only - a real document we cannot read without OCR
 *   unreadable - not a PDF we can open at all
 *
 * `image_only` is deliberately not treated as failure. The document exists, the
 * lawyer needs to know it exists, and the citable URL is right there - so it is
 * recorded and surfaced without a summary. Being told "there is a Court of
 * Cassation ruling today, here it is, we could not read it" is worth a great
 * deal more than silence.
 *
 * OCR was considered and rejected for now. Every claim in a summary has to be
 * traceable to a verbatim quote in the source (CLAUDE.md test rules), and a
 * quote checked against OCR output is checked against a transcription that may
 * differ from the document a lawyer will be held to. A citation check that
 * passes against text nobody published is worse than no summary.
 */

export interface PdfExtraction {
  outcome: 'text' | 'image_only' | 'unreadable';
  /** Everything readable. For `image_only` this is the header alone. */
  bodyText: string;
  /** Title as printed, when the layout makes it identifiable. */
  title: string | null;
  /** Gazette issue number from the running header. */
  issueNumber: number | null;
  /** Document type from the header: TEBLİĞ, YÖNETMELİK, KURUL KARARI... */
  docType: string | null;
  pageCount: number;
  /** Why it could not be read, for the operator view. */
  noteTr?: string;
}

/**
 * Below this, a PDF is a header and nothing else.
 *
 * The measured document had 53 characters - a date, a masthead and an issue
 * number - against a body that was entirely image. A genuine instrument runs to
 * hundreds of characters in its first paragraph alone, so the gap between the
 * two cases is wide and a threshold here is not a fine judgement.
 */
const MIN_BODY_CHARS = 400;

export async function extractPdf(bytes: Uint8Array): Promise<PdfExtraction> {
  let doc: pdfjs.PDFDocumentProxy;
  try {
    doc = await pdfjs.getDocument({
      // A copy, because pdf.js transfers ownership of the buffer to its worker
      // and leaves the caller holding a detached, zero-length array.
      //
      // Measured, and the consequence is worse than it sounds. politeFetch
      // hashes the body *after* parsing it, so a detached buffer hashes to the
      // digest of the empty string - the same value for every PDF. With a unique
      // constraint on documents.content_hash, the first PDF would be stored and
      // every one after it silently discarded as a duplicate of it. PDFs would
      // look processed while only one was ever kept.
      data: bytes.slice(),
      // Silent: pdf.js warns loudly about the font tables in these documents,
      // and a log line per page teaches an operator to ignore the log.
      verbosity: 0,
      // No network, no system font probing: this runs in a worker that should
      // not reach anything the crawler did not fetch.
      disableFontFace: true,
      useSystemFonts: false,
    }).promise;
  } catch (error) {
    return {
      outcome: 'unreadable',
      bodyText: '',
      title: null,
      issueNumber: null,
      docType: null,
      pageCount: 0,
      noteTr: `PDF açılamadı: ${error instanceof Error ? error.message : String(error)}`,
    };
  }

  try {
    const pages: string[] = [];
    let imageMasks = 0;

    for (let n = 1; n <= doc.numPages; n += 1) {
      const page = await doc.getPage(n);
      pages.push(await pageText(page));
      imageMasks += await countImageMasks(page);
      page.cleanup();
    }

    const raw = pages.join('\n\n');
    const bodyText = normalisePdfText(raw);
    const header = readHeader(bodyText);

    // Short text plus a painted image is the signature of a rasterised body.
    // Either alone would be a weaker signal: a genuinely brief decision is
    // short without being an image, and a document can carry a logo without
    // being one.
    if (bodyText.length < MIN_BODY_CHARS && imageMasks > 0) {
      return {
        outcome: 'image_only',
        bodyText,
        ...header,
        pageCount: doc.numPages,
        noteTr:
          'PDF gövdesi taranmış görüntü olarak yayımlanmış; metin çıkarılamıyor. ' +
          'Belge kaydedildi ve kaynağa bağlantı verildi, özet üretilmedi.',
      };
    }

    // Opened cleanly, gave us its header, and still has almost no text in it.
    //
    // This is also a rasterised body - the mask count simply did not fire, which
    // happens when the scan is drawn as an inline image rather than a mask.
    // Measured on the Gazette's copy of KVKK decision 2026/1491
    // (20260813-3.pdf): sixty-three characters, the masthead and the words
    // "KURUL KARARI", and no masks counted.
    //
    // Calling that `unreadable` is what made a healthy source look broken. The
    // pipeline maps `unreadable` to an empty parse, an empty parse counts
    // towards the circuit breaker, and enough scanned decisions in a row would
    // have frozen resmigazete.gov.tr for a day - over documents the institution
    // published exactly as it meant to. `unreadable` now means what its own
    // comment says: a PDF we could not open at all.
    if (bodyText.length < MIN_BODY_CHARS) {
      return {
        outcome: 'image_only',
        bodyText,
        ...header,
        pageCount: doc.numPages,
        noteTr:
          `PDF açıldı ama gövdeden yalnızca ${bodyText.length} karakter çıktı; ` +
          'metin katmanı yok, taranmış görüntü olarak yayımlanmış. Belge ' +
          'kaydedildi ve kaynağa bağlantı verildi, özet üretilmedi.',
      };
    }

    return { outcome: 'text', bodyText, ...header, pageCount: doc.numPages };
  } finally {
    // `cleanup`, never `destroy`.
    //
    // In Node pdf.js runs on a shared fake worker, and destroying the loading
    // task tears that worker down for the whole process - so the first PDF of a
    // run succeeds and every one after it fails with "Cannot transfer object of
    // unsupported type". Measured: call 1 image_only, calls 2 and 3 unreadable.
    // In production that would have meant reading exactly one PDF per crawl
    // pass, silently, while reporting the rest as broken documents.
    //
    // `cleanup` releases this document's own caches and leaves the worker for
    // the next one, which is what a long-running worker wants.
    doc.cleanup();
  }
}

/**
 * One page, in reading order.
 *
 * pdf.js returns positioned fragments in whatever order the producer wrote
 * them, so the y coordinate is what recovers lines: fragments sharing a
 * baseline belong together, and a change of baseline is a line break. Joining
 * the fragments in array order instead would interleave a two-column layout
 * into nonsense.
 */
async function pageText(page: pdfjs.PDFPageProxy): Promise<string> {
  const content = await page.getTextContent();

  interface Fragment {
    x: number;
    y: number;
    text: string;
  }

  const fragments: Fragment[] = [];
  for (const item of content.items) {
    if (!('str' in item) || item.str === '') continue;
    fragments.push({
      x: Math.round(item.transform[4] as number),
      // Rounded to two points: the same visual line can differ by a fraction
      // where a producer nudges a glyph, and an exact comparison would split it.
      y: Math.round((item.transform[5] as number) / 2) * 2,
      text: item.str,
    });
  }

  const byLine = new Map<number, Fragment[]>();
  for (const fragment of fragments) {
    const line = byLine.get(fragment.y) ?? [];
    line.push(fragment);
    byLine.set(fragment.y, line);
  }

  return [...byLine.entries()]
    // Descending y: PDF coordinates start at the bottom of the page.
    .sort((a, b) => b[0] - a[0])
    .map(([, line]) =>
      line
        .sort((a, b) => a.x - b.x)
        .map((f) => f.text)
        .join(''),
    )
    .join('\n');
}

/** How much of the page is painted rather than written. */
async function countImageMasks(page: pdfjs.PDFPageProxy): Promise<number> {
  const ops = await page.getOperatorList();
  const painting = new Set([
    pdfjs.OPS.paintImageMaskXObject,
    pdfjs.OPS.paintImageXObject,
    pdfjs.OPS.paintInlineImageXObject,
  ]);
  return ops.fnArray.filter((fn) => painting.has(fn)).length;
}

/**
 * The running header every Gazette page carries.
 *
 * Format, measured: `9 Eylül 2026 ÇARŞAMBA   Resmî Gazete   Sayı : 33365`, with
 * the document type on its own line above it.
 */
function readHeader(text: string): {
  title: string | null;
  issueNumber: number | null;
  docType: string | null;
} {
  const issue = /Say[ıi]\s*:?\s*(\d{4,6})/.exec(text);

  const docTypes = [
    'YÖNETMELİK', 'TEBLİĞ', 'KARAR', 'GENELGE', 'KURUL KARARI', 'KURUL KARARLARI',
    'CUMHURBAŞKANI KARARI', 'YÖNETMELİKLER', 'TEBLİĞLER', 'ANAYASA MAHKEMESİ KARARI',
    'YARGITAY KARARI', 'DANIŞTAY KARARI', 'MİLLETLERARASI ANDLAŞMA',
  ];
  const upper = text.toUpperCase();
  const docType = docTypes.find((t) => upper.includes(t)) ?? null;

  // The first line long enough to be a title and not part of the masthead -
  // and made of letters: a heading set in a font with no Unicode map comes back
  // as control characters, and is not a title because it is long.
  const title =
    text
      .split('\n')
      .map((l) => l.trim())
      .find(
        (l) =>
          l.length > 20 &&
          readableText(l) !== null &&
          !/Resm[îi]\s*Gazete/i.test(l) &&
          !/Say[ıi]\s*:/.test(l) &&
          !docTypes.includes(l.toUpperCase()),
      ) ?? null;

  return {
    title,
    issueNumber: issue?.[1] ? Number(issue[1]) : null,
    docType,
  };
}

/**
 * Text a person can read, or null.
 *
 * Measured 2026-09-19: the Gazette sets some headings in a font whose glyphs
 * carry no Unicode mapping, and pdf.js hands those back as control characters
 * ("\u0004\u0017 \u0015\u0014..."). The title heuristic took them for the
 * first long line of the page: thirteen of the fifteen Gazette PDFs stored had
 * such a title, and it went wherever a title goes - the panel, the calendar,
 * the summariser's prompt.
 */
export function readableText(line: string | null | undefined): string | null {
  if (!line) return null;
  // Control characters (a tab or a line break aside), private-use glyphs and the replacement character.
  if (/[\p{Cc}\p{Co}\uFFFD]/u.test(line.replace(/[\t\n\r]/g, ' '))) return null;
  const letters = line.match(/\p{L}/gu)?.length ?? 0;
  return letters >= 3 ? line : null;
}

/**
 * Undo what a typesetter does to text.
 *
 * QuarkXPress hyphenates across line breaks and emits non-breaking and
 * zero-width spaces freely. Left alone, a citation check looking for a verbatim
 * quote would fail on a word the document splits in half - which would discard
 * a correct summary for a typographic reason.
 */
export function normalisePdfText(text: string): string {
  return text
    // A hyphen at end of line, rejoined. Only where a lowercase letter follows,
    // so a genuine compound like "e-posta" survives.
    .replace(/([a-zçğıöşü])[-­]\s*\n\s*([a-zçğıöşü])/gu, '$1$2')
    .replace(/[\u00A0\u200B\uFEFF]/g, ' ')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .split('\n')
    .map((line) => line.trim())
    .join('\n')
    .trim();
}

/** Did enough come out to summarise and cite? */
export function looksExtractedPdf(extraction: PdfExtraction): boolean {
  return extraction.outcome === 'text';
}
