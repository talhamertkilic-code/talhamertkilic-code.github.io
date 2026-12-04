import { loadConfig } from '@mr/core';
import { createDatabase } from '@mr/db';
import { createBrowserPool } from '@mr/fetcher';
import { runAnnouncementSource } from '../announcements.js';
import { announcementSpecFor, ANNOUNCEMENT_SOURCES } from '../sources-registry.js';

/**
 * Run one announcement source once and print what came out.
 *
 * The fastest way to see whether an adapter actually works against the live
 * institution, which a fixture test cannot tell you: fixtures prove the parser
 * reads the page we recorded, not that the page is still that page.
 *
 *   node --use-system-ca --env-file=.env apps/worker/dist/bin/run-announcements.js kvkk [maxItems]
 */

const key = process.argv[2];
const maxItems = Number(process.argv[3] ?? 1);

if (!key) {
  console.error(`Kaynak adı gerekli. Seçenekler: ${ANNOUNCEMENT_SOURCES.map((s) => s.key).join(', ')}`);
  process.exit(1);
}

const spec = announcementSpecFor(key);
if (!spec) {
  console.error(`Bilinmeyen kaynak: ${key}`);
  process.exit(1);
}

const config = loadConfig();

// The worker refuses this while PAID_WORK_PAUSED is set; so does this. A pass
// run by hand calls the same two models the queue does, and a switch that only
// covers the queue is a switch with a door beside it (2026-09-21).
if (config.PAID_WORK_PAUSED) {
  process.stderr.write('PAID_WORK_PAUSED is set: this pass calls a model, so it will not run. Unset it first.\n');
  process.exit(1);
}
const handles = createDatabase({ ownerUrl: config.DATABASE_URL });
const browserPool = createBrowserPool();

try {
  const result = await runAnnouncementSource(
    {
      db: handles.owner,
      identity: {
        contactEmail: config.CRAWLER_CONTACT_EMAIL,
        infoUrl: config.CRAWLER_INFO_URL,
      },
      anthropicKey: config.ANTHROPIC_API_KEY,
      openaiKey: config.OPENAI_API_KEY,
      summaryModel: config.ANTHROPIC_MODEL_SUMMARY,
      classifyModel: config.OPENAI_MODEL_CLASSIFY,
      minDelayMs: config.CRAWLER_MIN_DELAY_MS,
      dailyBudget: 40,
      workerId: config.WORKER_ID,
      log: (e) => console.error('[log]', JSON.stringify(e)),
      browser: browserPool,
    },
    spec,
    { maxItems },
  );

  const line = '─'.repeat(78);
  console.log(`\n${line}`);
  console.log(`${spec.nameTr} (${spec.key})`);
  console.log(line);
  console.log(
    `${spec.indexes.length} liste · ${result.indexesUnchanged} değişmemiş · ` +
    `${result.listed} kalem · ${result.alreadyKnown} zaten kayıtlı · ${result.outOfHorizon} ufuk dışı · ` +
    `${result.fetched} çekildi · ${result.documentsStored} yeni belge`,
  );
  console.log(`maliyet: $${result.totalCostUsd.toFixed(4)}\n`);

  for (const outcome of result.outcomes) {
    console.log(`■ ${outcome.item.title}`);
    console.log(`  ${outcome.item.url}`);
    console.log(
      `  tarih: ${outcome.item.publishedAt ?? '-'} · sayı: ${outcome.item.officialRef ?? '-'}` +
      (outcome.item.unitTr ? ` · birim: ${outcome.item.unitTr}` : ''),
    );
    console.log(`  → ${outcome.noteTr} (${outcome.summaries} özet, ${outcome.draftIds.length} taslak)`);
  }
} finally {
  await browserPool.close();
  await handles.close();
}
