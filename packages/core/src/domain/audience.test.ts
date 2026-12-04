import { describe, expect, it } from 'vitest';
import { audienceMatches } from './audience.js';

/**
 * Targeting is the product's sharpest rule (design §7.2): an investor-only
 * document reaching an entrepreneur erodes the client's trust in their lawyer.
 * These cases are a red line, not a nicety - see CLAUDE.md #3.
 */
describe('audienceMatches', () => {
  it('keeps an investor-only document away from an entrepreneur-only recipient', () => {
    expect(audienceMatches('investor', ['entrepreneur'])).toBe(false);
  });

  it('keeps an entrepreneur-only document away from an investor-only recipient', () => {
    expect(audienceMatches('entrepreneur', ['investor'])).toBe(false);
  });

  it('delivers to the matching segment', () => {
    expect(audienceMatches('investor', ['investor'])).toBe(true);
    expect(audienceMatches('entrepreneur', ['entrepreneur'])).toBe(true);
  });

  it('delivers a `both` document to either segment', () => {
    expect(audienceMatches('both', ['entrepreneur'])).toBe(true);
    expect(audienceMatches('both', ['investor'])).toBe(true);
  });

  it('delivers to a recipient who is both an entrepreneur and an investor', () => {
    expect(audienceMatches('investor', ['entrepreneur', 'investor'])).toBe(true);
    expect(audienceMatches('entrepreneur', ['investor', 'entrepreneur'])).toBe(true);
  });

  it('never delivers a `none` document, whatever the segments', () => {
    // Appointments and tender notices fill the Gazette daily and concern nobody.
    expect(audienceMatches('none', ['entrepreneur', 'investor'])).toBe(false);
    expect(audienceMatches('none', ['investor'])).toBe(false);
  });

  it('never delivers to a recipient with no segment at all', () => {
    expect(audienceMatches('both', [])).toBe(false);
    expect(audienceMatches('investor', [])).toBe(false);
  });
});
