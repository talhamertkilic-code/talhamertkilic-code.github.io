import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  looksLikeTuikLatest,
  parseTuikLatest,
  readTuikPress,
  tuikPressApiUrl,
  TUIK_API_HEADERS,
} from './parse-press.js';
import { looksLikeEpdkDuyurular, parseEpdkDuyurular } from '../epdk/parse-duyurular.js';
import { extractArticle, looksLikeArticle } from '../extract-article.js';

function fixture(relative: string): string {
  return readFileSync(fileURLToPath(new URL(relative, import.meta.url)), 'utf8');
}

describe('TÜİK haber bültenleri', () => {
  const latest = fixture('./fixtures/press-latest.json');
  const tufe = fixture('./fixtures/press-58290-tufe.json');

  it('asks the way the portal asks', () => {
    // Without X-Requested-With the same URL answers 404 "Sayfa bulunamadı".
    expect(TUIK_API_HEADERS['X-Requested-With']).toBe('XMLHttpRequest');
  });

  it('keeps press releases and drops the tables that ride the same feed', () => {
    expect(looksLikeTuikLatest(latest)).toBe(true);
    const items = parseTuikLatest(latest);
    expect(items.length).toBe(26);
    for (const item of items) expect(item.url).toMatch(/^https:\/\/veriportali\.tuik\.gov\.tr\/tr\/press\/\d+$/);
    // A data-browser table has no text to summarise; following it would be a
    // request spent on a spreadsheet.
    expect(items.some((i) => i.url.includes('databrowser'))).toBe(false);
  });

  it('names a release with its period, so twelve a year are not twelve identical titles', () => {
    const items = parseTuikLatest(latest);
    const tufeItem = items.find((i) => i.title.startsWith('Tüketici Fiyat Endeksi'))!;
    expect(tufeItem.title).toBe('Tüketici Fiyat Endeksi, Ağustos 2026');
    expect(tufeItem.publishedAt).toBe('2026-09-03');
  });

  it('turns a public page into the API address that carries its text', () => {
    expect(tuikPressApiUrl('https://veriportali.tuik.gov.tr/tr/press/58290')).toBe(
      'https://veriportali.tuik.gov.tr/api/tr/press/58290',
    );
    expect(tuikPressApiUrl('https://databrowser2.tuik.gov.tr/#/tr/x')).toBeNull();
  });

  it('reads the CPI release, including the number a lawyer needs', () => {
    const press = readTuikPress(tufe)!;
    expect(press.title).toBe('Tüketici Fiyat Endeksi, Ağustos 2026');
    // TBK m.344: rent increases on renewal are capped at the twelve-month
    // average. The release says it in a sentence a summary can quote.
    expect(press.bodyText).toContain('on iki aylık ortalamalara göre %31,79 artış');
  });

  it('removes the portal’s chart placeholders from the text', () => {
    // "Yükleniyor..." is where a graph is drawn in the browser. A summary quoting
    // it would be citing a loading spinner.
    expect(readTuikPress(tufe)!.bodyText).not.toContain('Yükleniyor');
  });

  it('refuses an answer that is not a release', () => {
    expect(readTuikPress('Sayfa bulunamadı')).toBeNull();
    expect(readTuikPress('{"isError":true,"data":null}')).toBeNull();
    expect(looksLikeTuikLatest('Sayfa bulunamadı')).toBe(false);
  });
});

describe('EPDK duyuruları', () => {
  const list = fixture('../epdk/fixtures/duyurular.html');

  it('reads the list the server sends, single-quoted links and all', () => {
    // The first measurement reported zero links on this page: a double-quote
    // pattern walks past href='…'.
    expect(looksLikeEpdkDuyurular(list)).toBe(true);
    const items = parseEpdkDuyurular(list, 'https://www.epdk.gov.tr/Detay/Icerik/4-0-1/duyurular');
    expect(items.length).toBeGreaterThanOrEqual(10);

    const first = items[0]!;
    expect(first.title).toMatch(/^Spot boru gazı ithalatına konu edilecek olan 2026 Gaz Yılı Ekim Ayı/);
    expect(first.publishedAt).toBe('2026-09-11');
    expect(first.url).toBe(
      'https://www.epdk.gov.tr/Detay/Icerik/4-16449/spot-boru-gazi-ithalatina-konu-edilecek-olan-2026',
    );
  });

  it('reads an announcement from its content container', () => {
    const page = fixture('../epdk/fixtures/duyuru-detay.html');
    const article = extractArticle(page, 'https://www.epdk.gov.tr/Detay/Icerik/4-16381/x');
    expect(looksLikeArticle(article)).toBe(true);
    expect(article.bodyText).toContain('5015 sayılı Petrol Piyasası Kanunu');
  });
});
