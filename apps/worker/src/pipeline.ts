import { sql } from 'drizzle-orm';
import {
  aiSpendState,
  cachedRobots,
  createDraftAndQueueTargeting,
  orgsSubscribedTo,
  raiseAlert,
  recordLegislationUpdates,
  resolveAlerts,
  storeRobots,
  type Database,
} from '@mr/db';
import { contentHash, jitter, publicationWindowSchema, type PublicationWindow } from '@mr/core';
import { noteSpend } from './spend.js';
import {
  bumpUseCount,
  findCachedSummaries,
  findDocumentByText,
  findDocumentByUrl,
  persistSummary,
  upsertDocument,
  upsertTags,
} from './persist.js';
import {
  CRAWLER_UA,
  crawlDelayMs,
  decideAlert,
  domainOf,
  type BrowserPool,
  fetchOnce,
  looksLikeRobots,
  parseRobots,
  pathVerdict,
  robotsPath,
  type CrawlerIdentity,
  type FailureKind,
  type FetchOutcome,
} from '@mr/fetcher';
import {
  classicIndexDate,
  classicIndexUrl,
  decodeDocument,
  extractItem,
  extractPdf,
  fihristUrl,
  readableText,
  isClassicIndexUrl,
  looksExtracted,
  looksLikeClassicIndex,
  looksLikeFihrist,
  looksLikeGuncellenenler,
  parseClassicIndex,
  parseFihrist,
  parseGuncellenenler,
  relevantItems,
  type Fihrist,
  type FihristItem,
} from '@mr/sources';
import {
  createOpenAiClassifier,
  shouldDrop,
  summaryLensesFor,
  needsHumanTriage,
  summarise,
  createAnthropic,
  estimateCostUsd,
  estimateClassifyCostUsd,
  transcribePdf,
  type Classification,
  type SummaryStyle,
  type TokenUsage,
} from '@mr/ai';

/**
 * The Resmî Gazete pipeline, end to end.
 *
 * Fetch the day's index, take the items that are structurally relevant, read
 * each one, classify it, and summarise the ones that concern somebody. Each step
 * is the same code the queue handlers call; this module just runs them in
 * sequence so a whole day can be exercised in one go.
 */

const RG_BASE = 'https://www.resmigazete.gov.tr';
const MEVZUAT_HOME = 'https://www.mevzuat.gov.tr/';

/**
 * Bumped whenever the summarisation prompt changes in a way that would produce
 * different output. Part of the summary cache key, so a prompt change produces
 * new summaries instead of silently mixing two generations of wording.
 */
export const PROMPT_VERSION = 'v1';

export interface PipelineDeps {
  db: Database;
  identity: CrawlerIdentity;
  anthropicKey: string;
  openaiKey: string;
  summaryModel: string;
  classifyModel: string;
  minDelayMs: number;
  dailyBudget: number;
  workerId: string;
  log: (event: Record<string, unknown>) => void;
  /**
   * Read without writing: useful for trying a prompt change against a real day
   * without filling the database with throwaway rows.
   *
   * This replaced `persistForOrgId`, a single firm id from when exactly one firm
   * was imagined. It conflated two unrelated questions - whether to store the
   * shared document and its summaries, which is global and has nothing to do
   * with any firm, and which firms get a draft, which is now every firm
   * subscribed to the source. With two firms the second would have received
   * nothing, silently.
   */
  dryRun?: boolean | undefined;
  /**
   * Injected in tests. Tests never reach a live site (CLAUDE.md), and the
   * politeness gate is the part that most needs exercising: whether a robots
   * exclusion is honoured cannot be asserted against a real institution without
   * asking one to forbid us.
   */
  fetchImpl?: typeof fetch | undefined;
  /**
   * The headless browser, for the sources whose list only exists after scripts
   * run. Absent means the browser channel is unavailable, and a source that
   * needs it fails loudly rather than silently falling back to a plain fetch
   * that would return an empty shell and look like a broken parser.
   */
  browser?: BrowserPool | undefined;
}

/**
 * Why a polite fetch produced nothing. The caller needs the distinction: a
 * refused lease is "not now", a failed fetch is "this route is unwell", and an
 * empty parse is "we were served something that is not the page we asked for".
 */
export type PoliteFailure = 'politeness' | 'fetch' | 'empty_parse' | 'robots_excluded';

/**
 * What robots.txt says about this URL.
 *
 * The contract has always said the file is respected where it exists and that
 * its absence is not permission. Both halves were written down and neither was
 * implemented: the `robots_cache` table existed, `robots_excluded` existed as a
 * failure kind, and nothing had ever fetched or parsed a robots file. This is
 * the missing half - and it lives inside politeFetch, before the lease, so no
 * call site can reach the network without passing it.
 *
 * The robots request itself does not take a lease and is not budgeted. It is one
 * cheap request a day per domain, made precisely so that the rest of the day's
 * requests are ones the institution has agreed to; charging it against the
 * budget would mean a domain could exhaust its allowance asking permission.
 */
async function robotsVerdictFor(
  deps: PipelineDeps,
  url: string,
  domain: string,
  sourceId: string | null,
  crawlRunId: string | null,
): Promise<{
  allowed: boolean;
  source: 'cache' | 'fetched';
  state: 'present' | 'absent';
  /** The file's `Crawl-delay` for us, in milliseconds; null when it sets none. */
  crawlDelayMs: number | null;
}> {
  // robots.txt belongs to the host the request goes to, not to the politeness
  // bucket. RFC 9309 scopes a robots file to scheme, host and port, and the two
  // were conflated here: `domain` has `www.` stripped because that is the right
  // key for the daily budget, and the file was fetched from that stripped name.
  //
  // Measured 2026-09-13 on BDDK: `bddk.org.tr` has no DNS record at all and
  // `www.bddk.org.tr` serves the site. Every robots check for BDDK would have
  // failed to connect and been recorded as "absent" - a verdict about a host we
  // never reached. The bucket stays keyed by domain; the file is read, and
  // cached, per host.
  const origin = new URL(url).origin;
  const host = new URL(url).host;
  let state = await cachedRobots(deps.db, host);
  let from: 'cache' | 'fetched' = 'cache';

  if (state.kind === 'unknown') {
    from = 'fetched';
    const robotsUrl = `${origin}/robots.txt`;
    const outcome = await fetchOnce(robotsUrl, {
      identity: deps.identity,
      timeoutMs: 15_000,
      ...(deps.fetchImpl ? { fetchImpl: deps.fetchImpl } : {}),
    });

    // A body is only a robots file if it says so. Measured 2026-09-09:
    // kvkk.gov.tr answers /robots.txt with 200 and its own home page, and
    // rekabet.gov.tr with 200 and an HTML error page. Parsed as robots, both
    // yield no rules - indistinguishable from a file permitting everything - and
    // we would have recorded a permission nobody granted.
    const body =
      outcome.ok && outcome.body ? new TextDecoder('utf-8').decode(outcome.body) : null;
    const real = body !== null && looksLikeRobots(body, outcome.contentType);

    // Recorded like every other request, because that is the rule and because
    // this one is a request to the institution like any other. It is exempt from
    // the lease and the daily budget - a domain must not be able to spend its
    // allowance asking permission - but exempting it from the log as well would
    // leave a gap in the answer to "what did you do on our site", which is the
    // one question the log exists to answer.
    //
    // `empty_parse` for a 200 that was not a robots file: the status said yes and
    // the content was something else, which is exactly what that kind means.
    await deps.db.execute(sql`
      insert into fetch_attempts
        (crawl_run_id, source_id, domain, url, plan, strategy, http_status,
         failure_kind, duration_ms, response_bytes, identity_headers_sent, retry_after_ms)
      values (
        ${crawlRunId}::uuid, ${sourceId}::uuid, ${domain}, ${robotsUrl}, ${'a'}::fallback_plan,
        ${'structured'}, ${outcome.status ?? null},
        ${
          outcome.failureKind ?? (outcome.ok && !real ? 'empty_parse' : null)
        }::fetch_failure_kind,
        ${outcome.durationMs}, ${outcome.body?.byteLength ?? null}, true,
        ${outcome.retryAfterMs ?? null}
      )
    `);

    // A failed request is stored as absence too, with the same day's life. The
    // alternative - retrying every pass - would hammer a host that is already
    // unwell with a request it cannot answer.
    await storeRobots(deps.db, host, real ? body : null);
    state = real
      ? { kind: 'present', body: body as string, fetchedAt: new Date() }
      : { kind: 'absent', fetchedAt: new Date() };

    deps.log({
      event: 'robots_fetched',
      domain,
      status: outcome.status,
      // The distinction that matters, and the one the log has to make explicit:
      // "absent" is not "allows everything".
      result: real ? 'present' : 'absent',
      bytes: outcome.body?.byteLength ?? 0,
    });
  }

  if (state.kind === 'absent') {
    // Absence is not permission. It is silence, and what fills the silence is our
    // own contract: one request at a time, five seconds apart, inside a learned
    // window, under a daily ceiling, with a kill switch. Every one of those still
    // applies below.
    return { allowed: true, source: from, state: 'absent', crawlDelayMs: null };
  }

  const file = parseRobots(state.body);
  return {
    allowed: pathVerdict(file, robotsPath(url), CRAWLER_UA) === 'allowed',
    source: from,
    state: 'present',
    crawlDelayMs: crawlDelayMs(file, CRAWLER_UA),
  };
}

/**
 * The gap to leave after this request before the next one to the same domain.
 *
 * Our own floor, or the institution's `Crawl-delay` when it asks for more - the
 * file was parsed for that line from the start and nothing obeyed it until
 * 2026-10-09, so a site asking for ten seconds got five. Then up to half again
 * at random: the contract has always said "five seconds plus jitter", and a
 * request that lands every 5.0 seconds is the most machine-like rhythm there is
 * - exactly the pattern a rate rule is written to catch.
 */
export function politeGapMs(minDelayMs: number, robotsDelayMs: number | null, random: () => number = Math.random): number {
  const floor = Math.max(minDelayMs, robotsDelayMs ?? 0);
  return floor + jitter(Math.floor(floor / 2), random);
}

/** How to ask, when a GET is not how the institution publishes. */
export interface FetchRequest {
  method: 'GET' | 'POST';
  body?: string;
  contentType?: string;
  /** The institution's own API headers. Identity headers are refused by the fetcher. */
  headers?: Record<string, string>;
}

export type PoliteResult<T> =
  | { ok: true; value: T }
  | { ok: false; reason: PoliteFailure; kind?: FailureKind | undefined };

