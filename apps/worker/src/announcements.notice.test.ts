import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Database } from '@mr/db';
import type { AnnouncementItem } from '@mr/sources';

/**
 * Title notices, and the promise that goes with them: an institution whose
 * documents we may not read is never asked for one.
 *
 * Driven through a real pass against a fake server, because the promise is
 * about requests that are not made, and only the list of requests that were
 * made can show that. The models are replaced: the classifier answers from the
 * title, and the summariser fails the test if anything calls it.
 */

const classify = vi.fn();
const summarise = vi.fn();

vi.mock('@mr/ai', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@mr/ai')>();
  return {
    ...actual,
    createOpenAiClassifier: () => ({ name: 'fake', classify }),
    createAnthropic: () => ({}),
    summarise: (...args: unknown[]) => summarise(...args),
  };
});

const { noticeBody, runAnnouncementSource } = await import('./announcements.js');
type Spec = Parameters<typeof runAnnouncementSource>[1];
type Deps = Parameters<typeof runAnnouncementSource>[0];

const LIST_URL = 'https://api.kurum.example/duyurular';

const ITEMS: AnnouncementItem[] = [
  {
    // The list gives a title and nothing else.
    title: 'Yerli Malı Tebliği Uygulama Duyurusu',
    url: 'https://www.kurum.example/duyurular/yerli-mali',
    publishedAt: '2026-09-12',
    officialRef: null,
    unitTr: null,
    isPdf: false,
    titleOnly: true,
  },
  {
    // A body that is a link and a sentence: anywhere else, the pass follows the
    // link. Here it may not.
    title: 'Teşvik Başvuru Rehberi',
    url: 'https://www.kurum.example/duyurular/rehber',
    publishedAt: '2026-09-11',
    officialRef: null,
    unitTr: null,
    isPdf: false,
    inlineHtml: '<p>Rehber için <a href="https://www.kurum.example/files/rehber.pdf">tıklayınız</a>.</p>',
  },
  {
    // A body worth reading, already in the list answer.
    title: 'Organize Sanayi Bölgesi Arsa Tahsisi',
    url: 'https://www.kurum.example/duyurular/arsa',
    publishedAt: '2026-09-10',
    officialRef: null,
    unitTr: null,
    isPdf: false,
    inlineHtml:
      '<p>Organize Sanayi Bölgeleri Uygulama Yönetmeliğinin 55 inci maddesi kapsamında ekli listede yer ' +
      'alan OSB’lerde tahsis yapılacak parsellere ilişkin bilgiler ekte yer almaktadır. Tahsis başvuruları ' +
      'üç hafta süre ile alınacaktır.</p>',
  },
];

const SPEC: Spec = {
  key: 'kurum',
  nameTr: 'Örnek Bakanlığı',
  indexes: [{ url: LIST_URL, labelTr: 'Duyurular' }],
  parse: () => ITEMS,
  looksLikeIndex: () => true,
  fetchItems: false,
};

function fakeDb(): Database {
  return {
    execute: vi.fn(async (query: unknown) => {
      const text = sqlText(query);
      if (text.includes('from sources')) return [{ id: '55555555-5555-4555-8555-555555555555' }];
      if (text.includes('insert into crawl_runs')) return [{ id: 'run-1' }];
      if (text.includes('acquire_domain_lease')) return [{ ok: true }];
      return [];
    }),
  } as unknown as Database;
}

function sqlText(query: unknown): string {
  const parts: string[] = [];
  const walk = (node: unknown): void => {
    if (typeof node === 'string') {
      parts.push(node);
      return;
    }
    if (Array.isArray(node)) {
      node.forEach(walk);
      return;
    }
    if (node && typeof node === 'object') for (const value of Object.values(node)) walk(value);
  };
  walk(query);
  return parts.join(' ');
}

function server(requested: string[]): typeof fetch {
  return (async (input: string | URL | Request) => {
    const url = String(input);
    requested.push(url);
    if (url.endsWith('/robots.txt')) return new Response('not found', { status: 404 });
    if (url === LIST_URL) {
      return new Response('[]', { status: 200, headers: { 'content-type': 'application/json' } });
    }
    return new Response('forbidden', { status: 403 });
  }) as unknown as typeof fetch;
}

