import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createPasswordAuthProvider, issueAccessToken } from '@mr/core';
import type { Database } from '@mr/db';
import { createLegalRoutes, type LegalDeps } from './legal-routes.js';

/**
 * The texts, and the register of who accepted them.
 *
 * What makes this evidence rather than a log is the fingerprint: the server
 * hashes the text it served and stores that, so "which text did this firm agree
 * to?" has an answer that survives the document being edited afterwards.
 *
 * Which is why the one test that matters most here is the negative: a digest
 * sent by the browser is not believed. A hash the client chooses proves
 * nothing, and an endpoint that stored it would be producing evidence to the
 * client's specification.
 */

vi.mock('@mr/db', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    resolveMembership: vi.fn(),
    currentLegalVersion: vi.fn(async () => '2026-09-25'),
    acceptLegalDocument: vi.fn(async () => new Date('2026-09-25T10:00:00Z')),
    listLegalAcceptances: vi.fn(async () => []),
  };
});

type Mock = ReturnType<typeof vi.fn>;
async function stubs(): Promise<Record<string, Mock>> {
  return (await import('@mr/db')) as unknown as Record<string, Mock>;
}

const SECRET = 'a-long-enough-secret-for-the-legal-route-tests-0123456789';
const USER = '33333333-3333-4333-8333-333333333333';
const ORG = '11111111-1111-4111-8111-111111111111';

function deps(): LegalDeps {
  return {
    db: {} as Database,
    auth: createPasswordAuthProvider({ secret: SECRET }),
    publicBaseUrl: 'https://mevzudar.test',
  };
}

function member(pending: string[] = []) {
  return {
    userId: USER,
    orgId: ORG,
    role: 'owner' as const,
    username: 'avukat',
    planKey: 'buro',
    subscriptionStatus: 'active',
    periodEnd: null,
    subscriptionLive: true,
    pendingLegal: pending, passwordUpdatedAt: new Date(0),
  };
}

async function bearer(): Promise<string> {
  const { token } = await issueAccessToken({ userId: USER, username: 'avukat' }, { secret: SECRET });
  return `Bearer ${token}`;
}

function body(response: { body: string }): Record<string, unknown> {
  return JSON.parse(response.body) as Record<string, unknown>;
}

const routes = createLegalRoutes(deps());

beforeEach(() => vi.clearAllMocks());

describe('the texts', () => {
  it('serves all three, with a version and a digest', async () => {
    const payload = body(await routes.getDocuments());
    const documents = payload['metinler'] as Record<string, string>[];

    expect(documents.map((d) => d['belge'])).toEqual([
      'kvkk_aydinlatma',
      'kullanim_kosullari',
      'veri_isleme_sozlesmesi',
    ]);
    for (const document of documents) {
      expect(document['surum'], String(document['belge'])).toBe('2026-09-25');
      expect(document['ozet'], String(document['belge'])).toMatch(/^[0-9a-f]{64}$/);
      expect(String(document['metin']).length, String(document['belge'])).toBeGreaterThan(400);
    }
  });

  /**
   * Unauthenticated: the consent dialog is shown to somebody who has just
   * registered and accepted nothing, and a legal notice behind a login is a
   * notice nobody was given.
   */
  it('needs no token', async () => {
    expect((await routes.getDocuments()).status).toBe(200);
  });

  /** The published page and the served text have to be the same document. */
  it('points at where each text is published', async () => {
    const documents = body(await routes.getDocuments())['metinler'] as Record<string, string>[];
    expect(documents[0]?.['adres']).toBe('https://mevzudar.test/yasal/kvkk-aydinlatma');
  });

  /**
   * The KVKK notice has to describe what is actually held. Since 2026-09-25
   * that is a username and two hashes, and the text saying otherwise would be
   * the notice being wrong rather than merely stale.
   */
  it('says what the product actually holds', async () => {
    const documents = body(await routes.getDocuments())['metinler'] as Record<string, string>[];
    const kvkk = String(documents.find((d) => d['belge'] === 'kvkk_aydinlatma')?.['metin']);

    expect(kvkk).toContain('Giriş adı');
    expect(kvkk).toMatch(/kurtarma kodu/i);
    expect(kvkk).toMatch(/e-posta adresinizi.*tutmay/is);
  });

  /**
   * The DPA is where the firm is told that unsubscribing erases the client -
   * because it is the firm, not us, that has to be able to explain that to a
   * client afterwards.
   */
  it('tells the firm that an unsubscribe erases the client', async () => {
    const documents = body(await routes.getDocuments())['metinler'] as Record<string, string>[];
    const dpa = String(documents.find((d) => d['belge'] === 'veri_isleme_sozlesmesi')?.['metin']);

    expect(dpa).toMatch(/kişisel verisi sistemden silinir/i);
    expect(dpa).toMatch(/6563/);
  });
});

