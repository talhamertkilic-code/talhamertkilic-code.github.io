import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  aymDecisionUrl,
  aymDetailRequestBody,
  aymIdFromUrl,
  aymListRequestBody,
  looksLikeAymList,
  parseAymList,
  readAymDecision,
} from './parse-api.js';
import { htmlToText } from '../announcement.js';

function fixture(name: string): string {
  return readFileSync(fileURLToPath(new URL(`./fixtures/${name}`, import.meta.url)), 'utf8');
}

describe('AYM karar bilgi bankası API', () => {
  const list = fixture('norm-denetimi-liste.json');
  const detail = fixture('norm-denetimi-karar.json');

  it('asks for the newest by publication, not by decision date', () => {
    // A decision taken in May can be published in September. Sorting by decision
    // date would bury exactly the ones that have just appeared.
    const body = JSON.parse(aymListRequestBody('NormDenetimi'));
    expect(body).toMatchObject({ kararTipi: 'NormDenetimi', sort: 'yayinTarihi', order: 'desc' });
  });

  it('reads the list with the Court’s own numbering', () => {
    expect(looksLikeAymList(list)).toBe(true);
    const items = parseAymList(list, 'NormDenetimi');
    expect(items.length).toBe(20);

    const first = items[0]!;
    expect(first.officialRef).toBe('E.2026/110, K.2026/101');
    expect(first.publishedAt).toBe('2026-09-11');
    expect(first.title).toContain('E.2026/110, K.2026/101 Sayılı Karar');
    // The subject rides in the title, because the number alone gives a lawyer
    // nothing to triage on.
    expect(first.title).toContain('5434 sayılı');
  });

  it('stores the page a lawyer can open, not the API address', () => {
    // The API is a POST to a constant URL and identifies nothing. The decision
    // page is citable and unique, which is what deduplication needs too.
    const items = parseAymList(list, 'NormDenetimi');
    expect(items[0]!.url).toMatch(/^https:\/\/kararlarbilgibankasi\.anayasa\.gov\.tr\/kbb\/pages\/search\/NormDenetimi\?id=/);
    expect(new Set(items.map((i) => i.url)).size).toBe(items.length);
  });

  it('round-trips a decision id through its page URL', () => {
    const id = '73622add-6108-446f-8a53-f3b2347957a6';
    expect(aymIdFromUrl(aymDecisionUrl(id, 'NormDenetimi'))).toBe(id);
    expect(aymIdFromUrl('https://example.test/?id=bm90LWEta2Ji')).toBeNull();
    expect(JSON.parse(aymDetailRequestBody(id, 'NormDenetimi'))).toEqual({
      id, size: 1, kararTipi: 'NormDenetimi',
    });
  });

  it('reads the full decision text', () => {
    const decision = readAymDecision(detail);
    expect(decision).not.toBeNull();
    expect(decision!.bodyText).toContain('ANAYASA MAHKEMESİ KARARI');
    expect(decision!.bodyText).toContain('Esas Sayısı : 2026/110');
    expect(decision!.bodyText.length).toBeGreaterThan(3_000);
  });

  it('keeps words whole that the Court’s editor split across spans', () => {
    // Real case, this decision: "ileri sürülerek" arrives as
    // <span>…ileri sür</span><span>ül</span><span>erek…</span>. Replacing tags
    // with spaces gives "ileri sür ül erek", which the verbatim citation check
    // then fails - correct summaries rejected, looking like the model's fault.
    const decision = readAymDecision(detail)!;
    expect(decision.bodyText).toContain('ileri sürülerek iptaline karar verilmesi talebidir');
    expect(decision.bodyText).not.toContain('sür ül erek');
  });

  it('still keeps the spaces that were really there', () => {
    // Word boundaries in this HTML sit inside the spans, so removing the tags
    // without adding a space must not glue real words together.
    expect(htmlToText('<span>Anayasa’nın 2.,</span><span> 10. ve </span><span>35. maddelerine</span>'))
      .toBe('Anayasa’nın 2., 10. ve 35. maddelerine');
    expect(htmlToText('<p>Birinci paragraf.</p><p>İkinci paragraf.</p>'))
      .toBe('Birinci paragraf.\nİkinci paragraf.');
  });

  it('refuses an answer that is not a decision', () => {
    expect(readAymDecision('{"data":[]}')).toBeNull();
    expect(readAymDecision('<html><title>429 Too Many Requests</title></html>')).toBeNull();
    expect(looksLikeAymList('<html><title>429 Too Many Requests</title></html>')).toBe(false);
  });
});
