import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { sql } from 'drizzle-orm';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { createDatabase, type Database } from './client.js';
import { changeDraftRecipient } from './draft-inbox.js';
import { explainNotSuggested, runFanout } from './targeting.js';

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
    insert into organizations (slug, dpa_accepted_at)
    values (${slug}, now())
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

/** A draft of a document tagged for one audience, and optionally addressed to sectors or licences. */
async function draftFor(
  tx: Database,
  orgId: string,
  audience: 'investor' | 'entrepreneur' | 'both',
  status: 'pending_review' | 'approved',
  addressedTo: { sectors?: string[]; licenses?: string[] } = {},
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
    insert into document_tags (document_id, audience, topics, sectors, licenses, urgency,
                              confidence, classifier_version)
    values (${documentId}::uuid, ${audience}, array['tax'],
            ${sql.param(addressedTo.sectors ?? [])}::text[],
            ${sql.param(addressedTo.licenses ?? [])}::text[], 'normal', 95, 'v1')
  `);

  const summary = await tx.execute<{ id: string }>(sql`
    insert into summaries (document_id, style, audience, prompt_version, model)
    values (${documentId}::uuid, 'flash', ${audience}, 'v1', 'test')
    returning id
  `);

  let approver: string | null = null;
  if (status === 'approved') {
    const user = await tx.execute<{ id: string }>(sql`
      insert into users (id, username, password_hash)
      values (gen_random_uuid(), 'u' || substr(md5(${`probe-${orgId}`}), 1, 24), 'scrypt$65536$8$1$cHJvYmUtc2FsdA$cHJvYmUtaGFzaC1ub3QtYS1yZWFsLXBhc3N3b3Jk')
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
  profile: { sectors?: string[]; licenses?: string[] } = {},
): Promise<string> {
  const row = await tx.execute<{ id: string }>(sql`
    insert into recipients (org_id, email, segments, sectors, licenses, consent_source, unsubscribe_token)
    values (${orgId}::uuid, ${email}, ${sql.param([...segments])}::text[],
            ${sql.param(profile.sectors ?? [])}::text[], ${sql.param(profile.licenses ?? [])}::text[],
            'web_form', ${`tok-${email}`})
    returning id
  `);
  return String(row[0]?.id);
}

async function reasonFor(tx: Database, draftId: string, recipientId: string): Promise<Record<string, unknown>> {
  const rows = await tx.execute<{ match_reason: Record<string, unknown> }>(sql`
    select match_reason from draft_recipients
    where draft_id = ${draftId}::uuid and recipient_id = ${recipientId}::uuid
  `);
  return rows[0]?.match_reason ?? {};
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

  /**
   * The same connection, the other direction: a matching pair, and another firm
   * with clients of its own. Found 2026-09-13 - the client query had no org_id
   * condition, `withTenant` only sets a setting the owner role ignores, and so
   * every firm's investors were suggested for every firm's investor document.
   * Nothing had leaked only because no firm had clients yet.
   */
  it('suggests this firm’s clients and never another firm’s', async () => {
    await inRolledBackTx(async (tx) => {
      const mine = await firm(tx, 'probe-fanout-g');
      const theirs = await firm(tx, 'probe-fanout-h');
      const draft = await draftFor(tx, mine, 'investor', 'pending_review');
      const myClient = await client(tx, mine, 'benim@probe.test', ['investor']);
      const theirClient = await client(tx, theirs, 'onlarin@probe.test', ['investor']);

      const result = await runFanout(tx, mine, draft);
      const list = await listed(tx, draft);

      expect(list).toContain(myClient);
      expect(list).not.toContain(theirClient);
      expect(result.considered).toBe(1);
    });
  });
});

