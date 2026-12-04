import { describe, expect, it } from 'vitest';
import { dnsInstructions, verifySendingDomain } from './dns-verify.js';

/**
 * Nothing here touches live DNS. The resolver is injected, for the same reason
 * the crawler tests never reach the institutions: a test that depends on the
 * outside world fails for reasons that have nothing to do with the code.
 */
const TARGET = 'abonelik.mevzuatradar.com';

function resolver(result: string[] | Error) {
  return async () => {
    if (result instanceof Error) throw result;
    return result;
  };
}

function dnsError(code: string): Error {
  return Object.assign(new Error(code), { code });
}

describe('proving the domain points at us', () => {
  it('accepts a CNAME resolving to the target', async () => {
    const outcome = await verifySendingDomain({
      host: 'bildirim.buro.av.tr',
      expectedTarget: TARGET,
      resolveCname: resolver([TARGET]),
    });
    expect(outcome).toEqual({ verified: true, target: TARGET });
  });

  /**
   * A DNS answer is case-insensitive and often carries a trailing dot. Treating
   * either as a mismatch would refuse a correctly configured domain and send the
   * firm looking for a problem that is not there.
   */
  it('ignores case and a trailing dot', async () => {
    const outcome = await verifySendingDomain({
      host: 'bildirim.buro.av.tr',
      expectedTarget: TARGET,
      resolveCname: resolver(['Abonelik.MevzuatRadar.com.']),
    });
    expect(outcome.verified).toBe(true);
  });

  it('accepts the target among several records', async () => {
    const outcome = await verifySendingDomain({
      host: 'bildirim.buro.av.tr',
      expectedTarget: TARGET,
      resolveCname: resolver(['baska.example.com', TARGET]),
    });
    expect(outcome.verified).toBe(true);
  });
});

describe('what it refuses, and how it explains it', () => {
  /**
   * The refusal is the feature. A domain that is typed but not pointed here
   * would produce an opt-out link that 404s - and a commercial message whose
   * unsubscribe does not work is worse than one carrying our name, because that
   * is the violation the link exists to prevent.
   */
  it('refuses a record pointing somewhere else, and says where', async () => {
    const outcome = await verifySendingDomain({
      host: 'bildirim.buro.av.tr',
      expectedTarget: TARGET,
      resolveCname: resolver(['baska-servis.example.com']),
    });

    expect(outcome.verified).toBe(false);
    if (outcome.verified) return;
    expect(outcome.reason).toBe('wrong_target');
    expect(outcome.found).toEqual(['baska-servis.example.com']);
    // The firm has to be able to see what to correct.
    expect(outcome.messageTr).toContain('baska-servis.example.com');
    expect(outcome.messageTr).toContain(TARGET);
  });

  /**
   * "Not set up yet" is the ordinary state of a firm halfway through the job,
   * and telling them that is different from telling them something failed.
   */
  it.each(['ENODATA', 'ENOTFOUND'])('treats %s as "not set up yet"', async (code) => {
    const outcome = await verifySendingDomain({
      host: 'bildirim.buro.av.tr',
      expectedTarget: TARGET,
      resolveCname: resolver(dnsError(code)),
    });

    expect(outcome.verified).toBe(false);
    if (outcome.verified) return;
    expect(outcome.reason).toBe('no_record');
    expect(outcome.messageTr).toContain('yayılması');
  });

  /**
   * A resolver failure is not the same answer as a missing record: one is worth
   * retrying and the other is worth acting on, and reporting them identically
   * would send a firm to check DNS they have already set correctly.
   */
  it('separates a resolver failure from a missing record', async () => {
    const outcome = await verifySendingDomain({
      host: 'bildirim.buro.av.tr',
      expectedTarget: TARGET,
      resolveCname: resolver(dnsError('ESERVFAIL')),
    });

    expect(outcome.verified).toBe(false);
    if (outcome.verified) return;
    expect(outcome.reason).toBe('lookup_failed');
  });

  it('refuses an empty answer', async () => {
    const outcome = await verifySendingDomain({
      host: 'bildirim.buro.av.tr',
      expectedTarget: TARGET,
      resolveCname: resolver([]),
    });
    expect(outcome.verified).toBe(false);
  });
});

describe('the instructions', () => {
  it('give the three fields a DNS panel asks for', () => {
    const record = dnsInstructions('bildirim.buro.av.tr', TARGET);
    expect(record).toMatchObject({
      type: 'CNAME',
      name: 'bildirim.buro.av.tr',
      value: TARGET,
    });
  });

  /**
   * This is the one step of the whole product that happens outside it, and a
   * firm that gets it wrong sees no error - just a link that still carries our
   * name. Saying so is what keeps that from looking like a bug.
   */
  it('say plainly that links keep working while it is unverified', () => {
    const record = dnsInstructions('bildirim.buro.av.tr', TARGET);
    expect(record.noteTr).toContain('çalışmaya devam eder');
  });
});
