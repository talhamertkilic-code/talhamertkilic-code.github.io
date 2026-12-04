import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  looksLikeSanayiDuyurular,
  parseSanayiDuyurular,
  sanayiPersonalDataReason,
  SANAYI_DUYURULAR_URL,
} from './parse-duyurular.js';
import { readInlineContent } from '../inline-content.js';

/**
 * Recorded from api.sanayi.gov.tr on 2026-09-13, twenty announcements, with two
 * edits and nothing else:
 *
 *   - Personal data removed. The provincial registry notices name businesses,
 *     owners and addresses, and the job adverts were cut to a line. Their
 *     column headers stay, because the guard reads them.
 *   - Embedded photographs emptied. One news post carried 13 MB of base64
 *     images; the tags stay, so the test still sees them removed.
 */
const LIST = readFileSync(fileURLToPath(new URL('./fixtures/duyurular.json', import.meta.url)), 'utf8');

describe('Sanayi Bakanlığı duyuruları', () => {
  const items = parseSanayiDuyurular(LIST);

  it('asks the API, never the site behind the firewall', () => {
    expect(new URL(SANAYI_DUYURULAR_URL).host).toBe('api.sanayi.gov.tr');
  });

  it('recognises a list answer', () => {
    expect(looksLikeSanayiDuyurular(LIST)).toBe(true);
  });

  it('keeps the announcements a firm can use and drops the rest', () => {
    // Twenty in the answer: three provincial registry notices, three tenders
    // and two job adverts go, twelve remain.
    expect(items).toHaveLength(12);
    const titles = items.map((i) => i.title).join('\n');
    expect(titles).toContain("OSB'lerde Arsa Tahsisi Yapılacak Parsellere İlişkin Duyuru (Eylül 2026)");
    expect(titles).toContain('Tartı Aletleri Yetkili Muayene Servis Adaylarına Verilecek İdari Eğitim');
  });

  it('never keeps a provincial registry notice', () => {
    // İlanen Tebligat and Sanayi Sicil Belge İptali: owners' names, addresses
    // and fines. Not regulation, and not something any model may read.
    for (const item of items) {
      expect(item.title.toLocaleLowerCase('tr')).not.toMatch(/tebligat|sicil belge/);
    }
  });

  it('drops tenders and job adverts, as the Gazette pass does', () => {
    // Lowercased in Turkish: /ihale ilan/i does not match "İhale İlanı", and the
    // first version of this assertion passed while every tender went through.
    for (const item of items) {
      expect(item.title.toLocaleLowerCase('tr')).not.toMatch(/ihale ilan|personel al/);
    }
  });

  it('links the page a lawyer opens, on the public site', () => {
    const arsa = items.find((i) => i.title.startsWith("OSB'lerde Arsa Tahsisi"))!;
    expect(arsa.url).toBe(
      'https://www.sanayi.gov.tr/medya/duyurular/osblerde-arsa-tahsisi-yapilacak-parsellere-iliskin-duyuru-eylul-2026',
    );
    expect(arsa.publishedAt).toBe('2026-09-07');
    expect(arsa.isPdf).toBe(false);
  });

  it('reads the body from the answer that brought the list', () => {
    const arsa = items.find((i) => i.title.startsWith("OSB'lerde Arsa Tahsisi"))!;
    const inline = readInlineContent(arsa.inlineHtml!, arsa.url);
    expect(inline.kind).toBe('text');
    if (inline.kind !== 'text') return;
    expect(inline.bodyText).toContain('meydip.sanayi.gov.tr adresinden 3 hafta süre ile');
    // The annexes are on the guarded host and stay unread; their names tell the
    // lawyer they exist.
    expect(inline.bodyText).toContain(
      'Ekler: Tip Değerlendirme Tablosu; Arsa Tahsisi Yapılacak Parsel Listesi; Arsa Tahsisi Başvuru Kılavuzu',
    );
  });

  it('leaves no link that the pass could follow', () => {
    // A body of "a link and a sentence" reads as a wrapper, and the pass would
    // fetch what it wraps - from the host we promised not to touch.
    for (const item of items) {
      expect(item.inlineHtml ?? '').not.toMatch(/<a\b|href=/i);
      if (item.inlineHtml) expect(readInlineContent(item.inlineHtml, item.url).kind).not.toBe('attachment');
    }
  });

  it('removes embedded photographs before anything reads them', () => {
    const visit = items.find((i) => i.title.startsWith('Temmuz ve Ağustos Ayları Saha Ziyaretleri'))!;
    expect(visit.inlineHtml).not.toMatch(/<img|base64/i);
    expect(visit.inlineHtml).toContain('Yerli Malı Tebliği');
  });

  it('collapses the whitespace the ministry types into its titles', () => {
    expect(items.map((i) => i.title)).toContain(
      'İskenderun Demir ve Çelik A.Ş. Hatay Özel Endüstri Bölgesi İlave ve Değişiklik İmar Planı',
    );
  });

  it('makes a file-only announcement a title notice rather than a request', () => {
    const fileOnly = JSON.stringify([
      {
        $id: '1', did: 'yerli-mali-tebligi-uygulama-duyurusu', type: 2,
        fileName: 'files/docs/announcement/0000_0.pdf', pageContent: null, note: null,
        date: '12.09.2026', text: 'Yerli Malı Tebliği Uygulama Duyurusu',
      },
    ]);
    const [item] = parseSanayiDuyurular(fileOnly);
    expect(item!.titleOnly).toBe(true);
    expect(item!.inlineHtml).toBeUndefined();
    expect(item!.isPdf).toBe(false);
  });

  it('refuses an answer that is not the list', () => {
    // The F5 block page, and an API whose fields were renamed.
    const blocked = '<html><body>The requested URL was rejected. Please consult with your administrator.</body></html>';
    expect(looksLikeSanayiDuyurular(blocked)).toBe(false);
    expect(parseSanayiDuyurular(blocked)).toEqual([]);

    const renamed = JSON.stringify([{ id: 'x', baslik: 'Duyuru', tarih: '12.09.2026' }]);
    expect(looksLikeSanayiDuyurular(renamed)).toBe(false);
    expect(parseSanayiDuyurular(renamed)).toEqual([]);
  });

  it('treats an empty list as a quiet day, not a broken one', () => {
    expect(looksLikeSanayiDuyurular('[]')).toBe(true);
    expect(parseSanayiDuyurular('[]')).toEqual([]);
  });
});

