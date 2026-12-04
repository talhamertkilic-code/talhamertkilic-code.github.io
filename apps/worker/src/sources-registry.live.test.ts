import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import postgres from 'postgres';
import { describe, expect, it, vi } from 'vitest';
import { domainOf } from '@mr/fetcher';
import { ANNOUNCEMENT_SOURCES } from './sources-registry.js';

/**
 * The catalogue's domain for each source, against the host its list is read from.
 *
 * Two keys meet here and must agree. The politeness lease and its daily budget
 * are taken on the host a request goes to; the scheduler decides whether a
 * source is due by looking at the catalogue's `domain`. When they differ, the
 * scheduler checks a bucket nothing ever spends from, and the lease falls back
 * to the default budget of ten a day for a host no source claims.
 *
 * Measured 2026-09-13: TÜİK was catalogued as `tuik.gov.tr` and read from
 * `veriportali.tuik.gov.tr`. Half-hourly polling in a three-hour window would
 * have spent those ten requests by mid-morning on a release day - the day the
 * polling exists for - and the 10:00 bulletin would have waited for tomorrow.
 *
 * Against the real catalogue, because the catalogue lives in the database and
 * a migration is where this goes wrong.
 */

vi.setConfig({ testTimeout: 60_000 });

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');

function databaseUrl(): string | undefined {
  if (process.env['DATABASE_URL']) return process.env['DATABASE_URL'];
  try {
    const line = readFileSync(join(repoRoot, '.env'), 'utf8')
      .split(/\r?\n/)
      .find((l) => l.startsWith('DATABASE_URL='));
    return line?.slice('DATABASE_URL='.length).trim() || undefined;
  } catch {
    return undefined;
  }
}

const url = databaseUrl();

describe.skipIf(!url)('the catalogue and the registry', () => {
  it('schedules each source on the host its list is actually read from', async () => {
    const sql = postgres(url as string, { max: 1 });
    try {
      const rows = await sql<{ key: string; domain: string }[]>`select key, domain from sources`;
      const catalogue = new Map(rows.map((r) => [r.key, r.domain]));

      const mismatches: string[] = [];
      for (const spec of ANNOUNCEMENT_SOURCES) {
        const domain = catalogue.get(spec.key);
        if (!domain) {
          mismatches.push(`${spec.key}: not in the catalogue`);
          continue;
        }
        for (const index of spec.indexes) {
          const requestUrl = spec.indexRequest?.(index).url ?? index.url;
          const host = domainOf(requestUrl);
          if (host !== domain) mismatches.push(`${spec.key}: catalogue ${domain}, list read from ${host}`);
        }
      }

      expect(mismatches).toEqual([]);
    } finally {
      await sql.end();
    }
  });
});
