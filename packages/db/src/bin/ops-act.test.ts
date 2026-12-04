import { describe, expect, it } from 'vitest';
import { parseArgs } from './ops-act.js';

/**
 * The hands' command line: an intervention without a reason, a target or a
 * known name is refused before it reaches the database.
 */
describe('ops:act arguments', () => {
  it('lists the actions when asked nothing, or asked for help', () => {
    expect(parseArgs([]).command).toBe('list');
    expect(parseArgs(['--help']).command).toBe('list');
    expect(parseArgs(['log']).command).toBe('log');
  });

  it('reads an intervention, with who asked and on whose word', () => {
    const parsed = parseArgs(['source-pause', 'kvkk', '--why', 'kullanıcı: kvkk sitesi bakımda', '--as', 'claude']);
    expect(parsed.error).toBeUndefined();
    expect(parsed.request).toEqual({
      action: 'source-pause',
      target: 'kvkk',
      reason: 'kullanıcı: kvkk sitesi bakımda',
      actor: 'claude',
    });
  });

  it('refuses one with no reason, no target, an unknown name or an unknown actor', () => {
    expect(parseArgs(['source-pause', 'kvkk']).error).toMatch(/sebep/);
    expect(parseArgs(['source-pause', '--why', 'bir sebep var']).error).toMatch(/hedef/);
    expect(parseArgs(['drop-everything', 'x', '--why', 'neden olmasın']).error).toMatch(/Bilinmeyen/);
    expect(parseArgs(['watchdog-run', '--why', 'kontrol et', '--as', 'root']).error).toMatch(/--as/);
  });

  it('needs no target for the actions that have none', () => {
    const parsed = parseArgs(['deliveries-sweep', '--why', 'süpürmeyi şimdi çalıştır']);
    expect(parsed.request?.target).toBe('-');
    expect(parsed.request?.actor).toBe('operator');
  });
});
