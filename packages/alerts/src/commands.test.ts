import { describe, expect, it } from 'vitest';
import { HELP_TR, normaliseKey, parseCommand } from './commands.js';

/**
 * What the bot will and will not be told.
 *
 * The parser is the closed half of a two-way channel that can reach government
 * websites in our name. Everything it does not recognise has to come out as
 * `unknown`, because the alternative - a default that does something - is how a
 * command set stops being closed.
 */

describe('what an operator can say', () => {
  it.each([
    ['/durum', 'status'],
    ['/status', 'status'],
    ['/kaynaklar', 'sources'],
    ['/yardim', 'help'],
    ['/yardım', 'help'],
    ['/start', 'help'],
  ])('reads %s as %s', (text: string, kind: string) => {
    expect(parseCommand(text)?.kind).toBe(kind);
  });

  /** Telegram appends the bot's name in groups, and the person did not type it. */
  it('ignores the @botname a group adds', () => {
    expect(parseCommand('/durum@mevzudar_alarm_bot')?.kind).toBe('status');
  });

  it('takes the source name after /tara', () => {
    expect(parseCommand('/tara resmi-gazete')).toEqual({ kind: 'crawl', sourceKey: 'resmi-gazete' });
  });

  /**
   * Typed on a phone, at speed. "Resmî Gazete" is what the person reads on the
   * site; `resmi-gazete` is what the catalogue calls it, and the difference is
   * not theirs to remember.
   */
  it.each([
    ['/tara Resmî Gazete', 'resmi-gazete'],
    ['/tara RESMI GAZETE', 'resmi-gazete'],
    ['/tara  danıştay kurullar ', 'danistay-kurullar'],
    ['/tara TÜİK', 'tuik'],
  ])('folds %s to %s', (text: string, key: string) => {
    expect(parseCommand(text)).toEqual({ kind: 'crawl', sourceKey: key });
  });

  it('asks again when /tara names nothing', () => {
    expect(parseCommand('/tara')?.kind).toBe('unknown');
  });
});

describe('what it refuses', () => {
  /**
   * The line that matters. `/tara` names a source, and a source is a row in the
   * catalogue with an adapter, a robots decision, a domain budget and a measured
   * window. A free address would put an unidentified, unbudgeted request on our
   * single reverse-DNS'd egress IP - the one thing we promise institutions we
   * will never do.
   *
   * The parser does not reject a URL as such; it folds it into a key that will
   * not match any source, and the reply says so. What must never happen is the
   * URL reaching a fetcher, and there is no path here that could.
   */
  it('turns a URL into a name that matches nothing, not a request', () => {
    const parsed = parseCommand('/tara https://example.com/gizli');
    expect(parsed).toEqual({ kind: 'crawl', sourceKey: 'https-example-com-gizli' });
  });

  it.each(['/sil', '/exec ls', '/rm -rf', '/gonder', '/sql select 1'])(
    'does not recognise %s',
    (text: string) => {
      expect(parseCommand(text)?.kind).toBe('unknown');
    },
  );

  /** Not addressed to us: a group chatting, a photo, an empty edit. */
  it.each(['merhaba', '', '   ', 'durum'])('ignores %s entirely', (text: string) => {
    expect(parseCommand(text)).toBeNull();
  });

  it('ignores anything that is not text', () => {
    expect(parseCommand(undefined)).toBeNull();
    expect(parseCommand(null)).toBeNull();
  });
});

describe('the help', () => {
  it('lists every verb the parser answers to', () => {
    for (const verb of ['/durum', '/kaynaklar', '/tara', '/yardim']) {
      expect(HELP_TR).toContain(verb);
    }
  });

  /** The reason is only ever read here, so it has to be here. */
  it('says why /tara takes a name rather than an address', () => {
    expect(HELP_TR).toContain('adres değil');
  });
});

describe('folding a name to a key', () => {
  it.each([
    ['Resmî Gazete', 'resmi-gazete'],
    ['İSTANBUL', 'istanbul'],
    ['Yargıtay HGK', 'yargitay-hgk'],
    ['  boşluklu  ad  ', 'bosluklu-ad'],
  ])('%s -> %s', (raw: string, key: string) => {
    expect(normaliseKey(raw)).toBe(key);
  });
});
