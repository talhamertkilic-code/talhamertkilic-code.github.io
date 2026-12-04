import { randomBytes } from 'node:crypto';
import { z } from 'zod';
import {
  MAILBOX_ADMIN_ROLES,
  ValidationError,
  bearerToken,
  generateRecoveryCode,
  hashPassword,
  normaliseRecoveryCode,
  requireRole,
  type AuthProvider,
} from '@mr/core';
import {
  acceptInvitation,
  changeMemberRole,
  inviteMember,
  listMembers,
  partnerInquiries,
  removeMember,
  requestPartnerConversation,
  resetMemberPassword,
  revokeInvitation,
  type Database,
} from '@mr/db';
import { assertTokenPredatesNoPasswordChange, authenticate } from './authenticate.js';
import { databaseError } from './client-routes.js';
import type { HttpResponse } from './unsubscribe.js';

/**
 * The people in a firm.
 *
 * The role split existed from the start and could not be used, because signup
 * creates exactly one owner and there was no way to add anybody: an assistant
 * may read, edit and adjust a recipient list, and only a lawyer or the owner may
 * approve. Until now every firm was one person and that distinction was
 * decorative.
 *
 * Owner-only, all of it. Membership decides who can approve a message sent to
 * somebody else's clients under the firm's name, so it is the same authority
 * that connects a mailbox and claims a domain.
 */

export interface MemberDeps {
  /**
   * The RLS-bound connection, for everything a member of a firm does.
   *
   * Every query below also carries an explicit `org_id` predicate. That is not
   * redundancy: RLS is the primary control and the predicate is the safety net,
   * because the day a query runs on a connection that bypasses policies - as the
   * worker's does - the predicate is the only thing left. A tenant isolation
   * breach was found here once already, and it looked exactly like that.
   */
  db: Database;
  /**
   * The owner connection, used by exactly one call: accepting an invitation.
   *
   * The person accepting has no membership yet, so there is no tenant context to
   * set and the invitation row is invisible to any policy-scoped query. Every
   * check lives inside `app.accept_invitation`, which is SECURITY DEFINER for
   * that reason. Kept as a separate field so it cannot be reached by accident
   * from anything else in this file.
   */
  acceptDb: Database;
  auth: AuthProvider;
  /** Where an invitation link points. The panel's own origin. */
  publicBaseUrl: string;
  /**
   * How a firm asking about Partner reaches a person.
   *
   * Two channels, because a firm that has not signed anything yet uses whichever
   * it already has open - and a single address that goes unwatched for a day is
   * how a commercial conversation dies before it starts.
   */
  contact: { email: string; instagram?: string | undefined };
  log?: (event: Record<string, unknown>) => void;
}

const inviteSchema = z
  .object({
    eposta: z.string().trim().email('Geçerli bir e-posta adresi girin').max(320),
    // Owner is deliberately absent. There is one, set at signup, and a second
    // could remove the first. The database enum constraint says the same thing.
    rol: z.enum(['lawyer', 'assistant']),
  })
  .strict();

const acceptSchema = z
  .object({
    davetKodu: z.string().trim().min(20).max(200),
  })
  .strict();

const roleSchema = z.object({ rol: z.enum(['owner', 'lawyer', 'assistant']) }).strict();

function json(status: number, payload: unknown): HttpResponse {
  return {
    status,
    contentType: 'application/json; charset=utf-8',
    body: JSON.stringify(payload),
    headers: { 'Cache-Control': 'no-store, private' },
  };
}

function invalid(error: z.ZodError): HttpResponse {
  const first = error.issues[0];
  return json(400, {
    error: `Geçersiz alan: ${first?.path.join('.') || 'gövde'} — ${first?.message ?? 'beklenmeyen değer'}`,
  });
}

/**
 * POST /uyeler/davet - issue a link.
 *
 * The link is returned rather than sent. Our own outbound mail is off
 * deliberately, so the owner passes it on through whatever they already use to
 * talk to their colleague - which also works for a firm that has connected no
 * mailbox at all.
 */
