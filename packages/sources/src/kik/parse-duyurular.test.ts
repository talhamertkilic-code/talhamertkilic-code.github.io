import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  kikAnnouncementUrl,
  looksLikeKikDuyurular,
  parseKikDate,
  parseKikDuyurular,
} from './parse-duyurular.js';
import { extractArticle, looksLikeArticle } from '../extract-article.js';

function fixture(name: string): string {
  return readFileSync(fileURLToPath(new URL(`./fixtures/${name}`, import.meta.url)), 'utf8');
}

describe('KİK duyuruları', () => {
  const list = fixture('duyuru-data.json');

  it('reads KİK’s own date format', () => {
    expect(parseKikDate('Cum, Eyl 4, 2026')).toBe('2026-09-04');
    expect(parseKikDate('Per, Ağu 20, 2026')).toBe('2026-08-20');
    expect(parseKikDate('Sal, Şub 3, 2026')).toBe('2026-02-03');
    // A date is evidence. One that does not parse is null, never today.
    expect(parseKikDate('yakında')).toBeNull();
  });

  it('reads the list the page draws from', () => {
    expect(looksLikeKikDuyurular(list)).toBe(true);
    expect(looksLikeKikDuyurular('[]')).toBe(true);
    expect(looksLikeKikDuyurular('<html>hata</html>')).toBe(false);

    const items = parseKikDuyurular(list);
    expect(items.length).toBeGreaterThanOrEqual(20);
    expect(items[0]!.title).toBe('Görevde Yükselme ve Unvan Değişikliği Sınavı Başvuru Sonuçları');
    expect(items[0]!.publishedAt).toBe('2026-09-04');
  });

  it('builds links the way KİK’s own DuyuruOpen does', () => {
    expect(kikAnnouncementUrl('834', 'gorevde_yukselme')).toBe(
      'https://kik.gov.tr/Duyuru/834/gorevde_yukselme.html',
    );
    const items = parseKikDuyurular(list);
    for (const item of items) expect(item.url).toMatch(/^https:\/\/kik\.gov\.tr\/Duyuru\/\d+\/[^/]+\.html$/);
  });

  it('reads only the head of an endpoint that returns the whole history', () => {
    // 262 items live. Reading them all would walk the pass back through years of
    // exam results, and hand a newly subscribed firm drafts about 2019.
    const long = JSON.stringify(
      Array.from({ length: 200 }, (_, i) => ({
        DuyuruBaslik: `Duyuru ${i}`, DuyuruID: String(1000 - i),
        DuyuruTarih: 'Cum, Eyl 4, 2026', DuyuruLink: `duyuru_${i}`,
      })),
    );
    expect(parseKikDuyurular(long).length).toBe(30);
  });
});

describe('ASP.NET WebForms detail pages', () => {
  const page = fixture('duyuru-detay.html');

  it('does not delete the page along with its form', () => {
    // The whole body of a WebForms page sits inside <form id="aspnetForm">.
    // Stripping forms to drop search boxes deleted all of it, and this
    // announcement came out as its title and "Site İçi Arama".
    const article = extractArticle(page, 'https://kik.gov.tr/Duyuru/826/x.html');
    expect(looksLikeArticle(article)).toBe(true);
    expect(article.via).toBe('container');
    expect(article.bodyText).toContain('4734 sayılı Kamu İhale Kanununun 22 nci maddesine göre');
    expect(article.bodyText).toContain('Doğrudan Temin Yöntemiyle Yapılacak Alımlara İlişkin Tebliğ');
  });

  it('still drops a small search form', () => {
    const html =
      '<form action="/ara"><input name="q"> Ara</form>' +
      '<div class="icerik">' + '<p>Kurul kararı ile yeni usul belirlenmiştir. </p>'.repeat(12) + '</div></div>';
    const article = extractArticle(html);
    expect(article.bodyText).not.toContain('Ara');
    expect(article.bodyText).toContain('Kurul kararı ile yeni usul belirlenmiştir.');
  });
});
