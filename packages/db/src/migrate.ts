import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import postgres from 'postgres';

/**
 * Applies every .sql file in migrations/ in filename order.
 *
 * Deliberately not drizzle-kit's own migrator: that one follows meta/_journal.json
 * and would silently skip the hand-written files (RLS policies, seed data), which
 * are exactly the ones we cannot afford to miss. Filename order is the single
 * source of truth here, so generated and hand-written migrations interleave
 * naturally.
 */

const migrationsDir = join(dirname(fileURLToPath(import.meta.url)), '..', 'migrations');

interface Migration {
  name: string;
  sql: string;
  checksum: string;
  /**
   * The checksum this file would have had before line endings were normalised.
   * Kept only to recognise a row written under the old scheme and upgrade it.
   */
  legacyChecksum: string;
}

/**
 * Hash what the migration *says*, not how this working copy happens to store it.
 *
 * git checks these files out with the platform's line endings, so one committed
 * migration is CRLF on Windows and LF elsewhere. Hashing the raw bytes made that
 * difference look like an edit, and the runner - correctly, for what it believed
 * - refused to start: "Migration ... was modified after it was applied." Nothing
 * had been modified. A fresh clone on Windows would have failed on its first
 * migration every time, and the message would have sent whoever hit it looking
 * for a schema divergence that was not there.
 */
function checksumOf(sql: string): string {
  return createHash('sha256').update(sql.replace(/\r\n/g, '\n')).digest('hex');
}

function loadMigrations(): Migration[] {
  return readdirSync(migrationsDir)
    .filter((f) => f.endsWith('.sql'))
    .sort()
    .map((name) => {
      const sql = readFileSync(join(migrationsDir, name), 'utf8');
      return {
        name,
        sql,
        checksum: checksumOf(sql),
        legacyChecksum: createHash('sha256').update(sql).digest('hex'),
      };
    });
}

export async function runMigrations(databaseUrl: string): Promise<void> {
  // max: 1 so the whole run happens on one connection, and simple protocol so
  // multi-statement scripts (DO blocks, function bodies) execute as written.
  const sql = postgres(databaseUrl, { max: 1, onnotice: () => {} });

  try {
    await sql.unsafe(`
      CREATE TABLE IF NOT EXISTS _migrations (
        name        text PRIMARY KEY,
        checksum    text NOT NULL,
        applied_at  timestamptz NOT NULL DEFAULT now()
      );
    `);

    const appliedRows = await sql<{ name: string; checksum: string }[]>`
      SELECT name, checksum FROM _migrations
    `;
    const applied = new Map(appliedRows.map((r) => [r.name, r.checksum]));

    for (const migration of loadMigrations()) {
      const previous = applied.get(migration.name);

      if (previous !== undefined) {
        // An already-applied migration that has changed on disk means the schema
        // in the database and the schema in the repo have diverged. Refuse rather
        // than guess: the fix is a new migration, never an edit to an old one.
        if (previous !== migration.checksum) {
          // Written under the old, line-ending-sensitive scheme. The file has
          // not changed; only the way it is hashed has. Upgrade the row in place
          // so the next run compares like with like.
          if (previous === migration.legacyChecksum) {
            await sql`
              UPDATE _migrations SET checksum = ${migration.checksum} WHERE name = ${migration.name}
            `;
            continue;
          }

          throw new Error(
            `Migration ${migration.name} was modified after it was applied.\n` +
              'Applied migrations are immutable. Add a new migration instead.',
          );
        }
        continue;
      }

      process.stdout.write(`applying ${migration.name} ... `);
      // Each migration is one transaction: it lands whole or not at all.
      await sql.begin(async (tx) => {
        await tx.unsafe(migration.sql);
        await tx`
          INSERT INTO _migrations (name, checksum)
          VALUES (${migration.name}, ${migration.checksum})
        `;
      });
      process.stdout.write('ok\n');
    }

    process.stdout.write('migrations up to date\n');
  } finally {
    await sql.end({ timeout: 5 });
  }
}