/**
 * The result of checking an index page, which has a third outcome the others
 * do not: nothing has changed since last time.
 *
 * Worth its own variant rather than an empty parse result, because "unchanged"
 * is the answer we want most often and the one that costs the institution least.
 * A caller that cannot tell it apart from "no items today" has to re-parse and
 * re-query on every poll to find out, which throws away the entire saving.
 */
export type PoliteIndexResult<T> =
  | { ok: true; unchanged: true }
  | { ok: true; unchanged: false; value: T }
  /**
   * `kind` is what the host answered, when it answered: a 404 or a 500 says a
   * page is broken, a 403 or a 429 that we are not welcome - and only the
   * first may be tried another way (see `planBReason`).
   */
  | { ok: false; reason: PoliteFailure; kind?: FailureKind | undefined };

/** A summary variant available for a document, with the id it was stored under. */
export interface StoredSummary {
  id: string;
  style: string;
  audience: string;
}

/**
 * Which stored variant a firm's draft points at.
 *
 * The firm's chosen style when we have it. When we do not - the style failed its
 * citation check today, or the firm picked one this source never produces - the
 * firm still hears that the instrument exists, in another voice. Silence would be
 * the worse answer by a distance: a missed regulation is the failure the product
 * exists to prevent, and a lawyer cannot notice one that was never mentioned.
 */
export function chooseSummary(
  available: readonly StoredSummary[],
  preferredStyle: string | null,
): StoredSummary | null {
  if (available.length === 0) return null;
  return available.find((s) => s.style === preferredStyle) ?? available[0] ?? null;
}

/**
 * Give every subscribing firm its draft of this document.
 *
 * One draft per firm, in the style that firm reads this source in. This is the
 * organisation-level fan-out that `persistForOrgId` stood in for: the pipeline
 * used to create drafts for a single hardcoded firm, so a second firm would have
 * received nothing at all and nothing would have said so.
 *
 * The summaries themselves are global and cached (CLAUDE.md: AI cost is
 * O(documents), never O(documents x tenants)). What is per-firm is which variant
 * their draft points at, and that costs nothing - the variants already exist.
 *
 * Written once and called from both the cache-hit path and the fresh-summary
 * path, because those are the two places that would otherwise drift apart, and
 * the way they would drift is one of them quietly serving one firm.
 */
export async function fanOutToSubscribers(
  deps: PipelineDeps,
  sourceId: string,
  documentId: string,
  available: readonly StoredSummary[],
): Promise<string[]> {
  if (available.length === 0) return [];

  const orgs = await orgsSubscribedTo(deps.db, sourceId);
  const draftIds: string[] = [];

  for (const org of orgs) {
    const chosen = chooseSummary(available, org.preferredStyle);
    if (!chosen) continue;

    const draft = await createDraftAndQueueTargeting(deps.db, {
      orgId: org.orgId,
      documentId,
      summaryId: chosen.id,
    });
    draftIds.push(draft.id);
  }

  if (orgs.length === 0) {
    // Not an error: before the first firm signs up this is every document, and
    // the work is not wasted - the document and its summaries are stored, so the
    // first firm to arrive reads them without paying for the model again.
    deps.log({ event: 'no_subscribers', sourceId, documentId });
  }

  return draftIds;
}

/**
 * Take the politeness lease, run one request, parse it, release the lease with
 * the *real* outcome.
 *
 * The lease and the audit row are written in the same transaction as the fetch
 * decision, which is what makes "we never fetched without recording it" a
 * property of the system rather than a promise.
 *
 * `parse` is a required parameter rather than something the caller does
 * afterwards, and that is the point. HTTP 200 is not evidence that we got the
 * page we asked for: a WAF interstitial, a maintenance notice and a login wall
 * all return 200 and all extract to nothing. Releasing the lease on the HTTP
 * status alone means a blocked crawler records success and keeps hammering the
 * host that is blocking it. Making parsing part of the fetch means the circuit
 * breaker sees what actually happened, and it cannot be forgotten at a call site.
 */
