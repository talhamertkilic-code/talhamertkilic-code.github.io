import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { courtDecisionGuard, scrubCourtText } from './court-text.js';
import {
  danistayDocumentUrl,
  danistayListRequestBody,
  looksLikeDanistayList,
  parseDanistayList,
  readDanistayDecision,
} from './danistay/parse-api.js';
import {
  looksLikeYargitayList,
  parseYargitayList,
  readYargitayDecision,
  yargitayDocumentUrl,
  yargitayIdFromUrl,
  yargitayListRequestBody,
} from './yargitay/parse-api.js';

/**
 * The high courts' decision databases, as recorded on 2026-09-14.
 *
 * The Danıştay fixture had the parties' UETS e-notification codes replaced with
 * zeros when it was recorded: they are personal data and have no business in a
 * repository. Their layout is kept, so the scrubber is tested on the real shape.
 */

function fixture(path: string): string {
  return readFileSync(fileURLToPath(new URL(`./${path}`, import.meta.url)), 'utf8');
}

describe('Yargıtay karar arama', () => {
  it('asks for one General Assembly, newest decision first, with every field the service insists on', () => {
    const body = JSON.parse(yargitayListRequestBody('Hukuk Genel Kurulu'));
    expect(body.data).toMatchObject({ birimYrgKurulDaire: 'Hukuk Genel Kurulu', siralama: '3', siralamaDirection: 'desc', pageNumber: 1 });
    expect(Object.keys(body.data)).toContain('arananKelime');
  });

  it('reads the list with the Court’s numbering and the decision date', () => {
    const list = fixture('yargitay/fixtures/hgk-liste.json');
    expect(looksLikeYargitayList(list)).toBe(true);
    const items = parseYargitayList(list, 'Hukuk Genel Kurulu');
    expect(items.length).toBe(10);
    expect(items[0]).toMatchObject({
      title: 'Yargıtay Hukuk Genel Kurulu E.2026/543, K.2026/443 (01.07.2026)',
      url: 'https://karararama.yargitay.gov.tr/getDokuman?id=1222564000',
      publishedAt: '2026-07-01',
      officialRef: 'E.2026/543, K.2026/443',
      isPdf: false,
    });
    expect(yargitayIdFromUrl(items[0]!.url)).toBe('1222564000');
    expect(yargitayDocumentUrl('1222564000')).toBe(items[0]!.url);
  });

  it('refuses an error dressed as an answer - the service’s own "enter search criteria"', () => {
    const error = fixture('yargitay/fixtures/hgk-arama-kriteri-hatasi.json');
    expect(looksLikeYargitayList(error)).toBe(false);
    expect(parseYargitayList(error, 'Hukuk Genel Kurulu')).toEqual([]);
    expect(readYargitayDecision(error)).toBeNull();
  });

  it('reads a decision in full, anonymised as published', () => {
    const decision = readYargitayDecision(fixture('yargitay/fixtures/hgk-karar.json'));
    expect(decision).not.toBeNull();
    expect(decision!.bodyText.length).toBeGreaterThan(10_000);
    expect(decision!.bodyText).toContain('Hukuk Genel Kurulunca dosyadaki belgeler incelendikten sonra gereği düşünüldü');
    expect(courtDecisionGuard(decision!.bodyText)).toBeNull();
  });

  it('does not summarise a page-long procedural decision', () => {
    const procedural = readYargitayDecision(fixture('yargitay/fixtures/hgk-karar-usul.json'));
    expect(procedural).not.toBeNull();
    expect(courtDecisionGuard(procedural!.bodyText)).toMatch(/Usule ilişkin karar/);
  });
});

describe('Danıştay karar arama', () => {
  it('asks for one board, newest first', () => {
    const body = JSON.parse(danistayListRequestBody('İdare Dava Daireleri Kurulu'));
    expect(body.data).toMatchObject({ daire: 'İdare Dava Daireleri Kurulu', siralama: '3', siralamaDirection: 'desc' });
  });

  it('reads the list and points each item at the decision’s own page', () => {
    const list = fixture('danistay/fixtures/iddk-liste.json');
    expect(looksLikeDanistayList(list)).toBe(true);
    const items = parseDanistayList(list, 'İdare Dava Daireleri Kurulu');
    expect(items.length).toBe(10);
    expect(items[0]).toMatchObject({
      title: 'Danıştay İdare Dava Daireleri Kurulu E.2025/2662, K.2026/123 (15.01.2026)',
      url: danistayDocumentUrl('1224431300'),
      publishedAt: '2026-01-15',
    });
    expect(items[0]!.url).toContain('&arananKelime=');
  });

  it('reads the decision out of its page, without the parties’ e-notification codes', () => {
    const decision = readDanistayDecision(fixture('danistay/fixtures/iddk-karar.html'));
    expect(decision).not.toBeNull();
    expect(decision!.title).toBe('DANIŞTAY İDARİ DAVA DAİRELERİ KURULU 2025/2662 E. , 2026/123 K.');
    expect(decision!.bodyText).toContain('Subay Sicil Yönetmeliği');
    expect(decision!.bodyText).not.toMatch(/UETS Kodu:\s*\d/);
    expect(decision!.bodyText).toContain('[e-tebligat adresi çıkarıldı]');
    expect(courtDecisionGuard(decision!.bodyText)).toBeNull();
  });

  it('refuses the service’s error for a request without its required parameter', () => {
    const error = fixture('danistay/fixtures/iddk-karar-parametre-hatasi.json');
    expect(readDanistayDecision(error)).toBeNull();
    expect(looksLikeDanistayList(error)).toBe(false);
  });
});

describe('what a court text may not carry', () => {
  it('takes out e-notification codes and addresses, and nothing else', () => {
    const text = 'KARŞI TARAF (DAVACI) : ...\n UETS Kodu: 18061-60375-37805 (E-Tebligat)\nVEKİLİ : Av. ... (avukat@ornek.com.tr, ornek@hs01.kep.tr)\nMadde 60 iptal edilmiştir.';
    const clean = scrubCourtText(text);
    expect(clean).not.toMatch(/\d{5}-\d{5}/);
    expect(clean).not.toContain('@');
    expect(clean).toContain('Madde 60 iptal edilmiştir.');
  });

  it('keeps a decision naming a T.C. kimlik number away from a model', () => {
    expect(courtDecisionGuard('Davacı T.C. Kimlik No: 10000000146 ... uzun karar metni')).toMatch(/T\.C\. kimlik/);
  });
});
