import { sql } from 'drizzle-orm';
import {
  cachedRobots,
  createDraftAndQueueTargeting,
  orgsSubscribedTo,
  recordLegislationUpdates,
  storeRobots,
  type Database,
} from '@mr/db';
import { contentHash } from '@mr/core';
import {
  bumpUseCount,
  findCachedSummaries,
  findDocumentByText,
  persistSummary,
  upsertDocument,
  upsertTags,
} from './persist.js';
import {
  CRAWLER_UA,
  domainOf,
  type BrowserPool,
  fetchOnce,
  looksLikeRobots,
  parseRobots,
  pathVerdict,
  robotsPath,
  type CrawlerIdentity,
  type FetchOutcome,
} from '@mr/fetcher';
import {
  extractItem,
  extractPdf,
  looksExtracted,
  looksLikeFihrist,
  looksLikeGuncellenenler,
  parseFihrist,
  parseGuncellenenler,
  relevantItems,
  type FihristItem,
} from '@mr/sources';
import {
  createOpenAiClassifier,
  shouldDrop,
  needsHumanTriage,
  summarise,
  createAnthropic,
  estimateCostUsd,
  estimateClassifyCostUsd,
  transcribePdf,
  type Classification,
  type SummaryStyle,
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
): Promise<{ allowed: boolean; source: 'cache' | 'fetched'; state: 'present' | 'absent' }> {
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
    return { allowed: true, source: from, state: 'absent' };
  }

  const file = parseRobots(state.body);
  return {
    allowed: pathVerdict(file, robotsPath(url), CRAWLER_UA) === 'allowed',
    source: from,
    state: 'present',
  };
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
  | { ok: false; reason: PoliteFailure };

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
  | { ok: false; reason: PoliteFailure };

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
): Promise<PoliteIndexResult<T>> {
  const domain = domainOf(url);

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
    await deps.db.execute(sql`
      select app.raise_alert(
        ${`robots:${domain}`},
        ${'warning'}::alert_severity,
        ${
          `${domain} robots.txt dosyası taradığımız bir yolu kapatmış: ${url}. ` +
          'İstek yapılmadı. Kurumun dosyasını okuyup başka bir yol sunulup ' +
          'sunulmadığına bakılmalı; aksi hâlde bu kaynak sessizce durur.'
        },
        ${sourceId}::uuid
      )
    `);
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

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    // The budget is the domain's, not this source's. Two sources on one host
    // share a bucket, and passing a per-source figure let each of them believe it
    // had a full allowance - quietly doubling the ceiling for exactly the hosts
    // there is most reason to be careful with. `least` keeps whichever of the
    // configured and the catalogued limit is stricter.
    const rows = await deps.db.execute<{ ok: boolean }>(sql`
      select app.acquire_domain_lease(
        ${domain}, ${deps.workerId},
        ${`${Math.ceil(deps.minDelayMs / 1000)} seconds`}::interval,
        least(app.domain_daily_budget(${domain}), ${deps.dailyBudget})
      ) as ok
    `);
    if (rows[0]?.ok) {
      claimed = true;
      break;
    }
    if (attempt < maxAttempts) {
      // Sleep the full politeness delay, plus a little, so the next attempt is
      // past `next_allowed_at` rather than racing it.
      await sleep(deps.minDelayMs + 250);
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

  const outcome = await (async (): Promise<FetchOutcome> => {
    if (strategy !== 'browser') {
      return fetchOnce(url, {
        identity: deps.identity,
        timeoutMs: 30_000,
        ...(request?.method ? { method: request.method } : {}),
        ...(request?.body !== undefined ? { body: request.body } : {}),
        ...(request?.contentType ? { contentType: request.contentType } : {}),
        ...(request?.headers ? { headers: request.headers } : {}),
        ...(previous?.etag ? { ifNoneMatch: previous.etag } : {}),
        ...(previous?.last_modified ? { ifModifiedSince: previous.last_modified } : {}),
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

  // Servers that offer no validators at all - the Gazette returns `no-store` -
  // still cost only the download. Comparing the hash skips the parse, both model
  // calls and every write behind them, which is where the real expense lives.
  const bodyHash = outcome.body
    ? contentHash(new TextDecoder('latin1').decode(outcome.body))
    : null;
  const sameAsLast = conditional && bodyHash !== null && bodyHash === previous?.content_hash;

  // Parse before releasing the lease, so the breaker judges the content rather
  // than the status line. A parser that throws is an unusable response too, not
  // a crash: whatever came back was not the page we asked for.
  let parsed: T | null = null;
  if (outcome.ok && outcome.body && !sameAsLast) {
    try {
      parsed = await parse(outcome.body);
    } catch (error) {
      deps.log({ event: 'parse_threw', url, error: String(error) });
      parsed = null;
    }
  }

  const emptyParse = outcome.ok && outcome.body != null && parsed === null && !sameAsLast;
  // An unchanged page is a successful request. Counting it as a failure would
  // open the circuit breaker on the quietest, healthiest sources we have.
  const succeeded = outcome.ok && (parsed !== null || sameAsLast);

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
  await deps.db.execute(sql`
    select app.release_domain_lease(
      p_domain      => ${domain},
      p_succeeded   => ${succeeded},
      p_retry_after => ${
        outcome.retryAfterMs ? `${Math.ceil(outcome.retryAfterMs / 1000)} seconds` : null
      }::interval,
      p_rate_limited => ${outcome.failureKind === 'rate_limited'}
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
    return { ok: false, reason: 'fetch' };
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
    deps.log({ event: 'browser_rendered', url, domain, subrequests, ms: outcome.durationMs });
  }

  if (conditional && sourceId) {
    await deps.db.execute(sql`
      select app.record_index_check(
        ${sourceId}::uuid, ${url}, ${sameAsLast ? 'same_hash' : 'changed'},
        ${outcome.etag ?? null}, ${outcome.lastModified ?? null}, ${bodyHash}
      )
    `);
  }

  if (sameAsLast) {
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
): Promise<PoliteIndexResult<T>> {
  return runFetch(
    deps, url, sourceId, crawlRunId, parse, plan, true, strategy, browserWait, request,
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
}

export async function runResmiGazete(
  deps: PipelineDeps,
  date: string,
  options: { maxItems?: number; styles?: SummaryStyle[] } = {},
): Promise<PipelineResult> {
  const styles = options.styles ?? (['flash', 'executive', 'action_list'] as SummaryStyle[]);

  const source = await deps.db.execute<{ id: string }>(
    sql`select id from sources where key = 'resmi-gazete'`,
  );
  const sourceId = source[0]?.id ?? null;

  const run = await deps.db.execute<{ id: string }>(sql`
    insert into crawl_runs (source_id, within_window) values (${sourceId}::uuid, true) returning id
  `);
  const crawlRunId = run[0]?.id ?? null;

  // The index is UTF-8 even though the item pages are Windows-1254. Parsing runs
  // inside the polite fetch so that a challenge page - 200 OK, no gazette in it -
  // is recorded as a failure and counts towards the circuit breaker.
  const indexResult = await politeFetchIndex(
    deps,
    `${RG_BASE}/fihrist?tarih=${date}`,
    sourceId,
    crawlRunId,
    (body) => {
      const parsed = parseFihrist(new TextDecoder('utf-8').decode(body), date);
      return looksLikeFihrist(parsed) ? parsed : null;
    },
  );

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

  // The index for this date has not moved since we last looked. Nothing was
  // published in between, so there is nothing to parse, classify or summarise -
  // and the pass ends having spent one conditional request.
  //
  // This is what lets the off-window probe run hourly instead of four-hourly. A
  // supplementary issue that appears at five in the afternoon used to be able to
  // hide until the evening; now the longest it can hide is until the next hour.
  if (indexResult.unchanged) {
    await deps.db.execute(sql`
      update crawl_runs
         set finished_at = now(), outcome = 'success', plan_used = 'a',
             documents_found = 0, documents_new = 0,
             notes_tr = ${'Fihrist değişmemiş (koşullu istek) — ayrıştırma ve model çağrısı yapılmadı.'}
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
    };
  }

  const fihrist = indexResult.value;

  /**
   * An index that read its own heading and listed nothing.
   *
   * `looksLikeFihrist` accepts this on purpose: the heading proves we reached
   * the right page, and calling it a parse failure would trip the circuit
   * breaker and stop the source for a day over a quiet afternoon. But it is also
   * exactly what a redesign looks like from here - the recorded regression
   * fixture `fihrist-yeniden-tasarim.html` is the real index with the item class
   * renamed, and it lands in this branch - and the Gazette does not publish
   * nothing on a weekday.
   *
   * So the crawl succeeds and somebody is told. Without this the only detector
   * is the silence check, which waits three times the source's typical gap: for
   * a daily gazette, three days of publishing nothing to anyone.
   */
  if (fihrist.items.length === 0) {
    await deps.db.execute(sql`
      select app.raise_alert(
        ${'resmi-gazete:empty-index'},
        ${'p2'}::alert_severity,
        ${`Resmî Gazete fihristi okundu (sayı ${fihrist.issueNumber ?? '?'}) ama içinde hiç kalem yok. ` +
          'Sayfanın yapısı değişmiş olabilir — ayrıştırıcı sessizce boş dönüyor. ' +
          'Tatil günü ise normaldir; iş gününde değildir.'},
        ${sourceId}::uuid,
        NULL
      )
    `);
    deps.log({ event: 'fihrist_empty', date, issueNumber: fihrist.issueNumber });
  }

  const candidates = relevantItems(fihrist).slice(0, options.maxItems ?? 3);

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

  for (const item of candidates) {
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
        note: notes[itemResult.reason],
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

    const extracted: { title: string | null; issueNumber: number | null; bodyText: string; docType: string | null } = {
      title: raw.title,
      issueNumber: raw.issueNumber,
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
        processed.push({
          item, classification: null, dropped: false,
          // Not triage: nothing is broken, and flagging it would train an
          // operator to ignore the flag. It is a property of how the Gazette
          // publishes, and the lawyer still gets the item and its link.
          needsTriage: false,
          summaries: [], citations: [], costUsd: 0, draftIds: [],
          note: transcription.reasonTr ?? raw.noteTr ?? 'PDF gövdesi taranmış görüntü; özet üretilmedi.',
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
          ['entrepreneur', 'investor'],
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
      processed.push({
        item, classification: null, dropped: false, needsTriage: true,
        summaries: [], citations: [], costUsd: 0, draftIds: [],
        note: 'Sınıflandırma başarısız — insan kontrolü gerekiyor',
      });
      continue;
    }
    const classifyCost = estimateClassifyCostUsd(deps.classifyModel, classifyUsage);
    totalCost += classifyCost;

    if (shouldDrop(classification)) {
      processed.push({
        item, classification, dropped: true, needsTriage: false,
        summaries: [], citations: [], costUsd: classifyCost, draftIds: [],
        note: 'Kimseyi ilgilendirmiyor — özetlenmedi',
      });
      continue;
    }

    // Which audiences this document actually speaks to.
    const audiences =
      classification.audience === 'both'
        ? (['entrepreneur', 'investor'] as const)
        : ([classification.audience] as ('entrepreneur' | 'investor')[]);

    const summaries: ProcessedItem['summaries'] = [];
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

      if (result.usage) itemCost += estimateCostUsd(deps.summaryModel, result.usage);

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

    // Persist only what survived verification. A summary that failed its
    // citation check must not reach the database, because anything in `drafts`
    // is something a lawyer may approve without looking further.
    let draftIds: string[] = [];
    if (!deps.dryRun && sourceId && summaries.length > 0) {
      const doc = await upsertDocument(deps.db, {
        sourceId,
        sourceUrl: item.url,
        fetchedFromUrl: item.url,
        title: extracted.title ?? item.title,
        officialRef: extracted.issueNumber ? String(extracted.issueNumber) : null,
        publishedAt: fihrist.date ? new Date(`${fihrist.date}T00:00:00+03:00`) : null,
        retrievedVia: 'structured/a',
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
        urgency: classification.urgency,
        effectiveFrom: classification.effectiveFrom ? new Date(classification.effectiveFrom) : null,
        confidence: classification.confidence,
        classifierVersion: deps.classifyModel,
      });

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
          inputTokens: 0,
          outputTokens: 0,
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
    });
  }

  await deps.db.execute(sql`
    update crawl_runs
      set finished_at = now(), outcome = 'success', plan_used = 'a',
          documents_found = ${fihrist.items.length}, documents_new = ${documentsStored}
    where id = ${crawlRunId}::uuid
  `);

  return {
    date,
    issueNumber: fihrist.issueNumber,
    itemsInIndex: fihrist.items.length,
    itemsAfterStructuralFilter: relevantItems(fihrist).length,
    processed,
    documentsStored,
    documentsAlreadyKnown,
    totalCostUsd: totalCost,
    miscNoticesUrl:
      fihrist.items.find((item) => item.section === 'ilan' && /Çeşitli\s+İl[aâ]nlar/i.test(item.title))
        ?.url ?? null,
  };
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
