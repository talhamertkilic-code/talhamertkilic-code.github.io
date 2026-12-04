import { APPROVER_ROLES, ValidationError, requireRole, topicSchema } from '@mr/core';
import {
  decideRelevanceRule,
  listRelevanceRules,
  relevanceSuggestions,
  setRelevanceRuleState,
} from '@mr/db';
import { z } from 'zod';
import type { DraftDeps } from './draft-routes.js';
import { authenticate } from './oauth-routes.js';
import type { HttpResponse } from './unsubscribe.js';
import { parseBody } from './validation.js';

/**
 * What the inbox has learned from the firm's discards, and what the firm
 * decided about it.
 *
 * Reading is open to everyone in the firm; deciding is not. A rule changes what
 * the lawyers are notified about, and an assistant cannot decide what a lawyer
 * stops hearing of - the same line approval draws.
 */

function json(status: number, payload: unknown): HttpResponse {
  return {
    status,
    contentType: 'application/json; charset=utf-8',
    body: JSON.stringify(payload),
    headers: { 'Cache-Control': 'no-store, private' },
  };
}

const decision = z.enum(['uygula', 'reddet'], {
  error: '`karar` "uygula" (düşük önceliğe al) veya "reddet" (sorma) olmalı.',
});

const decideSchema = z.discriminatedUnion(
  'tur',
  [
    z.object({
      tur: z.literal('konu'),
      konu: topicSchema,
      karar: decision,
    }),
    z.object({
      tur: z.literal('kaynak'),
      kaynakId: z.uuid({ error: '`kaynakId` geçerli bir kimlik olmalı.' }),
      karar: decision,
    }),
  ],
  { error: '`tur` "konu" veya "kaynak" olmalı.' },
);

const switchSchema = z.object({
  durum: z.enum(['acik', 'kapali'], { error: '`durum` "acik" veya "kapali" olmalı.' }),
});

function movedNote(count: number, state: 'active' | 'declined'): string {
  if (count === 0) {
    return state === 'active'
      ? 'Kural kaydedildi. Şu an bekleyen eşleşen taslak yok; yenileri doğrudan düşük önceliğe düşecek.'
      : 'Kaydedildi. Bu öneriyi bir daha göstermeyeceğiz.';
  }
  return state === 'active'
    ? `${count} bekleyen taslak düşük önceliğe alındı. Kutunuzda duruyorlar; bildirim e-postasında sayılmayacaklar.`
    : `${count} taslak normal önceliğe döndü.`;
}

/** GET /ayarlar/oncelik - suggestions waiting for a decision, and the rules in force. */
export async function getRelevance(
  deps: DraftDeps,
  authorization: string | undefined,
): Promise<HttpResponse> {
  const user = await authenticate(deps, authorization);
  const suggestions = await relevanceSuggestions(deps.db, user.orgId);
  const rules = await listRelevanceRules(deps.db, user.orgId);
  return json(200, {
    oneriler: suggestions,
    kurallar: rules,
    // So a screen can say "you can decide" or "a lawyer decides" without a
    // second request.
    karardaYetkili: (APPROVER_ROLES as readonly string[]).includes(user.role),
  });
}

/** POST /ayarlar/oncelik - accept or decline a suggestion. */
export async function postRelevanceDecision(
  deps: DraftDeps,
  authorization: string | undefined,
  body: unknown,
): Promise<HttpResponse> {
  const user = await authenticate(deps, authorization);
  requireRole(user, APPROVER_ROLES, 'öncelik kuralı belirleme');

  const parsed = parseBody(decideSchema, body ?? {});
  if (!parsed.ok) return parsed.response;
  const input = parsed.data;
  const state = input.karar === 'uygula' ? 'active' : 'declined';

  try {
    const result = await decideRelevanceRule(deps.db, user.orgId, {
      kind: input.tur === 'konu' ? 'topic' : 'source',
      ...(input.tur === 'konu' ? { topic: input.konu } : { sourceId: input.kaynakId }),
      state,
      userId: user.userId,
    });
    deps.log?.({
      event: 'relevance_rule_decided',
      orgId: user.orgId,
      ruleId: result.ruleId,
      state,
      reprioritised: result.reprioritised,
    });
    return json(200, {
      kuralId: result.ruleId,
      etkilenen: result.reprioritised,
      notTr: movedNote(result.reprioritised, state),
    });
  } catch (error) {
    if (error instanceof ValidationError) return json(400, { error: error.message });
    throw error;
  }
}

/** PATCH /ayarlar/oncelik/:id - switch a rule off, or back on. */
export async function patchRelevanceRule(
  deps: DraftDeps,
  authorization: string | undefined,
  ruleId: string,
  body: unknown,
): Promise<HttpResponse> {
  const user = await authenticate(deps, authorization);
  requireRole(user, APPROVER_ROLES, 'öncelik kuralı değiştirme');

  const parsed = parseBody(switchSchema, body ?? {});
  if (!parsed.ok) return parsed.response;
  const state = parsed.data.durum === 'acik' ? 'active' : 'declined';

  const result = await setRelevanceRuleState(deps.db, user.orgId, { ruleId, state, userId: user.userId });
  if (!result.found) return json(404, { error: 'Kural bulunamadı.' });

  deps.log?.({ event: 'relevance_rule_switched', orgId: user.orgId, ruleId, state });
  return json(200, { etkilenen: result.reprioritised, notTr: movedNote(result.reprioritised, state) });
}
