import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import postgres from 'postgres';
import { recipientListDigest, trialMailboxKey } from '@mr/core';
import { afterAll, describe, expect, it, vi } from 'vitest';

/**
 * The red lines, tried against the database rather than read out of it.
 *
 * `rls.test.ts` and `delivery-guards.test.ts` assert on the text of the
 * migrations, and they earn their place: they fail on the diff that deletes a
 * policy or widens a grant, which is the cheapest moment to catch it. But text
 * is not behaviour. A trigger disabled with ALTER TABLE passes them. A migration
 * that was never applied to this database passes them. A function replaced later
 * by one that still matches the pattern passes them. CLAUDE.md says as much:
 * the tests read the migration, the audit reads the database - and the audit
 * checks posture, not behaviour. Nothing checked behaviour.
 *
 * So these tests do the forbidden things and require the database to stop them.
 * Every one runs inside a transaction that is rolled back, so the suite writes
 * nothing that survives it.
 *
 * They need a database. Without one the suite skips rather than failing, and
 * says so in its name, because a machine with no Postgres should still be able
 * to run `npm test`. `npm run db:audit` remains the check that runs against
 * production.
 */

/**
 * Room for a real network.
 *
 * Every test here is several round trips to a Postgres that is not on this
 * machine, and they share one connection. Under the default timeout the suite
 * passed alone and failed about one run in three alongside the other 47 files -
 * and an intermittently red test is worse than a missing one, because it teaches
 * everyone to re-run instead of read.
 */
vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');

/** Reads only the two connection strings, and only for reading. */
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
const sql = url ? postgres(url, { max: 1, onnotice: () => {} }) : null;

afterAll(async () => {
  await sql?.end({ timeout: 5 });
});

/**
 * The production digest, not a copy of it.
 *
 * The trigger recomputes this in SQL; importing the TypeScript one here means a
 * drift between the two definitions of "the approved list" fails a test rather
 * than silently refusing every send.
 */
const listDigest = recipientListDigest;

/** Marks the rollback deliberate, so a real failure is never mistaken for one. */
class Rollback extends Error {}

/** The transaction handle postgres.js hands to `begin` and `savepoint`. */
type Tx = postgres.TransactionSql<Record<string, unknown>>;

/**
 * Runs the body in a transaction and always rolls it back.
 *
 * The suite therefore leaves the database exactly as it found it, which is what
 * makes it safe to point at the same database everything else uses.
 */
/**
 * Days we asked a source for news. The silence detector counts these, not the
 * days on the calendar: the weekend, the quiet hours and our own outages are
 * not an institution going quiet.
 */
