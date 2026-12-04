import { sql } from 'drizzle-orm';
import type { Database } from './client.js';
import { withTenant } from './client.js';

/**
 * How a firm's client emails go out: when, how often, and in which colour.
 *
 * A firm with no settings row has the defaults - every evening at 18:00, no
 * colour - and `app.due_digest_bundles` reads the same defaults, so no firm
 * depends on having opened a settings page to have its approved work sent.
 */

export type DigestCadence = 'daily' | 'weekly';

export interface DeliverySettings {
  /** Istanbul local hour, 0-23. */
  digestHourLocal: number;
  digestCadence: DigestCadence;
  /** ISO day of the week, Monday = 1; used when the cadence is weekly. */
  digestWeekday: number;
  /** `#rrggbb` or null. */
  brandColor: string | null;
}

export const DEFAULT_DELIVERY_SETTINGS: DeliverySettings = {
  digestHourLocal: 18,
  digestCadence: 'daily',
  digestWeekday: 5,
  brandColor: null,
};

function fromRow(row: Record<string, unknown> | undefined): DeliverySettings {
  if (!row) return { ...DEFAULT_DELIVERY_SETTINGS };
  return {
    digestHourLocal: Number(row.digest_hour_local ?? DEFAULT_DELIVERY_SETTINGS.digestHourLocal),
    digestCadence: row.digest_cadence === 'weekly' ? 'weekly' : 'daily',
    digestWeekday: Number(row.digest_weekday ?? DEFAULT_DELIVERY_SETTINGS.digestWeekday),
    brandColor: (row.brand_color as string | null) ?? null,
  };
}

export async function getDeliverySettings(db: Database, orgId: string): Promise<DeliverySettings> {
  return withTenant(db, orgId, async (tx) => {
    const rows = await tx.execute<Record<string, unknown>>(sql`
      select digest_hour_local, digest_cadence, digest_weekday, brand_color
        from org_delivery_settings where org_id = ${orgId}::uuid
    `);
    return fromRow(rows[0]);
  });
}

/** Change any of the four; what is not given stays as it is. */
export async function setDeliverySettings(
  db: Database,
  orgId: string,
  patch: Partial<DeliverySettings>,
): Promise<DeliverySettings> {
  return withTenant(db, orgId, async (tx) => {
    await tx.execute(sql`
      insert into org_delivery_settings (org_id) values (${orgId}::uuid)
      on conflict (org_id) do nothing
    `);
    const rows = await tx.execute<Record<string, unknown>>(sql`
      update org_delivery_settings set
        digest_hour_local = coalesce(${patch.digestHourLocal ?? null}::int, digest_hour_local),
        digest_cadence    = coalesce(${patch.digestCadence ?? null}::text, digest_cadence),
        digest_weekday    = coalesce(${patch.digestWeekday ?? null}::int, digest_weekday),
        -- Null is a value here: "no colour". Only an absent key leaves it alone.
        brand_color = case when ${patch.brandColor !== undefined} then ${patch.brandColor ?? null}::text else brand_color end
       where org_id = ${orgId}::uuid
       returning digest_hour_local, digest_cadence, digest_weekday, brand_color
    `);
    return fromRow(rows[0]);
  });
}

/**
 * The worker's read, on the owner connection: the explicit org filter is the
 * tenant check there (CLAUDE.md, "İstekten gelen her kimlik…").
 */
export async function digestCadenceOf(db: Database, orgId: string): Promise<DigestCadence> {
  const rows = await db.execute<{ digest_cadence: string }>(sql`
    select digest_cadence from org_delivery_settings where org_id = ${orgId}::uuid
  `);
  return rows[0]?.digest_cadence === 'weekly' ? 'weekly' : 'daily';
}
