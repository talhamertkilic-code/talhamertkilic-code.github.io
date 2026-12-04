import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { looksLikeTcmbBasin, parseTcmbBasin } from './parse-basin.js';
import { redactCredentials } from '../fixtures.js';

/**
 * The fixture is the DOM *after* rendering, not what the server sent.
 *
 * That is the only honest fixture for a browser-channel source: the server's
 * HTML has no list in it, so a fixture of it would test a parser against a page
 * the parser never sees. The cost is that this fixture also captures whatever
 * the scripts happened to build that day, which is exactly what we want to
 * regress against.
 */
const html = readFileSync(
  fileURLToPath(new URL('./fixtures/basin-rendered.html', import.meta.url)),
  'utf8',
);

const BASE = 'https://www.tcmb.gov.tr/wps/wcm/connect/TR/TCMB+TR/Main+Menu/Duyurular/Basin';

describe('TCMB basın duyuruları', () => {
  it('recognises a completed render', () => {
    expect(looksLikeTcmbBasin(html)).toBe(true);
    // The server's own HTML has no collection in it. If this ever passed, the
    // source should leave the browser channel.
    expect(looksLikeTcmbBasin('<html><body><nav>Duyurular</nav></body></html>')).toBe(false);
  });

  it('reads title, date and the institution’s own number', () => {
    const items = parseTcmbBasin(html, BASE);
    expect(items.length).toBeGreaterThanOrEqual(10);

    const first = items[0]!;
    expect(first.title).toContain('Banknotların Tedavüle Çıkarılmasına İlişkin Basın Duyurusu');
    expect(first.publishedAt).toBe('2026-09-11');
    expect(first.officialRef).toBe('2026/39');
    expect(first.isPdf).toBe(true);
  });

  it('takes the PDF rather than the page about it', () => {
    // A render costs about a dozen requests. Following each item through the
    // browser would turn one pass into a hundred and fifty requests against a
    // central bank; the PDF is a plain fetch and is the document itself.
    const items = parseTcmbBasin(html, BASE);
    expect(items.filter((i) => i.isPdf).length).toBeGreaterThan(items.length * 0.8);
  });

  it('strips the cache key WebSphere hangs off its file links', () => {
    // `CACHEID` is volatile. Everything downstream recognises an already-seen
    // document by its URL, so leaving it in would re-download, re-classify and
    // re-summarise the same announcement every time the portal regenerated its
    // cache key.
    const items = parseTcmbBasin(html, BASE);
    for (const item of items) {
      expect(item.url).not.toContain('CACHEID');
      if (item.isPdf) {
        // Measured: MOD=AJPERES alone serves the file, dropping the query is a
        // 404. So the needed parameter stays.
        expect(item.url).toContain('MOD=AJPERES');
      }
    }
  });

  it('lists each announcement once', () => {
    const items = parseTcmbBasin(html, BASE);
    expect(new Set(items.map((i) => i.url)).size).toBe(items.length);
  });

  it('carries no credential from the rendered page', () => {
    // A rendered fixture captures whatever the page's scripts put in the DOM,
    // which is a wider surface than server HTML. TÜRKPATENT's page embedded the
    // institution's live Google Maps key; this check is why that cannot recur
    // silently.
    expect(redactCredentials(html).removed).toEqual([]);
  });
});