async function looked(tx: Tx, sourceId: string, days: number): Promise<void> {
  for (let day = 1; day <= days; day += 1) {
    await tx`
      insert into fetch_attempts (source_id, domain, url, plan, strategy, http_status, attempted_at)
      values (${sourceId}::uuid, 'probe.test', ${`https://probe.test/bakis-${day}`}, 'a', 'structured', 200,
              now() - make_interval(days => ${day}))
    `;
  }
}

async function inRolledBackTx(body: (tx: Tx) => Promise<void>): Promise<void> {
  if (!sql) return;
  try {
    await sql.begin(async (tx) => {
      await body(tx as Tx);
      throw new Rollback();
    });
  } catch (error) {
    if (!(error instanceof Rollback)) throw error;
  }
}

/**
 * One firm, ready to trade: DPA accepted and a subscription to `planKey`.
 *
 * Fixtures are built on the owner connection, which carries BYPASSRLS - the
 * property assertRlsIsEnforced exists to keep out of the API. That is what makes
 * it usable for setup: policies are off, so two firms' rows can be laid down in
 * one transaction. Every assertion about a policy therefore has to become
 * mr_app first, and the ones about triggers and constraints do not, because
 * those apply to everybody.
 *
 * The DPA is set directly rather than through app.accept_legal_document, which
 * wants a session and an actor; what is under test here is not that path.
 */
async function firm(tx: Tx, slug: string, planKey: string): Promise<string> {
  const [org] = await tx`
    insert into organizations (slug, dpa_accepted_at)
    values (${slug}, now())
    returning id
  `;
  const orgId = String(org?.['id']);
  await tx`
    insert into subscriptions (org_id, plan_id, status)
  -- Explicitly active. The column defaults to 'trialing', and a trial only
  -- grants while its period is running, so a fixture that took the default
  -- would be a firm whose entitlements depend on a date nobody set.
    select ${orgId}::uuid, id, 'active' from plans where key = ${planKey}
  `;
  return orgId;
}

async function recipient(tx: Tx, orgId: string, email: string): Promise<string> {
  const [row] = await tx`
    insert into recipients (org_id, email, segments, consent_source, unsubscribe_token)
    values (${orgId}::uuid, ${email}, array['entrepreneur'], 'web_form', ${`tok-${email}`})
    returning id
  `;
  return String(row?.['id']);
}

/**
 * A document, a summary of it, and a draft of that summary for one firm.
 *
 * An approved draft has to name who approved it and when:
 * `drafts_approval_is_attributable` refuses the status without the attribution,
 * which is the point of the status.
 */
async function draft(tx: Tx, orgId: string, status: string): Promise<string> {
  const [source] = await tx`select id from sources limit 1`;
  const [doc] = await tx`
    insert into documents (source_id, source_url, title, retrieved_via, content_hash)
    values (${String(source?.['id'])}::uuid, 'https://example.test/probe', 'Deneme',
            'structured', ${orgId.replace(/-/g, '').padEnd(64, '0').slice(0, 64)})
    returning id
  `;
  const [summary] = await tx`
    insert into summaries (document_id, style, audience, prompt_version, model)
    values (${String(doc?.['id'])}::uuid, 'flash', 'entrepreneur', 'v1', 'test')
    returning id
  `;
  const approver = status === 'approved' ? await lawyer(tx, orgId) : null;
  const [row] = await tx`
    insert into drafts (org_id, document_id, summary_id, status,
                        approved_by_user_id, approved_at)
    values (${orgId}::uuid, ${String(doc?.['id'])}::uuid, ${String(summary?.['id'])}::uuid,
            ${status}::draft_status, ${approver}::uuid,
            ${approver === null ? null : new Date()})
    returning id
  `;
  return String(row?.['id']);
}

/** Distinct identities, because a firm can have more than one person in it. */
let seat = 0;
const nextSeat = (): number => (seat += 1);

/** Somebody at the firm who can approve. */
async function lawyer(tx: Tx, orgId: string): Promise<string> {
  const n = nextSeat();
  const [user] = await tx`
    insert into users (id, username, password_hash)
    values (gen_random_uuid(), 'u' || substr(md5(${`probe-${orgId}-${n}`}), 1, 24), 'scrypt$65536$8$1$cHJvYmUtc2FsdA$cHJvYmUtaGFzaC1ub3QtYS1yZWFsLXBhc3N3b3Jk')
    returning id
  `;
  const userId = String(user?.['id']);
  await tx`insert into memberships (org_id, user_id) values (${orgId}::uuid, ${userId}::uuid)`;
  return userId;
}

/** Becomes the application role, as the API does, for one firm. */
/**
 * Become the API for the rest of the transaction: its role, its firm and,
 * when the write needs one, the person asking. Memberships, invitations,
 * mailboxes and clients refuse a write from mr_app with no actor set
 * (20260919130000), so passing one is not optional for those.
 */
async function asApp(tx: Tx, orgId: string, actorUserId?: string): Promise<void> {
  await tx`set local role mr_app`;
  await tx`select set_config('app.current_org_id', ${orgId}, true)`;
  if (actorUserId) await tx`select set_config('app.current_user_id', ${actorUserId}, true)`;
}

/** A person in the firm with a given role. Written as the owner, before asApp. */
async function member(tx: Tx, orgId: string, role: 'owner' | 'lawyer' | 'assistant'): Promise<string> {
  const tag = Math.random().toString(36).slice(2, 10);
  const [user] = await tx`
    insert into users (username, password_hash)
    values ('u' || substr(md5(${`member-${role}-${tag}`}), 1, 24), 'scrypt$65536$8$1$cHJvYmUtc2FsdA$cHJvYmUtaGFzaC1ub3QtYS1yZWFsLXBhc3N3b3Jk') returning id
  `;
  const userId = String(user?.['id']);
  await tx`
    insert into memberships (org_id, user_id, role)
    values (${orgId}::uuid, ${userId}::uuid, ${role}::membership_role)
  `;
  return userId;
}

/**
 * Tries something the database should refuse, and returns how it said no.
 *
 * Each attempt gets its own savepoint. Without one the first refusal leaves the
 * transaction aborted, and every later statement fails with "current transaction
 * is aborted" - which looks like a second guard working and is nothing of the
 * kind.
 */
async function rejects(tx: Tx, body: (sp: Tx) => Promise<unknown>): Promise<string> {
  try {
    await tx.savepoint(async (sp) => {
      await body(sp as Tx);
    });
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
  throw new Error('the database allowed it');
}

/** A delivery ready to be claimed, for one recipient. */
async function delivery(tx: Tx, orgId: string, recipientId: string): Promise<string> {
  const [account] = await tx`
    insert into email_accounts (org_id, email_address, smtp_host, smtp_port, smtp_security,
                                smtp_username, smtp_password_ciphertext, token_key_version)
    values (${orgId}::uuid, ${`buro-${orgId}@probe.test`}, 'smtp.probe.test', 465, 'tls',
            ${`buro-${orgId}@probe.test`}, 'x', 1)
    returning id
  `;
  const [row] = await tx`
    insert into deliveries (org_id, recipient_id, email_account_id, subject_tr, digest_date)
    values (${orgId}::uuid, ${recipientId}::uuid, ${String(account?.['id'])}::uuid,
            'Deneme bülteni', current_date)
    returning id
  `;
  return String(row?.['id']);
}

async function claim(tx: Tx, deliveryId: string): Promise<boolean> {
  const [row] = await tx`select app.claim_delivery_for_sending(${deliveryId}::uuid) as ok`;
  return row?.['ok'] === true;
}

describe.skipIf(!sql)('red lines, tried against the database itself', () => {
  /**
   * The one that actually happened. DATABASE_URL_APP was empty, createDatabase
   * fell back to the owner connection, the owner carries BYPASSRLS, and every
   * policy in the schema silently stopped applying - one firm could export
   * another's client list. assertRlsIsEnforced was written over that hole; this
   * is the other half, checking that the policies underneath it do their job.
   */
  it('does not let one firm read another firm\'s clients', async () => {
    await inRolledBackTx(async (tx) => {
      const a = await firm(tx, 'probe-a', 'buro');
      const b = await firm(tx, 'probe-b', 'buro');
      await recipient(tx, a, 'a@probe.test');
      await recipient(tx, b, 'b@probe.test');

      await asApp(tx, a);
      const visible = await tx`select email from recipients`;

      expect(visible.map((r) => r['email'])).toEqual(['a@probe.test']);
    });
  });

  /**
   * On the owner connection, where the policies above do not apply, the one
   * thing left between a query that forgets org_id and a cross-firm write is the
   * table refusing the row. Fan-out forgot exactly that (fixed 2026-09-13), and
   * draft_recipients - unlike the delivery tables - had nothing to refuse it with.
   */
  it('refuses a list, a queued item or a delivery that names another firm’s client', async () => {
    await inRolledBackTx(async (tx) => {
      const a = await firm(tx, 'probe-a', 'buro');
      const b = await firm(tx, 'probe-b', 'buro');
      const draftOfA = await draft(tx, a, 'pending_review');
      const clientOfB = await recipient(tx, b, 'b@probe.test');

      const refusals = [
        await rejects(tx, (sp) => sp`
          insert into draft_recipients (org_id, draft_id, recipient_id, selection, match_reason)
          values (${a}::uuid, ${draftOfA}::uuid, ${clientOfB}::uuid, 'suggested', '{}'::jsonb)
        `),
        await rejects(tx, (sp) => sp`
          insert into delivery_items (org_id, draft_id, recipient_id)
          values (${a}::uuid, ${draftOfA}::uuid, ${clientOfB}::uuid)
        `),
        await rejects(tx, (sp) => sp`
          insert into deliveries (org_id, recipient_id, subject_tr, digest_date)
          values (${a}::uuid, ${clientOfB}::uuid, 'Deneme', current_date)
        `),
      ];

      expect(refusals).toEqual([
        // The table that had no guard at all until 20260913170000.
        expect.stringContaining('draft_recipients_recipient_same_firm_fk'),
        // These two were already refused on insert by their triggers, which fire
        // before any key is checked; the keys add the update path.
        'Delivery item and its recipient belong to different firms.',
        'Delivery and its recipient belong to different firms.',
      ]);
    });
  });

  /** An unset tenant is not "every tenant"; it is none of them. */
  it('shows nothing at all when no tenant context is set', async () => {
    await inRolledBackTx(async (tx) => {
      const a = await firm(tx, 'probe-a', 'buro');
      await recipient(tx, a, 'a@probe.test');

      await tx`set local role mr_app`;
      const visible = await tx`select count(*)::int as n from recipients`;

      expect(visible[0]?.['n']).toBe(0);
    });
  });

  /** Red line #2: approval covers the text. */
  it('refuses to queue a delivery for a draft nobody approved', async () => {
    await inRolledBackTx(async (tx) => {
      const org = await firm(tx, 'probe-a', 'buro');
      const to = await recipient(tx, org, 'a@probe.test');
      const unapproved = await draft(tx, org, 'pending_review');

      const message = await rejects(
        tx,
        (sp) => sp`
          insert into delivery_items (org_id, draft_id, recipient_id)
          values (${org}::uuid, ${unapproved}::uuid, ${to}::uuid)
        `,
      );

      expect(message).toContain('red line #2');
    });
  });

  /**
   * Red line #2 again, and the half that is easy to forget: approval covers the
   * recipient list as well as the text. An approved draft going to somebody the
   * lawyer never saw on the list is the same violation wearing a valid status.
   */
  it('refuses a recipient the approval did not cover', async () => {
    await inRolledBackTx(async (tx) => {
      const org = await firm(tx, 'probe-a', 'buro');
      const approved = await draft(tx, org, 'approved');
      const onTheList = await recipient(tx, org, 'listed@probe.test');
      const notOnIt = await recipient(tx, org, 'unlisted@probe.test');
      await tx`
        insert into draft_recipients (org_id, draft_id, recipient_id)
        values (${org}::uuid, ${approved}::uuid, ${onTheList}::uuid)
      `;

      const message = await rejects(
        tx,
        (sp) => sp`
          insert into delivery_items (org_id, draft_id, recipient_id)
          values (${org}::uuid, ${approved}::uuid, ${notOnIt}::uuid)
        `,
      );

      expect(message).toContain('not on the approved list');
    });
  });

  /**
   * The case the pinned digest was invented for. Approve a list, then add
   * somebody to it: the approval no longer covers what would be sent, however
   * legitimately the client was added.
   */
  it('refuses everything once the list has changed since approval', async () => {
    await inRolledBackTx(async (tx) => {
      const org = await firm(tx, 'probe-a', 'buro');
      const approved = await draft(tx, org, 'approved');
      const first = await recipient(tx, org, 'first@probe.test');
      await tx`
        insert into draft_recipients (org_id, draft_id, recipient_id)
        values (${org}::uuid, ${approved}::uuid, ${first}::uuid)
      `;
      await tx`
        update drafts set approved_recipient_digest = ${listDigest([first])},
                          approved_recipient_count = 1
         where id = ${approved}::uuid
      `;

      // Added after the lawyer looked at it.
      const late = await recipient(tx, org, 'late@probe.test');
      await tx`
        insert into draft_recipients (org_id, draft_id, recipient_id)
        values (${org}::uuid, ${approved}::uuid, ${late}::uuid)
      `;

      // Not even to the client who *was* approved: the list is the unit.
      const message = await rejects(
        tx,
        (sp) => sp`
          insert into delivery_items (org_id, draft_id, recipient_id)
          values (${org}::uuid, ${approved}::uuid, ${first}::uuid)
        `,
      );

      expect(message).toContain('changed after approval');
    });
  });

  /** And the ordinary path still works, or the guard is just an outage. */
  it('allows the recipients the approval did cover', async () => {
    await inRolledBackTx(async (tx) => {
      const org = await firm(tx, 'probe-a', 'buro');
      const approved = await draft(tx, org, 'approved');
      const to = await recipient(tx, org, 'listed@probe.test');
      await tx`
        insert into draft_recipients (org_id, draft_id, recipient_id)
        values (${org}::uuid, ${approved}::uuid, ${to}::uuid)
      `;
      await tx`
        update drafts set approved_recipient_digest = ${listDigest([to])},
                          approved_recipient_count = 1
         where id = ${approved}::uuid
      `;

      await expect(
        tx`
          insert into delivery_items (org_id, draft_id, recipient_id)
          values (${org}::uuid, ${approved}::uuid, ${to}::uuid)
        `,
      ).resolves.toBeTruthy();
    });
  });

  /** Nothing crosses firms, even under the owner connection the worker uses. */
  it('refuses a delivery item that mixes two firms', async () => {
    await inRolledBackTx(async (tx) => {
      const a = await firm(tx, 'probe-a', 'buro');
      const b = await firm(tx, 'probe-b', 'buro');
      const theirs = await recipient(tx, b, 'b@probe.test');
      const ours = await draft(tx, a, 'approved');

      const message = await rejects(
        tx,
        (sp) => sp`
          insert into delivery_items (org_id, draft_id, recipient_id)
          values (${a}::uuid, ${ours}::uuid, ${theirs}::uuid)
        `,
      );

      expect(message).toContain('different firms');
    });
  });

  /**
   * Red line #9. pgmq archives rather than deletes, so an email address written
   * to a queue outlives the recipients row it came from and survives both the
   * retention policy and an erasure request.
   */
  it('refuses a queue payload carrying an email address', async () => {
    await inRolledBackTx(async (tx) => {
      const message = await rejects(tx, (sp) =>
        sp`select app.enqueue('notify', jsonb_build_object('to', 'muvekkil@example.com'))`,
      );

      expect(message.length).toBeGreaterThan(0);
    });
  });

  it('still accepts a payload that carries only identifiers', async () => {
    await inRolledBackTx(async (tx) => {
      const sent = await tx`
        select app.enqueue('notify', jsonb_build_object('job', 'silence-check')) as id
      `;
      expect(Number(sent[0]?.['id'])).toBeGreaterThan(0);
    });
  });

  /**
   * The package gate. One key carries the whole line - Solo is the full product
   * minus sending to the firm's own clients - and app.org_has_entitlement is its
   * only authority, so it has to be the thing that actually refuses.
   */
  /**
   * Until 2026-10-05 this was "keeps a Solo firm from holding a client list".
   * Every package sends now (20261005150000); the firm the gate still stops is
   * one whose subscription is not live, and the property is the same: no
   * client list without the entitlement, refused by the policy itself.
   */
  it('keeps a firm without client delivery from holding a client list at all', async () => {
    await inRolledBackTx(async (tx) => {
      const lapsed = await firm(tx, 'probe-lapsed', 'buro');
      const owner = await member(tx, lapsed, 'owner');
      await tx`update subscriptions set status = 'expired' where org_id = ${lapsed}::uuid`;

      const [gate] = await tx`
        select app.org_has_entitlement(${lapsed}::uuid, 'client_delivery.enabled') as ok
      `;
      expect(gate?.['ok']).toBe(false);

      // As the application role, because this gate is a policy rather than a
      // trigger. The distinction is the design: the worker's owner connection
      // is outside it, which is why CLAUDE.md requires the worker to carry an
      // explicit org_id condition as well as a tenant context. The caller is
      // the firm's owner, so the refusal is the package's and nothing else's.
      await asApp(tx, lapsed, owner);
      const message = await rejects(tx, (sp) => recipient(sp, lapsed, 'client@probe.test'));
      expect(message).toMatch(/row-level security|müvekkil sınırına ulaşıldı \(0/);
    });
  });

  it('lets every package hold one - Solo included since 2026-10-05', async () => {
    for (const planKey of ['solo', 'buro'] as const) {
      await inRolledBackTx(async (tx) => {
        const org = await firm(tx, `probe-${planKey}`, planKey);

        const [gate] = await tx`
          select app.org_has_entitlement(${org}::uuid, 'client_delivery.enabled') as ok
        `;
        expect(gate?.['ok']).toBe(true);

        // Adding a client is a lawyer's decision, and the database now asks who
        // is making it. Solo's one seat is its owner.
        const lawyer = await member(tx, org, planKey === 'solo' ? 'owner' : 'lawyer');
        await asApp(tx, org, lawyer);
        await expect(recipient(tx, org, 'client@probe.test')).resolves.toBeTruthy();
      });
    }
  });

  /**
   * Approving a draft is what lets an email leave the firm, and only a lawyer or
   * an owner may do it. So the act that makes somebody a lawyer is the act that
   * grants that authority, and the firm has to be able to ask who performed it.
   */
  it('writes down who was invited, who joined, whose role changed and who was taken out', async () => {
    await inRolledBackTx(async (tx) => {
      const buro = await firm(tx, 'probe-team-audit', 'buro');
      const owner = await member(tx, buro, 'owner');
      const assistant = await member(tx, buro, 'assistant');

      const entries = async (): Promise<{ action: string; subject: string | null; actor: string | null; metadata: Record<string, unknown> }[]> => {
        const rows = await tx`
          select action::text as action, subject_id::text as subject, actor_user_id::text as actor, metadata
            from audit_log
           where org_id = ${buro}::uuid and action::text like 'membership.%'
           order by occurred_at, action
        `;
        return rows.map((r) => ({
          action: String(r['action']),
          subject: r['subject'] === null ? null : String(r['subject']),
          actor: r['actor'] === null ? null : String(r['actor']),
          metadata: r['metadata'] as Record<string, unknown>,
        }));
      };

      // Joining is written by the membership itself, whichever path created it.
      expect((await entries()).map((e) => [e.action, e.subject, e.metadata])).toEqual([
        ['membership.joined', owner, { role: 'owner' }],
        ['membership.joined', assistant, { role: 'assistant' }],
      ]);

      await asApp(tx, buro, owner);
      await tx`
        insert into invitations (org_id, email, role, invited_by_user_id, token_hash, expires_at)
        values (${buro}::uuid, 'yeni@probe.test', 'lawyer', ${owner}::uuid, repeat('a', 64), now() + interval '7 days')
      `;
      const invited = (await entries()).find((e) => e.action === 'membership.invited');
      expect(invited?.actor).toBe(owner);
      expect(invited?.metadata).toEqual({ role: 'lawyer' });
      // The address stays in the invitation row, which has its own retention.
      expect(JSON.stringify(invited?.metadata)).not.toContain('yeni@probe.test');

      await tx`update memberships set role = 'lawyer' where org_id = ${buro}::uuid and user_id = ${assistant}::uuid`;
      const promoted = (await entries()).find((e) => e.action === 'membership.role_changed');
      expect([promoted?.actor, promoted?.subject, promoted?.metadata]).toEqual([
        owner,
        assistant,
        { from: 'assistant', to: 'lawyer' },
      ]);

      await tx`delete from memberships where org_id = ${buro}::uuid and user_id = ${assistant}::uuid`;
      const removed = (await entries()).find((e) => e.action === 'membership.removed');
      expect([removed?.actor, removed?.subject, removed?.metadata]).toEqual([owner, assistant, { role: 'lawyer' }]);
    });
  });

  /**
   * The package sells a list of people the firm may write to. Somebody who used
   * the opt-out link can never be written to again, so they are not on it -
   * their row stays as the evidence that they asked to be left alone.
   */
  it('gives back the place of a client who opted out, and keeps their record', async () => {
    await inRolledBackTx(async (tx) => {
      const buro = await firm(tx, 'probe-seat', 'buro');
      const lawyer = await member(tx, buro, 'lawyer');
      await asApp(tx, buro, lawyer);
      await recipient(tx, buro, 'ayrilan@probe.test');

      const inUse = async (): Promise<number> => {
        const [row] = await tx`select app.recipients_in_use(${buro}::uuid) as used`;
        return Number(row?.['used']);
      };
      expect(await inUse()).toBe(1);

      await tx`update recipients set opted_out_at = now() where org_id = ${buro}::uuid`;
      expect(await inUse()).toBe(0);

      // The row is still there, and still refuses to be written to.
      const [kept] = await tx`
        select count(*)::int as n from recipients
         where org_id = ${buro}::uuid and email = 'ayrilan@probe.test'
      `;
      expect(kept?.['n']).toBe(1);
    });
  });

  /**
   * KVKK m.12/2: the firm is the controller and we are the processor, and there
   * is no client data without a written contract between them. The guard fires
   * on the first client rather than at signup, which is the moment it is about.
   */
  it('refuses client data from a firm that has not signed the DPA', async () => {
    await inRolledBackTx(async (tx) => {
      const [org] = await tx`
        insert into organizations (slug) values ('probe-nodpa')
        returning id
      `;
      const orgId = String(org?.['id']);
      await tx`
        insert into subscriptions (org_id, plan_id, status)
        select ${orgId}::uuid, id, 'active' from plans where key = 'buro'
      `;

      const message = await rejects(tx, (sp) => recipient(sp, orgId, 'client@probe.test'));
      expect(message).toMatch(/DPA|sözleşme/i);
    });
  });

  /**
   * ETK. The opt-out check lived in one query's WHERE clause, which is one a
   * second code path forgets - and "we forgot which query" is not a defence to
   * having mailed somebody who asked us to stop.
   */
  it('refuses to send to a recipient who opted out', async () => {
    await inRolledBackTx(async (tx) => {
      const org = await firm(tx, 'probe-a', 'buro');
      const to = await recipient(tx, org, 'gone@probe.test');
      const id = await delivery(tx, org, to);
      await tx`update recipients set opted_out_at = now() where id = ${to}::uuid`;

      const message = await rejects(tx, (sp) => sp`select app.claim_delivery_for_sending(${id}::uuid)`);
      expect(message).toContain('ETK');
    });
  });

  it('refuses to send to an address on the suppression list', async () => {
    await inRolledBackTx(async (tx) => {
      const org = await firm(tx, 'probe-a', 'buro');
      const to = await recipient(tx, org, 'bounced@probe.test');
      const id = await delivery(tx, org, to);
      await tx`
        insert into suppression_list (org_id, email_hash, reason)
        values (${org}::uuid, app.suppression_hash('bounced@probe.test'), 'hard_bounce')
      `;

      const message = await rejects(tx, (sp) => sp`select app.claim_delivery_for_sending(${id}::uuid)`);
      expect(message).toContain('bastırma');
    });
  });

  it('refuses to send to a recipient who has been erased', async () => {
    await inRolledBackTx(async (tx) => {
      const org = await firm(tx, 'probe-a', 'buro');
      const to = await recipient(tx, org, 'erased@probe.test');
      const id = await delivery(tx, org, to);
      await tx`update recipients set deleted_at = now() where id = ${to}::uuid`;

      const message = await rejects(tx, (sp) => sp`select app.claim_delivery_for_sending(${id}::uuid)`);
      expect(message).toContain('silinmiş');
    });
  });

  /**
   * The duplicate this was mostly written for: a worker dying after the provider
   * accepted the message and before the row was updated used to leave it
   * `pending` for the next worker to send again.
   */
  it('lets only one worker claim a delivery', async () => {
    await inRolledBackTx(async (tx) => {
      const org = await firm(tx, 'probe-a', 'buro');
      const to = await recipient(tx, org, 'ok@probe.test');
      const id = await delivery(tx, org, to);

      expect(await claim(tx, id)).toBe(true);
      expect(await claim(tx, id)).toBe(false);
    });
  });

  /** A worker that died mid-send must not strand the delivery forever. */
  it('lets a stale claim be taken again', async () => {
    await inRolledBackTx(async (tx) => {
      const org = await firm(tx, 'probe-a', 'buro');
      const to = await recipient(tx, org, 'ok@probe.test');
      const id = await delivery(tx, org, to);

      expect(await claim(tx, id)).toBe(true);
      // claimed_at, not updated_at: the touch trigger rewrites updated_at on
      // every write, so a claim measured by it would never grow stale.
      await tx`update deliveries set claimed_at = now() - interval '1 hour' where id = ${id}::uuid`;

      const [row] = await tx`
        select app.claim_delivery_for_sending(${id}::uuid, interval '10 minutes') as ok
      `;
      expect(row?.['ok']).toBe(true);
    });
  });

  /**
   * Without this the gate is optional: any path could go straight to `sent` and
   * never pass the consent check, which is exactly what the old code did.
   */
  it('refuses to mark a delivery sent that was never claimed', async () => {
    await inRolledBackTx(async (tx) => {
      const org = await firm(tx, 'probe-a', 'buro');
      const to = await recipient(tx, org, 'ok@probe.test');
      const id = await delivery(tx, org, to);

      const message = await rejects(
        tx,
        (sp) => sp`update deliveries set status = 'sent', sent_at = now() where id = ${id}::uuid`,
      );
      expect(message).toContain('claimed for sending');
    });
  });

  it('records a send that went through the gate', async () => {
    await inRolledBackTx(async (tx) => {
      const org = await firm(tx, 'probe-a', 'buro');
      const to = await recipient(tx, org, 'ok@probe.test');
      const id = await delivery(tx, org, to);

      expect(await claim(tx, id)).toBe(true);
      await expect(
        tx`update deliveries set status = 'sent', sent_at = now() where id = ${id}::uuid`,
      ).resolves.toBeTruthy();
    });
  });

  /**
   * An opt-out arriving between the claim and the provider's answer must not
   * abort the write that records what has already gone out: that would strand
   * the row as claimed, retry it, and send the very message the opt-out was
   * meant to prevent.
   */
  it('still records a send when the client opts out mid-flight', async () => {
    await inRolledBackTx(async (tx) => {
      const org = await firm(tx, 'probe-a', 'buro');
      const to = await recipient(tx, org, 'ok@probe.test');
      const id = await delivery(tx, org, to);
      expect(await claim(tx, id)).toBe(true);

      await tx`update recipients set opted_out_at = now() where id = ${to}::uuid`;

      await expect(
        tx`update deliveries set status = 'sent', sent_at = now() where id = ${id}::uuid`,
      ).resolves.toBeTruthy();
    });
  });

  /**
   * Red line #6, as a shape rather than a behaviour. The rule is not only that we
   * do not collect more about a client than the address and the segment (the
   * name went in 20260911150000) - it is that the schema has nowhere to put more,
   * so it cannot be filled in later by somebody who never read the rule.
   *
   * Pinned against the live table rather than the schema file, because a column
   * added by hand to the database is exactly the one no reviewer would see. A
   * new column here should fail this test and become a decision.
   */
  it('gives a client record nowhere to hold more than we agreed to collect', async () => {
    if (!sql) return;
    const columns = await sql`
      select column_name from information_schema.columns
       where table_schema = 'public' and table_name = 'recipients'
       order by column_name
    `;

    expect(columns.map((c) => c['column_name'])).toEqual([
      'consent_at',
      'consent_evidence',
      'consent_source',
      'created_at',
      'deleted_at',
      // Who deleted it. NULL means the system did: the retention sweep, or the
      // client's own unsubscribe, which erases them (20260925105000).
      'deleted_by_user_id',
      'email',
      'id',
      // The profile (20260913160000): closed lists, checked by constraints -
      // a company's regulatory position, never a name or a note.
      'language',
      'licenses',
      'opted_out_at',
      'org_id',
      'sectors',
      'segments',
      'topic_interests',
      'unsubscribe_token',
      'updated_at',
    ]);
  });

  /**
   * The same shape for the firm and the person (decided 2026-09-13, migrations
   * 20260913140000 and 20260913150000): no firm name, no person's name, no
   * phone number, no billing details. Data
   * that is never held cannot be stolen, and a column that is not there cannot
   * quietly start filling up again.
   */
  it('gives a firm and a person nowhere to hold a name or a phone number', async () => {
    if (!sql) return;
    const columns = await sql`
      select table_name, column_name from information_schema.columns
       where table_schema = 'public' and table_name in ('organizations', 'users', 'partner_inquiries')
       order by table_name, column_name
    `;
    const of = (table: string) => columns.filter((c) => c['table_name'] === table).map((c) => c['column_name']);

    expect(of('organizations')).toEqual([
      // When the firm was given the thirty days before it signed up (20260914120000):
      // a timestamp about the firm, not about a person.
      'backfilled_at',
      'client_delivery_frozen_at',
      // When the firm closed (20260918110000): a timestamp about the firm. The
      // row survives because deleting it would take audit_log and deliveries
      // with it, and those are the two that have to stay.
      'closed_at',
      // Who closed it. The deletion convention (20260925104000) pairs every
      // marker with an actor, so "which rows are deleted and by whom?" has one
      // answer across the schema rather than seven.
      'closed_by_user_id',
      'created_at',
      'dpa_accepted_at',
      'dpa_accepted_by_user_id',
      'id',
      'slug',
      'updated_at',
    ]);
    // A person is a name and two hashes. `auth_subject` and `email` were
    // dropped on 2026-09-25 when identity stopped being Google's: an address we
    // never wrote to was collected for no purpose the product had, and one that
    // is not collected cannot leak. Where a notification goes is an optional
    // field on `notification_preferences`, which is a delivery address rather
    // than an identity.
    expect(of('users')).toEqual([
      'created_at',
      'id',
      'locked_until',
      'password_hash',
      'password_updated_at',
      'recovery_code_hash',
      'recovery_code_set_at',
      'sign_in_failures',
      'updated_at',
      'username',
    ]);
    // The Partner request carries what the firm wrote and a seat estimate; the
    // phone number went in 20260913150000.
    expect(of('partner_inquiries')).toEqual([
      'created_at',
      'expected_seats',
      'id',
      'internal_note',
      'message_tr',
      'org_id',
      'requested_by_user_id',
      'responded_at',
      'status',
      'updated_at',
    ]);
  });

  /**
   * Red line #7, which stopped needing a check and became a property.
   *
   * There used to be a CHECK here refusing `gmail.compose`, `gmail.readonly`
   * and Graph's `Mail.Read`, because an OAuth grant *could* have carried them.
   * The mailbox moved to SMTP on 2026-09-25 and SMTP has no read verb at all -
   * the protocol cannot express "open this inbox" - so there is no scope column
   * left to constrain.
   *
   * What is worth holding instead is the shape of a live connection: a row that
   * claims to be connected and is missing any part of it is a mailbox that
   * fails on its first send, after a lawyer has approved a letter.
   */
  it('refuses a connected mailbox that could not actually send', async () => {
    await inRolledBackTx(async (tx) => {
      const org = await firm(tx, 'probe-a', 'buro');

      const message = await rejects(
        tx,
        (sp) => sp`
          insert into email_accounts (org_id, email_address, smtp_host, smtp_port, smtp_security,
                                      smtp_username, token_key_version)
          values (${org}::uuid, 'avukat@probe.test', 'smtp.probe.test', 465, 'tls',
                  'avukat@probe.test', 1)
        `,
      );
      expect(message).toContain('live_row_is_complete');
    });
  });

  /** And the column that carried the scopes is gone rather than ignored. */
  it('keeps no column that could hold a read permission', async () => {
    await inRolledBackTx(async (tx) => {
      const columns = await tx`
        select column_name from information_schema.columns
         where table_schema = 'public' and table_name = 'email_accounts'
      `;
      const names = columns.map((c) => String(c['column_name']));

      expect(names).not.toContain('scopes_granted');
      expect(names).not.toContain('provider');
      expect(names).not.toContain('refresh_token_ciphertext');
    });
  });

  /**
   * The seat limit is a race the application cannot win: two invitations accepted
   * in the same second both read "one seat left". So it lives here.
   */
  /** Solo is the lawyer who signed up, and nobody else (20260915100000). */
  it('stops a Solo firm taking a second seat', async () => {
    await inRolledBackTx(async (tx) => {
      const org = await firm(tx, 'probe-solo', 'solo');
      await lawyer(tx, org);

      const message = await rejects(tx, (sp) => lawyer(sp, org));
      expect(message).toContain('sınırına ulaşıldı');
      expect(message).toContain('tek kullanıcılıdır');
    });
  });

  it('will not let a Solo firm invite anyone', async () => {
    await inRolledBackTx(async (tx) => {
      const org = await firm(tx, 'probe-solo', 'solo');
      const owner = await lawyer(tx, org);

      const message = await rejects(
        tx,
        (sp) => sp`
          insert into invitations (org_id, email, role, token_hash, invited_by_user_id, expires_at)
          values (${org}::uuid, 'davetli@probe.test', 'assistant', ${'a1b2c3d4'.repeat(8)},
                  ${owner}::uuid, now() + interval '7 days')
        `,
      );
      expect(message).toContain('tek kullanıcılıdır');
    });
  });

  /** Pending invitations hold a seat, or the limit is one refresh away from useless. */
  it('counts a pending invitation against the seats', async () => {
    await inRolledBackTx(async (tx) => {
      const org = await firm(tx, 'probe-buro', 'buro');
      const owner = await lawyer(tx, org);
      for (let i = 0; i < 4; i += 1) await lawyer(tx, org);
      // Five members and one outstanding invitation: Büro's six seats are taken.
      await tx`
        insert into invitations (org_id, email, role, token_hash, invited_by_user_id, expires_at)
        values (${org}::uuid, 'davetli@probe.test', 'lawyer', ${'a1b2c3d4'.repeat(8)},
                ${owner}::uuid, now() + interval '7 days')
      `;

      const message = await rejects(tx, (sp) => lawyer(sp, org));
      expect(message).toContain('sınırına ulaşıldı (6 kişi)');
    });
  });

  /**
   * A firm that removes its last owner has nobody who can connect a mailbox,
   * invite anyone, or answer a KVKK request - and no way back in to fix it.
   */
  it('will not let a firm remove its last owner', async () => {
    await inRolledBackTx(async (tx) => {
      const org = await firm(tx, 'probe-a', 'buro');
      const owner = await lawyer(tx, org);
      await tx`update memberships set role = 'owner' where user_id = ${owner}::uuid`;

      expect(
        await rejects(tx, (sp) => sp`delete from memberships where user_id = ${owner}::uuid`),
      ).toMatch(/yönetici|owner/i);

      // And the way round that a delete guard alone would miss.
      expect(
        await rejects(
          tx,
          (sp) => sp`update memberships set role = 'assistant' where user_id = ${owner}::uuid`,
        ),
      ).toMatch(/yönetici|owner/i);
    });
  });

  /**
   * The profile is made of closed lists so that it cannot hold a name, a note or
   * anything else about a person. The application validates against the lists;
   * this is the database refusing on its own, for the path that skips the API.
   */
  it('refuses a profile value that is not on the closed list', async () => {
    if (!sql) return;
    for (const [column, value] of [
      ['sectors', 'Ahmet Bey'],
      ['licenses', 'avukat'],
      ['topic_interests', 'vergi'],
    ] as const) {
      await expect(
        inRolledBackTx(async (tx) => {
          const org = await firm(tx, 'probe-a', 'buro');
          const id = await recipient(tx, org, 'profil@probe.test');
          await tx`update recipients set ${tx(column)} = array[${value}] where id = ${id}::uuid`;
        }),
      ).rejects.toThrow(/_valid/);
    }
    await expect(
      inRolledBackTx(async (tx) => {
        const org = await firm(tx, 'probe-a', 'buro');
        const id = await recipient(tx, org, 'profil@probe.test');
        // German has been on the list since 20260915110000; French never was.
        await tx`update recipients set language = 'fr' where id = ${id}::uuid`;
      }),
    ).rejects.toThrow(/recipients_language_valid/);
  });

  /**
   * KVKK erasure. The address has to stop being an address, and the targeting
   * that made this person a target is personal data too - but the consent facts
   * stay, because ETK requires the firm to be able to evidence them.
   */
  it('erases a client without erasing the evidence of their consent', async () => {
    await inRolledBackTx(async (tx) => {
      const org = await firm(tx, 'probe-a', 'buro');
      const id = await recipient(tx, org, 'silinecek@probe.test');
      await tx`
        update recipients
           set topic_interests = array['tax'], sectors = array['fintech_payments'],
               licenses = array['payment_institution'], language = 'en'
         where id = ${id}::uuid
      `;

      await tx`select app.erase_recipient(${id}::uuid)`;
      const [row] = await tx`
        select email, topic_interests, sectors, licenses, language,
               consent_source::text, consent_at, unsubscribe_token, deleted_at
          from recipients where id = ${id}::uuid
      `;

      expect(String(row?.['email'])).not.toContain('silinecek');
      expect(String(row?.['email'])).toContain('@erased.invalid');
      expect(row?.['topic_interests']).toEqual([]);
      // The profile narrowed further than topics did; it goes the same way.
      expect(row?.['sectors']).toEqual([]);
      expect(row?.['licenses']).toEqual([]);
      expect(row?.['language']).toBe('tr');
      expect(row?.['deleted_at']).not.toBeNull();
      // An unsubscribe link printed in an email already sent must not find them again.
      expect(String(row?.['unsubscribe_token'])).not.toBe('tok-silinecek@probe.test');
      // Kept: facts about the consent, not about the person.
      expect(row?.['consent_source']).toBe('web_form');
      expect(row?.['consent_at']).not.toBeNull();
    });
  });

  /**
   * A broken parser does not throw. It returns nothing, the pipeline runs
   * happily, and the first person to notice is a client asking why they were not
   * told about a regulation their competitor knew about. app.silent_sources is
   * the only guard against that - and it read `documents` only, while the
   * mevzuat.gov.tr pass writes `legislation_updates`, so one of the two working
   * sources could never appear in it at all.
   */
  it('notices a source that has gone quiet, whichever table its output lands in', async () => {
    await inRolledBackTx(async (tx) => {
      const [source] = await tx`select id from sources where key = 'mevzuat-bilgi-sistemi'`;
      const id = String(source?.['id']);
      await tx`delete from legislation_updates where source_id = ${id}::uuid`;

      // Twelve daily observations, then nine days of nothing.
      for (let i = 0; i < 12; i += 1) {
        await tx`
          insert into legislation_updates (source_id, mevzuat_no, mevzuat_tur, tertip,
                                           title, url, updated_on, observed_at)
          values (${id}::uuid, ${900000 + i}, 1, 5, 'Deneme',
                  ${`https://probe.test/${i}`}, current_date,
                  now() - make_interval(days => ${20 - i}))
        `;
      }

      // And we kept asking. Silence is the days we looked and found nothing,
      // so the looking has to be on the record (20260919190000).
      await looked(tx, id, 9);

      const silent = await tx`select source_key from app.silent_sources()`;
      expect(silent.map((r) => r['source_key'])).toContain('mevzuat-bilgi-sistemi');
    });
  });

  /**
   * The other way round, and the one the system got wrong in the field: between
   * the 10th and the 18th of September the worker was down and every source
   * looked mute. Nobody asked them anything - that is our outage, and a weekend
   * or the nightly quiet does the same thing to the clock.
   */
  it('does not call a source quiet on days nobody asked it anything', async () => {
    await inRolledBackTx(async (tx) => {
      const [source] = await tx`select id from sources where key = 'mevzuat-bilgi-sistemi'`;
      const id = String(source?.['id']);
      await tx`delete from legislation_updates where source_id = ${id}::uuid`;
      await tx`delete from fetch_attempts where source_id = ${id}::uuid`;

      for (let i = 0; i < 12; i += 1) {
        await tx`
          insert into legislation_updates (source_id, mevzuat_no, mevzuat_tur, tertip,
                                           title, url, updated_on, observed_at)
          values (${id}::uuid, ${900000 + i}, 1, 5, 'Deneme',
                  ${`https://probe.test/${i}`}, current_date,
                  now() - make_interval(days => ${20 - i}))
        `;
      }
      // Nine days of nothing, and nine days of not looking.

      const silent = await tx`select source_key from app.silent_sources()`;
      expect(silent.map((r) => r['source_key'])).not.toContain('mevzuat-bilgi-sistemi');
    });
  });

  /**
   * And the other half, or the detector is just an alarm that never stops: a
   * source that started producing again has to fall out of the list, because an
   * operator who arrives to a board of stale alerts stops reading the board.
   */
  it('drops a source from the list once it speaks again', async () => {
    await inRolledBackTx(async (tx) => {
      const [source] = await tx`select id from sources where key = 'mevzuat-bilgi-sistemi'`;
      const id = String(source?.['id']);
      await tx`delete from legislation_updates where source_id = ${id}::uuid`;

      for (let i = 0; i < 12; i += 1) {
        await tx`
          insert into legislation_updates (source_id, mevzuat_no, mevzuat_tur, tertip,
                                           title, url, updated_on, observed_at)
          values (${id}::uuid, ${900000 + i}, 1, 5, 'Deneme',
                  ${`https://probe.test/${i}`}, current_date,
                  now() - make_interval(days => ${20 - i}))
        `;
      }
      await tx`
        insert into legislation_updates (source_id, mevzuat_no, mevzuat_tur, tertip,
                                         title, url, updated_on, observed_at)
        values (${id}::uuid, 999999, 1, 5, 'Bugün', 'https://probe.test/today',
                current_date, now())
      `;

      const silent = await tx`select source_key from app.silent_sources()`;
      expect(silent.map((r) => r['source_key'])).not.toContain('mevzuat-bilgi-sistemi');
    });
  });

  /**
   * The trial is claimable once per mailbox, and the claim outlives the account.
   *
   * The second half is the one that needed a database to prove. Anything that
   * remembered the claim on the organisation, or on the user row, would hand the
   * mailbox a fresh five days the moment somebody deleted their account and
   * signed up again - which is a thing people do on purpose.
   */
  it('grants a trial once per mailbox', async () => {
    await inRolledBackTx(async (tx) => {
      const org = await firm(tx, 'probe-trial', 'buro');
      const key = trialMailboxKey('ada@buronuz.com');

      const first = await tx`select app.claim_trial(${key}, ${org}::uuid) as ok`;
      const second = await tx`select app.claim_trial(${key}, ${org}::uuid) as ok`;

      expect(first[0]?.['ok']).toBe(true);
      expect(second[0]?.['ok']).toBe(false);
    });
  });

  it('still refuses after the account that claimed it is deleted', async () => {
    await inRolledBackTx(async (tx) => {
      const org = await firm(tx, 'probe-trial', 'buro');
      const key = trialMailboxKey('ada@buronuz.com');
      await tx`select app.claim_trial(${key}, ${org}::uuid)`;

      await tx`delete from organizations where id = ${org}::uuid`;

      const again = await tx`select app.claim_trial(${key}, NULL) as ok`;
      expect(again[0]?.['ok']).toBe(false);
    });
  });

  /**
   * The folding is the guard. Without it the rule stops anybody who cannot be
   * bothered to type a dot, which is nobody worth stopping.
   */
  it('treats one mailbox written five ways as one claim', async () => {
    await inRolledBackTx(async (tx) => {
      const org = await firm(tx, 'probe-trial', 'buro');
      const written = [
        'ahmet@gmail.com',
        'Ahmet@Gmail.com',
        'a.h.m.e.t@gmail.com',
        'ahmet+deneme@gmail.com',
        'ah.met+2@googlemail.com',
      ];

      const granted: boolean[] = [];
      for (const address of written) {
        const rows = await tx`
          select app.claim_trial(${trialMailboxKey(address)}, ${org}::uuid) as ok
        `;
        granted.push(rows[0]?.['ok'] === true);
      }

      expect(granted).toEqual([true, false, false, false, false]);
    });
  });

  /** And a different mailbox is still a different mailbox. */
  it('does not confuse two people at a provider that keeps dots', async () => {
    await inRolledBackTx(async (tx) => {
      const org = await firm(tx, 'probe-trial', 'buro');
      const one = await tx`
        select app.claim_trial(${trialMailboxKey('ada.yilmaz@buronuz.com')}, ${org}::uuid) as ok
      `;
      const other = await tx`
        select app.claim_trial(${trialMailboxKey('adayilmaz@buronuz.com')}, ${org}::uuid) as ok
      `;

      expect(one[0]?.['ok']).toBe(true);
      expect(other[0]?.['ok']).toBe(true);
    });
  });

  /**
   * A trial that never ends is a free account for life. The entitlement function
   * reads the period rather than the status alone, so this is true the second
   * the clock passes it, with no job that can fail to run.
   */
  it('stops granting the moment a trial has run out', async () => {
    await inRolledBackTx(async (tx) => {
      const org = await firm(tx, 'probe-trial', 'buro');

      await tx`
        update subscriptions
           set status = 'trialing', current_period_end = now() + interval '1 day'
         where org_id = ${org}::uuid
      `;
      const during = await tx`
        select app.org_has_entitlement(${org}::uuid, 'client_delivery.enabled') as ok
      `;
      expect(during[0]?.['ok']).toBe(true);

      await tx`
        update subscriptions set current_period_end = now() - interval '1 minute'
         where org_id = ${org}::uuid
      `;
      const after = await tx`
        select app.org_has_entitlement(${org}::uuid, 'client_delivery.enabled') as ok
      `;
      expect(after[0]?.['ok']).toBe(false);
    });
  });

  /** The audit log is evidence. Evidence the application can rewrite is not. */
  it('does not let the application rewrite or delete the audit log', async () => {
    await inRolledBackTx(async (tx) => {
      const org = await firm(tx, 'probe-a', 'buro');
      await tx`
        insert into audit_log (org_id, action, subject_type)
        values (${org}::uuid, 'recipient.created', 'recipient')
      `;

      await asApp(tx, org);
      expect(
        await rejects(tx, (sp) => sp`update audit_log set action = 'recipient.deleted'`),
      ).toMatch(/permission|denied|izin/i);
      expect(await rejects(tx, (sp) => sp`delete from audit_log`)).toMatch(
        /permission|denied|izin/i,
      );
    });
  });
});

/**
 * The five days, tried against the database.
 *
 * Until 2026-09-17 there was nothing here to try: the trial always opened on
 * Solo whatever the price table had sold, and nothing ever ended it, because
 * no ceiling asked whether the period was still running except for a trial and
 * no route asked at all. The product was free and permanent.
 *
 * These do the two things a firm would try - keep using it after the five days,
 * and switch packages to buy another five - and require the database to refuse.
 */
describe('the trial ends', () => {
  /** A firm whose subscription is in a given state, period end included. */
  async function firmWith(
    tx: Tx,
    slug: string,
    planKey: string,
    status: string,
    /** Where the period ends, relative to now. Negative is a lapsed one. */
    endsInDays: number,
  ): Promise<string> {
    const [org] = await tx`insert into organizations (slug) values (${slug}) returning id`;
    const orgId = String(org?.['id']);
    await tx`
      insert into subscriptions (org_id, plan_id, status, current_period_start, current_period_end)
      select ${orgId}::uuid, id, ${status}::subscription_status,
             now() - interval '30 days', now() + make_interval(days => ${endsInDays})
        from plans where key = ${planKey}
    `;
    return orgId;
  }

  it('grants the package it was started on while it runs', async () => {
    await inRolledBackTx(async (tx) => {
      const buro = await firmWith(tx, 'probe-trial-live', 'buro', 'trialing', 2);
      const [gate] = await tx`
        select app.org_has_entitlement(${buro}::uuid, 'client_delivery.enabled') as ok
      `;
      expect(gate?.['ok']).toBe(true);
    });
  });

  it('grants nothing the moment its last day is past', async () => {
    await inRolledBackTx(async (tx) => {
      const buro = await firmWith(tx, 'probe-trial-over', 'buro', 'trialing', -1);

      // The status still says 'trialing'; the job that writes 'expired' tidies
      // the row and is not what ends the access.
      const [gate] = await tx`
        select app.org_has_entitlement(${buro}::uuid, 'client_delivery.enabled') as ok,
               app.subscription_is_live(${buro}::uuid) as live,
               app.seat_limit(${buro}::uuid) as seats
      `;
      expect(gate?.['live']).toBe(false);
      expect(gate?.['ok']).toBe(false);
      // A lapsed Büro firm falls back to the Solo ceiling, not to Büro's six.
      expect(Number(gate?.['seats'])).toBe(1);
    });
  });

  it('gives a failed card two weeks, and not a month', async () => {
    await inRolledBackTx(async (tx) => {
      const recent = await firmWith(tx, 'probe-past-due', 'buro', 'past_due', -3);
      const stale = await firmWith(tx, 'probe-past-due-old', 'buro', 'past_due', -30);

      const [rows] = await tx`
        select app.subscription_is_live(${recent}::uuid) as recent,
               app.subscription_is_live(${stale}::uuid) as stale
      `;
      expect(rows?.['recent']).toBe(true);
      expect(rows?.['stale']).toBe(false);
    });
  });

  it('starts on the package the firm chose, and refuses one that is not sold', async () => {
    await inRolledBackTx(async (tx) => {
      const [row] = await tx`
        select * from app.register('probe-subject-buro', 'scrypt$65536$8$1$cHJvYmUtc2FsdA$cHJvYmUtaGFzaC1ub3QtYS1yZWFsLXBhc3N3b3Jk', NULL, 'buro')
      `;
      expect(row?.['plan_key']).toBe('buro');
      expect(row?.['trial_granted']).toBe(true);

      const message = await rejects(tx, (sp) => sp`
        select * from app.register('probe-subject-partner', 'scrypt$65536$8$1$cHJvYmUtc2FsdA$cHJvYmUtaGFzaC1ub3QtYS1yZWFsLXBhc3N3b3Jk', NULL, 'partner')
      `);
      expect(message).toMatch(/solo or buro/i);
    });
  });

  it('does not buy a day by switching packages', async () => {
    await inRolledBackTx(async (tx) => {
      const [row] = await tx`
        select * from app.register('probe-subject-switch', 'scrypt$65536$8$1$cHJvYmUtc2FsdA$cHJvYmUtaGFzaC1ub3QtYS1yZWFsLXBhc3N3b3Jk', NULL, 'solo')
      `;
      const orgId = String(row?.['org_id']);
      const userId = String(row?.['user_id']);
      const [before] = await tx`
        select current_period_end from subscriptions where org_id = ${orgId}::uuid
      `;

      await tx`select set_config('app.current_org_id', ${orgId}, true)`;
      const [chosen] = await tx`select * from app.choose_trial_plan(${userId}::uuid, 'buro')`;
      expect(chosen?.['plan_key']).toBe('buro');

      const [after] = await tx`
        select current_period_end from subscriptions where org_id = ${orgId}::uuid
      `;
      expect(String(after?.['current_period_end'])).toBe(String(before?.['current_period_end']));
    });
  });

  it('cannot be restarted after it is over', async () => {
    await inRolledBackTx(async (tx) => {
      const [row] = await tx`
        select * from app.register('probe-subject-restart', 'scrypt$65536$8$1$cHJvYmUtc2FsdA$cHJvYmUtaGFzaC1ub3QtYS1yZWFsLXBhc3N3b3Jk', NULL, 'solo')
      `;
      const orgId = String(row?.['org_id']);
      const userId = String(row?.['user_id']);
      await tx`
        update subscriptions set current_period_end = now() - interval '1 day'
         where org_id = ${orgId}::uuid
      `;

      await tx`select set_config('app.current_org_id', ${orgId}, true)`;
      const message = await rejects(tx, (sp) => sp`
        select * from app.choose_trial_plan(${userId}::uuid, 'buro')
      `);
      expect(message).toMatch(/deneme süresi/i);
    });
  });

  it('is not the owner’s to hand to somebody who is not the owner', async () => {
    await inRolledBackTx(async (tx) => {
      const [row] = await tx`
        select * from app.register('probe-subject-role', 'scrypt$65536$8$1$cHJvYmUtc2FsdA$cHJvYmUtaGFzaC1ub3QtYS1yZWFsLXBhc3N3b3Jk', NULL, 'buro')
      `;
      const orgId = String(row?.['org_id']);

      const [other] = await tx`
        insert into users (username, password_hash)
        values ('u' || substr(md5('probe-subject-assistant'), 1, 24), 'scrypt$65536$8$1$cHJvYmUtc2FsdA$cHJvYmUtaGFzaC1ub3QtYS1yZWFsLXBhc3N3b3Jk') returning id
      `;
      const otherId = String(other?.['id']);
      await tx`
        insert into memberships (org_id, user_id, role)
        values (${orgId}::uuid, ${otherId}::uuid, 'assistant')
      `;

      await tx`select set_config('app.current_org_id', ${orgId}, true)`;
      const message = await rejects(tx, (sp) => sp`
        select * from app.choose_trial_plan(${otherId}::uuid, 'buro')
      `);
      expect(message).toMatch(/owner/i);
    });
  });
});

/**
 * A disconnected mailbox keeps no key.
 *
 * `revoked_at` stopped us using the token and left the sealed value in the row.
 * A refresh token is the standing ability to send mail as a law firm, and a
 * firm that presses disconnect has said, in the only words the product gives
 * it, that we should not be able to. Keeping the sealed value afterwards means
 * the one thing that could still do it is the one thing we did not throw away.
 */
describe('a revoked mailbox', () => {
  async function mailbox(tx: Tx, orgId: string): Promise<string> {
    const [row] = await tx`
      insert into email_accounts (org_id, email_address, smtp_host, smtp_port, smtp_security,
                                  smtp_username, smtp_password_ciphertext, token_key_version)
      values (${orgId}::uuid, ${`buro-${orgId}@probe.test`}, 'smtp.probe.test', 465, 'tls',
              ${`buro-${orgId}@probe.test`}, 'v1.sealed-probe', 1)
      returning id
    `;
    return String(row?.['id']);
  }

  it('drops the key when the connection is revoked', async () => {
    await inRolledBackTx(async (tx) => {
      const org = await firm(tx, 'probe-revoke', 'buro');
      const id = await mailbox(tx, org);

      await tx`update email_accounts set revoked_at = now() where id = ${id}::uuid`;

      const [after] = await tx`
        select smtp_password_ciphertext as key, revoked_at from email_accounts where id = ${id}::uuid
      `;
      expect(after?.['key']).toBeNull();
      expect(after?.['revoked_at']).not.toBeNull();
    });
  });

  it('will not let a live connection exist without one', async () => {
    await inRolledBackTx(async (tx) => {
      const org = await firm(tx, 'probe-keyless', 'buro');
      const message = await rejects(tx, (sp) => sp`
        insert into email_accounts (org_id, email_address, smtp_host, smtp_port, smtp_security,
                                    smtp_username, smtp_password_ciphertext, token_key_version)
        values (${org}::uuid, 'keyless@probe.test', 'smtp.probe.test', 465, 'tls',
                'keyless@probe.test', null, 1)
      `);
      expect(message).toMatch(/email_accounts_live_row_is_complete/i);
    });
  });
});

/**
 * Closing the account, tried against the database.
 *
 * "Delete everything" and "keep what the law requires" are the same sentence
 * read from two ends, and the only way to know which end a function is at is to
 * close a firm and look at what is left. These do that: a firm with a client,
 * a sent draft, a delivery record and a connected mailbox is closed, and each
 * thing is checked for individually rather than counted.
 */
describe('closing the account', () => {
  it('erases the firm and leaves what has to survive', async () => {
    await inRolledBackTx(async (tx) => {
      const org = await firm(tx, 'probe-close', 'buro');
      const [user] = await tx`
        insert into users (username, password_hash)
        values ('u' || substr(md5('probe-close-subject'), 1, 24), 'scrypt$65536$8$1$cHJvYmUtc2FsdA$cHJvYmUtaGFzaC1ub3QtYS1yZWFsLXBhc3N3b3Jk') returning id
      `;
      const userId = String(user?.['id']);
      await tx`
        insert into memberships (org_id, user_id, role) values (${org}::uuid, ${userId}::uuid, 'owner')
      `;
      const clientId = await recipient(tx, org, 'client@probe.test');
      await tx`
        insert into email_accounts (org_id, email_address, smtp_host, smtp_port, smtp_security,
                                    smtp_username, smtp_password_ciphertext, token_key_version)
        values (${org}::uuid, 'buro@probe.test', 'smtp.probe.test', 465, 'tls',
                'buro@probe.test', 'v1.sealed', 1)
      `;
      await tx`
        insert into watched_laws (org_id, law_number) values (${org}::uuid, '6698')
      `;
      await tx`
        insert into audit_log (org_id, actor_user_id, action, subject_type, subject_id, metadata)
        values (${org}::uuid, ${userId}::uuid, 'recipient.created', 'recipients', ${clientId}::uuid, '{}'::jsonb)
      `;

      await tx`select set_config('app.current_org_id', ${org}, true)`;
      const [result] = await tx`select * from app.close_account(${userId}::uuid)`;
      expect(result?.['outcome']).toBe('closed');
      expect(Number(result?.['erased_recipients'])).toBe(1);

      // Gone: the person, the key, the settings, the identity.
      const [client] = await tx`select email from recipients where id = ${clientId}::uuid`;
      expect(String(client?.['email'])).toMatch(/@erased\.invalid$/);

      const [mailbox] = await tx`
        select smtp_password_ciphertext as key, revoked_at from email_accounts where org_id = ${org}::uuid
      `;
      expect(mailbox?.['key']).toBeNull();
      expect(mailbox?.['revoked_at']).not.toBeNull();

      const [watched] = await tx`select count(*)::int as n from watched_laws where org_id = ${org}::uuid`;
      expect(Number(watched?.['n'])).toBe(0);

      // The identity, with nothing left to sign in with. There is no address to
      // overwrite any more, which is a stronger guarantee than overwriting one.
      const [who] = await tx`select username, password_hash from users where id = ${userId}::uuid`;
      expect(String(who?.['username'])).toMatch(/^kapatildi-/);
      expect(who?.['password_hash']).toBeNull();

      // Kept: the accountability record, and the firm's own row to hang it on.
      const [audit] = await tx`
        select count(*)::int as n from audit_log where org_id = ${org}::uuid
      `;
      expect(Number(audit?.['n'])).toBeGreaterThanOrEqual(2);
      const [closing] = await tx`
        select count(*)::int as n from audit_log
         where org_id = ${org}::uuid and action = 'account.closed'
      `;
      expect(Number(closing?.['n'])).toBe(1);

      const [closed] = await tx`select closed_at from organizations where id = ${org}::uuid`;
      expect(closed?.['closed_at']).not.toBeNull();

      const [sub] = await tx`select status from subscriptions where org_id = ${org}::uuid`;
      expect(String(sub?.['status'])).toBe('cancelled');
    });
  });

  it('is not a firm anybody can sign in to afterwards', async () => {
    await inRolledBackTx(async (tx) => {
      const [row] = await tx`
        select * from app.register('probe-close-signin', 'scrypt$65536$8$1$cHJvYmUtc2FsdA$cHJvYmUtaGFzaC1ub3QtYS1yZWFsLXBhc3N3b3Jk', NULL, 'solo')
      `;
      const org = String(row?.['org_id']);
      const userId = String(row?.['user_id']);

      const before = await tx`select * from app.resolve_membership(${userId}::uuid)`;
      expect(before.length).toBe(1);

      await tx`select set_config('app.current_org_id', ${org}, true)`;
      await tx`select * from app.close_account(${userId}::uuid)`;

      // Three locks: the name no longer matches, there is no password to
      // present, and a closed firm resolves to nothing even if there were.
      const after = await tx`select * from app.resolve_membership(${userId}::uuid)`;
      expect(after.length).toBe(0);

      const [credential] = await tx`select password_hash from users where id = ${userId}::uuid`;
      expect(credential?.['password_hash']).toBeNull();
    });
  });

  it('lets somebody who is not the owner leave without closing the firm', async () => {
    await inRolledBackTx(async (tx) => {
      const [row] = await tx`
        select * from app.register('probe-leave-owner', 'scrypt$65536$8$1$cHJvYmUtc2FsdA$cHJvYmUtaGFzaC1ub3QtYS1yZWFsLXBhc3N3b3Jk', NULL, 'buro')
      `;
      const org = String(row?.['org_id']);

      const [other] = await tx`
        insert into users (username, password_hash)
        values ('u' || substr(md5('probe-leave-assistant'), 1, 24), 'scrypt$65536$8$1$cHJvYmUtc2FsdA$cHJvYmUtaGFzaC1ub3QtYS1yZWFsLXBhc3N3b3Jk') returning id
      `;
      const otherId = String(other?.['id']);
      await tx`
        insert into memberships (org_id, user_id, role)
        values (${org}::uuid, ${otherId}::uuid, 'assistant')
      `;

      await tx`select set_config('app.current_org_id', ${org}, true)`;
      const [result] = await tx`select * from app.close_account(${otherId}::uuid)`;
      expect(result?.['outcome']).toBe('left');

      const [still] = await tx`select closed_at from organizations where id = ${org}::uuid`;
      expect(still?.['closed_at']).toBeNull();

      const [gone] = await tx`
        select count(*)::int as n from memberships
         where org_id = ${org}::uuid and user_id = ${otherId}::uuid
      `;
      expect(Number(gone?.['n'])).toBe(0);
    });
  });
});

/**
 * What counts as still worth reading.
 *
 * The trap here is that "new" looks like it means "published recently", and it
 * does not. A tebliğ announced three weeks ago whose compliance date is next
 * year is the most valuable row in the panel, because the thing it announces
 * has not happened yet. A regulation published this morning that was superseded
 * this afternoon is worth nothing. These hold both ends.
 */
describe('old news is not news', () => {
  async function document(
    tx: Tx,
    title: string,
    publishedDaysAgo: number,
    extra: { supersededBy?: string; effectiveUntilDaysAgo?: number } = {},
  ): Promise<string> {
    const [src] = await tx`select id from sources where status = 'active' limit 1`;
    const [row] = await tx`
      insert into documents (source_id, source_url, title, published_at, observed_at,
                             retrieved_via, content_hash, lifecycle,
                             superseded_by_document_id, effective_until)
      values (${String(src?.['id'])}::uuid,
              ${`https://probe.test/${title}`}, ${title},
              now() - make_interval(days => ${publishedDaysAgo}),
              now() - make_interval(days => ${publishedDaysAgo}),
              'http', encode(sha256(${title}::bytea), 'hex'), 'active',
              ${extra.supersededBy ?? null},
              ${extra.effectiveUntilDaysAgo === undefined ? null : sqlDaysAgo(extra.effectiveUntilDaysAgo)})
      returning id
    `;
    return String(row?.['id']);
  }

  /** `null` or a date that many days in the past, as a bound parameter. */
  function sqlDaysAgo(days: number): string {
    const d = new Date(Date.now() - days * 86_400_000);
    return d.toISOString().slice(0, 10);
  }

  async function isCurrent(tx: Tx, id: string, days = 7): Promise<boolean> {
    const [row] = await tx`select app.document_is_current(${id}::uuid, ${days}) as ok`;
    return row?.['ok'] === true;
  }

  it('counts this week', async () => {
    await inRolledBackTx(async (tx) => {
      expect(await isCurrent(tx, await document(tx, 'probe-fresh', 2))).toBe(true);
    });
  });

  it('does not count last month on its own', async () => {
    await inRolledBackTx(async (tx) => {
      expect(await isCurrent(tx, await document(tx, 'probe-old', 40))).toBe(false);
    });
  });

  /**
   * The one that matters. Dropping this would throw away exactly what the
   * compliance calendar is sold for.
   */
  it('counts last month when its deadline has not arrived', async () => {
    await inRolledBackTx(async (tx) => {
      const id = await document(tx, 'probe-old-with-deadline', 40);
      await tx`
        insert into document_deadlines (document_id, kind, due_on, basis, quote,
                                        start_offset, end_offset, extractor_version)
        values (${id}::uuid, 'deadline', current_date + 200, 'explicit_date',
                '01.01.2027 tarihine kadar', 0, 25, 1)
      `;
      expect(await isCurrent(tx, id)).toBe(true);
    });
  });

  it('does not count a deadline that has already passed', async () => {
    await inRolledBackTx(async (tx) => {
      const id = await document(tx, 'probe-old-past-deadline', 40);
      await tx`
        insert into document_deadlines (document_id, kind, due_on, basis, quote,
                                        start_offset, end_offset, extractor_version)
        values (${id}::uuid, 'deadline', current_date - 5, 'explicit_date',
                'geçmiş bir tarih', 0, 16, 1)
      `;
      expect(await isCurrent(tx, id)).toBe(false);
    });
  });

  it('does not count one that has been replaced, however fresh', async () => {
    await inRolledBackTx(async (tx) => {
      const newer = await document(tx, 'probe-newer', 1);
      const older = await document(tx, 'probe-superseded', 1, { supersededBy: newer });
      expect(await isCurrent(tx, older)).toBe(false);
      expect(await isCurrent(tx, newer)).toBe(true);
    });
  });

  it('does not count one that has stopped applying', async () => {
    await inRolledBackTx(async (tx) => {
      const id = await document(tx, 'probe-expired', 2, { effectiveUntilDaysAgo: 3 });
      expect(await isCurrent(tx, id)).toBe(false);
    });
  });

  it('closes an unreviewed draft about it, and leaves the lawyer’s work alone', async () => {
    await inRolledBackTx(async (tx) => {
      const org = await firm(tx, 'probe-stale-inbox', 'buro');
      const stale = await document(tx, 'probe-stale-doc', 40);
      const [summary] = await tx`
        insert into summaries (document_id, style, audience, prompt_version, model, body_tr, subject_tr)
        values (${stale}::uuid, 'flash', 'entrepreneur', 'v1', 'probe-model', 'gövde', 'konu')
        returning id
      `;
      const summaryId = String(summary?.['id']);

      const [pending] = await tx`
        insert into drafts (org_id, document_id, summary_id, status)
        values (${org}::uuid, ${stale}::uuid, ${summaryId}::uuid, 'pending_review') returning id
      `;
      // One draft per firm per document, so the lawyer's own work sits on a
      // second stale document rather than a second draft of the same one.
      const alsoStale = await document(tx, 'probe-stale-doc-2', 45);
      const [summary2] = await tx`
        insert into summaries (document_id, style, audience, prompt_version, model, body_tr, subject_tr)
        values (${alsoStale}::uuid, 'flash', 'entrepreneur', 'v1', 'probe-model', 'gövde', 'konu')
        returning id
      `;
      const [edited] = await tx`
        insert into drafts (org_id, document_id, summary_id, status, body_tr)
        values (${org}::uuid, ${alsoStale}::uuid, ${String(summary2?.['id'])}::uuid,
                'edited', 'hukukçunun kendi metni')
        returning id
      `;

      const [swept] = await tx`select app.discard_stale_drafts(7, 100) as n`;
      expect(Number(swept?.['n'])).toBeGreaterThanOrEqual(1);

      const [closed] = await tx`
        select status::text as status, discard_reason from drafts where id = ${String(pending?.['id'])}::uuid
      `;
      expect(closed?.['status']).toBe('discarded');
      expect(closed?.['discard_reason']).toBe('stale');

      // Somebody edited this one. It is work, not clutter.
      const [kept] = await tx`select status::text as status from drafts where id = ${String(edited?.['id'])}::uuid`;
      expect(kept?.['status']).toBe('edited');
    });
  });
});

/**
 * An assistant prepares; a lawyer signs.
 *
 * On the price table, in the capability list and in three languages on the
 * landing page - and true, until 2026-09-19, only because `apps/api` remembered
 * to check. As mr_app with a tenant context an assistant approved a draft and
 * the database allowed it, which is the shape CLAUDE.md names outright: a
 * permission living in the application is bypassed the day a second path to the
 * table opens. Every other decision of this weight was already in the database.
 * The signature itself was not.
 */
describe('who may sign', () => {
  async function approveAs(tx: Tx, role: 'owner' | 'lawyer' | 'assistant'): Promise<string> {
    const org = await firm(tx, `sign-${role}-${Math.random().toString(36).slice(2, 8)}`, 'buro');
    const [src] = await tx`select id from sources where status = 'active' limit 1`;
    const [user] = await tx`
      insert into users (username, password_hash)
      values ('u' || substr(md5(${`sign-${role}-${org}`}), 1, 24), 'scrypt$65536$8$1$cHJvYmUtc2FsdA$cHJvYmUtaGFzaC1ub3QtYS1yZWFsLXBhc3N3b3Jk') returning id
    `;
    const userId = String(user?.['id']);
    await tx`
      insert into memberships (org_id, user_id, role)
      values (${org}::uuid, ${userId}::uuid, ${role}::membership_role)
    `;
    const [doc] = await tx`
      insert into documents (source_id, source_url, title, published_at, observed_at,
                             retrieved_via, content_hash, lifecycle)
      values (${String(src?.['id'])}::uuid, ${`https://probe.test/sign-${org}`}, 'imza denemesi',
              now(), now(), 'http', encode(sha256(${org}::bytea), 'hex'), 'active')
      returning id
    `;
    const [summary] = await tx`
      insert into summaries (document_id, style, audience, prompt_version, model, body_tr, subject_tr)
      values (${String(doc?.['id'])}::uuid, 'flash', 'entrepreneur', 'v1', 'probe', 'gövde', 'konu')
      returning id
    `;
    const [draft] = await tx`
      insert into drafts (org_id, document_id, summary_id, status)
      values (${org}::uuid, ${String(doc?.['id'])}::uuid, ${String(summary?.['id'])}::uuid, 'pending_review')
      returning id
    `;

    await asApp(tx, org);
    return rejects(tx, (sp) => sp`
      update drafts set status = 'approved', approved_by_user_id = ${userId}::uuid, approved_at = now()
       where id = ${String(draft?.['id'])}::uuid and org_id = ${org}::uuid
    `);
  }

  it('refuses an assistant, in the database rather than in the route', async () => {
    await inRolledBackTx(async (tx) => {
      const message = await approveAs(tx, 'assistant');
      expect(message).toMatch(/[Aa]sistan taslak onaylayamaz/);
    });
  });

  it.each(['lawyer', 'owner'] as const)('lets a %s sign', async (role) => {
    await inRolledBackTx(async (tx) => {
      // `rejects` throws when the database allows it, which is what should
      // happen here - so the allowed case is the one that has to fail it.
      await expect(approveAs(tx, role)).rejects.toThrow('the database allowed it');
    });
  });

  /**
   * A signature from another firm's lawyer would be a cross-tenant approval,
   * and nothing else in the system would have caught it: the digest covers the
   * recipient list, not who signed.
   */
  it('refuses a signature from somebody who is not in the firm', async () => {
    await inRolledBackTx(async (tx) => {
      const org = await firm(tx, `sign-outsider-${Math.random().toString(36).slice(2, 8)}`, 'buro');
      const other = await firm(tx, `sign-other-${Math.random().toString(36).slice(2, 8)}`, 'buro');
      const [src] = await tx`select id from sources where status = 'active' limit 1`;
      const [stranger] = await tx`
        insert into users (username, password_hash)
        values ('u' || substr(md5(${`outsider-${org}`}), 1, 24), 'scrypt$65536$8$1$cHJvYmUtc2FsdA$cHJvYmUtaGFzaC1ub3QtYS1yZWFsLXBhc3N3b3Jk') returning id
      `;
      await tx`
        insert into memberships (org_id, user_id, role)
        values (${other}::uuid, ${String(stranger?.['id'])}::uuid, 'lawyer')
      `;
      const [doc] = await tx`
        insert into documents (source_id, source_url, title, published_at, observed_at,
                               retrieved_via, content_hash, lifecycle)
        values (${String(src?.['id'])}::uuid, ${`https://probe.test/out-${org}`}, 'yabancı imza',
                now(), now(), 'http', encode(sha256(${org}::bytea), 'hex'), 'active')
        returning id
      `;
      const [summary] = await tx`
        insert into summaries (document_id, style, audience, prompt_version, model, body_tr, subject_tr)
        values (${String(doc?.['id'])}::uuid, 'flash', 'entrepreneur', 'v1', 'probe', 'g', 'k')
        returning id
      `;
      const [draft] = await tx`
        insert into drafts (org_id, document_id, summary_id, status)
        values (${org}::uuid, ${String(doc?.['id'])}::uuid, ${String(summary?.['id'])}::uuid, 'pending_review')
        returning id
      `;

      await asApp(tx, org);
      const message = await rejects(tx, (sp) => sp`
        update drafts set status = 'approved',
                          approved_by_user_id = ${String(stranger?.['id'])}::uuid, approved_at = now()
         where id = ${String(draft?.['id'])}::uuid and org_id = ${org}::uuid
      `);
      expect(message).toMatch(/büronun üyesi değil/);
    });
  });
});

/**
 * Who may do what - asked of the database, not of the routes.
 *
 * On 2026-09-19 a probe ran as mr_app inside a tenant and asked, one table and
 * one function at a time, what an assistant could do that the API would not
 * let them. The answers ran from making themselves owner to closing the firm in
 * the owner's name. Each is closed in 20260919130000-20260919150000 and pinned
 * here, because a rule that lives only in a route is the rule the next route
 * forgets.
 *
 * Every refusal below names the actor. A refusal because nobody was named would
 * prove that the context was missing, not that the role was wrong - and the
 * second is the claim.
 */
describe('who may do what, asked of the database', () => {
  it('will not let an assistant make themselves owner', async () => {
    await inRolledBackTx(async (tx) => {
      const org = await firm(tx, `who-promote-${Date.now()}`, 'buro');
      await member(tx, org, 'owner');
      const assistant = await member(tx, org, 'assistant');

      await asApp(tx, org, assistant);
      const message = await rejects(tx, (sp) => sp`
        update memberships set role = 'owner'
         where org_id = ${org}::uuid and user_id = ${assistant}::uuid
      `);
      // One UPDATE away from every permission there is: this is the hole the
      // others would have stood on.
      expect(message).toMatch(/Bu yetki sizde yok \(üyelik yönetimi\)/);
    });
  });

  it('refuses a membership write that does not say who is asking', async () => {
    await inRolledBackTx(async (tx) => {
      const org = await firm(tx, `who-anon-${Date.now()}`, 'buro');
      const owner = await member(tx, org, 'owner');

      await asApp(tx, org);
      const message = await rejects(tx, (sp) => sp`
        update memberships set updated_at = now()
         where org_id = ${org}::uuid and user_id = ${owner}::uuid
      `);
      // Fails closed: a code path that forgets to name the actor breaks here,
      // in the suite, rather than quietly allowing the write in production.
      expect(message).toMatch(/kimin yaptığı bilinmeli/);
    });
  });

  it('lets the owner change what a member may do', async () => {
    await inRolledBackTx(async (tx) => {
      const org = await firm(tx, `who-role-${Date.now()}`, 'buro');
      const owner = await member(tx, org, 'owner');
      const lawyer = await member(tx, org, 'lawyer');

      await asApp(tx, org, owner);
      const rows = await tx`
        update memberships set role = 'assistant'
         where org_id = ${org}::uuid and user_id = ${lawyer}::uuid
        returning role
      `;
      expect(rows[0]?.['role']).toBe('assistant');
    });
  });

  it('will not let an assistant issue an invitation - the way round the rule above', async () => {
    await inRolledBackTx(async (tx) => {
      const org = await firm(tx, `who-invite-${Date.now()}`, 'buro');
      await member(tx, org, 'owner');
      const assistant = await member(tx, org, 'assistant');

      await asApp(tx, org, assistant);
      // app.accept_invitation turns any invitation row into a membership, so a
      // lawyer invitation for a second account of their own was an assistant
      // becoming an approver. Measured before the trigger: it worked.
      const message = await rejects(tx, (sp) => sp`
        insert into invitations (org_id, email, role, invited_by_user_id, token_hash)
        values (${org}::uuid, 'second-account@probe.test', 'lawyer', ${assistant}::uuid,
                encode(sha256('who-invite'::bytea), 'hex'))
      `);
      expect(message).toMatch(/Bu yetki sizde yok \(davet yönetimi\)/);
    });
  });

  it('still admits somebody the owner invited', async () => {
    await inRolledBackTx(async (tx) => {
      const org = await firm(tx, `who-admit-${Date.now()}`, 'buro');
      const owner = await member(tx, org, 'owner');
      const invitee = `invitee-${Date.now()}@probe.test`;
      const token = `who-admit-${Math.random().toString(36).slice(2)}`;

      // The invitee registers first and redeems the token as themselves. The
      // link used to be bound to the address it was sent to; there is no address
      // on file since 2026-09-25, so what binds it is that redeeming it needs an
      // account of one's own - `app.accept_invitation` refuses an id that does
      // not exist. Created here, as the owner, because in production it happens
      // through `app.register` before any of this.
      const [newcomer] = await tx`
        insert into users (username, password_hash)
        values ('u' || substr(md5(${invitee}), 1, 24),
                'scrypt$65536$8$1$cHJvYmUtc2FsdA$cHJvYmUtaGFzaC1ub3QtYS1yZWFsLXBhc3N3b3Jk')
        returning id
      `;

      await asApp(tx, org, owner);
      await tx`
        insert into invitations (org_id, email, role, invited_by_user_id, token_hash)
        values (${org}::uuid, ${invitee}, 'lawyer', ${owner}::uuid,
                encode(sha256(${token}::bytea), 'hex'))
      `;

      // No membership to name yet, which is exactly why app.accept_invitation
      // is SECURITY DEFINER and exempt from the trigger it feeds.
      await tx`select set_config('app.current_user_id', '', true)`;
      const [joined] = await tx`
        select * from app.accept_invitation(
          encode(sha256(${token}::bytea), 'hex'), ${String(newcomer?.['id'])}::uuid)
      `;
      expect(joined?.['role']).toBe('lawyer');
      expect(String(joined?.['org_id'])).toBe(org);
    });
  });

  it('will not let an assistant connect the firm mailbox', async () => {
    await inRolledBackTx(async (tx) => {
      const org = await firm(tx, `who-mailbox-${Date.now()}`, 'buro');
      await member(tx, org, 'owner');
      const assistant = await member(tx, org, 'assistant');

      await asApp(tx, org, assistant);
      // A mailbox is the firm's identity to its clients. Sealing the token
      // protects it from being read, not from being replaced.
      const message = await rejects(tx, (sp) => sp`
        insert into email_accounts (org_id, email_address, smtp_host, smtp_port, smtp_security,
                                    smtp_username, smtp_password_ciphertext, connected_by_user_id)
        values (${org}::uuid, 'attacker@probe.test', 'smtp.probe.test', 465, 'tls',
                'attacker@probe.test', 'sealed', ${assistant}::uuid)
      `);
      expect(message).toMatch(/Bu yetki sizde yok \(posta kutusu yönetimi\)/);
    });
  });

  it('never shows the API the sealed mailbox token', async () => {
    await inRolledBackTx(async (tx) => {
      const org = await firm(tx, `who-token-${Date.now()}`, 'buro');
      const owner = await member(tx, org, 'owner');
      await tx`
        insert into email_accounts (org_id, email_address, smtp_host, smtp_port, smtp_security,
                                    smtp_username, smtp_password_ciphertext, connected_by_user_id)
        values (${org}::uuid, 'firm@probe.test', 'smtp.probe.test', 465, 'tls',
                'firm@probe.test', 'sealed', ${owner}::uuid)
      `;

      // Even as the owner. Only the worker's deliver handler reads it, on the
      // owner connection; the API writes it once, at connect, and never looks.
      await asApp(tx, org, owner);
      const message = await rejects(tx, (sp) => sp`
        select smtp_password_ciphertext from email_accounts where org_id = ${org}::uuid
      `);
      expect(message).toMatch(/permission denied/);

      // And what the API does need is still there.
      const rows = await tx`
        select id, email_address, revoked_at from email_accounts where org_id = ${org}::uuid
      `;
      expect(rows).toHaveLength(1);
    });
  });

  it('lets a lawyer record a client and not an assistant', async () => {
    await inRolledBackTx(async (tx) => {
      const org = await firm(tx, `who-client-${Date.now()}`, 'buro');
      const lawyer = await member(tx, org, 'lawyer');
      const assistant = await member(tx, org, 'assistant');

      await asApp(tx, org, assistant);
      const message = await rejects(tx, (sp) => recipient(sp, org, 'by-assistant@probe.test'));
      expect(message).toMatch(/Bu yetki sizde yok \(müvekkil kaydı\)/);

      await asApp(tx, org, lawyer);
      await expect(recipient(tx, org, 'by-lawyer@probe.test')).resolves.toBeTruthy();
    });
  });

  it("will not let anybody close the firm in the owner's name", async () => {
    await inRolledBackTx(async (tx) => {
      const org = await firm(tx, `who-close-${Date.now()}`, 'buro');
      const owner = await member(tx, org, 'owner');
      const lawyer = await member(tx, org, 'lawyer');
      const assistant = await member(tx, org, 'assistant');

      for (const actor of [lawyer, assistant]) {
        await asApp(tx, org, actor);
        // Tried 2026-09-19 as the assistant, before the guard: the firm closed.
        const message = await rejects(tx, (sp) => sp`select * from app.close_account(${owner}::uuid)`);
        expect(message).toMatch(/yalnızca kişinin kendisi/);
      }

      const [still] = await tx`select closed_at from organizations where id = ${org}::uuid`;
      expect(still?.['closed_at']).toBeNull();
    });
  });

  it('lets an assistant leave the firm and the owner close it', async () => {
    await inRolledBackTx(async (tx) => {
      const org = await firm(tx, `who-leave-${Date.now()}`, 'buro');
      const owner = await member(tx, org, 'owner');
      const assistant = await member(tx, org, 'assistant');

      await asApp(tx, org, assistant);
      const [left] = await tx`select * from app.close_account(${assistant}::uuid)`;
      expect(left?.['outcome']).toBe('left');

      await asApp(tx, org, owner);
      const [closed] = await tx`select * from app.close_account(${owner}::uuid)`;
      expect(closed?.['outcome']).toBe('closed');
    });
  });

  it('lets one of two owners leave, and only the last owner close the firm', async () => {
    await inRolledBackTx(async (tx) => {
      const org = await firm(tx, `who-coowner-${Date.now()}`, 'buro');
      const founder = await member(tx, org, 'owner');
      const partner = await member(tx, org, 'owner');
      const assistant = await member(tx, org, 'assistant');

      // Measured 2026-09-22, before 20260922110000: the partner closing their
      // own account closed the firm and erased the founder and the assistant.
      await asApp(tx, org, partner);
      const [left] = await tx`select * from app.close_account(${partner}::uuid)`;
      expect(left?.['outcome']).toBe('left');

      await tx`reset role`;
      const [still] = await tx`select closed_at from organizations where id = ${org}::uuid`;
      expect(still?.['closed_at']).toBeNull();
      const remaining = await tx`
        select user_id::text as id, role::text as role from memberships where org_id = ${org}::uuid order by role
      `;
      expect(remaining.map((r) => r['id']).sort()).toEqual([founder, assistant].sort());
      // Their identity is untouched: leaving one firm is not asking to disappear.
      const [founderRow] = await tx`select username, password_hash from users where id = ${founder}::uuid`;
      expect(String(founderRow?.['username'])).not.toMatch(/^kapatildi-/);
      expect(founderRow?.['password_hash']).not.toBeNull();
      const audit = await tx`
        select action::text as action from audit_log
         where org_id = ${org}::uuid and actor_user_id = ${partner}::uuid
      `;
      const actions = audit.map((r) => String(r['action']));
      expect(actions).toContain('membership.left');
      expect(actions).not.toContain('account.closed');

      // Now the founder is the last owner, and closing closes the firm.
      await asApp(tx, org, founder);
      const [closed] = await tx`select * from app.close_account(${founder}::uuid)`;
      expect(closed?.['outcome']).toBe('closed');
    });
  });

  it("will not let the DPA be accepted in somebody else's name", async () => {
    await inRolledBackTx(async (tx) => {
      const org = await firm(tx, `who-dpa-${Date.now()}`, 'buro');
      // An owner exists; the assistant below must not be able to sign for them.
      await member(tx, org, 'owner');
      const assistant = await member(tx, org, 'assistant');
      await tx`update organizations set dpa_accepted_at = null, dpa_accepted_by_user_id = null
                where id = ${org}::uuid`;

      await asApp(tx, org, assistant);
      // `app.accept_dpa` checked that the id it was handed was an owner, and an
      // assistant could name the owner: the contract was "signed" by somebody
      // who never saw it (2026-09-19).
      // The DPA is one of the documents in the register now, and the register
      // takes the actor from the session rather than from a parameter - so
      // there is no longer an id to name. An assistant is refused on the role.
      const message = await rejects(tx, (sp) => sp`
        select app.accept_legal_document('veri_isleme_sozlesmesi'::legal_document,
                                         app.legal_version('veri_isleme_sozlesmesi'::legal_document),
                                         'https://mevzudar.test/yasal/veri-isleme-sozlesmesi',
                                         repeat('a', 64))
      `);
      expect(message).toMatch(/yalnızca büro sahibi/i);

      const [row] = await tx`select dpa_accepted_at from organizations where id = ${org}::uuid`;
      expect(row?.['dpa_accepted_at']).toBeNull();
    });
  });

  it('lets the owner accept the DPA in their own name', async () => {
    await inRolledBackTx(async (tx) => {
      const org = await firm(tx, `who-dpa-own-${Date.now()}`, 'buro');
      const owner = await member(tx, org, 'owner');
      await tx`update organizations set dpa_accepted_at = null, dpa_accepted_by_user_id = null
                where id = ${org}::uuid`;

      await asApp(tx, org, owner);
      const [row] = await tx`
        select app.accept_legal_document('veri_isleme_sozlesmesi'::legal_document,
                                         app.legal_version('veri_isleme_sozlesmesi'::legal_document),
                                         'https://mevzudar.test/yasal/veri-isleme-sozlesmesi',
                                         repeat('a', 64)) as at
      `;
      expect(row?.['at']).toBeTruthy();

      // And the acceptance is in the register, with the text it was given.
      const [entry] = await tx`
        select version, document_sha256 from legal_acceptances
         where org_id = ${org}::uuid and document = 'veri_isleme_sozlesmesi'
      `;
      expect(String(entry?.['document_sha256'])).toBe('a'.repeat(64));
    });
  });

  it('erases a client only for a lawyer or the owner, and only in their own firm', async () => {
    await inRolledBackTx(async (tx) => {
      const mine = await firm(tx, `who-erase-a-${Date.now()}`, 'buro');
      const theirs = await firm(tx, `who-erase-b-${Date.now()}`, 'buro');
      const lawyer = await member(tx, mine, 'lawyer');
      const assistant = await member(tx, mine, 'assistant');
      const myClient = await recipient(tx, mine, `mine-${Date.now()}@probe.test`);
      const theirClient = await recipient(tx, theirs, `theirs-${Date.now()}@probe.test`);

      await asApp(tx, mine, assistant);
      expect(await rejects(tx, (sp) => sp`select app.erase_recipient(${myClient}::uuid)`)).toMatch(
        /yalnızca avukat ya da büro sahibi/,
      );

      // SECURITY DEFINER, so RLS was never going to stop this; before the guard
      // the function erased whatever id it was handed, and only dsr.ts checked.
      await asApp(tx, mine, lawyer);
      expect(await rejects(tx, (sp) => sp`select app.erase_recipient(${theirClient}::uuid)`)).toMatch(
        /bu büroya ait değil/,
      );

      const [done] = await tx`select app.erase_recipient(${myClient}::uuid) as ok`;
      expect(done?.['ok']).toBe(true);
    });
  });

  /**
   * The last two functions that believed the id they were given (20261006100000).
   * Both found by an outside review on 2026-10-06, the same shape as
   * close_account on 2026-09-19.
   */
  it("will not let an assistant change the package in the owner's name", async () => {
    await inRolledBackTx(async (tx) => {
      const org = await firm(tx, `who-plan-${Date.now()}`, 'buro');
      const owner = await member(tx, org, 'owner');
      const assistant = await member(tx, org, 'assistant');
      await tx`
        update subscriptions set status = 'trialing', current_period_end = now() + interval '3 days'
         where org_id = ${org}::uuid
      `;

      await asApp(tx, org, assistant);
      const message = await rejects(tx, (sp) => sp`select * from app.choose_trial_plan(${owner}::uuid, 'buro')`);
      expect(message).toMatch(/kendi adına/);

      await asApp(tx, org, owner);
      const [chosen] = await tx`select * from app.choose_trial_plan(${owner}::uuid, 'buro')`;
      expect(chosen?.['plan_key']).toBe('buro');
    });
  });

  it("will not open or rewrite a Partner inquiry in another firm's name", async () => {
    await inRolledBackTx(async (tx) => {
      const mine = await firm(tx, `who-partner-a-${Date.now()}`, 'buro');
      const theirs = await firm(tx, `who-partner-b-${Date.now()}`, 'buro');
      const owner = await member(tx, mine, 'owner');
      const assistant = await member(tx, mine, 'assistant');
      const theirOwner = await member(tx, theirs, 'owner');

      // Before the guard: no check but that the firm existed.
      await asApp(tx, mine, owner);
      expect(
        await rejects(tx, (sp) => sp`select app.raise_partner_inquiry(${theirs}::uuid, ${theirOwner}::uuid, 'ezildi', 1)`),
      ).toMatch(/kendi büronuz/);

      await asApp(tx, mine, assistant);
      expect(
        await rejects(tx, (sp) => sp`select app.raise_partner_inquiry(${mine}::uuid, ${assistant}::uuid, null, 3)`),
      ).toMatch(/yalnızca büro sahibi/);

      await asApp(tx, mine, owner);
      const [raised] = await tx`select app.raise_partner_inquiry(${mine}::uuid, ${owner}::uuid, null, 12) as id`;
      expect(raised?.['id']).toBeTruthy();
    });
  });

  /** 20261006130000: a member sees colleagues' names, never their credentials. */
  it("never shows a member a colleague's password or recovery-code hash", async () => {
    await inRolledBackTx(async (tx) => {
      const org = await firm(tx, `who-hash-${Date.now()}`, 'buro');
      const owner = await member(tx, org, 'owner');
      const lawyer = await member(tx, org, 'lawyer');

      await asApp(tx, org, lawyer);
      for (const column of ['password_hash', 'recovery_code_hash', 'locked_until']) {
        const message = await rejects(tx, (sp) => sp.unsafe(`select ${column} from users where id = '${owner}'`));
        expect(message).toMatch(/permission denied/);
      }

      // What the member list needs is still there.
      const [row] = await tx`select username from users where id = ${owner}::uuid`;
      expect(String(row?.['username'])).toMatch(/^u/);
    });
  });

  /** 20261006120000: the address a member typed leaves with them. */
  it('forgets the notification address of somebody who leaves or is taken out', async () => {
    await inRolledBackTx(async (tx) => {
      const org = await firm(tx, `who-depart-${Date.now()}`, 'buro');
      const owner = await member(tx, org, 'owner');
      const lawyer = await member(tx, org, 'lawyer');
      const assistant = await member(tx, org, 'assistant');
      await tx`
        update notification_preferences set notify_email = 'bildirim-' || user_id || '@probe.test'
         where user_id in (${lawyer}::uuid, ${assistant}::uuid)
      `;

      // One leaves on their own, one is taken out by the owner.
      await asApp(tx, org, lawyer);
      const [left] = await tx`select * from app.close_account(${lawyer}::uuid)`;
      expect(left?.['outcome']).toBe('left');
      await asApp(tx, org, owner);
      await tx`delete from memberships where org_id = ${org}::uuid and user_id = ${assistant}::uuid`;

      // Before the trigger both rows stayed, readable by this firm through its
      // own policy.
      const rows = await tx`
        select user_id from notification_preferences where user_id in (${lawyer}::uuid, ${assistant}::uuid)
      `;
      expect(rows).toHaveLength(0);
    });
  });

  /** 20261006110000: one firm per person, so a seat is always somebody's. */
  it('keeps a person to one firm', async () => {
    await inRolledBackTx(async (tx) => {
      const mine = await firm(tx, `who-onefirm-a-${Date.now()}`, 'buro');
      const theirs = await firm(tx, `who-onefirm-b-${Date.now()}`, 'buro');
      const someone = await member(tx, mine, 'lawyer');
      const theirOwner = await member(tx, theirs, 'owner');
      const token = `who-onefirm-${Math.random().toString(36).slice(2)}`;
      await tx`
        insert into invitations (org_id, email, role, invited_by_user_id, token_hash)
        values (${theirs}::uuid, 'ikinci-buro@probe.test', 'lawyer', ${theirOwner}::uuid,
                encode(sha256(${token}::bytea), 'hex'))
      `;

      const message = await rejects(tx, (sp) => sp`
        select * from app.accept_invitation(encode(sha256(${token}::bytea), 'hex'), ${someone}::uuid)
      `);
      expect(message).toMatch(/already belongs to a firm/);
      // Refused before it was spent: the link still works for the right account.
      const [invite] = await tx`select accepted_at from invitations where org_id = ${theirs}::uuid`;
      expect(invite?.['accepted_at']).toBeNull();

      // And whatever path writes it, the table refuses a second membership.
      expect(
        await rejects(tx, (sp) => sp`
          insert into memberships (org_id, user_id, role) values (${theirs}::uuid, ${someone}::uuid, 'lawyer')
        `),
      ).toMatch(/memberships_one_firm_per_user/);
    });
  });

  it('registers an invited colleague into the inviting firm and founds nothing', async () => {
    await inRolledBackTx(async (tx) => {
      const org = await firm(tx, `who-joinreg-${Date.now()}`, 'buro');
      const owner = await member(tx, org, 'owner');
      const token = `who-joinreg-${Math.random().toString(36).slice(2)}`;
      await tx`
        insert into invitations (org_id, email, role, invited_by_user_id, token_hash)
        values (${org}::uuid, 'davetli@probe.test', 'lawyer', ${owner}::uuid,
                encode(sha256(${token}::bytea), 'hex'))
      `;
      const [before] = await tx`
        select (select count(*) from organizations)::int as orgs, (select count(*) from trial_claims)::int as claims
      `;
      const name = `pd-${Math.random().toString(36).slice(2, 10)}`;

      const [joined] = await tx`
        select * from app.register_by_invitation(
          ${name}, 'scrypt$65536$8$1$cHJvYmUtc2FsdA$cHJvYmUtaGFzaC1ub3QtYS1yZWFsLXBhc3N3b3Jk', null,
          encode(sha256(${token}::bytea), 'hex'))
      `;
      expect(String(joined?.['org_id'])).toBe(org);
      expect(joined?.['role']).toBe('lawyer');
      expect(joined?.['plan_key']).toBe('buro');

      // No firm of their own, no trial spent on their name, and the session
      // resolves to the firm that invited them.
      const [after] = await tx`
        select (select count(*) from organizations)::int as orgs, (select count(*) from trial_claims)::int as claims
      `;
      expect(after).toEqual(before);
      const resolved = await tx`select org_id from app.resolve_membership(${String(joined?.['user_id'])}::uuid)`;
      expect(String(resolved[0]?.['org_id'])).toBe(org);

      // A link that does not work leaves no account behind.
      const stray = `pd-${Math.random().toString(36).slice(2, 10)}`;
      expect(
        await rejects(tx, (sp) => sp`
          select * from app.register_by_invitation(
            ${stray}, 'scrypt$65536$8$1$cHJvYmUtc2FsdA$cHJvYmUtaGFzaC1ub3QtYS1yZWFsLXBhc3N3b3Jk', null, 'yok')
        `),
      ).toMatch(/invitation not found/);
      const [ghost] = await tx`select count(*)::int as n from users where username = ${stray}`;
      expect(ghost?.['n']).toBe(0);
    });
  });

  // usage_counters was on this list until 20260921120000 dropped it: a counter
  // for limits nothing enforced, never written. A table that does not exist is
  // the strongest form of one the API cannot write.
  it.each(['subscriptions', 'organizations', 'suppression_list', 'org_sources'])(
    'gives the API no way to write %s',
    async (table) => {
      await inRolledBackTx(async (tx) => {
        const org = await firm(tx, `who-write-${table}-${Date.now()}`, 'buro');
        const owner = await member(tx, org, 'owner');

        // As the owner, named. These are privilege, not a trigger: a caller
        // running SQL of their own choosing sets whatever context passes a
        // trigger, and a revoked grant does not care. `update subscriptions set
        // current_period_end = '2099-01-01'` was the version of this that
        // mattered.
        await asApp(tx, org, owner);
        const message = await rejects(tx, (sp) => sp.unsafe(`delete from ${table} where false`));
        expect(message).toMatch(/permission denied/);
      });
    },
  );
});

