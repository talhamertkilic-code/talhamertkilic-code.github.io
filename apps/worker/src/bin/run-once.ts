import { loadConfig } from '@mr/core';
import { createDatabase } from '@mr/db';
import { runResmiGazete } from '../pipeline.js';

/**
 * Run the Resmî Gazete pipeline once, for one date, and print what came out.
 *
 * Exists so the whole chain can be exercised against the real Gazette and the
 * real models without waiting for a scheduler - the fastest way to see whether
 * a summary is actually worth a lawyer's time.
 *
 *   node --env-file=.env apps/worker/dist/bin/run-once.js 2026-09-04 [maxItems]
 */

const config = loadConfig();

// The worker refuses this while PAID_WORK_PAUSED is set; so does this. A pass
// run by hand calls the same two models the queue does, and a switch that only
// covers the queue is a switch with a door beside it (2026-09-21).
if (config.PAID_WORK_PAUSED) {
  process.stderr.write('PAID_WORK_PAUSED is set: this pass calls a model, so it will not run. Unset it first.\n');
  process.exit(1);
}
const date = process.argv[2] ?? new Date().toISOString().slice(0, 10);
const maxItems = Number(process.argv[3] ?? 2);

const db = createDatabase({ ownerUrl: config.DATABASE_URL });

try {
  const result = await runResmiGazete(
    {
      db: db.owner,
      identity: {
        contactEmail: config.CRAWLER_CONTACT_EMAIL,
        infoUrl: config.CRAWLER_INFO_URL,
      },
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
    { maxItems },
  );

  const line = '─'.repeat(78);
  console.log(`\n${line}`);
  console.log(`RESMÎ GAZETE — ${result.date}  (sayı ${result.issueNumber ?? '?'})`);
  console.log(`${result.itemsInIndex} madde → yapısal filtre sonrası ${result.itemsAfterStructuralFilter} → işlenen ${result.processed.length}`);
  console.log(line);

  for (const p of result.processed) {
    console.log(`\n■ ${p.item.docType ?? p.item.section} — ${p.item.title}`);
    console.log(`  ${p.item.url}`);

    if (p.note) console.log(`  → ${p.note}`);

    if (p.classification) {
      const c = p.classification;
      console.log(`  → kitle: ${c.audience} | aciliyet: ${c.urgency} | konu: ${c.topics.join(', ') || '-'} | güven: ${c.confidence}`);
      console.log(`  → gerekçe: ${c.reasonTr}`);
      if (p.needsTriage) console.log('  ⚠ düşük güven — insan kontrolü için işaretlendi');
    }

    for (const s of p.summaries) {
      console.log(`\n  ┌─ ${s.style} · ${s.audience === 'entrepreneur' ? 'GİRİŞİMCİ' : 'YATIRIMCI'}`);
      console.log(`  │ Konu: ${s.subjectTr}`);
      console.log('  │');
      for (const l of s.bodyTr.split('\n')) console.log(`  │ ${l}`);
      console.log('  └─');
    }

    if (p.citations.length > 0) {
      console.log(`\n  Doğrulanmış alıntılar (${p.citations.length}):`);
      for (const q of p.citations.slice(0, 3)) {
        console.log(`   • "${q.slice(0, 100)}${q.length > 100 ? '…' : ''}"`);
      }
    }
    console.log(`\n  maliyet: $${p.costUsd.toFixed(4)}`);
  }

  console.log(`\n${line}`);
  console.log(`TOPLAM MALİYET: $${result.totalCostUsd.toFixed(4)}`);
  console.log(line);
} finally {
  await db.close();
}
