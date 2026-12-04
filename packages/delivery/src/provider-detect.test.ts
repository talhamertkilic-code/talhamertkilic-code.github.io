import { describe, expect, it } from 'vitest';
import { detectMailProvider, domainOf } from './provider-detect.js';
import { SMTP_PROVIDER_PRESETS } from './providers.js';

/** A resolver that knows exactly what the test says, and fails for anything else. */
function dnsWith(mx: Record<string, string[]>, hosts: string[] = []) {
  return {
    resolveMx: async (domain: string) => {
      const records = mx[domain];
      if (!records) throw Object.assign(new Error('ENODATA'), { code: 'ENODATA' });
      return records.map((exchange, priority) => ({ exchange, priority }));
    },
    resolveHost: async (host: string) => {
      if (!hosts.includes(host)) throw Object.assign(new Error('ENOTFOUND'), { code: 'ENOTFOUND' });
      return ['203.0.113.10'];
    },
  };
}

describe('which provider an address lives at', () => {
  it('knows the public mail domains without asking DNS', async () => {
    const never = {
      resolveMx: async () => {
        throw new Error('must not be called');
      },
    };
    expect((await detectMailProvider('buro@gmail.com', never))?.presetId).toBe('google');
    expect((await detectMailProvider('buro@yahoo.com', never))?.presetId).toBe('yahoo');
    expect((await detectMailProvider('buro@yandex.com.tr', never))?.via).toBe('address');
  });

  it('says up front that a personal Outlook.com address cannot connect', async () => {
    const found = await detectMailProvider('buro@hotmail.com');
    expect(found).toEqual({ presetId: 'microsoft', via: 'address', candidates: [], passwordLoginClosed: true });
  });

  it('reads a firm domain on Google Workspace from its MX', async () => {
    const found = await detectMailProvider('avukat@buro.av.tr', dnsWith({ 'buro.av.tr': ['aspmx.l.google.com.'] }));
    expect(found).toMatchObject({ presetId: 'google', via: 'mx' });
    expect(found?.candidates[0]?.host).toBe('smtp.gmail.com');
  });

  it('reads Microsoft 365 and Yandex the same way', async () => {
    expect(
      (await detectMailProvider('a@buro.com.tr', dnsWith({ 'buro.com.tr': ['buro-com-tr.mail.protection.outlook.com'] })))
        ?.presetId,
    ).toBe('microsoft');
    expect((await detectMailProvider('a@buro.tr', dnsWith({ 'buro.tr': ['mx.yandex.net'] })))?.presetId).toBe('yandex');
  });

  it('sends a Zoho firm through the region its MX names', async () => {
    const us = await detectMailProvider('a@b.com', dnsWith({ 'b.com': ['mx.zoho.com'] }));
    expect(us?.candidates[0]?.host).toBe('smtp.zoho.com');
    const eu = await detectMailProvider('a@c.com', dnsWith({ 'c.com': ['mx.zoho.eu'] }));
    expect(eu?.candidates[0]?.host).toBe('smtp.zoho.eu');
  });

  it('offers only hosting servers that exist, TLS first', async () => {
    const found = await detectMailProvider(
      'avukat@buro.av.tr',
      dnsWith({ 'buro.av.tr': ['srv42.hostingfirmasi.com'] }, ['mail.buro.av.tr']),
    );
    expect(found?.presetId).toBe('hosting');
    expect(found?.candidates).toEqual([
      { host: 'mail.buro.av.tr', port: 465, security: 'tls' },
      { host: 'mail.buro.av.tr', port: 587, security: 'starttls' },
    ]);
  });

  it('says it is guessing when DNS says nothing', async () => {
    const found = await detectMailProvider('a@nowhere.tr', dnsWith({}));
    expect(found).toEqual({ presetId: 'hosting', via: 'guess', candidates: [] });
  });

  it('refuses something that is not an address', async () => {
    expect(await detectMailProvider('not an address')).toBeNull();
    expect(domainOf('a@b')).toBeNull();
    expect(domainOf('A@Buro.AV.TR.')).toBe('buro.av.tr');
  });

  it('only ever names presets that exist', async () => {
    const ids = new Set(SMTP_PROVIDER_PRESETS.map((preset) => preset.id));
    for (const address of ['a@gmail.com', 'a@outlook.com', 'a@yandex.ru', 'a@icloud.com', 'a@yahoo.com', 'a@zoho.com']) {
      const found = await detectMailProvider(address);
      expect(ids.has(found?.presetId ?? '')).toBe(true);
    }
  });
});
