import { sql } from 'drizzle-orm';
import {
  extractArticle,
  extractPdf,
  looksLikeArticle,
  readInlineContent,
  type AnnouncementItem,
  type ArticleExtraction,
} from '@mr/sources';
import {
  createOpenAiClassifier,
  createAnthropic,
  estimateClassifyCostUsd,
  estimateCostUsd,
  summarise,
  summaryLensesFor,
  transcribePdf,
  type TokenUsage,
} from '@mr/ai';
import type { SummaryStyle } from '@mr/core';
import { aiSpendState, raiseAlert, resolveAlerts } from '@mr/db';
import { decideAlert, type FailureKind } from '@mr/fetcher';
import { noteSpend } from './spend.js';
import {
  bumpUseCount,
  findCachedSummaries,
  findCollectionByUrl,
  findDocumentByUrl,
  persistSummary,
  upsertDocument,
  upsertTags,
} from './persist.js';
import {
  decideFailedItem,
  fanOutToSubscribers,
  indexHasUnreadItems,
  markIndexUnread,
  politeFetch,
  politeFetchIndex,
  PROMPT_VERSION,
  recentFailureCounts,
  type FetchRequest,
  type PipelineDeps,
  type PoliteFailure,
  type StoredSummary,
} from './pipeline.js';

/**
 * One pass over an institution that publishes an announcement list.
 *
 * The Gazette has its own pass because a gazette issue is a structured document
 * with sections, item types and a deterministic URL per date. Nineteen other
 * institutions do something much simpler and all do it the same way: a page of
 * links, newest first, each leading to a decision or a circular.
 *
 * Writing that pass nineteen times is how a codebase ends up with nineteen
 * subtly different definitions of "already seen". So it is written once and a
 * source supplies four things: where its lists are, how to read one, how to tell
 * a real list from a maintenance page, and what it is called.
 *
 * Three properties matter more than the parsing, and all three are here rather
 * than in the per-source parsers, precisely so that no parser can forget one:
 *
 *  - The index check is conditional, so an unchanged list costs one 304.
 *  - An item already in `documents` is skipped without a request. An
 *    announcement sits on its list for a week; re-fetching all ten of them every
 *    hour would be forty requests a day per source, spent to learn nothing.
 *  - Nothing is summarised that was not read. A link we could not open produces
 *    a note, not a summary.
 */

/**
 * The failures of a list that do not heal by themselves: a refusal, a page
 * that no longer parses, a redirect to a private address, an answer too large
 * to hold. robots.txt is one too, and raises its own alert where it is read.
 */
const LIST_ALERT_KINDS: readonly FailureKind[] = ['forbidden', 'empty_parse', 'blocked_address', 'too_large'];

/** One alert per list: a source's other lists may be fine. */
function listAlertKey(spec: AnnouncementSourceSpec, index: AnnouncementIndex): string {
  return spec.indexes.length > 1 ? `${spec.key}#${index.url}` : spec.key;
}

/**
 * Say at once that a list has failed in a way that will not fix itself.
 *
 * Neither of the other two alarms would. A source with three lists keeps
 * producing from the two that work, so the silence check never fires; and
 * their successes reset the domain's failure count, so the circuit breaker
 * never opens. Five sources have more than one list (2026-09-14: BDDK four,
 * GİB three, KVKK, HMB and Danıştay two), and a redesign of one of them would
 * have been found by a lawyer asking why the drafts had stopped. The policy is
 * `decideAlert`'s, which leaves a timeout or a 5xx to the circuit breaker and
 * speaks now for the kinds that never heal.
 */
async function alertOnListFailure(
  deps: PipelineDeps,
  spec: AnnouncementSourceSpec,
  index: AnnouncementIndex,
  sourceId: string | null,
  failure: { reason: PoliteFailure; kind?: FailureKind | undefined },
): Promise<void> {
  // Our own politeness is the system working; robots.txt has alerted already.
  if (failure.reason === 'politeness' || failure.reason === 'robots_excluded') return;
  const kind = failure.reason === 'empty_parse' ? 'empty_parse' : failure.kind;
  if (!kind || !LIST_ALERT_KINDS.includes(kind)) return;

  const decision = decideAlert({
    sourceKey: listAlertKey(spec, index),
    sourceNameTr: spec.indexes.length > 1 ? `${spec.nameTr} — ${index.labelTr}` : spec.nameTr,
    isCritical: false,
    kind,
    rescuedByFallback: false,
    chainExhausted: false,
    consecutiveFailures: 0,
    windows: [],
    now: new Date(),
  });
  if (!decision) return;
  await raiseAlert(deps.db, {
    dedupeKey: decision.dedupeKey,
    severity: decision.severity,
    messageTr: `${decision.messageTr} Liste: ${index.url}`,
    sourceId,
    runwayMinutes: decision.runwayMinutes,
  });
}

export interface AnnouncementIndex {
  url: string;
  /** What this list is, in the institution's own words. Shown to the operator. */
  labelTr: string;
}

