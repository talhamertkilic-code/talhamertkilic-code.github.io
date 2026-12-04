import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createPasswordAuthProvider, issueAccessToken } from '@mr/core';
import type { Database } from '@mr/db';
import {
  deleteMember,
  getMembers,
  patchMemberRole,
  postAcceptInvitation,
  postInvite,
  postPartnerInquiry,
  type MemberDeps,
} from './member-routes.js';

vi.mock('@mr/db', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    resolveMembership: vi.fn(),
    passwordChangedAt: vi.fn(async () => new Date(0)),
    inviteMember: vi.fn(),
    listMembers: vi.fn(),
    acceptInvitation: vi.fn(),
    removeMember: vi.fn(),
    changeMemberRole: vi.fn(),
    requestPartnerConversation: vi.fn(),
    partnerInquiries: vi.fn(),
  };
});

type Mock = ReturnType<typeof vi.fn>;

async function stubs(): Promise<Record<string, Mock>> {
  return (await import('@mr/db')) as unknown as Record<string, Mock>;
}

/** The `sub` claim is `users.id` now, so it has to look like one. */
const SUBJECT = '33333333-3333-4333-8333-333333333333';
const secret = 'a-long-enough-secret-for-the-member-route-tests';
const ORG = '11111111-1111-4111-8111-111111111111';
const TARGET = '22222222-2222-4222-8222-222222222222';

function deps(over: Partial<MemberDeps> = {}): MemberDeps {
  return {
    db: {} as Database,
    acceptDb: {} as Database,
    auth: createPasswordAuthProvider({ secret }),
    publicBaseUrl: 'https://mevzudar.com',
    contact: { email: 'infomevzudar@gmail.com', instagram: 'https://www.instagram.com/infomevzudar/' },
    ...over,
  };
}

async function bearer(username = 'sahip'): Promise<string> {
  const { token } = await issueAccessToken(
    { userId: SUBJECT, username },
    { secret },
  );
  return `Bearer ${token}`;
}

const owner = { userId: 'u-owner', orgId: ORG, role: 'owner' as const, username: 'sahip', planKey: 'buro', subscriptionStatus: 'active', periodEnd: null, subscriptionLive: true, pendingLegal: [], passwordUpdatedAt: new Date(0) };
const lawyer = { userId: 'u-lawyer', orgId: ORG, role: 'lawyer' as const, username: 'avukat', planKey: 'buro', subscriptionStatus: 'active', periodEnd: null, subscriptionLive: true, pendingLegal: [], passwordUpdatedAt: new Date(0) };

/** A wrapped driver error, as drizzle actually delivers a trigger's refusal. */
function wrapped(message: string): Error {
  const inner = new Error(message);
  const outer = new Error('Failed query: update memberships ...');
  (outer as { cause?: unknown }).cause = inner;
  return outer;
}

beforeEach(() => vi.clearAllMocks());

describe('inviting somebody', () => {
  it('issues a link rather than sending mail', async () => {
    const s = await stubs();
    s.resolveMembership!.mockResolvedValue(owner);
    s.inviteMember!.mockResolvedValue({
      id: 'inv-1',
      email: 'asistan@buro.av.tr',
      role: 'assistant',
      expiresAt: new Date('2026-09-16T00:00:00Z'),
      token: 'a'.repeat(43),
    });

    const response = await postInvite(deps(), await bearer(), {
      eposta: 'asistan@buro.av.tr',
      rol: 'assistant',
    });
    const body = JSON.parse(response.body as string);

    expect(response.status).toBe(201);
    expect(body.baglanti).toBe(`https://mevzudar.com/davet/${'a'.repeat(43)}`);
  });

  /**
   * There is exactly one owner, set at signup. A second could remove the first,
   * so the role is not on offer - here and in the table's own check constraint.
   */
  it('refuses to invite a second owner', async () => {
    const s = await stubs();
    s.resolveMembership!.mockResolvedValue(owner);

    const response = await postInvite(deps(), await bearer(), {
      eposta: 'biri@buro.av.tr',
      rol: 'owner',
    });

    expect(response.status).toBe(400);
    expect(s.inviteMember!).not.toHaveBeenCalled();
  });

  /** Membership decides who may approve mail sent under the firm's name. */
  it('refuses a lawyer, since only the owner manages the firm', async () => {
    const s = await stubs();
    s.resolveMembership!.mockResolvedValue(lawyer);

    await expect(
      postInvite(deps(), await bearer(), { eposta: 'x@y.tr', rol: 'assistant' }),
    ).rejects.toThrow();
    expect(s.inviteMember!).not.toHaveBeenCalled();
  });

  it('refuses something that is not an address', async () => {
    const s = await stubs();
    s.resolveMembership!.mockResolvedValue(owner);

    expect((await postInvite(deps(), await bearer(), { eposta: 'not-an-email', rol: 'lawyer' })).status)
      .toBe(400);
  });

  /**
   * The seat ceiling is a database trigger, so its refusal arrives wrapped by
   * drizzle and the sentence is on the error underneath. Matching only
   * `.message` would surface a plan limit as a 500.
   */
  it('reports a full firm as a conflict, with the reason and what to do', async () => {
    const s = await stubs();
    s.resolveMembership!.mockResolvedValue(owner);
    s.inviteMember!.mockRejectedValue(
      wrapped('Paketinizin kullanıcı sınırına ulaşıldı (2 kişi). Bekleyen davetler de bu sayıya dahildir;'),
    );

    const response = await postInvite(deps(), await bearer(), {
      eposta: 'yeni@buro.av.tr',
      rol: 'assistant',
    });
    const body = JSON.parse(response.body as string);

    expect(response.status).toBe(409);
    expect(body.error).toContain('kullanıcı sınırına ulaşıldı');
    expect(body.eylem).toBe('paket_yukselt');
  });

  it('does not log the address of the person invited', async () => {
    const s = await stubs();
    s.resolveMembership!.mockResolvedValue(owner);
    s.inviteMember!.mockResolvedValue({
      id: 'inv-1',
      email: 'asistan@buro.av.tr',
      role: 'assistant',
      expiresAt: new Date(),
      token: 'b'.repeat(43),
    });
    const logged: Record<string, unknown>[] = [];

    await postInvite(deps({ log: (e) => logged.push(e) }), await bearer(), {
      eposta: 'asistan@buro.av.tr',
      rol: 'assistant',
    });

    expect(JSON.stringify(logged)).not.toContain('asistan@');
  });
});

