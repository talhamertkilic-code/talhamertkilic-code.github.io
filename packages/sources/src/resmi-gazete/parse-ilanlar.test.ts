import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  containsTurkishNationalId,
  looksLikeCesitliIlanlar,
  parseCesitliIlanlar,
  WATCHED_ISSUERS,
} from './parse-ilanlar.js';

// The Gazette serves its notice pages in windows-1254, as it does its items.
const page = new TextDecoder('windows-1254').decode(
  readFileSync(fileURLToPath(new URL('../../fixtures/resmi-gazete/cesitli-ilanlar-2026-09-04.htm', import.meta.url))),
);
const BASE = 'https://www.resmigazete.gov.tr/ilanlar/eskiilanlar/2026/09/20260904-4.htm';

describe('Resmî Gazete çeşitli ilânlar', () => {
  it('recognises a day’s notice index', () => {
    expect(looksLikeCesitliIlanlar(page)).toBe(true);
    expect(looksLikeCesitliIlanlar('<html><body>bakım</body></html>')).toBe(false);
  });

  it('keeps nothing on a day the watched institutions did not publish', () => {
    // 4 September carries universities, ministries and EPDK - none of which is
    // a source we cannot read directly.
    expect(parseCesitliIlanlar(page, BASE)).toEqual([]);
  });

  it('pulls a watched institution’s notice out as its own PDF', () => {
    // EPDK stands in for Rekabet and SEDDK here, because it is what this day
    // actually carried.
    const [notice] = parseCesitliIlanlar(page, BASE, [
      { pattern: /Enerji\s+Piyasas[ıi]\s+D[üu]zenleme/i, sourceKey: 'epdk', nameTr: 'EPDK' },
    ]);
    expect(notice!.url).toBe('https://www.resmigazete.gov.tr/ilanlar/eskiilanlar/2026/09/20260904-4-9.pdf');
    expect(notice!.title).toBe('Enerji Piyasası Düzenleme Kurumundan — Resmî Gazete ilanı');
    expect(notice!.publishedAt).toBe('2026-09-04');
    expect(notice!.isPdf).toBe(true);
  });

  it('watches exactly the institutions whose own sites are closed to us', () => {
    // Reading an open institution here as well would put two drafts about one
    // event in a lawyer's inbox.
    expect(WATCHED_ISSUERS.map((w) => w.sourceKey)).toEqual(['rekabet-kurumu', 'seddk']);
    expect(WATCHED_ISSUERS[0]!.pattern.test('Rekabet Kurumu Başkanlığından')).toBe(true);
    expect(
      WATCHED_ISSUERS[1]!.pattern.test('Sigortacılık ve Özel Emeklilik Düzenleme ve Denetleme Kurumundan'),
    ).toBe(true);
  });
});

describe('the personal identifier guard', () => {
  it('stops a notice that names someone by their national identity number', () => {
    // 10000000146 satisfies the T.C. checksum. A notice carrying one is recorded
    // and linked, never sent to a model (red line #1).
    expect(containsTurkishNationalId('Acente: A. Yılmaz, 10000000146 kimlik numaralı')).toBe(true);
    expect(containsTurkishNationalId('T.C. Kimlik No: ***')).toBe(true);
  });

  it('reads the phrase in capitals, dotted İ and all', () => {
    // How a form prints it. /kimlik/i does not match "KİMLİK": a JavaScript regex
    // does not fold "İ" into "i", and the first version of this guard missed it.
    expect(containsTurkishNationalId('T.C. KİMLİK NO: ***')).toBe(true);
    expect(containsTurkishNationalId('TC KİMLİK NUMARASI')).toBe(true);
  });

  it('does not mistake a decision number or a sum for an identity number', () => {
    // 12345678901 fails the checksum; so do almost all other 11-digit runs.
    expect(containsTurkishNationalId('Kurul Kararı 12345678901 sayılı, 25.000.000 TL')).toBe(false);
    expect(containsTurkishNationalId('Rekabet Kurulunun 2026-12/345 sayılı kararı')).toBe(false);
  });
});
