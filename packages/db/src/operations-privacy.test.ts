import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/**
 * What we pay to run this is nobody's business but ours.
 *
 * Asked for in so many words on 2026-09-18, the moment the figure first existed:
 * "maliyeti sakın müşteri ekranına verme, ben göreyim sadece". It is the right
 * instinct and it deserves a rule rather than a habit. A law firm seeing what
 * its summaries cost us learns something about our margin that is none of its
 * business and cannot be unshown - and the number is one `select` away from
 * every screen in the product.
 *
 * So: `cost_usd` may be read by exactly one module, the operations snapshot,
 * which is reached through one shared operator token and never through a firm's
 * session. This test reads the source of every other data module and requires
 * that none of them so much as name the column.
 *
 * A source test rather than a behaviour test, because the failure it prevents
 * is somebody adding the column to a query that already exists - and by the
 * time that behaves wrongly, it has behaved wrongly in front of a customer.
 */

const srcDir = dirname(fileURLToPath(import.meta.url));

/**
 * The modules allowed to read it, and the tests that hold the rule.
 *
 * `ai-spend.ts` joined them on 2026-09-26 with the model-call ledger. It is
 * operator-facing for the same reason `operations.ts` is, and the isolation is
 * not a convention here but a grant: `mr_app` has no privilege on `ai_calls` at
 * all, and the table has RLS forced with no policy, so a route cannot reach it
 * however it is later written (20260926140000, 20260926150000).
 */
const ALLOWED = new Set([
  'operations.ts',
  'operations-privacy.test.ts',
  'ai-spend.ts',
  'ai-spend.live.test.ts',
]);

function sourceFiles(dir: string): { name: string; body: string }[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(full);
    if (!entry.name.endsWith('.ts')) return [];
    return [{ name: entry.name, body: readFileSync(full, 'utf8') }];
  });
}

describe('what the product costs us stays with us', () => {
  it('is selected by the operator snapshot and by nothing else', () => {
    const offenders = sourceFiles(srcDir)
      .filter((file) => !ALLOWED.has(file.name))
      // `cost_usd` is the column; `costUsd` is what a query result would be
      // mapped to. Either one in a tenant-facing module is the leak.
      .filter((file) => /\bcost_usd\b|\bcostUsd\b/.test(file.body))
      .map((file) => file.name);

    expect(offenders, 'only operations.ts may read cost_usd').toEqual([]);
  });

  /**
   * The snapshot is the operator's, so the endpoint that serves it must be the
   * operator's too. If this ever becomes reachable with a firm's bearer token,
   * every figure in it - including the spend - goes with it.
   */
  it('is served only by the route that asks for the operator token', () => {
    const route = readFileSync(
      join(srcDir, '..', '..', '..', 'apps', 'api', 'src', 'operations-routes.ts'),
      'utf8',
    );
    expect(route).toContain('tokenMatches(given, deps.token)');
    // Not `authenticate`: a firm's session must not be a way in here.
    expect(route).not.toContain('authenticate(');
  });

  /**
   * And the panel, which is what a firm actually looks at, must not learn the
   * shape of it either - not through a component, not through its stand-in data.
   */
  it('never reaches the panel a firm actually looks at', () => {
    const web = join(srcDir, '..', '..', '..', 'apps', 'web');

    // The operations page lives in the same app and is allowed the figure - it
    // sits behind the operator token, not a firm's session. What has to stay
    // clean is the panel itself and the data it renders.
    const firmFacing = [
      ...sourceFiles(join(web, 'components', 'panel')),
      ...sourceFiles(join(web, 'app', 'panel')),
      { name: 'panel-data.ts', body: readFileSync(join(web, 'lib', 'panel-data.ts'), 'utf8') },
    ];

    const offenders = firmFacing
      .filter((file) => /\bcost_usd\b|\bcostUsd\b/.test(file.body))
      .map((file) => file.name);

    expect(offenders, 'the panel and its data carry no spend figure').toEqual([]);
  });

  /** And it cannot arrive sideways, through the operator page's own module. */
  it('is not imported into the panel from the operations module', () => {
    const web = join(srcDir, '..', '..', '..', 'apps', 'web');
    const firmFacing = [
      ...sourceFiles(join(web, 'components', 'panel')),
      ...sourceFiles(join(web, 'app', 'panel')),
    ];

    const offenders = firmFacing
      .filter((file) => file.body.includes("from '@/lib/operations'"))
      .map((file) => file.name);

    expect(offenders, 'the panel does not read the operations module').toEqual([]);
  });
});
