import { lookup as lookupCallback, type LookupAddress } from 'node:dns';
import { lookup } from 'node:dns/promises';
import { isIP, type LookupFunction } from 'node:net';
import { Agent, type Dispatcher } from 'undici';

/**
 * Where the crawler may send a request: the public internet, and nowhere else.
 *
 * Found in the 2026-09-13 security audit. Every item URL the crawler fetches is
 * read off an institution's page, and nothing checked where it pointed. A link
 * to `http://169.254.169.254/latest/meta-data/` - the cloud metadata service,
 * which hands out the machine's credentials to anything that asks - or to
 * `http://localhost:5432`, or to a router on the private network, would have
 * been fetched like any regulation, and its answer parsed, stored, and handed to
 * a model to summarise. The pages are trusted; a defaced government site, a
 * hijacked DNS record or one bad redirect makes that trust the attack.
 *
 * So a request goes out only if its scheme is http(s) and every address its
 * host resolves to is a public one. Checked again on every redirect hop - a
 * public URL that answers "302 → http://169.254.169.254" is the usual form of
 * this attack, and automatic redirect-following was how it would have worked.
 *
 * And checked a third time where it cannot be raced: inside the socket's own
 * address lookup, at the moment the connection opens (`publicOnlyDispatcher`).
 * Without that, a name that answers "public" to the check and "private" to the
 * connection - DNS rebinding - walks straight through. That was the audit's own
 * first version, which called rebinding an exotic case needing control of a DNS
 * server; it needs nothing of the kind. Whoever can put a link on a defaced page
 * owns the domain it points to, public rebinding services alternate the answer
 * for free, and the retry rule would have given them a dozen tries.
 */

export class BlockedAddressError extends Error {
  constructor(readonly url: string, readonly reasonTr: string) {
    super(`blocked address: ${url} (${reasonTr})`);
    this.name = 'BlockedAddressError';
  }
}

/**
 * The host did not resolve when it was checked.
 *
 * Reported as a connection failure, with no request made - not waved through.
 * Letting an unresolvable name pass the check would hand anyone who controls a
 * DNS server a way around it: fail the check's lookup, answer the connection's
 * with a private address.
 */
export class UnresolvableHostError extends Error {
  constructor(readonly url: string) {
    super(`host did not resolve: ${url}`);
    this.name = 'UnresolvableHostError';
  }
}

/** Resolves a host to every address it has. Injected in tests, which never touch DNS. */
export type ResolveHost = (host: string) => Promise<readonly string[]>;

export const resolveHostWithDns: ResolveHost = async (host) =>
  (await lookup(host, { all: true, verbatim: true })).map((a) => a.address);

/**
 * Is this address somewhere a crawler of public government pages has no reason
 * to go? Loopback, private, link-local, carrier-grade NAT, benchmarking,
 * documentation, multicast, reserved - and their IPv4-mapped IPv6 forms.
 */
export function isNonPublicAddress(address: string): boolean {
  const family = isIP(address);
  if (family === 4) return isNonPublicIpv4(address);
  if (family === 6) return isNonPublicIpv6(address);
  // Not an address at all: refuse rather than guess.
  return true;
}

function isNonPublicIpv4(address: string): boolean {
  const [a = 0, b = 0, c = 0] = address.split('.').map(Number);
  return (
    a === 0 || // "this network"
    a === 10 || // private
    a === 127 || // loopback
    (a === 100 && b >= 64 && b <= 127) || // carrier-grade NAT
    (a === 169 && b === 254) || // link-local, cloud metadata
    (a === 172 && b >= 16 && b <= 31) || // private
    (a === 192 && b === 0 && c === 0) || // IETF protocol assignments
    (a === 192 && b === 0 && c === 2) || // documentation
    (a === 192 && b === 168) || // private
    (a === 198 && (b === 18 || b === 19)) || // benchmarking
    (a === 198 && b === 51 && c === 100) || // documentation
    (a === 203 && b === 0 && c === 113) || // documentation
    a >= 224 // multicast and reserved, broadcast included
  );
}

