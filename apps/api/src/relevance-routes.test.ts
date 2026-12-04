import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ForbiddenError, type AuthProvider } from '@mr/core';
import type { Database } from '@mr/db';
import { getDraftInbox, postDiscardDraft } from './draft-routes.js';
import { getRelevance, patchRelevanceRule, postRelevanceDecision } from './relevance-routes.js';

/**
 * Why a draft was closed, and what the firm decided about the pattern.
 *
 * The database side - the suggestion, the trigger, the critical exception - is
 * proven in `relevance.live.test.ts`. What is proven here is the edge: which
 * reasons need words, who may change what the lawyers are told about, and that
 * nothing malformed reaches the database.
 */

vi.mock('@mr/db', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    resolveMembership: vi.fn(),
    listDrafts: vi.fn(),
    discardDraft: vi.fn(),
    relevanceSuggestions: vi.fn(),
    listRelevanceRules: vi.fn(),
    decideRelevanceRule: vi.fn(),
    setRelevanceRuleState: vi.fn(),
  };
});

type Mock = ReturnType<typeof vi.fn>;
const stubs = async () => (await import('@mr/db')) as unknown as Record<string, Mock>;

const DRAFT = '44444444-4444-4444-8444-444444444444';
const RULE = '66666666-6666-4666-8666-666666666666';
const SOURCE = '77777777-7777-4777-8777-777777777777';

const auth: AuthProvider = {
  name: 'test',
  verify: async () => ({ subject: '22222222-2222-4222-8222-222222222222', username: 'avukat', expiresAt: new Date(Date.now() + 3_600_000), issuedAt: new Date() }),
};
const deps = { db: {} as Database, auth, log: () => {} };
const bearer = 'Bearer t';

async function asRole(role: 'owner' | 'lawyer' | 'assistant') {
  const s = await stubs();
  s['resolveMembership']?.mockResolvedValue({
    orgId: '11111111-1111-4111-8111-111111111111',
    userId: '33333333-3333-4333-8333-333333333333',
    email: 'avukat@buro.example',
    role,
    planKey: 'buro',
    subscriptionStatus: 'active',
    periodEnd: null,
    subscriptionLive: true, pendingLegal: [], passwordUpdatedAt: new Date(0),
  });
}

beforeEach(async () => {
  vi.clearAllMocks();
  await asRole('lawyer');
  const s = await stubs();
  s['discardDraft']?.mockResolvedValue({ discarded: true });
  s['relevanceSuggestions']?.mockResolvedValue([]);
  s['listRelevanceRules']?.mockResolvedValue([]);
  s['decideRelevanceRule']?.mockResolvedValue({ ruleId: RULE, reprioritised: 3 });
  s['setRelevanceRuleState']?.mockResolvedValue({ found: true, reprioritised: 2 });
  s['listDrafts']?.mockResolvedValue({ drafts: [], nextCursor: null, pendingTotal: 4, lowPriorityPending: 7 });
});

async function read(response: Promise<{ status: number; body: string }>) {
  const r = await response;
  return { status: r.status, body: JSON.parse(r.body) as Record<string, unknown> };
}

describe('closing a draft with a reason', () => {
  it('takes a listed reason on its own, and records it as the reason', async () => {
    const s = await stubs();
    const out = await read(postDiscardDraft(deps, bearer, DRAFT, { neden: 'konu_ilgisiz' }));
    expect(out.status).toBe(200);
    expect(s['discardDraft']).toHaveBeenCalledWith(expect.anything(), expect.any(String), expect.objectContaining({
      draftId: DRAFT,
      category: 'not_relevant_topic',
      reason: 'Konumuz değil',
    }));
  });

  it('keeps the lawyer’s own words when there are any', async () => {
    const s = await stubs();
    await read(postDiscardDraft(deps, bearer, DRAFT, { neden: 'ozet_hatali', gerekce: 'Yürürlük tarihi yanlış.' }));
    expect(s['discardDraft']).toHaveBeenCalledWith(expect.anything(), expect.any(String), expect.objectContaining({
      category: 'summary_wrong',
      reason: 'Yürürlük tarihi yanlış.',
    }));
  });

  it('asks for words when the reason is "other" or missing', async () => {
    const s = await stubs();
    const other = await read(postDiscardDraft(deps, bearer, DRAFT, { neden: 'diger' }));
    expect(other.status).toBe(400);
    expect(String(other.body['error'])).toContain('Diğer');
    expect((await read(postDiscardDraft(deps, bearer, DRAFT, {}))).status).toBe(400);
    expect(s['discardDraft']).not.toHaveBeenCalled();
  });

  it('still accepts a free-text reason alone, as "other"', async () => {
    const s = await stubs();
    expect((await read(postDiscardDraft(deps, bearer, DRAFT, { gerekce: 'Müvekkilimiz yok bu alanda.' }))).status).toBe(200);
    expect(s['discardDraft']).toHaveBeenCalledWith(expect.anything(), expect.any(String), expect.objectContaining({
      category: 'other',
    }));
  });

  it('refuses a reason outside the list', async () => {
    const s = await stubs();
    expect((await read(postDiscardDraft(deps, bearer, DRAFT, { neden: 'canim_istemedi' }))).status).toBe(400);
    expect(s['discardDraft']).not.toHaveBeenCalled();
  });

  it('answers with the suggestion the discard may have completed', async () => {
    const s = await stubs();
    const suggestion = { kind: 'topic', topic: 'criminal', sourceId: null, sourceNameTr: null, discarded: 3, wouldDemote: 2 };
    s['relevanceSuggestions']?.mockResolvedValue([suggestion]);
    const out = await read(postDiscardDraft(deps, bearer, DRAFT, { neden: 'konu_ilgisiz' }));
    expect(out.body['oneriler']).toEqual([suggestion]);
  });
});