async function runFetch<T>(
  deps: PipelineDeps,
  url: string,
  sourceId: string | null,
  crawlRunId: string | null,
  /** May be async: reading a PDF is. */
  parse: (body: Uint8Array) => T | null | Promise<T | null>,
  plan: 'a' | 'b' | 'c' | 'd' | 'e' = 'a',
  /**
   * Send the validators this URL gave us last time, and report `unchanged` when
   * the server says nothing has moved.
   *
   * Only for index pages. A document is fetched once, so a conditional request
   * for one would spend a round trip proving something we already knew.
   */
  conditional = false,
  /**
   * How to get the page. `browser` is the last resort and takes the same lease,
   * the same budget and the same robots verdict as everything else - the whole
   * point of putting it here rather than beside this function.
   */
  strategy: 'structured' | 'browser' = 'structured',
  /** What proves the list arrived, for the browser channel. Ignored otherwise. */
  browserWait?: { selector?: string; settleMs?: number } | undefined,
  /**
   * A POST, for institutions whose public data is the answer to a search rather
   * than a page. Same lease, same budget, same robots verdict: the method does
   * not change what a request costs the institution.
   */
  request?: FetchRequest | undefined,
  /**
   * Read the page in full even if it has not changed.
   *
   * For an index the last pass left items on (`index_fingerprints.unread_items`).
   * An unchanged hash says the institution published nothing new; it does not
   * say we have read what it published before, and treating the two as the same
   * is how the items after a pass's cap used to wait for ever. The validators
   * are not sent - a 304 carries no body to read the items from - but the check
   * is still recorded as the same or changed, so the silence detector sees the
   * page as it really is.
   */
  force = false,
): Promise<PoliteIndexResult<T>> {
  const domain = domainOf(url);

  // Nothing between 00:00 and 06:00 Istanbul - robots.txt included, which is the
  // one request made before the lease. The lease refuses those hours too
  // (20260919160000); asking here as well means the night passes without so
  // much as a robots check. The rule is defined once, in SQL, and read here
  // rather than re-derived from a clock in TypeScript.
  const quiet = await deps.db.execute<{ quiet: boolean }>(sql`select app.is_quiet_hour() as quiet`);
  if (quiet[0]?.quiet === true) {
    deps.log({ event: 'quiet_hours', url, domain });
    return { ok: false, reason: 'politeness' };
  }

  // Before the lease, because a request robots.txt forbids should not consume a
  // slot in the day's budget, and should not be delayed by the politeness gap
  // before being refused. It should simply not happen.
  const robots = await robotsVerdictFor(deps, url, domain, sourceId, crawlRunId);
  if (!robots.allowed) {
    deps.log({ event: 'robots_excluded', url, domain });

    // An alert, not just a log line. Every other refusal in this function heals
    // by itself; this one does not. An institution that adds a Disallow covering
    // a path we read daily has told us to stop, and from here the source simply
    // goes quiet - no error, no empty inbox anybody notices, just a product that
    // has stopped saying the law changed. Somebody has to read the new file and
    // decide whether another route is offered or the source is over.
    //
    // Deduplicated by domain: one alert while the exclusion stands, not one per
    // item on every pass.
    //
    // Through the typed helper. The raw call this replaced cast 'warning' to
    // alert_severity, whose values are p1 to p3, so the one refusal that never
    // heals by itself threw instead of raising anything (found 2026-09-14).
    await raiseAlert(deps.db, {
      dedupeKey: `robots:${domain}`,
      severity: 'p2',
      messageTr:
        `${domain} robots.txt dosyası taradığımız bir yolu kapatmış: ${url}. ` +
        'İstek yapılmadı. Kurumun dosyasını okuyup başka bir yol sunulup ' +
        'sunulmadığına bakılmalı; aksi hâlde bu kaynak sessizce durur.',
      sourceId,
    });
    // Recorded like any other attempt: the answer to "what did you do on our
    // site" has to include the things we decided not to do.
    await deps.db.execute(sql`
      insert into fetch_attempts
        (crawl_run_id, source_id, domain, url, plan, strategy, http_status,
         failure_kind, duration_ms, identity_headers_sent)
      values (
        ${crawlRunId}::uuid, ${sourceId}::uuid, ${domain}, ${url}, ${plan}::fallback_plan,
        ${'structured'}, null, ${'robots_excluded'}::fetch_failure_kind, 0, true
      )
    `);
    return { ok: false, reason: 'robots_excluded' };
  }

  // A refused lease usually means "not yet", not "never": the minimum delay
  // between requests to this domain has not elapsed. Waiting is the whole point,
  // so wait for it rather than abandoning the document. A budget that is
  // genuinely exhausted, or an open circuit, will still be refused after these
  // attempts and the caller gives up - which is also correct.
  const maxAttempts = 4;
  let claimed = false;
  const gapMs = politeGapMs(deps.minDelayMs, robots.crawlDelayMs);

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    // The budget is the domain's, not this source's. Two sources on one host
    // share a bucket, and passing a per-source figure let each of them believe it
    // had a full allowance - quietly doubling the ceiling for exactly the hosts
    // there is most reason to be careful with. `least` keeps whichever of the
    // configured and the catalogued limit is stricter.
    const rows = await deps.db.execute<{ ok: boolean }>(sql`
      select app.acquire_domain_lease(
        ${domain}, ${deps.workerId},
        ${`${gapMs} milliseconds`}::interval,
        least(app.domain_daily_budget(${domain}), ${deps.dailyBudget})
      ) as ok
    `);
    if (rows[0]?.ok) {
      claimed = true;
      break;
    }
    if (attempt < maxAttempts) {
      // Sleep the full politeness delay, plus a little, so the next attempt is
      // past `next_allowed_at` rather than racing it. Capped: a long Crawl-delay
      // is waited out by the next pass, not by a worker asleep on one item.
      await sleep(Math.min(Math.max(deps.minDelayMs, robots.crawlDelayMs ?? 0), 30_000) + 250);
    }
  }

  if (!claimed) {
    deps.log({ event: 'politeness_refused', domain, url, attempts: maxAttempts });
    return { ok: false, reason: 'politeness' };
  }

  // What the server told us last time. Sent back verbatim: normalising a weak
  // validator into a strong one makes it stop matching, and every poll would
  // quietly download the whole page again while appearing to be conditional.
  const previous =
    conditional && sourceId
      ? (
          await deps.db.execute<{ etag: string | null; last_modified: string | null; content_hash: string | null }>(sql`
            select etag, last_modified, content_hash
              from index_fingerprints
             where source_id = ${sourceId}::uuid and url = ${url}
          `)
        )[0]
      : undefined;

  // A browser page load is several requests, not one, and the ledger has to say
  // so. `subrequests` comes back from the render and is recorded beside the
  // lease, which charges one - the gap between the two is the honest measure of
  // what the browser channel costs an institution, and it is why subresources
  // are blocked rather than merely discouraged.
  let subrequests = 0;
  let blockedRequests = 0;

  const outcome = await (async (): Promise<FetchOutcome> => {
    if (strategy !== 'browser') {
      return fetchOnce(url, {
        identity: deps.identity,
        timeoutMs: 30_000,
        ...(request?.method ? { method: request.method } : {}),
        ...(request?.body !== undefined ? { body: request.body } : {}),
        ...(request?.contentType ? { contentType: request.contentType } : {}),
        ...(request?.headers ? { headers: request.headers } : {}),
        ...(previous?.etag && !force ? { ifNoneMatch: previous.etag } : {}),
        ...(previous?.last_modified && !force ? { ifModifiedSince: previous.last_modified } : {}),
        ...(deps.fetchImpl ? { fetchImpl: deps.fetchImpl } : {}),
      });
    }

    if (!deps.browser) {
      // Loudly, not quietly. A source that needs a browser and silently gets a
      // plain fetch returns an empty application shell, which looks exactly like
      // a broken parser - and somebody would spend a day on the parser.
      deps.log({ event: 'browser_unavailable', url, domain });
      return {
        ok: false, status: undefined, body: undefined, contentType: undefined,
        failureKind: 'connection', retryAfterMs: undefined, durationMs: 0,
        finalUrl: url, etag: undefined, lastModified: undefined,
      };
    }

    const rendered = await deps.browser.render(url, {
      identity: deps.identity,
      timeoutMs: 45_000,
      ...(browserWait?.selector ? { waitForSelector: browserWait.selector } : {}),
      ...(browserWait?.settleMs ? { settleMs: browserWait.settleMs } : {}),
    });
    subrequests = rendered.requestCount;
    blockedRequests = rendered.blockedRequests ?? 0;

    return {
      ok: rendered.ok,
      status: rendered.status,
      body: rendered.html ? new TextEncoder().encode(rendered.html) : undefined,
      contentType: 'text/html; charset=utf-8',
      failureKind: rendered.failureKind,
      retryAfterMs: undefined,
      durationMs: rendered.durationMs,
      finalUrl: rendered.finalUrl,
      // A rendered page has no validators of its own worth keeping: the DOM is
      // ours, not the server's. The content hash still works and is what makes
      // an unchanged list cheap here too.
      etag: undefined,
      lastModified: undefined,
    };
  })();

  // 304: the cheapest possible answer, and the reason the probe can run often.
  // The lease is released as a success - the request worked exactly as intended
  // - and nothing downstream runs at all.
  if (conditional && outcome.status === 304) {
    await deps.db.execute(sql`
      insert into fetch_attempts
        (crawl_run_id, source_id, domain, url, plan, strategy, http_status,
         duration_ms, response_bytes, identity_headers_sent)
      values (
        ${crawlRunId}::uuid, ${sourceId}::uuid, ${domain}, ${url}, ${plan}::fallback_plan,
        ${'structured'}, 304, ${outcome.durationMs}, 0, true
      )
    `);
    await deps.db.execute(sql`
      select app.release_domain_lease(p_domain => ${domain}, p_succeeded => true)
    `);
    if (sourceId) {
      await deps.db.execute(sql`
        select app.record_index_check(
          ${sourceId}::uuid, ${url}, ${'not_modified'},
          ${outcome.etag ?? null}, ${outcome.lastModified ?? null}, null
        )
      `);
    }
    deps.log({ event: 'index_not_modified', url, durationMs: outcome.durationMs });
    return { ok: true, unchanged: true };
  }

  // What was served, byte for byte. Recorded in the ledger as it came.
  const bodyHash = outcome.body
    ? contentHash(new TextDecoder('latin1').decode(outcome.body))
    : null;

  // Parse before releasing the lease, so the breaker judges the content rather
  // than the status line. A parser that throws is an unusable response too, not
  // a crash: whatever came back was not the page we asked for.
  let parsed: T | null = null;
  if (outcome.ok && outcome.body) {
    try {
      parsed = await parse(outcome.body);
    } catch (error) {
      deps.log({ event: 'parse_threw', url, error: String(error) });
      parsed = null;
    }
  }

  // Servers that offer no validators at all - the Gazette returns `no-store` -
  // are compared by hash, and the hash is of what the page says, not of how it
  // was served. Measured 2026-09-13: the Gazette's index carries an anti-forgery
  // token (`__RequestVerificationToken`) that changes on every request, so its
  // bytes never hashed the same twice. Every poll was "changed": the silence
  // detector saw a page that moved every half hour, and the old pass re-fetched
  // the day's first five items each time - which is where its budget of ten
  // went by seven in the morning. The parsed list carries no token. Parsing
  // costs milliseconds; what the comparison saves is the model calls and every
  // write behind them.
  const pageHash =
    conditional && parsed !== null ? contentHash(JSON.stringify(parsed)) : bodyHash;
  const sameAsLast = conditional && pageHash !== null && pageHash === previous?.content_hash;
  // What the caller is told. A forced read reports the page as read even when
  // its hash is the same, because the caller asked for its items, not its news.
  const skipParse = sameAsLast && !force;

  const emptyParse = outcome.ok && outcome.body != null && parsed === null;
  // An unchanged page is a successful request. Counting it as a failure would
  // open the circuit breaker on the quietest, healthiest sources we have.
  const succeeded = outcome.ok && parsed !== null;

  await deps.db.execute(sql`
    insert into fetch_attempts
      (crawl_run_id, source_id, domain, url, plan, strategy, http_status,
       failure_kind, duration_ms, response_bytes, content_hash,
       identity_headers_sent, retry_after_ms)
    values (
      ${crawlRunId}::uuid, ${sourceId}::uuid, ${domain}, ${url}, ${plan}::fallback_plan,
      ${strategy}, ${outcome.status ?? null},
      ${outcome.failureKind ?? (emptyParse ? 'empty_parse' : null)}::fetch_failure_kind,
      ${outcome.durationMs}, ${outcome.body?.byteLength ?? null},
      ${bodyHash},
      true, ${outcome.retryAfterMs ?? null}
    )
  `);

  // Named arguments, because `p_rate_limited` sits behind two defaulted ones and
  // a positional call would have to restate the failure limit and circuit pause
  // - duplicating policy at a call site that has no business knowing it.
  //
  // A 429 is not just another failure: a timeout says the route is unwell, a rate
  // limit says we are the problem. Reporting it separately is what lets the lease
  // slow this domain down for the rest of the day instead of relearning the same
  // limit every few minutes until somebody blocks us outright.
  //
  // A 403 says the same thing more firmly, and so does an index page that came
  // back as something other than the list - a WAF's challenge page is the first
  // thing a crawler sees before the block. Until 2026-10-09 neither slowed us:
  // we kept the full pace until five failures in a row froze the domain, which
  // is five requests at the speed that got us noticed. Now each one doubles the
  // gap for the rest of the day, as a 429 does (×8 at most, forgiven at
  // midnight). Only index pages for the empty case: a document that parses to
  // nothing is far more often a scanned PDF than a wall, and slowing a whole
  // domain for it would cost freshness and buy nothing.
  const refused =
    outcome.failureKind === 'rate_limited' || outcome.failureKind === 'forbidden' || (conditional && emptyParse);
  if (refused) {
    deps.log({ event: 'domain_slowed', domain, url, kind: outcome.failureKind ?? 'empty_parse', status: outcome.status });
  }
  await deps.db.execute(sql`
    select app.release_domain_lease(
      p_domain      => ${domain},
      p_succeeded   => ${succeeded},
      p_retry_after => ${
        outcome.retryAfterMs ? `${Math.ceil(outcome.retryAfterMs / 1000)} seconds` : null
      }::interval,
      p_rate_limited => ${refused}
    )
  `);

  if (emptyParse) {
    // Loud on purpose. This is the failure mode that looks like success, and the
    // only way anyone finds out is if we say so.
    deps.log({
      event: 'empty_parse', url, status: outcome.status,
      bytes: outcome.body?.byteLength, strategy, subrequests,
    });
    return { ok: false, reason: 'empty_parse' };
  }
  if (!succeeded) {
    deps.log({ event: 'fetch_failed', url, status: outcome.status, kind: outcome.failureKind });
    if (conditional && sourceId) {
      await deps.db.execute(sql`
        select app.record_index_check(${sourceId}::uuid, ${url}, ${'error'}, null, null, null)
      `);
    }
    return { ok: false, reason: 'fetch', kind: outcome.failureKind };
  }

  // The gap between one lease and the requests a render really made. Logged on
  // every browser page load, because a page that turns out to make thirty
  // requests is a page whose adapter needs another look - and without this
  // number nobody would ever find out.
  if (strategy === 'browser') {
    // The lease charged one. Charge the rest, so the day's budget reflects what
    // the institution actually served rather than what one lease implies.
    if (subrequests > 1) {
      await deps.db.execute(sql`
        select app.charge_domain_requests(${domain}, ${subrequests - 1})
      `);
    }
    deps.log({
      event: 'browser_rendered', url, domain, subrequests, ms: outcome.durationMs,
      // A government page whose script reached for a private address.
      ...(blockedRequests > 0 ? { blockedRequests } : {}),
    });
  }

  if (conditional && sourceId) {
    await deps.db.execute(sql`
      select app.record_index_check(
        ${sourceId}::uuid, ${url}, ${sameAsLast ? 'same_hash' : 'changed'},
        ${outcome.etag ?? null}, ${outcome.lastModified ?? null}, ${pageHash}
      )
    `);
  }

  if (skipParse) {
    deps.log({ event: 'index_same_hash', url, bytes: outcome.body?.byteLength });
    return { ok: true, unchanged: true };
  }

  return { ok: true, unchanged: false, value: parsed as T };
}

/**
 * Fetch a document. One request, no validators, no third outcome.
 *
 * A document is read once and then stored, so asking the server whether it has
 * changed would spend a round trip to be told something we are not going to act
 * on either way.
 */
