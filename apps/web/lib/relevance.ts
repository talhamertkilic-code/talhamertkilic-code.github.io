import { TOPIC_LABELS_TR, type Topic } from './taxonomy';

/**
 * What the inbox learns from a firm's discards, as the screens show it.
 *
 * The authority is the database - `relevanceSuggestions` and
 * `app.demoting_rule` in packages/db. These are the same rules in the browser,
 * so the stand-in panel behaves the way the API will, and a screen can say what
 * a rule would do before anyone accepts it.
 *
 * Three promises, the same here as there:
 *   - nothing is moved aside without a lawyer saying so;
 *   - a critical instrument is never moved aside, whatever the rules say;
 *   - "the summary was wrong" never teaches the inbox to hide a regulation.
 */

export type DiscardReasonKey = 'konu_ilgisiz' | 'kaynak_ilgisiz' | 'onemsiz' | 'ozet_hatali' | 'mukerrer' | 'diger';

export interface DiscardReason {
  key: DiscardReasonKey;
  labelTr: string;
  hintTr: string;
  /** What the inbox can learn from it; null when it says something about us instead. */
  teaches: 'topic' | 'source' | null;
}

/** The API's `neden` values, in the order the dialog offers them. */
export const DISCARD_REASONS: readonly DiscardReason[] = [
  { key: 'konu_ilgisiz', labelTr: 'Konumuz değil', hintTr: 'Bu alanda çalışmıyoruz.', teaches: 'topic' },
  {
    key: 'kaynak_ilgisiz',
    labelTr: 'Bu kaynağı izlememiz gerekmiyor',
    hintTr: 'Bu kurumun yayınları bizi ilgilendirmiyor.',
    teaches: 'source',
  },
  { key: 'onemsiz', labelTr: 'Rutin, işlem gerektirmiyor', hintTr: 'Konumuz, ama bu tür yayınlar önemsiz.', teaches: 'topic' },
  {
    key: 'ozet_hatali',
    labelTr: 'Özet hatalı',
    hintTr: 'Bize iletilir; kutunuzun sıralamasını değiştirmez.',
    teaches: null,
  },
  { key: 'mukerrer', labelTr: 'Mükerrer', hintTr: 'Aynı yayın başka bir kayıtla da geldi.', teaches: null },
  { key: 'diger', labelTr: 'Diğer', hintTr: 'Kısa bir not yazın.', teaches: null },
];

export function discardReason(key: DiscardReasonKey): DiscardReason {
  const found = DISCARD_REASONS.find((r) => r.key === key);
  if (!found) throw new Error(`unknown discard reason ${key}`);
  return found;
}

export interface RelevanceRule {
  id: string;
  kind: 'topic' | 'source';
  topic: Topic | null;
  sourceNameTr: string | null;
  /** `declined`: a suggestion the firm said no to, or a rule it switched off. Not asked again. */
  state: 'active' | 'declined';
  decidedAt: string;
}

/** One decision in the window: an approval, or a discard with its reason. */
export interface Decision {
  topics: readonly Topic[];
  sourceNameTr: string;
  outcome: 'approved' | 'discarded';
  reason?: DiscardReasonKey;
  at: string;
}

export interface Suggestion {
  kind: 'topic' | 'source';
  topic: Topic | null;
  sourceNameTr: string | null;
  /** Discards in the window that said "we do not need this". */
  discarded: number;
}

export const SUGGESTION_MIN_DISCARDS = 3;
export const SUGGESTION_WINDOW_DAYS = 30;

const TOPIC_REASONS: readonly DiscardReasonKey[] = ['konu_ilgisiz', 'onemsiz'];

/**
 * What a firm's own decisions suggest: a subject closed three times in thirty
 * days as "not ours" or "routine" and approved none of the time; a source closed
 * three times as "not a source we need", with nothing from it approved. Anything
 * already decided - an active rule or a declined suggestion - is not suggested.
 */