export interface AnnouncementSourceSpec {
  /** Matches `sources.key`. */
  key: string;
  /** The institution's name as a lawyer would write it in a citation. */
  nameTr: string;
  /**
   * Usually one, sometimes two. KVKK splits its general rulings from its
   * individual ones and a firm needs both; they share markup, so they share a
   * parser and differ only by URL.
   */
  indexes: readonly AnnouncementIndex[];
  parse: (html: string, baseUrl: string) => AnnouncementItem[];
  looksLikeIndex: (html: string) => boolean;
  /**
   * Cut one fetched document into the several it actually contains.
   *
   * Some institutions do not publish decisions one at a time. SPK meets and
   * prints the whole week as one numbered PDF; a summary over that failed its
   * citation check for the right reason, because no sentence of a collection
   * supports a claim about the collection.
   *
   * A source that returns parts gets one document, one classification and one
   * summary per part. Absent - the normal case - the fetched document is itself
   * the document.
   */
  split?: (bodyText: string) => { key: string; titleSuffixTr: string; text: string }[];
  /** Non-UTF-8 list pages exist; none of the three we start with need this. */
  charset?: string;
  /**
   * How to get the list page.
   *
   * `browser` is the last resort and the contract requires showing that an
   * e-bulletin and a structured endpoint were both impossible first. It is set
   * per source rather than guessed per request, so that a source whose list
   * needs scripts fails loudly when the browser is unavailable instead of
   * quietly parsing an empty application shell - which looks exactly like a
   * broken parser and costs somebody a day.
   */
  channel?: 'structured' | 'browser';
  /** What proves the rendered list arrived. Browser channel only. */
  browserWait?: { selector?: string; settleMs?: number };
  /**
   * How to ask for a list, when a GET of its URL is not how the institution
   * publishes it. The Anayasa Mahkemesi's list is the answer to a POST.
   */
  indexRequest?: (index: AnnouncementIndex) => FetchRequest & { url?: string };
  /**
   * How to ask for one item, and how to read the answer.
   *
   * Both or neither. Without them an item is fetched with a GET of its URL and
   * read as a page or a PDF; with them the item's URL stays the citable one a
   * lawyer opens, and the request that actually carries its text can go
   * somewhere else entirely.
   */
  itemRequest?: (item: AnnouncementItem) => (FetchRequest & { url: string }) | null;
  readItem?: (body: Uint8Array) => { title: string | null; bodyText: string } | null;
  /**
   * The publication date printed on an item's own page, for a list that does
   * not date its rows.
   *
   * Ticaret Bakanlığı's list is titles and links only, so every one of its
   * documents was stored undated: the freshness horizon could not tell last
   * week from last year, and the compliance calendar could not tell a date the
   * announcement sets from one it recounts. The page prints the date above the
   * text, and that is the only place it is read from - a date found in the
   * sentences is what the announcement is about, not when it was published.
   *
   * Used only where the list gave no date: a list that dates its rows is the
   * institution's own answer and is not second-guessed.
   */
  detailPublishedAt?: (html: string) => string | null;
  /**
   * A reason not to send this text to a model, or null to proceed.
   *
   * For channels that carry registry-like notices, where a private individual
   * may be named. Red line #1: no personal data goes to a model. A text the
   * guard refuses is recorded and linked for the lawyer, and never classified
   * or summarised.
   */
  guardText?: (text: string) => string | null;
  /**
   * Whether an item may be requested at all. Default true.
   *
   * False for an institution whose list we may read and whose documents we may
   * not - Sanayi Bakanlığı's list comes from an open API, its pages and files
   * from a WAF that turns us away. Everything the pass needs must then be in the
   * list answer: an item with a readable body there is read, and any other item
   * becomes a title notice. Stated on the spec rather than left to each parser,
   * so a parser change can never turn into requests the source forbids.
   */
  fetchItems?: boolean;
  /**
   * Whether a scanned PDF may be transcribed. Default true.
   *
   * Transcription sends the page image to a model, and a picture cannot be
   * checked for personal data before it is read. A channel with a text guard
   * therefore turns this off: a scan there is recorded and linked, unread.
   */
  transcribeScans?: boolean;
  /**
   * How far back an item's date may lie and still be read, when not the default.
   *
   * For lists dated by decision rather than by publication. The high courts put
   * a decision in their databases months after it was taken - Yargıtay's newest
   * General Assembly decisions were ten weeks old on the day they appeared,
   * Danıştay's board decisions eight months - and a sixty-day horizon would skip
   * every one of them as history the day it became news. The list's first page
   * still bounds how far back a first pass reaches.
   */
  horizonDays?: number;
}

export interface AnnouncementItemOutcome {
  item: AnnouncementItem;
  /** What happened, in one phrase, for the run log. */
  noteTr: string;
  summaries: number;
  draftIds: string[];
  costUsd: number;
}

export interface AnnouncementResult {
  sourceKey: string;
  /** Lists that answered 304 or hashed the same. The cheap, common case. */
  indexesUnchanged: number;
  /** Items the lists offered, across every list. */
  listed: number;
  /** Items we had already stored, skipped without a request. */
  alreadyKnown: number;
  /** Items older than the freshness horizon, skipped without a request. */
  outOfHorizon: number;
  /** Items this pass fetched and read. */
  fetched: number;
  /** Items turned into title notices, with no request made for the document. */
  noticed: number;
  /**
   * Items left for the next pass - the cap, a refused lease, a request or a
   * classifier that failed and will be tried again. Their lists are marked as
   * having unread items, so the next pass reads them whatever their fingerprint
   * says.
   */
  leftForNextPass: number;
  documentsStored: number;
  outcomes: AnnouncementItemOutcome[];
  totalCostUsd: number;
}

/**
 * Has this index been read before?
 *
 * For indexes that do not change once published - a day's Gazette notices are
 * fixed the moment the issue appears - one read is all they need, and asking
 * again every pass would spend a request from a host's daily budget to learn
 * nothing. The Gazette's is ten a day.
 */
export async function indexAlreadyRead(db: PipelineDeps['db'], url: string): Promise<boolean> {
  const rows = await db.execute<{ one: number }>(
    sql`select 1 as one from index_fingerprints where url = ${url} limit 1`,
  );
  return rows.length > 0;
}

/** How far back an item may be dated and still be read. See the check in the pass. */
export const DEFAULT_HORIZON_DAYS = 60;

/** `YYYY-MM-DD` older than `days` before `now`, in Istanbul's calendar. */
export function isBeyondHorizon(publishedAt: string, days: number, now: Date): boolean {
  const published = Date.parse(`${publishedAt}T00:00:00+03:00`);
  if (Number.isNaN(published)) return false;
  return now.getTime() - published > days * 24 * 60 * 60 * 1000;
}

