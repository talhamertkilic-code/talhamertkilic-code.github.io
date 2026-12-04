import { isWithinWindow, type PublicationWindow } from '@mr/core';
import type { FailureKind } from './failure.js';

/**
 * Operator alerting: telling *us* the pipeline is broken, in time to fix it
 * before a law firm notices.
 *
 * This is a different concern from notifying the lawyer that a draft is waiting.
 * Confusing the two is how operators find out about outages from their customers.
 */

export type Severity =
  /** Wake someone up. Phone / SMS / WhatsApp. */
  | 'p1'
  /** Look now. Telegram / Slack. */
  | 'p2'
  /** Daily digest. Degraded but working. */
  | 'p3';

export interface AlertDecision {
  severity: Severity;
  /** Stable key so repeats update one alert instead of creating fifty. */
  dedupeKey: string;
  /** Turkish, operator-facing: what broke and how much time is left. */
  messageTr: string;
  /** Minutes until the firm expects this source's output, when knowable. */
  runwayMinutes: number | null;
}

export interface AlertContext {
  sourceKey: string;
  sourceNameTr: string;
  /** True when this source failing has outsized impact (e.g. Resmî Gazete). */
  isCritical: boolean;
  kind: FailureKind;
  /** Did a later plan in the chain rescue the run? */
  rescuedByFallback: boolean;
  /** Has the whole chain, including the human queue, been exhausted? */
  chainExhausted: boolean;
  consecutiveFailures: number;
  windows: readonly PublicationWindow[];
  now: Date;
}

/**
 * Failures that never heal on their own. These alert even when a fallback plan
 * rescued the run, because "plan A is broken" is itself the news: left alone, the
 * chain quietly erodes until nothing is left to fall back to.
 */
const NEVER_SELF_HEALING: ReadonlySet<FailureKind> = new Set<FailureKind>([
  'forbidden',
  'empty_parse',
  'robots_excluded',
  'blocked_address',
  'too_large',
]);

/**
 * How long until the firm expects results from this source.
 *
 * Inside the publication window the clock is already running, so the answer is
 * zero: the firm could be looking right now. Outside it, we report the minutes
 * until the window opens, which is the real repair budget.
 */
export function runwayMinutes(
  now: Date,
  windows: readonly PublicationWindow[],
  lookaheadHours = 24,
): number | null {
  if (windows.length === 0) return null;
  if (isWithinWindow(now, windows)) return 0;

  // Minute granularity, not coarser: this number is shown to an operator as
  // "you have N minutes", and a five-minute step would report 61 for an hour.
  // At most 1440 iterations, which costs nothing.
  for (let minutes = 1; minutes <= lookaheadHours * 60; minutes += 1) {
    const future = new Date(now.getTime() + minutes * 60_000);
    if (isWithinWindow(future, windows)) return minutes;
  }
  return null;
}

/**
 * Decide whether a failure deserves an alert, and how loud.
 *
 * Returns null when the situation is genuinely uninteresting - a single timeout
 * that a retry will probably fix. Restraint here is what keeps p1 meaningful; an
 * operator who mutes the channel is worse off than one with no alerts at all.
 */
export function decideAlert(ctx: AlertContext): AlertDecision | null {
  const runway = runwayMinutes(ctx.now, ctx.windows);
  const dedupeKey = `${ctx.sourceKey}:${ctx.kind}`;
  const neverHeals = NEVER_SELF_HEALING.has(ctx.kind);

  // Nothing left to try automatically. Always the loudest case.
  if (ctx.chainExhausted) {
    return {
      severity: ctx.isCritical || runway === 0 ? 'p1' : 'p2',
      dedupeKey: `${ctx.sourceKey}:exhausted`,
      messageTr: compose(ctx, runway, 'Tüm yedek planlar tükendi, veri çekilemiyor'),
      runwayMinutes: runway,
    };
  }

  // A fallback saved the run, so no data is lost yet - but if the primary route
  // is broken in a way that will not fix itself, we still need to know today.
  if (ctx.rescuedByFallback) {
    if (!neverHeals) {
      return {
        severity: 'p3',
        dedupeKey: `${ctx.sourceKey}:degraded`,
        messageTr: compose(ctx, runway, 'Birincil yol başarısız, yedek plan devrede'),
        runwayMinutes: runway,
      };
    }
    return {
      severity: 'p2',
      dedupeKey,
      messageTr: compose(ctx, runway, 'Birincil yol kalıcı olarak bozuk görünüyor (yedek plan kurtardı)'),
      runwayMinutes: runway,
    };
  }

  // Still working through the chain. Alert immediately for the kinds that never
  // recover; stay quiet on transient ones until the retry budget is spent.
  if (neverHeals) {
    return {
      severity: ctx.isCritical && runway !== null && runway <= 60 ? 'p1' : 'p2',
      dedupeKey,
      messageTr: compose(ctx, runway, describeKind(ctx.kind)),
      runwayMinutes: runway,
    };
  }

  if (ctx.consecutiveFailures >= 3) {
    return {
      severity: ctx.isCritical && runway === 0 ? 'p1' : 'p2',
      dedupeKey,
      messageTr: compose(ctx, runway, `${ctx.consecutiveFailures} ardışık başarısız deneme`),
      runwayMinutes: runway,
    };
  }

  return null;
}

function describeKind(kind: FailureKind): string {
  switch (kind) {
    case 'forbidden':
      return 'Erişim engellendi (403/401) — WAF davranışı değişmiş olabilir';
    case 'empty_parse':
      return 'Sayfa geldi ama hiçbir içerik çıkarılamadı — parser kırılmış olabilir';
    case 'robots_excluded':
      return 'robots.txt bu yolu kapatmış';
    case 'not_found':
      return 'Sayfa bulunamadı (404) — site yapısı değişmiş olabilir';
    case 'rate_limited':
      return 'Hız sınırına takıldık';
    case 'server_error':
      return 'Kurum sunucusu hata veriyor';
    case 'timeout':
      return 'Zaman aşımı';
    case 'connection':
      return 'Bağlantı kurulamadı';
    case 'blocked_address':
      return 'Bağlantı iç ağ adresine işaret ediyor — istek yapılmadı, sayfa incelenmeli';
    case 'too_large':
      return 'Yanıt izin verilen boyutu aştı — okunmadı';
  }
}

function compose(ctx: AlertContext, runway: number | null, what: string): string {
  const head = `${ctx.sourceNameTr}: ${what}.`;
  if (runway === null) return head;
  if (runway === 0) {
    return `${head} Yayın penceresi ŞU AN açık — büro her an bakabilir.`;
  }
  return `${head} Büro bunu ~${runway} dakika içinde bekliyor.`;
}
