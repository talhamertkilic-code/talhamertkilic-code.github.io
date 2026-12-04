import { describe, expect, it } from 'vitest';
import { limitReached, planAllows, upgradeTarget } from './plan';
import { PLANS, planByKey, scheduleTr, yearlyMonthlyMinor, formatTry, SOURCES } from './product';

/**
 * The panel's copy of the entitlements.
 *
 * Not the authority - `app.org_has_entitlement` is - but the copy decides what
 * a lawyer is shown, so it has to agree with the table it copies. The first
 * block pins it to the `plan_entitlements` rows as they stand (read from the
 * database on 2026-10-05, after 20261005150000 opened client delivery on Solo). That copy cannot see a migration; `plan.live.test.ts`
 * reads the rows themselves and fails if the page and the database disagree.
 */

const solo = planByKey('solo');
const buro = planByKey('buro');
const partner = planByKey('partner');

describe('the copy agrees with plan_entitlements', () => {
  it('seats, client limits and client delivery per package', () => {
    expect(PLANS.map((p) => [p.key, p.seats, p.clientLimit, p.clientDelivery])).toEqual([
      ['solo', 1, 50, true],
      ['buro', 6, 200, true],
      ['partner', null, null, true],
    ]);
  });
});

describe('what each package opens', () => {
  it('opens every client-delivery screen on every package, together', () => {
    // One entitlement seen from four screens: a split gate leaves half a door
    // open. Since 2026-10-05 it is open on all three packages.
    for (const feature of ['clients', 'delivery', 'mailbox', 'dsr'] as const) {
      expect(planAllows(solo, feature)).toBe(true);
      expect(planAllows(buro, feature)).toBe(true);
      expect(planAllows(partner, feature)).toBe(true);
    }
  });

  it('keeps the team to Büro and Partner: Solo is the lawyer alone', () => {
    expect(planAllows(solo, 'team')).toBe(false);
    expect(planAllows(buro, 'team')).toBe(true);
    expect(planAllows(partner, 'team')).toBe(true);
    expect(upgradeTarget(solo, 'team')?.key).toBe('buro');
  });

  it('keeps sources added for one firm to Partner', () => {
    expect(planAllows(buro, 'custom_source')).toBe(false);
    expect(planAllows(partner, 'custom_source')).toBe(true);
  });
});

describe('where an upgrade leads', () => {
  it('sends a full Solo to Büro for more clients or a team', () => {
    expect(upgradeTarget(solo, 'client_limit')?.key).toBe('buro');
    expect(upgradeTarget(solo, 'team')?.key).toBe('buro');
  });

  it('sends a full Büro to Partner for more seats or more clients', () => {
    expect(upgradeTarget(solo, 'seats')?.key).toBe('buro');
    expect(upgradeTarget(buro, 'seats')?.key).toBe('partner');
    expect(upgradeTarget(buro, 'client_limit')?.key).toBe('partner');
  });

  it('has nowhere further to send Partner', () => {
    expect(upgradeTarget(partner, 'seats')).toBeNull();
    expect(upgradeTarget(partner, 'clients')).toBeNull();
  });
});

describe('limits', () => {
  it('counts the ceiling as reached at, not after, the limit', () => {
    expect(limitReached(solo, 'client_limit', 49)).toBe(false);
    expect(limitReached(solo, 'client_limit', 50)).toBe(true);
    expect(limitReached(buro, 'client_limit', 199)).toBe(false);
    expect(limitReached(buro, 'client_limit', 200)).toBe(true);
    expect(limitReached(solo, 'seats', 1)).toBe(true);
  });

  it('never reaches a ceiling that is not there', () => {
    expect(limitReached(partner, 'seats', 10_000)).toBe(false);
    expect(limitReached(partner, 'client_limit', 10_000)).toBe(false);
  });
});

describe('prices and schedules as the site prints them', () => {
  it('prints a yearly plan as ten months, and its monthly equivalent in whole lira', () => {
    // VAT-inclusive from 2026-09-20: 2.400 ₺ and 4.800 ₺ a month.
    expect(formatTry(solo.monthlyMinor ?? 0)).toBe('2.400');
    expect(formatTry(buro.monthlyMinor ?? 0)).toBe('4.800');
    expect(formatTry(solo.yearlyTotalMinor ?? 0)).toBe('24.000');
    expect(formatTry(yearlyMonthlyMinor(solo) ?? 0)).toBe('2.000');
    expect(formatTry(yearlyMonthlyMinor(buro) ?? 0)).toBe('4.000');
    expect(yearlyMonthlyMinor(partner)).toBeNull();
  });

  /** Ten months for twelve, in both packages: the yearly line has to keep saying two are free. */
  it('keeps the yearly total at ten times the monthly price', () => {
    for (const plan of [solo, buro]) {
      expect(plan.yearlyTotalMinor).toBe((plan.monthlyMinor ?? 0) * 10);
    }
  });

  it('says a day set once when a source has two windows on it', () => {
    const gazette = SOURCES.find((s) => s.key === 'resmi-gazete');
    expect(gazette).toBeDefined();
    const line = scheduleTr({
      ...gazette!,
      windows: [
        { daysOfWeek: [], startHour: 6, endHour: 11 },
        { daysOfWeek: [], startHour: 17, endHour: 23 },
      ],
      inWindowMinutes: 30,
    });
    expect(line).toBe('Her gün 06:00–11:00 ve 17:00–23:00 · 30 dakikada bir');
  });
});