describe('deciding what the inbox moves aside', () => {
  it('is a lawyer’s decision, not an assistant’s', async () => {
    await asRole('assistant');
    const s = await stubs();
    await expect(
      postRelevanceDecision(deps, bearer, { tur: 'konu', konu: 'criminal', karar: 'uygula' }),
    ).rejects.toBeInstanceOf(ForbiddenError);
    await expect(patchRelevanceRule(deps, bearer, RULE, { durum: 'kapali' })).rejects.toBeInstanceOf(ForbiddenError);
    expect(s['decideRelevanceRule']).not.toHaveBeenCalled();
    expect(s['setRelevanceRuleState']).not.toHaveBeenCalled();

    // Reading is open to the whole firm, and says who may decide.
    const out = await read(getRelevance(deps, bearer));
    expect(out.status).toBe(200);
    expect(out.body['karardaYetkili']).toBe(false);
  });

  it('accepts a topic from the closed list and nothing else', async () => {
    const s = await stubs();
    expect((await read(postRelevanceDecision(deps, bearer, { tur: 'konu', konu: 'astroloji', karar: 'uygula' }))).status).toBe(400);
    expect((await read(postRelevanceDecision(deps, bearer, { tur: 'kaynak', kaynakId: 'rg', karar: 'uygula' }))).status).toBe(400);
    expect((await read(postRelevanceDecision(deps, bearer, { tur: 'kisi', karar: 'uygula' }))).status).toBe(400);
    expect(s['decideRelevanceRule']).not.toHaveBeenCalled();

    const out = await read(postRelevanceDecision(deps, bearer, { tur: 'konu', konu: 'criminal', karar: 'uygula' }));
    expect(out.status).toBe(200);
    expect(s['decideRelevanceRule']).toHaveBeenCalledWith(expect.anything(), expect.any(String), expect.objectContaining({
      kind: 'topic',
      topic: 'criminal',
      state: 'active',
    }));
    expect(String(out.body['notTr'])).toContain('3 bekleyen taslak düşük önceliğe alındı');
  });

  it('records a declined suggestion as declined', async () => {
    const s = await stubs();
    await read(postRelevanceDecision(deps, bearer, { tur: 'kaynak', kaynakId: SOURCE, karar: 'reddet' }));
    expect(s['decideRelevanceRule']).toHaveBeenCalledWith(expect.anything(), expect.any(String), expect.objectContaining({
      kind: 'source',
      sourceId: SOURCE,
      state: 'declined',
    }));
  });

  it('switches a rule off, and says when there is no such rule', async () => {
    const s = await stubs();
    const out = await read(patchRelevanceRule(deps, bearer, RULE, { durum: 'kapali' }));
    expect(out.status).toBe(200);
    expect(s['setRelevanceRuleState']).toHaveBeenCalledWith(expect.anything(), expect.any(String), expect.objectContaining({
      ruleId: RULE,
      state: 'declined',
    }));
    expect((await read(patchRelevanceRule(deps, bearer, RULE, { durum: 'belki' }))).status).toBe(400);

    s['setRelevanceRuleState']?.mockResolvedValue({ found: false, reprioritised: 0 });
    expect((await read(patchRelevanceRule(deps, bearer, RULE, { durum: 'acik' }))).status).toBe(404);
  });
});

describe('the low-priority tab', () => {
  it('filters by priority and counts the demoted separately', async () => {
    const s = await stubs();
    const out = await read(getDraftInbox(deps, bearer, new URLSearchParams({ oncelik: 'dusuk' })));
    expect(out.status).toBe(200);
    expect(s['listDrafts']).toHaveBeenCalledWith(expect.anything(), expect.any(String), expect.objectContaining({ priority: 'low' }));
    expect(out.body['bekleyen']).toBe(4);
    expect(out.body['dusukOncelikBekleyen']).toBe(7);

    expect((await read(getDraftInbox(deps, bearer, new URLSearchParams({ oncelik: 'gizli' })))).status).toBe(400);
  });
});
