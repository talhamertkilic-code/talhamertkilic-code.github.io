import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { SMTP_PROVIDER_PRESETS, presetForHost } from './providers.js';

/**
 * The panel's copy of the provider list, against this one.
 *
 * `apps/web` has no workspace dependencies - it is a Next app that ships on its
 * own - so the connect-mailbox dialog keeps its own copy of these settings. That
 * is the same arrangement the pricing table uses, and it has the same failure
 * mode: the two drift, and the one that drifts is the one nobody is looking at.
 *
 * What drifting costs here is specific. A wrong host in the panel is a firm
 * typing its real mailbox password into a form that then fails to connect, and
 * the error it gets back names DNS. A wrong port or encryption setting is worse,
 * because 465-with-STARTTLS does not fail: it hangs until the timeout.
 *
 * Read as text rather than imported: the web app compiles under a different
 * tsconfig with JSX and DOM libs, and pulling it into this package's build to
 * compare two object literals is not worth the coupling.
 */

const webList = readFileSync(
  join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'apps', 'web', 'lib', 'smtp-providers.ts'),
  'utf8',
);

/** The four settings that decide whether a connection opens at all. */
function settingsIn(source: string): Record<string, string> {
  const found: Record<string, string> = {};
  for (const block of source.split(/\n\s*\{\s*\n/).slice(1)) {
    const id = /id: '([^']+)'/.exec(block)?.[1];
    if (!id) continue;
    const host = /host: '([^']*)'/.exec(block)?.[1] ?? '';
    const port = /port: (\d+)/.exec(block)?.[1] ?? '';
    const security = /security: '([^']+)'/.exec(block)?.[1] ?? '';
    const usernameIsAddress = /usernameIsAddress: (true|false)/.exec(block)?.[1] ?? '';
    found[id] = `${host}|${port}|${security}|${usernameIsAddress}`;
  }
  return found;
}

describe('the provider presets', () => {
  it('say the same thing in the panel as they do here', () => {
    const mine = Object.fromEntries(
      SMTP_PROVIDER_PRESETS.map((preset) => [
        preset.id,
        `${preset.host}|${preset.port}|${preset.security}|${preset.usernameIsAddress}`,
      ]),
    );

    expect(settingsIn(webList)).toEqual(mine);
  });

  /**
   * 465 is implicit TLS and 587 is STARTTLS, and getting it the wrong way round
   * is the one mistake that does not announce itself: the handshake either
   * never completes or dies with an error about record versions.
   */
  it('pairs every port with the encryption that port speaks', () => {
    for (const preset of SMTP_PROVIDER_PRESETS) {
      if (preset.port === 465) expect(preset.security, preset.id).toBe('tls');
      if (preset.port === 587) expect(preset.security, preset.id).toBe('starttls');
    }
  });

  /**
   * Every provider on this list refuses an ordinary account password, and each
   * one says so in a way that reads like a typo. The note is the only place a
   * firm finds out before it has typed its real password into a form.
   */
  it('says which password each provider actually wants', () => {
    for (const preset of SMTP_PROVIDER_PRESETS) {
      expect(preset.noteTr.length, preset.id).toBeGreaterThan(40);
    }
  });

  it('offers a row for a firm hosting its own mail, which is why SMTP replaced OAuth', () => {
    const ids = SMTP_PROVIDER_PRESETS.map((preset) => preset.id);
    expect(ids).toContain('hosting');
    expect(ids).toContain('custom');
  });

  it('recognises a saved connection so the panel can draw it back', () => {
    expect(presetForHost('SMTP.GMAIL.COM')?.id).toBe('google');
    expect(presetForHost('mail.buro.av.tr')).toBeNull();
  });
});
