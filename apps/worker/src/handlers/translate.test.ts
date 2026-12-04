import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Database } from '@mr/db';
import { createTranslateHandler } from './translate.js';
import type { QueueMessage } from '../consumer.js';

vi.mock('@mr/db', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    translationState: vi.fn(),
    summaryForTranslation: vi.fn(),
    storeTranslation: vi.fn(),
  };
});

type Mock = ReturnType<typeof vi.fn>;
const stubs = async () => (await import('@mr/db')) as unknown as Record<string, Mock>;

const SUMMARY = '7f3a1c22-0000-4000-8000-0000000000d4';
const message = (payload: Record<string, unknown>): QueueMessage => ({ msgId: 1, readCount: 1, enqueuedAt: new Date(), payload });
const usage = { inputTokens: 100, outputTokens: 50, cacheReadTokens: 0, cacheWriteTokens: 0 };

function handler(translate: Parameters<typeof createTranslateHandler>[0]['translate']) {
  return createTranslateHandler({ db: {} as Database, anthropicKey: 'k', model: 'claude-opus-5', log: () => {}, translate });
}

beforeEach(async () => {
  vi.clearAllMocks();
  const s = await stubs();
  s['translationState']?.mockResolvedValue('none');
  s['summaryForTranslation']?.mockResolvedValue({
    summaryId: SUMMARY,
    subjectTr: 'Canlılık doğrulaması zorunlu',
    bodyTr: 'Yürürlük 01.01.2027.',
    documentTitle: 'Yönetmelik',
    sourceNameTr: 'Resmî Gazete',
  });
});

describe('translating a summary', () => {
  it('stores a faithful translation as ready', async () => {
    const s = await stubs();
    const result = await handler(async () => ({
      ok: true,
      output: { subject: 'Liveness verification mandatory', body: 'In force from 1 January 2027.' },
      usage,
    }))(message({ job: 'translate', summaryId: SUMMARY }));

    expect(result).toEqual({ ok: true });
    expect(s['storeTranslation']).toHaveBeenCalledWith({}, expect.objectContaining({
      summaryId: SUMMARY, language: 'en', status: 'ready', body: 'In force from 1 January 2027.',
    }));
  });

  it('translates into German when the message asks for German, and stores it as German', async () => {
    const s = await stubs();
    const translate = vi.fn().mockResolvedValue({
      ok: true,
      output: { subject: 'Lebenderkennung verpflichtend', body: 'In Kraft ab 1. Januar 2027.' },
      usage,
    });
    await handler(translate)(message({ job: 'translate', summaryId: SUMMARY, language: 'de' }));
    expect(translate).toHaveBeenCalledWith(expect.objectContaining({ subjectTr: 'Canlılık doğrulaması zorunlu' }), 'de');
    expect(s['translationState']).toHaveBeenCalledWith({}, SUMMARY, 't1', 'de');
    expect(s['storeTranslation']).toHaveBeenCalledWith({}, expect.objectContaining({ language: 'de', status: 'ready' }));
  });

  it('reads a message written before the language was in the payload as English', async () => {
    const translate = vi.fn().mockResolvedValue({ ok: true, output: { subject: 'Subject line', body: 'Body text here.' }, usage });
    await handler(translate)(message({ job: 'translate', summaryId: SUMMARY }));
    expect(translate).toHaveBeenCalledWith(expect.anything(), 'en');
  });

  it('refuses a language nobody offers', async () => {
    const result = await handler(vi.fn())(message({ job: 'translate', summaryId: SUMMARY, language: 'fr' }));
    expect(result).toMatchObject({ ok: false, permanent: true });
  });

  it('records a translation that drifted as refused, and does not retry it', async () => {
    const s = await stubs();
    const result = await handler(async () => ({ ok: false, reason: 'drift', detail: '2027-07-01', usage }))(
      message({ job: 'translate', summaryId: SUMMARY }),
    );
    expect(result).toEqual({ ok: true });
    expect(s['storeTranslation']).toHaveBeenCalledWith({}, expect.objectContaining({ status: 'failed', failureReason: 'drift: 2027-07-01' }));
  });

  it('does the work once: an answered summary is left alone unless the lawyer asks again', async () => {
    const s = await stubs();
    const translate = vi.fn();
    s['translationState']?.mockResolvedValue('failed');
    await handler(translate)(message({ job: 'translate', summaryId: SUMMARY }));
    expect(translate).not.toHaveBeenCalled();

    translate.mockResolvedValue({ ok: true, output: { subject: 'Subject line', body: 'In force from 1 January 2027.' }, usage });
    await handler(translate)(message({ job: 'translate', summaryId: SUMMARY, retry: true }));
    expect(translate).toHaveBeenCalledTimes(1);
  });

  it('puts the message back when the provider could not be reached', async () => {
    const s = await stubs();
    const result = await handler(async () => {
      throw new Error('ECONNRESET');
    })(message({ job: 'translate', summaryId: SUMMARY }));
    expect(result).toMatchObject({ ok: false });
    expect(result).not.toMatchObject({ permanent: true });
    expect(s['storeTranslation']).not.toHaveBeenCalled();
  });

  it('refuses a payload that is not a translation job', async () => {
    const result = await handler(vi.fn())(message({ job: 'translate', summaryId: 'not-a-uuid' }));
    expect(result).toMatchObject({ ok: false, permanent: true });
  });
});
