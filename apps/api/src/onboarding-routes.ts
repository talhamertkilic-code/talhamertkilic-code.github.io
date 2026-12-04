import { bearerToken, type AuthProvider } from '@mr/core';
import { currentContext, type Database } from '@mr/db';
import { assertTokenPredatesNoPasswordChange } from './authenticate.js';
import type { HttpResponse } from './unsubscribe.js';

/**
 * What the panel asks first.
 *
 * `GET /ben` verifies the token and stops there, without resolving a membership
 * through `authenticate`. That is deliberate and it is the whole reason this
 * file is separate: everything else refuses a caller with no firm, which is
 * correct for the product and a closed loop for somebody who has just
 * registered - they could authenticate perfectly and be refused forever.
 *
 * It used to have a sibling, `POST /baslangic`, which created the firm from a
 * verified Google identity. Registering does that now, in one call, because the
 * identity and the firm are created together (auth-routes.ts).
 */

export interface OnboardingDeps {
  db: Database;
  auth: AuthProvider;
  /**
   * How a firm reaches a person about Partner. Carried here so the panel's first
   * request has everything it needs to draw the plan card - including the top
   * tier, whose whole content is "talk to us".
   */
  contact?: { email: string; instagram?: string | undefined } | undefined;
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

/**
 * GET /ben - who the caller is and what the firm may do.
 *
 * The panel's first request. It answers 404 rather than 401 for a valid token
 * with no firm behind it, because those are different situations for the caller:
 * one means "sign in again", the other means "you have not created a firm yet",
 * and a front end that cannot tell them apart will send a signed-in person back
 * to the login screen in a loop.
 */
export async function getMe(
  deps: OnboardingDeps,
  authorization: string | undefined,
): Promise<HttpResponse> {
  const verified = await deps.auth.verify(bearerToken(authorization));
  await assertTokenPredatesNoPasswordChange(deps.db, verified);
  const context = await currentContext(deps.db, verified.subject);

  if (!context) {
    return json(404, {
      error: 'Bu hesap henüz bir büroya bağlı değil.',
      eylem: 'kayit',
      notTr:
        'Bu hesap bir büroya bağlı değil. Yeni bir büro kurmak için kayıt olun, ' +
        'var olan bir büroya katılmak için size gönderilen davet bağlantısını kullanın.',
    });
  }

  return json(200, {
    kullanici: {
      id: context.userId,
      kullaniciAdi: context.username,
      rol: context.role,
    },
    buro: {
      id: context.orgId,
      kisaAd: context.orgSlug,
      // The firm is the data controller for its clients and we are the
      // processor; until this is signed they cannot add a recipient, and a
      // database trigger enforces that rather than this screen.
      kvkkSozlesmesiKabulTarihi: context.dpaAcceptedAt?.toISOString() ?? null,
    },
    /**
     * Texts this person has not accepted the current version of.
     *
     * The panel puts the dialog up before it draws anything else, and every
     * other endpoint refuses with 451 until the list is empty - so this is
     * information the screen needs rather than the gate itself.
     */
    bekleyenMetinler: context.pendingLegal,
    paket: {
      anahtar: context.planKey,
      ad: context.planNameTr,
      fiyatlandirmaKipi: context.pricingMode,
      abonelikDurumu: context.subscriptionStatus,
      // The same authority `authenticate()` gates every other route on. A
      // status string alone cannot say whether a grace period has run out;
      // this is the one answer, computed once, that the panel and the door
      // agree on.
      abonelikCanli: context.subscriptionLive,
      donemSonu: context.currentPeriodEnd?.toISOString() ?? null,
      // Read from app.org_has_entitlement, which is the only authority. The
      // panel uses it to decide what to draw and never to decide what is allowed.
      muvekkileGonderim: context.clientDeliveryEnabled,
    },
    koltuklar: {
      // Null means negotiated rather than infinite. Partner's seat count is part
      // of the same conversation as its price.
      sinir: context.seatLimit,
      kullanilan: context.seatsUsed,
      kalan: context.seatLimit === null ? null : Math.max(0, context.seatLimit - context.seatsUsed),
    },
    ...(deps.contact
      ? {
          iletisim: {
            eposta: deps.contact.email,
            ...(deps.contact.instagram ? { instagram: deps.contact.instagram } : {}),
          },
        }
      : {}),
    kaynaklar: {
      acik: context.activeSourceCount,
      toplam: context.availableSourceCount,
    },
    // The last thirty days, given to a new firm so its first morning is not an
    // empty inbox. False for the minute or so it takes after signing up.
    ilkGun: { gecmisHazir: context.backfilledAt !== null },
  });
}
