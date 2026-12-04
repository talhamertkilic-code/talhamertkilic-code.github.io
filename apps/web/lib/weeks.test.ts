import { describe, expect, it } from 'vitest';
import { addDays, istanbulDay, mondayOf, weekLabel } from './weeks';

describe('weeks as a firm counts them', () => {
  it('runs Monday to Sunday', () => {
    expect(mondayOf('2026-09-14')).toBe('2026-09-14'); // a Monday
    expect(mondayOf('2026-09-13')).toBe('2026-09-07'); // a Sunday
    expect(addDays('2026-09-07', 6)).toBe('2026-09-13');
  });

  it('puts an approval at 01:30 on a Monday in Istanbul in that Monday’s week', () => {
    expect(istanbulDay('2026-09-13T22:30:00Z')).toBe('2026-09-14');
    expect(mondayOf(istanbulDay('2026-09-13T22:30:00Z'))).toBe('2026-09-14');
  });

  it('says a week the way it is written', () => {
    expect(weekLabel('2026-09-07')).toBe('7–13 Eylül 2026');
    expect(weekLabel('2026-09-28')).toBe('28 Eylül – 4 Ekim 2026');
    expect(weekLabel('2025-12-29')).toBe('29 Aralık 2025 – 4 Ocak 2026');
    expect(weekLabel('2026-09-07', 'en')).toBe('7–13 September 2026');
  });
});
