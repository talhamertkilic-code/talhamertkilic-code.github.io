import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { fihristUrl, looksLikeFihrist, normalise, parseFihrist, relevantItems } from './parse-fihrist.js';

/**
 * Parsed from a recorded copy of the real page, never from the live site
 * (CLAUDE.md, test rules). Re-record the fixture deliberately when the markup
 * changes; that diff is the early warning that a parser is about to break.
 */
const FIXTURES = join(dirname(fileURLToPath(import.meta.url)), '../../fixtures/resmi-gazete');

const fixture = readFileSync(join(FIXTURES, 'fihrist-2026-09-04.html'), 'utf8');

const fihrist = parseFihrist(fixture, '2026-09-04');

describe('parseFihrist', () => {
  it('reads the official issue number', () => {
    // "04 Eylül 2026 Tarihli ve 33360 Sayılı Resmî Gazete"
    expect(fihrist.issueNumber).toBe(33360);
  });

  it('finds the full-issue PDF, which is the natural plan B', () => {
    expect(fihrist.pdfUrl).toBe('https://www.resmigazete.gov.tr/eskiler/2026/09/20260904.pdf');
  });

  it('reads the neighbouring issues so gaps can be backfilled', () => {
    expect(fihrist.previousDate).toBe('2026-09-03');
    expect(fihrist.nextDate).toBe('2026-09-05');
  });

  it('extracts every indexed item', () => {
    expect(fihrist.items).toHaveLength(7);
  });

  it('carries the section heading down onto the items that follow it', () => {
    // Headings and items are siblings in a flat list, so position is the only
    // thing that tells us which section an item belongs to.
    const regulation = fihrist.items.find((i) => i.title.startsWith('Ödeme Hizmetleri'));
    expect(regulation?.section).toBe('yurutme');
    expect(regulation?.docType).toBe('YÖNETMELİK');

    const judicial = fihrist.items.find((i) => i.title.includes('Yargıtay'));
    expect(judicial?.section).toBe('yargi');
  });

  it('carries the type heading down too, and resets it at a new section', () => {
    const communique = fihrist.items.find((i) => i.docType === 'TEBLİĞ');
    expect(communique?.title).toContain('Veri Paylaşım Servislerine');

    const board = fihrist.items.find((i) => i.docType === 'KURUL KARARLARI');
    expect(board?.title).toContain('Enerji Piyasası Düzenleme Kurulunun');
  });

  it('strips the leading dashes from titles', () => {
    // The index prefixes every entry with "–– ".
    expect(fihrist.items.every((i) => !/^[–—-]/.test(i.title))).toBe(true);
  });

  it('makes every link absolute', () => {
    expect(fihrist.items.every((i) => i.url.startsWith('https://'))).toBe(true);
  });

  it('flags PDF items, which need a different extractor', () => {
    const pdfItems = fihrist.items.filter((i) => i.isPdf);
    expect(pdfItems.map((i) => i.docType)).toContain('KURUL KARARLARI');
    expect(pdfItems.map((i) => i.docType)).toContain('YARGITAY KARARI');
  });
});

describe('relevantItems', () => {
  it('drops the İLÂN section before anything expensive runs', () => {
    // Tender notices and sundry announcements concern nobody we serve, and they
    // are most of a typical issue by volume. Dropping them on structure alone is
    // the largest saving in the pipeline and costs nothing to compute.
    const kept = relevantItems(fihrist);
    expect(kept).toHaveLength(4);
    expect(kept.every((i) => i.section !== 'ilan')).toBe(true);
  });

  it('keeps the regulatory items a law firm actually cares about', () => {
    const kept = relevantItems(fihrist);
    // This issue's payments regulation is exactly the kind of thing a fintech
    // client needs to hear about the same morning.
    expect(kept.some((i) => i.title.includes('Elektronik Para'))).toBe(true);
  });

  it('leaves judicial decisions in: an annulment changes the law', () => {
    expect(relevantItems(fihrist).some((i) => i.section === 'yargi')).toBe(true);
  });
});

describe('normalise', () => {
  it('folds the Turkish dotted and dotless i, which are typed inconsistently', () => {
    expect(normalise('İLÂN BÖLÜMÜ')).toContain('ilan');
    expect(normalise('YÜRÜTME VE İDARE BÖLÜMÜ')).toContain('yurutme');
  });
});

