import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { looksLikeGibMevzuat } from './parse-mevzuat.js';
import { GIB_DRAFTS_PAGE, gibDraftsRequest, looksLikeGibTaslaklar, parseGibTaslaklar } from './parse-taslaklar.js';

function fixture(name: string): string {
  return readFileSync(fileURLToPath(new URL(`./fixtures/${name}`, import.meta.url)), 'utf8');
}

describe('GİB drafts open for comment', () => {
  const list = fixture('taslaklar.json');

  it('asks the portal’s own drafts endpoint, newest first', () => {
    const request = gibDraftsRequest();
    expect(request.url).toContain('/api/gibportal/mevzuat/taslak/list');
    expect(request.url).toContain('sortType=DESC');
    expect(JSON.parse(request.body)).toEqual({ status: 2, deleted: false });
  });

  it('reads each draft with its announcement in full, marked as a draft', () => {
    expect(looksLikeGibTaslaklar(list)).toBe(true);
    // The circular parser's shape requires a page link drafts do not have.
    expect(looksLikeGibMevzuat(list)).toBe(false);
    const items = parseGibTaslaklar(list);
    expect(items).toHaveLength(2);
    expect(items[0]).toMatchObject({
      url: `${GIB_DRAFTS_PAGE}#taslak-16`,
      publishedAt: '2025-12-16',
      unitTr: 'Görüşe açılan taslak',
    });
    expect(items[0]!.title.startsWith('Taslak: Vergi Usul Kanunu Genel Tebliği (Sıra No: 509)')).toBe(true);
    expect(items[0]!.inlineHtml).toContain('taslağı hazırlanmıştır');
    // Two drafts, two addresses: deduplication cannot fold them together.
    expect(new Set(items.map((i) => i.url)).size).toBe(2);
  });

  it('refuses an answer that is not the list', () => {
    expect(looksLikeGibTaslaklar('<html>bakım çalışması</html>')).toBe(false);
    expect(parseGibTaslaklar('{"error":"x"}')).toEqual([]);
  });
});
