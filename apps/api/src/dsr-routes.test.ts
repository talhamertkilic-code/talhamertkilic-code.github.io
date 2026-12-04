import { describe, expect, it, vi, beforeEach } from 'vitest';
import { createPasswordAuthProvider, issueAccessToken } from '@mr/core';
import type { Database } from '@mr/db';
import { createDsrRequest, eraseSubject, exportSubject, type DsrDeps } from './dsr-routes.js';

vi.mock('@mr/db', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    resolveMembership: vi.fn(),
    recordDsrRequest: vi.fn(),
    exportSubjectData: vi.fn(),
    fulfilErasure: vi.fn(),
    withTenant: vi.fn(async (_db: unknown, _org: string, fn: (tx: unknown) => Promise<unknown>) =>
      fn({ execute: vi.fn(async () => []) }),
    ),
  };
});

type Mock = ReturnType<typeof vi.fn>;

async function stubs(): Promise<{
  resolveMembership: Mock;
  recordDsrRequest: Mock;
  exportSubjectData: Mock;
  fulfilErasure: Mock;
}> {
  return (await import('@mr/db')) as unknown as {
    resolveMembership: Mock;
    recordDsrRequest: Mock;
    exportSubjectData: Mock;
    fulfilErasure: Mock;
  };
}

/** The `sub` claim is `users.id` now, so it has to look like one. */
const SUBJECT = '33333333-3333-4333-8333-333333333333';
const secret = 'a-long-enough-secret-for-the-dsr-route-tests';
const ORG = '11111111-1111-4111-8111-111111111111';
const RECIPIENT = '22222222-2222-4222-8222-222222222222';

function deps(over: Partial<DsrDeps> = {}): DsrDeps {
  return {
    db: {} as Database,
    auth: createPasswordAuthProvider({ secret }),
    ...over,
  };
}

async function bearer(username = 'avukat'): Promise<string> {
  const { token } = await issueAccessToken(
    { userId: SUBJECT, username },
    { secret },
  );
  return `Bearer ${token}`;
}

const lawyer = { userId: 'u1', orgId: ORG, role: 'lawyer' as const, username: 'avukat', planKey: 'buro', subscriptionStatus: 'active', periodEnd: null, subscriptionLive: true, pendingLegal: [], passwordUpdatedAt: new Date(0) };

const fullExport = {
  subject: {
    recipientId: RECIPIENT,
    email: 'muvekkil@example.com',
    segments: ['investor'],
    topicInterests: [],
    createdAt: new Date('2026-01-01'),
    optedOutAt: null,
    deletedAt: null,
  },
  consent: { source: 'existing_client', at: new Date('2026-01-01'), evidence: null },
  suppression: null,
  deliveries: [
    {
      deliveryId: 'd1',
      subjectTr: 'Konu',
      status: 'sent',
      sentAt: new Date('2026-02-01'),
      digestDate: '2026-02-01',
      documents: [{ title: 'Tebliğ', sourceUrl: 'https://x', officialRef: '1', bodyTr: 'metin' }],
    },
  ],
  targeting: [],
  auditTrail: [],
  exportedAt: new Date('2026-09-08'),
};

beforeEach(() => vi.clearAllMocks());

describe('recording a request', () => {
  it('opens the thirty-day clock and says so', async () => {
    const db = await stubs();
    db.resolveMembership.mockResolvedValue(lawyer);
    db.recordDsrRequest.mockResolvedValue({
      id: 'dsr-1',
      type: 'erasure',
      status: 'received',
      subjectRef: 'eml_abc',
      receivedAt: new Date(),
      dueAt: new Date('2026-10-08'),
      resolvedAt: null,
    });

    const res = await createDsrRequest(deps(), await bearer(), {
      type: 'erasure',
      subjectEmail: 'muvekkil@example.com',
    });

    expect(res.status).toBe(201);
    const body = JSON.parse(res.body) as { dueAt: string; noteTr: string };
    expect(body.dueAt).toBe(new Date('2026-10-08').toISOString());
    expect(body.noteTr).toContain('30 gün');
  });

  /**
   * The request row exists to track a deadline. Keeping a second copy of the
   * very address somebody may be asking us to erase would leave it behind after
   * the erasure, where nobody would think to look.
   */
  it('never writes the subject address into the log', async () => {
    const db = await stubs();
    const events: Record<string, unknown>[] = [];
    db.resolveMembership.mockResolvedValue(lawyer);
    db.recordDsrRequest.mockResolvedValue({
      id: 'dsr-1', type: 'access', status: 'received', subjectRef: 'eml_abc',
      receivedAt: new Date(), dueAt: new Date(), resolvedAt: null,
    });

    await createDsrRequest(deps({ log: (e) => events.push(e) }), await bearer(), {
      type: 'access',
      subjectEmail: 'gizli@example.com',
    });

    expect(JSON.stringify(events)).not.toContain('gizli@example.com');
  });

  it('rejects a type it does not recognise', async () => {
    const db = await stubs();
    db.resolveMembership.mockResolvedValue(lawyer);
    const res = await createDsrRequest(deps(), await bearer(), {
      type: 'sil-hepsini',
      subjectEmail: 'a@b.com',
    });
    expect(res.status).toBe(400);
    expect(db.recordDsrRequest).not.toHaveBeenCalled();
  });

  it('refuses an unauthenticated caller', async () => {
    await expect(createDsrRequest(deps(), undefined, {})).rejects.toMatchObject({
      code: 'UNAUTHENTICATED',
    });
  });

  it('refuses an assistant: answering a statutory request is the firm speaking', async () => {
    const db = await stubs();
    db.resolveMembership.mockResolvedValue({ ...lawyer, role: 'assistant' });
    await expect(createDsrRequest(deps(), await bearer(), {})).rejects.toMatchObject({
      code: 'FORBIDDEN',
    });
  });
});