describe('looksLikeFihrist', () => {
  it('accepts the real page', () => {
    expect(looksLikeFihrist(fihrist)).toBe(true);
  });

  /**
   * The failure this guards against is the dangerous one: a WAF interstitial
   * returns HTTP 200, so every status check passes, the parser finds nothing,
   * and a naive crawler records a successful pass over an empty gazette. It then
   * keeps requesting at full rate against a host that is already blocking it.
   */
  it('rejects a challenge page that returned 200 with no gazette in it', () => {
    const waf = parseFihrist(
      '<html><body><h1>Checking your browser</h1><div id="cf-wrapper"></div></body></html>',
      '2026-09-04',
    );
    expect(looksLikeFihrist(waf)).toBe(false);
  });

  it('rejects an empty body', () => {
    expect(looksLikeFihrist(parseFihrist('', '2026-09-04'))).toBe(false);
  });

  /**
   * An issue whose index we could read but which lists nothing is still a real
   * gazette - the heading proves we reached the right page. Treating that as a
   * parser failure would trip the circuit breaker on a quiet day and stop the
   * source for 24 hours over nothing.
   */
  it('accepts a real page that happens to list no items', () => {
    const quiet = parseFihrist(
      '<html><body><div class="preview-title">04 Eylül 2026 Tarihli ve 33360 Sayılı Resmî Gazete</div>' +
        '<div id="html-content"></div></body></html>',
      '2026-09-04',
    );
    expect(quiet.items).toHaveLength(0);
    expect(looksLikeFihrist(quiet)).toBe(true);
  });
});

/**
 * The regression fixture the test rules ask for: the same page after a redesign.
 *
 * `fihrist-yeniden-tasarim.html` is the real index with the item class renamed,
 * which is what a CSS refactor at the institution looks like from out here. The
 * heading is untouched on purpose - that is what makes this break quiet rather
 * than loud, and quiet is the failure mode this project exists to refuse.
 */
describe('the day the site changes', () => {
  const redesigned = parseFihrist(
    readFileSync(join(FIXTURES, 'fihrist-yeniden-tasarim.html'), 'utf8'),
    '2026-09-04',
  );

  /**
   * The honest bad news, pinned so it cannot be forgotten. The heading still
   * reads, so `looksLikeFihrist` says yes and the crawl records a successful
   * pass over a gazette with nothing in it - which is also what a genuinely
   * quiet day looks like, and that ambiguity is deliberate: treating it as a
   * parse failure would trip the circuit breaker and stop the source for a day
   * over nothing.
   *
   * What closes the gap is not this guard but the caller. An index that reads
   * its own heading and finds zero items on a weekday has almost certainly
   * broken, and `runResmiGazete` is where that is worth saying out loud.
   */
  it('still recognises the page, and finds nothing in it', () => {
    expect(redesigned.issueNumber).not.toBeNull();
    expect(redesigned.items).toHaveLength(0);
    expect(looksLikeFihrist(redesigned)).toBe(true);
  });

  /** Nothing plausible-but-wrong: an empty answer is safer than a confident one. */
  it('invents nothing to fill the gap', () => {
    expect(redesigned.items).toEqual([]);
    expect(relevantItems(redesigned)).toEqual([]);
  });
});

/**
 * Supplementary issues - "mükerrer" - recorded from 31 December 2025, the day
 * with six of them.
 *
 * The main index carries only a line of text and a link to each supplement's
 * own index. Parsed as items, those links inherited the İLÂN section's
 * "likely irrelevant" flag and were dropped with the tender notices: the 2026
 * budget law, the import regime and dozens of communiqués, never read.
 */
describe('a day with supplementary issues', () => {
  const main = parseFihrist(readFileSync(join(FIXTURES, 'fihrist-2025-12-31.html'), 'utf8'), '2025-12-31');

  it('lists each supplement with the address of its own index', () => {
    expect(main.supplements.map((s) => s.number)).toEqual([1, 2, 3, 4, 5, 6]);
    expect(main.supplements[0]).toEqual({
      number: 1,
      url: 'https://www.resmigazete.gov.tr/fihrist?tarih=2025-12-31&mukerrer=1',
      title:
        '31/12/2025 tarihli ve 33124 mükerrer sayılı Resmî Gazete’de, 2026 Yılı Merkezi Yönetim Bütçe Kanunu yayımlanmıştır.',
    });
  });

  it('no longer mistakes a supplement for an item', () => {
    expect(main.items.some((i) => i.url.includes('/fihrist?'))).toBe(false);
  });

  it('reads a supplement’s index like any other issue', () => {
    const third = parseFihrist(
      readFileSync(join(FIXTURES, 'fihrist-2025-12-31-mukerrer-3.html'), 'utf8'),
      '2025-12-31',
    );
    expect(looksLikeFihrist(third)).toBe(true);
    expect(third.issueNumber).toBe(33124);
    // Twenty-eight items in the third supplement alone, every one of them
    // relevant: import regime decisions and communiqués.
    const kept = relevantItems(third);
    expect(kept).toHaveLength(28);
    expect(kept[0]!.url).toBe('https://www.resmigazete.gov.tr/eskiler/2025/12/20251231M3-1.pdf');
    expect(kept[0]!.docType).toBe('CUMHURBAŞKANI KARARLARI');
    // A supplement does not announce supplements of its own.
    expect(third.supplements).toEqual([]);
  });

  it('builds the index address for a day and for its supplements', () => {
    expect(fihristUrl('2025-12-31')).toBe('https://www.resmigazete.gov.tr/fihrist?tarih=2025-12-31');
    expect(fihristUrl('2025-12-31', 3)).toBe('https://www.resmigazete.gov.tr/fihrist?tarih=2025-12-31&mukerrer=3');
  });

  it('finds none on an ordinary day', () => {
    expect(fihrist.supplements).toEqual([]);
  });
});