export async function runAnnouncementSource(
  deps: PipelineDeps,
  spec: AnnouncementSourceSpec,
  options: { maxItems?: number; styles?: SummaryStyle[]; horizonDays?: number; now?: Date } = {},
): Promise<AnnouncementResult> {
  const styles = options.styles ?? (['flash', 'executive'] as SummaryStyle[]);
  const maxItems = options.maxItems ?? 3;
  const horizonDays = options.horizonDays ?? spec.horizonDays ?? DEFAULT_HORIZON_DAYS;
  const now = options.now ?? new Date();

  const sourceRows = await deps.db.execute<{ id: string }>(
    sql`select id from sources where key = ${spec.key}`,
  );
  const sourceId = sourceRows[0]?.id ?? null;

  const run = await deps.db.execute<{ id: string }>(sql`
    insert into crawl_runs (source_id, within_window) values (${sourceId}::uuid, true) returning id
  `);
  const crawlRunId = run[0]?.id ?? null;

  const result: AnnouncementResult = {
    sourceKey: spec.key,
    indexesUnchanged: 0,
    listed: 0,
    alreadyKnown: 0,
    outOfHorizon: 0,
    fetched: 0,
    noticed: 0,
    leftForNextPass: 0,
    documentsStored: 0,
    outcomes: [],
    totalCostUsd: 0,
  };

  const decoder = new TextDecoder(spec.charset ?? 'utf-8');

  /* --------------------------- the lists --------------------------- */

  const candidates: { item: AnnouncementItem; indexUrl: string }[] = [];
  let anyIndexRead = false;

  // Lists read in full this pass, keyed as their fingerprints are: by the URL
  // the request went to. Whether each still has unread items is written back
  // at the end.
  const readIndexes = new Set<string>();
  const unreadKey = sourceId && !deps.dryRun ? sourceId : null;

  for (const index of spec.indexes) {
    const listRequest = spec.indexRequest?.(index);
    const fetchUrl = listRequest?.url ?? index.url;
    // The last pass left items on this list unread. Read it in full whatever
    // its fingerprint says: an unchanged list is not a finished one.
    const force = unreadKey ? await indexHasUnreadItems(deps.db, unreadKey, fetchUrl) : false;
    const indexResult = await politeFetchIndex(
      deps,
      fetchUrl,
      sourceId,
      crawlRunId,
      (body) => {
        const html = decoder.decode(body);
        // Parsing is the fetch's success test. A WAF challenge and a maintenance
        // notice both arrive as 200, and a crawler that counts those as success
        // keeps hammering the site that is refusing it. It is also what catches a
        // render that finished before the list did.
        return spec.looksLikeIndex(html) ? spec.parse(html, index.url) : null;
      },
      'a',
      spec.channel ?? 'structured',
      spec.browserWait,
      listRequest,
      force,
    );

    if (!indexResult.ok) {
      deps.log({
        event: 'announcement_index_failed',
        source: spec.key,
        url: index.url,
        reason: indexResult.reason,
      });
      await alertOnListFailure(deps, spec, index, sourceId, indexResult);
      continue;
    }
    anyIndexRead = true;

    // The list answered, so whatever was open about it is over.
    await resolveAlerts(
      deps.db,
      LIST_ALERT_KINDS.map((kind) => `${listAlertKey(spec, index)}:${kind}`),
      'Liste yeniden okunuyor; otomatik kapatıldı.',
    );

    if (indexResult.unchanged) {
      result.indexesUnchanged += 1;
      continue;
    }

    result.listed += indexResult.value.length;
    for (const item of indexResult.value) candidates.push({ item, indexUrl: fetchUrl });
    readIndexes.add(fetchUrl);

    // Set before any item is read and cleared only when all of them are, so a
    // pass that dies half way leaves the next one reading this list again.
    if (unreadKey && indexResult.value.length > 0) {
      await markIndexUnread(deps.db, unreadKey, fetchUrl, true);
    }
  }

  // Every list refused us. That is a failed pass, and it must be reported as one
  // so the circuit breaker and the silence check both see it - a pass that
  // quietly returns zero looks exactly like an institution having a quiet day.
  if (!anyIndexRead) {
    const notes: Record<PoliteFailure, string> = {
      politeness: 'Nezaket katmanı izin vermedi',
      fetch: 'İstek başarısız',
      empty_parse: 'Sayfa geldi ama liste yok — engelleme ya da bakım sayfası olabilir',
      robots_excluded: 'robots.txt bu yolu kapatmış',
    };
    await deps.db.execute(sql`
      update crawl_runs set finished_at = now(), outcome = 'exhausted',
        notes_tr = ${`${spec.nameTr}: hiçbir liste sayfası okunamadı.`}
      where id = ${crawlRunId}::uuid
    `);
    throw new Error(`${spec.key}: no index could be read (${Object.keys(notes).length} failure kinds possible)`);
  }

  /* --------------------------- the items --------------------------- */

  // Newest first is how every one of these institutions lists, and the parsers
  // preserve that order. Items with no date sort last rather than first: an
  // undated item is usually a standing page that drifted into the list, and
  // spending the budget on it ahead of a dated decision would be the wrong call.
  candidates.sort((a, b) => (b.item.publishedAt ?? '').localeCompare(a.item.publishedAt ?? ''));

  // Items that failed before go behind the ones never tried, so a few items a
  // server keeps refusing cannot spend every pass's cap on retries while newer
  // items wait. See `recentFailureCounts`.
  if (unreadKey && candidates.length > maxItems) {
    const failures = await recentFailureCounts(deps.db, candidates.map((c) => c.item.url));
    if (failures.size > 0) {
      const order = new Map(candidates.map((c, i) => [c, i]));
      candidates.sort(
        (a, b) =>
          (failures.get(a.item.url) ?? 0) - (failures.get(b.item.url) ?? 0) || order.get(a)! - order.get(b)!,
      );
    }
  }

  const classifier = createOpenAiClassifier({ apiKey: deps.openaiKey, model: deps.classifyModel });
  const anthropic = createAnthropic(deps.anthropicKey);

  // Lists with an item this pass did not finish. See `leftForNextPass`.
  const unfinished = new Set<string>();
  const leaveForNextPass = (indexUrl: string) => {
    unfinished.add(indexUrl);
    result.leftForNextPass += 1;
  };

  let budget = maxItems;
  for (const { item, indexUrl } of candidates) {
    // Too old to be news, and not worth a request.
    //
    // Most of these lists run back months or years, and a source's first days
    // would otherwise be spent walking backwards through them three at a time:
    // paying a model for decisions from last spring, and handing whichever firm
    // subscribed that week a stack of drafts about things long settled. Measured
    // on BDDK's first pass: 106 items across four lists, going back to 2024.
    //
    // Sixty days rather than thirty because several institutions date an item
    // by its decision rather than its publication - BDDK's "(30.07.2026- 11537)"
    // is when the Board met - and a decision posted weeks after the meeting is
    // still news the day it appears. An item with no date at all is always
    // read: not knowing its age is not evidence that it is old.
    //
    // Nothing is stored for it. No request was made, so there is no request to
    // avoid repeating; the next pass costs a date comparison.
    if (item.publishedAt && isBeyondHorizon(item.publishedAt, horizonDays, now)) {
      result.outOfHorizon += 1;
      continue;
    }

    // Before any request. This is what keeps an hourly poll of a weekly list
    // from being an hourly download of the same ten documents.
    if (sourceId && !deps.dryRun) {
      // A bulletin that is split is stored as its parts, never under its own
      // URL - asking for the URL alone would fetch it again on every full read.
      const known = spec.split
        ? await findCollectionByUrl(deps.db, item.url)
        : await findDocumentByUrl(deps.db, item.url);
      if (known) {
        result.alreadyKnown += 1;
        continue;
      }
    }

    // The cap, checked after the free skips rather than before them, so that
    // "left for the next pass" counts only items that really are waiting. The
    // next pass reads their list again because it is marked unread.
    if (budget <= 0) {
      leaveForNextPass(indexUrl);
      continue;
    }

    // What the list already gave us, read before deciding whether to ask for more.
    const inline = item.inlineHtml !== undefined ? readInlineContent(item.inlineHtml, item.url) : null;

    // A notice instead of a summary: all we may read is the title.
    //
    // Either the list says so (`AnnouncementItem.titleOnly`), or the source
    // forbids item requests and the list's own body is not enough to read. No
    // request is made for the document in either case - not by this path and not
    // by any other below it - and the item becomes a notice built from what the
    // institution's list says.
    //
    // It still spends a place in the pass: the classifier reads the title, and
    // a list of forty new titles should not become forty model calls at once.
    // It is not counted as fetched, because nothing was.
    const asNotice = item.titleOnly === true || (spec.fetchItems === false && inline?.kind !== 'text');
    if (asNotice) {
      budget -= 1;
      result.noticed += 1;
      const unitOutcome = await processUnit(deps, spec, {
        item,
        unit: {
          url: item.url,
          title: item.title,
          // Title, date and address: the date and address make two notices with
          // the same title - a recurring "Duyuru" - distinct documents, where the
          // title alone would collide on the content hash and the second one
          // would be taken for the first.
          text: [item.title, item.publishedAt ?? '', item.url].filter(Boolean).join('\n'),
        },
        sourceId, styles, classifier, anthropic, bodySource: 'published', notice: true,
      });
      result.totalCostUsd += unitOutcome.costUsd;
      result.documentsStored += unitOutcome.stored;
      result.outcomes.push(unitOutcome.outcome);
      if (unitOutcome.retry) leaveForNextPass(indexUrl);
      continue;
    }

    budget -= 1;
    result.fetched += 1;

    // Keep the bytes beside the extraction. A scanned PDF has to be handed to
    // the transcriber whole, and re-downloading it to do that would be a second
    // request for a file we already have.
    const readPdf = async (body: Uint8Array) => {
      const pdf = await extractPdf(body);
      return pdf.outcome === 'unreadable' ? null : { ...pdf, pdfBytes: body };
    };

    // An institution whose item text is the answer to a request somewhere other
    // than the item's own URL. The URL stays what a lawyer opens and what we
    // deduplicate on; the request goes where the text actually is.
    const itemRequest = spec.fetchItems === false ? null : spec.itemRequest?.(item) ?? null;
    if (itemRequest && spec.readItem) {
      const readItem = spec.readItem;
      const answered = await politeFetch(
        deps, itemRequest.url, sourceId, crawlRunId,
        (body) => readItem(body),
        'a', 'structured', itemRequest,
      );
      if (!answered.ok) {
        const notes: Record<PoliteFailure, string> = {
          politeness: 'Nezaket katmanı izin vermedi',
          fetch: 'Çekilemedi',
          empty_parse: 'Yanıt geldi ama karar metni yok',
          robots_excluded: 'robots.txt bu yolu kapatmış — istek yapılmadı',
        };
        result.outcomes.push({
          item, noteTr: notes[answered.reason], summaries: 0, draftIds: [], costUsd: 0,
        });
        const settled = await settleFailedItem(deps, item, sourceId, itemRequest.url, answered.reason);
        if (settled === 'retry') leaveForNextPass(indexUrl);
        else result.documentsStored += settled;
        continue;
      }
      const unit = {
        url: item.url,
        title: item.title || answered.value.title || '(başlıksız)',
        text: answered.value.bodyText,
      };
      const unitOutcome = await processUnit(deps, spec, {
        item, unit, sourceId, styles, classifier, anthropic, bodySource: 'published',
      });
      result.totalCostUsd += unitOutcome.costUsd;
      result.documentsStored += unitOutcome.stored;
      result.outcomes.push(unitOutcome.outcome);
      if (unitOutcome.retry) leaveForNextPass(indexUrl);
      continue;
    }

    // The body came with the list. Read it without asking again.
    //
    // The Hazine ve Maliye portal and MASAK return each post in full inside the
    // list answer, so a request for the item would be a request per item spent
    // to learn nothing. Only a post that is a wrapper around one PDF costs a
    // request, and that request is for the document itself.
    let inlineAttachment: string | null = null;
    if (inline) {
      if (inline.kind === 'unreadable') {
        // Recorded, so it is not weighed again on every pass: the list's own
        // body will not become readable by being asked twice.
        result.documentsStored += await recordUnreadable(deps, item, sourceId, inline.reasonTr);
        result.outcomes.push({ item, noteTr: inline.reasonTr, summaries: 0, draftIds: [], costUsd: 0 });
        continue;
      }

      if (inline.kind === 'text') {
        const unitOutcome = await processUnit(deps, spec, {
          item,
          unit: { url: item.url, title: item.title, text: inline.bodyText },
          sourceId, styles, classifier, anthropic, bodySource: 'published',
        });
        result.totalCostUsd += unitOutcome.costUsd;
        result.documentsStored += unitOutcome.stored;
        result.outcomes.push(unitOutcome.outcome);
        if (unitOutcome.retry) leaveForNextPass(indexUrl);
        continue;
      }

      inlineAttachment = inline.url;
      deps.log({ event: 'following_attachment', source: spec.key, url: inlineAttachment });
    }

    // Whether what is about to be fetched is a PDF. Not simply `item.isPdf`: an
    // inline wrapper's attachment is a PDF under an item that is not, and the
    // wrapper-following below would otherwise read a PDF extraction as a page
    // and look for links in it.
    const fetchingPdf = item.isPdf || inlineAttachment !== null;
    // The URL whose failures the retry rule counts: the ledger records the
    // request, and the request may have gone to an attachment.
    let requestedUrl = inlineAttachment ?? item.url;

    let fetched = fetchingPdf
      ? await politeFetch(deps, inlineAttachment ?? item.url, sourceId, crawlRunId, readPdf)
      : await politeFetch(deps, item.url, sourceId, crawlRunId, (body) => {
          const html = decoder.decode(body);
          // Kept even when it is not usable prose, so the PDF links survive: the
          // page may be a wrapper whose document is one level down.
          const article = extractArticle(html, item.url);
          // The date some institutions print only on the item's own page.
          return spec.detailPublishedAt
            ? { ...article, publishedAt: spec.detailPublishedAt(html) }
            : article;
        });

    // The page was a wrapper.
    //
    // SGK's detail pages are a title, a directorate, a date and a link to the
    // announcement itself as a PDF - measured 2026-09-11 - and they are not
    // alone in that. Reading only the wrapper finds no document and reports a
    // perfectly healthy source as unreadable, so when the HTML yields nothing
    // usable and names exactly one PDF, that PDF is the document.
    //
    // Exactly one: a page offering three attachments has not told us which is
    // the announcement, and guessing would put the wrong text under the right
    // title. That case is left unread and said out loud.
    if (!fetchingPdf && fetched.ok && !looksLikeArticle(fetched.value as ArticleExtraction)) {
      const attachments = (fetched.value as ArticleExtraction).pdfLinks;
      if (attachments.length === 1) {
        deps.log({ event: 'following_attachment', source: spec.key, url: attachments[0] });
        requestedUrl = attachments[0]!;
        fetched = await politeFetch(deps, requestedUrl, sourceId, crawlRunId, readPdf);
      } else {
        const noteTr =
          attachments.length === 0
            ? 'Sayfada okunabilir metin yok ve ekli belge de yok'
            : `Sayfada metin yok, ${attachments.length} ekli PDF var — hangisi olduğu belirsiz, okunmadı`;
        result.documentsStored += await recordUnreadable(deps, item, sourceId, noteTr);
        result.outcomes.push({ item, noteTr, summaries: 0, draftIds: [], costUsd: 0 });
        continue;
      }
    }

    if (!fetched.ok) {
      const notes: Record<PoliteFailure, string> = {
        politeness: 'Nezaket katmanı izin vermedi',
        fetch: 'Çekilemedi',
        empty_parse: 'Sayfa geldi, okunabilir metin çıkmadı',
        robots_excluded: 'robots.txt bu yolu kapatmış — istek yapılmadı',
      };
      result.outcomes.push({
        item, noteTr: notes[fetched.reason], summaries: 0, draftIds: [], costUsd: 0,
      });
      const settled = await settleFailedItem(deps, item, sourceId, requestedUrl, fetched.reason);
      if (settled === 'retry') leaveForNextPass(indexUrl);
      else result.documentsStored += settled;
      continue;
    }

    const raw = fetched.value as {
      title: string | null;
      bodyText: string;
      outcome?: string;
      noteTr?: string;
      pageCount?: number;
      pdfBytes?: Uint8Array;
      publishedAt?: string | null;
    };

    const title = item.title || raw.title || '(başlıksız)';

    // A list that dates its rows is believed; a date read off the item's own
    // page is only used where the list gave none.
    const dated: AnnouncementItem =
      item.publishedAt || !raw.publishedAt ? item : { ...item, publishedAt: raw.publishedAt };

    /* ------------------------ a page, not a text ---------------------- */

    // KVKK's decisions reach the Gazette as pictures of the page: no text layer,
    // no HTML sibling, sixty-three characters of masthead. Refusing here meant a
    // source that was open, fetched, and permanently unreadable - half the value
    // of an active source lost to a missing font.
    //
    // So it is transcribed instead. Verbatim by construction, and marked `ocr`
    // all the way to the screen, because a quote drawn from a transcription is
    // our reading rather than the institution's sentence.
    let bodyText = raw.bodyText;
    let bodySource: 'published' | 'ocr' = 'published';

    if (raw.outcome === 'image_only') {
      const transcription = raw.pdfBytes && spec.transcribeScans !== false
        ? await transcribePdf(anthropic, deps.summaryModel, raw.pdfBytes, {
            title,
            pageCount: raw.pageCount ?? 1,
          })
        : {
            ok: false as const,
            text: '',
            usage: null,
            reasonTr:
              spec.transcribeScans === false
                ? 'Taranmış PDF; bu kanalda kişisel veri riski nedeniyle modele okutulmadı, bağlantı verildi.'
                : 'PDF baytları elde yok.',
          };

      if (transcription.usage) {
        const callCost = estimateCostUsd(deps.summaryModel, transcription.usage);
        result.totalCostUsd += callCost;
        // Reading a picture of a document is the most expensive call this system
        // makes per page, and it was the one not counted anywhere.
        await noteSpend(deps, {
          kind: 'transcribe',
          model: deps.summaryModel,
          costUsd: callCost,
          ...(sourceId ? { sourceId } : {}),
          inputTokens: transcription.usage.inputTokens,
          outputTokens: transcription.usage.outputTokens,
          cacheReadTokens: transcription.usage.cacheReadTokens,
          cacheWriteTokens: transcription.usage.cacheWriteTokens,
        });
      }

      if (transcription.ok) {
        bodyText = transcription.text;
        bodySource = 'ocr';
        deps.log({
          event: 'pdf_transcribed', source: spec.key, url: item.url, chars: bodyText.length,
        });
      } else {
        // Still stored, still linked, still named. A decision we cannot read is
        // a decision the lawyer should know exists.
        deps.log({
          event: 'pdf_transcription_failed',
          source: spec.key, url: item.url, reason: transcription.reasonTr,
        });
        const noteTr = transcription.reasonTr ?? 'Taranmış PDF okunamadı; bağlantı verildi.';
        result.documentsStored += await recordUnreadable(deps, item, sourceId, noteTr);
        result.outcomes.push({ item, noteTr, summaries: 0, draftIds: [], costUsd: 0 });
        continue;
      }
    }

    /* --------------------- one document, or several? ------------------- */

    // Most sources hand back one document. A collection hands back its parts,
    // each becoming its own document with its own classification and summary -
    // which is the only way "did the Board license anything this week" gets an
    // answer a lawyer can act on.
    //
    // Parts share the institution's URL with the part's key as a fragment. That
    // is honest: it points at the real PDF the institution published, and it is
    // unique, so the deduplication that keeps an hourly poll from re-reading a
    // weekly bulletin still works part by part.
    const parts =
      spec.split && bodySource === 'published'
        ? spec.split(bodyText).map((part) => ({
            url: `${item.url}#${part.key}`,
            title: `${title} — ${part.titleSuffixTr}`,
            text: part.text,
          }))
        : [];

    const units =
      parts.length > 0 ? parts : [{ url: item.url, title, text: bodyText }];

    if (parts.length > 0) {
      deps.log({ event: 'document_split', source: spec.key, url: item.url, parts: parts.length });
    }

    let retry = false;
    for (const unit of units) {
      const unitOutcome = await processUnit(deps, spec, {
        item: dated, unit, sourceId, styles, classifier, anthropic, bodySource,
      });
      result.totalCostUsd += unitOutcome.costUsd;
      result.documentsStored += unitOutcome.stored;
      result.outcomes.push(unitOutcome.outcome);
      if (unitOutcome.retry) retry = true;
    }
    // A single document that failed classification is read again next pass.
    // A collection is not: one stored part marks the whole bulletin as read, so
    // a retry would find it known and do nothing but re-read the list.
    if (retry && parts.length === 0) leaveForNextPass(indexUrl);
  }

  // Every list read in full this pass is settled only if nothing on it was
  // left: the rest keep their flag, and the next pass reads them again.
  if (unreadKey) {
    for (const url of readIndexes) {
      await markIndexUnread(deps.db, unreadKey, url, unfinished.has(url));
    }
  }

  await deps.db.execute(sql`
    update crawl_runs
       set finished_at = now(), outcome = 'success', plan_used = 'a',
           documents_found = ${result.listed}, documents_new = ${result.documentsStored},
           -- Computed on every pass since this file existed and thrown away
           -- until 20260918150000, which is why $20 could accumulate unseen.
           cost_usd = ${result.totalCostUsd},
           notes_tr = ${
             `${spec.indexes.length} liste, ${result.indexesUnchanged} değişmemiş, ` +
             `${result.listed} kalem, ${result.alreadyKnown} zaten kayıtlı, ` +
             `${result.outOfHorizon} ufuk dışı, ` +
             `${result.fetched} çekildi` +
             (result.noticed > 0 ? `, ${result.noticed} başlık bildirimi` : '') +
             (result.leftForNextPass > 0 ? `, ${result.leftForNextPass} sonraki geçişe kaldı.` : '.')
           }
     where id = ${crawlRunId}::uuid
  `);

  return result;
}