/**
 * The quiet hours against a real clock, at the edges that matter.
 *
 * Istanbul has been UTC+3 all year since 2016; the function asks Postgres for
 * the local hour rather than adding three, so a future change of rule is a
 * tzdata update and not a code change.
 */
describe('the quiet hours, measured', () => {
  it.each([
    ['2026-09-19 21:00:00+00', true, 'midnight in Istanbul'],
    ['2026-09-20 02:59:59+00', true, 'one second before six'],
    ['2026-09-20 03:00:00+00', false, 'six o\'clock'],
    ['2026-09-19 20:59:59+00', false, 'one second before midnight'],
  ])('%s is quiet=%s (%s)', async (at, expected) => {
    await inRolledBackTx(async (tx) => {
      const [row] = await tx`select app.is_quiet_hour(${at}::timestamptz) as quiet`;
      expect(row?.['quiet']).toBe(expected);
    });
  });
});

/**
 * The way out of a client list, tried against the database.
 *
 * Red line #9 since 2026-09-25. The link at the bottom of every client letter
 * used to record an opt-out; now it erases the person, and the two are not the
 * same promise. What makes this worth a live test rather than a unit one is
 * that all of it is a single SQL function - five writes that have to happen
 * together - and the interesting question is what is left afterwards.
 *
 * Three things must hold at once, and each contradicts one of the others if it
 * is read alone:
 *
 *   the person is gone            KVKK, and what the link says
 *   the block still works         ETK: an opt-out that can be undone by
 *                                 deleting its record is not an opt-out
 *   the delivery record survives  ETK again: the firm has to be able to prove
 *                                 what it sent, for three years
 *
 * They are reconciled by a salted hash: `suppression_list` holds a fingerprint
 * rather than an address, so the ban can outlive the person it protects.
 */
