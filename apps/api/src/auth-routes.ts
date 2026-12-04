import { z } from 'zod';
import {
  ACCESS_TOKEN_TTL_SECONDS,
  REFRESH_TOKEN_SHAPE,
  REFRESH_TOKEN_TTL_SECONDS,
  TRIAL_PLANS,
  burnPasswordTime,
  generateRecoveryCode,
  generateRefreshToken,
  hashPassword,
  hashRefreshToken,
  issueAccessToken,
  normaliseRecoveryCode,
  normaliseResetCode,
  normaliseUsername,
  passwordProblem,
  usernameProblem,
  verifyPassword,
  type AuthProvider,
} from '@mr/core';
import {
  beginSignIn,
  changeOwnPassword,
  passwordResetCodeFor,
  recordPasswordResetCodeFailure,
  recoveryCodeFor,
  requestPasswordReset,
  spendPasswordResetCode,
  spendRecoveryCode,
  recordFailedSignIn,
  register,
  registerByInvitation,
  resolveMembership,
  revokeSession,
  rotateSession,
  setPassword,
  startSession,
  type Database,
} from '@mr/db';
import { authenticate } from './authenticate.js';
import { databaseError } from './client-routes.js';
import { invitationRefusal } from './member-routes.js';
import type { HttpResponse } from './unsubscribe.js';
import { parseBody } from './validation.js';

/**
 * Signing up, signing in, and everything in between.
 *
 * Identity became ours on 2026-09-25. Before that these endpoints did not exist:
 * Supabase issued the tokens, the panel sent people to Google, and a Turkish law
 * office running on Microsoft 365 or its own domain had to open a Google account
 * to use a product about the Resmî Gazete.
 *
 * What replaced it is a username and a password, not an address. Two ways back
 * from a forgotten password: a one-time code mailed to the notification address
 * the member chose to give us (`20261005100000`), and the recovery code shown
 * once at registration, for the member who gave none. The address is never the
 * identity - red line #6 - only where a code can be delivered.
 *
 * Two connections. Everything that acts for a signed-in person goes through
 * mr_app, where row-level security decides. Registration, sign-in and the
 * recovery reset go through the owner connection, because at that moment there
 * is no member and no tenant - the same reason the unsubscribe endpoint does.
 */

export interface AuthRoutesDeps {
  /** mr_app: for anything a signed-in person does. */
  db: Database;
  /** The owner connection, for the three calls made before anybody is signed in. */
  ownerDb: Database;
  auth: AuthProvider;
  /** AUTH_JWT_SECRET. */
  secret: string;
  log?: (event: Record<string, unknown>) => void;
  now?: () => Date;
}

function json(status: number, payload: unknown): HttpResponse {
  return {
    status,
    contentType: 'application/json; charset=utf-8',
    body: JSON.stringify(payload),
    // Tokens in a response body must never reach a shared cache, and `private`
    // alone is not enough: it permits a browser cache, which is a copy of an
    // access token sitting in a profile directory.
    headers: { 'Cache-Control': 'no-store' },
  };
}

/**
 * The same answer for every way signing in can fail.
 *
 * Unknown name, wrong password, locked account: one message. Distinguishing them
 * tells whoever is guessing which half of their guess was right, and turns this
 * endpoint into a way to find out which law firms are customers.
 */
function signInRefused(): HttpResponse {
  return json(401, {
    error: 'Giriş adı ya da şifre hatalı.',
    notTr:
      'Art arda hatalı denemeden sonra hesap kısa süreliğine kilitlenir. ' +
      'Şifrenizi unuttuysanız “Şifremi unuttum” ile e-postanıza kod isteyebilir ya da kurtarma kodunuzu kullanabilirsiniz.',
  });
}

const usernameField = z.string().min(1, 'Giriş adı gerekli.').max(64);
const passwordField = z.string().min(1, 'Şifre gerekli.').max(200);

const registerSchema = z
  .object({
    kullaniciAdi: usernameField,
    sifre: passwordField,
    /**
     * Which package the trial runs on. The price table sells a Büro trial and
     * the card links to /kayit?paket=buro, so the choice arrives with the form;
     * Partner is quoted rather than sold and is not in the enum.
     */
    paket: z.enum(TRIAL_PLANS, { error: '`paket` solo ya da buro olmalı.' }).optional(),
    /** An invitation token, when this person is joining a firm rather than founding one. */
    davetJetonu: z.string().min(16).max(128).optional(),
  })
  .strict();

