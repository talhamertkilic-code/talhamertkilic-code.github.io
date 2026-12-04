import { sql } from 'drizzle-orm';
import { drizzle, type PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';
import * as schema from './schema/index.js';

export type Database = PostgresJsDatabase<typeof schema>;

/**
 * Two connections, deliberately.
 *
 * `app`   - connects as mr_app, which is not the table owner, so row-level
 *           security applies. Everything serving an HTTP request uses this.
 * `owner` - full access, no tenant context. Only the crawler, the summariser and
 *           the retention job use it, and none of them take a tenant id from user
 *           input.
 *
 * Keeping them apart is what makes "the API cannot cross tenants" a property of
 * the connection rather than a promise made by the code.
 */
export interface DatabaseHandles {
  app: Database;
  owner: Database;
  close: () => Promise<void>;
}

/**
 * Idle connections are handed back after this long.
 *
 * Supabase's session pooler admits fifteen clients and refuses the sixteenth
 * (EMAXCONNSESSION). With no idle timeout every pool kept whatever it had ever
 * opened: the worker and the API's two pools could hold thirty between them,
 * and on 2026-09-21 they held fifteen of fifteen - so ops:status, db:audit and
 * a migration would each have been refused. Nothing here depends on a session
 * outliving its query (no LISTEN, no advisory lock, no reserved connection), so
 * closing an idle one costs only the reconnect.
 */
const IDLE_TIMEOUT_SECONDS = 20;

export function createDatabase(options: {
  ownerUrl: string;
  appUrl?: string | undefined;
  /** Per pool. The worker and the API pass their own; see IDLE_TIMEOUT_SECONDS for why it matters. */
  max?: number;
}): DatabaseHandles {
  const pool = { max: options.max ?? 10, idle_timeout: IDLE_TIMEOUT_SECONDS };
  const ownerClient = postgres(options.ownerUrl, pool);
  // Falling back to the owner URL keeps local development working, but a
  // production boot check (apps/api) refuses to start without a real app URL.
  const appClient = options.appUrl ? postgres(options.appUrl, pool) : ownerClient;

  return {
    owner: drizzle(ownerClient, { schema }),
    app: drizzle(appClient, { schema }),
    close: async () => {
      await appClient.end({ timeout: 5 });
      if (appClient !== ownerClient) await ownerClient.end({ timeout: 5 });
    },
  };
}

/**
 * Run `fn` with the tenant pinned for the whole transaction.
 *
 * `set_config(..., true)` is transaction-local, so the setting cannot leak to the
 * next request that borrows this pooled connection - the classic multi-tenant
 * data leak. Every tenant-scoped query must go through here.
 *
 * `orgId` must come from a verified token, never from a parameter or header.
 */
export async function withTenant<T>(
  db: Database,
  orgId: string,
  fn: (tx: Database) => Promise<T>,
  actorUserId?: string,
): Promise<T> {
  return db.transaction(async (tx) => {
    await tx.execute(sql`select set_config('app.current_org_id', ${orgId}, true)`);
    // Who is asking, when it matters. Three tables - memberships, email_accounts
    // and recipients - carry a trigger that refuses a write from mr_app unless
    // the acting user is set and holds the right role (20260919130000). It is
    // optional here because most work needs only the firm: a draft is a draft
    // whoever opens it, and passing an actor everywhere would make the argument
    // ambient and therefore unread.
    if (actorUserId !== undefined) {
      await tx.execute(sql`select set_config('app.current_user_id', ${actorUserId}, true)`);
    }
    return fn(tx as unknown as Database);
  });
}

/**
 * Refuse to serve requests on a connection that ignores row-level security.
 *
 * `createDatabase` falls back to the owner URL when no app URL is given, which
 * keeps local development working and is a trap in production: the owner role
 * carries BYPASSRLS on Supabase, so every policy in the schema silently stops
 * applying and tenant isolation quietly becomes a property of application code
 * being correct - the exact thing the design says it must never be.
 *
 * This checks the property rather than the configuration. An unset
 * DATABASE_URL_APP fails, and so does one pointing at a superuser, which an
 * env-var check would happily accept.
 *
 * Measured on this project's database: the owner role reports
 * rolbypassrls = true, and the API had no check at all until a cross-tenant
 * export succeeded in testing.
 */
export async function assertRlsIsEnforced(db: Database): Promise<void> {
  const rows = await db.execute<{ role: string; bypasses: boolean; superuser: boolean }>(sql`
    select current_user as role,
           rolbypassrls as bypasses,
           rolsuper as superuser
    from pg_roles where rolname = current_user
  `);

  const row = rows[0];
  if (!row) throw new Error('could not determine the current database role');

  if (row.bypasses || row.superuser) {
    throw new Error(
      `The API is connected as "${row.role}", which bypasses row-level security. ` +
        'Set DATABASE_URL_APP to a role that does not (mr_app), or tenant isolation ' +
        'is enforced by application code alone.',
    );
  }
}

export { schema };
