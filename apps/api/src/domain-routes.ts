import { MAILBOX_ADMIN_ROLES, ValidationError, requireRole, type AuthProvider } from '@mr/core';
import {
  assertClaimable,
  getSendingDomain,
  markSendingDomainVerified,
  normaliseHost,
  setSendingDomain,
  type Database,
} from '@mr/db';
import { dnsInstructions, verifySendingDomain } from '@mr/delivery';
import { authenticate } from './authenticate.js';
import type { HttpResponse } from './unsubscribe.js';

/**
 * Setting up the firm's own domain for the opt-out link.
 *
 * The reason this exists at all: a client email is from their lawyer, and our
 * domain in the footer announces a third party the client never engaged. For a
 * law firm the value being paid for is that the alert comes from them.
 *
 * The owner alone, like connecting a mailbox - it changes what a firm's clients
 * see with the firm's name on it.
 */

export interface DomainDeps {
  db: Database;
  auth: AuthProvider;
  /** Where the firm's CNAME must point. A host of ours that serves the opt-out. */
  cnameTarget: string;
  /** Our own host, so a firm cannot "verify" by pointing at us. */
  ourHost: string;
  log?: (event: Record<string, unknown>) => void;
}

function json(status: number, payload: unknown): HttpResponse {
  return {
    status,
    contentType: 'application/json; charset=utf-8',
    body: JSON.stringify(payload),
    headers: { 'Cache-Control': 'no-store, private' },
  };
}

/** GET /ayarlar/alan-adi - the current state and what to do about it. */
export async function getDomainSettings(
  deps: DomainDeps,
  authorization: string | undefined,
): Promise<HttpResponse> {
  const user = await authenticate(deps, authorization);
  const domain = await getSendingDomain(deps.db, user.orgId, deps.cnameTarget);

  return json(200, {
    alanAdi: domain.host,
    dogrulandi: domain.verifiedAt !== null,
    dogrulanmaTarihi: domain.verifiedAt?.toISOString() ?? null,
    dnsKaydi: domain.host ? dnsInstructions(domain.host, deps.cnameTarget) : null,
    notTr: domain.host
      ? domain.verifiedAt
        ? `Müvekkillerinize giden e-postalardaki bağlantılar ${domain.host} üzerinden gidiyor.`
        : 'Alan adı kaydedildi, DNS doğrulaması bekleniyor. Doğrulanana kadar ' +
          'bağlantılar çalışmaya devam eder; yalnızca alan adı bizimki olur.'
      : 'Kendi alan adınızı tanımlarsanız, müvekkillerinize giden e-postalarda ' +
        'abonelik bağlantısı da sizin alan adınızdan görünür.',
  });
}

/** PUT /ayarlar/alan-adi - claim a domain, or clear it. */
export async function putDomainSettings(
  deps: DomainDeps,
  authorization: string | undefined,
  body: unknown,
): Promise<HttpResponse> {
  const user = await authenticate(deps, authorization);
  requireRole(user, MAILBOX_ADMIN_ROLES, 'gönderim alan adı ayarlama');

  const input = (body ?? {}) as { alanAdi?: unknown };

  if (input.alanAdi === null || input.alanAdi === '') {
    await setSendingDomain(deps.db, user.orgId, null);
    deps.log?.({ event: 'sending_domain_cleared', orgId: user.orgId });
    return json(200, { alanAdi: null, dogrulandi: false });
  }

  if (typeof input.alanAdi !== 'string') {
    return json(400, { error: '`alanAdi` bir alan adı veya null olmalı.' });
  }

  try {
    const host = normaliseHost(input.alanAdi);
    assertClaimable(host, deps.ourHost);
    // Stored unverified, always. A firm that saves the field and forgets the DNS
    // keeps sending working links under our domain rather than broken ones under
    // theirs - which is the right way round for a link ETK requires to work.
    await setSendingDomain(deps.db, user.orgId, host);

    deps.log?.({ event: 'sending_domain_set', orgId: user.orgId, host });
    return json(200, {
      alanAdi: host,
      dogrulandi: false,
      dnsKaydi: dnsInstructions(host, deps.cnameTarget),
    });
  } catch (error) {
    if (error instanceof ValidationError) return json(400, { error: error.message });
    throw error;
  }
}

/**
 * POST /ayarlar/alan-adi/dogrula - check the DNS.
 *
 * The check is the whole feature. Trusting the typed value would produce an
 * opt-out link that 404s, and a commercial message whose unsubscribe does not
 * work is worse than one carrying our name: that is the violation the link
 * exists to prevent.
 */
export async function verifyDomain(
  deps: DomainDeps,
  authorization: string | undefined,
): Promise<HttpResponse> {
  const user = await authenticate(deps, authorization);
  requireRole(user, MAILBOX_ADMIN_ROLES, 'alan adı doğrulama');

  const domain = await getSendingDomain(deps.db, user.orgId, deps.cnameTarget);
  if (!domain.host) {
    return json(409, { error: 'Önce bir alan adı tanımlayın.' });
  }

  const outcome = await verifySendingDomain({
    host: domain.host,
    expectedTarget: deps.cnameTarget,
  });

  if (!outcome.verified) {
    deps.log?.({
      event: 'sending_domain_unverified',
      orgId: user.orgId,
      host: domain.host,
      reason: outcome.reason,
    });
    return json(200, {
      dogrulandi: false,
      sebep: outcome.reason,
      bulunan: outcome.found ?? [],
      mesajTr: outcome.messageTr,
      dnsKaydi: dnsInstructions(domain.host, deps.cnameTarget),
    });
  }

  // Named explicitly, so a verification cannot land on whatever the row holds by
  // the time this write runs.
  const marked = await markSendingDomainVerified(deps.db, user.orgId, domain.host);
  if (!marked) {
    return json(409, { error: 'Alan adı doğrulama sırasında değişti. Tekrar deneyin.' });
  }

  deps.log?.({ event: 'sending_domain_verified', orgId: user.orgId, host: domain.host });
  return json(200, {
    dogrulandi: true,
    alanAdi: domain.host,
    notTr:
      `Doğrulandı. Müvekkillerinize giden e-postalardaki abonelik bağlantısı ` +
      `artık ${domain.host} üzerinden gidiyor.`,
  });
}