/**
 * POST /kayit - create the person, and the firm behind them.
 *
 * Not idempotent, and cannot be. The Google flow was: a double-submitted form
 * arrived with the same subject claim and could return the firm that already
 * existed. A registration form submitted twice is a second attempt at the same
 * username, and the honest answer is that the name is taken.
 */
export async function postRegister(
  deps: AuthRoutesDeps,
  body: unknown,
): Promise<HttpResponse> {
  const parsed = parseBody(registerSchema, body);
  if (!parsed.ok) return parsed.response;

  const username = normaliseUsername(parsed.data.kullaniciAdi);
  const nameProblem = usernameProblem(username);
  if (nameProblem) return json(400, { error: nameProblem, alan: 'kullaniciAdi' });

  const weak = passwordProblem(parsed.data.sifre);
  if (weak) return json(400, { error: weak, alan: 'sifre' });

  // Shown once, on the next screen, and never again: what is stored is the hash.
  // Without an address on file this is the only way back into an account whose
  // owner forgets their password.
  const recoveryCode = generateRecoveryCode();
  const [passwordHash, recoveryCodeHash] = await Promise.all([
    hashPassword(parsed.data.sifre),
    // Hashed in its normalised form, which is what `normaliseRecoveryCode` will
    // produce from whatever the person types back. Hashing the hyphenated form
    // and verifying the stripped one is a code that can never be redeemed - and
    // nothing would notice until somebody actually needed it.
    hashPassword(normaliseRecoveryCode(recoveryCode)),
  ]);

  // Joining a firm rather than founding one. One statement for the person and
  // the membership (`app.register_by_invitation`): until 2026-10-06 this called
  // `register` first, which founded a firm of the newcomer's own, claimed a trial
  // on their name and made them its owner - and since a session resolves to the
  // oldest membership, they signed in to that empty firm and never to the one
  // that invited them. A link that does not work now creates nothing, and the
  // person is told why.
  const token = parsed.data.davetJetonu;
  let created: {
    userId: string;
    orgId: string;
    orgSlug: string;
    role: string;
    planKey: string;
    trial: { granted: boolean; endsAt: Date | null } | null;
  };
  try {
    if (token) {
      const joined = await registerByInvitation(deps.ownerDb, {
        username,
        passwordHash,
        recoveryCodeHash,
        token,
      });
      created = { ...joined, trial: null };
    } else {
      const founded = await register(deps.ownerDb, {
        username,
        passwordHash,
        recoveryCodeHash,
        ...(parsed.data.paket ? { planKey: parsed.data.paket } : {}),
      });
      created = { ...founded, trial: { granted: founded.trialGranted, endsAt: founded.trialEndsAt } };
    }
  } catch (error) {
    // The invitation's own refusals first: they are written for the person
    // holding the link. Then the one sentence `app.register` raises for them,
    // unique_violation. Anything else is ours and should not be explained away.
    const refusal = token ? invitationRefusal(error) : null;
    if (refusal) return refusal;
    if (isTaken(error)) {
      return json(409, { error: 'Bu giriş adı kullanılıyor.', alan: 'kullaniciAdi' });
    }
    throw error;
  }

  const session = await issueSession(deps, created.userId, username);

  deps.log?.({
    event: 'registered',
    orgId: created.orgId,
    userId: created.userId,
    viaInvitation: token !== undefined,
    trialGranted: created.trial?.granted ?? false,
  });

  return json(201, {
    ...session,
    kullanici: { id: created.userId, kullaniciAdi: username },
    buro: { id: created.orgId, kisaAd: created.orgSlug },
    rol: created.role,
    paket: created.planKey,
    ...(token ? { katilinanBuro: { orgId: created.orgId, role: created.role } } : {}),
    // Shown once. The panel must put this in front of the person before it does
    // anything else, and say that we cannot show it again.
    kurtarmaKodu: recoveryCode,
    kurtarmaKoduNotTr:
      'Bu kodu bir yere kaydedin. Şifrenizi unutursanız panelde verdiğiniz bildirim adresine kod ' +
      'isteyebilirsiniz; adres vermediyseniz ya da e-postanıza ulaşamıyorsanız hesabınıza dönmenin yolu ' +
      'bu koddur. Kod bir kez gösterilir.',
    // A trial belongs to a firm. Somebody joining one uses the firm's.
    ...(created.trial
      ? {
          deneme: {
            verildi: created.trial.granted,
            bitis: created.trial.endsAt?.toISOString() ?? null,
            notTr: created.trial.granted
              ? 'Deneme süreniz başladı. Kart bilgisi almadık; süre dolduğunda otomatik ücret alınmaz, ' +
                'panel abonelik başlatmanızı ister.'
              : 'Bu giriş adı deneme hakkını daha önce kullanmış. Devam etmek için abonelik başlatmanız gerekiyor.',
          },
        }
      : {}),
    sonrakiAdimTr:
      'Panele girmeden önce KVKK Aydınlatma Metni’ni okuduğunuzu işaretlemeniz ve Kullanım Koşulları’nı kabul etmeniz istenir.',
  });
}