/* ------------------------------------------------------------------ *
 * A notice, for items whose documents we may not read.
 * ------------------------------------------------------------------ */

/** Distinguishes template notices from model summaries in the global cache. */
export const NOTICE_PROMPT_VERSION = 'notice-v1';

/**
 * The notice a lawyer reads when all we could see was a title.
 *
 * It says exactly what is known and why the rest is missing, because a notice
 * that reads like a summary would invite the lawyer to rely on content nobody
 * has read. The title is repeated verbatim so the notice's one citation is
 * visibly the institution's own words.
 */
export function noticeBody(institutionTr: string, item: AnnouncementItem): string {
  const date = item.publishedAt
    ? `${item.publishedAt.slice(8, 10)}.${item.publishedAt.slice(5, 7)}.${item.publishedAt.slice(0, 4)}`
    : null;
  return (
    `${institutionTr}${date ? `, ${date} tarihinde` : ''} “${item.title}” başlıklı bir duyuru yayımladı. ` +
    'Duyurunun metni kurumun sitesinde; siteye otomatik erişimimiz kurumun onayını beklediği için ' +
    'metni okumadık ve özetlemedik. Başlığa göre sizi ilgilendirebilir — ayrıntı için kaynağa bakın.'
  );
}

/* ------------------------------------------------------------------ *
 * An item whose request failed: again next pass, or never again.
 * ------------------------------------------------------------------ */

