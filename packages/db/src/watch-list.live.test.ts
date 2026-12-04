import { createHash, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { sql } from 'drizzle-orm';
import { LAW_REF_EXTRACTOR_VERSION, extractLawReferences } from '@mr/core';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { createDatabase, type Database } from './client.js';
import { listDrafts } from './draft-inbox.js';
import { legislationUpdatesBetween } from './legislation.js';
import { listWatchedLaws, storeLawRefs, unwatchLaw, watchLaw } from './watched-laws.js';

/**
 * The watch list, against a real database.
 *
 * What the site promises: "Takip listenize kanunu numarasıyla eklersiniz. O
 * kanuna atıf yapan ya da onu değiştiren her yeni düzenleme gelen kutunuzda
 * ayrıca işaretlenir ve hiçbir öncelik filtresi onu geri plana atamaz."
 *
 * Three claims, and every one of them is a join away from being silently false:
 * the citation has to be found in the text, the flag has to reach the inbox,
 * and the firm's own demotion rules must not be able to bury it. Each is
 * checked here end to end rather than in the function that implements it.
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

interface Firm {
  orgId: string;
  userId: string;
}

async function firm(tx: Database, tag: string): Promise<Firm> {
  const org = await tx.execute<{ id: string }>(sql`
    insert into organizations (slug, dpa_accepted_at) values (${`watch-${tag}`}, now()) returning id
  `);
  const orgId = String(org[0]?.id);
  await tx.execute(sql`
    insert into subscriptions (org_id, plan_id, status, current_period_end)
    select ${orgId}::uuid, id, 'active', now() + interval '30 days' from plans where key = 'buro'
  `);
  const user = await tx.execute<{ id: string }>(sql`
    insert into users (username, password_hash) values ('u' || substr(md5(${`watch-${tag}`}), 1, 24), 'scrypt$65536$8$1$cHJvYmUtc2FsdA$cHJvYmUtaGFzaC1ub3QtYS1yZWFsLXBhc3N3b3Jk') returning id
  `);
  const userId = String(user[0]?.id);
  await tx.execute(sql`
    insert into memberships (org_id, user_id, role) values (${orgId}::uuid, ${userId}::uuid, 'owner')
  `);
  return { orgId, userId };
}

/** A document with a body, its summary, and one firm's draft of it. */
async function draftOf(
  tx: Database,
  orgId: string,
  bodyText: string,
  tag: string,
): Promise<{ documentId: string; draftId: string; sourceId: string }> {
  const source = await tx.execute<{ id: string }>(sql`select id from sources where status = 'active' limit 1`);
  const sourceId = String(source[0]?.id);
  const doc = await tx.execute<{ id: string }>(sql`
    insert into documents (source_id, source_url, title, retrieved_via, content_hash, body_text, published_at, observed_at)
    values (${sourceId}::uuid, ${`https://example.test/${tag}`}, ${`Deneme ${tag}`}, 'structured',
            ${createHash('sha256').update(tag).digest('hex')}, ${bodyText}, now(), now())
    returning id
  `);
  const documentId = String(doc[0]?.id);
  const summary = await tx.execute<{ id: string }>(sql`
    insert into summaries (document_id, style, audience, prompt_version, model, body_tr, subject_tr)
    values (${documentId}::uuid, 'flash', 'entrepreneur', 'v1', 'probe', 'gövde', 'konu')
    returning id
  `);
  const draft = await tx.execute<{ id: string }>(sql`
    insert into drafts (org_id, document_id, summary_id, status)
    values (${orgId}::uuid, ${documentId}::uuid, ${String(summary[0]?.id)}::uuid, 'pending_review')
    returning id
  `);
  return { documentId, draftId: String(draft[0]?.id), sourceId };
}

/** A rule that buries everything from this source, which is what the promise is about. */
async function demoteSource(tx: Database, orgId: string, sourceId: string): Promise<void> {
  await tx.execute(sql`
    insert into relevance_rules (org_id, kind, source_id, state)
    values (${orgId}::uuid, 'source', ${sourceId}::uuid, 'active')
  `);
}

async function priorityOf(tx: Database, draftId: string): Promise<string> {
  const rows = await tx.execute<{ priority: string }>(sql`
    select priority::text from drafts where id = ${draftId}::uuid
  `);
  return String(rows[0]?.priority);
}

describe.skipIf(!handles)('the watch list', () => {
  /**
   * The sentence on the pricing page, tried: a firm that has told us to ignore
   * a whole source still sees the document that touches the law it follows.
   */
  it('no rule of the firm can bury a document that cites a law it follows', async () => {
    await inRolledBackTx(async (tx) => {
      const tag = randomUUID().slice(0, 8);
      const { orgId, userId } = await firm(tx, tag);
      const body =
        'MADDE 1 – 6698 sayılı Kişisel Verilerin Korunması Kanununun 9 uncu maddesi uyarınca ' +
        'yurt dışına aktarım usulleri yeniden düzenlenmiştir.';
      const { documentId, draftId, sourceId } = await draftOf(tx, orgId, body, tag);

      // The firm has buried this source. Without the watch list the draft is low.
      await demoteSource(tx, orgId, sourceId);
      await tx.execute(sql`
        update drafts set priority = 'low', demoted_by_rule_id = (
          select id from relevance_rules where org_id = ${orgId}::uuid limit 1
        ) where id = ${draftId}::uuid
      `);
      expect(await priorityOf(tx, draftId)).toBe('low');

      // The reader finds the citation, exactly as the hourly job would.
      const refs = extractLawReferences(body);
      expect(refs).toEqual([
        { number: 6698, relation: 'amends', nameTr: 'Kişisel Verilerin Korunması Kanunu' },
      ]);
      await storeLawRefs(tx, documentId, LAW_REF_EXTRACTOR_VERSION, refs);

      // Following the law brings it back, and un-following lets the rule apply again.
      const watched = await watchLaw(tx, orgId, { lawNumber: 6698, userId });
      expect(watched.added).toBe(true);
      expect(await priorityOf(tx, draftId)).toBe('normal');

      await unwatchLaw(tx, orgId, { lawNumber: 6698, userId });
      expect(await priorityOf(tx, draftId)).toBe('low');
    });
  });

  /**
   * The citation style of the courts. Measured 2026-09-19: 45 citations in 141
   * documents were missed because of the apostrophe, every one of them in an
   * AYM or Yargıtay decision - so a firm following 2577 saw nothing on the
   * decision that turned on it.
   */
  it('finds the citation as a court writes it, apostrophe and all', async () => {
    await inRolledBackTx(async (tx) => {
      const tag = randomUUID().slice(0, 8);
      const { orgId, userId } = await firm(tx, tag);
      const body =
        "Anayasa Mahkemesi, 2577 sayılı Kanun'un 45. maddesi ile 4721 sayılı Türk Medeni " +
        'Kanunu’nun 1007. maddesini birlikte değerlendirmiştir.';
      const { documentId, draftId, sourceId } = await draftOf(tx, orgId, body, tag);

      await demoteSource(tx, orgId, sourceId);
      await tx.execute(sql`
        update drafts set priority = 'low', demoted_by_rule_id = (
          select id from relevance_rules where org_id = ${orgId}::uuid limit 1
        ) where id = ${draftId}::uuid
      `);

      await storeLawRefs(tx, documentId, LAW_REF_EXTRACTOR_VERSION, extractLawReferences(body));
      await watchLaw(tx, orgId, { lawNumber: 2577, userId });
      expect(await priorityOf(tx, draftId)).toBe('normal');
    });
  });

  it('marks the draft in the inbox, and can show only those', async () => {
    await inRolledBackTx(async (tx) => {
      const tag = randomUUID().slice(0, 8);
      const { orgId, userId } = await firm(tx, tag);
      const watchedBody = '6102 sayılı Türk Ticaret Kanununun 376 ncı maddesine ilişkin düzenleme.';
      const otherBody = 'Bu Tebliğ, herhangi bir kanuna atıf yapmaz.';
      const followed = await draftOf(tx, orgId, watchedBody, `${tag}-a`);
      const unfollowed = await draftOf(tx, orgId, otherBody, `${tag}-b`);

      await storeLawRefs(tx, followed.documentId, LAW_REF_EXTRACTOR_VERSION, extractLawReferences(watchedBody));
      await storeLawRefs(tx, unfollowed.documentId, LAW_REF_EXTRACTOR_VERSION, extractLawReferences(otherBody));
      await watchLaw(tx, orgId, { lawNumber: 6102, userId });

      const { drafts } = await listDrafts(tx, orgId, {});
      expect(drafts.find((d) => d.id === followed.draftId)?.watchedLaws).toEqual([6102]);
      expect(drafts.find((d) => d.id === unfollowed.draftId)?.watchedLaws).toEqual([]);

      const only = await listDrafts(tx, orgId, { watchedOnly: true });
      expect(only.drafts.map((d) => d.id)).toEqual([followed.draftId]);
    });
  });

  /** One firm's list is not another's. */
  it('does not mark another firm’s drafts', async () => {
    await inRolledBackTx(async (tx) => {
      const tag = randomUUID().slice(0, 8);
      const mine = await firm(tx, `${tag}-a`);
      const theirs = await firm(tx, `${tag}-b`);
      const body = '4857 sayılı İş Kanununun 41 inci maddesi kapsamında fazla çalışma.';

      const ours = await draftOf(tx, mine.orgId, body, `${tag}-a`);
      // Same document, a draft for each firm - the pipeline's ordinary shape.
      const summary = await tx.execute<{ id: string }>(sql`
        select id from summaries where document_id = ${ours.documentId}::uuid limit 1
      `);
      const theirDraft = await tx.execute<{ id: string }>(sql`
        insert into drafts (org_id, document_id, summary_id, status)
        values (${theirs.orgId}::uuid, ${ours.documentId}::uuid, ${String(summary[0]?.id)}::uuid, 'pending_review')
        returning id
      `);
      await storeLawRefs(tx, ours.documentId, LAW_REF_EXTRACTOR_VERSION, extractLawReferences(body));

      await watchLaw(tx, mine.orgId, { lawNumber: 4857, userId: mine.userId });

      const ourView = await listDrafts(tx, mine.orgId, {});
      expect(ourView.drafts.find((d) => d.id === ours.draftId)?.watchedLaws).toEqual([4857]);
      const theirView = await listDrafts(tx, theirs.orgId, {});
      expect(theirView.drafts.find((d) => d.id === String(theirDraft[0]?.id))?.watchedLaws).toEqual([]);
      expect(await listWatchedLaws(tx, theirs.orgId)).toEqual([]);
    });
  });

  /**
   * The consolidated-text feed, which is the other half of the promise: not the
   * instrument that amends a law, but the law whose text now reads differently.
   * Until 2026-09-19 it was a date-ordered list with no idea what the firm
   * follows.
   */
  it('marks a followed law in the list of consolidated texts that changed', async () => {
    await inRolledBackTx(async (tx) => {
      const tag = randomUUID().slice(0, 8);
      const { orgId, userId } = await firm(tx, tag);
      const source = await tx.execute<{ id: string }>(sql`
        select id from sources where key = 'mevzuat-bilgi-sistemi'
      `);
      const day = '2026-09-19';
      await tx.execute(sql`
        insert into legislation_updates (source_id, mevzuat_no, mevzuat_tur, tertip, title, url, is_pdf, updated_on)
        values
          (${String(source[0]?.id)}::uuid, 6698, 1, 5, 'KİŞİSEL VERİLERİN KORUNMASI KANUNU',
           'https://www.mevzuat.gov.tr/mevzuat?MevzuatNo=6698', false, ${day}::date),
          (${String(source[0]?.id)}::uuid, 6698, 7, 5, 'ADI 6698 OLAN BİR YÖNETMELİK',
           'https://www.mevzuat.gov.tr/mevzuat?MevzuatNo=6698&MevzuatTur=7', false, ${day}::date)
        on conflict do nothing
      `);
      await watchLaw(tx, orgId, { lawNumber: 6698, userId });

      const rows = await legislationUpdatesBetween(tx, day, day, 500, orgId);
      const law = rows.find((r) => r.mevzuatNo === 6698 && r.mevzuatTur === 1);
      const regulation = rows.find((r) => r.mevzuatNo === 6698 && r.mevzuatTur === 7);

      expect(law?.watched).toBe(true);
      // A regulation numbered 6698 is not the law numbered 6698.
      expect(regulation?.watched).toBe(false);

      // Read without a firm - the worker's view - nothing is followed.
      expect((await legislationUpdatesBetween(tx, day, day)).every((r) => !r.watched)).toBe(true);
    });
  });

  /**
   * The role that serves requests, which is the one that will actually do this
   * in production - and the row-level security that stops it from writing into
   * somebody else's list. The owner connection would pass either way.
   */
  it('works as the API role, and cannot write into another firm’s list', async () => {
    await inRolledBackTx(async (tx) => {
      const tag = randomUUID().slice(0, 8);
      const mine = await firm(tx, `${tag}-a`);
      const theirs = await firm(tx, `${tag}-b`);

      await tx.execute(sql`set local role mr_app`);
      await watchLaw(tx, mine.orgId, { lawNumber: 5510, userId: mine.userId });
      expect((await listWatchedLaws(tx, mine.orgId)).map((l) => l.lawNumber)).toEqual([5510]);

      // The tenant context says one firm; the row names another.
      await tx.execute(sql`select set_config('app.current_org_id', ${mine.orgId}, true)`);
      // In a savepoint: a refusal aborts the transaction it happens in, and the
      // rest of this test still has work to do.
      const refusal = await tx
        .transaction(async (sp) => {
          await sp.execute(sql`insert into watched_laws (org_id, law_number) values (${theirs.orgId}::uuid, 4857)`);
          return null;
        })
        .then(() => null, (error: unknown) => error);
      // The driver wraps the failure; the reason is underneath it.
      const because = (refusal as { cause?: { message?: string } } | null)?.cause?.message ?? String(refusal);
      expect(because).toMatch(/row-level security/i);

      await tx.execute(sql`reset role`);
      expect(await listWatchedLaws(tx, theirs.orgId)).toEqual([]);
    });
  });

  /**
   * The name, read from the citation rather than from the catalogue of 64. Of
   * the 39 laws the documents cite today, 20 are not catalogued - so without
   * this the screen says "5070 sayılı Kanun" and the lawyer looks it up.
   */
  it('shows the law’s name as the documents write it', async () => {
    await inRolledBackTx(async (tx) => {
      const tag = randomUUID().slice(0, 8);
      const { orgId, userId } = await firm(tx, tag);
      const first = await draftOf(tx, orgId, '5070 sayılı Elektronik İmza Kanununun 5 inci maddesi', `${tag}-a`);
      const second = await draftOf(tx, orgId, "5070 sayılı Elektronik İmza Kanunu'nun geçici 1 inci maddesi", `${tag}-b`);
      // A third document gets the name wrong, as one issue of anything might.
      const third = await draftOf(tx, orgId, '5070 sayılı Elektronik Imza Kanununa göre', `${tag}-c`);

      for (const d of [first, second, third]) {
        const body = await tx.execute<{ body_text: string }>(sql`
          select body_text from documents where id = ${d.documentId}::uuid
        `);
        await storeLawRefs(tx, d.documentId, LAW_REF_EXTRACTOR_VERSION, extractLawReferences(String(body[0]?.body_text)));
      }
      await watchLaw(tx, orgId, { lawNumber: 5070, userId });

      const [law] = await listWatchedLaws(tx, orgId);
      // Two documents spell it properly and one does not; the majority wins.
      expect(law?.observedNameTr).toBe('Elektronik İmza Kanunu');
    });
  });

  /**
   * "Why did nobody see the amendment to 6102?" - a question asked months
   * later, which had no answer while removing a law deleted the only record
   * that the firm had ever followed it.
   */
  it('records who added a law and who took it off', async () => {
    await inRolledBackTx(async (tx) => {
      const tag = randomUUID().slice(0, 8);
      const { orgId, userId } = await firm(tx, tag);

      await watchLaw(tx, orgId, { lawNumber: 6102, userId });
      await unwatchLaw(tx, orgId, { lawNumber: 6102, userId });
      // A no-op leaves no entry: the list did not change.
      await unwatchLaw(tx, orgId, { lawNumber: 6102, userId });

      const trail = await tx.execute<{ actor: string; metadata: Record<string, unknown> }>(sql`
        select actor_user_id as actor, metadata from audit_log
         where org_id = ${orgId}::uuid and action = 'org.watched_laws_changed'
         order by occurred_at
      `);
      expect([...trail].map((r) => r.metadata)).toEqual([
        { lawNumber: 6102, change: 'added' },
        { lawNumber: 6102, change: 'removed' },
      ]);
      expect([...trail].every((r) => r.actor === userId)).toBe(true);
    });
  });

  it('counts the days its consolidated text changed', async () => {
    await inRolledBackTx(async (tx) => {
      const tag = randomUUID().slice(0, 8);
      const { orgId, userId } = await firm(tx, tag);
      const source = await tx.execute<{ id: string }>(sql`
        select id from sources where key = 'mevzuat-bilgi-sistemi'
      `);
      await tx.execute(sql`
        insert into legislation_updates (source_id, mevzuat_no, mevzuat_tur, tertip, title, url, is_pdf, updated_on)
        values (${String(source[0]?.id)}::uuid, 4857, 1, 5, 'İŞ KANUNU', 'https://ornek.test/4857', false,
                current_date - 3)
        on conflict do nothing
      `);
      await watchLaw(tx, orgId, { lawNumber: 4857, userId });

      const [law] = await listWatchedLaws(tx, orgId);
      expect(law?.recentConsolidations).toBe(1);
      expect(law?.lastConsolidatedOn).toBe(
        new Date(Date.now() - 3 * 86_400_000).toISOString().slice(0, 10),
      );
    });
  });

  /**
   * A guardrail, not a package limit: following everything is the same as
   * following nothing, because then every document carries the mark.
   */
  it('stops the list at two hundred laws', async () => {
    await inRolledBackTx(async (tx) => {
      const tag = randomUUID().slice(0, 8);
      const { orgId } = await firm(tx, tag);
      for (let n = 1; n <= 200; n += 1) {
        await tx.execute(sql`
          insert into watched_laws (org_id, law_number) values (${orgId}::uuid, ${n})
        `);
      }
      const refusal = await tx
        .transaction(async (sp) => {
          await sp.execute(sql`insert into watched_laws (org_id, law_number) values (${orgId}::uuid, 201)`);
          return null;
        })
        .then(() => null, (error: unknown) => error);
      const because = (refusal as { cause?: { message?: string } } | null)?.cause?.message ?? String(refusal);
      expect(because).toMatch(/en fazla 200 kanun/);
    });
  });

  it('refuses a number that is not a law number, and adds a law only once', async () => {
    await inRolledBackTx(async (tx) => {
      const tag = randomUUID().slice(0, 8);
      const { orgId, userId } = await firm(tx, tag);

      await expect(watchLaw(tx, orgId, { lawNumber: 0, userId })).rejects.toThrow(/1 ile 9999/);
      await expect(watchLaw(tx, orgId, { lawNumber: 10_000, userId })).rejects.toThrow(/1 ile 9999/);

      expect((await watchLaw(tx, orgId, { lawNumber: 6698, userId })).added).toBe(true);
      expect((await watchLaw(tx, orgId, { lawNumber: 6698, userId })).added).toBe(false);
      expect((await listWatchedLaws(tx, orgId)).map((l) => l.lawNumber)).toEqual([6698]);

      expect((await unwatchLaw(tx, orgId, { lawNumber: 6698, userId })).removed).toBe(true);
      expect((await unwatchLaw(tx, orgId, { lawNumber: 6698, userId })).removed).toBe(false);
    });
  });
});
