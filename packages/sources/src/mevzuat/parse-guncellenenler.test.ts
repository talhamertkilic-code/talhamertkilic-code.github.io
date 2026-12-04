import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { looksLikeGuncellenenler, parseGuncellenenler } from './parse-guncellenenler.js';

/**
 * Against a recorded copy of the real home page, never the live site
 * (CLAUDE.md test rules). Recorded 2026-09-09.
 */
const html = readFileSync(
  join(dirname(fileURLToPath(import.meta.url)), '../../fixtures/mevzuat/anasayfa-2026-09-09.html'),
  'utf8',
);

describe('the instruments updated today', () => {
  it('reads every row of the table', () => {
    const updates = parseGuncellenenler(html);

    expect(updates).toHaveLength(9);
    expect(updates.every((u) => u.title.length > 10)).toBe(true);
  });

  it('takes the identity from the link rather than the printed number', () => {
    const sahilGuvenlik = parseGuncellenenler(html).find((u) => u.mevzuatNo === 46272);

    expect(sahilGuvenlik).toMatchObject({
      mevzuatNo: 46272,
      mevzuatTur: 7,
      tertip: 5,
      typeLabel: 'Kurum ve Kuruluş Yönetmelikleri',
    });
    expect(sahilGuvenlik?.url).toBe(
      'https://www.mevzuat.gov.tr/mevzuat?MevzuatNo=46272&MevzuatTur=7&MevzuatTertip=5',
    );
  });

  it('decodes the Turkish characters, which arrive as HTML entities', () => {
    const updates = parseGuncellenenler(html);

    expect(updates.find((u) => u.mevzuatNo === 46272)?.title).toBe(
      'SAHİL GÜVENLİK KOMUTANLIĞINA AİT ARAÇ, GEREÇ, MAL VE MALZEMELERİN SATIŞ, HİBE, HEK VE HURDA DURUM VE İŞLEMLERİ İLE HİZMET SATIŞINA DAİR YÖNETMELİK',
    );
  });

  /**
   * The reason this source earns its place next to the Gazette. The Gazette
   * published an amending communiqué; only this table says which consolidated
   * instrument now reads differently - here one first published in 2013.
   */
  it('catches an old instrument amended today', () => {
    const sut = parseGuncellenenler(html).find((u) => u.mevzuatNo === 17229);

    expect(sut?.title).toBe('SOSYAL GÜVENLİK KURUMU SAĞLIK UYGULAMA TEBLİĞİ');
    expect(sut?.typeLabel).toBe('Tebliğler');
  });

  /**
   * The trap this parser exists to avoid. The Gazette reference printed on each
   * row is the instrument's ORIGINAL publication, not today's amendment. Read as
   * a change date it would date the Health Implementation Communiqué to 2013,
   * and would invite a join against the Gazette on an issue number that has
   * nothing to do with the change.
   */
  it('keeps the printed Gazette reference as the original publication, not the change', () => {
    const sut = parseGuncellenenler(html).find((u) => u.mevzuatNo === 17229);

    expect(sut?.originalGazetteDate).toBe('2013-03-24');
    expect(sut?.originalGazetteIssue).toBe(28597);
  });

  it('converts the printed date to ISO', () => {
    const recent = parseGuncellenenler(html).find((u) => u.mevzuatNo === 46272);

    expect(recent?.originalGazetteDate).toBe('2026-09-08');
    expect(recent?.originalGazetteIssue).toBe(33364);
  });

  /**
   * The site links an instrument two ways, and both are in this one table: a
   * query string for texts it renders, and a file name that encodes the same key
   * for the ones it serves as PDF. Reading only the query shape dropped these two
   * rows - and they were the Presidential Decisions, the class of instrument a
   * client is most likely to care about. Nothing reported the loss: the parser
   * returned a plausible list, only shorter.
   */
  it('reads the rows whose key is encoded in a PDF file name', () => {
    const kararlar = parseGuncellenenler(html).filter((u) => u.typeLabel === 'Cumhurbaşkanı Kararları');

    expect(kararlar.map((u) => u.mevzuatNo)).toEqual([11782, 11781]);
    expect(kararlar[0]).toMatchObject({
      mevzuatTur: 20,
      tertip: 5,
      isPdf: true,
      url: 'https://www.mevzuat.gov.tr/MevzuatMetin/20.5.11782.pdf',
    });
  });

  it('marks the HTML-rendered instruments as not PDF, so the right reader is used', () => {
    expect(parseGuncellenenler(html).find((u) => u.mevzuatNo === 17229)?.isPdf).toBe(false);
  });

  it('does not mistake the header row for an instrument', () => {
    expect(parseGuncellenenler(html).some((u) => /Mevzuat No/i.test(u.title))).toBe(false);
  });

  /**
   * The rest of the page carries other links with the same query shape - the
   * favourites list, the constitution iframe. Anchoring on the tab's id keeps
   * them out; anchoring on "the only table" would not, the day a second appears.
   */
  it('reads only the updated-today tab', () => {
    const numbers = parseGuncellenenler(html).map((u) => u.mevzuatNo);

    expect(new Set(numbers).size).toBe(numbers.length);
    expect(numbers).not.toContain(2709); // the constitution, linked elsewhere on the page
  });
});

