import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { sql } from 'drizzle-orm';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createDatabase } from '../client.js';
import { run } from './ops-status.js';

/**
 * The status report, run against the real schema.
 *
 * Not an assertion about what it says - the numbers change every hour and a test
 * that pinned them would be rewritten weekly. It asserts the one thing that can
 * quietly rot: every column this tool names still exists. Two of them did not
 * when it was written, and both failures came halfway through a report, after
 * the sections above had already printed something reassuring.
 *
 * It also holds the rule the tool exists under. Nothing here may print personal
 * data: the point is to make the system legible without turning somebody's
 * terminal scrollback into a second copy of a client list.
 */

vi.setConfig({ testTimeout: 60_000 });

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', '..');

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

afterEach(() => {
  vi.restoreAllMocks();
});

/** Runs the report and hands back everything it printed. */
async function report(): Promise<string> {
  const lines: string[] = [];
  vi.spyOn(console, 'log').mockImplementation((...args: unknown[]) => {
    lines.push(args.map(String).join(' '));
  });
  await run(url as string);
  return lines.join('\n');
}

describe.skipIf(!url)('the status report', () => {
  it('reads every table it claims to, without throwing', async () => {
    const text = await report();

    // Each section heading, so a query that silently returned nothing still
    // shows up as a missing section rather than as a quiet zero.
    for (const heading of [
      'Alarmlar',
      'Uçtan uca',
      'Kaynaklar',
      'Kuyruklar ve işçiler',
      'Son taramalar',
      'Hazırlık',
    ]) {
      expect(text).toContain(heading);
    }
  });

  /**
   * pgmq counts in bigint, which the driver hands over as a string. Comparing
   * that to 0 reports every empty queue as backed up - which it did, and which
   * is exactly the kind of false alarm that gets a report ignored.
   */
  it('does not report an empty queue as a backlog', async () => {
    const text = await report();
    // A zero standing on its own. The first version of this assertion was a
    // plain substring check, and "20 mesaj" - a real backlog, reported
    // correctly - contains "0 mesaj", so the test failed on the report doing
    // its job.
    expect(text).not.toMatch(/(^|[^\d])0 mesaj/m);
  });

  /**
   * A closed firm is a record, not a customer.
   *
   * `close_account` keeps the organisation row on purpose - the closure itself is
   * something the product has to be able to show later - and the funnel counted
   * those rows as firms. Measured 2026-09-26 on a database whose only six firms
   * had all been closed: the report said "büro 6" and "kullanıcı 6" while nobody
   * at all was a customer. A number that can only ever go up is not a funnel.
   *
   * Asserted against whatever the database holds rather than against a fixture,
   * because the claim is a relation between two numbers: live firms plus closed
   * firms is every row, and the report must not print the second as the first.
   */
  it('counts a closed firm as closed and not as a customer', async () => {
    const text = await report();

    // Read by label rather than by pattern: "büro", "kapanmış büro" and
    // "müvekkil gönderimi açık büro" all end in the same word, and a regex for
    // one of them matches the others.
    const count = (label: string): number => {
      for (const line of text.split('\n')) {
        const match = /^(?:\s*\S{0,2})?\s{1,}?(.*?)\s{2,}(\d+)\s*$/.exec(line);
        if (match && match[1]?.trim() === label) return Number(match[2]);
      }
      return -1;
    };

    const live = count('büro');
    const closed = Math.max(count('kapanmış büro'), 0);
    const users = count('kullanıcı');
    expect(live).toBeGreaterThanOrEqual(0);
    expect(users).toBeGreaterThanOrEqual(0);

    const handles = createDatabase({ ownerUrl: url as string, max: 1 });
    try {
      const rows = await handles.owner.execute<{
        all_orgs: number;
        closed: number;
        all_users: number;
        erased: number;
      }>(sql`
        select (select count(*) from organizations)::int as all_orgs,
               (select count(*) from organizations where closed_at is not null)::int as closed,
               (select count(*) from users)::int as all_users,
               (select count(*) from users where username like 'kapatildi-%')::int as erased
      `);
      const row = [...rows][0];

      expect(closed).toBe(row?.closed ?? 0);
      expect(live).toBe((row?.all_orgs ?? 0) - (row?.closed ?? 0));
      expect(users).toBe((row?.all_users ?? 0) - (row?.erased ?? 0));
    } finally {
      await handles.close();
    }
  });

  /**
   * The rule the tool runs under. A report that leaks an address is worse than
   * no report: it puts client data somewhere with no access control at all.
   */
  it('prints no email address', async () => {
    const text = await report();
    expect(text).not.toMatch(/[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/i);
  });
});
