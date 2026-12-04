import { describe, expect, it } from 'vitest';
import { ValidationError } from '@mr/core';
import { normaliseHost } from './sending-domain.js';

/** Found in the 2026-09-13 security review: a broken pasted URL threw a TypeError, a 500. */
describe('normaliseHost', () => {
  it('turns a pasted URL or a bare host into the host', () => {
    expect(normaliseHost('https://Bildirim.Buro.av.tr/')).toBe('bildirim.buro.av.tr');
    expect(normaliseHost('bildirim.buro.av.tr/')).toBe('bildirim.buro.av.tr');
  });

  it('answers a broken paste with a validation error, not a crash', () => {
    expect(() => normaliseHost('http://')).toThrow(ValidationError);
    expect(() => normaliseHost('https:// boşluk')).toThrow(ValidationError);
  });

  it('refuses a host longer than DNS allows', () => {
    expect(() => normaliseHost(`${'a'.repeat(60)}.`.repeat(5) + 'tr')).toThrow(ValidationError);
  });
});