const signInSchema = z
  .object({ kullaniciAdi: usernameField, sifre: passwordField })
  .strict();

/** POST /giris - exchange a username and password for a session. */
export async function postSignIn(
  deps: AuthRoutesDeps,
  body: unknown,
): Promise<HttpResponse> {
  const parsed = parseBody(signInSchema, body);
  if (!parsed.ok) return parsed.response;

  const username = normaliseUsername(parsed.data.kullaniciAdi);
  const candidate = await beginSignIn(deps.ownerDb, username);

  // No such account. The password is still hashed, and discarded: without this
  // the request returns in a millisecond instead of a hundred, and the
  // difference answers "is this username registered?".
  if (!candidate || !candidate.passwordHash) {
    await burnPasswordTime(parsed.data.sifre);
    deps.log?.({ event: 'sign_in_refused', reason: 'unknown' });
    return signInRefused();
  }

  const now = deps.now?.() ?? new Date();
  if (candidate.lockedUntil && candidate.lockedUntil > now) {
    // Also indistinguishable from a wrong password. Telling somebody the
    // account is locked confirms it exists, and the person locked out of their
    // own account is told the same thing either way: wait, or use the code.
    await burnPasswordTime(parsed.data.sifre);
    deps.log?.({ event: 'sign_in_refused', reason: 'locked' });
    return signInRefused();
  }

  const check = await verifyPassword(parsed.data.sifre, candidate.passwordHash);
  if (!check.valid) {
    await recordFailedSignIn(deps.ownerDb, username);
    deps.log?.({ event: 'sign_in_refused', reason: 'password' });
    return signInRefused();
  }

  // The parameters live inside the hash, so raising the cost later does not
  // invalidate anybody's password: the next correct sign-in upgrades it.
  if (check.needsRehash) {
    await setPassword(deps.ownerDb, {
      userId: candidate.userId,
      passwordHash: await hashPassword(parsed.data.sifre),
      reason: 'password_changed',
    });
  }

  const session = await issueSession(deps, candidate.userId, username);
  deps.log?.({ event: 'signed_in', userId: candidate.userId });
  return json(200, { ...session, kullanici: { id: candidate.userId, kullaniciAdi: username } });
}

const refreshSchema = z
  .object({ yenilemeJetonu: z.string().regex(REFRESH_TOKEN_SHAPE, 'Yenileme jetonu geçersiz.') })
  .strict();

/**
 * POST /oturum/yenile - spend a refresh token and get its successor.
 *
 * Rotation on every use, which turns a stolen refresh token from a permanent key
 * into a race: whoever uses it second presents a token that is already spent,
 * and `app.rotate_session` answers that by ending every session on the account.
 */
