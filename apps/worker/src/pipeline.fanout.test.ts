import { describe, expect, it } from 'vitest';
import { chooseSummary, type StoredSummary } from './pipeline.js';

/**
 * Which shared summary a firm's draft starts from.
 *
 * The summaries are global and cached - the AI cost is O(documents), never
 * O(documents x tenants) - so every firm reads a variant that already exists.
 * What is per-firm is only which one, and that costs nothing.
 */

const variants: StoredSummary[] = [
  { id: 's-flash', style: 'flash', audience: 'both' },
  { id: 's-exec', style: 'executive', audience: 'investor' },
  { id: 's-action', style: 'action_list', audience: 'entrepreneur' },
];

describe('choosing a summary for a firm', () => {
  it('gives a firm the style it reads this source in', () => {
    expect(chooseSummary(variants, 'executive')?.id).toBe('s-exec');
    expect(chooseSummary(variants, 'action_list')?.id).toBe('s-action');
  });

  it('falls back to the first variant when the firm expressed no preference', () => {
    expect(chooseSummary(variants, null)?.id).toBe('s-flash');
  });

  /**
   * The case worth being explicit about. A firm whose chosen style failed its
   * citation check today - or picked one this source never produces - still hears
   * that the instrument exists, in another voice. Silence is the worse answer by a
   * distance: a missed regulation is the failure the product exists to prevent,
   * and nobody can notice one that was never mentioned.
   */
  it('still delivers when the preferred style is not among the variants', () => {
    expect(chooseSummary(variants, 'timeline')?.id).toBe('s-flash');
  });

  /** Nothing survived verification, so there is nothing to put in front of anyone. */
  it('returns nothing when there is nothing to choose from', () => {
    expect(chooseSummary([], 'executive')).toBeNull();
    expect(chooseSummary([], null)).toBeNull();
  });
});
