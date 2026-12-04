import { createDatabase } from '@mr/db';
import { sql } from 'drizzle-orm';
import {
  CRAWLER_UA,
  crawlDelayMs,
  fetchOnce,
  looksLikeRobots,
  parseRobots,
  pathVerdict,
  type CrawlerIdentity,
} from '@mr/fetcher';
import { loadConfig } from '@mr/core';

/**
 * What each institution actually offers, measured once.
 *
 * The catalogue's `channel` column was seeded from a first impression, and a
 * first impression is not a measurement. This walks the paused sources and asks
 * the three questions that decide which adapter gets written, in the order the
 * politeness contract prefers them: is there a feed, is there a sitemap, and is
 * the announcement list present in the HTML the server sends.
 *
 * It is deliberately a one-off tool rather than part of the running system.
 * Every probe is a request against an institution, and the answer changes about
 * once a year - so it is run by hand, its findings are written into
 * `sources.notes_tr`, and nobody asks the same host again to learn the same
 * thing.
 *
 * Cost: at most four requests per domain, spaced like any other request we make.
 *
 *   npm run probe:channels -w @mr/worker            # every paused source
 *   npm run probe:channels -w @mr/worker -- kvkk spk
 */

/** The gap between two requests to the same host. The politeness floor. */
const MIN_GAP_MS = 5_000;
/** How many different institutions to talk to at once. Per-host stays at 1. */
const DOMAIN_CONCURRENCY = 4;

const REQUEST_TIMEOUT_MS = 20_000;

interface SourceRow extends Record<string, unknown> {
  key: string;
  name_tr: string;
  domain: string;
  channel: string;
  notes_tr: string | null;
}

export interface ChannelFinding {
  key: string;
  domain: string;
  /** What robots.txt says about the site root, and whether a file exists at all. */
  robots: 'allowed' | 'disallowed' | 'absent' | 'unreachable';
  robotsCrawlDelayMs: number | null;
  /** Feeds the page declares in <link rel="alternate">, plus any we guessed right. */
  feeds: string[];
  sitemaps: string[];
  /** Internal links that look like an announcement or decision list. */
  listCandidates: { url: string; label: string }[];
  /**
   * Whether the homepage arrived as an application shell rather than a document.
   * The single most useful signal here: it decides browser versus structured.
   */
  spaShell: boolean;
  /** How much text the server sent, before any script ran. */
  serverTextLength: number;
  homeStatus: number | null;
  notes: string[];

  /**
   * The list page itself, fetched and measured.
   *
   * The answer that actually decides whether a parser can be written. Absent
   * when the homepage named no candidate, or when robots.txt closed the door.
   */
  list?: {
    url: string;
    status: number | null;
    textLength: number;
    dates: number;
    linkedTitles: number;
    repeats: number;
    /** Our verdict on the page, not on the site. */
    rendered: boolean;
  };
}

/* ------------------------------------------------------------------ *
 * HTML reading. Regex rather than a parser on purpose: we are looking
 * for four specific tags in a page we are about to describe, not
 * building a DOM we intend to trust.
 * ------------------------------------------------------------------ */

