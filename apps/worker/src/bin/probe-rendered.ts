import { loadConfig } from '@mr/core';
import { createBrowserPool } from '@mr/fetcher';

/**
 * What a list page looks like once its scripts have run.
 *
 * The structural probe (`probe:channels`) answers "is the list in the HTML the
 * server sends". For the sources where the answer was no, this answers the next
 * question: is it there after rendering, what selector proves it arrived, and -
 * the one that decides whether the browser channel is affordable at all - how
 * many requests one page load really makes.
 *
 * A one-off tool like the other probe, and for the same reason: every render is
 * several requests against an institution, and the answer changes about once a
 * year.
 *
 *   npm run probe:rendered -w @mr/worker -- https://tcmb.gov.tr/...
 */

const urls = process.argv.slice(2).filter((arg) => !arg.startsWith('-'));
if (urls.length === 0) {
  console.error('En az bir URL gerekli.');
  process.exit(1);
}

const config = loadConfig();
const pool = createBrowserPool();

/** The gap between two page loads against the same host. The politeness floor. */
const MIN_GAP_MS = 5_000;

try {
  for (const [index, url] of urls.entries()) {
    if (index > 0) await new Promise((r) => setTimeout(r, MIN_GAP_MS));

    const rendered = await pool.render(url, {
      identity: {
        contactEmail: config.CRAWLER_CONTACT_EMAIL,
        infoUrl: config.CRAWLER_INFO_URL,
      },
      timeoutMs: 45_000,
      settleMs: 1_500,
    });

    console.log(`\n── ${url}`);
    console.log(
      `   ${rendered.ok ? 'OK' : 'HATA'} ${rendered.status ?? rendered.failureKind} · ` +
        `${rendered.durationMs} ms · ${rendered.requestCount} alt istek`,
    );
    if (!rendered.html) continue;

    const html = rendered.html;
    const text = html
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<[^>]+>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();

    const dates =
      (text.match(/\b\d{1,2}[./]\d{1,2}[./]\d{4}\b/g) ?? []).length +
      (text.match(
        /\b\d{1,2}\s+(?:Ocak|Şubat|Mart|Nisan|Mayıs|Haziran|Temmuz|Ağustos|Eylül|Ekim|Kasım|Aralık)\s+\d{4}\b/gi,
      ) ?? []).length;

    console.log(`   ${html.length} bayt DOM · ${text.length} karakter metin · ${dates} tarih`);

    // The repeated container is almost always the list, and its class is the
    // selector worth waiting for.
    const classes = new Map<string, number>();
    for (const m of html.matchAll(/class="([^"]{4,70})"/g)) {
      const key = m[1]!.trim();
      classes.set(key, (classes.get(key) ?? 0) + 1);
    }
    const repeated = [...classes].filter(([, n]) => n >= 4).sort((a, b) => b[1] - a[1]).slice(0, 6);
    for (const [cls, n] of repeated) console.log(`   ${String(n).padStart(3)}×  class="${cls}"`);

    // Links whose text is long enough to be a headline rather than a menu item.
    const titles: string[] = [];
    for (const m of html.matchAll(/<a\b[^>]*href="([^"]+)"[^>]*>([\s\S]{0,200}?)<\/a>/gi)) {
      const label = (m[2] ?? '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
      if (label.length >= 30) titles.push(`${label.slice(0, 70)}  →  ${m[1]}`);
    }
    console.log(`   ${titles.length} başlık bağlantısı`);
    for (const t of titles.slice(0, 6)) console.log(`     ${t}`);
  }
} finally {
  await pool.close();
}
