import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AuthProvider } from '@mr/core';
import type { Database } from '@mr/db';
import { getClients, patchClient, postClient, postClientImport } from './client-routes.js';
import { getDraftInbox, patchDraft, postApproveDraft, postDraftRecipient } from './draft-routes.js';
import { createDsrRequest } from './dsr-routes.js';

/**
 * Malformed input is the caller's mistake, and is answered as one.
 *
 * Found in the 2026-09-13 security review: these handlers read their input with
 * casts and `typeof` checks, and malformed values fell through to the database -
 * `?adet=abc` became `limit NaN`, a non-UUID recipient id an invalid cast, a
 * string body a TypeError - and came back as a 500 with an error log line. Each
 * case here is refused with a 400 before anything reaches the database, which
 * the untouched stubs prove.
 */

vi.mock('@mr/db', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    resolveMembership: vi.fn(),
    listDrafts: vi.fn(),
    editDraft: vi.fn(),
    approveDraft: vi.fn(),
    changeDraftRecipient: vi.fn(),
    listClients: vi.fn(),
    addClient: vi.fn(),
    importClients: vi.fn(),
    updateClient: vi.fn(),
    recordDsrRequest: vi.fn(),
  };
});

type Mock = ReturnType<typeof vi.fn>;
const stubs = async () => (await import('@mr/db')) as unknown as Record<string, Mock>;

const DRAFT = '44444444-4444-4444-8444-444444444444';
const CLIENT = '55555555-5555-4555-8555-555555555555';

const auth: AuthProvider = {
  name: 'test',
  verify: async () => ({ subject: '22222222-2222-4222-8222-222222222222', username: 'avukat', expiresAt: new Date(Date.now() + 3_600_000), issuedAt: new Date() }),
};
const deps = { db: {} as Database, auth, log: () => {} };
const bearer = 'Bearer t';

beforeEach(async () => {
  vi.clearAllMocks();
  const s = await stubs();
  s['resolveMembership']?.mockResolvedValue({
    orgId: '11111111-1111-4111-8111-111111111111',
    userId: '33333333-3333-4333-8333-333333333333',
    email: 'avukat@buro.example',
    role: 'owner', planKey: 'buro', subscriptionStatus: 'active', periodEnd: null, subscriptionLive: true, pendingLegal: [], passwordUpdatedAt: new Date(0), });
});

async function status(response: Promise<{ status: number; body: string }>) {
  const r = await response;
  return { status: r.status, error: (JSON.parse(r.body) as { error?: string }).error ?? '' };
}

describe('paging parameters', () => {
  it('refuses a page size that is not a number, before the database', async () => {
    const s = await stubs();
    const out = await status(getDraftInbox(deps, bearer, new URLSearchParams({ adet: 'abc' })));
    expect(out.status).toBe(400);
    expect(out.error).toContain('adet');
    expect(s['listDrafts']).not.toHaveBeenCalled();
  });

  it('refuses a negative offset and an oversized search', async () => {
    const s = await stubs();
    expect((await status(getClients(deps, bearer, new URLSearchParams({ atla: '-1' })))).status).toBe(400);
    expect((await status(getClients(deps, bearer, new URLSearchParams({ ara: 'x'.repeat(201) })))).status).toBe(400);
    expect(s['listClients']).not.toHaveBeenCalled();
  });
});

describe('draft bodies', () => {
  it('refuses recipient ids that are not UUIDs', async () => {
    const s = await stubs();
    const out = await status(postApproveDraft(deps, bearer, DRAFT, { alicilar: ["1' or '1'='1"] }));
    expect(out.status).toBe(400);
    expect(s['approveDraft']).not.toHaveBeenCalled();
  });

  it('still says what the approval needs when the list is missing', async () => {
    const out = await status(postApproveDraft(deps, bearer, DRAFT, {}));
    expect(out.status).toBe(400);
    expect(out.error).toContain('alicilar');
  });

  it('refuses a recipient change naming something other than a client id', async () => {
    const s = await stubs();
    const out = await status(postDraftRecipient(deps, bearer, DRAFT, { muvekkilId: 'herkes', islem: 'ekle' }));
    expect(out.status).toBe(400);
    expect(s['changeDraftRecipient']).not.toHaveBeenCalled();
  });

  it('refuses an empty text and an oversized subject', async () => {
    const s = await stubs();
    expect((await status(patchDraft(deps, bearer, DRAFT, { bodyTr: '   ' }))).status).toBe(400);
    expect((await status(patchDraft(deps, bearer, DRAFT, { bodyTr: 'metin', subjectTr: 'k'.repeat(501) }))).status).toBe(400);
    expect(s['editDraft']).not.toHaveBeenCalled();
  });
});

