import { describe, expect, it } from 'vitest';
import { DEFAULT_HORIZON_DAYS, isBeyondHorizon } from './announcements.js';

describe('the freshness horizon', () => {
  const now = new Date('2026-09-13T10:00:00+03:00');

  it('reads anything published inside it', () => {
    expect(isBeyondHorizon('2026-09-11', DEFAULT_HORIZON_DAYS, now)).toBe(false);
    // BDDK dates a decision by the Board meeting. Six weeks between meeting and
    // posting still has to be read the day it is posted.
    expect(isBeyondHorizon('2026-07-30', DEFAULT_HORIZON_DAYS, now)).toBe(false);
  });

  it('skips what was settled long ago', () => {
    // BDDK's first pass offered decisions back to 2024. Reading them would have
    // been model spend on history and drafts nobody asked for.
    expect(isBeyondHorizon('2026-03-12', DEFAULT_HORIZON_DAYS, now)).toBe(true);
    expect(isBeyondHorizon('2024-08-20', DEFAULT_HORIZON_DAYS, now)).toBe(true);
  });

  it('never treats an unreadable date as old', () => {
    // Not knowing an item's age is not evidence that it is old.
    expect(isBeyondHorizon('tarih yok', DEFAULT_HORIZON_DAYS, now)).toBe(false);
  });
});
