import { z } from 'zod';
import {
  MAILBOX_ADMIN_ROLES,
  TRIAL_PLANS,
  requireRole,
  type AuthProvider,
} from '@mr/core';
import { chooseTrialPlan, type Database } from '@mr/db';
import { authenticate } from './authenticate.js';
import { databaseError } from './client-routes.js';
import type { HttpResponse } from './unsubscribe.js';
import { parseBody } from './validation.js';

/**
 * Choosing the package the trial runs on.
 *
 * The price table sells a five-day trial of Solo and of Büro, and a firm that
 * picked one at the door should be able to pick the other on the second
 * morning - that is what "deneme süresince paketler arasında ücretsiz
 * geçebilirsiniz" has always promised in the panel.
 *
 * Everything that could make this a way of paying nothing is decided in
 * `app.choose_trial_plan`: only a trial that is actually running, only the two
 * trialable packages, only the owner, and the end date is read rather than
 * written. This route checks the same things first so the answer is a clear
 * message instead of a database error, not because the check here is the one
 * that counts.
 */

export interface PlanDeps {
  db: Database;
  auth: AuthProvider;
  log?: (event: Record<string, unknown>) => void;
}

const schema = z
  .object({ paket: z.enum(TRIAL_PLANS, { error: '`paket` solo ya da buro olmalı.' }) })
  .strict();

/**
 * SQLSTATEs `app.choose_trial_plan` raises with a sentence for the owner:
 * restrict_violation when the package cannot hold the firm's clients or seats,
 * insufficient_privilege when the trial is not running.
 */
const PLAN_REFUSAL_STATUS: Record<string, number> = {
  '23001': 409,
  '42501': 403,
};

function json(status: number, payload: unknown): HttpResponse {
  return {
    status,
    contentType: 'application/json; charset=utf-8',
    body: JSON.stringify(payload),
    headers: { 'Cache-Control': 'no-store, private' },
  };
}

/** PATCH /paket - switch the running trial between Solo and Büro. */
export async function patchPlan(
  deps: PlanDeps,
  authorization: string | undefined,
  body: unknown,
): Promise<HttpResponse> {
  const user = await authenticate(deps, authorization);
  requireRole(user, MAILBOX_ADMIN_ROLES, 'paket değiştirme');

  const parsed = parseBody(schema, body);
  if (!parsed.ok) return parsed.response;

  let chosen: Awaited<ReturnType<typeof chooseTrialPlan>>;
  try {
    chosen = await chooseTrialPlan(deps.db, user.orgId, {
      userId: user.userId,
      planKey: parsed.data.paket,
    });
  } catch (error) {
    // The database's refusals are written for the owner who hit them: the
    // package cannot hold the firm as it is (with the number to get under), or
    // the trial is not running. Until 2026-10-05 every one of them reached the
    // panel as "Beklenmeyen hata".
    const refusal = databaseError(error);
    const status = refusal ? PLAN_REFUSAL_STATUS[refusal.code] : undefined;
    if (refusal && status !== undefined) return json(status, { error: refusal.message });
    throw error;
  }

  deps.log?.({ event: 'trial_plan_chosen', orgId: user.orgId, planKey: chosen.planKey });

  return json(200, {
    paket: chosen.planKey,
    denemeBitis: chosen.trialEndsAt?.toISOString() ?? null,
    notTr:
      chosen.planKey === 'buro'
        ? 'Büro paketine geçtiniz: altı kişiye kadar ekip ve 200 müvekkile kadar liste.'
        : 'Solo paketine geçtiniz: yalnızca siz ve 50 müvekkile kadar liste.',
    // Switching packages does not buy a day, and saying so stops it being tried.
    sureTr: 'Paket değişikliği deneme süresini uzatmaz.',
  });
}
