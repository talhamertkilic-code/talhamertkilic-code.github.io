import { sql } from 'drizzle-orm';
import type { Database } from './client.js';

/**
 * The cached robots.txt for a domain.
 *
 * Cached for a day, per the politeness contract, because asking every institution
 * for its robots file before every request would itself be impolite - and because
 * the file changes on the order of years.
 *
 * The stored body is null in two different situations that must not be conflated:
 * the site has no robots file, or it answered with something that is not one.
 * Both mean "we were given no instructions", which is not the same as "we were
 * given permission" - see `absent` below and the note on the table itself.
 */

export type RobotsState =
  /** A real file, whose text is in `body`. */
  | { kind: 'present'; body: string; fetchedAt: Date }
  /** No file, or not a file. We fetched, and were told nothing. */
  | { kind: 'absent'; fetchedAt: Date }
  /** Nothing cached, or the cache has expired. The caller must fetch. */
  | { kind: 'unknown' };

export async function cachedRobots(db: Database, domain: string): Promise<RobotsState> {
  const rows = await db.execute<{ body: string | null; fetched_at: Date }>(sql`
    select body, fetched_at from robots_cache
    where domain = ${domain} and expires_at > now()
  `);

  const row = rows[0];
  if (!row) return { kind: 'unknown' };
  return row.body === null
    ? { kind: 'absent', fetchedAt: row.fetched_at }
    : { kind: 'present', body: row.body, fetchedAt: row.fetched_at };
}

/**
 * Record what the domain served, including when it served nothing.
 *
 * Storing the absence is the point. Without a row, every pass would re-fetch
 * /robots.txt from a site that has already said it has none - one wasted request
 * per pass per domain, spent asking a question we have the answer to.
 */
export async function storeRobots(
  db: Database,
  domain: string,
  body: string | null,
  ttlHours = 24,
): Promise<void> {
  await db.execute(sql`
    insert into robots_cache (domain, body, fetched_at, expires_at)
    values (${domain}, ${body}, now(), now() + make_interval(hours => ${ttlHours}))
    on conflict (domain) do update
      set body = excluded.body,
          fetched_at = excluded.fetched_at,
          expires_at = excluded.expires_at,
          updated_at = now()
  `);
}
