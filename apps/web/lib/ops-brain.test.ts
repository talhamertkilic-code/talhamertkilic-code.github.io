import { describe, expect, it } from 'vitest';
import { briefFor, healthFrom, problemsFrom, verdictFrom } from './ops-brain';
import type { OperationsSnapshot } from './operations';

const NOW = new Date('2026-09-21T12:00:00Z');

function source(key: string, nameTr: string) {
  return {
    key,
    nameTr,
    status: 'active',
    lastAttemptAt: NOW.toISOString(),
    lastDocumentAt: NOW.toISOString(),
    attempts24h: 10,
    failures24h: 0,
    documents7d: 3,
    frozenUntil: null,
  };
}

/** A system with nothing wrong: every rule below starts from this and breaks one thing. */
function healthy(): OperationsSnapshot {
  return {
    takenAt: NOW.toISOString(),
    api: { signIn: true, clientMailbox: true, nodeEnv: 'production' },
    system: {
      database: {
        sessions: [{ role: 'postgres', count: 3 }, { role: 'mr_app', count: 2 }],
        sessionLimit: 15,
        sizeMb: 26,
        migrations: 131,
        lastMigration: '20260921130000_the_hands_and_the_memory.sql',
        lastMigrationAt: NOW.toISOString(),
      },
      security: [],
      worker: {
        reportedAt: new Date(NOW.getTime() - 30_000).toISOString(),
        detail: { paidWorkPaused: false, smtp: true, telegram: true, deadMansSwitch: true, sleep: { gaps24h: [], totalGaps: 0 } },
      },
      customers: { firms: 3, trialing: 1, trialsEndingIn48h: 0, active: 2, pastDue: 0, lapsed: 0, signups7d: 1, users: 4, clients: 40 },
      drafts: { awaitingReview: 2, oldestAwaitingHours: 5 },
      deliveries: { pending: 0, sent24h: 12, failed24h: 0, stuck: 0, unsent: 0 },
      kvkk: { open: 0, overdue: 0, nextDueAt: null },
      deadLetters: [],
      interventions: [],
    },
    findings: [],
    sources: [source('hmb', 'Hazine ve Maliye Bakanlığı'), source('sgk', 'Sosyal Güvenlik Kurumu')],
    queues: [],
    workers: [],
    alerts: [],
    totals: {
      attempts24h: 100,
      failures24h: 0,
      documents24h: 10,
      summaries24h: 10,
      lastAttemptAt: NOW.toISOString(),
      lastDocumentAt: NOW.toISOString(),
      costUsd24h: 0,
      costUsd30d: 0,
    },
  };
}

function alert(dedupeKey: string, messageTr: string, severity = 'p2') {
  return {
    id: 'a1',
    dedupeKey,
    severity,
    messageTr,
    firstSeenAt: NOW.toISOString(),
    occurrenceCount: 1,
    acknowledged: false,
    notified: true,
  };
}

