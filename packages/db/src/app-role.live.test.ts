import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { sql } from 'drizzle-orm';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { approveDraft } from './approval.js';
import { backfillFirm, openDraftIds } from './backfill.js';
import { calendarFeedItems, hasCalendarFeed, listCalendar, setCalendarFeed } from './calendar.js';
import { importClients } from './client-import.js';
import { addClient, listClients, removeClient, updateClient } from './clients.js';
import { createDatabase, type Database } from './client.js';
import { getDeliverySettings, setDeliverySettings } from './delivery-settings.js';
import { discardDraft, draftRecipients, listDrafts } from './draft-inbox.js';
import { editDraft, editDraftTranslation, getDraftView } from './drafts.js';
import { exportSubjectData, recordDsrRequest } from './dsr.js';
import { inviteMember, listMembers, registerByInvitation } from './invitations.js';
import { legislationUpdatesBetween } from './legislation.js';
import { getNotificationPreference, setNotificationPreference } from './notifications.js';
import { connectMailbox, loadMailbox, revokeMailbox } from './mailbox.js';
import { acceptLegalDocument, currentLegalVersion, listLegalAcceptances } from './legal.js';
import { currentContext, register } from './onboarding.js';
import {
  passwordChangedAt,
  recoveryCodeFor,
  requestPasswordReset,
  resolveMembership,
  spendRecoveryCode,
} from './auth.js';
import { decideRelevanceRule, listRelevanceRules, relevanceSuggestions, setRelevanceRuleState } from './relevance.js';
import { getSendingDomain, setSendingDomain } from './sending-domain.js';
import { listWatchedLaws, unwatchLaw, watchLaw } from './watched-laws.js';
import { explainNotSuggested, runFanout } from './targeting.js';
import { requestDraftTranslation } from './translations.js';

/**
 * A password hash with the right shape and no password behind it.
 *
 * `users_password_hash_shape` refuses anything that is not scrypt-encoded, which
 * is the constraint that stops a bug writing a plaintext password into the
 * column. Nothing in this suite signs in, so the parameters are never used.
 */
const PASSWORD_HASH = 'scrypt$65536$8$1$c2FsdC1mb3ItYS1wcm9iZQ$aGFzaC1mb3ItYS1wcm9iZS10ZXN0LW9ubHk';

/**
 * A firm's first day, on the connection production uses.
 *
 * Every other live suite builds its fixtures and runs its code on the owner
 * connection, which bypasses row-level security and holds every grant. The API
 * does not: in production it connects as mr_app, and assertRlsIsEnforced
 * refuses to start otherwise. So a function that works in every test can fail
 * the moment a real firm calls it - and on 2026-09-14 three did: signing up
 * ("permission denied for table users"), GET /ben (no rows for a real member),
 * and approving a critical draft ("permission denied for schema pgmq").
 *
 * This suite walks the day a firm actually has - sign up, see its thirty days,
 * add clients, review, approve, subscribe to its calendar - with every API-side
 * call made as mr_app. The worker's steps run as the owner, as the worker does.
 */

vi.setConfig({ testTimeout: 120_000, hookTimeout: 60_000 });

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

/**
 * Run something that is expected to be refused, without poisoning the test.
 *
 * A raised exception aborts the enclosing transaction in PostgreSQL, so every
 * statement after it fails with "current transaction is aborted" - and the test
 * then reports that instead of what it was checking. A savepoint contains it.
 */
async function refused(tx: Database, body: (sp: Database) => Promise<unknown>): Promise<string> {
  try {
    await tx.transaction(async (sp) => {
      await body(sp as unknown as Database);
    });
  } catch (error) {
    // Drizzle wraps the driver's error, and the sentence the database wrote -
    // the one meant for the person reading it - is on the cause.
    const cause = (error as { cause?: unknown }).cause;
    const inner = cause instanceof Error ? cause.message : '';
    return `${error instanceof Error ? error.message : String(error)} ${inner}`.trim();
  }
  throw new Error('expected the database to refuse this, and it did not');
}