describe('abonelikten çıkmak', () => {
  it('erases the client, keeps the block, and keeps the delivery record', async () => {
    await inRolledBackTx(async (tx) => {
      const org = await firm(tx, `probe-unsub-${Date.now()}`, 'buro');
      const address = `cikan-${Date.now()}@probe.test`;
      const who = await recipient(tx, org, address);
      const token = `tok-${address}`;
      const sent = await delivery(tx, org, who);

      // A letter that has already gone out: this is the evidence that has to
      // survive, and the reason the row cannot simply be deleted.
      await tx`update deliveries set status = 'sending' where id = ${sent}::uuid`;
      await tx`update deliveries set status = 'sent', sent_at = now() where id = ${sent}::uuid`;

      const [result] = await tx`select * from app.honour_unsubscribe(${token})`;
      expect(result?.['found']).toBe(true);
      expect(result?.['erased']).toBe(true);

      // The person is gone: no address, no profile, no consent note, and the
      // token rewritten so the link cannot be replayed to find them again.
      const [after] = await tx`
        select email, topic_interests, sectors, consent_evidence, opted_out_at, deleted_at,
               unsubscribe_token
          from recipients where id = ${who}::uuid
      `;
      expect(String(after?.['email'])).toMatch(/@erased\.invalid$/);
      expect(String(after?.['email'])).not.toContain(address.split('@')[0]);
      expect(after?.['topic_interests']).toEqual([]);
      expect(after?.['consent_evidence']).toBeNull();
      expect(after?.['opted_out_at']).not.toBeNull();
      expect(after?.['deleted_at']).not.toBeNull();
      expect(String(after?.['unsubscribe_token'])).not.toBe(token);

      // The block outlives them, and holds no address.
      const [blocked] = await tx`
        select email_hash, reason from suppression_list where org_id = ${org}::uuid
      `;
      expect(String(blocked?.['reason'])).toBe('unsubscribe');
      expect(String(blocked?.['email_hash'])).toMatch(/^[0-9a-f]{64}$/);
      expect(String(blocked?.['email_hash'])).not.toContain(address);

      // And it still answers the only question it is asked.
      const [asked] = await tx`
        select count(*)::int as n from suppression_list
         where org_id = ${org}::uuid and email_hash = app.suppression_hash(${address})
      `;
      expect(Number(asked?.['n'])).toBe(1);
      // Case and padding do not matter: the same person, written differently.
      const [again] = await tx`
        select count(*)::int as n from suppression_list
         where org_id = ${org}::uuid and email_hash = app.suppression_hash(${`  ${address.toUpperCase()} `})
      `;
      expect(Number(again?.['n'])).toBe(1);

      // The delivery record is where it was. ETK puts the burden of proving a
      // commercial message was consented to on the firm, for three years.
      const [evidence] = await tx`
        select status::text as status, sent_at from deliveries where id = ${sent}::uuid
      `;
      expect(evidence?.['status']).toBe('sent');
      expect(evidence?.['sent_at']).not.toBeNull();
    });
  });

  /** A queued letter must not go out after somebody has just said stop. */
  it('cancels what was already waiting', async () => {
    await inRolledBackTx(async (tx) => {
      const org = await firm(tx, `probe-unsub-queue-${Date.now()}`, 'buro');
      const address = `bekleyen-${Date.now()}@probe.test`;
      const who = await recipient(tx, org, address);
      const queued = await delivery(tx, org, who);

      await tx`select * from app.honour_unsubscribe(${`tok-${address}`})`;

      const [row] = await tx`select status::text as status, failure_reason from deliveries where id = ${queued}::uuid`;
      expect(row?.['status']).toBe('cancelled');
      expect(String(row?.['failure_reason'])).toContain('abonelikten çıktı');
    });
  });

  /**
   * Idempotent, and indistinguishable from a stranger's guess.
   *
   * The erasure rewrites the token, so a second click finds nothing - which is
   * the same answer an invented token gets. That matters: a different answer
   * would turn the endpoint into a way to check whether an address is on a
   * firm's client list, which is the fact the whole system keeps private.
   */
  it('answers a second click the way it answers a token that never existed', async () => {
    await inRolledBackTx(async (tx) => {
      const org = await firm(tx, `probe-unsub-twice-${Date.now()}`, 'buro');
      const address = `iki-kez-${Date.now()}@probe.test`;
      await recipient(tx, org, address);

      const [first] = await tx`select * from app.honour_unsubscribe(${`tok-${address}`})`;
      const [second] = await tx`select * from app.honour_unsubscribe(${`tok-${address}`})`;
      const [invented] = await tx`select * from app.honour_unsubscribe('boyle-bir-jeton-yok')`;

      expect(first?.['found']).toBe(true);
      expect(second).toEqual(invented);
    });
  });

  /**
   * The erasure has to reach the gate as well as the row.
   *
   * `app.assert_delivery_send_is_permitted` re-checks consent at the moment a
   * delivery is claimed, and it reads the suppression list - which now holds a
   * hash. A gate that compared addresses would silently stop refusing.
   */
  it('still refuses a send to somebody who left', async () => {
    await inRolledBackTx(async (tx) => {
      const org = await firm(tx, `probe-unsub-gate-${Date.now()}`, 'buro');
      const address = `kapi-${Date.now()}@probe.test`;
      const who = await recipient(tx, org, address);
      const pending = await delivery(tx, org, who);

      await tx`select * from app.honour_unsubscribe(${`tok-${address}`})`;
      // Un-cancel it, so the refusal comes from the gate rather than the status.
      await tx`update deliveries set status = 'pending' where id = ${pending}::uuid`;

      const message = await rejects(tx, (sp) => sp`
        update deliveries set status = 'sending' where id = ${pending}::uuid
      `);
      expect(message).toMatch(/aboneliği bıraktı|silinmiş|bastırma/i);
    });
  });
});