describe('the access export', () => {
  it('returns everything held, scoped to the caller firm', async () => {
    const db = await stubs();
    db.resolveMembership.mockResolvedValue(lawyer);
    db.exportSubjectData.mockResolvedValue(fullExport);

    const res = await exportSubject(deps(), await bearer(), RECIPIENT);

    expect(res.status).toBe(200);
    // The org comes from the resolved membership, never from the request.
    expect(db.exportSubjectData).toHaveBeenCalledWith({}, ORG, RECIPIENT);
    const body = JSON.parse(res.body) as typeof fullExport;
    expect(body.subject.email).toBe('muvekkil@example.com');
    expect(body.deliveries[0]?.documents[0]?.bodyTr).toBe('metin');
  });

  /**
   * The response is the most complete copy of one person's data the system can
   * produce. A shared proxy holding it, or a browser cache, turns an access
   * request into a second disclosure.
   */
  it('forbids caching and offers it as a download', async () => {
    const db = await stubs();
    db.resolveMembership.mockResolvedValue(lawyer);
    db.exportSubjectData.mockResolvedValue(fullExport);

    const res = await exportSubject(deps(), await bearer(), RECIPIENT);

    expect(res.headers?.['Cache-Control']).toContain('no-store');
    expect(res.headers?.['Cache-Control']).toContain('private');
    expect(res.headers?.['Content-Disposition']).toContain('attachment');
  });

  it('logs that an export happened, never what was in it', async () => {
    const db = await stubs();
    const events: Record<string, unknown>[] = [];
    db.resolveMembership.mockResolvedValue(lawyer);
    db.exportSubjectData.mockResolvedValue(fullExport);

    await exportSubject(deps({ log: (e) => events.push(e) }), await bearer(), RECIPIENT);

    const written = JSON.stringify(events);
    expect(written).not.toContain('muvekkil@example.com');
    expect(written).not.toContain('Ayşe Yılmaz');
    expect(written).not.toContain('metin');
    expect(written).toContain('dsr_export');
  });

  /**
   * Answering differently for "no such client" and "not your client" would let
   * one firm map another's client list one identifier at a time.
   */
  it('answers the same for an unknown id and another firm\'s client', async () => {
    const db = await stubs();
    db.resolveMembership.mockResolvedValue(lawyer);
    db.exportSubjectData.mockResolvedValue(null);

    const res = await exportSubject(deps(), await bearer(), RECIPIENT);
    expect(res.status).toBe(404);
    expect(JSON.parse(res.body)).toEqual({ error: 'Kayıt bulunamadı.' });
  });
});

describe('erasure', () => {
  /**
   * "We deleted everything" would be both untrue and, under ETK, not what the
   * firm should have done. The client is owed a straight answer about what was
   * kept and why.
   */
  it('says plainly what was retained and on what legal basis', async () => {
    const db = await stubs();
    db.resolveMembership.mockResolvedValue(lawyer);
    db.fulfilErasure.mockResolvedValue({
      erased: true,
      retained: { deliveryRecords: 4, reasonTr: '4 adet gönderim kaydı 6563 sayılı Kanun uyarınca saklanmaktadır.' },
    });

    const res = await eraseSubject(deps(), await bearer(), RECIPIENT, {});
    const body = JSON.parse(res.body) as { erased: boolean; retained: { deliveryRecords: number; reasonTr: string } };

    expect(body.erased).toBe(true);
    expect(body.retained.deliveryRecords).toBe(4);
    expect(body.retained.reasonTr).toContain('6563');
  });

  it('closes the request it was carried out for', async () => {
    const db = await stubs();
    db.resolveMembership.mockResolvedValue(lawyer);
    db.fulfilErasure.mockResolvedValue({ erased: true, retained: { deliveryRecords: 0, reasonTr: 'x' } });

    await eraseSubject(deps(), await bearer(), RECIPIENT, { dsrRequestId: '99999999-9999-4999-8999-999999999999' });

    expect(db.fulfilErasure).toHaveBeenCalledWith({}, ORG, {
      recipientId: RECIPIENT,
      actorUserId: 'u1',
      dsrRequestId: '99999999-9999-4999-8999-999999999999',
    });
  });

  it('is idempotent: erasing twice reports nothing left to erase', async () => {
    const db = await stubs();
    db.resolveMembership.mockResolvedValue(lawyer);
    db.fulfilErasure.mockResolvedValue({ erased: false, retained: { deliveryRecords: 0, reasonTr: '' } });

    const res = await eraseSubject(deps(), await bearer(), RECIPIENT, {});
    expect(res.status).toBe(404);
  });

  it('refuses an assistant', async () => {
    const db = await stubs();
    db.resolveMembership.mockResolvedValue({ ...lawyer, role: 'assistant' });
    await expect(eraseSubject(deps(), await bearer(), RECIPIENT, {})).rejects.toMatchObject({
      code: 'FORBIDDEN',
    });
  });
});