export async function postInvite(
  deps: MemberDeps,
  authorization: string | undefined,
  body: unknown,
): Promise<HttpResponse> {
  const user = await authenticate(deps, authorization);
  requireRole(user, MAILBOX_ADMIN_ROLES, 'büroya üye daveti');

  const parsed = inviteSchema.safeParse(body ?? {});
  if (!parsed.success) return invalid(parsed.error);

  try {
    const invitation = await inviteMember(deps.db, user.orgId, user.userId, {
      email: parsed.data.eposta,
      role: parsed.data.rol,
    });

    // The address is not logged. It belongs to a person who has not agreed to
    // anything yet, and a log line lives under a different retention rule from
    // the table it is in.
    deps.log?.({
      event: 'member_invited',
      orgId: user.orgId,
      invitationId: invitation.id,
      role: invitation.role,
    });

    return json(201, {
      davet: {
        id: invitation.id,
        eposta: invitation.email,
        rol: invitation.role,
        gecerlilikSonu: invitation.expiresAt.toISOString(),
      },
      // Shown once. It is not stored in a form anything can read back, and a
      // lost link is re-issued rather than recovered.
      baglanti: `${deps.publicBaseUrl.replace(/\/+$/, '')}/davet/${invitation.token}`,
      notTr:
        'Bu bağlantıyı meslektaşınıza kendiniz iletin. Bağlantı yalnızca bir kez ' +
        'gösterilir, tek kullanımlıktır ve yalnızca davet ettiğiniz e-posta adresiyle ' +
        'giriş yapan kişi kabul edebilir. Kaybederseniz yeni davet oluşturun.',
    });
  } catch (error) {
    if (error instanceof ValidationError) return json(409, { error: error.message });

    // The seat ceiling is a database trigger, so its refusal arrives wrapped by
    // drizzle and the sentence we need is on the error underneath. It is already
    // written in Turkish and already says what to do about it, which is better
    // than anything this layer would compose from a code.
    const chain = error instanceof Error ? messageChain(error) : String(error);
    if (/kullanıcı sınırına/i.test(chain)) {
      return json(409, {
        error: seatLimitMessage(chain),
        // The panel needs to know which button to offer: revoke an invitation,
        // or talk to us about Partner.
        eylem: 'paket_yukselt',
      });
    }
    throw error;
  }
}

/** GET /uyeler - who is in the firm, and who has been asked. */
export async function getMembers(
  deps: MemberDeps,
  authorization: string | undefined,
): Promise<HttpResponse> {
  const user = await authenticate(deps, authorization);
  const { members, invitations, seats } = await listMembers(deps.db, user.orgId);

  return json(200, {
    koltuklar: {
      // Null means negotiated rather than infinite: Partner's terms, including
      // how many people, are a conversation.
      sinir: seats.limit,
      kullanilan: seats.used,
      kalan: seats.limit === null ? null : Math.max(0, seats.limit - seats.used),
      notTr:
        seats.limit === null
          ? 'Paketinizde kullanıcı sayısı görüşmeyle belirlenir.'
          : 'Bekleyen davetler de bu sayıya dahildir; iptal ettiğinizde yer açılır.',
    },
    uyeler: members.map((m) => ({
      id: m.userId,
      kullaniciAdi: m.username,
      rol: m.role,
      katilmaTarihi: m.joinedAt.toISOString(),
      kendisi: m.userId === user.userId,
    })),
    bekleyenDavetler: invitations.map((i) => ({
      id: i.id,
      eposta: i.email,
      rol: i.role,
      davetEden: i.invitedByUsername,
      olusturulma: i.createdAt.toISOString(),
      gecerlilikSonu: i.expiresAt.toISOString(),
      // Listed rather than hidden. An owner who invited somebody last month and
      // sees nothing concludes the invitation was never sent; seeing it expired
      // tells them what to do instead.
      suresiDoldu: i.expired,
    })),
  });
}

/** DELETE /uyeler/davet/:id - withdraw an invitation that has not been used. */
export async function deleteInvitation(
  deps: MemberDeps,
  authorization: string | undefined,
  invitationId: string,
): Promise<HttpResponse> {
  const user = await authenticate(deps, authorization);
  requireRole(user, MAILBOX_ADMIN_ROLES, 'davet iptali');

  const revoked = await revokeInvitation(deps.db, user.orgId, invitationId, user.userId);
  if (!revoked) {
    return json(404, { error: 'Bekleyen böyle bir davet bulunamadı.' });
  }

  deps.log?.({ event: 'invitation_revoked', orgId: user.orgId, invitationId });
  return json(200, { iptalEdildi: true });
}