/**
 * Decide what a failed item is now: waiting for the next pass, or settled.
 *
 * Returns `'retry'` when it should be tried again - its list stays marked as
 * having unread items - or the number of documents stored when it is settled.
 * The rule itself is shared with the Gazette pass: `decideFailedItem`.
 */
async function settleFailedItem(
  deps: PipelineDeps,
  item: AnnouncementItem,
  sourceId: string | null,
  requestedUrl: string,
  reason: PoliteFailure,
): Promise<'retry' | number> {
  if (!sourceId) return reason === 'robots_excluded' ? 0 : 'retry';
  const decision = await decideFailedItem(deps, requestedUrl, reason);
  if (decision.retry) return 'retry';
  return decision.noteTr ? recordUnreadable(deps, item, sourceId, decision.noteTr) : 0;
}

/* ------------------------------------------------------------------ *
 * An item we fetched and could not read.
 * ------------------------------------------------------------------ */

/**
 * Record it, so that the next pass does not fetch it again.
 *
 * Every "already seen" check upstream is a lookup in `documents` by URL. An item
 * that was fetched, found unreadable and then only logged was never found, so
 * every pass fetched it again - for ever, for exactly the pages least worth a
 * request. Measured on KİK: an exam results page with no text and no PDF was
 * on course to be downloaded every hour. This is the third branch that had the
 * same hole, after irrelevant documents and scans that would not transcribe.
 *
 * The URL goes into the placeholder body on purpose. `documents` is unique on
 * the content hash, so two unreadable items with the same title would otherwise
 * collide, the second would never be recorded, and the loop would survive for
 * it alone.
 *
 * Returns 1 when a row was written, for the run's counter.
 */
