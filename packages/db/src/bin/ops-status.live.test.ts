import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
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
   * The rule the tool runs under. A report that leaks an address is worse than
   * no report: it puts client data somewhere with no access control at all.
   */
  it('prints no email address', async () => {
    const text = await report();
    expect(text).not.toMatch(/[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/i);
  });
});