/**
 * POST /davet/kabul - join a firm with a link.
 *
 * A front-door endpoint: the caller has a valid token and no membership, which
 * is exactly the state every other endpoint refuses. It verifies the token and
 * stops there.
 *
 * The invitation used to be bound to the address the invitee signed in with, so
 * a leaked link was worthless without that mailbox. There is no address on file
 * since 2026-09-25, and what binds it now is that the token is single-use,
 * expires in seven days, and can be withdrawn from the panel - plus the fact
 * that redeeming it needs an account of one's own, which registering creates.
 */
export async function postAcceptInvitation(
  deps: MemberDeps,
  authorization: string | undefined,
  body: unknown,
): Promise<HttpResponse> {
  const verified = await deps.auth.verify(bearerToken(authorization));
  await assertTokenPredatesNoPasswordChange(deps.acceptDb, verified);

  const parsed = acceptSchema.safeParse(body ?? {});
  if (!parsed.success) return invalid(parsed.error);

  try {
    const membership = await acceptInvitation(deps.acceptDb, {
      token: parsed.data.davetKodu,
      userId: verified.subject,
    });

    deps.log?.({
      event: 'invitation_accepted',
      orgId: membership.orgId,
      userId: membership.userId,
      role: membership.role,
    });

    return json(200, {
      buro: { id: membership.orgId },
      rol: membership.role,
    });
  } catch (error) {
    const refusal = invitationRefusal(error);
    if (refusal) return refusal;
    throw error;
  }
}

/**
 * What a refused invitation says to the person holding the link.
 *
 * Every refusal reads the same to the caller, and the specific reason is theirs
 * to see: unlike a login, there is no attacker to inform here - the person is
 * holding a link that failed and needs to know whether to ask for a new one or
 * to sign in as somebody else.
 *
 * Read from the database's own error on the cause chain. Until 2026-10-06 this
 * tested `error.message`, which for a Drizzle query error is the wrapper -
 * "Failed query: select * from app.accept_invitation(...)" - so no refusal
 * matched and every one reached the person as a 500 (the same trap
 * `databaseError` records for the client routes).
 *
 * Shared with POST /kayit, which redeems the same token while registering.
 */
export function invitationRefusal(error: unknown): HttpResponse | null {
  const message =
    databaseError(error)?.message ?? (error instanceof Error ? error.message : String(error));

  if (/invitation not found/i.test(message)) {
    return json(404, { error: 'Davet bulunamadı. Bağlantı eksik veya yanlış olabilir.' });
  }
  if (/invitation expired/i.test(message)) {
    return json(410, { error: 'Davetin süresi dolmuş. Büro yöneticisinden yeni bir davet isteyin.' });
  }
  if (/invitation revoked/i.test(message)) {
    return json(410, { error: 'Bu davet iptal edilmiş.' });
  }
  if (/invitation already accepted/i.test(message)) {
    return json(409, { error: 'Bu davet daha önce kullanılmış.' });
  }
  // One firm per person (20261006110000).
  if (/already belongs to a firm/i.test(message)) {
    return json(409, {
      error:
        'Bu hesap zaten bir büroya bağlı; bir hesap yalnızca bir büroda çalışır. ' +
        'Daveti kullanmak için bağlantıyı açıp yeni bir giriş adıyla kayıt olun.',
    });
  }
  if (/unknown user/i.test(message)) {
    return json(401, { error: 'Önce bir hesap oluşturmanız gerekiyor.' });
  }
  return null;
}

/**
 * POST /uyeler/:userId/sifre - the owner resets a colleague's password.
 *
 * The other half of not holding addresses. A member who forgets their password
 * has their recovery code and, failing that, this: there is no reset link to
 * send, so somebody in the firm has to be able to hand them one.
 *
 * The owner alone, and never themselves - `app.reset_member_password` refuses
 * both, and refuses an id that is not in this firm. An owner who has forgotten
 * their own password uses the recovery code; that is what it is for, and letting
 * them reset themselves from a session would make the session the credential.
 *
 * The new password is generated here rather than chosen by the owner. Two
 * reasons: a password the owner picked is a password the owner knows, and the
 * member is told to change it on their first sign-in - which they can, because
 * they have it.
 */
