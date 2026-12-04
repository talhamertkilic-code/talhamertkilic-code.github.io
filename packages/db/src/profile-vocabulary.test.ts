import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { LICENSES, SECTORS, topicSchema } from '@mr/core';

/**
 * The closed lists, read back out of the database constraints that enforce them.
 *
 * A sector or licence exists in three places - the zod enum the API and the
 * classifier validate against, the classifier's prompt, and a CHECK constraint
 * on each table that stores it. The first two are generated from one list; the
 * third is SQL. If they drift, the failure is quiet and late: a value the model
 * is allowed to return is refused by the database mid-pipeline, and a document
 * is lost for a spelling. This compares them at the cheapest moment.
 */

const migrationsDir = join(dirname(fileURLToPath(import.meta.url)), '..', 'migrations');
const allMigrations = readdirSync(migrationsDir)
  .filter((f) => f.endsWith('.sql'))
  .sort()
  .map((f) => readFileSync(join(migrationsDir, f), 'utf8'))
  .join('\n');

/** The values inside the last `ADD CONSTRAINT <name> CHECK (... ARRAY[...])` for a name. */
function checkValues(constraint: string): string[] {
  const pattern = new RegExp(`ADD CONSTRAINT ${constraint} CHECK \\([a-z_]+ <@ ARRAY\\[([^\\]]*)\\]`, 'g');
  const matches = [...allMigrations.matchAll(pattern)];
  const last = matches.at(-1);
  if (!last?.[1]) throw new Error(`no CHECK constraint named ${constraint} in the migrations`);
  return [...last[1].matchAll(/'([a-z_]+)'/g)].map((m) => m[1] ?? '');
}

/** The values in a scalar check written `ARRAY[<col>] <@ ARRAY[...]`. */
function scalarCheckValues(constraint: string): string[] {
  const pattern = new RegExp(`CONSTRAINT ${constraint} CHECK \\([a-z_]+ IS NULL OR ARRAY\\[[a-z_]+\\] <@ ARRAY\\[([^\\]]*)\\]`, 'g');
  const last = [...allMigrations.matchAll(pattern)].at(-1);
  if (!last?.[1]) throw new Error(`no CHECK constraint named ${constraint} in the migrations`);
  return [...last[1].matchAll(/'([a-z_]+)'/g)].map((m) => m[1] ?? '');
}

describe('profile vocabulary: database and application agree', () => {
  it('relevance_rules_topic_valid holds exactly the application topics', () => {
    expect([...scalarCheckValues('relevance_rules_topic_valid')].sort()).toEqual([...topicSchema.options].sort());
  });

  it.each([
    ['recipients_sectors_valid', SECTORS],
    ['document_tags_sectors_valid', SECTORS],
    ['recipients_licenses_valid', LICENSES],
    ['document_tags_licenses_valid', LICENSES],
    ['recipients_topic_interests_valid', topicSchema.options],
    ['document_tags_topics_valid', topicSchema.options],
  ] as const)('%s holds exactly the application list', (constraint, values) => {
    expect([...checkValues(constraint)].sort()).toEqual([...values].sort());
  });
});
