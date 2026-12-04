import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { decodeDocument } from './extract-item.js';
import {
  classicIndexDate,
  classicIndexUrl,
  isClassicIndexUrl,
  looksLikeClassicIndex,
  parseClassicIndex,
} from './parse-eskiler.js';
import { parseFihrist, relevantItems, type Fihrist } from './parse-fihrist.js';

/**
 * Plan B against plan A, on the same recorded issues. The classic pages are
 * kept as the bytes the Gazette served - Windows-1254 - and decoded the way the
 * pass decodes them.
 */
const FIXTURES = join(dirname(fileURLToPath(import.meta.url)), '../../fixtures/resmi-gazete');

const classic = (name: string): string =>
  decodeDocument(new Uint8Array(readFileSync(join(FIXTURES, name))));
const modern = (name: string): string => readFileSync(join(FIXTURES, name), 'utf8');

const squash = (text: string | null): string | null => text?.replace(/\s+/g, ' ').trim() ?? null;

function shape(index: Fihrist) {
  return index.items.map((i) => ({
    url: i.url,
    section: i.section,
    docType: squash(i.docType),
    isPdf: i.isPdf,
    likelyIrrelevant: i.likelyIrrelevant,
    title: squash(i.title),
  }));
}

describe('the classic daily index (plan B)', () => {
  it('addresses a day and its supplements the way the archive does', () => {
    expect(classicIndexUrl('2026-09-04')).toBe('https://www.resmigazete.gov.tr/eskiler/2026/09/20260904.htm');
    expect(classicIndexUrl('2025-12-31', 3)).toBe(
      'https://www.resmigazete.gov.tr/eskiler/2025/12/20251231M3.htm',
    );
    expect(classicIndexDate(classicIndexUrl('2025-12-31', 3))).toBe('2025-12-31');
    // An item page is not an index, and neither is plan A's.
    expect(isClassicIndexUrl('https://www.resmigazete.gov.tr/eskiler/2026/09/20260904-1.htm')).toBe(false);
    expect(isClassicIndexUrl('https://www.resmigazete.gov.tr/fihrist?tarih=2026-09-04')).toBe(false);
  });

  it.each([
    ['2026-09-04', 'eskiler-2026-09-04.htm', 'fihrist-2026-09-04.html'],
    ['2025-12-31', 'eskiler-2025-12-31.htm', 'fihrist-2025-12-31.html'],
    ['2025-12-31', 'eskiler-2025-12-31-mukerrer-3.htm', 'fihrist-2025-12-31-mukerrer-3.html'],
  ])('reads %s from %s exactly as plan A reads the same issue', (date, classicFile, modernFile) => {
    const b = parseClassicIndex(classic(classicFile), date);
    const a = parseFihrist(modern(modernFile), date);

    expect(looksLikeClassicIndex(b)).toBe(true);
    expect(b.issueNumber).toBe(a.issueNumber);
    expect(b.pdfUrl).toBe(a.pdfUrl);
    // Same pages, same order, same headings: what a pass stores does not depend
    // on the route it took, and a document read on plan B is recognised on A.
    expect(shape(b)).toEqual(shape(a));
    expect(relevantItems(b)).toHaveLength(relevantItems(a).length);
  });

  it('follows a day’s supplements to their own classic indexes', () => {
    const day = parseClassicIndex(classic('eskiler-2025-12-31.htm'), '2025-12-31');
    const a = parseFihrist(modern('fihrist-2025-12-31.html'), '2025-12-31');

    expect(day.supplements.map((s) => s.number)).toEqual(a.supplements.map((s) => s.number));
    expect(day.supplements[2]!.url).toBe(classicIndexUrl('2025-12-31', 3));
    // Read on the same route: a pass on plan B must not step back onto plan A.
    expect(day.supplements.every((s) => isClassicIndexUrl(s.url))).toBe(true);
  });

  it('keeps the notices as notices, on the page plan A links', () => {
    const b = parseClassicIndex(classic('eskiler-2026-09-04.htm'), '2026-09-04');
    const notices = b.items.filter((i) => i.section === 'ilan');
    expect(notices.length).toBeGreaterThan(0);
    expect(notices.every((i) => i.likelyIrrelevant)).toBe(true);
    const misc = notices.find((i) => /Çeşitli\s+İl[aâ]nlar/i.test(i.title));
    expect(misc?.url).toBe('https://www.resmigazete.gov.tr/ilanlar/eskiilanlar/2026/09/20260904-4.htm');
  });

  it('reads the Turkish only through the declared charset', () => {
    const naive = parseClassicIndex(new TextDecoder('utf-8').decode(readFileSync(join(FIXTURES, 'eskiler-2026-09-04.htm'))), '2026-09-04');
    const decoded = parseClassicIndex(classic('eskiler-2026-09-04.htm'), '2026-09-04');
    expect(decoded.items[0]!.title.startsWith('Ödeme Hizmetleri')).toBe(true);
    expect(naive.items[0]!.title.startsWith('Ödeme Hizmetleri')).toBe(false);
  });

  it('refuses a page that is not the index', () => {
    const challenge = parseClassicIndex(
      '<html><body><p>Erişiminiz geçici olarak kısıtlanmıştır.</p></body></html>',
      '2026-09-04',
    );
    expect(looksLikeClassicIndex(challenge)).toBe(false);
  });
});