describe('the personal-data check behind the provincial filter', () => {
  it('refuses a registry table that arrives under the ministry’s own name', () => {
    expect(sanayiPersonalDataReason('No Adı / Unvanı Firma Adresi İPC Tutarı TL')).not.toBeNull();
    expect(sanayiPersonalDataReason('Adı Soyadı: ...')).not.toBeNull();
    expect(sanayiPersonalDataReason('... hususu ilanen tebliğ olunur.')).not.toBeNull();
    // As a header is typed: in capitals, dotted İ included.
    expect(sanayiPersonalDataReason('SIRA NO ADI SOYADI ADRESİ')).not.toBeNull();
    expect(sanayiPersonalDataReason('İLANEN TEBLİĞ OLUNUR')).not.toBeNull();
  });

  it('refuses a valid T.C. kimlik number', () => {
    // 10000000146 satisfies the T.C. checksum.
    expect(sanayiPersonalDataReason('Başvuru sahibi 10000000146')).not.toBeNull();
  });

  it('lets an ordinary announcement through', () => {
    const items = parseSanayiDuyurular(LIST);
    for (const item of items) {
      if (!item.inlineHtml) continue;
      const inline = readInlineContent(item.inlineHtml, item.url);
      if (inline.kind !== 'text') continue;
      expect(sanayiPersonalDataReason(inline.bodyText), item.title).toBeNull();
    }
  });
});
