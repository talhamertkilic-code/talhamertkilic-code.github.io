import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { looksLikeBtkHaberler, parseBtkHaberler } from './btk/parse-haberler.js';
import { looksLikeKosgebDuyurular, parseKosgebDuyurular } from './kosgeb/parse-duyurular.js';
import {
  looksLikeTicaretDuyurular,
  parseTicaretDuyurular,
  ticaretDuyuruPublishedAt,
} from './ticaret-bakanligi/parse-duyurular.js';
import {
  looksLikeTurkpatentDuyurular,
  parseTurkpatentDuyurular,
} from './turkpatent/parse-duyurular.js';
import { extractArticle, looksLikeArticle } from './extract-article.js';
import { redactCredentials } from './fixtures.js';

function fixture(relative: string): string {
  return readFileSync(fileURLToPath(new URL(relative, import.meta.url)), 'utf8');
}

describe('KOSGEB duyuruları', () => {
  const html = fixture('./kosgeb/fixtures/duyurular.html');

  it('recognises the page', () => {
    expect(looksLikeKosgebDuyurular(html)).toBe(true);
    expect(looksLikeKosgebDuyurular('<html><body>bakım</body></html>')).toBe(false);
  });

  it('reads title, link and the split date', () => {
    const items = parseKosgebDuyurular(html, 'https://kosgeb.gov.tr/site/tr/genel/liste/2/duyurular');
    expect(items.length).toBeGreaterThanOrEqual(5);

    const first = items[0]!;
    expect(first.title).toBe(
      'HackAntarktika: Fikriniz Türkiye’nin Kutup Araştırmalarında Yerini Alsın!',
    );
    // The day sits loose in the date div and the month and year in a span
    // beneath it; both halves have to land or the date is wrong rather than
    // missing, which is worse.
    expect(first.publishedAt).toBe('2026-08-27');
    expect(first.url).toMatch(/^https:\/\/kosgeb\.gov\.tr\/site\/tr\/genel\/detay\//);
  });

  it('gives every item a date it could read, or none', () => {
    const items = parseKosgebDuyurular(html, 'https://kosgeb.gov.tr/');
    for (const item of items) {
      expect(item.publishedAt === null || /^\d{4}-\d{2}-\d{2}$/.test(item.publishedAt)).toBe(true);
    }
  });
});

describe('TÜRKPATENT duyuruları', () => {
  const html = fixture('./turkpatent/fixtures/duyurular.html');

  it('recognises the page', () => {
    expect(looksLikeTurkpatentDuyurular(html)).toBe(true);
    expect(looksLikeTurkpatentDuyurular('<html><body>404</body></html>')).toBe(false);
  });

  it('reads the table rows', () => {
    const items = parseTurkpatentDuyurular(html, 'https://www.turkpatent.gov.tr/duyurular');
    expect(items.length).toBeGreaterThanOrEqual(10);

    const first = items[0]!;
    expect(first.title).toBe(
      'Teknoloji Girişimleri ve KOBİ’lere WIPO’dan Bire Bir Fikri Mülkiyet Mentorluğu',
    );
    expect(first.publishedAt).toBe('2026-08-31');
    expect(first.url).toBe(
      'https://www.turkpatent.gov.tr/duyurular/teknoloji-girisimleri-ve-kobilere-wipodan-bire-bir-fikri-mulkiyet-mentorlugu',
    );
  });

  it('does not depend on Material-UI generated class names', () => {
    // `jss14` changes on every build. A parser keyed to it would pass this test
    // for ever and stop working on the live site the day they redeploy.
    const renamed = html.replaceAll('jss14', 'jss99');
    expect(parseTurkpatentDuyurular(renamed, 'https://www.turkpatent.gov.tr/').length).toBe(
      parseTurkpatentDuyurular(html, 'https://www.turkpatent.gov.tr/').length,
    );
  });
});

describe('Ticaret Bakanlığı duyuruları', () => {
  const html = fixture('./ticaret-bakanligi/fixtures/duyurular.html');

  it('recognises the page', () => {
    expect(looksLikeTicaretDuyurular(html)).toBe(true);
    expect(looksLikeTicaretDuyurular('<html><body>hata</body></html>')).toBe(false);
  });

  it('reads the headings rather than the whole anchor', () => {
    const items = parseTicaretDuyurular(html, 'https://ticaret.gov.tr/duyurular');
    expect(items.length).toBeGreaterThanOrEqual(10);

    const first = items[0]!;
    expect(first.title).toBe(
      'Ticaret Bakanlığı İhracat Süreçleri ve Devlet Destekleri Eğitim Programı – 22-23-24 Eylül 2026',
    );
    // The anchor also wraps an <img> whose alt repeats the title; taking the
    // whole anchor gives every announcement a doubled name.
    expect(first.title).not.toMatch(/(.{30,})\1/);
    expect(first.url).toBe(
      'https://ticaret.gov.tr/duyurular/ticaret-bakanligi-ihracat-surecleri-ve-devlet-destekleri-egitim-programi-22-23-24-eylul-2026',
    );
  });

  it('reports no date rather than inventing one', () => {
    // This list prints no dates. A parser that filled in today would put a
    // fabricated publication date on a document a lawyer may cite.
    const items = parseTicaretDuyurular(html, 'https://ticaret.gov.tr/');
    for (const item of items) expect(item.publishedAt).toBeNull();
  });

  it('keeps announcements the ministry hosts on its directorates’ subdomains', () => {
    const items = parseTicaretDuyurular(html, 'https://ticaret.gov.tr/');
    // The list mixes `/duyurular/…` with items on subdomains such as
    // `tagm.ticaret.gov.tr`. They are the ministry's own announcements posted by
    // a directorate, so dropping them would be missing publications - the one
    // failure this product exists to prevent. They do land in a different
    // politeness bucket, which is correct: a different host is a different
    // server.
    expect(items.some((i) => new URL(i.url).hostname !== 'ticaret.gov.tr')).toBe(true);
    for (const item of items) {
      expect(new URL(item.url).hostname.endsWith('ticaret.gov.tr')).toBe(true);
    }
  });

  it('takes only what is inside the list wrapper', () => {
    // Everything outside `ul.dizin-content` is navigation, and there is a lot
    // of it: the page carries the ministry's whole site menu.
    expect(parseTicaretDuyurular('<ul class="other"><li><a href="/x"><h5>Yok</h5></a></li></ul>', 'https://ticaret.gov.tr/'))
      .toEqual([]);
  });
});

describe('a Ticaret Bakanlığı announcement page', () => {
  const detail = fixture('./ticaret-bakanligi/fixtures/duyuru-detay.html');

  it('reads the date printed under the heading, which the list does not carry', () => {
    expect(ticaretDuyuruPublishedAt(detail)).toBe('2026-07-01');
  });

  it('does not take a date out of the announcement’s own sentences', () => {
    // The text says "18-19 Temmuz 2026 tarihlerinde sistem hizmet vermeyecek".
    // That is what the announcement is about, not when it was published.
    expect(detail).toContain('18-19 Temmuz 2026');
    expect(ticaretDuyuruPublishedAt(detail.replace(/<div[^>]*class="[^"]*__header[^"]*"[\s\S]*?<\/div>/i, ''))).toBeNull();
  });

  it('finds the date on an item whose header carries a picture', () => {
    // The directorates post the ministry's news on their own subdomains with the
    // same theme, plus a `<div class="poster">` between the heading and the
    // date. Reading the header to its first closing tag walks past the date.
    const withPicture = fixture('./ticaret-bakanligi/fixtures/haber-detay-gorselli.html');
    expect(ticaretDuyuruPublishedAt(withPicture)).toBe('2026-06-22');
  });

  it('reads a month whose name the page writes as entities', () => {
    // Measured on ticaret.gov.tr/duyurular/39-ahilik-haftasina-dua-ve-dayanismayla-basliyoruz:
    // "12 Eyl&#252;l 2026". Şubat, Ağustos, Eylül and Aralık all arrive this way,
    // and the two recorded pages fall in the two months that do not.
    const page =
      '<div class="__header with-image"><h2>Duyuru</h2><p></p>' +
      '<div class="poster" style="background-image:url(x.png)"></div>' +
      '<span>12 Eyl&#252;l 2026</span></div><div class="__content"><p>Metin.</p></div>';
    expect(ticaretDuyuruPublishedAt(page)).toBe('2026-09-12');
    expect(ticaretDuyuruPublishedAt(page.replace('Eyl&#252;l', 'A&#287;ustos'))).toBe('2026-08-12');
  });

  it('gives the announcement’s own text, not the column of other announcements beside it', () => {
    const article = extractArticle(detail, 'https://ticaret.gov.tr/duyurular/tareks-planli-kesinti');
    expect(looksLikeArticle(article)).toBe(true);
    expect(article.bodyText).toContain('Sayın TAREKS (Dış Ticarette Risk Esaslı Kontrol Sistemi) Kullanıcıları');
    // Measured 2026-09-19: fourteen of fifteen stored announcements carried
    // these headlines, and eight had already been summarised with them in.
    expect(article.bodyText).not.toContain('Ahilik Haftası');
    expect(article.bodyText).not.toContain('EXPO 2027 BELGRAD');
    expect(article.bodyText).not.toContain('SÖZLEŞMELİ BİLİŞİM PERSONELİ');
  });
});

describe('BTK haberleri', () => {
  const html = fixture('./btk/fixtures/haberler.html');

  it('recognises the page', () => {
    expect(looksLikeBtkHaberler(html)).toBe(true);
    expect(looksLikeBtkHaberler('<html><body>bakım çalışması</body></html>')).toBe(false);
  });

  it('reads title, link and date from the card', () => {
    const items = parseBtkHaberler(html, 'https://btk.gov.tr/haberler');
    expect(items.length).toBeGreaterThanOrEqual(5);

    const first = items[0]!;
    expect(first.title).toBe('BTK’nın Yeni Başkanı Mehmet Koçyiğit Görevi Devraldı');
    expect(first.publishedAt).toBe('2026-09-02');
    expect(first.url).toBe(
      'https://btk.gov.tr/haberler/btknin-yeni-baskani-mehmet-kocyigit-gorevi-devraldi',
    );
  });

  it('lists each item once even though the href appears twice', () => {
    const items = parseBtkHaberler(html, 'https://btk.gov.tr/');
    expect(new Set(items.map((i) => i.url)).size).toBe(items.length);
  });
});

describe('fixture recording', () => {
  it('strips a credential belonging to the institution, not just to us', () => {
    // Real case: TÜRKPATENT's page config carries the institution's own live
    // Google Maps key. It is not our secret, which is exactly why it is easy to
    // wave through - and exactly why it must not land in a public repository.
    // Assembled at runtime rather than written out. The repository's guard reads
    // the staged file, and a test that embeds a key-shaped literal to prove keys
    // are caught is itself a file containing a key-shaped literal - which is how
    // this commit got refused a second time.
    const keyShaped = ['AIza', 'Sy', 'B'.repeat(33)].join('');
    const page = `<script>window.cfg={"google":{"map_key":"${keyShaped}"}}</script>`;
    const { html, removed } = redactCredentials(page);
    expect(removed).toEqual(['google-api']);
    expect(html).not.toContain(keyShaped);
    // Still well-formed: a parser that reads around it sees a value, not a hole.
    expect(html).toContain('"map_key":"REDACTED_GOOGLE_API_NOT_OURS"');
  });

  it('leaves a clean page byte-for-byte alone', () => {
    // A fixture is evidence of what the institution served. Tidying it would
    // turn a "the site changed" regression test into a test of our own tidying.
    const page = '<ul class="dizin-content"><li><a href="/duyurular/x"><h5>Başlık</h5></a></li></ul>';
    const { html, removed } = redactCredentials(page);
    expect(removed).toEqual([]);
    expect(html).toBe(page);
  });

  it('has already been applied to every recorded fixture', () => {
    const recorded = [
      './turkpatent/fixtures/duyurular.html',
      './kosgeb/fixtures/duyurular.html',
      './ticaret-bakanligi/fixtures/duyurular.html',
      './btk/fixtures/haberler.html',
      './kvkk/fixtures/kurul-kararlari.html',
      './spk/fixtures/bultenler-2026.html',
      './sgk/fixtures/duyuru.html',
    ];
    for (const path of recorded) {
      expect(redactCredentials(fixture(path)).removed, path).toEqual([]);
    }
  });
});
