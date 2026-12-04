import { describe, expect, it } from 'vitest';
import { contentHash } from './hash.js';

/**
 * resmigazete.gov.tr sends `Cache-Control: no-store` and no ETag (measured
 * 2026-09-07), so content hashing is the only change signal we have there.
 * It has to survive the noise a page re-render produces.
 */
describe('contentHash', () => {
  it('is stable across insignificant whitespace changes', () => {
    expect(contentHash('<p>Tebliğ  yayımlandı</p>')).toBe(contentHash('<p>Tebliğ\n\tyayımlandı</p>'));
  });

  it('ignores scripts, styles and comments', () => {
    const a = '<p>Karar</p><script>var t=1757000000;</script>';
    const b = '<p>Karar</p><script>var t=1757009999;</script>';
    expect(contentHash(a)).toBe(contentHash(b));
  });

  it('ignores rotating ASP.NET view state, which several institutions emit', () => {
    const a = '<input __VIEWSTATE="AAAA" /><p>Duyuru</p>';
    const b = '<input __VIEWSTATE="BBBB" /><p>Duyuru</p>';
    expect(contentHash(a)).toBe(contentHash(b));
  });

  it('changes when the actual content changes', () => {
    expect(contentHash('<p>Tebliğ yayımlandı</p>')).not.toBe(contentHash('<p>Tebliğ yürürlükten kaldırıldı</p>'));
  });
});