/** The API's role, with no tenant context - which is where every request starts. */
async function asApp(tx: Database): Promise<void> {
  await tx.execute(sql`set local role mr_app`);
  await tx.execute(sql`select set_config('app.current_org_id', '', true)`);
  // Not vacuous: the role switch took, and it is one that honours row-level security.
  const who = await tx.execute<{ role: string; bypasses: boolean }>(sql`
    select current_user as role, rolbypassrls as bypasses from pg_roles where rolname = current_user
  `);
  expect(who[0]).toEqual({ role: 'mr_app', bypasses: false });
}

/** The worker's role. */
async function asWorker(tx: Database): Promise<void> {
  await tx.execute(sql`reset role`);
}

describe.skipIf(!handles)('a firm’s first day, on the production connection', () => {
  it('signs up, sees its thirty days, adds clients, reviews, approves and subscribes', async () => {
    await inRolledBackTx(async (tx) => {
      // Two documents from a followed source, one inside the thirty days and one
      // outside, each with a summary - the state the pipeline leaves behind.
      const source = await tx.execute<{ id: string }>(sql`select id from sources where status = 'active' limit 1`);
      const sourceId = String(source[0]?.id);
      const document = async (title: string, daysAgo: number, urgency: string) => {
        const doc = await tx.execute<{ id: string }>(sql`
          insert into documents (source_id, source_url, title, retrieved_via, content_hash, body_text, published_at)
          values (${sourceId}::uuid, ${`https://example.test/${title}`}, ${title}, 'structured',
                  ${createHash('sha256').update(title).digest('hex')},
                  'MADDE 3 – (1) Bu Yönetmelik 1/1/2027 tarihinde yürürlüğe girer.',
                  now() - make_interval(days => ${daysAgo}))
          returning id
        `);
        const id = String(doc[0]?.id);
        await tx.execute(sql`
          insert into document_tags (document_id, audience, topics, urgency, confidence, classifier_version)
          values (${id}::uuid, 'investor', array['banking'], ${urgency}, 95, 'v1')
        `);
        await tx.execute(sql`
          insert into summaries (document_id, style, audience, prompt_version, model, subject_tr, body_tr)
          values (${id}::uuid, 'flash', 'investor', 'v1', 'test', ${`${title} özeti`}, 'Yürürlük 01.01.2027.')
        `);
        return id;
      };
      const recent = await document('Probe ilk gün belgesi', 3, 'critical');
      const old = await document('Probe eski belge', 45, 'normal');

      // --- signing up (API) ---------------------------------------------------
      await asApp(tx);
      const firm = await register(tx, {
        username: 'probe-first-day',
        passwordHash: PASSWORD_HASH,
        recoveryCodeHash: PASSWORD_HASH,
      });
      expect(firm.role).toBe('owner');
      // The name is taken now: registering again is a second attempt at it, not
      // a second firm, and the honest answer is a refusal.
      //
      // Inside a savepoint, because the refusal is a raised exception and an
      // exception aborts the enclosing transaction - every statement after it
      // would fail with "current transaction is aborted" and the test would
      // report the wrong thing. Measured here on 2026-09-25.
      await expect(
        refused(tx, (sp) => register(sp, { username: 'probe-first-day', passwordHash: PASSWORD_HASH })),
      ).resolves.toMatch(/kullan/i);

      // Nothing is usable until the two personal texts are accepted. Both go
      // through app.accept_legal_document as mr_app, which is the path a real
      // first day takes and the one that would fail on a missing grant.
      expect(
        (await currentContext(tx, firm.userId))?.pendingLegal.sort(),
      ).toEqual(['kullanim_kosullari', 'kvkk_aydinlatma']);
      for (const document of ['kvkk_aydinlatma', 'kullanim_kosullari'] as const) {
        await acceptLegalDocument(tx, firm.orgId, {
          userId: firm.userId,
          document,
          version: String(await currentLegalVersion(tx, document)),
          documentUrl: `https://mevzudar.test/yasal/${document}`,
          documentSha256: 'a'.repeat(64),
        });
      }
      expect((await currentContext(tx, firm.userId))?.pendingLegal).toEqual([]);
      expect((await listLegalAcceptances(tx, firm.orgId)).length).toBe(2);

      const context = await currentContext(tx, firm.userId);
      expect(context?.orgId).toBe(firm.orgId);
      expect(context?.backfilledAt).toBeNull();

      // --- the thirty days (worker) -----------------------------------------
      await asWorker(tx);
      const queued = await tx.execute<{ n: number }>(sql`
        select count(*)::int as n from pgmq.q_notify where message->>'job' = 'backfill-new-firms'
      `);
      expect(queued[0]?.n).toBeGreaterThan(0);
      const backfill = await backfillFirm(tx, firm.orgId);
      expect(backfill.created).toBeGreaterThan(0);

      await asApp(tx);
      const inbox = await listDrafts(tx, firm.orgId, { limit: 100 });
      const mine = inbox.drafts.find((d) => d.documentTitle === 'Probe ilk gün belgesi');
      expect(mine?.origin).toBe('backfill');
      expect(inbox.drafts.some((d) => d.documentTitle === 'Probe eski belge')).toBe(false);
      expect((await currentContext(tx, firm.userId))?.backfilledAt).not.toBeNull();
      void old;

      // The thirty days are shown, not announced.
      await asWorker(tx);
      const due = await tx.execute<{ org_id: string }>(sql`select org_id from app.due_notifications(now())`);
      expect(due.some((d) => d.org_id === firm.orgId)).toBe(false);

      // --- becoming Büro (ours: billing) -------------------------------------
      await tx.execute(sql`
        update subscriptions set plan_id = (select id from plans where key = 'buro'), status = 'active'
         where org_id = ${firm.orgId}::uuid
      `);
      await tx.execute(sql`update organizations set dpa_accepted_at = now() where id = ${firm.orgId}::uuid`);

      // --- clients (API) --------------------------------------------------
      await asApp(tx);
      const client = await addClient(tx, firm.orgId, {
        email: 'yatirimci@probe.test',
        segments: ['investor'],
        licenses: ['payment_institution'],
        consentSource: 'existing_client',
        userId: firm.userId,
      });
      const imported = await importClients(tx, firm.orgId, {
        rows: [{ email: 'ikinci@probe.test', segments: ['investor'], language: 'tr' }],
        consentSource: 'existing_client',
        updateExisting: false,
        dryRun: false,
        userId: firm.userId,
      });
      expect(imported.added).toBe(1);
      expect((await listClients(tx, firm.orgId)).total).toBe(2);
      await updateClient(tx, firm.orgId, { clientId: client.id, sectors: ['fintech_payments'], userId: firm.userId });

      // The change to the list queued a re-targeting of the open drafts (worker).
      await asWorker(tx);
      const retarget = await tx.execute<{ n: number }>(sql`
        select count(*)::int as n from pgmq.q_fanout where message->>'retargetOrgId' = ${firm.orgId}
      `);
      expect(retarget[0]?.n).toBe(1);
      for (const id of await openDraftIds(tx, firm.orgId)) await runFanout(tx, firm.orgId, id);

      // --- the review (API) -------------------------------------------------
      await asApp(tx);
      const draftId = String(mine?.id);
      expect((await getDraftView(tx, firm.orgId, draftId))?.provenance.documentTitle).toBe('Probe ilk gün belgesi');
      const recipients = await draftRecipients(tx, firm.orgId, draftId);
      expect(recipients.map((r) => r.email).sort()).toEqual(['ikinci@probe.test', 'yatirimci@probe.test']);
      await explainNotSuggested(tx, firm.orgId, draftId);
      await editDraft(tx, firm.orgId, { draftId, userId: firm.userId, bodyTr: 'Yürürlük 01.01.2027. Uyum planı hazırlanmalı.' });
      await requestDraftTranslation(tx, firm.orgId, draftId);
      // German, through the same door, and the firm's own German on the draft.
      await requestDraftTranslation(tx, firm.orgId, draftId, { language: 'de' });
      await editDraftTranslation(tx, firm.orgId, {
        draftId, userId: firm.userId, language: 'de', body: 'In Kraft ab 1. Januar 2027. Ein Compliance-Plan ist vorzubereiten.',
      });
      expect((await getDraftView(tx, firm.orgId, draftId))?.translations.de.edited?.body).toContain('Compliance-Plan');

      // Critical, so the approval queues an immediate delivery - through the one
      // queue door the API's role has.
      const approval = await approveDraft(tx, firm.orgId, {
        draftId,
        userId: firm.userId,
        expectedRecipientIds: recipients.map((r) => r.recipientId),
      });
      expect(approval).toMatchObject({ isCritical: true, queuedItems: 2 });

      // --- the calendar (API, and a calendar app with no session) ----------
      await asWorker(tx);
      await tx.execute(sql`
        insert into document_deadlines (document_id, kind, due_on, basis, quote, start_offset, end_offset, extractor_version)
        values (${recent}::uuid, 'effective', '2027-01-01', 'explicit_date',
                'Bu Yönetmelik 1/1/2027 tarihinde yürürlüğe girer.', 14, 64, 'd1')
      `);
      await asApp(tx);
      const calendar = await listCalendar(tx, firm.orgId, { from: '2026-01-01', to: '2027-12-31' });
      expect(calendar.some((c) => c.draftId === draftId)).toBe(true);
      const tokenHash = createHash('sha256').update('probe-feed-token').digest('hex');
      await setCalendarFeed(tx, firm.orgId, { tokenHash, userId: firm.userId });
      expect(await hasCalendarFeed(tx, firm.orgId)).not.toBeNull();
      await tx.execute(sql`select set_config('app.current_org_id', '', true)`);
      expect((await calendarFeedItems(tx, tokenHash, { from: '2026-01-01', to: '2027-12-31' }))?.length).toBeGreaterThan(0);

      // --- the rest of the panel (API) --------------------------------------
      await getNotificationPreference(tx, firm.orgId, firm.userId);
      await setNotificationPreference(tx, firm.orgId, firm.userId, { cadence: 'immediate' });
      await listMembers(tx, firm.orgId);
      const invitation = await inviteMember(tx, firm.orgId, firm.userId, { email: 'meslektas@probe.test', role: 'lawyer' });
      // The colleague registers through the link, on the same role: into this
      // firm, founding none of their own (20261006110000).
      const colleague = await registerByInvitation(tx, {
        username: 'probe-first-day-meslektas',
        passwordHash: PASSWORD_HASH,
        token: invitation.token,
      });
      expect(colleague).toMatchObject({ orgId: firm.orgId, role: 'lawyer' });
      expect((await watchLaw(tx, firm.orgId, { lawNumber: 6698, userId: firm.userId })).added).toBe(true);
      expect((await listWatchedLaws(tx, firm.orgId)).map((l) => l.lawNumber)).toEqual([6698]);
      await listDrafts(tx, firm.orgId, { watchedOnly: true });
      expect((await unwatchLaw(tx, firm.orgId, { lawNumber: 6698, userId: firm.userId })).removed).toBe(true);
      expect((await getDeliverySettings(tx, firm.orgId)).digestCadence).toBe('daily');
      await setDeliverySettings(tx, firm.orgId, { digestCadence: 'weekly', digestWeekday: 5, brandColor: '#1f4e79' });
      await getSendingDomain(tx, firm.orgId, 'gonderim.mevzudar.test');
      await setSendingDomain(tx, firm.orgId, 'bulten.buro-probe.test');
      await recordDsrRequest(tx, firm.orgId, { type: 'access', subjectEmail: 'yatirimci@probe.test', actorUserId: firm.userId });
      await exportSubjectData(tx, firm.orgId, client.id);
      await legislationUpdatesBetween(tx, '2026-09-01', '2026-09-14');

      await connectMailbox(tx, firm.orgId, {
        userId: firm.userId,
        emailAddress: 'avukat@buro-probe.test',
        host: 'smtp.office365.com',
        port: 587,
        security: 'starttls',
        username: 'avukat@buro-probe.test',
        allowInvalidCert: false,
        passwordCiphertext: 'v1.sealed',
        tokenKeyVersion: 1,
      });
      // Read back as mr_app: the sealed password is not among the columns the
      // role may select, so a query that reached for it would fail here.
      expect((await loadMailbox(tx, firm.orgId))?.host).toBe('smtp.office365.com');
      await revokeMailbox(tx, firm.orgId, firm.userId);
      expect(await loadMailbox(tx, firm.orgId)).toBeNull();

      const second = (await listClients(tx, firm.orgId)).clients.find((c) => c.email === 'ikinci@probe.test');
      expect((await removeClient(tx, firm.orgId, { clientId: String(second?.id), userId: firm.userId })).removed).toBe(true);
    });
  });

  /**
   * The way back in, on the role that actually serves the request.
   *
   * This exists because the feature was broken end to end while a unit test
   * asserted it worked. `app.claim_recovery_code` read the stored hash and
   * cleared it in one statement, before the code had been checked, so the first
   * wrong guess spent the real code: measured 2026-09-26 against the running API,
   * a wrong guess answered 403 and then the correct code answered 403 too. The
   * unit test passed throughout, because its fake database always claimed
   * successfully and the assertion only checked that the claim had been called.
   *
   * A fake cannot catch that. The two functions are asserted here, against the
   * database, as mr_app - which is also the rule in CLAUDE.md: a new data
   * function the API calls is added to this suite.
   */
  it('keeps a recovery code through a wrong guess and spends it exactly once', async () => {
    await inRolledBackTx(async (tx) => {
      await asWorker(tx);
      const hash = 'scrypt$65536$8$1$a3VydGFybWEta29kdS1zYWx0$a3VydGFybWEta29kdS1vemV0aQ';
      const user = await tx.execute<{ id: string }>(sql`
        insert into users (id, username, password_hash, recovery_code_hash)
        values (gen_random_uuid(), 'u' || substr(md5(${`probe-recovery-${Date.now()}`}), 1, 24),
                ${PASSWORD_HASH}, ${hash})
        returning id
      `);
      const userId = String(user[0]?.id);
      const username = await tx.execute<{ username: string }>(sql`
        select username from users where id = ${userId}::uuid
      `);
      const name = String(username[0]?.username);

      await asApp(tx);

      // Reading is a read. It must not be the thing that spends the code.
      const first = await recoveryCodeFor(tx, name);
      expect(first).toEqual({ userId, recoveryCodeHash: hash });

      // What a wrong guess does: the route reads, fails to verify, and stops.
      // The code has to still be there afterwards, which is the whole fix.
      const afterWrongGuess = await recoveryCodeFor(tx, name);
      expect(afterWrongGuess).toEqual({ userId, recoveryCodeHash: hash });

      // A correct guess spends it, and only against the hash it verified.
      expect(await spendRecoveryCode(tx, { userId, expectedHash: 'baska-bir-ozet' })).toBe(false);
      expect(await spendRecoveryCode(tx, { userId, expectedHash: hash })).toBe(true);

      // Once. The second request racing the first finds nothing to spend, and a
      // spent account has no code to read.
      expect(await spendRecoveryCode(tx, { userId, expectedHash: hash })).toBe(false);
      expect(await recoveryCodeFor(tx, name)).toBeNull();

      // And a name nobody has is not an error, it is an absence - the route
      // answers a wrong code and an unknown account identically.
      expect(await recoveryCodeFor(tx, 'boyle-bir-kullanici-yok')).toBeNull();
    });
  });

  /**
   * The mailed reset code and the password-change cutoff, on the API's role
   * (`20261005100000`, `20261005130000`, `20261005140000`).
   *
   * The address a member types is written by mr_app - it was never written at
   * all until 2026-10-05, and the owner connection the other live tests use
   * would not have shown whether mr_app may write it. The two reads every
   * request now makes (`resolve_membership`, `password_changed_at`) must work
   * here, and the reset request itself must not: it enqueues, and mr_app does
   * not touch queues (red line #9) - the API calls it on the owner connection.
   */
  it('saves the address for a reset code, and reads when the password changed', async () => {
    await inRolledBackTx(async (tx) => {
      await asApp(tx);
      const firm = await register(tx, {
        username: `probe-ar-${Date.now()}`,
        passwordHash: PASSWORD_HASH,
        recoveryCodeHash: PASSWORD_HASH,
        planKey: 'solo',
      });

      const saved = await setNotificationPreference(tx, firm.orgId, firm.userId, {
        notifyEmail: 'avukat@probe.test',
      });
      expect(saved?.notifyEmail).toBe('avukat@probe.test');

      const membership = await resolveMembership(tx, firm.userId);
      expect(membership?.passwordUpdatedAt).toBeInstanceOf(Date);
      const changedAt = await passwordChangedAt(tx, firm.userId);
      expect(changedAt?.getTime()).toBe(membership?.passwordUpdatedAt.getTime());

      const why = await refused(tx, (sp) => requestPasswordReset(sp, firm.userId));
      expect(why).toMatch(/permission denied/i);
    });
  });

  it('learns from discards and applies what a lawyer accepted', async () => {
    await inRolledBackTx(async (tx) => {
      await asApp(tx);
      const firm = await register(tx, {
        username: 'probe-relevance-app',
        passwordHash: PASSWORD_HASH,
      });

      // The pipeline's side: four publications on a subject the firm does not practise.
      await asWorker(tx);
      const source = await tx.execute<{ id: string }>(sql`select id from sources where status = 'active' limit 1`);
      const draftFor = async (title: string) => {
        const doc = await tx.execute<{ id: string }>(sql`
          insert into documents (source_id, source_url, title, retrieved_via, content_hash, body_text)
          values (${String(source[0]?.id)}::uuid, ${`https://example.test/${title}`}, ${title}, 'structured',
                  ${createHash('sha256').update(title).digest('hex')}, 'Deneme metni.')
          returning id
        `);
        const documentId = String(doc[0]?.id);
        await tx.execute(sql`
          insert into document_tags (document_id, audience, topics, urgency, confidence, classifier_version)
          values (${documentId}::uuid, 'investor', array['family_and_inheritance'], 'normal', 95, 'v1')
        `);
        const summary = await tx.execute<{ id: string }>(sql`
          insert into summaries (document_id, style, audience, prompt_version, model, subject_tr, body_tr)
          values (${documentId}::uuid, 'flash', 'investor', 'v1', 'test', ${title}, 'Özet.')
          returning id
        `);
        const draft = await tx.execute<{ id: string }>(sql`
          insert into drafts (org_id, document_id, summary_id)
          values (${firm.orgId}::uuid, ${documentId}::uuid, ${String(summary[0]?.id)}::uuid)
          returning id
        `);
        return String(draft[0]?.id);
      };
      const ids = [
        await draftFor('Probe aile 1'), await draftFor('Probe aile 2'),
        await draftFor('Probe aile 3'), await draftFor('Probe aile 4'),
      ];

      // The lawyer's side, as the API runs it.
      await asApp(tx);
      for (const draftId of ids.slice(0, 3)) {
        await discardDraft(tx, firm.orgId, { draftId, userId: firm.userId, reason: 'Konumuz değil', category: 'not_relevant_topic' });
      }
      const suggestions = await relevanceSuggestions(tx, firm.orgId);
      expect(suggestions).toEqual([expect.objectContaining({ kind: 'topic', topic: 'family_and_inheritance', discarded: 3 })]);
      const decided = await decideRelevanceRule(tx, firm.orgId, {
        kind: 'topic', topic: 'family_and_inheritance', state: 'active', userId: firm.userId,
      });
      expect(decided.reprioritised).toBe(1);
      const low = await listDrafts(tx, firm.orgId, { priority: 'low' });
      expect(low.drafts.map((d) => d.id)).toEqual([ids[3]]);
      expect((await listRelevanceRules(tx, firm.orgId))[0]?.demotedOpen).toBe(1);

      // What arrives next is born low - the trigger runs for whoever inserts.
      await asWorker(tx);
      const next = await draftFor('Probe aile 5');
      const born = await tx.execute<{ priority: string }>(sql`select priority from drafts where id = ${next}::uuid`);
      expect(born[0]?.priority).toBe('low');

      await asApp(tx);
      expect(
        (await setRelevanceRuleState(tx, firm.orgId, { ruleId: decided.ruleId, state: 'declined', userId: firm.userId })).reprioritised,
      ).toBe(2);
    });
  });
});
