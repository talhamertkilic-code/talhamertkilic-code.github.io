import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  dateFromParts,
  decodeEntities,
  officialRefIn,
  parseTurkishDate,
} from './announcement.js';
import { looksLikeKvkkKararlar, parseKvkkKararlar } from './kvkk/parse-kararlar.js';
import { looksLikeSgkDuyurular, parseSgkDuyurular } from './sgk/parse-duyurular.js';
import { looksLikeSpkBultenler, parseSpkBultenler } from './spk/parse-bultenler.js';

function fixture(relative: string): string {
  return readFileSync(fileURLToPath(new URL(relative, import.meta.url)), 'utf8');
}

describe('shared announcement helpers', () => {
  it('decodes the numeric entities these sites actually send', () => {
    // SGK sends "Sayılı" this way; left encoded it reaches a lawyer as mojibake
    // and stops matching itself between passes.
    expect(decodeEntities('Say&#x131;l&#x131; De&#x11F;i&#x15F;iklik')).toBe('Sayılı Değişiklik');
    expect(decodeEntities('Eyl&#252;l')).toBe('Eylül');
    expect(decodeEntities('&quot;Veri&quot; &amp; Sicil')).toBe('"Veri" & Sicil');
  });

  it('decodes the named entities a Turkish government CMS actually writes', () => {
    // Measured across the recorded fixtures: &uuml; ninety-nine times, &rsquo;
    // sixty-five, none of them decoded by the first version. A summary quoting
    // "Türkiye" does not verbatim-match a body that says "T&uuml;rkiye", so
    // correct summaries failed verification and it looked like the model's fault.
    expect(decodeEntities('T&uuml;rkiye Cumhuriyeti Emekli Sandığı Kanunu&rsquo;nun'))
      .toBe('Türkiye Cumhuriyeti Emekli Sandığı Kanunu’nun');
    expect(decodeEntities('&ldquo;Kurul&rdquo; &hellip; &ccedil;&ouml;z&uuml;m'))
      .toBe('“Kurul” … çözüm');
    expect(decodeEntities('&gbreve;&scedil;&inodot; &Idot;stanbul')).toBe('ğşı İstanbul');
  });

  it('keeps capital letters capital', () => {
    // Entity names are case-sensitive. The first version lowercased them before
    // the lookup, which would have turned every Ü, Ç and Ö in a title small.
    expect(decodeEntities('&Uuml;NİVERSİTE &Ccedil;ALIŞMA &Ouml;ZEL')).toBe('ÜNİVERSİTE ÇALIŞMA ÖZEL');
    expect(decodeEntities('&uuml; &Uuml;')).toBe('ü Ü');
  });

  it('leaves an entity it does not know exactly as it was', () => {
    // Guessing would be worse than passing it through: a wrong character inside
    // a quote fails the verbatim check with no clue as to why.
    expect(decodeEntities('A &bilinmeyen; B')).toBe('A &bilinmeyen; B');
  });

  it('reads all three date shapes and refuses the ones it cannot', () => {
    expect(parseTurkishDate('22.07.2026 Tarihli')).toBe('2026-07-22');
    expect(parseTurkishDate('Yayımlanma : 09 Eylül 2026 Çarşamba')).toBe('2026-09-09');
    expect(parseTurkishDate('14/12/2023 Tarihli')).toBe('2023-12-14');
    // No date is a real answer. Defaulting to today would manufacture the one
    // piece of evidence that decides which deadline a firm is looking at.
    expect(parseTurkishDate('Bülten No : 2026/58')).toBeNull();
  });

  it('builds a date from separate day, month and year elements', () => {
    expect(dateFromParts('10', 'Eylül', '2026')).toBe('2026-09-10');
    expect(dateFromParts('1', 'Ocak', '2027')).toBe('2027-01-01');
    expect(dateFromParts('10', 'Sonbahar', '2026')).toBeNull();
  });

  it('takes the last reference in a title, not the first', () => {
    // KVKK decision titles quote the decision they amend before naming
    // themselves. Taking the first would file every new decision under the old.
    const title =
      'Sadakat Kart Üyeliği … Hakkında İlke Kararı’nda … Kişisel Verileri Koruma ' +
      'Kurulunun 22.07.2026 Tarihli ve 2026/1491 Sayılı Kararı';
    expect(officialRefIn(title)).toBe('2026/1491');
    expect(officialRefIn('2021/238 kararına atıfla 2023/1154 sayılı karar')).toBe('2023/1154');
    expect(officialRefIn('herhangi bir sayı yok')).toBeNull();
  });
});

