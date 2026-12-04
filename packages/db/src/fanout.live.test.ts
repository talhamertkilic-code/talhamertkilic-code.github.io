import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { sql } from 'drizzle-orm';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { createDatabase, type Database } from './client.js';
import { runFanout } from './targeting.js';

/**
 * The targeting regression the test rules name outright, run through the code
 * that actually writes the list.
 *
 * `selectRecipients` already proves it as a pure function, and that is the right
 * place to prove it. What a pure test cannot show is whether the writing path
 * asks it - the same shape as the pinned recipient digest, which was computed
 * correctly, stored faithfully, and read by nothing for days. So this calls
 * `runFanout` against a real database and looks at what landed in the table.
 *
 * A separate file from red-lines.live.test.ts because runFanout takes a Drizzle
 * handle and that suite speaks postgres.js directly. Everything else is the
 * same: one transaction per test, always rolled back, nothing left behind.
 */

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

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
const handles = url ? createDatabase({ ownerUrl: url, max: 1 }) : null;

afterAll(async () => {
  await handles?.close();
});

class Rollback extends Error {}

/**
 * Runs the body in a transaction and always rolls it back.
 *
 * `runFanout` opens its own transaction through `withTenant`; Drizzle nests that
 * as a savepoint, so passing this handle in is what lets the fixtures and the
 * function under test share one rolled-back unit of work.
 */
async function inRolledBackTx(body: (tx: Database) => Promise<void>): Promise<void> {
  if (!handles) return;
  try {
    await handles.owner.transaction(async (tx) => {
      await body(tx as unknown as Database);
      throw new Rollback();
    });
  } catch (error) {
    if (!(error instanceof Rollback)) throw error;
  }
}

/** A firm on a package that includes client delivery, with the DPA signed. */
async function firm(tx: Database, slug: string): Promise<string> {
  const org = await tx.execute<{ id: string }>(sql`
    insert into organizations (name, slug, dpa_accepted_at)
    values (${`${slug} Hukuk`}, ${slug}, now())
    returning id
  `);
  const orgId = String(org[0]?.id);
  await tx.execute(sql`
    insert into subscriptions (org_id, plan_id, status)
  -- Explicitly active. The column defaults to 'trialing', and a trial only
  -- grants while its period is running, so a fixture that took the default
  -- would be a firm whose entitlements depend on a date nobody set.
    select ${orgId}::uuid, id, 'active' from plans where key = 'buro'
  `);
  return orgId;
}

/** A draft of a document tagged for one audience. */
async function draftFor(
  tx: Database,
  orgId: string,
  audience: 'investor' | 'entrepreneur' | 'both',
  status: 'pending_review' | 'approved',
): Promise<string> {
  const source = await tx.execute<{ id: string }>(sql`select id from sources limit 1`);
  const doc = await tx.execute<{ id: string }>(sql`
    insert into documents (source_id, source_url, title, retrieved_via, content_hash)
    values (${String(source[0]?.id)}::uuid, 'https://example.test/probe', 'Deneme',
            'structured', ${orgId.replace(/-/g, '').padEnd(64, '0').slice(0, 64)})
    returning id
  `);
  const documentId = String(doc[0]?.id);

  await tx.execute(sql`
    insert into document_tags (document_id, audience, topics, urgency, confidence,
                              classifier_version)
    values (${documentId}::uuid, ${audience}, array['vergi'], 'normal', 95, 'v1')
  `);

  const summary = await tx.execute<{ id: string }>(sql`
    insert into summaries (document_id, style, audience, prompt_version, model)
    values (${documentId}::uuid, 'flash', ${audience}, 'v1', 'test')
    returning id
  `);

  let approver: string | null = null;
  if (status === 'approved') {
    const user = await tx.execute<{ id: string }>(sql`
      insert into users (id, auth_subject, email)
      values (gen_random_uuid(), ${`probe-${orgId}`}, ${`avukat-${orgId}@probe.test`})
      returning id
    `);
    approver = String(user[0]?.id);
    await tx.execute(sql`
      insert into memberships (org_id, user_id) values (${orgId}::uuid, ${approver}::uuid)
    `);
  }

  const draft = await tx.execute<{ id: string }>(sql`
    insert into drafts (org_id, document_id, summary_id, status, approved_by_user_id, approved_at)
    values (${orgId}::uuid, ${documentId}::uuid, ${String(summary[0]?.id)}::uuid,
            ${status}::draft_status, ${approver}::uuid,
            ${approver === null ? null : new Date().toISOString()}::timestamptz)
    returning id
  `);
  return String(draft[0]?.id);
}