export async function postRefresh(
  deps: AuthRoutesDeps,
  body: unknown,
): Promise<HttpResponse> {
  const parsed = parseBody(refreshSchema, body);
  if (!parsed.ok) return parsed.response;

  const next = generateRefreshToken();
  const now = deps.now?.() ?? new Date();
  const rotated = await rotateSession(deps.ownerDb, {
    oldTokenHash: hashRefreshToken(parsed.data.yenilemeJetonu),
    newTokenHash: hashRefreshToken(next),
    expiresAt: new Date(now.getTime() + REFRESH_TOKEN_TTL_SECONDS * 1000),
  });

  if (!rotated || rotated.reuseDetected) {
    deps.log?.({ event: 'refresh_refused', reuseDetected: rotated?.reuseDetected === true });
    return json(401, {
      error: 'Oturum geçersiz. Yeniden giriş yapmanız gerekiyor.',
      ...(rotated?.reuseDetected
        ? {
            notTr:
              'Bu oturum jetonu ikinci kez kullanıldı. Güvenlik için hesabınızdaki tüm oturumlar ' +
              'kapatıldı; şifrenizi değiştirmenizi öneririz.',
          }
        : {}),
    });
  }

  // The username comes from the row rather than from the spent token: a name
  // changed - or a firm closed - between two refreshes must not be carried
  // forward by a claim nobody re-checked. A refresh for somebody whose firm has
  // been closed resolves to nothing and is refused here rather than minting a
  // token for an account with nowhere to go.
  const membership = await resolveMembership(deps.ownerDb, rotated.userId);
  if (!membership) {
    deps.log?.({ event: 'refresh_refused', reason: 'no_membership' });
    return json(401, { error: 'Oturum geçersiz. Yeniden giriş yapmanız gerekiyor.' });
  }

  const access = await issueAccessToken(
    { userId: rotated.userId, username: membership.username },
    { secret: deps.secret, ...(deps.now ? { now: deps.now } : {}) },
  );

  return json(200, {
    erisimJetonu: access.token,
    erisimJetonuBitis: access.expiresAt.toISOString(),
    yenilemeJetonu: next,
    saniye: ACCESS_TOKEN_TTL_SECONDS,
  });
}

const signOutSchema = z
  .object({ yenilemeJetonu: z.string().regex(REFRESH_TOKEN_SHAPE, 'Yenileme jetonu geçersiz.') })
  .strict();

/**
 * POST /cikis - end this session.
 *
 * Answers 200 whether or not the token was live. Idempotent by design: a second
 * click, a retried request and a token that was never ours all mean the same
 * thing to the person pressing the button, which is that they are signed out.
 */
export async function postSignOut(
  deps: AuthRoutesDeps,
  body: unknown,
): Promise<HttpResponse> {
  const parsed = parseBody(signOutSchema, body);
  if (!parsed.ok) return parsed.response;

  await revokeSession(deps.ownerDb, hashRefreshToken(parsed.data.yenilemeJetonu));
  return json(200, { cikisTr: 'Oturumunuz kapatıldı.' });
}

const changePasswordSchema = z
  .object({ mevcutSifre: passwordField, yeniSifre: passwordField })
  .strict();

/**
 * POST /sifre - change your own password.
 *
 * The current password is required even though the caller is already
 * authenticated: an access token left open on a borrowed machine should not be
 * enough to lock its owner out of their own firm.
 *
 * Every session ends, including this one. A password is changed either because
 * the person wants a new one or because they think somebody else has the old
 * one, and in the second case leaving the other sessions alive answers the
 * wrong question.
 */
export async function postChangePassword(
  deps: AuthRoutesDeps,
  authorization: string | undefined,
  body: unknown,
): Promise<HttpResponse> {
  const user = await authenticate(deps, authorization, { allowLapsed: true, allowPendingLegal: true });

  const parsed = parseBody(changePasswordSchema, body);
  if (!parsed.ok) return parsed.response;

  const weak = passwordProblem(parsed.data.yeniSifre);
  if (weak) return json(400, { error: weak, alan: 'yeniSifre' });

  const candidate = await beginSignIn(deps.ownerDb, user.username);
  const check = await verifyPassword(parsed.data.mevcutSifre, candidate?.passwordHash);
  if (!check.valid) {
    return json(403, { error: 'Mevcut şifre hatalı.', alan: 'mevcutSifre' });
  }

  await changeOwnPassword(deps.db, user.orgId, {
    userId: user.userId,
    passwordHash: await hashPassword(parsed.data.yeniSifre),
  });

  deps.log?.({ event: 'password_changed', orgId: user.orgId, userId: user.userId });
  return json(200, {
    notTr: 'Şifreniz değiştirildi. Güvenlik için tüm oturumlar kapatıldı; yeniden giriş yapın.',
  });
}

const recoverySchema = z
  .object({
    kullaniciAdi: usernameField,
    kurtarmaKodu: z.string().min(8).max(64),
    yeniSifre: passwordField,
  })
  .strict();

/**
 * POST /sifre/kurtar - the way back in when the password is gone.
 *
 * The second way back, for the member who gave no notification address or can
 * no longer open it: a code shown once at registration and stored only as a
 * hash. The first is the mailed code (`postResetPasswordWithCode`).
 *
 * Read, verify, then spend - in that order, and the order is the whole point.
 * It used to spend before verifying, on the theory that a code is single-use
 * "whether or not the reset succeeds"; what that actually bought was a way for
 * a stranger with a login name to destroy somebody's only way back in with one
 * wrong guess. Single use is now a compare-and-set on the hash that was just
 * verified, which is the property the old ordering was reaching for.
 *
 * A new code is issued in the same breath, because an account that has used its
 * recovery code and not been given another is an account with no way back.
 */
