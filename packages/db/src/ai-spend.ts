import { sql } from 'drizzle-orm';
import type { Database } from './client.js';

/**
 * What the model calls cost, and whether to keep making them.
 *
 * Until 2026-09-26 spend was attributable only to a crawl pass and had no
 * ceiling at all: `sources.daily_request_budget` counts HTTP requests for
 * politeness, and money counted nothing. A parser bug that re-summarised every
 * document would have been discovered on the invoice.
 *
 * The distinction this module exists to keep is between a **warning** and a
 * **fuse**. Stopping summarisation because the month got busy would take the
 * product away from the firm paying for it, for a reason that is our accounting
 * rather than their service. So `warn` raises an alarm and changes nothing, and
 * `stop` sits where only a bug can reach - see migration 20260926140000 for the
 * measured numbers behind each level.
 */

export type SpendVerdict = 'ok' | 'warn' | 'stop';

export interface AiSpendState {
  todayUsd: number;
  monthUsd: number;
  warnDailyUsd: number | null;
  stopDailyUsd: number | null;
  warnMonthlyUsd: number | null;
  stopMonthlyUsd: number | null;
  verdict: SpendVerdict;
}

function verdictOf(value: unknown): SpendVerdict {
  return value === 'stop' || value === 'warn' ? value : 'ok';
}

function amount(value: unknown): number {
  // numeric arrives as a string, and Number('') is 0 - which would read as
  // "nothing spent" for a value that failed to arrive.
  if (value === null || value === undefined || value === '') return 0;
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

function optionalAmount(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

export async function aiSpendState(db: Database): Promise<AiSpendState> {
  const rows = await db.execute<Record<string, unknown>>(sql`select * from app.ai_spend_state()`);
  const row = rows[0] ?? {};
  return {
    todayUsd: amount(row['today_usd']),
    monthUsd: amount(row['month_usd']),
    warnDailyUsd: optionalAmount(row['warn_daily_usd']),
    stopDailyUsd: optionalAmount(row['stop_daily_usd']),
    warnMonthlyUsd: optionalAmount(row['warn_monthly_usd']),
    stopMonthlyUsd: optionalAmount(row['stop_monthly_usd']),
    verdict: verdictOf(row['verdict']),
  };
}

export type AiCallKind = 'classify' | 'summarise' | 'translate' | 'transcribe';

export interface AiCallRecord {
  kind: AiCallKind;
  model: string;
  costUsd: number;
  /** Null for a classify call: it runs before the document row exists. */
  documentId?: string | null;
  sourceId?: string | null;
  inputTokens?: number;
  outputTokens?: number;
  cacheReadTokens?: number;
  cacheWriteTokens?: number;
}

/**
 * Record one call and learn where that leaves the budget, in one round trip.
 *
 * The caller asks before each document and records after each call, so the most
 * a fuse can overshoot by is one document - which is the right trade: checking
 * inside a call would mean estimating its cost before making it, and an estimate
 * is exactly what this table exists to replace.
 */
export async function recordAiCall(
  db: Database,
  call: AiCallRecord,
): Promise<{ todayUsd: number; monthUsd: number; verdict: SpendVerdict }> {
  const rows = await db.execute<Record<string, unknown>>(sql`
    select * from app.record_ai_call(
      ${call.kind}, ${call.model}, ${call.costUsd},
      ${call.documentId ?? null}::uuid, ${call.sourceId ?? null}::uuid,
      ${Math.round(call.inputTokens ?? 0)}, ${Math.round(call.outputTokens ?? 0)},
      ${Math.round(call.cacheReadTokens ?? 0)}, ${Math.round(call.cacheWriteTokens ?? 0)}
    )
  `);
  const row = rows[0] ?? {};
  return {
    todayUsd: amount(row['today_usd']),
    monthUsd: amount(row['month_usd']),
    verdict: verdictOf(row['verdict']),
  };
}

export interface SourceSpend {
  sourceKey: string;
  calls: number;
  documents: number;
  usd: number;
  usdPerDocument: number | null;
}

/**
 * Which source is expensive, per document.
 *
 * The number that motivated the ledger: BDDK was costing $0.23 per new document
 * against an average of $0.0522, and finding that out took a hand-written join
 * against `crawl_runs`. Length, not volume, is what makes a source expensive.
 */
export async function aiSpendBySource(
  db: Database,
  options: { days?: number } = {},
): Promise<SourceSpend[]> {
  const rows = await db.execute<Record<string, unknown>>(sql`
    select * from app.ai_spend_by_source(${options.days ?? 30})
  `);
  return [...rows].map((r) => ({
    sourceKey: String(r['source_key']),
    calls: Number(r['calls'] ?? 0),
    documents: Number(r['documents'] ?? 0),
    usd: amount(r['usd']),
    usdPerDocument: optionalAmount(r['usd_per_document']),
  }));
}