export async function politeFetch<T>(
  deps: PipelineDeps,
  url: string,
  sourceId: string | null,
  crawlRunId: string | null,
  parse: (body: Uint8Array) => T | null | Promise<T | null>,
  plan: 'a' | 'b' | 'c' | 'd' | 'e' = 'a',
  strategy: 'structured' | 'browser' = 'structured',
  request?: FetchRequest | undefined,
  browserWait?: { selector?: string; settleMs?: number } | undefined,
): Promise<PoliteResult<T>> {
  const result = await runFetch(
    deps, url, sourceId, crawlRunId, parse, plan, false, strategy, browserWait, request,
  );
  if (!result.ok) return result;
  // Unreachable with `conditional` false, and narrowing the type here is
  // cheaper than making every document call site handle an outcome it cannot
  // receive.
  if (result.unchanged) return { ok: false, reason: 'empty_parse' };
  return { ok: true, value: result.value };
}

/* ------------------------------------------------------------------ *
 * An index is not settled until every item on it is.
 * ------------------------------------------------------------------ */

/**
 * Whether the last pass over this index left items on it unread.
 *
 * The fingerprint is recorded when a list is read, before its items are, and a
 * pass is capped. Without this flag the items after the cap waited for the list
 * to change again - on a quiet list, for ever. See the migration
 * `20260913110000_index_unread_items.sql`.
 */
export async function indexHasUnreadItems(
  db: PipelineDeps['db'],
  sourceId: string,
  url: string,
): Promise<boolean> {
  const rows = await db.execute<{ unread: boolean }>(sql`
    select unread_items as unread from index_fingerprints
     where source_id = ${sourceId}::uuid and url = ${url}
  `);
  return rows[0]?.unread === true;
}

/**
 * Record whether this index still has items to read.
 *
 * Set as soon as a list with new items is read, cleared only when the pass has
 * dealt with every one of them - so a pass that crashes half way leaves it set,
 * and the next one reads the list again rather than trusting its fingerprint.
 */
export async function markIndexUnread(
  db: PipelineDeps['db'],
  sourceId: string,
  url: string,
  unread: boolean,
): Promise<void> {
  await db.execute(sql`
    update index_fingerprints set unread_items = ${unread}, updated_at = now()
     where source_id = ${sourceId}::uuid and url = ${url}
  `);
}

/**
 * Failures that say the item is not there, rather than that the route is unwell.
 * `blocked_address` and `too_large` belong here too: asking again changes
 * neither where a link points nor how large its answer is.
 */
const PERMANENT_FAILURES = ['not_found', 'forbidden', 'empty_parse', 'blocked_address', 'too_large'] as const;

/**
 * Should an item whose request failed be tried again on the next pass?
 *
 * Yes, mostly: a timeout, a 503 or a refused lease says nothing about the item.
 * But an item that will never open would cost the institution a request on
 * every pass for ever, so the ledger decides - three answers that say "not
 * there", or twelve failures of any kind, within a fortnight, and the item is
 * recorded as unreadable, linked for the lawyer, and left alone.
 *
 * Counted from `fetch_attempts`, which records every request already. A refused
 * lease is not a request and is not in it, so it never counts against an item.
 */
export async function shouldRetryItem(
  db: PipelineDeps['db'],
  url: string,
): Promise<{ retry: boolean; failures: number; lastKind: string | null }> {
  const rows = await db.execute<{ failures: number; permanent: number; last_kind: string | null }>(sql`
    select count(*)::int as failures,
           count(*) filter (
             where failure_kind::text in (${sql.join(PERMANENT_FAILURES.map((k) => sql`${k}`), sql`, `)})
           )::int as permanent,
           (array_agg(failure_kind::text order by attempted_at desc))[1] as last_kind
      from fetch_attempts
     where url = ${url}
       and failure_kind is not null
       and failure_kind <> 'robots_excluded'
       and attempted_at > now() - interval '14 days'
  `);
  const row = rows[0];
  const failures = Number(row?.failures ?? 0);
  const permanent = Number(row?.permanent ?? 0);
  return { retry: permanent < 3 && failures < 12, failures, lastKind: row?.last_kind ?? null };
}

/**
 * Failed requests per URL over the last fortnight, for ordering a pass.
 *
 * Items that failed before go to the back of the queue. Without this, a few
 * items a server keeps refusing sat at the front of every pass, spent its whole
 * cap on retries, and the items behind them waited until the retry rule gave
 * up on the front ones - hours, for items that would have opened at once.
 */
export async function recentFailureCounts(
  db: PipelineDeps['db'],
  urls: readonly string[],
): Promise<Map<string, number>> {
  if (urls.length === 0) return new Map();
  const rows = await db.execute<{ url: string; failures: number }>(sql`
    select url, count(*)::int as failures
      from fetch_attempts
     where url = any(${sql.param([...urls])}::text[])
       and failure_kind is not null
       and failure_kind <> 'robots_excluded'
       and attempted_at > now() - interval '14 days'
     group by url
  `);
  return new Map(rows.map((r) => [r.url, Number(r.failures)]));
}

const FAILURE_TR: Record<string, string> = {
  timeout: 'zaman aşımı',
  connection: 'bağlantı kurulamadı',
  rate_limited: 'istek sınırı (429)',
  forbidden: 'erişim reddedildi (403)',
  not_found: 'bulunamadı (404)',
  server_error: 'sunucu hatası (5xx)',
  empty_parse: 'sayfa geldi, metin çıkmadı',
  blocked_address: 'iç ağ adresine işaret ediyor, istek yapılmadı',
  too_large: 'yanıt boyut sınırını aştı',
};

/**
 * What a failed item is now: waiting for the next pass, or given up.
 *
 * A refused lease made no request and costs nothing to repeat. A robots
 * exclusion is the institution's answer, already raised as an alert: nothing
 * is retried and nothing is stored. A request that failed is retried until the
 * ledger says the item will not open (`shouldRetryItem`); then the caller
 * records it as unreadable - linked and named for the lawyer, never requested
 * again - with the note returned here.
 */
export async function decideFailedItem(
  deps: PipelineDeps,
  requestedUrl: string,
  reason: PoliteFailure,
): Promise<{ retry: true } | { retry: false; noteTr: string | null }> {
  if (reason === 'robots_excluded') return { retry: false, noteTr: null };
  if (reason === 'politeness' || deps.dryRun) return { retry: true };

  const verdict = await shouldRetryItem(deps.db, requestedUrl);
  if (verdict.retry) return { retry: true };

  const lastTr = verdict.lastKind ? (FAILURE_TR[verdict.lastKind] ?? verdict.lastKind) : 'bilinmiyor';
  deps.log({ event: 'item_given_up', url: requestedUrl, failures: verdict.failures, last: verdict.lastKind });
  return { retry: false, noteTr: `${verdict.failures} denemede açılamadı (son hata: ${lastTr})` };
}

/**
 * Check an index page, sending back the validators it gave us last time.
 *
 * The caller must handle `unchanged`, and that is the point: it is the common
 * case, it is nearly free, and everything after it can be skipped.
 */
export async function politeFetchIndex<T>(
  deps: PipelineDeps,
  url: string,
  sourceId: string | null,
  crawlRunId: string | null,
  parse: (body: Uint8Array) => T | null | Promise<T | null>,
  plan: 'a' | 'b' | 'c' | 'd' | 'e' = 'a',
  strategy: 'structured' | 'browser' = 'structured',
  browserWait?: { selector?: string; settleMs?: number } | undefined,
  request?: FetchRequest | undefined,
  /** Read in full even if unchanged: the last pass left items unread. See `runFetch`. */
  force = false,
): Promise<PoliteIndexResult<T>> {
  return runFetch(
    deps, url, sourceId, crawlRunId, parse, plan, true, strategy, browserWait, request, force,
  );
}

export interface ProcessedItem {
  item: FihristItem;
  classification: Classification | null;
  dropped: boolean;
  needsTriage: boolean;
  summaries: { style: SummaryStyle; audience: string; subjectTr: string; bodyTr: string }[];
  citations: string[];
  costUsd: number;
  /** Set when the run persisted and created a draft for a firm. */
  draftIds: string[];
  note?: string;
}

export interface PipelineResult {
  date: string;
  issueNumber: number | null;
  itemsInIndex: number;
  itemsAfterStructuralFilter: number;
  /** Every item the pass touched, including the ones it could not use. */
  processed: ProcessedItem[];
  /** Documents this pass put in the database. The number that means "it worked". */
  documentsStored: number;
  /** Recognised by content hash and not stored again. */
  documentsAlreadyKnown: number;
  totalCostUsd: number;
  /**
   * The day's "Çeşitli İlânlar" index, when the issue has one.
   *
   * Handed back rather than read here: the notices are read by the shared
   * announcement pass, which already knows how to deduplicate, respect the
   * freshness horizon, read PDFs and guard against personal data. See
   * packages/sources/src/resmi-gazete/parse-ilanlar.ts for why they are read
   * at all.
   */
  miscNoticesUrl: string | null;
  /**
   * Every index this pass read in full: today's issue when it changed, its
   * supplementary issues, yesterday's last look, the backlog.
   */
  indexesRead: string[];
  /** Relevant items skipped because they were already stored - no request made. */
  itemsAlreadyRead: number;
  /** Items left for the next pass, whose indexes stay marked unread. */
  leftForNextPass: number;
}

