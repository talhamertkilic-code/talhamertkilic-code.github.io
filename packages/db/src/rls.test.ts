import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const here = dirname(fileURLToPath(import.meta.url));
const schemaDir = join(here, 'schema');
const migrationsDir = join(here, '..', 'migrations');

function readSchemaFiles(): { file: string; text: string }[] {
  return readdirSync(schemaDir)
    .filter((f) => f.endsWith('.ts') && !f.endsWith('.test.ts'))
    .map((f) => ({ file: f, text: readFileSync(join(schemaDir, f), 'utf8') }));
}

/**
 * Every migration, concatenated. Policies are spread across several files (the
 * tenancy ones in 0001, the content ones in 0005), and a guard that read only one
 * of them would pass while a whole table sat unprotected.
 */
function readAllMigrations(): string {
  return readdirSync(migrationsDir)
    .filter((f) => f.endsWith('.sql'))
    .sort()
    .map((f) => readFileSync(join(migrationsDir, f), 'utf8'))
    .join('\n');
}

/**
 * Tables carrying `org_id` are tenant data. Forgetting a policy on one is the
 * single most damaging mistake this codebase can make: one law firm would read
 * another's client list.
 *
 * These tests read the schema and the RLS migration and fail if they disagree, so
 * adding a tenant table without a policy breaks the build rather than production.
 */
describe('row-level security coverage', () => {
  const migration = readAllMigrations();

  /** Table names declared with `orgIdColumn()`, i.e. tenant-scoped by definition. */
  const tenantTables = readSchemaFiles().flatMap(({ text }) => {
    const found: string[] = [];
    // pgTable('name', { ... orgId: orgIdColumn() ... })
    const tableRe = /pgTable\(\s*'([a-z_]+)'\s*,\s*\{([\s\S]*?)\n\s*\}\s*,?/g;
    for (const m of text.matchAll(tableRe)) {
      const [, name, body] = m;
      if (name && body?.includes('orgIdColumn()')) found.push(name);
    }
    return found;
  });

  it('finds the tenant-scoped tables it expects', () => {
    // A sanity check on the parser itself: if this drops to zero the other
    // assertions would pass vacuously.
    expect(tenantTables.length).toBeGreaterThanOrEqual(8);
    expect(tenantTables).toContain('recipients');
    expect(tenantTables).toContain('org_sources');
  });

  it.each(tenantTables)(
    'enables row level security on %s',
    (table: string) => {
      expect(migration).toMatch(new RegExp(`ALTER TABLE\\s+${table}\\s+ENABLE ROW LEVEL SECURITY`, 'i'));
    },
  );

  it.each(tenantTables)(
    'defines an isolation policy on %s',
    (table: string) => {
      expect(migration).toMatch(new RegExp(`CREATE POLICY\\s+\\w+\\s+ON\\s+${table}\\b`, 'i'));
    },
  );

  it('lets a policy skip the tenant check only when it is read-only on shared data', () => {
    // Two kinds of policy exist, and conflating them is how a tenant table ends up
    // world-readable: tenant policies must filter on app.current_org_id(), while
    // policies over shared data (public legislation, the source catalogue, plans)
    // may use `USING (true)` but then have to be SELECT-only and scoped to mr_app.
    const policies = migration.match(/CREATE POLICY[\s\S]*?;/g) ?? [];
    expect(policies.length).toBeGreaterThan(0);

    for (const policy of policies) {
      if (policy.includes('app.current_org_id()')) continue;
      expect(policy, `unscoped policy must be read-only:\n${policy}`).toMatch(/FOR SELECT/i);
      expect(policy, `unscoped policy must target mr_app:\n${policy}`).toMatch(/TO mr_app/i);
    }
  });

  it('never writes an unscoped policy over a tenant table', () => {
    for (const table of tenantTables) {
      const policies =
        migration.match(new RegExp(`CREATE POLICY[\\s\\S]*?ON\\s+${table}\\b[\\s\\S]*?;`, 'gi')) ?? [];
      expect(policies.length).toBeGreaterThan(0);
      for (const policy of policies) {
        expect(policy, `tenant table ${table} has a policy without a tenant filter`).toContain(
          'app.current_org_id()',
        );
      }
    }
  });

  it('returns no rows when no tenant context is set', () => {
    // NULLIF(..., '')::uuid yields NULL, and `org_id = NULL` is never true, so an
    // unset context fails closed rather than open.
    expect(migration).toContain("NULLIF(current_setting('app.current_org_id', true), '')::uuid");
  });

  it('keeps the audit log append-only for the application role', () => {
    expect(migration).toMatch(/GRANT SELECT,\s*INSERT ON audit_log TO mr_app/i);
    expect(migration).not.toMatch(/GRANT[^;]*UPDATE[^;]*ON audit_log/i);
    expect(migration).not.toMatch(/GRANT[^;]*DELETE[^;]*ON audit_log/i);
  });

  it('never grants write access to the global source catalogue', () => {
    const sourcesGrant = migration.match(/GRANT SELECT ON sources[^;]*;/i)?.[0] ?? '';
    expect(sourcesGrant).not.toMatch(/INSERT|UPDATE|DELETE/i);
  });
});
