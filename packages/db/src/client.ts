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

export function createDatabase(options: {
  ownerUrl: string;
  appUrl?: string | undefined;
  max?: number;
}): DatabaseHandles {
  const ownerClient = postgres(options.ownerUrl, { max: options.max ?? 10 });
  // Falling back to the owner URL keeps local development working, but a
  // production boot check (apps/api) refuses to start without a real app URL.
  const appClient = options.appUrl
    ? postgres(options.appUrl, { max: options.max ?? 10 })
    : ownerClient;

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
): Promise<T> {
  return db.transaction(async (tx) => {
    await tx.execute(sql`select set_config('app.current_org_id', ${orgId}, true)`);
    return fn(tx as unknown as Database);
  });
}

export { schema };