export async function runResmiGazete(
  deps: PipelineDeps,
  date: string,
  options: { maxItems?: number; styles?: SummaryStyle[] } = {},
): Promise<PipelineResult> {
  const styles = options.styles ?? (['flash', 'executive', 'action_list'] as SummaryStyle[]);
  const maxItems = options.maxItems ?? 3;

  const source = await deps.db.execute<{ id: string; windows: unknown }>(
    sql`select id, coalesce(learned_window, schedule_seed) as windows from sources where key = 'resmi-gazete'`,
  );
  const sourceId = source[0]?.id ?? null;
  // When a firm expects the day's issue, for an alert to say how long is left.
  const windowsRead = publicationWindowSchema.array().safeParse(source[0]?.windows);
  const windows: PublicationWindow[] = windowsRead.success ? windowsRead.data : [];

  const run = await deps.db.execute<{ id: string }>(sql`
    insert into crawl_runs (source_id, within_window) values (${sourceId}::uuid, true) returning id
  `);
  const crawlRunId = run[0]?.id ?? null;

  // Unread flags are written only by a pass that stores what it reads: a dry
  // run that marked an index finished would hide real items from the next pass.
  const unreadKey = sourceId && !deps.dryRun ? sourceId : null;

  // The index is UTF-8 even though the item pages are Windows-1254. Parsing runs
  // inside the polite fetch so that a challenge page - 200 OK, no gazette in it -
  // is recorded as a failure and counts towards the circuit breaker.
  //
  // Plan A is `/fihrist`; plan B the classic daily index, Windows-1254, which
  // links the same item pages (parse-eskiler.ts). The URL says which, so a
  // supplement or an issue in the backlog is read on the route it was found on.
  const readIndex = (url: string, issueDate: string, force: boolean) => {
    const classic = isClassicIndexUrl(url);
    return politeFetchIndex(
      deps,
      url,
      sourceId,
      crawlRunId,
      (body): Fihrist | null => {
        if (classic) {
          const parsed = parseClassicIndex(decodeDocument(body), issueDate);
          return looksLikeClassicIndex(parsed) ? parsed : null;
        }
        const parsed = parseFihrist(new TextDecoder('utf-8').decode(body), issueDate);
        return looksLikeFihrist(parsed) ? parsed : null;
      },
      classic ? 'b' : 'a',
      'structured',
      undefined,
      undefined,
      force,
    );
  };

  /* ---------------------------- the indexes ---------------------------- */

  // Indexes read in full this pass, in the order their items are taken: today's
  // issue, the supplements it announces, yesterday's last look, the backlog.
  const read: { url: string; fihrist: Fihrist }[] = [];
  const take = (url: string, fihrist: Fihrist) => read.push({ url, fihrist });
  const taken = (url: string) => read.some((r) => r.url === url);

  // 1. Today's issue. Its failure is the pass's failure: this is the one page
  // the source cannot do without, and the breaker has to hear about it.
  const unreadNow = async (url: string) =>
    sourceId ? (await indexState(deps.db, sourceId, url)) === 'unread' : false;
  let mainUrl = fihristUrl(date);
  let indexResult = await readIndex(mainUrl, date, await unreadNow(mainUrl));
  let planUsed: 'a' | 'b' = 'a';

  // Plan B, when it is plan A's page that failed rather than the Gazette: an
  // error page, a missing page, a page we could not read, or the recorded
  // redesign that keeps the heading and lists nothing - the Gazette does not
  // publish an empty issue. Never after a refusal or a rate limit, where another
  // path would be evasion; not when the host is unreachable, because the archive
  // is on the same host; not when our own politeness or robots.txt said no.
  const broken = planBReason(indexResult);
  if (broken) {
    const classicUrl = classicIndexUrl(date);
    const fallback = await readIndex(classicUrl, date, await unreadNow(classicUrl));
    // Unchanged counts: the archive was read on an earlier pass, so plan A was
    // already down then, and nothing has been added since.
    const rescued =
      fallback.ok &&
      (fallback.unchanged || fallback.value.items.length > 0 || fallback.value.supplements.length > 0);

    if (rescued) {
      mainUrl = classicUrl;
      indexResult = fallback;
      planUsed = 'b';
      await gazetteRouteAlert(deps, sourceId, windows, broken, 'rescued',
        'Fihrist sayfası (A planı) yerine eski tip günlük dizin (B planı) okunuyor; belgeler aynı ' +
          'adreslerden gelmeye devam ediyor. Fihrist ayrıştırıcısına bakılmalı.');
    } else if (!indexResult.ok) {
      const planB = fallback.ok
        ? 'kalem vermedi'
        : `okunamadı (${fallback.kind ?? fallback.reason})`;
      await gazetteRouteAlert(deps, sourceId, windows, broken, 'exhausted',
        `Fihrist (A planı): ${broken}; eski tip günlük dizin (B planı): ${planB}. Günün sayısı okunamıyor.`);
    }
  } else if (!indexResult.ok && indexResult.kind === 'forbidden') {
    // A refusal is not tried round. It does not heal by itself, so it is said now.
    await gazetteRouteAlert(deps, sourceId, windows, 'forbidden', 'failing',
      'Fihrist isteği reddedildi; başka bir yol denenmedi. Engellemenin sebebi kurumla konuşulmalı.');
  }

  // Plan A read an issue with something in it: whatever was open about its
  // route is over. Only then - an unchanged page proves nothing about a parser
  // that has started returning nothing, and closing on it would make the alert
  // flap with every pass.
  if (
    planUsed === 'a' &&
    indexResult.ok &&
    !indexResult.unchanged &&
    (indexResult.value.items.length > 0 || indexResult.value.supplements.length > 0)
  ) {
    await resolveGazetteRouteAlerts(deps);
  }

  if (!indexResult.ok) {
    const notes: Record<PoliteFailure, string> = {
      politeness: 'Fihrist çekilemedi: nezaket katmanı izin vermedi (bütçe, pencere veya devre kesici).',
      fetch: 'Fihrist çekilemedi: istek başarısız.',
      empty_parse: 'Fihrist çekildi ama içinde gazete yok — engelleme sayfası olabilir.',
      robots_excluded: 'Fihrist çekilmedi: kurumun robots.txt dosyası bu yolu kapatmış.',
    };
    await deps.db.execute(sql`
      update crawl_runs set finished_at = now(), outcome = 'exhausted',
        notes_tr = ${notes[indexResult.reason]} where id = ${crawlRunId}::uuid
    `);
    throw new Error(`fihrist could not be fetched: ${indexResult.reason}`);
  }

  // Unchanged means nothing was published since we last looked. It no longer
  // ends the pass: yesterday's supplements and the backlog are still to check.
  const today = indexResult.unchanged ? null : indexResult.value;

  if (today) {
    take(mainUrl, today);

    /**
     * An index that read its own heading and listed nothing.
     *
     * `looksLikeFihrist` accepts this on purpose: the heading proves we reached
     * the right page, and calling it a parse failure would trip the circuit
     * breaker and stop the source for a day over a quiet afternoon. But it is
     * also exactly what a redesign looks like from here - the recorded
     * regression fixture `fihrist-yeniden-tasarim.html` is the real index with
     * the item class renamed, and it lands in this branch - and the Gazette does
     * not publish nothing on a weekday.
     *
     * So the crawl succeeds and somebody is told. Without this the only detector
     * is the silence check, which waits three times the source's typical gap:
     * for a daily gazette, three days of publishing nothing to anyone.
     */
    if (today.items.length === 0 && today.supplements.length === 0) {
      await raiseAlert(deps.db, {
        dedupeKey: 'resmi-gazete:empty-index',
        severity: 'p2',
        messageTr:
          `Resmî Gazete fihristi okundu (sayı ${today.issueNumber ?? '?'}) ama içinde hiç kalem yok; ` +
          'eski tip günlük dizin (B planı) de kalem vermedi. Sayfanın yapısı değişmiş olabilir — ' +
          'ayrıştırıcı sessizce boş dönüyor.',
        sourceId,
      });
      deps.log({ event: 'fihrist_empty', date, issueNumber: today.issueNumber });
    }
  }

  // 2. Yesterday's issue, one last time after midnight.
  //
  // A supplementary issue appears as a new link on its own day's index, and the
  // Gazette publishes them late: the evening window closes at nine, and
  // measured, supplements land after it. Tomorrow's pass reads tomorrow's index,
  // so without this look a supplement published at half past ten was never
  // seen by anything. One request a day - the first pass after midnight, and
  // only for a day we had already been reading.
  const yesterday = shiftIsoDate(date, -1);
  const yesterdayUrl = planUsed === 'b' ? classicIndexUrl(yesterday) : fihristUrl(yesterday);
  if (sourceId && (await needsLastLook(deps.db, sourceId, yesterdayUrl, date))) {
    const state = await indexState(deps.db, sourceId, yesterdayUrl);
    const last = await readIndex(yesterdayUrl, yesterday, state === 'unread');
    if (last.ok && !last.unchanged) take(yesterdayUrl, last.value);
    // Not the pass's failure: today's issue was read. The next pass looks again,
    // because the check that asks for this look has not been satisfied.
    if (!last.ok) deps.log({ event: 'fihrist_last_look_failed', url: yesterdayUrl, reason: last.reason });
  }

  // 3. Supplementary issues announced on what was just read.
  //
  // Each has its own index and, once published, never changes, so it is read
  // the first time it is announced and again only while items on it are
  // unread. Measured on 31 December 2025: six in one day, dozens of items each.
  for (const { fihrist } of [...read]) {
    for (const supplement of fihrist.supplements) {
      if (taken(supplement.url)) continue;
      const state = sourceId ? await indexState(deps.db, sourceId, supplement.url) : 'new';
      if (state === 'settled') continue;
      const result = await readIndex(supplement.url, fihrist.date, state === 'unread');
      if (result.ok && !result.unchanged) take(supplement.url, result.value);
      if (!result.ok) {
        deps.log({ event: 'supplement_failed', url: supplement.url, reason: result.reason });
      }
    }
  }

  // 4. The backlog: earlier issues and supplements with items still unread.
  //
  // A busy day - thirty items in the issue, twenty-eight in one supplement - is
  // more than a day's passes can read at five items each. The rest are not
  // abandoned when the date changes; they are read in the passes that follow,
  // for a week, oldest last so that today's news is never queued behind them.
  if (sourceId) {
    for (const url of await gazetteBacklog(deps.db, sourceId, date)) {
      if (taken(url)) continue;
      const issueDate = gazetteIndexDate(url);
      if (!issueDate) continue;
      const result = await readIndex(url, issueDate, true);
      if (result.ok && !result.unchanged) take(url, result.value);
      if (!result.ok) deps.log({ event: 'backlog_index_failed', url, reason: result.reason });
    }
  }

  if (read.length === 0) {
    // Nothing moved and nothing is waiting: the pass cost one conditional
    // request. This is what lets the off-window probe run hourly instead of
    // four-hourly.
    await deps.db.execute(sql`
      update crawl_runs
         set finished_at = now(), outcome = 'success', plan_used = ${planUsed}::fallback_plan,
             documents_found = 0, documents_new = 0,
             notes_tr = ${'Fihrist değişmemiş, bekleyen kalem yok — ayrıştırma ve model çağrısı yapılmadı.'}
       where id = ${crawlRunId}::uuid
    `);
    return {
      date,
      issueNumber: null,
      itemsInIndex: 0,
      itemsAfterStructuralFilter: 0,
      processed: [],
      documentsStored: 0,
      documentsAlreadyKnown: 0,
      totalCostUsd: 0,
      // Unchanged since we last read it, so its notices were read then.
      miscNoticesUrl: null,
      indexesRead: [],
      itemsAlreadyRead: 0,
      leftForNextPass: 0,
    };
  }

  /* ----------------------------- the items ----------------------------- */

  // Every relevant item on every index read, minus the ones already stored -
  // asked of the database, before any request. Items used to be sliced first
  // and checked after fetching, so a pass always took the first five items of
  // the day, fetched them again, found them known, and never reached the sixth.
  const candidates: { item: FihristItem; indexUrl: string; issueDate: string; issueNumber: number | null }[] = [];
  let itemsAlreadyRead = 0;
  let itemsListed = 0;

  for (const { url, fihrist } of read) {
    const relevant = relevantItems(fihrist);
    itemsListed += fihrist.items.length;

    // Set before any item is read and cleared only when all of them are, so a
    // pass that dies half way leaves the next one reading this index again.
    if (unreadKey && relevant.length > 0) await markIndexUnread(deps.db, unreadKey, url, true);

    for (const item of relevant) {
      if (unreadKey && (await findDocumentByUrl(deps.db, item.url))) {
        itemsAlreadyRead += 1;
        continue;
      }
      candidates.push({ item, indexUrl: url, issueDate: fihrist.date, issueNumber: fihrist.issueNumber });
    }
  }

  // Never-tried items first, then the ones that failed before, each group in
  // reading order. See `recentFailureCounts`.
  if (unreadKey && candidates.length > maxItems) {
    const failures = await recentFailureCounts(deps.db, candidates.map((c) => c.item.url));
    const order = new Map(candidates.map((c, i) => [c, i]));
    candidates.sort(
      (a, b) =>
        (failures.get(a.item.url) ?? 0) - (failures.get(b.item.url) ?? 0) || order.get(a)! - order.get(b)!,
    );
  }

  // Indexes with an item this pass did not finish.
  const unfinished = new Set<string>();
  let leftForNextPass = 0;
  const leave = (indexUrl: string) => {
    unfinished.add(indexUrl);
    leftForNextPass += 1;
  };

  const classifier = createOpenAiClassifier({ apiKey: deps.openaiKey, model: deps.classifyModel });
  const anthropic = createAnthropic(deps.anthropicKey);

  const processed: ProcessedItem[] = [];
  let totalCost = 0;
  /**
   * Documents this pass actually put in the database, and ones it recognised.
   *
   * Counted rather than inferred from `processed`, which holds every item the
   * pass touched - the ones that could not be fetched, the scanned PDFs with no
   * readable text, the ones the classifier dropped as irrelevant. Reporting that
   * length as `documents_new` is what had crawl_runs claiming three new
   * documents on a day the table gained none.
   */
  let documentsStored = 0;
  let documentsAlreadyKnown = 0;

  /**
   * Where the money stands, read once and kept current by every call recorded.
   *
   * Read before the loop rather than per item: the fuse only moves when this
   * pass spends something, and `noteSpend` hands back the new state each time.
   */
  let spend = await aiSpendState(deps.db);
  let halted = false;

  let budget = maxItems;
  for (const [itemIndex, { item, indexUrl, issueDate, issueNumber }] of candidates.entries()) {
    // The cap. What is left waits for the next pass, which reads this index
    // again because it is still marked unread.
    if (budget <= 0) {
      leave(indexUrl);
      continue;
    }
    budget -= 1;

    // Extraction is the fetch's success test, not a step after it. HTTP said 200
    // but nothing came out is the quiet failure, and it must reach the breaker.
    //
    // PDFs go through the same gate with a different reader. They were skipped
    // outright until now, which cost roughly half the relevant items in a
    // typical issue - and the half that hurts: board decisions and court
    // rulings, which is what a law firm most wants to hear about.
    const itemResult = item.isPdf
      ? await politeFetch(deps, item.url, sourceId, crawlRunId, async (body) => {
          const pdf = await extractPdf(body);
          // A rasterised body is a real document we cannot read, not a failed
          // fetch, so it is returned rather than reported as an empty parse.
          // Calling it a failure would trip the circuit breaker against an
          // institution that served exactly what it meant to.
          // The bytes travel with the extraction so a scan can be transcribed
          // without being downloaded a second time.
          return pdf.outcome === 'unreadable' ? null : { ...pdf, pdfBytes: body };
        })
      : await politeFetch(deps, item.url, sourceId, crawlRunId, (body) => {
          const candidate = extractItem(body);
          return looksExtracted(candidate) ? candidate : null;
        });

    if (!itemResult.ok) {
      const notes: Record<PoliteFailure, string> = {
        politeness: 'Nezaket katmanı izin vermedi',
        fetch: 'Çekilemedi',
        empty_parse: 'Boş ayrıştırma (empty_parse) — sayfa geldi, içerik çıkmadı',
        robots_excluded: 'robots.txt bu yolu kapatmış — istek yapılmadı',
      };
      // Again next pass, or never again: the ledger decides (`decideFailedItem`).
      const decision = await decideFailedItem(deps, item.url, itemResult.reason);
      if (decision.retry) leave(indexUrl);
      else if (decision.noteTr && unreadKey) {
        documentsStored += await recordUnreadableItem(deps, unreadKey, item, issueDate, decision.noteTr);
      }
      processed.push({
        item, classification: null, dropped: false,
        // Two of these want a human. An empty parse is the failure that looks
        // like success. A robots exclusion is the one that never recovers on its
        // own: the institution has newly told us to stay off a path we had been
        // reading, and nothing about waiting changes that answer. The remaining
        // two - a refused lease and a failed request - are the system declining
        // correctly and a route being unwell, and both heal by themselves.
        needsTriage:
          itemResult.reason === 'empty_parse' || itemResult.reason === 'robots_excluded',
        summaries: [], citations: [], costUsd: 0, draftIds: [],
        note: decision.retry
          ? `${notes[itemResult.reason]} — sonraki geçişte yeniden denenecek`
          : decision.noteTr ?? notes[itemResult.reason],
      });
      continue;
    }

    // Both readers answer the same four questions; only the PDF one can say the
    // body was a picture. Normalising here keeps the rest of the loop from
    // caring which reader ran.
    const raw = itemResult.value as {
      title: string | null;
      issueNumber: number | null;
      bodyText: string;
      docType?: string | null;
      outcome?: string;
      noteTr?: string;
      pageCount?: number;
      pdfBytes?: Uint8Array;
    };

    // The index names a PDF exactly; the PDF's own "title" is a guess - the
    // first long line that is not the masthead. Measured 2026-09-19: of fifteen
    // Gazette PDFs stored, thirteen had a title of control characters (a heading
    // font with no Unicode map) and one was "Cumhurbaşkanlığından:". An HTML
    // page's heading is still preferred, being the full title where the index
    // may shorten it. The issue number likewise falls back to the index that
    // listed the item when the PDF's running header could not be read.
    const extracted: { title: string | null; issueNumber: number | null; bodyText: string; docType: string | null } = {
      title: item.isPdf && item.title ? item.title : readableText(raw.title),
      issueNumber: raw.issueNumber ?? issueNumber,
      bodyText: raw.bodyText,
      docType: 'docType' in raw ? raw.docType : null,
    };

    // A PDF whose body is a scan. Read it rather than giving up.
    //
    // The Gazette publishes a real share of its board decisions and court
    // rulings this way - a picture of the page, no text layer - and those are
    // precisely the items a law firm most wants to hear about. Refusing here
    // meant the highest-value half of a working source arriving as a link and an
    // apology.
    //
    // Transcription is verbatim by construction (packages/ai/src/transcribe.ts)
    // and the result is marked `ocr` on the document, because a quote taken from
    // it is our reading of a picture rather than the institution's sentence, and
    // the lawyer signing the summary has to be able to tell those apart.
    let bodySource: 'published' | 'ocr' = 'published';

    if (raw.outcome === 'image_only') {
      const transcription = raw.pdfBytes
        ? await transcribePdf(anthropic, deps.summaryModel, raw.pdfBytes, {
            title: extracted.title ?? item.title,
            pageCount: raw.pageCount ?? 1,
          })
        : { ok: false as const, text: '', usage: null, reasonTr: 'PDF baytları elde yok.' };

      if (transcription.usage) totalCost += estimateCostUsd(deps.summaryModel, transcription.usage);

      if (transcription.ok) {
        extracted.bodyText = transcription.text;
        bodySource = 'ocr';
        deps.log({
          event: 'pdf_transcribed', url: item.url, chars: transcription.text.length,
        });
      } else {
        deps.log({
          event: 'pdf_transcription_failed', url: item.url, reason: transcription.reasonTr,
        });
        const note =
          transcription.reasonTr ?? raw.noteTr ?? 'PDF gövdesi taranmış görüntü; özet üretilmedi.';
        // Recorded, linked and named, so the lawyer knows it exists - and so the
        // next pass does not download the same picture to fail on it again.
        if (unreadKey) documentsStored += await recordUnreadableItem(deps, unreadKey, item, issueDate, note);
        processed.push({
          item, classification: null, dropped: false,
          // Not triage: nothing is broken, and flagging it would train an
          // operator to ignore the flag. It is a property of how the Gazette
          // publishes, and the lawyer still gets the item and its link.
          needsTriage: false,
          summaries: [], citations: [], costUsd: 0, draftIds: [],
          note,
        });
        continue;
      }
    }

    // Already summarised on an earlier run? Then neither model is called again.
    //
    // This is the cost model, not an optimisation: summaries are global rather
    // than per tenant, so the hundredth firm following a regulation pays nothing
    // for it. Without this check the pipeline would re-summarise every run and
    // the O(documents) design would be decorative.
    if (!deps.dryRun && sourceId) {
      const known = await findDocumentByText(deps.db, extracted.bodyText);
      if (known) {
        const cached = await findCachedSummaries(
          deps.db, known.id, PROMPT_VERSION, styles,
          ['entrepreneur', 'investor', 'practice'],
        );

        if (cached.length > 0) {
          for (const c of cached) await bumpUseCount(deps.db, c.id);

          const draftIds = await fanOutToSubscribers(
            deps, sourceId, known.id,
            cached.map((c) => ({ id: c.id, style: c.style, audience: c.audience })),
          );

          deps.log({
            event: 'cache_hit', url: item.url, summaries: cached.length, drafts: draftIds.length,
          });
          processed.push({
            item, classification: null, dropped: false, needsTriage: false,
            summaries: cached.map((c) => ({
              style: c.style as SummaryStyle,
              audience: c.audience,
              subjectTr: c.subjectTr,
              bodyTr: c.bodyTr,
            })),
            citations: [], costUsd: 0, draftIds,
            note: 'Önbellekten geldi — model çağrılmadı ($0.00)',
          });
          continue;
        }
      }
    }

    // One document must never take the batch down with it. A classifier that
    // errors on item three cannot be allowed to discard items four onwards -
    // those are documents a client would otherwise have been told about.
    let classification: Classification;
    let classifyUsage: { inputTokens: number; outputTokens: number };
    try {
      const out = await classifier.classify({
        sourceNameTr: 'Resmî Gazete',
        title: extracted.title ?? item.title,
        docType: extracted.docType,
        bodyText: extracted.bodyText,
      });
      classification = out.classification;
      classifyUsage = out.usage;
    } catch (error) {
      deps.log({ event: 'classify_failed', url: item.url, error: String(error) });
      // A classifier that errored says nothing about the document: read it again
      // next pass rather than letting it drop out of the day.
      leave(indexUrl);
      processed.push({
        item, classification: null, dropped: false, needsTriage: true,
        summaries: [], citations: [], costUsd: 0, draftIds: [],
        note: 'Sınıflandırma başarısız — sonraki geçişte yeniden denenecek',
      });
      continue;
    }
    const classifyCost = estimateClassifyCostUsd(deps.classifyModel, classifyUsage);
    totalCost += classifyCost;
    // Recorded before the document row exists, so with no document id. The
    // ledger is the authority for money (20260926140000); `crawl_runs.cost_usd`
    // stays as the per-pass total an operator reads beside the pass.
    await noteSpend(deps, {
      kind: 'classify',
      model: deps.classifyModel,
      costUsd: classifyCost,
      ...(sourceId ? { sourceId } : {}),
      inputTokens: classifyUsage.inputTokens,
      outputTokens: classifyUsage.outputTokens,
    });

    const storeDocument = async () => {
      if (deps.dryRun || !sourceId) return null;
      const doc = await upsertDocument(deps.db, {
        sourceId,
        sourceUrl: item.url,
        fetchedFromUrl: item.url,
        title: extracted.title ?? item.title,
        officialRef: extracted.issueNumber ? String(extracted.issueNumber) : null,
        publishedAt: new Date(`${issueDate}T00:00:00+03:00`),
        retrievedVia: isClassicIndexUrl(indexUrl) ? 'structured/b' : 'structured/a',
        bodyText: extracted.bodyText,
        // Carried into the row so the panel can say, next to every quote,
        // whether it is the institution's sentence or our reading of a picture
        // of it.
        bodySource,
      });
      if (doc.alreadyKnown) documentsAlreadyKnown += 1;
      else documentsStored += 1;

      await upsertTags(deps.db, {
        documentId: doc.id,
        audience: classification.audience,
        topics: classification.topics,
        sectors: classification.sectors,
        licenses: classification.licenses,
        practiceRelevant: classification.practiceRelevant,
        urgency: classification.urgency,
        effectiveFrom: classification.effectiveFrom ? new Date(classification.effectiveFrom) : null,
        confidence: classification.confidence,
        classifierVersion: deps.classifyModel,
      });
      return doc;
    };

    if (shouldDrop(classification)) {
      // Stored, even though nobody is told about it.
      //
      // Not storing it was a loop waiting to happen. An item is recognised as
      // read by finding its URL in `documents`; an item classified as irrelevant
      // and then discarded was never found, so every full read of its index
      // fetched it again, classified it again and discarded it again - and
      // spent the pass's cap doing so, ahead of the items after it. The
      // retention policy already expects this: irrelevant documents lose their
      // body at once and keep their hash.
      await storeDocument();
      processed.push({
        item, classification, dropped: true, needsTriage: false,
        summaries: [], citations: [], costUsd: classifyCost, draftIds: [],
        note: 'Kimseyi ilgilendirmiyor — özetlenmedi',
      });
      continue;
    }

    // Which lenses this document is written up through: the client audiences it
    // speaks to, or - for a document that concerns no client but matters to legal
    // practice - once, for the lawyer.
    const audiences = summaryLensesFor(classification);

    // The fuse, checked where the expensive work starts and nowhere else. It is
    // not a budget: `warn` has already raised its alarm and changed nothing, and
    // `stop` is set where only a bug reaches (20260926140000). The items left
    // behind stay marked unread, so the pass after the fuse is reset reads them
    // from the beginning - the same mechanism a crashed pass uses.
    if (audiences.length > 0 && spend.verdict === 'stop') {
      deps.log({
        event: 'summarise_halted_on_spend',
        todayUsd: spend.todayUsd,
        monthUsd: spend.monthUsd,
        remaining: candidates.length - itemIndex,
      });
      // This item and every item after it, so the indexes they came from are all
      // marked unread and the next pass reads them from the beginning.
      for (const later of candidates.slice(itemIndex)) leave(later.indexUrl);
      halted = true;
      break;
    }

    const summaries: ProcessedItem['summaries'] = [];
    /**
     * The usage of the call that produced the summaries being stored.
     *
     * One call writes every style asked of it, so this is the call's figure and
     * not each row's share of it - `ai_calls` is where money is added up.
     */
    let lastUsage: TokenUsage | null = null;
    const citations: string[] = [];
    const verifiedForPersist: { quote: string; startOffset: number | null; endOffset: number | null }[] = [];
    let itemCost = classifyCost;

    for (const audience of audiences) {
      const result = await summarise(anthropic, deps.summaryModel, {
        documentTitle: extracted.title ?? item.title,
        documentBodyText: extracted.bodyText,
        sourceNameTr: 'Resmî Gazete',
        sourceUrl: item.url,
        officialRef: extracted.issueNumber ? String(extracted.issueNumber) : undefined,
        audience,
        styles,
      });

      if (result.usage) {
        const callCost = estimateCostUsd(deps.summaryModel, result.usage);
        itemCost += callCost;
        // Kept per call rather than per summary, because the call is the unit
        // that costs money: one call writes every style asked of it.
        lastUsage = result.usage;
        spend = await noteSpend(deps, {
          kind: 'summarise',
          model: deps.summaryModel,
          costUsd: callCost,
          ...(sourceId ? { sourceId } : {}),
          inputTokens: result.usage.inputTokens,
          outputTokens: result.usage.outputTokens,
          cacheReadTokens: result.usage.cacheReadTokens,
          cacheWriteTokens: result.usage.cacheWriteTokens,
        });
      }

      if (!result.ok) {
        deps.log({ event: 'summary_rejected', url: item.url, reason: result.reason, failed: result.failed });
        continue;
      }
      if (result.output.notRelevant) continue;

      for (const s of result.output.summaries) {
        summaries.push({ style: s.style, audience, subjectTr: s.subjectTr, bodyTr: s.bodyTr });
      }
      citations.push(...result.verifiedCitations.map((c) => c.quote));
      for (const c of result.verifiedCitations) {
        verifiedForPersist.push({
          quote: c.quote,
          startOffset: c.startOffset ?? null,
          endOffset: c.endOffset ?? null,
        });
      }
    }

    totalCost += itemCost - classifyCost;

    // The document is stored whether or not a summary survived - otherwise an
    // item whose summaries failed verification would be fetched and paid for
    // again on every full read. Only what survived verification becomes a
    // summary, because anything in `drafts` is something a lawyer may approve
    // without looking further.
    let draftIds: string[] = [];
    const doc = await storeDocument();
    if (doc && sourceId && summaries.length > 0) {
      // Every variant is stored, because the cache is global: the hundredth firm
      // following this regulation reads a summary already paid for. Which
      // variant each firm's draft points at is decided below, per firm.
      const stored: StoredSummary[] = [];
      for (const s of summaries) {
        const summaryId = await persistSummary(deps.db, {
          documentId: doc.id,
          style: s.style,
          audience: s.audience,
          subjectTr: s.subjectTr,
          bodyTr: s.bodyTr,
          promptVersion: PROMPT_VERSION,
          model: deps.summaryModel,
          // The producing call's usage, not this row's share of it - see the
          // comment on `ai_calls`. Zero here until 2026-09-26, on all 245 rows,
          // which made the columns look like a cost record and answer nothing.
          inputTokens: lastUsage?.inputTokens ?? 0,
          outputTokens: lastUsage?.outputTokens ?? 0,
          citations: verifiedForPersist,
        });
        stored.push({ id: summaryId, style: s.style, audience: s.audience });
      }

      draftIds = await fanOutToSubscribers(deps, sourceId, doc.id, stored);
    }

    processed.push({
      item, classification, dropped: false,
      needsTriage: needsHumanTriage(classification),
      summaries, citations, costUsd: itemCost, draftIds,
      ...(summaries.length === 0 ? { note: 'Özet doğrulamayı geçemedi — belge kaydedildi, taslak üretilmedi' } : {}),
    });
  }

  // Every index read in full is settled only if nothing on it was left.
  if (unreadKey) {
    for (const { url } of read) await markIndexUnread(deps.db, unreadKey, url, unfinished.has(url));
  }

  await deps.db.execute(sql`
    update crawl_runs
      set finished_at = now(), outcome = 'success', plan_used = ${planUsed}::fallback_plan,
          documents_found = ${itemsListed}, documents_new = ${documentsStored},
          -- Kept rather than only logged (20260918150000): a number nobody
          -- stores is a number nobody notices until the invoice.
          cost_usd = ${totalCost},
          notes_tr = ${
            `${read.length} fihrist okundu, ${candidates.length} yeni kalem, ` +
            `${itemsAlreadyRead} zaten kayıtlı` +
            (leftForNextPass > 0 ? `, ${leftForNextPass} sonraki geçişe kaldı` : '') +
            (halted ? ' — harcama sigortası attı, özetleme durduruldu.' : '.')
          }
    where id = ${crawlRunId}::uuid
  `);

  return {
    date,
    issueNumber: today?.issueNumber ?? null,
    itemsInIndex: today?.items.length ?? 0,
    itemsAfterStructuralFilter: read.reduce((n, r) => n + relevantItems(r.fihrist).length, 0),
    processed,
    documentsStored,
    documentsAlreadyKnown,
    totalCostUsd: totalCost,
    miscNoticesUrl:
      today?.items.find((item) => item.section === 'ilan' && /Çeşitli\s+İl[aâ]nlar/i.test(item.title))
        ?.url ?? null,
    indexesRead: read.map((r) => r.url),
    itemsAlreadyRead,
    leftForNextPass,
  };
}