describe('KVKK kurul kararları', () => {
  const html = fixture('./kvkk/fixtures/kurul-kararlari.html');

  it('recognises the page', () => {
    expect(looksLikeKvkkKararlar(html)).toBe(true);
    expect(looksLikeKvkkKararlar('<html><body>bakım çalışması</body></html>')).toBe(false);
  });

  it('pulls the decisions out with their numbers and dates', () => {
    const items = parseKvkkKararlar(html, 'https://www.kvkk.gov.tr/Icerik/5419/kurul-kararlari');
    expect(items.length).toBeGreaterThanOrEqual(5);

    const first = items[0]!;
    expect(first.title).toContain('Kişisel Verileri Koruma Kurulunun');
    expect(first.officialRef).toBe('2026/1491');
    expect(first.publishedAt).toBe('2026-07-22');

    // A decision published in the Gazette is hosted there, and the link is left
    // pointing where the institution pointed it.
    expect(first.url).toBe('https://www.resmigazete.gov.tr/eskiler/2026/08/20260813-3.pdf');
    expect(first.isPdf).toBe(true);

    // Every item must carry a usable link and a title; those two are what the
    // pipeline cannot work without.
    for (const item of items) {
      expect(item.url).toMatch(/^https?:\/\//);
      expect(item.title.length).toBeGreaterThan(10);
    }
  });

  it('does not list the same decision twice', () => {
    const items = parseKvkkKararlar(html, 'https://www.kvkk.gov.tr/');
    expect(new Set(items.map((i) => i.url)).size).toBe(items.length);
  });

  it('reads the İlke Kararları page with the same parser', () => {
    const ilke = fixture('./kvkk/fixtures/ilke-kararlari.html');
    const items = parseKvkkKararlar(ilke, 'https://www.kvkk.gov.tr/Icerik/7201/ilke-kararlari');
    expect(items.length).toBeGreaterThanOrEqual(3);
  });
});

describe('SGK duyuruları', () => {
  const html = fixture('./sgk/fixtures/duyuru.html');

  it('recognises the page, including on an empty day', () => {
    expect(looksLikeSgkDuyurular(html)).toBe(true);
    expect(
      looksLikeSgkDuyurular('<div>Arama kriterlerinize uygun herhangi bir duyuru bulunmamaktadır.</div>'),
    ).toBe(true);
    expect(looksLikeSgkDuyurular('<html><body>404</body></html>')).toBe(false);
  });

  it('reads title, date and issuing directorate', () => {
    const items = parseSgkDuyurular(html, 'https://sgk.gov.tr/duyuru');
    expect(items.length).toBeGreaterThanOrEqual(5);

    const first = items[0]!;
    expect(first.title).toBe('7594 Sayılı Kanun ile Yapılan Değişiklikler ve Uygulama Süreci Hakkında Duyuru');
    expect(first.publishedAt).toBe('2026-09-10');
    expect(first.unitTr).toBe('EMEKLİLİK HİZMETLERİ GENEL MÜDÜRLÜĞÜ');
    expect(first.url).toMatch(/^https:\/\/sgk\.gov\.tr\/duyuru\/detay\//);

    // The law number in the subject is the instrument being applied, not this
    // announcement's reference, so it is deliberately not recorded as one.
    expect(first.officialRef).toBeNull();
  });

  it('resolves relative links against the list page', () => {
    const items = parseSgkDuyurular(html, 'https://sgk.gov.tr/duyuru');
    for (const item of items) expect(item.url.startsWith('https://sgk.gov.tr/')).toBe(true);
  });
});

describe('SPK bültenleri', () => {
  const html = fixture('./spk/fixtures/bultenler-2026.html');

  it('recognises the page', () => {
    expect(looksLikeSpkBultenler(html)).toBe(true);
    expect(looksLikeSpkBultenler('<html><body>hata</body></html>')).toBe(false);
  });

  it('reads bulletin number and publication date', () => {
    const items = parseSpkBultenler(html, 'https://spk.gov.tr/spk-bultenleri/2026-yili-spk-bultenleri');
    expect(items.length).toBeGreaterThanOrEqual(10);

    const first = items[0]!;
    expect(first.officialRef).toBe('2026/58');
    expect(first.title).toBe('SPK Bülteni 2026/58');
    expect(first.publishedAt).toBe('2026-09-09');
    expect(first.isPdf).toBe(true);
  });

  it('skips the other PDFs that share the list markup', () => {
    const items = parseSpkBultenler(html, 'https://spk.gov.tr/');
    // The strategic plan sits in the same list wrapper. Summarising it as a
    // weekly board bulletin would be worse than not summarising it at all.
    expect(items.some((i) => /STRATEJ/i.test(i.url))).toBe(false);
    for (const item of items) expect(item.officialRef).toMatch(/^20\d{2}\/\d{1,4}$/);
  });

  it('orders newest first, as the institution lists them', () => {
    const items = parseSpkBultenler(html, 'https://spk.gov.tr/');
    const numbers = items.map((i) => Number(i.officialRef!.split('/')[1]));
    expect(numbers[0]!).toBeGreaterThan(numbers[numbers.length - 1]!);
  });
});
