import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  TBMM_MIN_SIGNERS,
  countSigners,
  isBillToRead,
  looksLikeTbmmTeklifler,
  parseTbmmTeklifler,
  readTbmmBills,
  tbmmListUrl,
} from './parse-teklifler.js';

function fixture(name: string): string {
  return readFileSync(fileURLToPath(new URL(`./fixtures/${name}`, import.meta.url)), 'utf8');
}

describe('TBMM kanun teklifleri', () => {
  const list = fixture('teklifler.json');

  it('asks with every parameter the page’s own table sends - fewer get an empty table', () => {
    const url = new URL(tbmmListUrl());
    expect(url.pathname).toBe('/Yasama/Kanun-Teklifleri-Sonuc-Sayfa');
    for (const name of ['DonemYasamaYili', 'TaksimNo', 'TeklifSicil', 'SonDurumu', 'DataTableVMProp[draw]', 'columns[3][data]']) {
      expect(url.searchParams.has(name), name).toBe(true);
    }
    expect(url.searchParams.get('length')).toBe('25');
  });

  it('reads every bill with its signatures, status, text and page', () => {
    expect(looksLikeTbmmTeklifler(list)).toBe(true);
    const bills = readTbmmBills(list)!;
    expect(bills).toHaveLength(25);
    expect(bills[0]).toMatchObject({
      term: '28/4',
      esasNo: '2/3803',
      submittedOn: '2026-08-10',
      title: 'Yabancı Dijital Konaklama Platformları Kanunu Teklifi',
      status: 'KOMİSYONDA',
      signers: 122,
    });
    expect(bills[0]!.textUrl).toMatch(/^https:\/\/cdn\.tbmm\.gov\.tr\/KKBSPublicFile\/.+\.pdf$/);
    expect(bills[0]!.pageUrl).toMatch(/^https:\/\/www\.tbmm\.gov\.tr\/Yasama\/KanunTeklifi\/[0-9a-f-]{36}$/);
  });

  it('counts signatures the way the Assembly prints them', () => {
    expect(countSigners('Rize  Milletvekili Harun MERTOĞLU, Giresun  Milletvekili Nazım ELMAS ve 120 Milletvekili')).toBe(122);
    expect(countSigners('HÜDA PAR Genel Başkanı İstanbul  Milletvekili Zekeriya YAPICIOĞLU ve 3 Milletvekili')).toBe(4);
    expect(countSigners('Adana  Milletvekili Ayhan BARUT')).toBe(1);
  });

  it('reads the bills a party group means to pass, and leaves the rest', () => {
    const bills = readTbmmBills(list)!;
    const read = parseTbmmTeklifler(list);
    expect(read.length).toBeGreaterThan(0);
    expect(read.length).toBeLessThan(bills.length);
    for (const bill of bills.filter(isBillToRead)) expect(bill.signers >= TBMM_MIN_SIGNERS || !bill.status.includes('KOMİSYONDA')).toBe(true);
    // Enacted bills are the Gazette's: the law itself arrives there.
    expect(bills.some((b) => b.status === 'KANUNLAŞTI')).toBe(true);
    expect(read.some((i) => i.unitTr?.includes('kanunlaştı'))).toBe(false);
    expect(read[0]).toMatchObject({
      title: 'Yabancı Dijital Konaklama Platformları Kanunu Teklifi',
      officialRef: 'Esas 2/3803 (28/4)',
      publishedAt: '2026-08-10',
      isPdf: true,
      unitTr: 'Kanun teklifi · komisyonda',
    });
  });

  it('reads the Assembly’s own purpose statement, not the scanned bill - and names nobody', async () => {
    const { readInlineContent } = await import('../inline-content.js');
    const [first] = parseTbmmTeklifler(list);
    const body = readInlineContent(first!.inlineHtml!, first!.url);
    expect(body.kind).toBe('text');
    const text = body.kind === 'text' ? body.bodyText : '';
    expect(text).toContain('Teklif ile; yabancı dijital konaklama platformlarının');
    expect(text).toContain('Bu bir kanun teklifidir; yasalaşmamıştır.');
    expect(text).toContain('İmza: 122 milletvekili');
    expect(text).toContain('Başkanlığa geliş tarihi: 10.08.2026');
    // The signers' names stay on the Assembly's site.
    expect(text).not.toContain('MERTOĞLU');
    expect(first!.inlineHtml).not.toMatch(/href=/);
  });

  it('tells an empty table from a page that is not a table', () => {
    expect(readTbmmBills(fixture('teklifler-bos.json'))).toEqual([]);
    expect(looksLikeTbmmTeklifler('<!DOCTYPE html><html><body>404</body></html>')).toBe(false);
  });
});
