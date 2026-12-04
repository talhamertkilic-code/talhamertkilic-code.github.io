import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { extractPdf, looksExtractedPdf, normalisePdfText, readableText } from './extract-pdf.js';

/**
 * Against a recorded copy of a real Gazette PDF, never the live site
 * (CLAUDE.md test rules).
 *
 * The fixture is issue 33365 of 9 September 2026: a communiqué revoking a
 * payment institution's licence. It was chosen because it is ordinary - and
 * because it turned out to demonstrate the thing that makes this extractor
 * necessary, which is that the Gazette publishes its PDF bodies as rasterised
 * images.
 */
const fixture = new Uint8Array(
  readFileSync(
    join(dirname(fileURLToPath(import.meta.url)), '../../fixtures/resmi-gazete/karar-2026-09-09.pdf'),
  ),
);

describe('a Gazette PDF whose body is a scan', () => {
  /**
   * The finding that shaped the design. Measured: 53 characters of real text -
   * date, masthead, issue number - against a body drawn as an image mask.
   *
   * It matters because it is a whole class of document, and because the
   * alternative reading ("the extractor is broken") would send somebody looking
   * for a bug that is not there.
   */
  it('recognises that the text is a picture rather than reporting a failure', async () => {
    const result = await extractPdf(fixture);

    expect(result.outcome).toBe('image_only');
    expect(result.noteTr).toContain('taranmış görüntü');
  });

  /**
   * `image_only` is not failure. The document exists, the lawyer needs to know
   * it exists, and the citable URL is in the index - so what can be read is
   * kept and the item is surfaced without a summary. Being told "there is a
   * Court of Cassation ruling today, here it is, we could not read it" is worth
   * a great deal more than silence.
   */
  it('still recovers the header, so the item can be identified', async () => {
    const result = await extractPdf(fixture);

    expect(result.issueNumber).toBe(33365);
    expect(result.docType).toBe('TEBLİĞ');
    expect(result.bodyText).toContain('Resmî Gazete');
  });

  it('reads Turkish characters correctly where there is text at all', async () => {
    const result = await extractPdf(fixture);
    // The header alone proves the glyph mapping works: pdf.js warns about the
    // font tables in these documents, and it would be easy to conclude the
    // encoding is broken when it is the body that is missing, not the mapping.
    expect(result.bodyText).toMatch(/TEBLİĞ/);
    expect(result.bodyText).toMatch(/Eylül/);
  });

  /**
   * The gate the pipeline reads. A summary must be traceable to a verbatim
   * quote in its source, and there is no source text here to quote - so this
   * document must never reach the summariser.
   */
  it('is not treated as extracted, so nothing is summarised from it', async () => {
    expect(looksExtractedPdf(await extractPdf(fixture))).toBe(false);
  });

  it('reports the page count', async () => {
    expect((await extractPdf(fixture)).pageCount).toBe(1);
  });

  /**
   * pdf.js transfers ownership of the buffer to its worker, leaving the caller
   * with a detached, zero-length array. That is not a tidiness problem:
   * politeFetch hashes the body *after* parsing it, so a detached buffer hashes
   * to the digest of the empty string - the same value for every PDF. With a
   * unique constraint on documents.content_hash, the first PDF would be stored
   * and every one after it discarded as a duplicate. PDFs would look processed
   * while only one was ever kept.
   */
  it("leaves the caller's buffer intact, so the content hash is still the document's", async () => {
    const bytes = new Uint8Array(fixture);
    const before = bytes.byteLength;

    await extractPdf(bytes);

    expect(bytes.byteLength).toBe(before);
    expect(bytes.byteLength).toBeGreaterThan(0);
  });

  /**
   * The worker processes many PDFs per crawl pass. An extractor that only works
   * once would read the first document of a run and report every one after it as
   * broken - and the failure would look like the institution's fault.
   */
  it('reads several documents in a row', async () => {
    for (let i = 0; i < 3; i += 1) {
      const result = await extractPdf(new Uint8Array(fixture));
      expect(result.outcome, `call ${i + 1}`).toBe('image_only');
      expect(result.issueNumber, `call ${i + 1}`).toBe(33365);
    }
  });
});

describe('what it does with rubbish', () => {
  it('reports an unreadable file rather than throwing', async () => {
    const result = await extractPdf(new TextEncoder().encode('this is not a pdf'));

    expect(result.outcome).toBe('unreadable');
    expect(result.bodyText).toBe('');
    expect(result.noteTr).toBeTruthy();
  });

  it('survives an empty body', async () => {
    expect((await extractPdf(new Uint8Array(0))).outcome).toBe('unreadable');
  });

  /**
   * A parser that throws takes the batch with it. One unreadable document must
   * not cost the other items in the issue - those are things a client would
   * otherwise have been told about.
   */
  it('never throws, whatever it is handed', async () => {
    for (const junk of [new Uint8Array([0]), new TextEncoder().encode('%PDF-1.4 broken')]) {
      await expect(extractPdf(junk)).resolves.toBeTruthy();
    }
  });
});

describe('normalisePdfText', () => {
  /**
   * QuarkXPress hyphenates across line breaks. Left alone, a citation check
   * looking for a verbatim quote fails on a word the document split in half -
   * and a correct summary is discarded for a typographic reason.
   */
  it('rejoins a word broken across a line', () => {
    expect(normalisePdfText('yönet-\nmelik')).toBe('yönetmelik');
    expect(normalisePdfText('kuruluş-\nlarının')).toBe('kuruluşlarının');
  });

  it('leaves a real hyphenated word alone', () => {
    // Followed by a line break, "e-posta" would otherwise become "eposta".
    expect(normalisePdfText('e-posta adresi')).toBe('e-posta adresi');
  });

  it('does not join across a sentence boundary', () => {
    // An uppercase letter after the break means a new sentence, not a split word.
    expect(normalisePdfText('birinci-\nİkinci')).toContain('\n');
  });

  it('replaces the invisible spaces a typesetter emits', () => {
    expect(normalisePdfText('a b​c﻿d')).toBe('a b c d');
  });

  it('collapses runs of blank lines but keeps paragraph breaks', () => {
    expect(normalisePdfText('bir\n\n\n\niki')).toBe('bir\n\niki');
  });

  it('trims each line, so indentation does not become part of a quote', () => {
    expect(normalisePdfText('   bir   \n   iki   ')).toBe('bir\niki');
  });
});

/**
 * Measured 2026-09-19: thirteen of fifteen stored Gazette PDFs had a "title" of
 * control characters - a heading font with no Unicode map - which went to the
 * panel, the calendar and the summariser as if it were the regulation's name.
 */
describe('a line that is not text', () => {
  it('is not taken for a title', () => {
    expect(readableText('\u0004\u0008\u0017 \u0015\u0014\u0011\u0014\u0017\u0013 \u000f \u0017\u0017')).toBeNull();
    expect(readableText('\uFFFD\uFFFD \uFFFD')).toBeNull();
    expect(readableText('12/345 — 67')).toBeNull();
    expect(readableText(null)).toBeNull();
  });

  it('lets a Turkish title through as it is', () => {
    const title = 'Özelleştirme Kapsamındaki Taşınmazların Satışı Hakkında Karar (Karar Sayısı: 10812)';
    expect(readableText(title)).toBe(title);
  });
});
