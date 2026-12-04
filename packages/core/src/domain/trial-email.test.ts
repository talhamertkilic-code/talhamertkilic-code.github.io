import { describe, expect, it } from 'vitest';
import { trialMailboxKey } from './trial-email.js';

/**
 * The trial is claimable once per mailbox and the claim outlives the account,
 * so this function is the whole guard. Everything it fails to fold is a free
 * extra trial for anybody who notices.
 */

describe('folding an address to its mailbox', () => {
  it('ignores case, which every provider does', () => {
    expect(trialMailboxKey('Ada@Buronuz.COM')).toBe('ada@buronuz.com');
  });

  it('ignores surrounding whitespace from a paste', () => {
    expect(trialMailboxKey('  ada@buronuz.com \n')).toBe('ada@buronuz.com');
  });

  /** The commonest way to get a second of anything. */
  it('drops plus-addressing for every provider', () => {
    expect(trialMailboxKey('ada+deneme@buronuz.com')).toBe('ada@buronuz.com');
    expect(trialMailboxKey('ada+1+2@buronuz.com')).toBe('ada@buronuz.com');
  });

  it('folds Gmail dots, because Gmail ignores them', () => {
    expect(trialMailboxKey('a.h.m.e.t@gmail.com')).toBe('ahmet@gmail.com');
    expect(trialMailboxKey('ahmet@gmail.com')).toBe('ahmet@gmail.com');
  });

  it('treats googlemail as gmail', () => {
    expect(trialMailboxKey('ahmet@googlemail.com')).toBe('ahmet@gmail.com');
    expect(trialMailboxKey('ah.met+x@googlemail.com')).toBe('ahmet@gmail.com');
  });

  /**
   * The other direction, and the more expensive mistake. Folding dots
   * everywhere would merge two real people at a provider that keeps them apart,
   * and refusing a firm the trial they are owed is worse than granting a second
   * one to somebody determined to have it.
   */
  it('keeps dots outside Gmail, where they distinguish people', () => {
    expect(trialMailboxKey('ada.yilmaz@buronuz.com')).toBe('ada.yilmaz@buronuz.com');
    expect(trialMailboxKey('adayilmaz@buronuz.com')).toBe('adayilmaz@buronuz.com');
    expect(trialMailboxKey('ada.yilmaz@buronuz.com')).not.toBe(
      trialMailboxKey('adayilmaz@buronuz.com'),
    );
  });

  it('folds the combination, which is how it arrives in practice', () => {
    expect(trialMailboxKey('  A.D.A+Ucretsiz@GoogleMail.com ')).toBe('ada@gmail.com');
  });

  describe('refuses what is not an address', () => {
    for (const junk of ['', '   ', 'ada', 'ada@', '@buronuz.com', 'ada@buronuz', 'ada@.com', 'ada@buronuz.', '+tag@gmail.com']) {
      it(`rejects ${JSON.stringify(junk)}`, () => {
        expect(trialMailboxKey(junk)).toBeNull();
      });
    }
  });

  /** An address with an @ in the local part is legal; the last one separates. */
  it('splits on the last @, not the first', () => {
    expect(trialMailboxKey('"a@b"@buronuz.com')).toBe('"a@b"@buronuz.com');
  });
});