describe('the member list', () => {
  it('reports seats, counting invitations that are still outstanding', async () => {
    const s = await stubs();
    s.resolveMembership!.mockResolvedValue(owner);
    s.listMembers!.mockResolvedValue({
      members: [{ userId: 'u-owner', email: 'sahip@buro.av.tr', role: 'owner', joinedAt: new Date() }],
      invitations: [],
      seats: { limit: 2, used: 1 },
    });

    const body = JSON.parse((await getMembers(deps(), await bearer())).body as string);

    expect(body.koltuklar).toMatchObject({ sinir: 2, kullanilan: 1, kalan: 1 });
  });

  /** Null is negotiated, not infinite: Partner's seat count is a conversation. */
  it('reports a negotiated seat count as negotiated rather than as a number', async () => {
    const s = await stubs();
    s.resolveMembership!.mockResolvedValue(owner);
    s.listMembers!.mockResolvedValue({
      members: [],
      invitations: [],
      seats: { limit: null, used: 12 },
    });

    const body = JSON.parse((await getMembers(deps(), await bearer())).body as string);

    expect(body.koltuklar.sinir).toBeNull();
    expect(body.koltuklar.kalan).toBeNull();
    expect(body.koltuklar.notTr).toContain('görüşmeyle');
  });

  /**
   * An owner who invited somebody last month and sees nothing concludes the
   * invitation was never sent. Seeing it expired tells them what to do instead.
   */
  it('shows an expired invitation rather than hiding it', async () => {
    const s = await stubs();
    s.resolveMembership!.mockResolvedValue(owner);
    s.listMembers!.mockResolvedValue({
      members: [],
      seats: { limit: 6, used: 1 },
      invitations: [{
        id: 'inv-old',
        email: 'gec@buro.av.tr',
        role: 'assistant',
        invitedByEmail: 'sahip@buro.av.tr',
        createdAt: new Date('2026-08-01'),
        expiresAt: new Date('2026-08-08'),
        expired: true,
      }],
    });

    const body = JSON.parse((await getMembers(deps(), await bearer())).body as string);

    expect(body.bekleyenDavetler[0].suresiDoldu).toBe(true);
  });
});

