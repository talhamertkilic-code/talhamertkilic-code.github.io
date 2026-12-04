import { z } from 'zod';
import { TRIAL_PLANS, bearerToken, type AuthProvider } from '@mr/core';
import { currentContext, signUp, type Database } from '@mr/db';
import type { HttpResponse } from './unsubscribe.js';

/**
 * The front door.
 *
 * These two are the only endpoints that a caller with a valid token but no
 * membership may reach. Everything else goes through `authenticate`, which
 * resolves the firm from the database and refuses when there is none - correct
 * for the rest of the product, and a closed loop for somebody who has just
 * created an account: they could authenticate perfectly and be refused forever,
 * because nothing existed to make them a member of anything.
 *
 * So these verify the token and stop there, deliberately, without resolving a
 * membership. They are the only place in the codebase that does.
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

// Almost nothing to ask. The firm's name and the person's name used to be taken
// here; neither decided anything, and a name that is never collected cannot leak
// (decided 2026-09-13, migration 20260913140000). The identity comes from the
// verified token, and `.strict()` refuses anything else a caller sends.
//
// The one field is which package the trial runs on, because the price table
// sells a Büro trial and the card links to /kayit?paket=buro. It is an enum of
// exactly the two trialable packages: a caller cannot ask for Partner, which is
// quoted rather than sold, and cannot invent a plan key. `app.sign_up` refuses
// anything else again on its own side.
const signUpSchema = z
  .object({
    paket: z.enum(TRIAL_PLANS, { error: '`paket` solo ya da buro olmalı.' }).optional(),
  })
  .strict();

function json(status: number, payload: unknown): HttpResponse {
  return {
    status,
    contentType: 'application/json; charset=utf-8',
    body: JSON.stringify(payload),
    headers: { 'Cache-Control': 'no-store, private' },
  };
}

/**
 * POST /baslangic - create the firm.
 *
 * Idempotent by design rather than by accident: a second call from somebody who
 * already has a membership returns what they have. A double-submitted form is
 * not a request for a second law firm, and the alternative - an error - leaves a
 * person who has just signed up looking at a failure for something that worked.
 */
export async function postSignUp(
  deps: OnboardingDeps,
  authorization: string | undefined,
  body: unknown,
): Promise<HttpResponse> {
  const verified = await deps.auth.verify(bearerToken(authorization));

  const parsed = signUpSchema.safeParse(body ?? {});
  if (!parsed.success) {
    const first = parsed.error.issues[0];
    return json(400, {
      error: `Geçersiz alan: ${first?.path.join('.') || 'gövde'} — ${first?.message ?? 'beklenmeyen değer'}`,
    });
  }

  const membership = await signUp(deps.db, {
    authSubject: verified.subject,
    email: verified.email,
    ...(parsed.data.paket ? { planKey: parsed.data.paket } : {}),
  });

  // Identifiers and the firm's own name, never the person's address: a log line
  // lives under a different retention rule from the table the address is in.
  deps.log?.({
    event: 'organization_created',
    orgId: membership.orgId,
    userId: membership.userId,
    slug: membership.orgSlug,
  });

  return json(201, {
    buro: {
      id: membership.orgId,
      kisaAd: membership.orgSlug,
    },
    rol: membership.role,
    paket: membership.planKey,
    // Stated rather than implied. A firm that quietly gets no trial and finds
    // an empty product has no way to tell a refusal from a fault, and the
    // reason - this mailbox has had its five days - is one only we can give.
    deneme: {
      verildi: membership.trialGranted,
      bitis: membership.trialEndsAt?.toISOString() ?? null,
      notTr: membership.trialGranted
        ? 'Deneme süreniz başladı. Kart bilgisi almadık; süre dolduğunda otomatik ücret alınmaz.'
        : 'Bu e-posta adresi deneme hakkını daha önce kullanmış. Deneme her posta kutusu için bir kezdir; devam etmek için abonelik başlatmanız gerekiyor.',
    },
    notTr:
      membership.planKey === 'buro'
        ? 'Büronuz Büro paketiyle açıldı. Müvekkile e-posta gönderimi bu pakette; ' +
          'büro kendi müvekkillerinin kişisel verisi üzerinde veri sorumlusu olur, ' +
          'bu yüzden gönderime başlamadan önce Veri İşleyen Sözleşmesi’ni onaylamanız istenir.'
        : 'Büronuz Solo paketiyle açıldı. Müvekkil listesi ve müvekkile e-posta gönderimi ' +
          'Büro paketinde; onu açtığınızda büro kendi müvekkillerinin kişisel verisi ' +
          'üzerinde veri sorumlusu olur, bu yüzden ayrıca ve bilerek seçilir. ' +
          'Deneme süresi içinde paket sayfasından ücretsiz geçebilirsiniz.',
  });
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
  const context = await currentContext(deps.db, verified.subject);

  if (!context) {
    return json(404, {
      error: 'Bu hesap henüz bir büroya bağlı değil.',
      eylem: 'baslangic',
      notTr: 'Devam etmek için POST /baslangic ile büronuzu oluşturun.',
    });
  }

  return json(200, {
    kullanici: {
      id: context.userId,
      eposta: context.email,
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
    paket: {
      anahtar: context.planKey,
      ad: context.planNameTr,
      fiyatlandirmaKipi: context.pricingMode,
      abonelikDurumu: context.subscriptionStatus,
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
