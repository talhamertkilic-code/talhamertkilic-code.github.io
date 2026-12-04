import { z } from 'zod';
import { APPROVER_ROLES, requireRole } from '@mr/core';
import { getDeliverySettings, setDeliverySettings, type DeliverySettings } from '@mr/db';
import type { DraftDeps } from './draft-routes.js';
import { authenticate } from './oauth-routes.js';
import type { HttpResponse } from './unsubscribe.js';
import { parseBody } from './validation.js';

/**
 * When the firm's client emails go out, and in which colour.
 *
 * A lawyer's or the owner's to change: the rhythm decides when clients hear
 * from the firm, which is the firm's voice rather than an assistant's setting.
 * No name, address or signature is taken here or anywhere (red line 6); the
 * letterhead for website and Word exports stays in the firm's browser.
 */

const WEEKDAYS_TR = ['', 'Pazartesi', 'Salı', 'Çarşamba', 'Perşembe', 'Cuma', 'Cumartesi', 'Pazar'];

const patchSchema = z
  .object({
    saat: z.number().int().min(0, '`saat` 0-23 arası olmalı.').max(23, '`saat` 0-23 arası olmalı.').optional(),
    siklik: z.enum(['gunluk', 'haftalik'], { error: '`siklik` "gunluk" veya "haftalik" olmalı.' }).optional(),
    gun: z.number().int().min(1, '`gun` 1 (Pazartesi) ile 7 (Pazar) arası olmalı.').max(7, '`gun` 1 (Pazartesi) ile 7 (Pazar) arası olmalı.').optional(),
    markaRengi: z
      .string()
      .regex(/^#[0-9a-fA-F]{6}$/, '`markaRengi` #RRGGBB biçiminde olmalı.')
      .transform((v) => v.toLowerCase())
      .nullable()
      .optional(),
  })
  .strict()
  .refine((v) => Object.keys(v).length > 0, 'Değiştirilecek bir alan gönderin.');

function json(status: number, payload: unknown): HttpResponse {
  return {
    status,
    contentType: 'application/json; charset=utf-8',
    body: JSON.stringify(payload),
    headers: { 'Cache-Control': 'no-store, private' },
  };
}

function view(s: DeliverySettings): Record<string, unknown> {
  return {
    saat: s.digestHourLocal,
    siklik: s.digestCadence === 'weekly' ? 'haftalik' : 'gunluk',
    gun: s.digestWeekday,
    markaRengi: s.brandColor,
    // Built so that no hour needs a suffix: Turkish writes 18:00'de, 09:00'da, 13:00'te.
    notTr:
      s.digestCadence === 'weekly'
        ? `Haftada bir: ${WEEKDAYS_TR[s.digestWeekday]}, saat ${String(s.digestHourLocal).padStart(2, '0')}:00. O hafta onayladıklarınızla tek e-posta; acil olanlar onaylanınca hemen gider.`
        : `Her gün, saat ${String(s.digestHourLocal).padStart(2, '0')}:00: o gün onayladıklarınızla tek e-posta. Acil olanlar onaylanınca hemen gider.`,
  };
}

/** GET /ayarlar/gonderim */
export async function getDeliverySettingsRoute(
  deps: DraftDeps,
  authorization: string | undefined,
): Promise<HttpResponse> {
  const user = await authenticate(deps, authorization);
  return json(200, view(await getDeliverySettings(deps.db, user.orgId)));
}

/** PATCH /ayarlar/gonderim - absent means unchanged; `markaRengi: null` removes the colour. */
export async function patchDeliverySettingsRoute(
  deps: DraftDeps,
  authorization: string | undefined,
  body: unknown,
): Promise<HttpResponse> {
  const user = await authenticate(deps, authorization);
  requireRole(user, APPROVER_ROLES, 'müvekkil e-postası ayarı değiştirme');

  const parsed = parseBody(patchSchema, body ?? {});
  if (!parsed.ok) return parsed.response;
  const input = parsed.data;

  const saved = await setDeliverySettings(deps.db, user.orgId, {
    ...(input.saat !== undefined ? { digestHourLocal: input.saat } : {}),
    ...(input.siklik ? { digestCadence: input.siklik === 'haftalik' ? 'weekly' : 'daily' } : {}),
    ...(input.gun !== undefined ? { digestWeekday: input.gun } : {}),
    ...(input.markaRengi !== undefined ? { brandColor: input.markaRengi } : {}),
  });
  deps.log?.({ event: 'delivery_settings_changed', orgId: user.orgId, cadence: saved.digestCadence });
  return json(200, view(saved));
}
