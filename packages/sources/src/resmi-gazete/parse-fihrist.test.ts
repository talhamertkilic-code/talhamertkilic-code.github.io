import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { normalise, parseFihrist, relevantItems } from './parse-fihrist.js';

/**
 * Parsed from a recorded copy of the real page, never from the live site
 * (CLAUDE.md, test rules). Re-record the fixture deliberately when the markup
 * changes; that diff is the early warning that a parser is about to break.
 */
const fixture = readFileSync(
  join(dirname(fileURLToPath(import.meta.url)), '../../fixtures/resmi-gazete/fihrist-2026-09-04.html'),
  'utf8',
);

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