describe.skipIf(!handles)('the client profile, through the code that writes the list', () => {
  /**
   * The reason the profile exists: a regulation for payment institutions should
   * reach the licensed payment institution and not the construction company,
   * though both are "investor" clients of the same firm.
   */
  it('suggests the client whose licence the instrument names, and says so', async () => {
    await inRolledBackTx(async (tx) => {
      const org = await firm(tx, 'probe-profile-a');
      const draft = await draftFor(tx, org, 'investor', 'pending_review', {
        licenses: ['payment_institution'],
      });
      const licensed = await client(tx, org, 'odeme@probe.test', ['investor'], {
        licenses: ['payment_institution'],
      });
      const bank = await client(tx, org, 'banka@probe.test', ['investor'], { licenses: ['bank'] });
      // Nothing recorded about this one: unknown, and unknown is let through.
      const unprofiled = await client(tx, org, 'bilinmiyor@probe.test', ['investor']);

      const result = await runFanout(tx, org, draft);
      const list = await listed(tx, draft);

      expect(list).toContain(licensed);
      expect(list).toContain(unprofiled);
      expect(list).not.toContain(bank);
      expect(result.skipped).toEqual({ profile_mismatch: 1 });
      expect((await reasonFor(tx, draft, licensed))['licenses']).toEqual(['payment_institution']);
      expect((await reasonFor(tx, draft, unprofiled))['licenses']).toEqual([]);
    });
  });

  /** "Why isn't my client here?" answered by the gate that decided, not by silence. */
  it('explains who was left off and why, and counts who cannot be written to', async () => {
    await inRolledBackTx(async (tx) => {
      const org = await firm(tx, 'probe-profile-b');
      const draft = await draftFor(tx, org, 'investor', 'pending_review', {
        licenses: ['payment_institution'],
      });
      await client(tx, org, 'odeme@probe.test', ['investor'], { licenses: ['payment_institution'] });
      const bank = await client(tx, org, 'banka@probe.test', ['investor'], { licenses: ['bank'] });
      const founder = await client(tx, org, 'girisimci@probe.test', ['entrepreneur']);
      const gone = await client(tx, org, 'ayrildi@probe.test', ['investor']);
      await tx.execute(sql`update recipients set opted_out_at = now() where id = ${gone}::uuid`);

      await runFanout(tx, org, draft);
      const others = await explainNotSuggested(tx, org, draft);

      expect(others.clients.map((c) => [c.recipientId, c.reason])).toEqual([
        [bank, 'profile_mismatch'],
        [founder, 'audience_mismatch'],
      ]);
      expect(others.unreachable).toBe(1);
    });
  });

  /**
   * A lawyer may overrule the engine's view of relevance, never a person's own
   * "stop". Found 2026-09-13: the add path checked only that the client was the
   * firm's, so an opted-out client could be put on a list and approved.
   */
  it('lets a lawyer add a client the engine left off, but never one who opted out', async () => {
    await inRolledBackTx(async (tx) => {
      const org = await firm(tx, 'probe-profile-c');
      const draft = await draftFor(tx, org, 'investor', 'pending_review');
      const founder = await client(tx, org, 'girisimci@probe.test', ['entrepreneur']);
      const gone = await client(tx, org, 'ayrildi@probe.test', ['investor']);
      await tx.execute(sql`update recipients set opted_out_at = now() where id = ${gone}::uuid`);
      const user = await tx.execute<{ id: string }>(sql`
        insert into users (id, username, password_hash)
        values (gen_random_uuid(), 'u' || substr(md5('probe-profile-c'), 1, 24), 'scrypt$65536$8$1$cHJvYmUtc2FsdA$cHJvYmUtaGFzaC1ub3QtYS1yZWFsLXBhc3N3b3Jk') returning id
      `);
      const userId = String(user[0]?.id);

      await changeDraftRecipient(tx, org, { draftId: draft, recipientId: founder, change: 'add', userId });
      await expect(
        changeDraftRecipient(tx, org, { draftId: draft, recipientId: gone, change: 'add', userId }),
      ).rejects.toThrow(/abonelikten ayrılmış/);

      expect(await listed(tx, draft)).toEqual([founder]);
    });
  });

  /**
   * A document that concerns no client but matters to the lawyer is written up
   * through the practice lens - for the lawyer, in the lawyer's terms. Nobody is
   * suggested for it, and nobody can be added to it.
   */
  it('keeps a practice note off every client list', async () => {
    await inRolledBackTx(async (tx) => {
      const org = await firm(tx, 'probe-profile-d');
      const draft = await draftFor(tx, org, 'investor', 'pending_review');
      await tx.execute(sql`
        update document_tags set audience = 'none', practice_relevant = true
         where document_id = (select document_id from drafts where id = ${draft}::uuid)
      `);
      await tx.execute(sql`
        update summaries set audience = 'practice'
         where id = (select summary_id from drafts where id = ${draft}::uuid)
      `);
      const investor = await client(tx, org, 'yatirimci@probe.test', ['investor']);
      const user = await tx.execute<{ id: string }>(sql`
        insert into users (id, username, password_hash)
        values (gen_random_uuid(), 'u' || substr(md5('probe-profile-d'), 1, 24), 'scrypt$65536$8$1$cHJvYmUtc2FsdA$cHJvYmUtaGFzaC1ub3QtYS1yZWFsLXBhc3N3b3Jk') returning id
      `);

      await runFanout(tx, org, draft);
      await expect(
        changeDraftRecipient(tx, org, {
          draftId: draft, recipientId: investor, change: 'add', userId: String(user[0]?.id),
        }),
      ).rejects.toThrow(/avukatın kendi takibi/);

      expect(await listed(tx, draft)).toEqual([]);
    });
  });
});