const FEED_LINK_RE =
  /<link\b[^>]*\brel=["']?alternate["']?[^>]*>/gi;
const HREF_RE = /\bhref=["']([^"']+)["']/i;
const TYPE_RE = /\btype=["']([^"']+)["']/i;
const ANCHOR_RE = /<a\b[^>]*\bhref=["']([^"']+)["'][^>]*>([\s\S]{0,160}?)<\/a>/gi;

/**
 * Words that name a list of new things, in the Turkish these institutions use.
 *
 * `ilke karar` and `kurul karar` earn their place: for KVKK and Rekabet the
 * decisions *are* the publication, and a probe that only looked for "duyuru"
 * would report those two sites as having nothing to read.
 */
const LIST_WORDS = [
  'duyuru',
  'haber',
  'basin',
  'basın',
  'bulten',
  'bülten',
  'karar',
  'ilke',
  'tebli',
  'mevzuat',
  'ilan',
  'genelge',
  'sirkuler',
  'sirküler',
  'yonetmelik',
  'yönetmelik',
];

/**
 * How promising a candidate is, highest first.
 *
 * `mevzuat` ranks last on purpose. It is usually a static index of legislation
 * in force - valuable to read once, but it does not change when something is
 * published, and a change feed that never changes teaches us nothing about when
 * this institution publishes. `duyuru` and `karar` are the pages that move.
 */
const LIST_RANK: readonly string[] = [
  'duyuru', 'karar', 'ilke', 'bulten', 'bülten', 'ilan', 'basin', 'basın',
  'tebli', 'genelge', 'sirküler', 'sirkuler', 'haber', 'yönetmelik', 'yonetmelik', 'mevzuat',
];

function candidateRank(candidate: { url: string; label: string }): number {
  const hay = `${candidate.url} ${candidate.label}`.toLocaleLowerCase('tr');

  let rank = LIST_RANK.length;
  for (let i = 0; i < LIST_RANK.length; i += 1) {
    if (hay.includes(LIST_RANK[i]!)) {
      rank = i;
      break;
    }
  }

  // A detail page is not a list, and homepages link to far more detail pages
  // than list pages. Measured: the first version of this picked
  // `/Detay/Icerik/4-16381/zorunlu-petrol-stoku-hakkinda-duyuru-` for EPDK and a
  // single announcement for TÜRKPATENT, then judged both by the sidebar that
  // happened to be on them.
  //
  // The tell is the slug. `/duyurular` is a list; `/duyurular/bir-seyin-uzun-
  // adi-20102024` is one of its entries. Pushed behind every genuine candidate
  // rather than dropped, because on a site whose list page we never find, a
  // detail page still answers the one question that matters here: does this
  // server render content at all.
  const path = pathOf(candidate.url);
  const segments = path.split('/').filter(Boolean);
  const last = segments.at(-1) ?? '';
  const looksLikeDetail =
    segments.length >= 2 && (last.length > 30 || /\d{6,}/.test(last) || last.split('-').length >= 4);

  return looksLikeDetail ? rank + LIST_RANK.length : rank;
}

function pathOf(url: string): string {
  try {
    return new URL(url).pathname;
  } catch {
    return url;
  }
}

/**
 * Is this page a list of published things?
 *
 * The question the first version of this probe never asked, and the reason it
 * was wrong about eleven sources. It measured homepages, and a homepage being
 * server-rendered says nothing about the list page: measured 2026-09-11, KVKK,
 * SPK, SGK and TCMB all serve a server-rendered homepage, and three of the four
 * serve a server-rendered list. TCMB does not. Only fetching the list page
 * separates them.
 *
 * Three signals together, because each alone has a cheap false positive: dates
 * appear in footers, links appear in menus, and repeated markup appears in every
 * navigation bar ever written.
 */
function listSignals(html: string): { dates: number; linkedTitles: number; repeats: number } {
  const text = textOf(html);
  const dates =
    (text.match(/\b\d{1,2}[./]\d{1,2}[./]\d{4}\b/g) ?? []).length +
    (text.match(/\b\d{1,2}\s+(?:Ocak|Şubat|Mart|Nisan|Mayıs|Haziran|Temmuz|Ağustos|Eylül|Ekim|Kasım|Aralık)\s+\d{4}\b/gi) ?? []).length;

  let linkedTitles = 0;
  ANCHOR_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = ANCHOR_RE.exec(html)) !== null) {
    // A list entry's link text is a sentence. A menu item's is one or two words.
    if (textOf(match[2] ?? '').length >= 30) linkedTitles += 1;
  }

  // The same class name used many times over is what a rendered list looks like.
  const classes = new Map<string, number>();
  for (const m of html.matchAll(/class="([^"]{4,60})"/g)) {
    const key = m[1]!.trim();
    classes.set(key, (classes.get(key) ?? 0) + 1);
  }
  const repeats = Math.max(0, ...classes.values());

  return { dates, linkedTitles, repeats };
}