function deps(requested: string[]): Deps {
  return {
    db: fakeDb(),
    identity: { contactEmail: 'a@b.com', infoUrl: 'https://x/crawler' },
    anthropicKey: '',
    openaiKey: '',
    summaryModel: 'm',
    classifyModel: 'm',
    minDelayMs: 0,
    dailyBudget: 10,
    workerId: 'test',
    log: () => {},
    fetchImpl: server(requested),
    dryRun: true,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  classify.mockImplementation(async ({ title }: { title: string }) => ({
    classification: {
      // The notices matter to someone; the article does not, so that nothing
      // here has a reason to call the summariser.
      audience: title.startsWith('Organize') ? 'none' : 'entrepreneur',
      topics: title.startsWith('Organize') ? [] : ['incentives_and_grants'],
      urgency: 'normal',
      effectiveFrom: null,
      confidence: 80,
      reasonTr: 'test',
    },
    usage: { inputTokens: 10, outputTokens: 5 },
  }));
  summarise.mockImplementation(() => {
    throw new Error('a notice must not reach the summariser');
  });
});

describe('a source whose documents we may not request', () => {
  it('asks for the list and nothing else', async () => {
    const requested: string[] = [];
    await runAnnouncementSource(deps(requested), SPEC, { maxItems: 10, now: new Date('2026-09-13T10:00:00+03:00') });

    // Not the item pages, not the PDF the wrapper points at - no request to the
    // guarded host at all.
    expect(requested).toEqual(['https://api.kurum.example/robots.txt', LIST_URL]);
  });

  it('turns what it cannot read into notices, and reads what the list carried', async () => {
    const requested: string[] = [];
    const result = await runAnnouncementSource(deps(requested), SPEC, {
      maxItems: 10,
      now: new Date('2026-09-13T10:00:00+03:00'),
    });

    expect(result.noticed).toBe(2);
    expect(result.outcomes.map((o) => o.noteTr)).toEqual([
      expect.stringContaining('başlık bildirimi üretildi'),
      expect.stringContaining('başlık bildirimi üretildi'),
      expect.stringContaining('kimseyi ilgilendirmiyor'),
    ]);
    // The article's own words went to the classifier, not just its title.
    const articleCall = classify.mock.calls.find(([input]) => input.title.startsWith('Organize'));
    expect(articleCall?.[0].bodyText).toContain('55 inci maddesi kapsamında');
    expect(summarise).not.toHaveBeenCalled();
  });

  it('shows the classifier the title, the date and the address - nothing else exists', async () => {
    await runAnnouncementSource(deps([]), SPEC, { maxItems: 10, now: new Date('2026-09-13T10:00:00+03:00') });
    const noticeCall = classify.mock.calls.find(([input]) => input.title.startsWith('Yerli'));
    expect(noticeCall?.[0].bodyText).toBe(
      'Yerli Malı Tebliği Uygulama Duyurusu\n2026-09-12\nhttps://www.kurum.example/duyurular/yerli-mali',
    );
  });

  it('still spends a place in the pass for each notice', async () => {
    // Forty new titles must not become forty classifier calls in one pass.
    const result = await runAnnouncementSource(deps([]), SPEC, {
      maxItems: 1,
      now: new Date('2026-09-13T10:00:00+03:00'),
    });
    expect(result.noticed).toBe(1);
    expect(classify).toHaveBeenCalledTimes(1);
  });
});

describe('the notice a lawyer reads', () => {
  const body = noticeBody('Sanayi ve Teknoloji Bakanlığı', ITEMS[0]!);

  it('says who published what, and when, in the institution’s own words', () => {
    expect(body).toContain('Sanayi ve Teknoloji Bakanlığı, 12.09.2026 tarihinde');
    expect(body).toContain('“Yerli Malı Tebliği Uygulama Duyurusu”');
  });

  it('says plainly that nobody read the document', () => {
    // A notice that read like a summary would invite reliance on content nobody
    // has seen.
    expect(body).toContain('metni okumadık ve özetlemedik');
  });

  it('does without a date rather than inventing one', () => {
    const undated = noticeBody('Örnek Bakanlığı', { ...ITEMS[0]!, publishedAt: null });
    expect(undated.startsWith('Örnek Bakanlığı “Yerli Malı')).toBe(true);
  });
});
