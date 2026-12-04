import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { decodeDocument, detectCharset, extractItem, looksExtracted } from './extract-item.js';

const fixturePath = join(
  dirname(fileURLToPath(import.meta.url)),
  '../../fixtures/resmi-gazete/item-20260904-1.htm',
);
// Read as bytes, not as a string: the encoding is the whole point of this test.
const bytes = readFileSync(fixturePath);
const item = extractItem(bytes);

describe('character encoding', () => {
  it('reads the declared Windows-1254 charset instead of assuming UTF-8', () => {
    // Turkish government pages predate UTF-8. Assuming UTF-8 here corrupts every
    // Turkish character, and the damage would travel into a summary a lawyer
    // signs off on.
    expect(detectCharset(bytes)).toBe('windows-1254');
  });

  it('treats ISO-8859-9 as the same encoding', () => {
    const latin5 = Buffer.from('<meta charset="ISO-8859-9">', 'latin1');
    expect(detectCharset(latin5)).toBe('windows-1254');
  });

  it('falls back to Windows-1254 rather than losing the document', () => {
    const unknown = Buffer.from('<meta charset="x-made-up">', 'latin1');
    expect(detectCharset(unknown)).toBe('windows-1254');
  });

  it('produces intact Turkish text with no replacement characters', () => {
    const text = decodeDocument(bytes);
    expect(text).not.toContain('�');
    expect(text).toContain('Ödeme Hizmetleri');
    expect(text).toContain('Türkiye Cumhuriyet Merkez Bankası');
  });

  it('would have been corrupted by a naive UTF-8 read', () => {
    // Guards the decision itself: if someone "simplifies" this to readFileSync
    // with utf8, this test says why they must not.
    const naive = new TextDecoder('utf-8').decode(bytes);
    expect(naive).toContain('�');
  });
});

describe('extractItem', () => {
  it('strips the Microsoft Word preamble', () => {
    // These pages are Word exports; the XML island flattens to noise like
    // "Print 120 1 1 Clean Clean 21 false false false MicrosoftInternetExplorer4",
    // which would lead the summariser and pollute what the lawyer is shown.
    expect(item.bodyText).not.toContain('MicrosoftInternetExplorer4');
    expect(item.bodyText).not.toContain('mso-style-name');
    expect(item.bodyText.startsWith('4 Eylül 2026')).toBe(true);
  });

  it('reads the issue number', () => {
    expect(item.issueNumber).toBe(33360);
  });

  it('reads the publication date as printed', () => {
    expect(item.publishedLabel).toBe('4 Eylül 2026');
  });

  it('reads the instrument type', () => {
    expect(item.docType).toBe('YÖNETMELİK');
  });

  it('reads the issuing authority', () => {
    expect(item.authority).toContain('Merkez Bankası');
  });

  it('reads the instrument title', () => {
    expect(item.title).toContain('ÖDEME HİZMETLERİ');
    expect(item.title).toContain('DEĞİŞİKLİK YAPILMASINA DAİR');
  });

  it('keeps the operative text, which is what gets summarised', () => {
    expect(item.bodyText).toContain('MADDE 1-');
    expect(item.bodyText).toContain('biyometrik yöntemlerle');
    expect(item.bodyText).toContain('yürürlüğe girer');
  });

  it('preserves the citation to the amended instrument', () => {
    // The before/after summary style depends on this reference surviving.
    expect(item.bodyText).toContain('31676');
  });
});

describe('looksExtracted', () => {
  it('accepts a real instrument', () => {
    expect(looksExtracted(item)).toBe(true);
  });

  it('rejects a short page, however cheerful its status code', () => {
    // An error page served as HTTP 200 is the `empty_parse` failure: a crawler
    // that trusts the status records success and produces nothing, and nobody
    // notices until a client asks why they were not told.
    expect(looksExtracted({ ...item, bodyText: 'Sayfa bulunamadı.' })).toBe(false);
  });

  it('rejects long prose that contains no articles at all', () => {
    expect(looksExtracted({ ...item, bodyText: 'lorem ipsum '.repeat(60) })).toBe(false);
  });
});