async function recordUnreadable(
  deps: PipelineDeps,
  item: AnnouncementItem,
  sourceId: string | null,
  reasonTr: string,
): Promise<number> {
  if (!sourceId || deps.dryRun) return 0;
  const doc = await upsertDocument(deps.db, {
    sourceId,
    sourceUrl: item.url,
    fetchedFromUrl: item.url,
    title: item.title || '(başlıksız)',
    officialRef: item.officialRef,
    publishedAt: item.publishedAt ? new Date(`${item.publishedAt}T00:00:00+03:00`) : null,
    retrievedVia: 'structured/a',
    bodyText: `[Okunamadı: ${reasonTr}] ${item.title} — ${item.url}`,
  });
  return doc.alreadyKnown ? 0 : 1;
}

/* ------------------------------------------------------------------ *
 * One document: classify, summarise, store, fan out.
 * ------------------------------------------------------------------ */

interface UnitInput {
  item: AnnouncementItem;
  /** One document to process. Usually the fetched item; for a collection, a part. */
  unit: { url: string; title: string; text: string };
  sourceId: string | null;
  styles: SummaryStyle[];
  classifier: ReturnType<typeof createOpenAiClassifier>;
  anthropic: ReturnType<typeof createAnthropic>;
  bodySource: 'published' | 'ocr';
  /** Build a title notice instead of calling a model. See `noticeBody`. */
  notice?: boolean;
}