function textOf(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function declaredFeeds(html: string, base: string): string[] {
  const found: string[] = [];
  for (const tag of html.match(FEED_LINK_RE) ?? []) {
    const type = TYPE_RE.exec(tag)?.[1]?.toLowerCase() ?? '';
    if (!type.includes('rss') && !type.includes('atom')) continue;
    const href = HREF_RE.exec(tag)?.[1];
    if (href) found.push(absolute(href, base));
  }
  return [...new Set(found)];
}

function listCandidates(html: string, base: string): { url: string; label: string }[] {
  const seen = new Map<string, string>();
  let match: RegExpExecArray | null;
  ANCHOR_RE.lastIndex = 0;
  while ((match = ANCHOR_RE.exec(html)) !== null) {
    const href = match[1];
    const label = textOf(match[2] ?? '').slice(0, 60);
    if (!href || href.startsWith('#') || href.startsWith('mailto:') || href.startsWith('javascript:')) {
      continue;
    }
    const hay = `${href} ${label}`.toLocaleLowerCase('tr');
    if (!LIST_WORDS.some((word) => hay.includes(word))) continue;

    const url = absolute(href, base);
    // Same institution only. An outbound link to the Gazette is not this
    // source's list, and following it would probe the wrong host.
    if (!sameSite(url, base)) continue;
    if (!seen.has(url)) seen.set(url, label || '(etiketsiz)');
  }
  return [...seen].slice(0, 12).map(([url, label]) => ({ url, label }));
}

function absolute(href: string, base: string): string {
  try {
    return new URL(href, base).toString();
  } catch {
    return href;
  }
}

function sameSite(url: string, base: string): boolean {
  try {
    return registrable(new URL(url).hostname) === registrable(new URL(base).hostname);
  } catch {
    return false;
  }
}

/** Enough of a registrable-domain rule for `*.gov.tr` and `*.org.tr`. */
function registrable(hostname: string): string {
  const parts = hostname.split('.');
  const tail = parts.slice(-3).join('.');
  return /\.(gov|org|com|net)\.tr$/.test(tail) ? parts.slice(-3).join('.') : parts.slice(-2).join('.');
}

/**
 * Did the server send a document, or the wrapper around one?
 *
 * Three signs, any of which is enough. A Next.js or Angular shell announces
 * itself; a page with almost no text and almost no links is one whatever
 * framework built it.
 */
function looksLikeShell(html: string, text: string, anchors: number): boolean {
  if (/__NEXT_DATA__|ng-version=|<app-root|id=["']root["']\s*>\s*<\/div>/i.test(html)) return true;
  if (/javascript\s*(gerekli|required)|enable\s+javascript/i.test(text)) return true;
  return text.length < 1_200 && anchors < 12;
}

/* ------------------------------------------------------------------ *
 * The probe itself
 * ------------------------------------------------------------------ */

async function probe(source: SourceRow, identity: CrawlerIdentity): Promise<ChannelFinding> {
  const base = `https://${source.domain}/`;
  const finding: ChannelFinding = {
    key: source.key,
    domain: source.domain,
    robots: 'unreachable',
    robotsCrawlDelayMs: null,
    feeds: [],
    sitemaps: [],
    listCandidates: [],
    spaShell: false,
    serverTextLength: 0,
    homeStatus: null,
    notes: [],
  };

  // 1. robots.txt, first and always. A disallowed root stops the probe here:
  //    asking the next question would itself be the thing robots.txt forbids.
  const robots = await fetchOnce(`${base}robots.txt`, { identity, timeoutMs: REQUEST_TIMEOUT_MS });
  if (robots.ok && robots.body) {
    const body = new TextDecoder('utf-8').decode(robots.body);
    if (looksLikeRobots(body, robots.contentType)) {
      const file = parseRobots(body);
      finding.robots = pathVerdict(file, '/', CRAWLER_UA);
      finding.robotsCrawlDelayMs = crawlDelayMs(file, CRAWLER_UA);
      if (file.sitemaps.length > 0) finding.sitemaps.push(...file.sitemaps);
    } else {
      // 200 with HTML in it. Measured on kvkk.gov.tr and rekabet.gov.tr: the
      // server answers /robots.txt with its own homepage. Parsing that as
      // robots yields "no rules", which is indistinguishable from a real
      // permissive file - so it is recorded as absent, which is not permission.
      finding.robots = 'absent';
      finding.notes.push('robots.txt yerine HTML döndü — dosya yok sayıldı');
    }
  } else if (robots.status === 404) {
    finding.robots = 'absent';
  } else {
    finding.notes.push(`robots.txt alınamadı (${robots.status ?? robots.failureKind})`);
  }

  if (finding.robots === 'disallowed') {
    finding.notes.push('Kök dizin robots.txt ile kapalı — daha ileri gidilmedi.');
    return finding;
  }

  await sleep(MIN_GAP_MS);

  // 2. The homepage, which answers the shell question and usually names the
  //    feed and the list page in the same breath.
  const home = await fetchOnce(base, { identity, timeoutMs: REQUEST_TIMEOUT_MS });
  finding.homeStatus = home.status ?? null;
  if (!home.ok || !home.body) {
    finding.notes.push(`ana sayfa alınamadı (${home.status ?? home.failureKind})`);
    return finding;
  }

  const html = new TextDecoder('utf-8').decode(home.body);
  const text = textOf(html);
  const anchors = (html.match(/<a\b/gi) ?? []).length;

  finding.serverTextLength = text.length;
  finding.spaShell = looksLikeShell(html, text, anchors);
  finding.feeds = declaredFeeds(html, home.finalUrl || base);
  finding.listCandidates = listCandidates(html, home.finalUrl || base);

  // 3. A sitemap, only when robots.txt did not already name one. An institution
  //    that publishes `<lastmod>` has given us a change feed without meaning to.
  if (finding.sitemaps.length === 0) {
    await sleep(MIN_GAP_MS);
    const map = await fetchOnce(`${base}sitemap.xml`, { identity, timeoutMs: REQUEST_TIMEOUT_MS });
    if (map.ok && map.body) {
      const body = new TextDecoder('utf-8').decode(map.body).slice(0, 4_000);
      if (/<urlset|<sitemapindex/i.test(body)) {
        finding.sitemaps.push(`${base}sitemap.xml`);
        if (/<lastmod/i.test(body)) finding.notes.push('sitemap lastmod taşıyor — değişiklik akışı olarak kullanılabilir');
      } else {
        finding.notes.push('sitemap.xml XML değil');
      }
    }
  }

  // 4. The list page. The step whose absence made the first run of this tool
  //    wrong about eleven sources.
  const best = [...finding.listCandidates].sort((a, b) => candidateRank(a) - candidateRank(b))[0];
  if (best) {
    await sleep(MIN_GAP_MS);
    const listPage = await fetchOnce(best.url, { identity, timeoutMs: REQUEST_TIMEOUT_MS });
    if (listPage.ok && listPage.body) {
      const listHtml = new TextDecoder('utf-8').decode(listPage.body);
      const signals = listSignals(listHtml);
      finding.list = {
        url: best.url,
        status: listPage.status ?? null,
        textLength: textOf(listHtml).length,
        ...signals,
        // Two of the three signals, and never on text alone. A page with eight
        // linked sentences and six dates is a list; a page with a repeated
        // class and nothing else is a navigation bar.
        rendered:
          [signals.dates >= 3, signals.linkedTitles >= 5, signals.repeats >= 5].filter(Boolean)
            .length >= 2,
      };
    } else {
      finding.list = {
        url: best.url,
        status: listPage.status ?? null,
        textLength: 0, dates: 0, linkedTitles: 0, repeats: 0, rendered: false,
      };
      finding.notes.push(`liste sayfası alınamadı (${listPage.status ?? listPage.failureKind})`);
    }
  }

  return finding;
}

/* ------------------------------------------------------------------ *
 * Verdict
 * ------------------------------------------------------------------ */

export type Channel = 'structured' | 'browser';

export function verdictFor(finding: ChannelFinding): { channel: Channel; whyTr: string } {
  if (finding.robots === 'disallowed') {
    return { channel: 'browser', whyTr: 'robots.txt kapalı — kaynak açılmamalı, önce kuruma yazılmalı' };
  }
  if (finding.feeds.length > 0) {
    return { channel: 'structured', whyTr: `RSS/Atom var: ${finding.feeds[0]}` };
  }
  // The list page outranks everything below it, because it is the only thing
  // here that was measured on the page a parser would actually read.
  if (finding.list?.rendered) {
    return {
      channel: 'structured',
      whyTr:
        `Liste sayfası sunucu basımı: ${finding.list.url} ` +
        `(${finding.list.dates} tarih, ${finding.list.linkedTitles} başlık bağlantısı)`,
    };
  }
  if (finding.list && !finding.list.rendered) {
    return {
      channel: 'browser',
      whyTr:
        `Ana sayfa sunucu basımı olabilir ama LİSTE sayfası değil: ${finding.list.url} ` +
        `(${finding.list.dates} tarih, ${finding.list.linkedTitles} başlık bağlantısı) — tarayıcı gerekir`,
    };
  }
  if (finding.sitemaps.length > 0 && finding.spaShell) {
    return {
      channel: 'structured',
      whyTr: `Sayfa JS kabuğu ama sitemap var: ${finding.sitemaps[0]} — liste oradan okunur`,
    };
  }
  if (finding.spaShell) {
    return { channel: 'browser', whyTr: 'Sunucu yalnızca uygulama kabuğu gönderiyor; liste yükleme sonrası geliyor' };
  }
  if (finding.listCandidates.length > 0) {
    return {
      channel: 'structured',
      whyTr: `Liste sunucu tarafında basılıyor; aday sayfa: ${finding.listCandidates[0]?.url ?? ''}`,
    };
  }
  return { channel: 'browser', whyTr: 'Ana sayfada liste bağlantısı bulunamadı; liste sayfası elle belirlenmeli' };
}

/* ------------------------------------------------------------------ */

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function main(): Promise<void> {
  const wanted = process.argv.slice(2).filter((arg) => !arg.startsWith('-'));
  const write = process.argv.includes('--write');

  const config = loadConfig();
  const handles = createDatabase({ ownerUrl: config.DATABASE_URL });
  const db = handles.owner;

  const rows = await db.execute<SourceRow>(sql`
    select key, name_tr, domain, channel, notes_tr
    from sources
    where status = 'paused'
    order by key
  `);
  const targets = wanted.length > 0 ? rows.filter((r: SourceRow) => wanted.includes(r.key)) : rows;

  if (targets.length === 0) {
    console.log('Eşleşen duraklatılmış kaynak yok.');
    return;
  }

  const identity: CrawlerIdentity = {
    contactEmail: config.CRAWLER_CONTACT_EMAIL,
    infoUrl: config.CRAWLER_INFO_URL,
  };

  console.log(`${targets.length} kaynak yoklanıyor (host başına ${MIN_GAP_MS / 1000} sn aralık)\n`);

  const findings: ChannelFinding[] = [];
  const queue = [...targets];
  await Promise.all(
    Array.from({ length: Math.min(DOMAIN_CONCURRENCY, queue.length) }, async () => {
      for (let next = queue.shift(); next; next = queue.shift()) {
        try {
          findings.push(await probe(next, identity));
        } catch (error) {
          findings.push({
            key: next.key,
            domain: next.domain,
            robots: 'unreachable',
            robotsCrawlDelayMs: null,
            feeds: [],
            sitemaps: [],
            listCandidates: [],
            spaShell: false,
            serverTextLength: 0,
            homeStatus: null,
            notes: [`yoklama hatası: ${String(error)}`],
          });
        }
      }
    }),
  );

  findings.sort((a, b) => a.key.localeCompare(b.key, 'tr'));

  for (const finding of findings) {
    const verdict = verdictFor(finding);
    console.log(`── ${finding.key} (${finding.domain})`);
    console.log(`   robots: ${finding.robots}${finding.robotsCrawlDelayMs ? ` · crawl-delay ${finding.robotsCrawlDelayMs}ms` : ''}`);
    console.log(`   ana sayfa: ${finding.homeStatus ?? '-'} · ${finding.serverTextLength} karakter metin · ${finding.spaShell ? 'JS KABUĞU' : 'sunucu basımı'}`);
    if (finding.feeds.length) console.log(`   feed: ${finding.feeds.join(', ')}`);
    if (finding.sitemaps.length) console.log(`   sitemap: ${finding.sitemaps.join(', ')}`);
    if (finding.list) {
      console.log(
        `   LİSTE ${finding.list.rendered ? '✓ sunucu basımı' : '✗ sayfada liste yok'}: ` +
        `${finding.list.url}`,
      );
      console.log(
        `         ${finding.list.status} · ${finding.list.textLength} karakter · ` +
        `${finding.list.dates} tarih · ${finding.list.linkedTitles} başlık · ` +
        `${finding.list.repeats} tekrarlı sınıf`,
      );
    }
    for (const candidate of finding.listCandidates.slice(0, 5)) {
      console.log(`   aday: ${candidate.url}  [${candidate.label}]`);
    }
    for (const note of finding.notes) console.log(`   not: ${note}`);
    console.log(`   ▸ ${verdict.channel.toUpperCase()} — ${verdict.whyTr}\n`);

    if (write) {
      await db.execute(sql`
        update sources
           set channel = ${verdict.channel}::source_channel,
               notes_tr = coalesce(notes_tr, '') || ${` YOKLANDI ${new Date().toISOString().slice(0, 10)}: ${verdict.whyTr}.`},
               updated_at = now()
         where key = ${finding.key}
      `);
    }
  }

  const structured = findings.filter((f) => verdictFor(f).channel === 'structured').length;
  console.log(`Özet: ${structured} yapısal, ${findings.length - structured} tarayıcı gerektiriyor.`);
  console.log(write ? 'Bulgular sources tablosuna yazıldı.' : 'Yazmak için --write ekleyin.');
  // Without this the pool keeps the event loop alive, the process never exits,
  // and nothing above is ever flushed to a piped stdout - a probe that ran
  // perfectly and reported nothing.
  await handles.close();
}

await main();