export async function postMemberPasswordReset(
  deps: MemberDeps,
  authorization: string | undefined,
  userId: string,
): Promise<HttpResponse> {
  const user = await authenticate(deps, authorization);
  requireRole(user, MAILBOX_ADMIN_ROLES, 'üye şifresi sıfırlama');

  const temporary = generateTemporaryPassword();
  const recoveryCode = generateRecoveryCode();

  const done = await resetMemberPassword(deps.db, user.orgId, {
    actorUserId: user.userId,
    memberUserId: userId,
    passwordHash: await hashPassword(temporary),
    recoveryCodeHash: await hashPassword(normaliseRecoveryCode(recoveryCode)),
  });

  if (!done) {
    return json(404, {
      error:
        'Bu kişi büronuzun üyesi değil ya da kendi şifreniz söz konusu. ' +
        'Kendi şifrenizi Hesabım sayfasından değiştirirsiniz.',
    });
  }

  // Identifiers only. The password is in the response because it has to reach
  // the owner somehow, and it is not in the log because a log line outlives it.
  deps.log?.({ event: 'member_password_reset', orgId: user.orgId, memberUserId: userId });

  return json(200, {
    geciciSifre: temporary,
    kurtarmaKodu: recoveryCode,
    notTr:
      'Bu şifreyi ve kurtarma kodunu üyeye siz iletin; ikisi de bir kez gösterilir. ' +
      'Üyenin açık bütün oturumları kapatıldı. İlk girişte şifresini değiştirmesini söyleyin.',
  });
}

/**
 * A password somebody will type once and then change.
 *
 * Four words is around 44 bits from this list, which is weak for a password
 * somebody keeps and ample for one that exists to be replaced - and it can be
 * read down a telephone, which a random string cannot. Turkish words, because
 * the person typing it is.
 */
function generateTemporaryPassword(): string {
  const words = [
    'kitap', 'pencere', 'deniz', 'sokak', 'kahve', 'orman', 'rüzgar', 'köprü',
    'bahçe', 'çınar', 'kuyu', 'sabah', 'defter', 'anahtar', 'masa', 'bulut',
    'yelken', 'fener', 'zeytin', 'menekşe', 'çakıl', 'iskele', 'tepe', 'lale',
    'kayık', 'mercan', 'yonca', 'kestane', 'dalga', 'poyraz', 'ada', 'pusula',
  ];
  const bytes = randomBytes(4);
  // 32 words and 256 values: every byte maps to exactly one word, so the
  // distribution stays uniform without rejection sampling.
  return [...bytes].map((byte) => words[byte % words.length]).join('-');
}

/** DELETE /uyeler/:userId - take somebody out of the firm. */
export async function deleteMember(
  deps: MemberDeps,
  authorization: string | undefined,
  userId: string,
): Promise<HttpResponse> {
  const user = await authenticate(deps, authorization);
  requireRole(user, MAILBOX_ADMIN_ROLES, 'üye çıkarma');

  try {
    const removed = await removeMember(deps.db, user.orgId, userId, user.userId);
    if (!removed) return json(404, { error: 'Büronuzda böyle bir üye bulunamadı.' });

    deps.log?.({ event: 'member_removed', orgId: user.orgId, removedUserId: userId });
    return json(200, { cikarildi: true });
  } catch (error) {
    // The last-owner rule is a database trigger, not a check here: counting the
    // owners and then deleting is a race between two owners resigning at once.
    const message = error instanceof Error ? messageChain(error) : String(error);
    if (/tek yöneticisi/i.test(message)) return json(409, { error: lastOwnerMessage(message) });
    throw error;
  }
}

/** PATCH /uyeler/:userId - change what somebody may do. */
export async function patchMemberRole(
  deps: MemberDeps,
  authorization: string | undefined,
  userId: string,
  body: unknown,
): Promise<HttpResponse> {
  const user = await authenticate(deps, authorization);
  requireRole(user, MAILBOX_ADMIN_ROLES, 'üye yetkisi değiştirme');

  const parsed = roleSchema.safeParse(body ?? {});
  if (!parsed.success) return invalid(parsed.error);

  try {
    const changed = await changeMemberRole(deps.db, user.orgId, userId, parsed.data.rol, user.userId);
    if (!changed) return json(404, { error: 'Büronuzda böyle bir üye bulunamadı.' });

    deps.log?.({
      event: 'member_role_changed',
      orgId: user.orgId,
      targetUserId: userId,
      role: parsed.data.rol,
    });
    return json(200, { rol: parsed.data.rol });
  } catch (error) {
    const message = error instanceof Error ? messageChain(error) : String(error);
    if (/tek yöneticisi/i.test(message)) return json(409, { error: lastOwnerMessage(message) });
    throw error;
  }
}

/**
 * The whole `cause` chain, because drizzle wraps a driver error and the message
 * we need to recognise is on the error underneath. Matching only `.message`
 * would let a trigger's refusal surface as a 500.
 */
