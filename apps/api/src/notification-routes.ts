import { z } from 'zod';
import { ValidationError, type AuthProvider } from '@mr/core';
import {
  getNotificationPreference,
  setNotificationPreference,
  type Database,
  type NotificationPreference,
} from '@mr/db';
import { authenticate } from './authenticate.js';
import type { HttpResponse } from './unsubscribe.js';

/**
 * How often a member hears that something is waiting.
 *
 * Every notification we send names this address, so the link has to lead
 * somewhere: an email that says "to turn these off, go here" and then 404s is
 * worse than one with no link at all, because the reader's only remaining option
 * is to mark it spam.
 *
 * No role check. A preference belongs to the person who receives the mail, not
 * to the firm, and there is no version of this where a partner sets what lands in
 * an associate's inbox.
 */

export interface NotificationDeps {
  db: Database;
  auth: AuthProvider;
  log?: (event: Record<string, unknown>) => void;
}

/**
 * Everything about the request body is from outside, so it is parsed rather than
 * trusted. Each field is optional and absent means unchanged - a settings screen
 * that sends one toggle must not silently reset the other two.
 */
const patchSchema = z
  .object({
    siklik: z.enum(['immediate', 'daily', 'off']).optional(),
    gunlukSaat: z.number().int().min(0).max(23).optional(),
    kritikHemen: z.boolean().optional(),
    /**
     * Where to send it. The only address the product holds about a member, and
     * it is theirs to give: identity is a username and a password hash, so
     * there is nothing to fall back on when this is empty. Since 2026-10-05 it
     * is also where a password reset code goes (`20261005100000`).
     *
     * An empty string removes it, which is a different instruction from not
     * mentioning the field - the second means "leave my address alone".
     *
     * Trimmed before it is judged: an address pasted with a trailing space is
     * the same address, and refusing it was a 400 nobody could see the reason for.
     */
    bildirimAdresi: z
      .string()
      .trim()
      .pipe(z.union([z.email({ error: 'Geçerli bir e-posta adresi yazın.' }).max(254), z.literal('')]))
      .optional(),
  })
  .strict();

function json(status: number, payload: unknown): HttpResponse {
  return {
    status,
    contentType: 'application/json; charset=utf-8',
    body: JSON.stringify(payload),
    headers: { 'Cache-Control': 'no-store, private' },
  };
}

const CADENCE_TR: Record<NotificationPreference['cadence'], string> = {
  immediate: 'Her yeni taslakta ayrı bildirim.',
  daily: 'Günde bir kez, seçtiğiniz saatte tek bildirim.',
  off: 'Bildirim gönderilmiyor.',
};

function view(preference: NotificationPreference): Record<string, unknown> {
  return {
    siklik: preference.cadence,
    gunlukSaat: preference.dailyHourLocal,
    kritikHemen: preference.criticalImmediately,
    bildirimAdresi: preference.notifyEmail,
    sonBildirim: preference.lastNotifiedAt?.toISOString() ?? null,
    aciklamaTr:
      preference.notifyEmail === null
        ? 'Bildirim adresi verilmedi: bekleyen taslakları yalnızca panelde görürsünüz ve şifrenizi ' +
          'unutursanız e-postayla kod alamazsınız. E-posta adresinizi tutmuyoruz; isterseniz buraya bir adres yazın.'
        : CADENCE_TR[preference.cadence] +
          (preference.criticalImmediately && preference.cadence !== 'immediate'
            ? ' Süresi olan kritik bir düzenleme çıkarsa beklemeden haber verilir.'
            : ''),
    // The lawyer email carries counts and never a client's name or a summary's
    // text; saying so here is part of the promise the KVKK notice makes.
    notTr:
      'Bildirim e-postası yalnızca kaç taslağın beklediğini söyler; ' +
      'metin ve müvekkil bilgisi e-postaya konmaz, panelde görülür.',
  };
}

/**
 * A member with no row receives nothing, so the honest answer is "off" and not
 * the column defaults.
 *
 * It should not happen - a trigger on `memberships` writes the row when somebody
 * joins - which is exactly why it must not be papered over: showing "daily,
 * 08:00" to somebody who is in fact being told nothing would hide the failure
 * behind a plausible screen.
 */
const NOT_CONFIGURED = {
  siklik: 'off' as const,
  gunlukSaat: 8,
  kritikHemen: false,
  sonBildirim: null,
  aciklamaTr: 'Bildirim gönderilmiyor.',
  notTr:
    'Bu hesap için bildirim tercihi bulunamadı; şu an hiçbir bildirim gönderilmiyor. ' +
    'Aşağıdan bir sıklık seçtiğinizde tercih oluşturulur.',
};

/** GET /ayarlar/bildirimler */
export async function getNotificationSettings(
  deps: NotificationDeps,
  authorization: string | undefined,
): Promise<HttpResponse> {
  const user = await authenticate(deps, authorization);
  const preference = await getNotificationPreference(deps.db, user.orgId, user.userId);

  return json(200, preference ? view(preference) : NOT_CONFIGURED);
}

/** PATCH /ayarlar/bildirimler */
export async function patchNotificationSettings(
  deps: NotificationDeps,
  authorization: string | undefined,
  body: unknown,
): Promise<HttpResponse> {
  const user = await authenticate(deps, authorization);

  const parsed = patchSchema.safeParse(body ?? {});
  if (!parsed.success) {
    const first = parsed.error.issues[0];
    return json(400, {
      error: `Geçersiz alan: ${first?.path.join('.') || 'gövde'} — ${first?.message ?? 'beklenmeyen değer'}`,
    });
  }

  const input = parsed.data;
  if (Object.keys(input).length === 0) {
    return json(400, { error: 'Değiştirilecek bir alan gönderin: siklik, gunlukSaat, kritikHemen veya bildirimAdresi.' });
  }

  const updated = await setNotificationPreference(deps.db, user.orgId, user.userId, {
    ...(input.siklik !== undefined ? { cadence: input.siklik } : {}),
    ...(input.gunlukSaat !== undefined ? { dailyHourLocal: input.gunlukSaat } : {}),
    ...(input.kritikHemen !== undefined ? { criticalImmediately: input.kritikHemen } : {}),
    ...(input.bildirimAdresi !== undefined ? { notifyEmail: input.bildirimAdresi } : {}),
  });

  if (!updated) {
    // The insert is `on conflict do nothing` under RLS, so nothing coming back
    // means the row belongs to another firm or the membership is gone. Either way
    // it is not this caller's to change.
    throw new ValidationError('Bildirim tercihi bulunamadı.');
  }

  // The values, never the person: an org id and a user id are identifiers, and a
  // log line that carried the address would put personal data in a place with a
  // different retention rule from the one that governs it.
  deps.log?.({
    event: 'notification_preference_changed',
    orgId: user.orgId,
    userId: user.userId,
    cadence: updated.cadence,
    dailyHourLocal: updated.dailyHourLocal,
    criticalImmediately: updated.criticalImmediately,
  });

  return json(200, view(updated));
}