interface UnitResult {
  outcome: AnnouncementItemOutcome;
  costUsd: number;
  /** 1 when a new row landed in `documents`, 0 when it was already known. */
  stored: number;
  /**
   * Nothing was stored and the item should be read again next pass - a
   * classifier that errored says nothing about the document.
   */
  retry?: boolean;
}

/**
 * Everything that happens to one document once we have its text.
 *
 * Pulled out of the fetch loop when collections arrived. A bulletin produces
 * four of these from a single request, and leaving the work inline would have
 * meant either duplicating it or wrapping the fetch in a loop that fetches once
 * - the shape that looks fine and quietly re-requests the moment somebody edits
 * it.
 */
async function processUnit(
  deps: PipelineDeps,
  spec: AnnouncementSourceSpec,
  input: UnitInput,
): Promise<UnitResult> {
  const { item, unit, sourceId, styles, classifier, anthropic, bodySource } = input;
  const notice = input.notice === true;
  const blank: AnnouncementItemOutcome = {
    item, noteTr: '', summaries: 0, draftIds: [], costUsd: 0,
  };

  /* ------------------------ already summarised? ------------------------ */

  if (!deps.dryRun && sourceId) {
    const existing = await findDocumentByUrl(deps.db, unit.url);
    if (existing) {
      const cached = await findCachedSummaries(
        deps.db, existing.id,
        notice ? NOTICE_PROMPT_VERSION : PROMPT_VERSION,
        notice ? ['flash'] : styles,
        ['entrepreneur', 'investor', 'practice'],
      );
      if (cached.length > 0) {
        for (const c of cached) await bumpUseCount(deps.db, c.id);
        const draftIds = await fanOutToSubscribers(
          deps, sourceId, existing.id,
          cached.map((c) => ({ id: c.id, style: c.style, audience: c.audience })),
        );
        return {
          outcome: {
            ...blank,
            noteTr: `${unit.title}: önbellekten geldi — model çağrılmadı.`,
            summaries: cached.length,
            draftIds,
          },
          costUsd: 0,
          stored: 0,
        };
      }
    }
  }

  /* ------------------------------ guard -------------------------------- */

  // Before anything reaches a model. A refused text is recorded and linked so
  // the lawyer knows it exists and the next pass does not fetch it again.
  const refusal = spec.guardText?.(unit.text) ?? null;
  if (refusal) {
    deps.log({ event: 'text_guard_refused', source: spec.key, url: unit.url });
    const stored = await recordUnreadable(
      deps,
      { ...item, url: unit.url, title: unit.title },
      sourceId,
      refusal,
    );
    return {
      outcome: { ...blank, noteTr: `${unit.title}: ${refusal}` },
      costUsd: 0,
      stored,
    };
  }

  /* ------------------------------ classify ----------------------------- */

  let classification;
  let classifyUsage;
  try {
    const out = await classifier.classify({
      sourceNameTr: spec.nameTr,
      title: unit.title,
      docType: null,
      bodyText: unit.text,
    });
    classification = out.classification;
    classifyUsage = out.usage;
  } catch (error) {
    // One document must never take the pass down with it: the items after this
    // one are regulations a client would otherwise never hear about.
    deps.log({ event: 'classify_failed', source: spec.key, url: unit.url, error: String(error) });
    return {
      outcome: {
        ...blank,
        noteTr: `${unit.title}: sınıflandırma başarısız — sonraki geçişte yeniden denenecek`,
      },
      costUsd: 0,
      stored: 0,
      retry: true,
    };
  }

  // The rates the pipeline uses everywhere else. This pass had its own, a
  // third to a half of the real prices, and the run log and the budget alarm
  // read them.
  const classifyCost = classifyUsage ? estimateClassifyCostUsd(deps.classifyModel, classifyUsage) : 0;
  if (classifyUsage) {
    await noteSpend(deps, {
      kind: 'classify',
      model: deps.classifyModel,
      costUsd: classifyCost,
      ...(sourceId ? { sourceId } : {}),
      inputTokens: classifyUsage.inputTokens,
      outputTokens: classifyUsage.outputTokens,
    });
  }

  // Kept for a client lens or, since 2026-09-13, for the lawyer's own practice. A
  // document that concerns a client but names no topic is still dropped, as
  // before; a practice document is kept even without one.
  const lenses = summaryLensesFor(classification);
  if (lenses.length === 0 || (classification.topics.length === 0 && !classification.practiceRelevant)) {
    // Stored, even though nobody is told about it.
    //
    // Not storing it was a loop. Everything upstream recognises an already-seen
    // item by finding it in `documents`; an item classified as irrelevant and
    // then discarded was never found, so the next pass fetched it again,
    // classified it again and discarded it again - every pass, for ever, for
    // exactly the documents least worth a request. Measured on BTK's
    // institutional news and on the Constitutional Court's pension and
    // criminal-code decisions, all of which came back as "0 new documents" after
    // a full fetch and a classifier call.
    //
    // The retention policy already expects this: irrelevant documents lose their
    // body at once and keep their content hash, precisely so the same document
    // is never processed or paid for twice.
    let stored = 0;
    if (!deps.dryRun && sourceId) {
      const doc = await upsertDocument(deps.db, {
        sourceId,
        sourceUrl: unit.url,
        fetchedFromUrl: item.url,
        title: unit.title,
        officialRef: item.officialRef,
        publishedAt: item.publishedAt ? new Date(`${item.publishedAt}T00:00:00+03:00`) : null,
        retrievedVia: 'structured/a',
        bodyText: unit.text,
        bodySource,
      });
      if (!doc.alreadyKnown) stored = 1;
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
    }
    return {
      outcome: {
        ...blank,
        noteTr: `${unit.title}: kimseyi ilgilendirmiyor — özetlenmedi`,
        costUsd: classifyCost,
      },
      costUsd: classifyCost,
      stored,
    };
  }

  /* ----------------------------- summarise ----------------------------- */

  const audiences = lenses;

  // The fuse. `retry: true` is the existing way this pass says "leave it marked
  // unread and read it again", which is exactly the right outcome: nothing is
  // lost, and the item is summarised on the first pass after the fuse is reset.
  // Not a budget - see migration 20260926140000 for why the stop level sits
  // where only a bug reaches it.
  const spend = await aiSpendState(deps.db);
  if (spend.verdict === 'stop') {
    deps.log({
      event: 'summarise_halted_on_spend',
      source: spec.key,
      url: unit.url,
      todayUsd: spend.todayUsd,
      monthUsd: spend.monthUsd,
    });
    return {
      outcome: {
        ...blank,
        noteTr: `${unit.title}: harcama sigortası attı — özetlenmedi, sonraki geçişe kaldı`,
        costUsd: classifyCost,
      },
      costUsd: classifyCost,
      stored: 0,
      retry: true,
    };
  }

  const produced: { style: SummaryStyle; audience: string; subjectTr: string; bodyTr: string }[] = [];
  const verified: { quote: string; startOffset: number | null; endOffset: number | null }[] = [];
  let cost = classifyCost;
  /** The producing call's usage, carried onto the rows it wrote. */
  let lastUsage: TokenUsage | null = null;

  for (const audience of audiences) {
    // A notice is written, not generated. There is no document text for a model
    // to read, and asking one to summarise a title would produce a paragraph of
    // plausible guesses about a document nobody has seen. The notice says what
    // is known - the institution published this, on this date, here - and its
    // single citation is the title, quoted verbatim from the institution's list.
    if (notice) {
      produced.push({
        style: 'flash',
        audience,
        subjectTr: item.title.slice(0, 200),
        bodyTr: noticeBody(spec.nameTr, item),
      });
      if (verified.length === 0) {
        verified.push({ quote: item.title, startOffset: 0, endOffset: item.title.length });
      }
      continue;
    }

    const summary = await summarise(anthropic, deps.summaryModel, {
      documentTitle: unit.title,
      documentBodyText: unit.text,
      sourceNameTr: spec.nameTr,
      sourceUrl: unit.url,
      ...(item.officialRef ? { officialRef: item.officialRef } : {}),
      audience,
      styles,
    });

    if (summary.usage) {
      const callCost = estimateCostUsd(deps.summaryModel, summary.usage);
      cost += callCost;
      lastUsage = summary.usage;
      await noteSpend(deps, {
        kind: 'summarise',
        model: deps.summaryModel,
        costUsd: callCost,
        ...(sourceId ? { sourceId } : {}),
        inputTokens: summary.usage.inputTokens,
        outputTokens: summary.usage.outputTokens,
        cacheReadTokens: summary.usage.cacheReadTokens,
        cacheWriteTokens: summary.usage.cacheWriteTokens,
      });
    }

    if (!summary.ok) {
      deps.log({ event: 'summary_rejected', source: spec.key, url: unit.url, reason: summary.reason });
      continue;
    }
    if (summary.output.notRelevant) continue;

    for (const s of summary.output.summaries) {
      produced.push({ style: s.style, audience, subjectTr: s.subjectTr, bodyTr: s.bodyTr });
    }
    for (const c of summary.verifiedCitations) {
      verified.push({
        quote: c.quote,
        startOffset: c.startOffset ?? null,
        endOffset: c.endOffset ?? null,
      });
    }
  }

  /* ------------------------------ persist ------------------------------ */

  // Stored whether or not a summary survived. Storing only on success meant an
  // item we fetched and failed to summarise stayed unknown, so the next pass
  // fetched it again, and the next - an hourly download of the same document for
  // ever. Drafts still require a surviving summary; a draft with no summary
  // would be an empty thing in a lawyer's inbox.
  let draftIds: string[] = [];
  let stored = 0;

  if (!deps.dryRun && sourceId) {
    const doc = await upsertDocument(deps.db, {
      sourceId,
      sourceUrl: unit.url,
      fetchedFromUrl: item.url,
      title: unit.title,
      officialRef: item.officialRef,
      publishedAt: item.publishedAt ? new Date(`${item.publishedAt}T00:00:00+03:00`) : null,
      retrievedVia: 'structured/a',
      bodyText: unit.text,
      // Carried into the row so the panel can say, next to every quote, whether
      // it is the institution's sentence or our reading of a picture of it.
      bodySource,
    });
    if (!doc.alreadyKnown) stored = 1;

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

    const summaryIds: StoredSummary[] = [];
    for (const s of produced) {
      const id = await persistSummary(deps.db, {
        documentId: doc.id,
        style: s.style,
        audience: s.audience,
        subjectTr: s.subjectTr,
        bodyTr: s.bodyTr,
        // A notice is not a model's work, and the summary cache must not treat it
        // as one: if the institution later lets us read its documents, a real
        // summary is a different row, not a replacement for this one.
        promptVersion: notice ? NOTICE_PROMPT_VERSION : PROMPT_VERSION,
        model: notice ? 'notice-template' : deps.summaryModel,
        inputTokens: lastUsage?.inputTokens ?? 0,
        outputTokens: lastUsage?.outputTokens ?? 0,
        citations: verified,
      });
      summaryIds.push({ id, style: s.style, audience: s.audience });
    }

    if (summaryIds.length > 0) {
      draftIds = await fanOutToSubscribers(deps, sourceId, doc.id, summaryIds);
    }
  }

  return {
    outcome: {
      item,
      noteTr:
        produced.length === 0
          ? `${unit.title}: özet doğrulamayı geçemedi — belge kaydedildi, taslak üretilmedi`
          : notice
            ? `${unit.title}: başlık bildirimi üretildi (belge okunmadı, özet modeli çağrılmadı)`
            : `${unit.title}: özetlendi`,
      summaries: produced.length,
      draftIds,
      costUsd: cost,
    },
    costUsd: cost,
    stored,
  };
}