export function suggestionsFrom(
  decisions: readonly Decision[],
  rules: readonly RelevanceRule[],
  now: Date,
): Suggestion[] {
  const since = now.getTime() - SUGGESTION_WINDOW_DAYS * 86_400_000;
  const recent = decisions.filter((d) => new Date(d.at).getTime() >= since);

  const topics = new Map<Topic, { discarded: number; approved: number }>();
  const sources = new Map<string, { discarded: number; approved: number }>();
  for (const d of recent) {
    for (const topic of d.topics) {
      const e = topics.get(topic) ?? { discarded: 0, approved: 0 };
      if (d.outcome === 'approved') e.approved += 1;
      else if (d.reason && TOPIC_REASONS.includes(d.reason)) e.discarded += 1;
      topics.set(topic, e);
    }
    const e = sources.get(d.sourceNameTr) ?? { discarded: 0, approved: 0 };
    if (d.outcome === 'approved') e.approved += 1;
    else if (d.reason === 'kaynak_ilgisiz') e.discarded += 1;
    sources.set(d.sourceNameTr, e);
  }

  const decided = (kind: 'topic' | 'source', subject: string) =>
    rules.some((r) => r.kind === kind && (kind === 'topic' ? r.topic === subject : r.sourceNameTr === subject));

  const out: Suggestion[] = [];
  for (const [topic, e] of topics) {
    if (e.discarded >= SUGGESTION_MIN_DISCARDS && e.approved === 0 && !decided('topic', topic)) {
      out.push({ kind: 'topic', topic, sourceNameTr: null, discarded: e.discarded });
    }
  }
  for (const [source, e] of sources) {
    if (e.discarded >= SUGGESTION_MIN_DISCARDS && e.approved === 0 && !decided('source', source)) {
      out.push({ kind: 'source', topic: null, sourceNameTr: source, discarded: e.discarded });
    }
  }
  return out.sort((a, b) => b.discarded - a.discarded);
}

/**
 * The rule that moves this publication aside, or null. A source rule covers
 * everything from the source; topic rules cover a publication only when every
 * one of its topics is covered - tax and real estate still reaches a firm that
 * moved real estate aside. A critical one is never moved aside, and neither is
 * one citing a law on the firm's watch list.
 */
export function demotingRule(
  change: { topics: readonly Topic[]; sourceNameTr: string; urgency: string; citesWatchedLaw?: boolean },
  rules: readonly RelevanceRule[],
): RelevanceRule | null {
  if (change.urgency === 'critical' || change.citesWatchedLaw) return null;
  const active = rules.filter((r) => r.state === 'active');
  const bySource = active.find((r) => r.kind === 'source' && r.sourceNameTr === change.sourceNameTr);
  if (bySource) return bySource;
  if (change.topics.length === 0) return null;
  const byTopic = new Map(active.filter((r) => r.kind === 'topic' && r.topic).map((r) => [r.topic as Topic, r]));
  if (!change.topics.every((t) => byTopic.has(t))) return null;
  return byTopic.get(change.topics[0] as Topic) ?? null;
}

/** Whether a suggestion is about this publication - the moment to ask is right after its discard. */
export function suggestionConcerns(
  suggestion: Suggestion,
  change: { topics: readonly Topic[]; sourceNameTr: string },
): boolean {
  return suggestion.kind === 'topic'
    ? change.topics.includes(suggestion.topic as Topic)
    : suggestion.sourceNameTr === change.sourceNameTr;
}

export function subjectLabelTr(subject: { kind: 'topic' | 'source'; topic: Topic | null; sourceNameTr: string | null }): string {
  return subject.kind === 'topic' && subject.topic ? TOPIC_LABELS_TR[subject.topic] : subject.sourceNameTr ?? '';
}

/** The sentence that asks, with the evidence in it. */
export function suggestionSentenceTr(suggestion: Suggestion): string {
  const label = subjectLabelTr(suggestion);
  return suggestion.kind === 'topic'
    ? `Son 30 günde “${label}” konulu ${suggestion.discarded} yayını ilgisiz ya da rutin diye kapattınız; bu konuda hiçbirini onaylamadınız.`
    : `Son 30 günde ${label} kaynaklı ${suggestion.discarded} yayını “bu kaynağı izlememiz gerekmiyor” diye kapattınız; bu kaynaktan hiçbirini onaylamadınız.`;
}