export async function postRecoverPassword(
  deps: AuthRoutesDeps,
  body: unknown,
): Promise<HttpResponse> {
  const parsed = parseBody(recoverySchema, body);
  if (!parsed.ok) return parsed.response;

  const weak = passwordProblem(parsed.data.yeniSifre);
  if (weak) return json(400, { error: weak, alan: 'yeniSifre' });

  const username = normaliseUsername(parsed.data.kullaniciAdi);
  const holder = await recoveryCodeFor(deps.ownerDb, username);

  const refused = json(403, {
    error: 'Giriş adı ya da kurtarma kodu hatalı.',
    notTr:
      'Kurtarma kodu tek kullanımlıktır. Kodunuz yoksa bildirim adresinize sıfırlama kodu isteyebilir ' +
      'ya da büronuzun sahibinden şifrenizi panelden sıfırlamasını isteyebilirsiniz.',
  });

  if (!holder) {
    // Same work, same answer: an unknown account must not return faster than a
    // wrong code.
    await burnPasswordTime(parsed.data.kurtarmaKodu);
    return refused;
  }

  const check = await verifyPassword(
    normaliseRecoveryCode(parsed.data.kurtarmaKodu),
    holder.recoveryCodeHash,
  );
  if (!check.valid) {
    // Refused, and the code is still there. Until 2026-09-26 the read had
    // already cleared it by this line, so one wrong guess from anybody who knew
    // a login name permanently removed that account's only way back in - and for
    // a firm owner there is no second way (`20260926130000`).
    deps.log?.({ event: 'recovery_refused', userId: holder.userId });
    return refused;
  }

  // Verified, so now it is spent - and only if it is still the code that was
  // verified. Two requests racing with the same correct code produce one winner.
  const spent = await spendRecoveryCode(deps.ownerDb, {
    userId: holder.userId,
    expectedHash: holder.recoveryCodeHash,
  });
  if (!spent) {
    deps.log?.({ event: 'recovery_already_spent', userId: holder.userId });
    return refused;
  }

  const nextCode = generateRecoveryCode();
  await setPassword(deps.ownerDb, {
    userId: holder.userId,
    passwordHash: await hashPassword(parsed.data.yeniSifre),
    // Normalised, for the same reason as at registration.
    recoveryCodeHash: await hashPassword(normaliseRecoveryCode(nextCode)),
    reason: 'recovery_used',
  });

  deps.log?.({ event: 'password_recovered', userId: holder.userId });
  return json(200, {
    kurtarmaKodu: nextCode,
    notTr:
      'Şifreniz değiştirildi ve tüm oturumlar kapatıldı. Yeni kurtarma kodunuzu kaydedin: ' +
      'eskisi kullanıldı ve bir daha çalışmaz.',
  });
}

const resetRequestSchema = z.object({ kullaniciAdi: usernameField }).strict();

/**
 * POST /sifre/kod-iste - mail me a reset code.
 *
 * The answer is the same whatever happened: an unknown name, a member who gave
 * no notification address, a request inside the one-a-minute / five-a-day cap,
 * and a code on its way all return this 202. Saying which would turn the
 * endpoint into a list of customers and of who among them gave an address.
 *
 * Nothing is mailed from here. The database records the request and enqueues an
 * id; the worker makes the code, stores its hash and sends it from SMTP_URL - so
 * this handler does the same small amount of work on every path, and the plain
 * code never passes through the API or the queue.
 */
export async function postRequestPasswordReset(
  deps: AuthRoutesDeps,
  body: unknown,
): Promise<HttpResponse> {
  const parsed = parseBody(resetRequestSchema, body);
  if (!parsed.ok) return parsed.response;

  const username = normaliseUsername(parsed.data.kullaniciAdi);
  const queued = await requestPasswordReset(deps.ownerDb, username);
  // The log may know; the response must not.
  deps.log?.({ event: queued ? 'password_reset_requested' : 'password_reset_not_queued' });

  return json(202, {
    notTr:
      'Bu giriş adına kayıtlı bir bildirim adresi varsa, 8 haneli sıfırlama kodu birkaç dakika içinde ' +
      'oraya gönderilir. Kod 15 dakika geçerlidir. Gelmezse gereksiz (spam) klasörüne bakın; ' +
      'bildirim adresi vermediyseniz kurtarma kodunuzu kullanın.',
  });
}