async function client(
  tx: Database,
  orgId: string,
  email: string,
  segments: readonly string[],
): Promise<string> {
  const row = await tx.execute<{ id: string }>(sql`
    insert into recipients (org_id, email, segments, consent_source, unsubscribe_token)
    values (${orgId}::uuid, ${email}, ${sql.param([...segments])}::text[], 'web_form', ${`tok-${email}`})
    returning id
  `);
  return String(row[0]?.id);
}

async function listed(tx: Database, draftId: string): Promise<string[]> {
  const rows = await tx.execute<{ recipient_id: string }>(sql`
    select recipient_id from draft_recipients where draft_id = ${draftId}::uuid
  `);
  return rows.map((r) => r.recipient_id);
}

describe.skipIf(!handles)('targeting, through the code that writes the list', () => {
  /** Red line #3, and the regression CLAUDE.md requires by name. */
  it('never puts an investor document on an entrepreneur’s list', async () => {
    await inRolledBackTx(async (tx) => {
      const org = await firm(tx, 'probe-fanout-a');
      const draft = await draftFor(tx, org, 'investor', 'pending_review');
      const entrepreneur = await client(tx, org, 'girisimci@probe.test', ['entrepreneur']);

      await runFanout(tx, org, draft);

      expect(await listed(tx, draft)).not.toContain(entrepreneur);
    });
  });

  /** The mirror, or the test above would pass on a fan-out that writes nothing. */
  it('does put it on an investor’s list', async () => {
    await inRolledBackTx(async (tx) => {
      const org = await firm(tx, 'probe-fanout-b');
      const draft = await draftFor(tx, org, 'investor', 'pending_review');
      const investor = await client(tx, org, 'yatirimci@probe.test', ['investor']);

      await runFanout(tx, org, draft);

      expect(await listed(tx, draft)).toContain(investor);
    });
  });

  /** Told apart in one pass, which is the case a per-audience test can miss. */
  it('separates the two when the firm serves both', async () => {
    await inRolledBackTx(async (tx) => {
      const org = await firm(tx, 'probe-fanout-c');
      const draft = await draftFor(tx, org, 'investor', 'pending_review');
      const investor = await client(tx, org, 'yatirimci@probe.test', ['investor']);
      const entrepreneur = await client(tx, org, 'girisimci@probe.test', ['entrepreneur']);

      await runFanout(tx, org, draft);
      const list = await listed(tx, draft);

      expect(list).toContain(investor);
      expect(list).not.toContain(entrepreneur);
    });
  });

  /**
   * An approved draft carries a list a lawyer agreed to. Recomputing it would
   * change who they agreed to write to, after they agreed.
   */
  it('does not recompute the list of a draft that is already approved', async () => {
    await inRolledBackTx(async (tx) => {
      const org = await firm(tx, 'probe-fanout-d');
      const draft = await draftFor(tx, org, 'investor', 'approved');
      await client(tx, org, 'yatirimci@probe.test', ['investor']);

      const result = await runFanout(tx, org, draft);

      expect(result.outcome).toBe('draft_not_open');
      expect(await listed(tx, draft)).toHaveLength(0);
    });
  });

  /**
   * Fan-out runs on the owner connection, where row-level security does not
   * apply, so the explicit org_id condition is the only thing standing between a
   * mismatched queue message and a cross-tenant write.
   */
  it('writes nothing when the firm and the draft do not belong together', async () => {
    await inRolledBackTx(async (tx) => {
      const mine = await firm(tx, 'probe-fanout-e');
      const theirs = await firm(tx, 'probe-fanout-f');
      const draft = await draftFor(tx, theirs, 'investor', 'pending_review');
      await client(tx, mine, 'yatirimci@probe.test', ['investor']);

      const result = await runFanout(tx, mine, draft);

      expect(result.outcome).toBe('draft_not_open');
      expect(await listed(tx, draft)).toHaveLength(0);
    });
  });
});
