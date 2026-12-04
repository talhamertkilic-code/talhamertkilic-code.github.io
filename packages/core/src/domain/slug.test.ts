import { describe, expect, it } from 'vitest';
import { slugify, uniqueSlug } from './slug.js';

describe('slugify', () => {
  it('makes a DNS label out of a firm name', () => {
    expect(slugify('Yılmaz Hukuk Bürosu')).toBe('yilmaz-hukuk-burosu');
  });

  /**
   * The reason the Turkish letters are transliterated by table rather than by
   * normalise-and-strip. NFD does not decompose ı, ş or ğ - they carry no
   * combining accent - so the usual recipe drops them entirely and "Işık"
   * becomes "sk", which is a different firm.
   */
  it('keeps the letters that Unicode normalisation would delete', () => {
    expect(slugify('Işık')).toBe('isik');
    expect(slugify('Şahin & Göksu')).toBe('sahin-goksu');
    expect(slugify('Öztürk Çelik')).toBe('ozturk-celik');
  });

  it('maps dotted and dotless i the way Turkish does', () => {
    expect(slugify('İstanbul')).toBe('istanbul');
    expect(slugify('KILIÇ')).toBe('kilic');
  });

  it('strips accents from names that do decompose', () => {
    expect(slugify('Müller & Associés')).toBe('muller-associes');
  });

  it('collapses punctuation rather than emitting a run of hyphens', () => {
    expect(slugify('A  &&  B')).toBe('a-b');
  });

  it('never starts or ends with a hyphen, which is not a legal label', () => {
    expect(slugify('  -- Hukuk --  ')).toBe('hukuk');
  });

  /** A DNS label stops at 63 characters, and may not end on a hyphen. */
  it('fits in a DNS label', () => {
    const long = slugify(`${'Uzun İsimli Hukuk Bürosu '.repeat(10)}`);

    expect(long.length).toBeLessThanOrEqual(63);
    expect(long.endsWith('-')).toBe(false);
  });
});

describe('uniqueSlug', () => {
  it('uses the plain slug when nothing has taken it', () => {
    expect(uniqueSlug('Yılmaz Hukuk', new Set())).toBe('yilmaz-hukuk');
  });

  /** Two firms called "Yılmaz Hukuk" is not an error to report. It is a Tuesday. */
  it('suffixes rather than refusing when the name is taken', () => {
    expect(uniqueSlug('Yılmaz Hukuk', new Set(['yilmaz-hukuk']))).toBe('yilmaz-hukuk-2');
    expect(uniqueSlug('Yılmaz Hukuk', new Set(['yilmaz-hukuk', 'yilmaz-hukuk-2'])))
      .toBe('yilmaz-hukuk-3');
  });

  /**
   * A name of nothing but punctuation transliterates to nothing, and an empty
   * DNS label is not a label.
   */
  it('falls back to a real word when the name yields nothing', () => {
    expect(uniqueSlug('!!! ???', new Set())).toBe('buro');
    expect(uniqueSlug('***', new Set(['buro']))).toBe('buro-2');
  });

  it('keeps the suffixed slug inside the label limit', () => {
    const taken = new Set([slugify('A'.repeat(80))]);

    expect(uniqueSlug('A'.repeat(80), taken).length).toBeLessThanOrEqual(63);
  });
});
