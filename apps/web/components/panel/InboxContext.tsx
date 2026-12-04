'use client';

import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from 'react';
import {
  CHANGES,
  DECISIONS,
  RELEVANCE_RULES,
  STAND_IN_NOW,
  WATCHED_LAWS,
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
 * The state of the firm's drafts, shared by every screen that shows it: the
 * inbox tabs and the rail's count, the review screen's approval and
 * "İlgilendirmiyor", the weekly compilation, and the rules in Settings.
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

/** What a lawyer approved: the text as it stood, and when. */
export interface Approval {
  at: string;
  subject: string;
  body: string;
  /** The summary style's key, for the English that goes with it. */
  style: string;
  styleNameTr: string;
  /** Clients the approval covers; null for an example approved before this session. */
  recipients: number | null;
  queued: boolean;
}

interface RelevanceState {
  rules: RelevanceRule[];
  suggestions: Suggestion[];
  statusOf: (change: PublishedChange) => DraftStatus;
  closedOf: (change: PublishedChange) => Closed | null;
  approvalOf: (change: PublishedChange) => Approval | null;
  approve: (change: PublishedChange, approval: Approval) => void;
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
  /** The laws the firm follows (`/mevzuat/takip`). */
  watched: number[];
  /** Laws on the list that this publication cites or amends. */
  watchedOf: (change: PublishedChange) => number[];
  watch: (law: number) => { moved: number };
  unwatch: (law: number) => { moved: number };
}

const InboxContext = createContext<RelevanceState | null>(null);

const OPEN: readonly DraftStatus[] = ['pending_review', 'edited'];

function lowOpen(
  rules: readonly RelevanceRule[],
  closed: Record<string, unknown>,
  watched: readonly number[],
): Map<string, RelevanceRule> {
  const out = new Map<string, RelevanceRule>();
  for (const change of CHANGES) {
    if (closed[change.id] || !OPEN.includes(change.status)) continue;
    const citesWatchedLaw = change.lawRefs.some((r) => watched.includes(r.number));
    const rule = demotingRule({ ...change, citesWatchedLaw }, rules);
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

export function InboxProvider({ children }: { children: ReactNode }) {
  const [rules, setRules] = useState<RelevanceRule[]>(RELEVANCE_RULES);
  const [decisions, setDecisions] = useState<Decision[]>(DECISIONS);
  const [closed, setClosed] = useState<Record<string, Closed>>({});
  const [notice, setNotice] = useState<string | null>(null);
  const [approvals, setApprovals] = useState<Record<string, Approval>>({});
  const [watched, setWatched] = useState<number[]>(WATCHED_LAWS);

  const now = useMemo(() => new Date(STAND_IN_NOW), []);
  const suggestions = useMemo(() => suggestionsFrom(decisions, rules, now), [decisions, rules, now]);
  // Closed or approved in this session: no longer waiting, so no longer low.
  const decidedIds = useMemo(() => ({ ...closed, ...approvals }), [closed, approvals]);
  const low = useMemo(() => lowOpen(rules, decidedIds, watched), [rules, decidedIds, watched]);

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
      const moved = movedBetween(low, lowOpen(next, decidedIds, watched));
      setNotice(
        !accept
          ? 'Tamam, bunu bir daha sormayacağız.'
          : moved > 0
            ? `${moved} bekleyen yayın düşük önceliğe alındı. Yenileri de doğrudan oraya düşecek.`
            : 'Kural kaydedildi. Bundan sonraki yayınlar doğrudan düşük önceliğe düşecek.',
      );
      return { moved };
    },
    [rules, low, decidedIds, watched],
  );

  const clearNotice = useCallback(() => setNotice(null), []);

  const approve = useCallback((change: PublishedChange, approval: Approval) => {
    setApprovals((prev) => ({ ...prev, [change.id]: approval }));
  }, []);

  const setRuleState = useCallback(
    (ruleId: string, state: RelevanceRule['state']) => {
      const next = rules.map((r) => (r.id === ruleId ? { ...r, state, decidedAt: new Date().toISOString() } : r));
      setRules(next);
      return { moved: movedBetween(low, lowOpen(next, decidedIds, watched)) };
    },
    [rules, low, decidedIds, watched],
  );

  const watch = useCallback(
    (law: number) => {
      if (watched.includes(law)) return { moved: 0 };
      const next = [...watched, law].sort((a, b) => a - b);
      setWatched(next);
      return { moved: movedBetween(low, lowOpen(rules, decidedIds, next)) };
    },
    [watched, low, rules, decidedIds],
  );

  const unwatch = useCallback(
    (law: number) => {
      const next = watched.filter((n) => n !== law);
      setWatched(next);
      return { moved: movedBetween(low, lowOpen(rules, decidedIds, next)) };
    },
    [watched, low, rules, decidedIds],
  );

  const value = useMemo<RelevanceState>(() => {
    const statusOf = (change: PublishedChange): DraftStatus =>
      closed[change.id] ? 'discarded' : approvals[change.id] ? 'approved' : change.status;
    const approvalOf = (change: PublishedChange): Approval | null =>
      approvals[change.id] ??
      (change.status === 'approved' && change.approvedAt
        ? {
            at: change.approvedAt,
            subject: change.flash.subjectTr,
            body: change.flash.bodyTr,
            style: change.flash.style,
            styleNameTr: change.flash.styleNameTr,
            recipients: null,
            queued: true,
          }
        : null);
    const open = CHANGES.filter((c) => OPEN.includes(statusOf(c)));
    return {
      rules,
      suggestions,
      statusOf,
      closedOf: (change) => closed[change.id] ?? null,
      approvalOf,
      approve,
      demotedBy: (change) => low.get(change.id) ?? null,
      waiting: open.filter((c) => !low.has(c.id)).length,
      lowWaiting: open.filter((c) => low.has(c.id)).length,
      discard,
      decide,
      notice,
      clearNotice,
      setRuleState,
      heldBy: (ruleId) => [...low.values()].filter((r) => r.id === ruleId).length,
      watched,
      watchedOf: (change) => change.lawRefs.map((r) => r.number).filter((n) => watched.includes(n)),
      watch,
      unwatch,
    };
  }, [rules, suggestions, closed, approvals, low, discard, decide, notice, clearNotice, approve, setRuleState, watched, watch, unwatch]);

  return <InboxContext.Provider value={value}>{children}</InboxContext.Provider>;
}

export function useInbox(): RelevanceState {
  const state = useContext(InboxContext);
  if (!state) throw new Error('useInbox outside InboxProvider');
  return state;
}
