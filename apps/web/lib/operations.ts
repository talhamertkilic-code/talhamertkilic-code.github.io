/**
 * What the operations page reads, and how it says it.
 *
 * The shapes mirror `operationsSnapshot` in packages/db. They are re-declared
 * rather than imported because this file runs in a browser: the page fetches the
 * API directly, so nothing of the data layer - and no database driver - has to
 * be in the bundle.
 *
 * Everything here is counts, flags and clocks. No firm, no client, no address.
 */

export interface SourceActivity {
  key: string;
  nameTr: string;
  status: string;
  lastAttemptAt: string | null;
  lastDocumentAt: string | null;
  attempts24h: number;
  failures24h: number;
  documents7d: number;
  frozenUntil: string | null;
}

/** One intervention, as `ops_interventions` remembers it. */
export interface Intervention {
  happenedAt: string;
  actor: 'operator' | 'claude' | 'telegram';
  action: string;
  target: string;
  reason: string;
  outcome: 'done' | 'refused' | 'failed';
  messageTr: string;
}

/** A frozen stretch the worker noticed in itself (apps/worker/src/sleep-detector.ts). */
export interface SleepGap {
  endedAt: string;
  minutes: number;
}

/**
 * What a process says about itself: its settings as flags, never values.
 * Every field is optional because an older process may not send it yet.
 */
export interface ProcessReport {
  startedAt?: string;
  paidWorkPaused?: boolean;
  smtp?: boolean;
  telegram?: boolean;
  deadMansSwitch?: boolean;
  /**
   * The API's own two: whether anybody can sign in, and whether a firm can
   * connect a mailbox. They replaced `googleOAuth`/`microsoftOAuth` on
   * 2026-09-25 when sign-in stopped being Google's and sending stopped being
   * OAuth's. The API had already stopped sending the old pair; the panel went
   * on reading them, which meant it reported "Google ile giriş çalışıyor" for
   * a feature that no longer existed - a green light nothing could turn red.
   */
  signIn?: boolean;
  clientMailbox?: boolean;
  nodeEnv?: string;
  trustProxy?: boolean;
  separateAppRole?: boolean;
  sleep?: { gaps24h: SleepGap[]; totalGaps: number };
}

export interface SystemView {
  database: {
    sessions: { role: string; count: number }[];
    sessionLimit: number;
    sizeMb: number;
    migrations: number;
    lastMigration: string | null;
    lastMigrationAt: string | null;
  };
  security: string[];
  worker: { reportedAt: string | null; detail: ProcessReport };
  customers: {
    firms: number;
    trialing: number;
    trialsEndingIn48h: number;
    active: number;
    pastDue: number;
    lapsed: number;
    signups7d: number;
    users: number;
    clients: number;
  };
  drafts: { awaitingReview: number; oldestAwaitingHours: number | null };
  deliveries: { pending: number; sent24h: number; failed24h: number; stuck: number; unsent: number };
  kvkk: { open: number; overdue: number; nextDueAt: string | null };
  deadLetters: { queue: string; msgId: number; archivedAt: string; readCount: number }[];
  interventions: Intervention[];
}

export interface OperationsSnapshot {
  takenAt: string;
  system: SystemView;
  /** What the API process that answered says about itself. */
  api: ProcessReport;
  findings: string[];
  sources: SourceActivity[];
  queues: { queue: string; waiting: number; oldestMinutes: number | null }[];
  workers: { role: string; lastSeenAt: string; minutesAgo: number }[];
  alerts: {
    id: string;
    /** The handle `ops:act alert-resolve` takes. */
    dedupeKey: string;
    severity: string;
    messageTr: string;
    firstSeenAt: string;
    occurrenceCount: number;
    acknowledged: boolean;
    notified: boolean;
  }[];
  totals: {
    attempts24h: number;
    failures24h: number;
    documents24h: number;
    summaries24h: number;
    lastAttemptAt: string | null;
    lastDocumentAt: string | null;
    /**
     * What the summariser spent. Operator-only.
     *
     * This module is read by /operasyon, which is behind the operator token -
     * never by the panel a firm signs into. `operations-privacy.test.ts` in
     * packages/db holds that line, because a margin shown to a customer cannot
     * be unshown.
     */
    costUsd24h: number;
    costUsd30d: number;
  };
}

/** Istanbul, always. The person reading this is on that clock. */
export function clock(iso: string | null): string {
  if (!iso) return '—';
  return new Intl.DateTimeFormat('tr-TR', {
    timeZone: 'Europe/Istanbul',
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date(iso));
}

/** "4 dk önce" rather than a timestamp somebody has to subtract in their head. */
export function ago(iso: string | null, now: Date = new Date()): string {
  if (!iso) return 'hiç';
  const minutes = Math.floor((now.getTime() - new Date(iso).getTime()) / 60_000);
  if (minutes < 1) return 'az önce';
  if (minutes < 60) return `${minutes} dk önce`;
  const hours = Math.floor(minutes / 60);
  if (hours < 48) return `${hours} sa önce`;
  return `${Math.floor(hours / 24)} gün önce`;
}

export type SourceVerdict = 'frozen' | 'never' | 'failing' | 'quiet' | 'working' | 'off';

/**
 * One word for a source, and the reason it is that word.
 *
 * `quiet` is the one worth having: a source can be fetched on schedule, return
 * 200 every time and still have produced nothing for a week, which is what a
 * silently broken parser looks like from the outside. A page that only showed
 * errors would call that healthy.
 */
export function verdict(source: SourceActivity, now: Date = new Date()): SourceVerdict {
  if (source.status !== 'active') return 'off';
  if (source.frozenUntil && new Date(source.frozenUntil) > now) return 'frozen';
  if (source.lastAttemptAt === null) return 'never';
  if (source.failures24h > 0) return 'failing';
  if (source.documents7d === 0) return 'quiet';
  return 'working';
}

export const VERDICT_TR: Record<SourceVerdict, { label: string; tone: 'good' | 'warn' | 'bad' | 'off' }> = {
  working: { label: 'çalışıyor', tone: 'good' },
  quiet: { label: '7 gündür üretmedi', tone: 'warn' },
  failing: { label: 'hata veriyor', tone: 'bad' },
  frozen: { label: 'devre kesici açık', tone: 'bad' },
  never: { label: 'hiç okunmadı', tone: 'bad' },
  off: { label: 'kapalı', tone: 'off' },
};
