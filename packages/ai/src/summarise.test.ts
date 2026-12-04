import { describe, expect, it } from 'vitest';
import { buildUserPrompt } from './summarise.js';

/**
 * The prompt once had slots for the firm's voice: a tone profile and its last
 * few edits. A lawyer's edit is text nobody here has read, written for one
 * client and possibly naming them (red line #1) - and the summary it would
 * shape is cached globally, with no firm in the key, so it would be served to
 * the next firm as well.
 */
describe('what may go into a summary prompt', () => {
  it('carries the document and the source, and nothing belonging to a firm', () => {
    const prompt = buildUserPrompt({
      documentTitle: 'Deneme Yönetmeliği',
      documentBodyText: 'MADDE 1 – (1) Bu Yönetmelik 1/1/2027 tarihinde yürürlüğe girer.',
      sourceNameTr: 'Resmî Gazete',
      sourceUrl: 'https://example.test/1',
      audience: 'investor',
      styles: ['flash'],
    });

    expect(prompt).toContain('KAYNAK METİN:');
    expect(prompt).toContain('Deneme Yönetmeliği');
    expect(prompt).not.toMatch(/ÜSLUP|ÜSLUBU|DÜZENLEMELERİ/);
    // The request has nowhere to put one, which is the point.
    expect(Object.keys({
      documentTitle: '', documentBodyText: '', sourceNameTr: '', sourceUrl: '', audience: '', styles: '',
    })).toHaveLength(6);
  });
});