function isNonPublicIpv6(address: string): boolean {
  const lower = address.toLowerCase().replace(/^\[|\]$/g, '');
  if (lower === '::' || lower === '::1') return true;

  // IPv4-mapped (::ffff:a.b.c.d) and its hex form (::ffff:7f00:1): judged as the
  // IPv4 address it is, or the mapping is a way around every IPv4 rule above.
  const mapped = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/.exec(lower);
  if (mapped?.[1]) return isNonPublicIpv4(mapped[1]);
  const mappedHex = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(lower);
  if (mappedHex?.[1] && mappedHex[2]) {
    const high = parseInt(mappedHex[1], 16);
    const low = parseInt(mappedHex[2], 16);
    return isNonPublicIpv4(`${high >> 8}.${high & 255}.${low >> 8}.${low & 255}`);
  }

  const first = parseInt(lower.split(':')[0] || '0', 16);
  return (
    (first & 0xfe00) === 0xfc00 || // unique local, fc00::/7
    (first & 0xffc0) === 0xfe80 || // link-local, fe80::/10
    (first & 0xff00) === 0xff00 || // multicast, ff00::/8
    lower.startsWith('64:ff9b:') || // NAT64, reaches IPv4 space
    lower.startsWith('2001:db8:') // documentation
  );
}

/**
 * Throw unless this URL may be requested.
 *
 * Every address the host resolves to must be public, not just the first: a
 * name that resolves to one public and one private address would otherwise
 * reach the private one whenever the client happened to pick it.
 */
export async function assertPublicUrl(url: string, resolve: ResolveHost = resolveHostWithDns): Promise<void> {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new BlockedAddressError(url, 'geçersiz adres');
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new BlockedAddressError(url, `izin verilmeyen şema: ${parsed.protocol}`);
  }

  const host = parsed.hostname.replace(/^\[|\]$/g, '');
  if (host === '' || host === 'localhost' || host.endsWith('.localhost')) {
    throw new BlockedAddressError(url, 'yerel makine');
  }

  if (isIP(host)) {
    if (isNonPublicAddress(host)) throw new BlockedAddressError(url, `iç ağ adresi: ${host}`);
    return;
  }

  let addresses: readonly string[];
  try {
    addresses = await resolve(host);
  } catch {
    throw new UnresolvableHostError(url);
  }
  if (addresses.length === 0) throw new UnresolvableHostError(url);
  const inner = addresses.find((a) => isNonPublicAddress(a));
  if (inner) throw new BlockedAddressError(url, `${host} iç ağ adresine çözülüyor: ${inner}`);
}

/**
 * A socket lookup that refuses non-public addresses.
 *
 * Runs where the connection is actually made, so the address it approves is the
 * address the socket uses - there is no second resolution to race. Every address
 * the name resolves to must be public, as in `assertPublicUrl`, whether the
 * socket asked for one address or all of them (Node asks for all when it races
 * IPv4 against IPv6).
 */
export function publicOnlyLookup(
  base: LookupFunction = lookupCallback as unknown as LookupFunction,
  blocked: (address: string) => boolean = isNonPublicAddress,
): LookupFunction {
  return (hostname, options, callback) => {
    base(hostname, { ...options, all: true }, (error, addresses) => {
      if (error) {
        callback(error, '');
        return;
      }
      const list: LookupAddress[] = Array.isArray(addresses)
        ? addresses
        : [{ address: addresses, family: isIP(addresses) === 6 ? 6 : 4 }];
      if (list.length === 0) {
        callback(Object.assign(new Error(`host did not resolve: ${hostname}`), { code: 'ENOTFOUND' }), '');
        return;
      }
      const inner = list.find((entry) => blocked(entry.address));
      if (inner) {
        callback(new BlockedAddressError(`//${hostname}`, `${hostname} bağlantı anında iç ağ adresine çözüldü: ${inner.address}`), '');
        return;
      }
      if (options.all) {
        callback(null, list);
      } else {
        callback(null, list[0]!.address, list[0]!.family);
      }
    });
  };
}

/** A connection pool whose every socket goes through `publicOnlyLookup`. */
export function createPublicOnlyDispatcher(lookupFn: LookupFunction = publicOnlyLookup()): Dispatcher {
  return new Agent({ connect: { lookup: lookupFn } });
}

let sharedPublicOnly: Dispatcher | null = null;

/** The process-wide pool for guarded requests, created on first use. */
export function publicOnlyDispatcher(): Dispatcher {
  sharedPublicOnly ??= createPublicOnlyDispatcher();
  return sharedPublicOnly;
}

/** Whether an error, or anything in its cause chain, is a refused address. */
export function isBlockedAddressError(error: unknown): boolean {
  let current: unknown = error;
  for (let depth = 0; depth < 6 && current; depth += 1) {
    if (current instanceof BlockedAddressError) return true;
    if (current instanceof Error && current.name === 'BlockedAddressError') return true;
    current = current instanceof Error ? (current as { cause?: unknown }).cause : undefined;
  }
  return false;
}