const resetWithCodeSchema = z
  .object({
    kullaniciAdi: usernameField,
    kod: z.string().min(1, 'Kod gerekli.').max(32),
    yeniSifre: passwordField,
  })
  .strict();

/**
 * POST /sifre/kodla-sifirla - the mailed code, and a new password.
 *
 * The same read, verify, spend order as the recovery code, for the same reason
 * (`20260926130000`). What a wrong guess costs here: one of the code's five
 * tries. Never the account's sign-in lock, never the recovery code - the worst a
 * stranger with a login name can do is end one mailed code, and the member asks
 * for another.
 *
 * The recovery code is left as it is: it was not used, and it is still the way
 * back for the day the mailbox is the thing that is lost.
 */
export async function postResetPasswordWithCode(
  deps: AuthRoutesDeps,
  body: unknown,
): Promise<HttpResponse> {
  const parsed = parseBody(resetWithCodeSchema, body);
  if (!parsed.ok) return parsed.response;

  const weak = passwordProblem(parsed.data.yeniSifre);
  if (weak) return json(400, { error: weak, alan: 'yeniSifre' });

  const refused = json(403, {
    error: 'Giriş adı ya da kod hatalı, ya da kodun süresi doldu.',
    notTr: 'Kod 15 dakika geçerlidir ve beş yanlış denemeden sonra çalışmaz. Yeni bir kod isteyebilirsiniz.',
  });

  const code = normaliseResetCode(parsed.data.kod);
  const username = normaliseUsername(parsed.data.kullaniciAdi);
  const holder = await passwordResetCodeFor(deps.ownerDb, username);

  if (!holder) {
    // Same work, same answer: no code must not return faster than a wrong one.
    await burnPasswordTime(code);
    return refused;
  }

  const check = await verifyPassword(code, holder.codeHash);
  if (!check.valid) {
    await recordPasswordResetCodeFailure(deps.ownerDb, {
      userId: holder.userId,
      expectedHash: holder.codeHash,
    });
    deps.log?.({ event: 'password_reset_code_refused', userId: holder.userId });
    return refused;
  }

  const spent = await spendPasswordResetCode(deps.ownerDb, {
    userId: holder.userId,
    expectedHash: holder.codeHash,
  });
  if (!spent) {
    deps.log?.({ event: 'password_reset_code_already_spent', userId: holder.userId });
    return refused;
  }

  await setPassword(deps.ownerDb, {
    userId: holder.userId,
    passwordHash: await hashPassword(parsed.data.yeniSifre),
    reason: 'reset_code_used',
  });

  deps.log?.({ event: 'password_reset_with_code', userId: holder.userId });
  return json(200, {
    notTr: 'Şifreniz değiştirildi ve tüm oturumlar kapatıldı. Yeni şifrenizle giriş yapabilirsiniz.',
  });
}

/** Mint an access token and a refresh token, and record the session. */
async function issueSession(
  deps: AuthRoutesDeps,
  userId: string,
  username: string,
): Promise<Record<string, unknown>> {
  const now = deps.now?.() ?? new Date();
  const refreshToken = generateRefreshToken();

  await startSession(deps.ownerDb, {
    userId,
    refreshTokenHash: hashRefreshToken(refreshToken),
    expiresAt: new Date(now.getTime() + REFRESH_TOKEN_TTL_SECONDS * 1000),
  });

  const access = await issueAccessToken(
    { userId, username },
    { secret: deps.secret, ...(deps.now ? { now: deps.now } : {}) },
  );

  return {
    erisimJetonu: access.token,
    erisimJetonuBitis: access.expiresAt.toISOString(),
    yenilemeJetonu: refreshToken,
    saniye: ACCESS_TOKEN_TTL_SECONDS,
  };
}

/** `app.register` says "taken" with a unique_violation and a Turkish message. */
function isTaken(error: unknown): boolean {
  // The database's own error, not Drizzle's "Failed query" wrapper around it.
  const refusal = databaseError(error);
  const code = refusal?.code ?? (error as { code?: string })?.code;
  const message = refusal?.message ?? (error instanceof Error ? error.message : String(error));
  return code === '23505' || /kullanılıyor/i.test(message);
}