describe('did we get the page we asked for', () => {
  it('recognises the real home page', () => {
    expect(looksLikeGuncellenenler(html)).toBe(true);
  });

  /**
   * mevzuat.gov.tr sits behind a WAF, and a challenge page returns 200. Without
   * this gate the crawler would record success and keep requesting a host that
   * is refusing it - the surest route to a ban.
   */
  it('rejects a challenge page that returned 200', () => {
    expect(
      looksLikeGuncellenenler('<html><body><h1>Attention Required</h1><p>Checking your browser</p></body></html>'),
    ).toBe(false);
  });

  /**
   * A quiet day is not a failure. The tab is there, the table is empty, and the
   * right answer is "nothing changed" - not a tripped circuit breaker.
   */
  it('accepts the page on a day when nothing was updated', () => {
    const quiet =
      '<div class="tab-pane" id="bugunGuncellenenMevzuat"><table><tbody></tbody></table></div>';

    expect(looksLikeGuncellenenler(quiet)).toBe(true);
    expect(parseGuncellenenler(quiet)).toEqual([]);
  });
});

/**
 * The regression fixture the test rules ask for: the same page after a redesign.
 *
 * `anasayfa-yeniden-tasarim.html` is the real home page with its tables, rows
 * and cells turned into divs and spans - the move from a table to a card layout,
 * which is the commonest redesign there is. The tab keeps its id, so the guard
 * still calls the page genuine. That is what makes the break quiet.
 *
 * Getting here took two attempts, and the first one is worth recording: removing
 * only the `<tbody>` tags changed nothing, because an HTML parser puts them back.
 * A regression fixture has to break the structure the selector actually depends
 * on, not the structure the markup appears to have.
 */
describe('the day the site changes', () => {
  const redesigned = readFileSync(
    join(dirname(fileURLToPath(import.meta.url)), '../../fixtures/mevzuat/anasayfa-yeniden-tasarim.html'),
    'utf8',
  );

  /**
   * Pinned as it actually behaves, not as we would like. An empty result here is
   * indistinguishable from a genuinely quiet day, and deliberately so: some days
   * nothing is updated, and calling that a parse failure would trip the circuit
   * breaker against a site that answered correctly.
   *
   * What closes the gap is not this parser but app.silent_sources, which now
   * counts this source's output as well - it could not see it at all until
   * migration 20260910210000, because this pass writes legislation_updates and
   * the detector only read documents. A break here used to be undetectable by
   * anything, forever.
   */
  it('still recognises the page, and finds nothing in it', () => {
    expect(looksLikeGuncellenenler(redesigned)).toBe(true);
    expect(parseGuncellenenler(redesigned)).toEqual([]);
  });

  /** Nothing plausible-but-wrong: an empty answer beats a confident one. */
  it('invents no rows to fill the gap', () => {
    for (const update of parseGuncellenenler(redesigned)) {
      expect(update).toBeUndefined();
    }
  });
});
