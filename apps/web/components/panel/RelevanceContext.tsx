'use client';

import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from 'react';
import {
  CHANGES,
  DECISIONS,
  RELEVANCE_RULES,
  STAND_IN_NOW,
  type DraftStatus,
  type PublishedChange,
} from '@/lib/panel-data';
import {
  demotingRule,
  suggestionConcerns,
  suggestionsFrom,
  type Decision,
  type DiscardReasonKey,
  type RelevanceRule,
  type Suggestion,
} from '@/lib/relevance';

/**
 * What the inbox has learned, shared by every screen that shows it: the inbox
 * tabs and the rail's count, the review screen's "İlgilendirmiyor", and the
 * rules in Settings.
 *
 * Fed by the stand-in data today. Wired to the API, `discard` is
 * `POST /taslaklar/:id/reddet` (whose reply carries the suggestions), `decide`
 * is `POST /ayarlar/oncelik` and `setRuleState` is `PATCH /ayarlar/oncelik/:id`;
 * the priority of each draft then comes with the draft instead of being worked
 * out here.
 */

export interface Closed {
  reason: DiscardReasonKey;
  note: string;
  at: string;
}

interface RelevanceState {
  rules: RelevanceRule[];
  suggestions: Suggestion[];
  statusOf: (change: PublishedChange) => DraftStatus;
  closedOf: (change: PublishedChange) => Closed | null;
  /** The rule holding an open publication in low priority, or null. */
  demotedBy: (change: PublishedChange) => RelevanceRule | null;
  /** Open and not moved aside - the number the rail and the header show. */
  waiting: number;
  lowWaiting: number;
  /** Close a publication; answers with the suggestion it completed, if it concerns this one. */
  discard: (change: PublishedChange, reason: DiscardReasonKey, note: string) => Suggestion | null;
  decide: (suggestion: Suggestion, accept: boolean) => { moved: number };
  /**
   * What the last decision did, said once. Held here because the card that
   * asked disappears with the question it asked.
   */
  notice: string | null;
  clearNotice: () => void;
  setRuleState: (ruleId: string, state: RelevanceRule['state']) => { moved: number };
  /** Open publications a rule holds in low priority right now. */
  heldBy: (ruleId: string) => number;
}

const RelevanceContext = createContext<RelevanceState | null>(null);

const OPEN: readonly DraftStatus[] = ['pending_review', 'edited'];

function lowOpen(
  rules: readonly RelevanceRule[],
  closed: Record<string, Closed>,
): Map<string, RelevanceRule> {
  const out = new Map<string, RelevanceRule>();
  for (const change of CHANGES) {
    if (closed[change.id] || !OPEN.includes(change.status)) continue;
    const rule = demotingRule(change, rules);
    if (rule) out.set(change.id, rule);
  }
  return out;
}

function movedBetween(before: Map<string, RelevanceRule>, after: Map<string, RelevanceRule>): number {
  let moved = 0;
  for (const id of new Set([...before.keys(), ...after.keys()])) {
    if (before.has(id) !== after.has(id)) moved += 1;
  }
  return moved;
}

export function RelevanceProvider({ children }: { children: ReactNode }) {
  const [rules, setRules] = useState<RelevanceRule[]>(RELEVANCE_RULES);
  const [decisions, setDecisions] = useState<Decision[]>(DECISIONS);
  const [closed, setClosed] = useState<Record<string, Closed>>({});
  const [notice, setNotice] = useState<string | null>(null);

  const now = useMemo(() => new Date(STAND_IN_NOW), []);
  const suggestions = useMemo(() => suggestionsFrom(decisions, rules, now), [decisions, rules, now]);
  const low = useMemo(() => lowOpen(rules, closed), [rules, closed]);

  const discard = useCallback(
    (change: PublishedChange, reason: DiscardReasonKey, note: string) => {
      const at = new Date().toISOString();
      const next: Decision[] = [
        ...decisions,
        { topics: change.topics, sourceNameTr: change.sourceNameTr, outcome: 'discarded', reason, at: STAND_IN_NOW },
      ];
      setDecisions(next);
      setClosed((prev) => ({ ...prev, [change.id]: { reason, note, at } }));
      return suggestionsFrom(next, rules, now).find((s) => suggestionConcerns(s, change)) ?? null;
    },
    [decisions, rules, now],
  );

  const decide = useCallback(
    (suggestion: Suggestion, accept: boolean) => {
      const rule: RelevanceRule = {
        id: `r-${rules.length + 1}`,
        kind: suggestion.kind,
        topic: suggestion.topic,
        sourceNameTr: suggestion.sourceNameTr,
        state: accept ? 'active' : 'declined',
        decidedAt: new Date().toISOString(),
      };
      const next = [...rules, rule];
      setRules(next);
      const moved = movedBetween(low, lowOpen(next, closed));
      setNotice(
        !accept
          ? 'Tamam, bunu bir daha sormayacağız.'
          : moved > 0
            ? `${moved} bekleyen yayın düşük önceliğe alındı. Yenileri de doğrudan oraya düşecek.`
            : 'Kural kaydedildi. Bundan sonraki yayınlar doğrudan düşük önceliğe düşecek.',
      );
      return { moved };
    },
    [rules, low, closed],
  );

  const clearNotice = useCallback(() => setNotice(null), []);

  const setRuleState = useCallback(
    (ruleId: string, state: RelevanceRule['state']) => {
      const next = rules.map((r) => (r.id === ruleId ? { ...r, state, decidedAt: new Date().toISOString() } : r));
      setRules(next);
      return { moved: movedBetween(low, lowOpen(next, closed)) };
    },
    [rules, low, closed],
  );

  const value = useMemo<RelevanceState>(() => {
    const statusOf = (change: PublishedChange): DraftStatus => (closed[change.id] ? 'discarded' : change.status);
    const open = CHANGES.filter((c) => OPEN.includes(statusOf(c)));
    return {
      rules,
      suggestions,
      statusOf,
      closedOf: (change) => closed[change.id] ?? null,
      demotedBy: (change) => low.get(change.id) ?? null,
      waiting: open.filter((c) => !low.has(c.id)).length,
      lowWaiting: open.filter((c) => low.has(c.id)).length,
      discard,
      decide,
      notice,
      clearNotice,
      setRuleState,
      heldBy: (ruleId) => [...low.values()].filter((r) => r.id === ruleId).length,
    };
  }, [rules, suggestions, closed, low, discard, decide, notice, clearNotice, setRuleState]);

  return <RelevanceContext.Provider value={value}>{children}</RelevanceContext.Provider>;
}

export function useRelevance(): RelevanceState {
  const state = useContext(RelevanceContext);
  if (!state) throw new Error('useRelevance outside RelevanceProvider');
  return state;
}