describe('accepting an invitation', () => {
  it('joins the firm', async () => {
    const s = await stubs();
    s.acceptInvitation!.mockResolvedValue({ orgId: ORG, userId: 'u-new', role: 'assistant' });

    const response = await postAcceptInvitation(deps(), await bearer(), {
      davetKodu: 'c'.repeat(43),
    });

    expect(response.status).toBe(200);
    expect(JSON.parse(response.body as string).rol).toBe('assistant');
  });

  /**
   * What is left of the binding, now that there is no address to bind to.
   *
   * The link used to be worthless without the mailbox it was sent to. Since
   * 2026-09-25 the invitee has no address on file, so what stands in its place
   * is that redeeming a link requires an account of one's own: the token names
   * nobody, and `app.accept_invitation` refuses a user id that does not exist.
   * The link is still single-use, still expires in seven days, and can still be
   * withdrawn from the panel.
   */
  it('refuses a link redeemed by nobody', async () => {
    const s = await stubs();
    s.acceptInvitation!.mockRejectedValue(new Error('unknown user'));

    const response = await postAcceptInvitation(deps(), await bearer(), {
      davetKodu: 'd'.repeat(43),
    });

    expect(response.status).toBe(401);
    expect(JSON.parse(response.body as string).error).toContain('hesap');
  });

  it('tells the holder of an expired link what to do about it', async () => {
    const s = await stubs();
    s.acceptInvitation!.mockRejectedValue(new Error('invitation expired'));

    const response = await postAcceptInvitation(deps(), await bearer(), {
      davetKodu: 'e'.repeat(43),
    });

    expect(response.status).toBe(410);
    expect(JSON.parse(response.body as string).error).toContain('yeni bir davet');
  });

  it('reports a link already used as a conflict rather than a failure', async () => {
    const s = await stubs();
    s.acceptInvitation!.mockRejectedValue(new Error('invitation already accepted'));

    expect((await postAcceptInvitation(deps(), await bearer(), { davetKodu: 'f'.repeat(43) })).status)
      .toBe(409);
  });

  /**
   * The database's refusal arrives wrapped: Drizzle throws "Failed query: ..."
   * with the PostgreSQL error on `cause`. Matching the wrapper's text found
   * nothing, so every refusal reached the person as a 500 until 2026-10-06.
   */
  it('reads the refusal from under the query wrapper', async () => {
    const s = await stubs();
    const fromPostgres = Object.assign(new Error('invitation revoked'), { code: '28000' });
    s.acceptInvitation!.mockRejectedValue(
      new Error('Failed query: select * from app.accept_invitation($1, $2)', { cause: fromPostgres }),
    );

    const response = await postAcceptInvitation(deps(), await bearer(), { davetKodu: 'r'.repeat(43) });

    expect(response.status).toBe(410);
    expect(JSON.parse(response.body as string).error).toContain('iptal');
  });

  /** One firm per person (20261006110000): somebody already in a firm is told how to join. */
  it('refuses somebody who already belongs to a firm, and says what to do', async () => {
    const s = await stubs();
    const fromPostgres = Object.assign(new Error('user already belongs to a firm'), { code: '23505' });
    s.acceptInvitation!.mockRejectedValue(new Error('Failed query', { cause: fromPostgres }));

    const response = await postAcceptInvitation(deps(), await bearer(), { davetKodu: 'b'.repeat(43) });

    expect(response.status).toBe(409);
    expect(JSON.parse(response.body as string).error).toContain('yeni bir giriş adıyla');
  });

  it('refuses a caller with no token', async () => {
    await expect(
      postAcceptInvitation(deps(), undefined, { davetKodu: 'g'.repeat(43) }),
    ).rejects.toThrow();
  });

  it('refuses a code too short to be one', async () => {
    const s = await stubs();

    expect((await postAcceptInvitation(deps(), await bearer(), { davetKodu: 'kisa' })).status)
      .toBe(400);
    expect(s.acceptInvitation!).not.toHaveBeenCalled();
  });

  /** The accepting path is the one call that runs on the owner connection. */
  it('uses the connection that can see an invitation with no tenant context', async () => {
    const s = await stubs();
    s.acceptInvitation!.mockResolvedValue({ orgId: ORG, userId: 'u-new', role: 'lawyer' });
    const acceptDb = { marker: 'owner' } as unknown as Database;

    await postAcceptInvitation(deps({ acceptDb }), await bearer(), { davetKodu: 'h'.repeat(43) });

    expect(s.acceptInvitation!).toHaveBeenCalledWith(acceptDb, expect.anything());
  });
});

