import { describe, expect, it } from 'vitest';
import {
  assertPublicUrl,
  BlockedAddressError,
  isNonPublicAddress,
  UnresolvableHostError,
  type ResolveHost,
} from './address-guard.js';

/**
 * The crawler's outbound boundary. Found missing in the 2026-09-13 security
 * audit: a link on an institution's page could point the worker anywhere,
 * including the cloud metadata service. No test here resolves a real name.
 */

const resolvesTo =
  (...addresses: string[]): ResolveHost =>
  async () => addresses;
const fails: ResolveHost = async () => {
  throw new Error('ENOTFOUND');
};

describe('what counts as inside a network', () => {
  it.each([
    '127.0.0.1', '127.8.9.10', '10.1.2.3', '172.16.0.1', '172.31.255.255', '192.168.1.1',
    '169.254.169.254', '100.64.0.1', '0.0.0.0', '224.0.0.1', '255.255.255.255',
    '198.18.0.1', '192.0.2.10', '::1', '::', 'fc00::1', 'fd12:3456::1', 'fe80::1',
    'ff02::1', '::ffff:127.0.0.1', '::ffff:7f00:1', '::ffff:a9fe:a9fe', '64:ff9b::a9fe:a9fe',
  ])('%s is refused', (address) => {
    expect(isNonPublicAddress(address)).toBe(true);
  });

  it.each([
    '8.8.8.8', '185.193.16.10', '172.15.255.255', '172.32.0.1', '100.63.255.255',
    '2001:4860:4860::8888', '2a02:4780::1',
  ])('%s is public', (address) => {
    expect(isNonPublicAddress(address)).toBe(false);
  });

  it('refuses something that is not an address at all', () => {
    expect(isNonPublicAddress('not-an-ip')).toBe(true);
  });
});

describe('assertPublicUrl', () => {
  it('lets a government site through', async () => {
    await expect(assertPublicUrl('https://www.resmigazete.gov.tr/fihrist', resolvesTo('185.193.16.10'))).resolves.toBeUndefined();
  });

  it('refuses the metadata service by address', async () => {
    await expect(assertPublicUrl('http://169.254.169.254/latest/meta-data/', fails)).rejects.toBeInstanceOf(BlockedAddressError);
  });

  it('refuses the local machine however it is written', async () => {
    // The URL parser canonicalises these to 127.0.0.1 before we see them.
    for (const url of ['http://localhost:5432/', 'http://127.1/', 'http://2130706433/', 'http://0x7f.0.0.1/', 'http://[::1]/', 'http://[::ffff:127.0.0.1]/']) {
      await expect(assertPublicUrl(url, fails), url).rejects.toBeInstanceOf(BlockedAddressError);
    }
  });

  it('refuses a name that resolves inside a network', async () => {
    await expect(assertPublicUrl('https://ic.kurum.example/', resolvesTo('10.0.0.5'))).rejects.toThrow(/iç ağ adresine/);
  });

  it('refuses a name with one public and one private address', async () => {
    // Otherwise the private one is reached whenever the client happens to pick it.
    await expect(assertPublicUrl('https://karisik.example/', resolvesTo('8.8.8.8', '192.168.0.1'))).rejects.toBeInstanceOf(BlockedAddressError);
  });

  it('refuses every scheme but http and https', async () => {
    for (const url of ['file:///etc/passwd', 'ftp://kurum.gov.tr/x', 'data:text/html,merhaba', 'gopher://x/']) {
      await expect(assertPublicUrl(url, resolvesTo('8.8.8.8')), url).rejects.toBeInstanceOf(BlockedAddressError);
    }
  });

  it('treats a name that does not resolve as unresolvable, not as allowed', async () => {
    // Waving it through would let a DNS server fail the check and answer the
    // connection with a private address.
    await expect(assertPublicUrl('https://yok.kurum.example/', fails)).rejects.toBeInstanceOf(UnresolvableHostError);
    await expect(assertPublicUrl('https://bos.kurum.example/', resolvesTo())).rejects.toBeInstanceOf(UnresolvableHostError);
  });
});