describe('client bodies', () => {
  it('refuses topics that are not text', async () => {
    const s = await stubs();
    const out = await status(
      postClient(deps, bearer, {
        eposta: 'muvekkil@example.com',
        segmentler: ['investor'],
        onayKaynagi: 'written',
        konular: [{ $ne: null }],
      }),
    );
    expect(out.status).toBe(400);
    expect(s['addClient']).not.toHaveBeenCalled();
  });

  it('answers a body that is not an object with a 400, not a TypeError', async () => {
    const s = await stubs();
    expect((await status(patchClient(deps, bearer, CLIENT, 'eposta'))).status).toBe(400);
    expect(s['updateClient']).not.toHaveBeenCalled();
  });
});

describe('client list imports', () => {
  const body = (extra: Record<string, unknown> = {}) => ({
    satirlar: [{ eposta: 'muvekkil@example.com', segmentler: ['investor'], lisanslar: ['bank'] }],
    onayKaynagi: 'existing_client',
    beyan: true,
    ...extra,
  });

  it('refuses an import without the declaration, before anything is looked up', async () => {
    const s = await stubs();
    const { beyan: _omitted, ...withoutDeclaration } = body();
    expect((await status(postClientImport(deps, bearer, async () => withoutDeclaration))).status).toBe(400);
    expect((await status(postClientImport(deps, bearer, async () => body({ beyan: 'evet' })))).status).toBe(400);
    expect(s['importClients']).not.toHaveBeenCalled();
  });

  it('refuses an empty list and one longer than a single import takes', async () => {
    const s = await stubs();
    expect((await status(postClientImport(deps, bearer, async () => body({ satirlar: [] })))).status).toBe(400);
    const tooMany = Array.from({ length: 2_001 }, (_, i) => ({ eposta: `m${i}@example.com`, segmentler: ['investor'] }));
    expect((await status(postClientImport(deps, bearer, async () => body({ satirlar: tooMany })))).status).toBe(400);
    expect(s['importClients']).not.toHaveBeenCalled();
  });

  it('passes a preview through as a dry run, with the rows as they were sent', async () => {
    const s = await stubs();
    s['importClients']?.mockResolvedValue({
      dryRun: true, rows: [{ row: 1, email: 'muvekkil@example.com', outcome: 'add' }],
      added: 1, updated: 0, skipped: 0, limit: 50, inUse: 3, overLimitBy: 0,
    });
    const out = await status(postClientImport(deps, bearer, async () => body({ onizleme: true })));
    expect(out.status).toBe(200);
    expect(s['importClients']).toHaveBeenCalledWith(
      expect.anything(),
      '11111111-1111-4111-8111-111111111111',
      expect.objectContaining({
        dryRun: true,
        updateExisting: false,
        consentSource: 'existing_client',
        rows: [expect.objectContaining({ email: 'muvekkil@example.com', segments: ['investor'], licenses: ['bank'] })],
      }),
    );
  });
});

describe('KVKK requests', () => {
  it('refuses a null body and an address that is not one', async () => {
    const s = await stubs();
    expect((await status(createDsrRequest(deps, bearer, null))).status).toBe(400);
    expect((await status(createDsrRequest(deps, bearer, { type: 'access', subjectEmail: 'adres-degil' }))).status).toBe(400);
    expect(s['recordDsrRequest']).not.toHaveBeenCalled();
  });
});