/* ------------------------------------------------------------------ *
 * The Gazette's indexes: which to read, and in what state.
 * ------------------------------------------------------------------ */

/** A calendar date moved by whole days. `YYYY-MM-DD` in, `YYYY-MM-DD` out. */
export function shiftIsoDate(isoDate: string, days: number): string {
  const d = new Date(`${isoDate}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/**
 * Where an index stands: never read, read and finished, or read with items left.
 */
export async function indexState(
  db: PipelineDeps['db'],
  sourceId: string,
  url: string,
): Promise<'new' | 'settled' | 'unread'> {
  const rows = await db.execute<{ unread: boolean }>(sql`
    select unread_items as unread from index_fingerprints
     where source_id = ${sourceId}::uuid and url = ${url}
  `);
  if (!rows[0]) return 'new';
  return rows[0].unread ? 'unread' : 'settled';
}

/**
 * Does yesterday's index need its one look after midnight?
 *
 * Only for a day we were already reading - a fresh install does not reach
 * back - and only if the last look was before today began in Istanbul.
 */
export async function needsLastLook(
  db: PipelineDeps['db'],
  sourceId: string,
  url: string,
  today: string,
): Promise<boolean> {
  const rows = await db.execute<{ stale: boolean }>(sql`
    select last_checked_at < (${today}::date)::timestamp at time zone 'Europe/Istanbul' as stale
      from index_fingerprints
     where source_id = ${sourceId}::uuid and url = ${url}
  `);
  return rows[0]?.stale === true;
}

/** How far back the Gazette's unread issues are still read. */
const GAZETTE_BACKLOG_DAYS = 7;

/**
 * Earlier issues and supplements that still have unread items, newest first.
 *
 * A week, then they are left: past that, a regulation is not news, and an index
 * that cannot be finished in a week has a problem an operator should see - the
 * miss detector reads the same table.
 */
export async function gazetteBacklog(
  db: PipelineDeps['db'],
  sourceId: string,
  today: string,
): Promise<string[]> {
  const oldest = shiftIsoDate(today, -GAZETTE_BACKLOG_DAYS);
  const rows = await db.execute<{ url: string }>(sql`
    select url from index_fingerprints
     where source_id = ${sourceId}::uuid and unread_items
       and (url like ${`${RG_BASE}/fihrist?tarih=%`} or url like ${`${RG_BASE}/eskiler/%`})
  `);
  // Newest issue first, whichever route found it.
  return rows
    .map((r) => ({ url: r.url, date: gazetteIndexDate(r.url) }))
    .filter((r): r is { url: string; date: string } => r.date !== null && r.date >= oldest)
    .sort((a, b) => b.date.localeCompare(a.date) || b.url.localeCompare(a.url))
    .map((r) => r.url);
}

/** The issue date of a Gazette index on either route, or null for anything else. */
export function gazetteIndexDate(url: string): string | null {
  if (url.startsWith(`${RG_BASE}/fihrist?`)) return /tarih=(\d{4}-\d{2}-\d{2})/.exec(url)?.[1] ?? null;
  return classicIndexDate(url);
}

/**
 * Why plan A's page, rather than the Gazette, looks broken - or null when plan B
 * would not help or must not be tried.
 *
 * Tried: an empty parse (a challenge page, or a redesign that lost the heading),
 * a 404 and a 5xx - the dynamic `/fihrist` failing while the static archive
 * serves - and an issue that reads but lists nothing, which is the recorded
 * redesign (`fihrist-yeniden-tasarim.html`) and not a quiet day: the Gazette
 * does not publish an empty issue.
 *
 * Not tried: a 403 or 401 and a 429 or 503 - the host said no, or said slow
 * down, and answering either by another path is evasion; a timeout or a failed
 * connection, because the archive is on the same host; and a refusal by our own
 * politeness layer or by robots.txt.
 */
export function planBReason(result: PoliteIndexResult<Fihrist>): FailureKind | null {
  if (result.ok) {
    if (result.unchanged) return null;
    return result.value.items.length === 0 && result.value.supplements.length === 0 ? 'empty_parse' : null;
  }
  if (result.reason === 'empty_parse') return 'empty_parse';
  if (result.reason === 'fetch' && (result.kind === 'not_found' || result.kind === 'server_error')) {
    return result.kind;
  }
  return null;
}

/**
 * An alert about the Gazette's route, decided by `decideAlert` - the policy in
 * @mr/fetcher written for exactly this (rescued by a fallback, chain exhausted,
 * a failure that never heals) and, until plan B existed, called by nothing.
 */
async function gazetteRouteAlert(
  deps: PipelineDeps,
  sourceId: string | null,
  windows: readonly PublicationWindow[],
  kind: FailureKind,
  mode: 'rescued' | 'exhausted' | 'failing',
  detailTr: string,
): Promise<void> {
  const decision = decideAlert({
    sourceKey: 'resmi-gazete',
    sourceNameTr: 'Resmî Gazete',
    isCritical: true,
    kind,
    rescuedByFallback: mode === 'rescued',
    chainExhausted: mode === 'exhausted',
    consecutiveFailures: 0,
    windows,
    now: new Date(),
  });
  if (!decision) return;
  await raiseAlert(deps.db, {
    dedupeKey: decision.dedupeKey,
    severity: decision.severity,
    messageTr: `${decision.messageTr} ${detailTr}`,
    sourceId,
    runwayMinutes: decision.runwayMinutes,
  });
  deps.log({ event: 'gazette_route_alert', mode, kind, severity: decision.severity });
}

/** Every alert a Gazette route problem can raise, closed when plan A reads again. */
const GAZETTE_ROUTE_ALERTS = [
  'exhausted',
  'degraded',
  'empty_parse',
  'not_found',
  'server_error',
  'forbidden',
  'empty-index',
].map((suffix) => `resmi-gazete:${suffix}`);

async function resolveGazetteRouteAlerts(deps: PipelineDeps): Promise<void> {
  await resolveAlerts(
    deps.db,
    GAZETTE_ROUTE_ALERTS,
    'Fihrist sayfası yeniden okunuyor; A planına dönüldü, otomatik kapatıldı.',
  );
}

/**
 * An item we will not read, stored so it is not requested again.
 *
 * Named and linked for the lawyer: a decision we cannot read is a decision they
 * should know exists. The URL is in the body so two unreadable items never
 * share a content hash and collapse into one row.
 */
async function recordUnreadableItem(
  deps: PipelineDeps,
  sourceId: string,
  item: FihristItem,
  issueDate: string,
  reasonTr: string,
): Promise<number> {
  const doc = await upsertDocument(deps.db, {
    sourceId,
    sourceUrl: item.url,
    fetchedFromUrl: item.url,
    title: item.title || '(başlıksız)',
    officialRef: null,
    publishedAt: new Date(`${issueDate}T00:00:00+03:00`),
    retrievedVia: 'structured/a',
    bodyText: `[Okunamadı: ${reasonTr}] ${item.title} — ${item.url}`,
  });
  return doc.alreadyKnown ? 0 : 1;
}

export interface MevzuatResult {
  date: string;
  /** How many instruments the institution listed as updated today. */
  listed: number;
  /** How many of those we had not already recorded for today. */
  recorded: number;
}

/**
 * One pass over the Mevzuat Bilgi Sistemi.
 *
 * Much smaller than the Gazette pass, and deliberately so: this source produces
 * no documents, no classifications and no summaries. It answers one question the
 * Gazette cannot - which consolidated instrument now reads differently - and the
 * answer is a list of names and links with no body behind it. Nothing here calls
 * a model, so a pass costs one request and nothing else.
 *
 * The whole list is read every time rather than diffed against the last pass.
 * The institution rewrites the table as the day goes on, and an instrument added
 * at 16:00 is not visible at 10:00; taking the list whole and letting the unique
 * index absorb the repeats means a late addition is caught without keeping any
 * state between passes.
 */
export async function runMevzuat(deps: PipelineDeps, date: string): Promise<MevzuatResult> {
  const source = await deps.db.execute<{ id: string }>(
    sql`select id from sources where key = 'mevzuat-bilgi-sistemi'`,
  );
  const sourceId = source[0]?.id ?? null;

  const run = await deps.db.execute<{ id: string }>(sql`
    insert into crawl_runs (source_id, within_window) values (${sourceId}::uuid, true) returning id
  `);
  const crawlRunId = run[0]?.id ?? null;

  // Parsing is the fetch's success test. mevzuat.gov.tr sits behind a WAF and a
  // challenge page returns 200 with no table in it; counting that as success
  // would keep us requesting a host that is refusing us.
  const result = await politeFetchIndex(deps, MEVZUAT_HOME, sourceId, crawlRunId, (body) => {
    const html = new TextDecoder('utf-8').decode(body);
    // An empty table is a quiet day, not a failure - so the gate asks whether the
    // tab is there, not whether it has rows in it.
    return looksLikeGuncellenenler(html) ? parseGuncellenenler(html) : null;
  });

  if (!result.ok) {
    const notes: Record<PoliteFailure, string> = {
      politeness: 'Sayfa çekilemedi: nezaket katmanı izin vermedi (bütçe, pencere veya devre kesici).',
      fetch: 'Sayfa çekilemedi: istek başarısız.',
      empty_parse: 'Sayfa geldi ama güncellenenler tablosu yok — engelleme sayfası olabilir.',
      robots_excluded: 'Sayfa çekilmedi: kurumun robots.txt dosyası bu yolu kapatmış.',
    };
    await deps.db.execute(sql`
      update crawl_runs set finished_at = now(), outcome = 'exhausted',
        notes_tr = ${notes[result.reason]} where id = ${crawlRunId}::uuid
    `);
    throw new Error(`mevzuat home page could not be fetched: ${result.reason}`);
  }

  // Unchanged since the last poll. The institution rewrites this table as the
  // day goes on, so an unchanged page is a genuine answer - nothing has been
  // consolidated since we last asked - and it costs one 304.
  if (result.unchanged) {
    await deps.db.execute(sql`
      update crawl_runs
         set finished_at = now(), outcome = 'success', plan_used = 'a',
             documents_found = 0, documents_new = 0,
             notes_tr = ${'Güncellenenler tablosu değişmemiş (koşullu istek).'}
       where id = ${crawlRunId}::uuid
    `);
    return { date, listed: 0, recorded: 0 };
  }

  const updates = result.value;
  const recorded =
    sourceId === null
      ? { seen: updates.length, inserted: 0 }
      : await recordLegislationUpdates(deps.db, sourceId, date, updates);

  await deps.db.execute(sql`
    update crawl_runs
      set finished_at = now(), outcome = 'success', plan_used = 'a',
          documents_found = ${updates.length}, documents_new = ${recorded.inserted}
    where id = ${crawlRunId}::uuid
  `);

  return { date, listed: updates.length, recorded: recorded.inserted };
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