describe('removing somebody', () => {
  it('removes a member', async () => {
    const s = await stubs();
    s.resolveMembership!.mockResolvedValue(owner);
    s.removeMember!.mockResolvedValue(true);

    expect((await deleteMember(deps(), await bearer(), TARGET)).status).toBe(200);
  });

  /**
   * A firm with no owner is one nobody can administer - no mailbox, no domain,
   * no DPA, nobody else invited - while every row still sits there. The rule is a
   * database trigger, because counting owners and then deleting is a race
   * between two owners resigning at once.
   */
  it('surfaces the last-owner refusal as a conflict, in the trigger’s own words', async () => {
    const s = await stubs();
    s.resolveMembership!.mockResolvedValue(owner);
    s.removeMember!.mockRejectedValue(
      wrapped('Büronun tek yöneticisi çıkarılamaz. Önce başka bir üyeyi yönetici yapın.'),
    );

    const response = await deleteMember(deps(), await bearer(), TARGET);

    expect(response.status).toBe(409);
    expect(JSON.parse(response.body as string).error).toContain('Önce başka bir üyeyi');
  });

  it('reports somebody who is not in this firm as not found', async () => {
    const s = await stubs();
    s.resolveMembership!.mockResolvedValue(owner);
    s.removeMember!.mockResolvedValue(false);

    expect((await deleteMember(deps(), await bearer(), TARGET)).status).toBe(404);
  });

  it('surfaces the same refusal on a demotion, which is a removal by another name', async () => {
    const s = await stubs();
    s.resolveMembership!.mockResolvedValue(owner);
    s.changeMemberRole!.mockRejectedValue(
      wrapped('Büronun tek yöneticisi yetkisini bırakamaz. Önce başka bir üyeyi yönetici yapın.'),
    );

    const response = await patchMemberRole(deps(), await bearer(), TARGET, { rol: 'lawyer' });

    expect(response.status).toBe(409);
  });
});

describe('asking about Partner', () => {
  /**
   * Partner is priced by conversation, so this is the mechanism of the tier
   * rather than a form. A firm that reads "contact us" and wants to had nowhere
   * to press.
   */
  it('records the request and answers with both ways to reach us', async () => {
    const s = await stubs();
    s.resolveMembership!.mockResolvedValue(owner);
    s.requestPartnerConversation!.mockResolvedValue('inq-1');

    const response = await postPartnerInquiry(deps(), await bearer(), {
      mesaj: 'On beş avukatız, kendi kaynaklarımızı da ekletmek istiyoruz.',
      tahminiKullanici: 15,
    });
    const body = JSON.parse(response.body as string);

    expect(response.status).toBe(201);
    expect(body.iletisim.eposta).toBe('infomevzudar@gmail.com');
    expect(body.iletisim.instagram).toContain('instagram.com/infomevzudar');
  });

  /**
   * On the request connection, not the owner one: `app.raise_partner_inquiry`
   * compares the ids it is given with the session's own only when it can tell
   * the call is a request (20261006100000).
   */
  it('raises the inquiry on the request connection, for the caller and their firm', async () => {
    const s = await stubs();
    s.resolveMembership!.mockResolvedValue(owner);
    s.requestPartnerConversation!.mockResolvedValue('inq-db');
    const db = { marker: 'mr_app' } as unknown as Database;
    const acceptDb = { marker: 'owner' } as unknown as Database;

    await postPartnerInquiry(deps({ db, acceptDb }), await bearer(), {});

    expect(s.requestPartnerConversation).toHaveBeenCalledWith(db, owner.orgId, owner.userId, expect.anything());
  });

  it('offers one channel when only one is configured', async () => {
    const s = await stubs();
    s.resolveMembership!.mockResolvedValue(owner);
    s.requestPartnerConversation!.mockResolvedValue('inq-2');

    const body = JSON.parse(
      (await postPartnerInquiry(
        deps({ contact: { email: 'infomevzudar@gmail.com' } }),
        await bearer(),
        {},
      )).body as string,
    );

    expect(body.iletisim).toEqual({ eposta: 'infomevzudar@gmail.com' });
  });

  /** The message is the firm's own words about itself. */
  it('logs the request without the message', async () => {
    const s = await stubs();
    s.resolveMembership!.mockResolvedValue(owner);
    s.requestPartnerConversation!.mockResolvedValue('inq-3');
    const logged: Record<string, unknown>[] = [];

    await postPartnerInquiry(deps({ log: (e) => logged.push(e) }), await bearer(), {
      mesaj: 'Gizli bir şey yazdım',
      tahminiKullanici: 15,
    });

    const line = JSON.stringify(logged);
    expect(line).not.toContain('Gizli');
    expect(logged[0]).toMatchObject({ event: 'partner_inquiry_raised', expectedSeats: 15 });
  });

  /** No phone number is kept (2026-09-13); one sent anyway is refused, not stored. */
  it('refuses a phone number rather than storing it', async () => {
    const s = await stubs();
    s.resolveMembership!.mockResolvedValue(owner);

    const response = await postPartnerInquiry(deps(), await bearer(), { telefon: '+90 555 000 00 00' });

    expect(response.status).toBe(400);
    expect(s.requestPartnerConversation).not.toHaveBeenCalled();
  });

  it('refuses a lawyer, since entering a commercial conversation is the owner’s', async () => {
    const s = await stubs();
    s.resolveMembership!.mockResolvedValue(lawyer);

    await expect(postPartnerInquiry(deps(), await bearer(), {})).rejects.toThrow();
  });
});