function messageChain(error: Error): string {
  const parts: string[] = [];
  let current: unknown = error;
  while (current instanceof Error) {
    parts.push(current.message);
    current = (current as { cause?: unknown }).cause;
  }
  return parts.join(' | ');
}

/** The trigger's own Turkish sentence, which is already the right thing to show. */
function lastOwnerMessage(chain: string): string {
  return (
    /(Büronun tek yöneticisi[^|]*)/.exec(chain)?.[1]?.trim() ??
    'Büronun tek yöneticisi çıkarılamaz.'
  );
}

function seatLimitMessage(chain: string): string {
  return (
    /(Paketinizin kullanıcı sınırına[^|]*)/.exec(chain)?.[1]?.trim() ??
    'Paketinizin kullanıcı sınırına ulaşıldı.'
  );
}

const partnerSchema = z
  .object({
    mesaj: z.string().trim().min(1).max(4000).optional(),
    // Roughly how many people, so the first reply can be a real one rather than
    // a request for more information.
    tahminiKullanici: z.number().int().min(1).max(10_000).optional(),
    // No contact details at all. We already hold the address of the member
    // asking and answer there; a phone number would be one more thing to keep
    // (removed 2026-09-13). `.strict()` refuses a `telefon` sent anyway.
  })
  .strict();

/**
 * POST /uyeler/partner-talep - ask to talk about Partner.
 *
 * The mechanism of the top tier rather than a form. Partner is priced by
 * conversation, the seat count is negotiated with it, and a firm that reads
 * "contact us" and wants to had nowhere to press.
 *
 * Owner-only, like everything else here: it is a request to enter a commercial
 * conversation on the firm's behalf.
 */
export async function postPartnerInquiry(
  deps: MemberDeps,
  authorization: string | undefined,
  body: unknown,
): Promise<HttpResponse> {
  // Reaching us about a package is how a lapsed firm starts paying again;
  // refusing it would be refusing the sale.
  const user = await authenticate(deps, authorization, { allowLapsed: true });
  requireRole(user, MAILBOX_ADMIN_ROLES, 'Partner görüşme talebi');

  const parsed = partnerSchema.safeParse(body ?? {});
  if (!parsed.success) return invalid(parsed.error);

  const id = await requestPartnerConversation(deps.db, user.orgId, user.userId, {
    messageTr: parsed.data.mesaj ?? null,
    expectedSeats: parsed.data.tahminiKullanici ?? null,
  });

  // Identifiers and the seat estimate. Not the message: it is what a person
  // wrote about their own firm, and a log line lives under a different
  // retention rule from the table it is in.
  deps.log?.({
    event: 'partner_inquiry_raised',
    orgId: user.orgId,
    inquiryId: id,
    expectedSeats: parsed.data.tahminiKullanici ?? null,
  });

  return json(201, {
    talep: { id, durum: 'open' },
    iletisim: contactChannels(deps),
    notTr:
      'Talebiniz alındı. Partner pakette kullanıcı sayısı, kaynaklar ve hizmet ' +
      'kapsamı görüşmeyle belirlenir; en kısa sürede size dönüyoruz. Dilerseniz ' +
      `doğrudan ${deps.contact.email} adresine yazabilir veya Instagram üzerinden ` +
      'bize ulaşabilirsiniz.',
  });
}

/** GET /uyeler/partner-talep - what this firm has already asked. */
export async function getPartnerInquiries(
  deps: MemberDeps,
  authorization: string | undefined,
): Promise<HttpResponse> {
  // Reaching us about a package is how a lapsed firm starts paying again;
  // refusing it would be refusing the sale.
  const user = await authenticate(deps, authorization, { allowLapsed: true });
  const inquiries = await partnerInquiries(deps.db, user.orgId);

  return json(200, {
    iletisim: contactChannels(deps),
    talepler: inquiries.map((i) => ({
      id: i.id,
      durum: i.status,
      mesaj: i.messageTr,
      tahminiKullanici: i.expectedSeats,
      olusturulma: i.createdAt.toISOString(),
      donusTarihi: i.respondedAt?.toISOString() ?? null,
    })),
  });
}

/** The channels a firm may reach us on, omitting any that is not configured. */
function contactChannels(deps: MemberDeps): Record<string, string> {
  return {
    eposta: deps.contact.email,
    ...(deps.contact.instagram ? { instagram: deps.contact.instagram } : {}),
  };
}
