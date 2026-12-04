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