describe('accepting', () => {
  it('records the acceptance against the firm and the person', async () => {
    const s = await stubs();
    s['resolveMembership']?.mockResolvedValue(member(['kvkk_aydinlatma']));
    const documents = body(await routes.getDocuments())['metinler'] as Record<string, string>[];
    const kvkk = documents[0];

    const response = await routes.postAccept(await bearer(), {
      belge: 'kvkk_aydinlatma',
      surum: '2026-09-25',
      ozet: kvkk?.['ozet'],
    });

    expect(response.status).toBe(200);
    expect(s['acceptLegalDocument']?.mock.calls[0]?.[2]).toMatchObject({
      userId: USER,
      document: 'kvkk_aydinlatma',
      documentSha256: kvkk?.['ozet'],
    });
  });

  /**
   * A digest the client chooses is not evidence of anything. If it disagrees
   * with the server's, the person accepted something other than what would be
   * recorded, and the honest answer is to refuse.
   */
  it('refuses an acceptance of a text that is not the one we served', async () => {
    const s = await stubs();
    s['resolveMembership']?.mockResolvedValue(member(['kvkk_aydinlatma']));

    const response = await routes.postAccept(await bearer(), {
      belge: 'kvkk_aydinlatma',
      surum: '2026-09-25',
      ozet: 'f'.repeat(64),
    });

    expect(response.status).toBe(409);
    expect(s['acceptLegalDocument']).not.toHaveBeenCalled();
  });

  /** Reachable while the gate is still closed: this is the gate's exit. */
  it('is allowed through while the texts are still outstanding', async () => {
    const s = await stubs();
    s['resolveMembership']?.mockResolvedValue(member(['kvkk_aydinlatma', 'kullanim_kosullari']));
    const documents = body(await routes.getDocuments())['metinler'] as Record<string, string>[];

    const response = await routes.postAccept(await bearer(), {
      belge: 'kullanim_kosullari',
      surum: '2026-09-25',
      ozet: documents[1]?.['ozet'],
    });

    expect(response.status).toBe(200);
  });

  it('refuses an unauthenticated caller', async () => {
    await expect(routes.postAccept(undefined, {})).rejects.toThrow();
  });

  it('refuses a document it does not know', async () => {
    const s = await stubs();
    s['resolveMembership']?.mockResolvedValue(member());

    const response = await routes.postAccept(await bearer(), {
      belge: 'baska_bir_metin',
      surum: '2026-09-25',
      ozet: 'a'.repeat(64),
    });

    expect(response.status).toBe(400);
    expect(s['acceptLegalDocument']).not.toHaveBeenCalled();
  });

  it('says the DPA opened client records, because that is what changed', async () => {
    const s = await stubs();
    s['resolveMembership']?.mockResolvedValue(member());
    const documents = body(await routes.getDocuments())['metinler'] as Record<string, string>[];

    const response = await routes.postAccept(await bearer(), {
      belge: 'veri_isleme_sozlesmesi',
      surum: '2026-09-25',
      ozet: documents[2]?.['ozet'],
    });

    expect(String(body(response)['notTr'])).toContain('müvekkil');
  });
});

describe('the register', () => {
  it('lists every acceptance with its version and digest', async () => {
    const s = await stubs();
    s['resolveMembership']?.mockResolvedValue(member());
    s['listLegalAcceptances']?.mockResolvedValue([
      {
        document: 'kvkk_aydinlatma',
        version: '2026-09-25',
        documentUrl: 'https://mevzudar.test/yasal/kvkk-aydinlatma',
        documentSha256: 'a'.repeat(64),
        acceptedAt: new Date('2026-09-25T10:00:00Z'),
        userId: USER,
        username: 'avukat',
      },
    ]);

    const payload = body(await routes.getRegister(await bearer()));
    const entries = payload['kabuller'] as Record<string, unknown>[];

    expect(entries[0]).toMatchObject({ belge: 'kvkk_aydinlatma', surum: '2026-09-25' });
    expect(entries[0]?.['kabulEden']).toMatchObject({ kullaniciAdi: 'avukat' });
  });

  /**
   * A row whose digest no longer matches the text on offer is one the firm has
   * to be able to see: it means the document has been revised and this person
   * has not accepted the new one.
   */
  it('marks a row whose text has since changed', async () => {
    const s = await stubs();
    s['resolveMembership']?.mockResolvedValue(member());
    s['listLegalAcceptances']?.mockResolvedValue([
      {
        document: 'kvkk_aydinlatma',
        version: '2026-09-01',
        documentUrl: 'https://mevzudar.test/yasal/kvkk-aydinlatma',
        documentSha256: 'b'.repeat(64),
        acceptedAt: new Date('2026-09-01T10:00:00Z'),
        userId: USER,
        username: 'avukat',
      },
    ]);

    const entries = body(await routes.getRegister(await bearer()))['kabuller'] as Record<string, unknown>[];
    expect(entries[0]?.['guncelMi']).toBe(false);
  });

  /** A lapsed firm still has to be able to produce what it agreed to. */
  it('is readable by a firm whose subscription has ended', async () => {
    const s = await stubs();
    s['resolveMembership']?.mockResolvedValue({
      ...member(),
      subscriptionLive: false,
      subscriptionStatus: 'expired',
    });

    expect((await routes.getRegister(await bearer())).status).toBe(200);
  });
});
