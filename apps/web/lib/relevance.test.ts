import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { CHANGES, DECISIONS, RELEVANCE_RULES, STAND_IN_NOW } from './panel-data';
import {
  DISCARD_REASONS,
  demotingRule,
  suggestionConcerns,
  suggestionsFrom,
  type Decision,
  type RelevanceRule,
} from './relevance';

/**
 * The browser's copy of the relevance rules says what the database says.
 * The database's own tests (`relevance.live.test.ts`) prove the authority;
 * these prove the copy the screens draw from.
 */

const now = new Date(STAND_IN_NOW);
const at = (daysAgo: number) => new Date(now.getTime() - daysAgo * 86_400_000).toISOString();

describe('suggestions', () => {
  it('come from the firm’s own discards: the stand-in firm is asked about family law, and only that', () => {
    expect(suggestionsFrom(DECISIONS, RELEVANCE_RULES, now)).toEqual([
      { kind: 'topic', topic: 'family_and_inheritance', sourceNameTr: null, discarded: 3 },
    ]);
  });

  it('never learn from a wrong summary or a duplicate', () => {
    const wrong: Decision[] = [1, 2, 3, 4].map((d) => ({
      topics: ['energy'],
      sourceNameTr: 'EPDK',
      outcome: 'discarded',
      reason: d % 2 ? 'ozet_hatali' : 'mukerrer',
      at: at(d),
    }));
    expect(suggestionsFrom(wrong, [], now)).toEqual([]);
  });

  it('are vetoed by a single approval on the same subject, and forget what is older than thirty days', () => {
    const closed: Decision[] = [1, 2, 3].map((d) => ({
      topics: ['insurance'],
      sourceNameTr: 'SEDDK',
      outcome: 'discarded',
      reason: 'konu_ilgisiz',
      at: at(d),
    }));
    expect(suggestionsFrom(closed, [], now)).toHaveLength(1);
    expect(
      suggestionsFrom([...closed, { topics: ['insurance'], sourceNameTr: 'SEDDK', outcome: 'approved', at: at(5) }], [], now),
    ).toEqual([]);
    expect(suggestionsFrom(closed.map((d) => ({ ...d, at: at(31) })), [], now)).toEqual([]);
  });

  it('are not repeated once the firm has decided, either way', () => {
    const declined: RelevanceRule = {
      id: 'r-x',
      kind: 'topic',
      topic: 'family_and_inheritance',
      sourceNameTr: null,
      state: 'declined',
      decidedAt: at(1),
    };
    expect(suggestionsFrom(DECISIONS, [...RELEVANCE_RULES, declined], now)).toEqual([]);
  });

  it('learn sources from "not a source we need" alone', () => {
    const closed: Decision[] = [1, 2, 3].map((d) => ({
      topics: ['energy'],
      sourceNameTr: 'EPDK',
      outcome: 'discarded',
      reason: 'kaynak_ilgisiz',
      at: at(d),
    }));
    expect(suggestionsFrom(closed, [], now)).toEqual([{ kind: 'source', topic: null, sourceNameTr: 'EPDK', discarded: 3 }]);
  });

  it('are about the publication they follow when it shares the subject', () => {
    const family = CHANGES.find((c) => c.id === 'd-5');
    const [suggestion] = suggestionsFrom(DECISIONS, RELEVANCE_RULES, now);
    expect(family && suggestion && suggestionConcerns(suggestion, family)).toBe(true);
    const payments = CHANGES.find((c) => c.id === 'd-1');
    expect(payments && suggestion && suggestionConcerns(suggestion, payments)).toBe(false);
  });
});

describe('what a rule moves aside', () => {
  const health: RelevanceRule = { id: 'r-1', kind: 'topic', topic: 'health', sourceNameTr: null, state: 'active', decidedAt: at(10) };

  it('moves the stand-in health item aside, and nothing else', () => {
    const moved = CHANGES.filter((c) => demotingRule(c, RELEVANCE_RULES)).map((c) => c.id);
    expect(moved).toEqual(['d-6']);
  });

  it('never moves a publication citing a law the firm follows', () => {
    expect(
      demotingRule({ topics: ['health'], sourceNameTr: 'Resmî Gazete', urgency: 'normal', citesWatchedLaw: true }, [health]),
    ).toBeNull();
  });

  it('never moves a critical publication', () => {
    expect(demotingRule({ topics: ['health'], sourceNameTr: 'Resmî Gazete', urgency: 'critical' }, [health])).toBeNull();
  });

  it('keeps a publication that is also about something the firm reads', () => {
    expect(demotingRule({ topics: ['health', 'tax'], sourceNameTr: 'Resmî Gazete', urgency: 'normal' }, [health])).toBeNull();
    expect(demotingRule({ topics: ['health'], sourceNameTr: 'Resmî Gazete', urgency: 'normal' }, [health])).toBe(health);
  });

  it('covers everything from a source, and ignores switched-off rules', () => {
    const source: RelevanceRule = { id: 'r-2', kind: 'source', topic: null, sourceNameTr: 'EPDK', state: 'active', decidedAt: at(2) };
    expect(demotingRule({ topics: ['tax'], sourceNameTr: 'EPDK', urgency: 'normal' }, [source])).toBe(source);
    expect(demotingRule({ topics: ['tax'], sourceNameTr: 'EPDK', urgency: 'normal' }, [{ ...source, state: 'declined' }])).toBeNull();
  });
});

describe('the reasons the dialog offers', () => {
  it('are exactly the ones the API accepts', () => {
    const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
    const routes = readFileSync(join(repoRoot, 'apps', 'api', 'src', 'draft-routes.ts'), 'utf8');
    const block = /const DISCARD_REASONS = \{([\s\S]*?)\} as const/.exec(routes)?.[1] ?? '';
    const apiKeys = [...block.matchAll(/^\s+([a-z_]+): \{/gm)].map((m) => m[1]);
    expect(apiKeys).toEqual(DISCARD_REASONS.map((r) => r.key));
  });
});
