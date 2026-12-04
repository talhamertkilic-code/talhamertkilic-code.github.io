import { describe, expect, it } from 'vitest';
import { ASKS_CONSENT, CATEGORIES, CONSENT_COOKIE, parseChoice, readConsentCookie, serializeChoice } from './consent';

/**
 * The stored cookie choice.
 *
 * Every doubtful reading has to come out as "no choice", which shows the
 * notice again: a stale or malformed cookie read as consent would run a tool
 * nobody agreed to, and that is the one failure this file exists to prevent.
 */

const now = new Date('2026-09-13T12:00:00Z');

describe('the stored choice', () => {
  it('round-trips both bits and the time', () => {
    const raw = serializeChoice({ analytics: true, marketing: false }, now);
    expect(raw).toBe(`1.10.${Math.floor(now.getTime() / 1000)}`);
    const back = parseChoice(raw, now);
    expect(back?.analytics).toBe(true);
    expect(back?.marketing).toBe(false);
    expect(back?.decidedAt.toISOString()).toBe(now.toISOString());
  });

  it('asks again after six months', () => {
    const old = new Date(now.getTime() - 181 * 86_400_000);
    expect(parseChoice(serializeChoice({ analytics: true, marketing: true }, old), now)).toBeNull();
    const recent = new Date(now.getTime() - 179 * 86_400_000);
    expect(parseChoice(serializeChoice({ analytics: true, marketing: true }, recent), now)).not.toBeNull();
  });

  it('asks again when the version changed, or the value is not ours', () => {
    const seconds = Math.floor(now.getTime() / 1000);
    expect(parseChoice(`0.11.${seconds}`, now)).toBeNull();
    expect(parseChoice(`1.1.${seconds}`, now)).toBeNull();
    expect(parseChoice('evet', now)).toBeNull();
    expect(parseChoice('', now)).toBeNull();
    expect(parseChoice(null, now)).toBeNull();
  });

  it('does not accept a choice dated in the future', () => {
    const later = new Date(now.getTime() + 3 * 86_400_000);
    expect(parseChoice(serializeChoice({ analytics: true, marketing: true }, later), now)).toBeNull();
  });
});

describe('reading the cookie header', () => {
  it('finds ours among others, and survives a value it cannot decode', () => {
    expect(readConsentCookie(`a=1; ${CONSENT_COOKIE}=1.00.1789300000; b=2`)).toBe('1.00.1789300000');
    expect(readConsentCookie('a=1; b=2')).toBeNull();
    expect(readConsentCookie(`${CONSENT_COOKIE}=%E0%A4%A`)).toBeNull();
  });
});

describe('the registry', () => {
  it('never pre-ticks: only the necessary category is required', () => {
    expect(CATEGORIES.filter((c) => c.required).map((c) => c.key)).toEqual(['necessary']);
  });

  /**
   * Until 2026-10-09 the banner asked visitors to accept or refuse an analytics
   * and a marketing category with nothing in either, so the answer changed
   * nothing. A category is listed because something in it is stored.
   */
  it('lists no category with nothing in it, and asks nothing while nothing is optional', () => {
    expect(CATEGORIES.filter((c) => c.cookies.length === 0).map((c) => c.key)).toEqual([]);
    expect(ASKS_CONSENT).toBe(CATEGORIES.some((c) => !c.required));
  });

  it('lists the consent cookie itself, so the policy page cannot omit it', () => {
    const necessary = CATEGORIES.find((c) => c.key === 'necessary');
    expect(necessary?.cookies.map((c) => c.name)).toContain(CONSENT_COOKIE);
  });
});