describe('the operations brain', () => {
  it('finds nothing wrong with a working system, and says so in one sentence', () => {
    const problems = problemsFrom(healthy(), NOW);
    expect(problems).toEqual([]);
    expect(verdictFrom(problems)).toEqual({ tone: 'good', sentence: 'Her şey çalışıyor.' });
    expect(healthFrom(healthy(), problems, NOW).map((t) => t.health)).toEqual(['iyi', 'iyi', 'iyi', 'iyi', 'iyi', 'iyi']);
  });

  /**
   * The panel reads flags the API sends. When the API stopped sending
   * `googleOAuth` on 2026-09-25, this check went quiet and the tile went green
   * for a feature that no longer existed - a light nothing could turn red, and
   * nothing failed because nothing asserted it. So it is asserted.
   */
  it('says so when the API reports that nobody can sign in', () => {
    const snapshot = healthy();
    snapshot.api = { signIn: false, clientMailbox: true, nodeEnv: 'production' };

    const problems = problemsFrom(snapshot, NOW);
    expect(problems.map((p) => p.id)).toContain('config:no-sign-in');
    expect(problems.find((p) => p.id === 'config:no-sign-in')?.severity).toBe('p1');

    const site = healthFrom(snapshot, problems, NOW).find((t) => t.key === 'site');
    expect(site?.health).toBe('sorun');
  });

  it('says so when a firm cannot connect its mailbox, which is not the same failure', () => {
    const snapshot = healthy();
    snapshot.api = { signIn: true, clientMailbox: false, nodeEnv: 'production' };

    const problems = problemsFrom(snapshot, NOW);
    expect(problems.map((p) => p.id)).toContain('config:no-client-mailbox');
    // People can still sign in and read; only sending to clients is unbuildable.
    expect(healthFrom(snapshot, problems, NOW).find((t) => t.key === 'site')?.health).toBe('iyi');
  });

  /** An API nobody has heard from is not a working API. */
  it('does not call sign-in healthy when the API has not reported at all', () => {
    const snapshot = healthy();
    // Every field of a process report is optional, because an older process may
    // not send one yet. That is the shape of "it answered, but said nothing".
    snapshot.api = {};

    const site = healthFrom(snapshot, problemsFrom(snapshot, NOW), NOW).find((t) => t.key === 'site');
    expect(site?.health).toBe('bekleniyor');
  });

  it('names the institution the way a person does, and says what happened and what to do', () => {
    const snapshot = healthy();
    snapshot.alerts = [alert('sgk:silence', 'SGK: 5 gündür bakıyoruz, yeni bir şey yok (normal aralık ~1.2 gün).')];
    const [problem] = problemsFrom(snapshot, NOW);

    expect(problem?.titleTr).toBe('Sosyal Güvenlik Kurumu: yeni belge gelmiyor');
    expect(problem?.whatTr).toContain('5 gündür');
    expect(problem?.whatTr).toContain('~1.2 günde bir');
    expect(problem?.todoTr).toContain('Kurumun sitesine göz atın');
    expect(problem?.runbook.actions.map((a) => a.command)).toEqual([
      'npm run ops:act -- source-crawl sgk --as claude --why "<talimatınız>"',
      'npm run ops:act -- alert-resolve sgk:silence --as claude --why "<talimatınız>"',
    ]);
  });

  it('says which kind of job died, and names the message in the retry it proposes', () => {
    const snapshot = healthy();
    snapshot.alerts = [
      alert('queue:crawl:dead_letter', 'Kuyruk "crawl": bir iş kalıcı olarak başarısız oldu (crawl:652). Sebep: handler not implemented.'),
    ];
    const [problem] = problemsFrom(snapshot, NOW);
    expect(problem?.titleTr).toBe('Bir kaynak taraması işi 5 denemede başarısız oldu');
    expect(problem?.runbook.actions[0]?.command).toContain('dead-letter-retry crawl:652');
  });

  it('sees the night the machine slept, and the day a legal clock ran out', () => {
    const snapshot = healthy();
    snapshot.system.worker.detail.sleep = {
      gaps24h: [{ endedAt: '2026-09-21T07:31:00Z', minutes: 272 }],
      totalGaps: 3,
    };
    snapshot.system.kvkk = { open: 2, overdue: 1, nextDueAt: '2026-09-19T00:00:00Z' };
    const problems = problemsFrom(snapshot, NOW);

    expect(problems[0]?.id).toBe('kvkk:overdue');
    expect(problems[0]?.severity).toBe('p1');
    const slept = problems.find((p) => p.id === 'worker:slept');
    expect(slept?.severity).toBe('p2');
    expect(slept?.whatTr).toContain('4 sa 32 dk');
    expect(verdictFrom(problems).tone).toBe('bad');
    expect(healthFrom(snapshot, problems, NOW).find((t) => t.key === 'server')?.health).toBe('dikkat');
  });

  it('knows a worker that stopped reporting is the most urgent thing on the page', () => {
    const snapshot = healthy();
    snapshot.system.worker.reportedAt = new Date(NOW.getTime() - 40 * 60_000).toISOString();
    const problems = problemsFrom(snapshot, NOW);
    expect(problems[0]?.id).toBe('worker:silent');
    expect(problems[0]?.severity).toBe('p1');
    expect(healthFrom(snapshot, problems, NOW).find((t) => t.key === 'server')?.health).toBe('sorun');
  });

  it('calls a deliberate pause a pause, and no firms yet "not started" rather than fine', () => {
    const snapshot = healthy();
    snapshot.system.worker.detail.paidWorkPaused = true;
    snapshot.system.customers.firms = 0;
    const tiles = healthFrom(snapshot, problemsFrom(snapshot, NOW), NOW);
    expect(tiles.find((t) => t.key === 'flow')?.health).toBe('bekleniyor');
    expect(tiles.find((t) => t.key === 'mail')?.health).toBe('bekleniyor');
    expect(tiles.find((t) => t.key === 'cost')?.sayTr).toContain('şu an harcama yok');
  });

  it('writes a brief that asks for a diagnosis first and an intervention only on the operator’s word', () => {
    const snapshot = healthy();
    snapshot.alerts = [alert('hmb:silence', 'HMB: 4 gündür bakıyoruz, yeni bir şey yok.')];
    const [problem] = problemsFrom(snapshot, NOW);
    const brief = briefFor(problem!, snapshot, NOW);

    expect(brief).toContain('Hazine ve Maliye Bakanlığı: yeni belge gelmiyor');
    expect(brief).toContain('source-crawl hmb');
    expect(brief).toContain('yalnızca onayımla');
    expect(brief).toContain('Para harcayan hiçbir şey yapma');
  });
});
