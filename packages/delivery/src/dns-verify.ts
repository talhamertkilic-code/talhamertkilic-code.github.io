import { promises as dns } from 'node:dns';

/**
 * Proving a firm's domain actually points at us.
 *
 * The claim being checked is narrow and worth stating: that a CNAME on the host
 * the firm named resolves to the target we gave them. Only somebody who
 * controls that domain's DNS can arrange it, which is what makes it evidence
 * rather than a form field.
 *
 * What it is not: proof the firm owns the domain in any legal sense, or that
 * they will keep it pointed here. Verification is a moment, not a state, so a
 * domain is re-checked and the check is cheap.
 */

export type VerificationOutcome =
  | { verified: true; target: string }
  | {
      verified: false;
      reason: 'no_record' | 'wrong_target' | 'lookup_failed';
      /** What we found, so the firm can see what to correct. */
      found?: string[];
      messageTr: string;
    };

export interface VerifyOptions {
  host: string;
  /** What the CNAME must resolve to, e.g. `unsubscribe.mevzuatradar.com`. */
  expectedTarget: string;
  /** Injected in tests: nothing here may depend on live DNS. */
  resolveCname?: (host: string) => Promise<string[]>;
}

/** Trailing dots and case are not differences: `X.example.COM.` is `x.example.com`. */
function canonical(host: string): string {
  return host.trim().toLowerCase().replace(/\.$/, '');
}

export async function verifySendingDomain(
  options: VerifyOptions,
): Promise<VerificationOutcome> {
  const resolve = options.resolveCname ?? ((host: string) => dns.resolveCname(host));
  const expected = canonical(options.expectedTarget);

  let records: string[];
  try {
    records = await resolve(options.host);
  } catch (error) {
    const code = (error as { code?: string })?.code;

    // ENODATA and ENOTFOUND are the ordinary answers for "you have not set it up
    // yet", and a firm in the middle of setup should be told that rather than
    // shown an error. Anything else is a resolver problem and is worth
    // distinguishing, because retrying helps with one and not the other.
    if (code === 'ENODATA' || code === 'ENOTFOUND') {
      return {
        verified: false,
        reason: 'no_record',
        messageTr:
          `${options.host} için CNAME kaydı bulunamadı. Kaydı ekledikten sonra ` +
          'yayılması birkaç dakika ile birkaç saat arasında sürebilir.',
      };
    }

    return {
      verified: false,
      reason: 'lookup_failed',
      messageTr: 'DNS sorgusu tamamlanamadı. Birkaç dakika sonra tekrar deneyin.',
    };
  }

  const found = records.map(canonical);
  if (found.includes(expected)) {
    return { verified: true, target: expected };
  }

  return {
    verified: false,
    reason: found.length === 0 ? 'no_record' : 'wrong_target',
    found,
    messageTr:
      found.length === 0
        ? `${options.host} için CNAME kaydı bulunamadı.`
        : `${options.host} şu anda ${found.join(', ')} adresine yönleniyor; ` +
          `${expected} olmalı.`,
  };
}

/**
 * The instructions a firm follows, in the shape a DNS panel asks for.
 *
 * Written out rather than left to a support conversation: this is the one step
 * in the whole product that happens outside it, and a firm that gets it wrong
 * sees no error - just an opt-out link that still carries our name.
 */
export function dnsInstructions(host: string, target: string): {
  type: 'CNAME';
  name: string;
  value: string;
  noteTr: string;
} {
  return {
    type: 'CNAME',
    name: host,
    value: target,
    noteTr:
      `Alan adı sağlayıcınızın DNS panelinde ${host} için bir CNAME kaydı ` +
      `oluşturun ve ${target} adresine yönlendirin. Kayıt yayıldıktan sonra ` +
      'bu sayfadan doğrulayın. Doğrulanana kadar müvekkillerinize giden ' +
      'e-postalarda bağlantı çalışmaya devam eder; yalnızca alan adı bizimki olur.',
  };
}
