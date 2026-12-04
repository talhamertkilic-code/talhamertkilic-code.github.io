import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { sql } from 'drizzle-orm';
import { createDatabase } from '@mr/db';
import {
  gazetteBacklog,
  indexHasUnreadItems,
  indexState,
  markIndexUnread,
  needsLastLook,
  recentFailureCounts,
  shouldRetryItem,
} from './pipeline.js';
import { findCollectionByUrl } from './persist.js';

/**
 * The questions the passes now ask the database, asked of the real schema.
 *
 * The pass tests answer these from a fake, which proves the passes use the
 * answers correctly and nothing about whether the SQL runs. A typo in one of
 * these queries would not fail a single fixture test; it would fail every crawl
 * in production, starting with the first. Read-only, and the one write targets
 * a row that does not exist.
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
const handles = url ? createDatabase({ ownerUrl: url }) : null;

afterAll(async () => {
  await handles?.close();
});

const NOWHERE = 'https://example.invalid/hic-yok';

describe.skipIf(!url)('the new questions, against the real schema', () => {
  const db = () => handles!.owner;

  async function gazetteId(): Promise<string> {
    const rows = await db().execute<{ id: string }>(sql`select id from sources where key = 'resmi-gazete'`);
    return rows[0]!.id;
  }

  it('counts an item’s failures from the ledger', async () => {
    expect(await shouldRetryItem(db(), NOWHERE)).toEqual({ retry: true, failures: 0, lastKind: null });
    expect((await recentFailureCounts(db(), [NOWHERE, `${NOWHERE}/2`])).size).toBe(0);
    expect((await recentFailureCounts(db(), [])).size).toBe(0);
  });

  it('reads and writes an index’s unread flag', async () => {
    const sourceId = await gazetteId();
    expect(await indexState(db(), sourceId, NOWHERE)).toBe('new');
    expect(await indexHasUnreadItems(db(), sourceId, NOWHERE)).toBe(false);
    // No row: a no-op, not an error.
    await markIndexUnread(db(), sourceId, NOWHERE, true);
    expect(await indexState(db(), sourceId, NOWHERE)).toBe('new');
  });

  it('asks the Gazette’s calendar questions in Istanbul time', async () => {
    const sourceId = await gazetteId();
    expect(await needsLastLook(db(), sourceId, NOWHERE, '2026-09-13')).toBe(false);
    const backlog = await gazetteBacklog(db(), sourceId, '2026-09-13');
    expect(Array.isArray(backlog)).toBe(true);
    for (const u of backlog) expect(u).toMatch(/\/fihrist\?tarih=\d{4}-\d{2}-\d{2}/);
  });

  it('finds a split bulletin by its parts, with wildcards in the URL taken literally', async () => {
    expect(await findCollectionByUrl(db(), `${NOWHERE}/bulten_1%.pdf`)).toBeNull();
  });
});
