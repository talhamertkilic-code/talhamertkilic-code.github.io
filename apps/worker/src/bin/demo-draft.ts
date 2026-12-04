import { loadConfig } from '@mr/core';
import { createDatabase, editDraft, getDraftView } from '@mr/db';
import { sql } from 'drizzle-orm';
import { runResmiGazete } from '../pipeline.js';

/**
 * Walks the whole product in one run: fetch a real Gazette issue, summarise it,
 * store it, show what a lawyer would see, edit it as they would, and show that
 * the machine's original survived the edit.
 *
 *   node --use-system-ca --env-file=.env apps/worker/dist/bin/demo-draft.js 2026-09-04
 */

const config = loadConfig();
const date = process.argv[2] ?? '2026-09-04';
const db = createDatabase({ ownerUrl: config.DATABASE_URL });

const rule = '─'.repeat(78);
const tr = (d: Date | null) => {
  if (!d || Number.isNaN(d.getTime())) return '—';
  return new Intl.DateTimeFormat('tr-TR', {
    dateStyle: 'long',
    timeStyle: 'short',
    timeZone: 'Europe/Istanbul',
  }).format(d);
};

try {
  // A demo firm and a demo lawyer. Deleted at the end so the database stays clean.
  const org = await db.owner.execute<{ id: string }>(sql`
    insert into organizations (name, slug) values ('Demo Hukuk Bürosu', 'demo-hukuk')
    on conflict (slug) do update set name = excluded.name
    returning id
  `);
  const orgId = org[0]!.id;

  const user = await db.owner.execute<{ id: string }>(sql`
    insert into users (auth_subject, email, full_name)
    values ('demo-subject', 'avukat@demo.test', 'Av. Demo')
    on conflict (auth_subject) do update set email = excluded.email
    returning id
  `);
  const userId = user[0]!.id;

  await db.owner.execute(sql`
    insert into memberships (org_id, user_id, role) values (${orgId}::uuid, ${userId}::uuid, 'lawyer')
    on conflict (org_id, user_id) do nothing
  `);

  // The demo firm subscribes like any other firm. Drafts are no longer created
  // for a firm named in the pipeline's options: they go to whoever has the
  // source switched on, which is what happens in production.
  await db.owner.execute(sql`
    insert into org_sources (org_id, source_id)
    select ${orgId}::uuid, s.id from sources s where s.status = 'active'
    on conflict (org_id, source_id) do nothing
  `);

  const result = await runResmiGazete(
    {
      db: db.owner,
      identity: { contactEmail: config.CRAWLER_CONTACT_EMAIL, infoUrl: config.CRAWLER_INFO_URL },
      anthropicKey: config.ANTHROPIC_API_KEY,
      openaiKey: config.OPENAI_API_KEY,
      summaryModel: config.ANTHROPIC_MODEL_SUMMARY,
      classifyModel: config.OPENAI_MODEL_CLASSIFY,
      minDelayMs: config.CRAWLER_MIN_DELAY_MS,
      dailyBudget: 50,
      workerId: config.WORKER_ID,
      log: (e) => console.error('[log]', JSON.stringify(e)),
    },
    date,
    { maxItems: 1, styles: ['executive'] },
  );

  const draftId = result.processed.flatMap((p) => p.draftIds)[0];
  if (!draftId) {
    console.log('Taslak üretilmedi — özet doğrulamayı geçemedi veya belge ilgisiz bulundu.');
  } else {
    const view = await getDraftView(db.app, orgId, draftId);
    if (!view) throw new Error('draft view not found');

    console.log(`\n${rule}`);
    console.log('HUKUKÇUNUN GÖRDÜĞÜ TASLAK');
    console.log(rule);

    console.log('\n【 KAYNAK 】');
    console.log(`  Kurum        : ${view.provenance.sourceNameTr} (${view.provenance.sourceDomain})`);
    console.log(`  Belge        : ${view.provenance.documentTitle}`);
    console.log(`  Resmî sayı   : ${view.provenance.officialRef ?? '—'}`);
    console.log(`  Yayım tarihi : ${tr(view.provenance.publishedAt)}`);
    console.log(`  Bizim gördük : ${tr(view.provenance.observedAt)}`);
    console.log(`  Bağlantı     : ${view.provenance.sourceUrl}`);
    console.log(`  Alınma yolu  : ${view.provenance.retrievedVia}`);

    if (view.classification) {
      const c = view.classification;
      console.log('\n【 SINIFLANDIRMA 】');
      console.log(`  Kitle: ${c.audience} | Aciliyet: ${c.urgency} | Güven: ${c.confidence}`);
      console.log(`  Konular: ${c.topics.join(', ') || '—'}`);
    }

    console.log(`\n【 ÖZET — ${view.original.style} · ${view.original.audience} 】`);
    console.log(`  Konu: ${view.effectiveSubjectTr}\n`);
    for (const l of view.effectiveBodyTr.split('\n')) console.log(`  ${l}`);

    console.log(`\n【 DAYANDIĞI ALINTILAR (${view.citations.length}) 】`);
    for (const c of view.citations) {
      const yer = c.startOffset !== null ? ` [karakter ${c.startOffset}-${c.endOffset}]` : '';
      console.log(`  • "${c.quote.slice(0, 88)}${c.quote.length > 88 ? '…' : ''}"${yer}`);
    }

    // The whole source text, not an excerpt. The point of the draft screen is
    // that a lawyer can compare the summary against what it was made from
    // without leaving the page; an excerpt would send them to the Gazette site,
    // which is exactly the trip this product exists to save.
    console.log(`\n【 ÖZETİN ÇIKARILDIĞI KAYNAK METİN — TAM HALİ 】`);
    console.log(`  (${view.sourceText?.length ?? 0} karakter · »« işaretleri özetin dayandığı yerler)`);
    console.log('');
    console.log(
      markCitations(view.sourceText ?? '', view.citations)
        .split('\n')
        .map((l) => `  ${l}`)
        .join('\n'),
    );

    console.log(`\n  Durum: ${view.draft.status} | Düzenlenmiş mi: ${view.isEdited ? 'evet' : 'hayır'}`);

    // --- The lawyer edits it -------------------------------------------------
    console.log(`\n${rule}`);
    console.log('HUKUKÇU DÜZENLİYOR');
    console.log(rule);

    const edited = `${view.effectiveBodyTr}\n\nBÜRO NOTU: Müvekkillerimizden ödeme kuruluşu olanlar için uzaktan kimlik doğrulama akışını bu hafta gözden geçireceğiz.`;
    const { revisionNo } = await editDraft(db.app, orgId, {
      draftId,
      userId,
      bodyTr: edited,
      subjectTr: `${view.effectiveSubjectTr} (büro notu eklendi)`,
    });
    console.log(`  Düzenleme kaydedildi — sürüm ${revisionNo}`);

    const after = await getDraftView(db.app, orgId, draftId);
    console.log(`\n  Durum: ${after!.draft.status} | Düzenlenmiş mi: ${after!.isEdited ? 'evet' : 'hayır'}`);
    console.log(`  Gönderilecek metin sonu: "…${after!.effectiveBodyTr.slice(-95)}"`);
    console.log(`\n  MAKİNENİN ORİJİNALİ HÂLÂ DURUYOR:`);
    console.log(`  "…${after!.original.bodyTr.slice(-95)}"`);
    console.log(`  (orijinal ${after!.original.bodyTr.length} karakter, düzenlenmiş ${after!.effectiveBodyTr.length} karakter)`);

    const revs = await db.owner.execute<{ n: number }>(
      sql`select count(*)::int as n from draft_revisions where draft_id = ${draftId}::uuid`,
    );
    const audits = await db.owner.execute<{ n: number }>(
      sql`select count(*)::int as n from audit_log where subject_id = ${draftId}::uuid`,
    );
    console.log(`\n  Sürüm geçmişi: ${revs[0]!.n} kayıt | Denetim logu: ${audits[0]!.n} kayıt`);
  }

  console.log(`\n${rule}`);
  console.log(`Toplam maliyet: $${result.totalCostUsd.toFixed(4)}`);
  console.log(rule);

  // Clean up the demo tenant; the document and summary stay, since they are
  // global and cost real money to produce.
  await db.owner.execute(sql`delete from organizations where slug = 'demo-hukuk'`);
  await db.owner.execute(sql`delete from users where auth_subject = 'demo-subject'`);
  console.log('\n(demo kiracı temizlendi; belge ve özet küresel olduğu için kaldı)');
} finally {
  await db.close();
}

/**
 * Mark the cited passages inside the source text.
 *
 * This is what turns "here is a summary, and separately here is a document"
 * into something a lawyer can actually check: each claim's evidence is visible
 * in place, so verifying a summary is a glance rather than a search. Ranges are
 * applied from the end so earlier offsets stay valid as markers are inserted.
 */
function markCitations(
  source: string,
  citations: { quote: string; startOffset: number | null; endOffset: number | null }[],
): string {
  const ranges = citations
    .filter(
      (c): c is { quote: string; startOffset: number; endOffset: number } =>
        c.startOffset !== null && c.endOffset !== null,
    )
    .sort((a, b) => b.startOffset - a.startOffset);

  let out = source;
  for (const r of ranges) {
    if (r.startOffset < 0 || r.endOffset > out.length) continue;
    out = `${out.slice(0, r.startOffset)}»${out.slice(r.startOffset, r.endOffset)}«${out.slice(r.endOffset)}`;
  }
  return out;
}
