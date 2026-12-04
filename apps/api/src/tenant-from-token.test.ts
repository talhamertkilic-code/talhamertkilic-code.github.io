import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AuthProvider } from '@mr/core';
import type { Database } from '@mr/db';
import { postClient, getClients, deleteClient } from './client-routes.js';
import { getDraftInbox, postApproveDraft } from './draft-routes.js';
import { getMembers } from './member-routes.js';

/**
 * Which firm a request acts on is decided by the token, never by the request.
 *
 * Two steps make that true and both have to hold: the provider says who the
 * caller is, and the database says which firm they belong to. Reading a tenant
 * from a claim would let the client pick it; reading one from a body or a query
 * string would let anyone pick it.
 *
 * Every handler does this correctly today - they all pass `user.orgId` down.
 * That is a property of code somebody could change in one line while adding a
 * feature, and nothing about the change would look wrong: a handler that takes
 * `body.orgId` reads perfectly naturally, compiles, passes its own unit test,
 * and hands one firm another firm's client list.
 *
 * So the request here carries a different firm's id in every field a careless
 * handler might reach for, and the assertion is that none of it is used.
 */

vi.mock('@mr/db', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    resolveMembership: vi.fn(),
    addClient: vi.fn(),
    listClients: vi.fn(),
    removeClient: vi.fn(),
    listDrafts: vi.fn(),
    approveDraft: vi.fn(),
    listMembers: vi.fn(),
  };
});

type Mock = ReturnType<typeof vi.fn>;

async function stubs(): Promise<Record<string, Mock>> {
  return (await import('@mr/db')) as unknown as Record<string, Mock>;
}

/** The firm the caller actually belongs to. */
const MINE = '11111111-1111-4111-8111-111111111111';
/** The firm the request claims, in every field it can. */
const THEIRS = '22222222-2222-4222-8222-222222222222';
const USER = '33333333-3333-4333-8333-333333333333';
const DRAFT = '44444444-4444-4444-8444-444444444444';

function providerSaying(extra: Record<string, unknown> = {}): AuthProvider {
  return {
    name: 'test',
    verify: async () => ({
      subject: 'auth-subject',
      email: 'avukat@buro.example',
      expiresAt: new Date(Date.now() + 3_600_000),
      ...extra,
    }),
  };
}

interface Deps {
  db: Database;
  auth: AuthProvider;
  log: () => void;
}

const deps: Deps = { db: {} as Database, auth: providerSaying(), log: () => {} };

/** Everything a handler might mistake for a tenant, all naming the wrong firm. */
const hostile = {
  orgId: THEIRS,
  org_id: THEIRS,
  buroId: THEIRS,
  organizationId: THEIRS,
  tenantId: THEIRS,
};

beforeEach(async () => {
  vi.clearAllMocks();
  const s = await stubs();
  s['resolveMembership']?.mockResolvedValue({
    orgId: MINE,
    userId: USER,
    email: 'avukat@buro.example',
    role: 'owner', planKey: 'buro', subscriptionStatus: 'active', periodEnd: null, subscriptionLive: true, });
  s['addClient']?.mockResolvedValue({ id: 'c-1', email: 'x@y.test' });
  s['listClients']?.mockResolvedValue({ clients: [], total: 0 });
  s['removeClient']?.mockResolvedValue({ removed: true });
  s['listDrafts']?.mockResolvedValue({ drafts: [], total: 0 });
  s['approveDraft']?.mockResolvedValue({
    draftId: DRAFT,
    approvedRecipientCount: 0,
    queuedItems: 0,
    clientDeliveryEnabled: true,
    isCritical: false,
  });
  s['listMembers']?.mockResolvedValue({ members: [], invitations: [], seats: {} });
});

/** The tenant every one of these was called with. */
function tenantOf(mock: Mock | undefined): unknown {
  return mock?.mock.calls[0]?.[1];
}

describe('the token decides the firm, not the request', () => {
  it('adds a client to the caller’s firm, whatever the body claims', async () => {
    const s = await stubs();

    await postClient(deps as never, 'Bearer t', {
      ...hostile,
      eposta: 'yeni@probe.test',
      segmentler: ['investor'],
      onayKaynagi: 'web_form',
    });

    expect(tenantOf(s['addClient'])).toBe(MINE);
  });

  it('lists the caller’s clients, whatever the query string claims', async () => {
    const s = await stubs();

    await getClients(deps as never, 'Bearer t', new URLSearchParams({ orgId: THEIRS, org_id: THEIRS }));

    expect(tenantOf(s['listClients'])).toBe(MINE);
  });

  it('deletes within the caller’s firm', async () => {
    const s = await stubs();

    await deleteClient(deps as never, 'Bearer t', '55555555-5555-4555-8555-555555555555');

    expect(tenantOf(s['removeClient'])).toBe(MINE);
  });

  it('reads the caller’s draft inbox', async () => {
    const s = await stubs();

    await getDraftInbox(deps as never, 'Bearer t', new URLSearchParams({ orgId: THEIRS }));

    expect(tenantOf(s['listDrafts'])).toBe(MINE);
  });

  /**
   * The one where getting it wrong sends somebody else's client an email over a
   * lawyer's name.
   */
  it('approves within the caller’s firm', async () => {
    const s = await stubs();

    await postApproveDraft(deps as never, 'Bearer t', DRAFT, { ...hostile, alicilar: [] });

    expect(tenantOf(s['approveDraft'])).toBe(MINE);
  });

  it('lists the caller’s colleagues', async () => {
    const s = await stubs();

    await getMembers(deps as never, 'Bearer t');

    expect(tenantOf(s['listMembers'])).toBe(MINE);
  });

  /**
   * And the step underneath all of it: the firm comes from the database's answer
   * about this subject, not from anything the token itself asserts. A token that
   * carries its own org claim must not be believed.
   */
  it('resolves the firm from the subject rather than from the token’s claims', async () => {
    const s = await stubs();
    // A token asserting its own firm, which must count for nothing.
    const claiming = providerSaying({ orgId: THEIRS, org_id: THEIRS });

    await getMembers({ ...deps, auth: claiming } as never, 'Bearer t');

    expect(s['resolveMembership']).toHaveBeenCalledWith({}, 'auth-subject');
    expect(tenantOf(s['listMembers'])).toBe(MINE);
  });
});
