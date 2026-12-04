import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { gibListRequest, looksLikeGibMevzuat, parseGibMevzuat } from './parse-mevzuat.js';
import { readInlineContent } from '../inline-content.js';

function fixture(name: string): string {
  return readFileSync(fileURLToPath(new URL(`./fixtures/${name}`, import.meta.url)), 'utf8');
}

describe('GİB sirküler ve özelgeler', () => {
  const ozelge = fixture('ozelge-list.json');
  const sirkuler = fixture('sirkuler-list.json');

  it('asks for the newest by publication, not by the document’s own date', () => {
    // Özelge 39055 is dated 7 August and appeared on 10 September. Ordered by
    // ruling date it would sit below everything dated after it.
    const request = gibListRequest('ozelge');
    const url = new URL(request.url);
    expect(url.searchParams.get('sortFieldName')).toBe('id');
    expect(url.searchParams.get('sortType')).toBe('DESC');
    expect(JSON.parse(request.body)).toEqual({ status: 2, deleted: false, ktype: 99 });
  });

  it('recognises an answer, including an empty page', () => {
    expect(looksLikeGibMevzuat(ozelge)).toBe(true);
    expect(looksLikeGibMevzuat('{"resultContainer":{"content":[]}}')).toBe(true);
    expect(looksLikeGibMevzuat('<html><body>404</body></html>')).toBe(false);
  });

  it('reads a circular with its number and the law it concerns', () => {
    const [first] = parseGibMevzuat(sirkuler, 'sirkuler');
    expect(first!.title).toMatch(/^Sirküler: 7846 sayılı Cumhurbaşkanı Kararı kapsamında/);
    expect(first!.officialRef).toBe('KDV-71/2026-1');
    expect(first!.unitTr).toBe('KATMA DEĞER VERGİSİ KANUNU');
    expect(first!.url).toBe('https://gib.gov.tr/mevzuat/kanun/436/sirkuler/1149');
    expect(first!.publishedAt).toBe('2026-07-27');
  });

  it('reads a ruling, dated by when it appeared', () => {
    const [first] = parseGibMevzuat(ozelge, 'ozelge');
    expect(first!.title).toMatch(/^Özelge: Riskli Yapı Olduğu Tespit Edilen Taşınmazın/);
    expect(first!.officialRef).toBe('E-79690095-140[2--2026-120-53]-126479');
    // Published 10 September. Its own date, 7 August, is in its text.
    expect(first!.publishedAt).toBe('2026-09-10');
  });

  it('carries the full text so no request is spent per item', () => {
    const [first] = parseGibMevzuat(sirkuler, 'sirkuler');
    const inline = readInlineContent(first!.inlineHtml!, first!.url);
    expect(inline.kind).toBe('text');
    if (inline.kind === 'text') {
      expect(inline.bodyText).toContain('KATMA DEĞER VERGİSİ SİRKÜLERİ/71');
    }
  });

  it('keeps nothing of the institution’s internal bookkeeping in the fixture', () => {
    // The API also returns the id of the GİB user who entered each item. We have
    // no use for it and it has no business in our repository.
    expect(ozelge).not.toContain('"userid"');
    expect(sirkuler).not.toContain('"userid"');
  });
});
