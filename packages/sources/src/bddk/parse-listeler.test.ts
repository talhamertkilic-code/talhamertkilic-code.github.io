import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  looksLikeBddkDuyuruListe,
  looksLikeBddkMevzuatListe,
  parseBddkDuyuruListe,
  parseBddkMevzuatListe,
} from './parse-listeler.js';
import { extractPdf } from '../resmi-gazete/extract-pdf.js';

function fixture(name: string): string {
  return readFileSync(fileURLToPath(new URL(`./fixtures/${name}`, import.meta.url)), 'utf8');
}

const BASE = 'https://www.bddk.org.tr/Mevzuat/Liste/56';

describe('BDDK: Resmî Gazete’de yayımlanmayan kurul kararları', () => {
  const html = fixture('kurul-kararlari-rg-disi.html');

  it('recognises the list', () => {
    expect(looksLikeBddkMevzuatListe(html)).toBe(true);
    expect(looksLikeBddkMevzuatListe('<html><body>bakım</body></html>')).toBe(false);
  });

  it('lifts the decision date and number off the title', () => {
    const [first] = parseBddkMevzuatListe(html, BASE);
    expect(first!.title).toBe('Tasarruf Finansman Şirketlerinin Faaliyetleri Hk. Kurul Kararı');
    expect(first!.officialRef).toBe('11537');
    expect(first!.publishedAt).toBe('2026-07-30');
    expect(first!.url).toBe('https://www.bddk.org.tr/Mevzuat/DokumanGetir/1344');
  });

  it('tolerates the spacing around the dash varying from row to row', () => {
    // "(30.07.2026- 11537)" and "(11.06.2026 - 11471)" both appear on the page.
    const items = parseBddkMevzuatListe(html, BASE);
    const spaced = items.find((i) => i.officialRef === '11471')!;
    expect(spaced.publishedAt).toBe('2026-06-11');
    expect(spaced.title).not.toMatch(/^\(/);
  });

  it('reads the prefix whichever dash the row was typed with', () => {
    // En-dash rows came out undated and slipped past the freshness horizon as
    // though they were new - one from February 2024.
    const items = parseBddkMevzuatListe(html, BASE);
    for (const item of items) expect(item.title).not.toMatch(/^\(\s*\d/);
    const enDash = parseBddkMevzuatListe(
      '<div class="accordionContainer"><a class="mevzuatBaslik baslikContainer" href="/Mevzuat/DokumanGetir/9">(13.02.2025 – 11152) Tüketici Kredileri Hk. Kurul Kararı</a></div>',
      BASE,
    )[0]!;
    expect(enDash.publishedAt).toBe('2025-02-13');
    expect(enDash.officialRef).toBe('11152');
    expect(enDash.title).toBe('Tüketici Kredileri Hk. Kurul Kararı');
  });

  it('marks DokumanGetir links as PDFs, which the URL does not say', () => {
    // Measured: /Mevzuat/DokumanGetir/1344 answers application/pdf with no .pdf
    // in the path. Read as a page, it would be extracted as HTML and fail.
    for (const item of parseBddkMevzuatListe(html, BASE)) expect(item.isPdf).toBe(true);
  });

  it('reads the head of a list that runs back years', () => {
    // 458 decisions on the page. A pass needs the newest.
    expect(parseBddkMevzuatListe(html, BASE)).toHaveLength(30);
  });

  it('can read the decision itself', async () => {
    const pdf = new Uint8Array(readFileSync(fileURLToPath(new URL('./fixtures/karar-1344.pdf', import.meta.url))));
    const extraction = await extractPdf(pdf);
    expect(extraction.outcome).toBe('text');
    expect(extraction.bodyText).toContain('Karar Sayısı: 11537');
  });
});

describe('BDDK: düzenleme taslakları', () => {
  it('reads drafts, which carry no date prefix', () => {
    const items = parseBddkMevzuatListe(fixture('taslaklar.html'), 'https://www.bddk.org.tr/Mevzuat/Liste/58');
    expect(items.length).toBeGreaterThanOrEqual(10);
    expect(items[0]!.title).toMatch(/^Bankaların Özkaynaklarına İlişkin Yönetmelikte Değişiklik/);
    // No prefix means no date and no number - never an invented one.
    expect(items[0]!.publishedAt).toBeNull();
    expect(items[0]!.officialRef).toBeNull();
  });
});

describe('BDDK: kuruluş ve mevzuat duyuruları', () => {
  it('reads licences granted and revoked', () => {
    const html = fixture('kurulus-duyurulari.html');
    expect(looksLikeBddkDuyuruListe(html)).toBe(true);

    const [first] = parseBddkDuyuruListe(html, 'https://www.bddk.org.tr/Duyuru/Liste/48');
    expect(first!.title).toBe('BLG Varlık Yönetim A.Ş.’nin faaliyet izninin iptal edilmesine ilişkin Kurul Kararı');
    // The announcement's own date, and the decision's number from the prefix.
    expect(first!.publishedAt).toBe('2026-08-14');
    expect(first!.officialRef).toBe('11548');
    expect(first!.url).toBe('https://www.bddk.org.tr/Duyuru/Detay/3298');
  });

  it('does not take a referenced decision’s number as the announcement’s own', () => {
    // "Konut Kredilerine İlişkin 24.08.2023 tarihli 10655 ve 10656 sayılı Kurul
    // Kararları…" is about those decisions; it is not one of them.
    const items = parseBddkDuyuruListe(fixture('mevzuat-duyurulari.html'), 'https://www.bddk.org.tr/Duyuru/Liste/40');
    const konut = items.find((i) => i.title.startsWith('Konut Kredilerine İlişkin'))!;
    expect(konut.officialRef).toBeNull();
    expect(konut.publishedAt).toBe('2024-02-29');
  });
});
