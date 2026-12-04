import postgres from 'postgres';

/**
 * What the system is actually doing, in one command.
 *
 * The go-live checklist's first forty-eight hours are eight instructions to read
 * eight tables by hand: the crawl log, fetch_attempts, the queue depths, the
 * alerts, the heartbeats. Nobody does that twice. And the one time it was done
 * by hand it found a real defect within a minute - crawl_runs claiming three new
 * documents on a day the documents table gained none - which is a fair argument
 * that the reading is worth automating rather than remembering.
 *
 * This is deliberately not a health check that answers ok or not ok. The
 * failures that matter here do not look like failures: a source that answers 200
 * with an empty page, a queue that is draining into a handler nobody wired, a
 * pipeline that stores documents for a product with no firms in it. So it prints
 * the numbers and marks the ones that mean something, and leaves the judgement
 * to the person reading.
 *
 * No personal data is printed. Not one line here selects an email address or a
 * name: the point is to make the system legible without making the terminal
 * scrollback a second copy of somebody's client list.
 *
 *   npm run ops:status
 */

const HOURS = 24;

type Note = 'ok' | 'watch' | 'stop';

/** A line, and how much it should worry the reader. */
function say(note: Note, label: string, value: string, why?: string): void {
  const mark = note === 'stop' ? '  !!' : note === 'watch' ? '  ? ' : '    ';
  console.log(`${mark} ${label.padEnd(34)} ${value}`);
  if (why) console.log(`       ${why}`);
}

function heading(text: string): void {
  console.log(`\n${text}`);
  console.log('-'.repeat(text.length));
}

/** "3 gün 4 saat" rather than a timestamp nobody subtracts in their head. */
function ago(value: string | Date | null): string {
  if (value === null) return 'hiç';
  const ms = Date.now() - new Date(value).getTime();
  const minutes = Math.floor(ms / 60_000);
  if (minutes < 60) return `${minutes} dk önce`;
  const hours = Math.floor(minutes / 60);
  if (hours < 48) return `${hours} sa önce`;
  return `${Math.floor(hours / 24)} gün önce`;
}

type Sql = ReturnType<typeof postgres>;

/**
 * Alerts nobody may have seen.
 *
 * First, because everything below is detail if there is a p1 open. The
 * notification count matters as much as the alert: one that was raised and never
 * pushed means the channel is unconfigured, and the row is the only place it
 * exists.
 */
async function alerts(sql: Sql): Promise<void> {
  heading('Alarmlar');

  const open = await sql<
    {
      severity: string;
      dedupe_key: string;
      occurrence_count: number;
      notification_count: number;
      acknowledged: boolean;
      first_seen_at: Date;
    }[]
  >`
    select severity::text as severity, dedupe_key, occurrence_count, notification_count,
           acknowledged_at is not null as acknowledged, first_seen_at
      from operator_alerts
     where resolved_at is null
     order by case severity::text when 'p1' then 1 when 'p2' then 2 else 3 end, first_seen_at
  `;

  if (open.length === 0) {
    say('ok', 'açık alarm', 'yok');
    return;
  }

  for (const a of open) {
    const unsent = a.notification_count === 0;
    say(
      a.severity === 'p1' ? 'stop' : 'watch',
      `${a.severity} ${a.dedupe_key}`,
      `${a.occurrence_count}. kez, ${ago(a.first_seen_at)}` +
        (a.acknowledged ? ', üstlenilmiş' : '') +
        (unsent ? ', HİÇ GÖNDERİLMEDİ' : `, ${a.notification_count} kez gönderildi`),
      unsent ? 'Kanal kurulu değilse alarm yalnızca bu tabloda yaşıyor.' : undefined,
    );
  }
}

/**
 * The funnel, end to end.
 *
 * Each step is meaningless alone. Documents with no drafts means no firm is
 * subscribed; drafts with no approvals means nobody is reviewing; approvals with
 * no deliveries means sending is not configured. The shape is the diagnosis.
 */
async function funnel(sql: Sql): Promise<void> {
  heading('Uçtan uca');

  const [row] = await sql<
    {
      orgs: number;
      entitled: number;
      users: number;
      recipients: number;
      documents: number;
      summaries: number;
      drafts: number;
      approved: number;
      queued: number;
      sent: number;
      closed: number;
    }[]
  >`
    select
      -- A closed firm is not a customer. Counting it as one makes the funnel
      -- overstate the business permanently and quietly, because close_account
      -- keeps the row on purpose - the closure is itself a record it has to keep.
      -- Measured 2026-09-26: six closed firms and no live ones read as "büro 6".
      (select count(*) from organizations where closed_at is null)::int as orgs,
      (select count(*) from organizations where closed_at is not null)::int as closed,
      (select count(*) from subscriptions s
         join organizations o on o.id = s.org_id and o.closed_at is null
         where app.org_has_entitlement(s.org_id, 'client_delivery.enabled'))::int as entitled,
      -- The same for a person: closing an account erases the login name to
      -- kapatildi-<hex> and leaves the row, so the name is the honest filter.
      (select count(*) from users where username not like 'kapatildi-%')::int as users,
      (select count(*) from recipients where deleted_at is null)::int as recipients,
      (select count(*) from documents)::int as documents,
      (select count(*) from summaries)::int as summaries,
      (select count(*) from drafts)::int as drafts,
      (select count(*) from drafts where status = 'approved')::int as approved,
      (select count(*) from delivery_items)::int as queued,
      (select count(*) from deliveries where status = 'sent')::int as sent
  `;
  if (!row) return;

  say(row.orgs === 0 ? 'stop' : 'ok', 'büro', String(row.orgs),
    row.orgs === 0 ? 'Hiç büro yok: taramanın ürettiği hiçbir şey kimseye gitmiyor.' : undefined);
  // Shown rather than hidden: a firm that closed is a thing that happened, and a
  // count that silently drops it is the other half of the same mistake.
  if (row.closed > 0) say('ok', 'kapanmış büro', String(row.closed));
  say('ok', 'müvekkil gönderimi açık büro', String(row.entitled));
  say('ok', 'kullanıcı', String(row.users));
  say('ok', 'müvekkil', String(row.recipients));
  say('ok', 'belge', String(row.documents));
  say('ok', 'özet', String(row.summaries));
  say(
    row.documents > 0 && row.drafts === 0 ? 'watch' : 'ok',
    'taslak', String(row.drafts),
    row.documents > 0 && row.drafts === 0
      ? 'Belge var, taslak yok: ya büro yok ya da hiçbir büro bu kaynağa abone değil.'
      : undefined,
  );
  say('ok', 'onaylanmış taslak', String(row.approved));
  say('ok', 'kuyruğa girmiş gönderim', String(row.queued));
  say('ok', 'gönderilmiş e-posta', String(row.sent));
}

/**
 * Sources, and whether they are producing.
 *
 * Counts output from both tables the pipeline writes to. The Gazette produces
 * documents; mevzuat.gov.tr produces legislation_updates, and reading only the
 * first is how that source stayed invisible to the silence detector for days.
 */
async function sources(sql: Sql): Promise<void> {
  heading('Kaynaklar');

  const rows = await sql<
    { key: string; status: string; last_output: Date | null; outputs: number }[]
  >`
    with output as (
      select source_id, observed_at from documents
      union all
      select source_id, observed_at from legislation_updates
    )
    select s.key, s.status::text as status,
           max(o.observed_at) as last_output,
           count(o.*)::int as outputs
      from sources s
      left join output o on o.source_id = s.id
     where s.status <> 'paused'
     group by s.key, s.status
     order by s.key
  `;

  for (const r of rows) {
    const stale = r.last_output === null
      ? 'stop'
      : Date.now() - new Date(r.last_output).getTime() > 3 * 86_400_000
        ? 'watch'
        : 'ok';
    say(stale, r.key, `${r.status}, ${r.outputs} kayıt, son: ${ago(r.last_output)}`);
  }

  const [paused] = await sql<{ n: number }[]>`
    select count(*)::int as n from sources where status = 'paused'
  `;
  say('ok', 'duraklatılmış kaynak', String(paused?.n ?? 0), 'Adaptörü olmayan kaynak iş üretmez.');

  // Lists a pass has not finished. A few on a busy day is the cap doing its
  // job; one whose items stopped arriving days ago and is still marked is an
  // item the passes cannot get past.
  const [unread] = await sql<{ n: number; stuck: number }[]>`
    select count(*)::int as n,
           count(*) filter (where last_changed_at < now() - interval '2 days')::int as stuck
      from index_fingerprints
     where unread_items
  `;
  const unreadCount = unread?.n ?? 0;
  const stuck = unread?.stuck ?? 0;
  say(
    stuck > 0 ? 'watch' : 'ok',
    'okunmamış kalemi olan liste',
    stuck > 0 ? `${unreadCount} (${stuck} tanesi 2 günden eski)` : String(unreadCount),
    'Sonraki geçişler tamamlar; günlerce işaretli kalan liste takılmış bir kalem demektir.',
  );
}

/**
 * How the last day of requests went.
 *
 * `empty_parse` is the one to read first: a 200 that parsed to nothing is what a
 * WAF challenge and a redesigned page both look like, and a crawler that counts
 * it as success keeps hammering a host that is already refusing it.
 */
async function requests(sql: Sql): Promise<void> {
  heading(`Son ${HOURS} saatteki istekler`);

  const rows = await sql<{ kind: string; n: number; p95: number | null }[]>`
    select coalesce(failure_kind::text, 'başarılı') as kind,
           count(*)::int as n,
           percentile_disc(0.95) within group (order by duration_ms)::int as p95
      from fetch_attempts
     where attempted_at > now() - make_interval(hours => ${HOURS})
     group by 1
     order by 2 desc
  `;

  if (rows.length === 0) {
    say('watch', 'istek', 'yok', 'Tarayıcı hiç çalışmamış olabilir.');
    return;
  }

  for (const r of rows) {
    const note: Note =
      r.kind === 'empty_parse' || r.kind === 'robots_excluded' ? 'stop'
      : r.kind === 'başarılı' ? 'ok'
      : 'watch';
    say(note, r.kind, `${r.n} istek${r.p95 === null ? '' : `, p95 ${r.p95} ms`}`);
  }
}

/**
 * The watchman: what the database noticed while nothing else was running.
 *
 * Read first, because if it has been shouting then everything below is a
 * description of an outage rather than of a system. On 2026-09-18 every line
 * below said "8 gün önce" and nothing had told anybody.
 */
async function watchman(sql: Sql): Promise<void> {
  heading('Nöbetçi');

  const findings = await sql<{ finding: string }[]>`select finding from app.watchdog_findings()`;
  const recent = await sql<{ sent_at: string; delivered: boolean; detail: string | null }[]>`
    select sent_at, delivered, detail from watchdog_notices order by sent_at desc limit 1`;
  // The watchman writes notes; the API and the worker carry them. So the
  // question is no longer "is a token stored" - the token lives in each
  // process's environment now, not in the database - but "is anything stuck in
  // the outbox", which is the same failure with an answer that is actually true.
  const [stuck] = await sql<{ waiting: number; oldest: string | null }[]>`
    select count(*)::int as waiting, min(sent_at)::text as oldest
      from watchdog_notices where not delivered`;

  if (stuck && stuck.waiting > 0) {
    say('stop', 'telegram', `${stuck.waiting} not taşınmadı`,
      stuck.oldest
        ? `En eskisi ${ago(stuck.oldest)}. Ne API ne işçi taşıyabilmiş: TELEGRAM_BOT_TOKEN/TELEGRAM_CHAT_IDS dolu mu?`
        : undefined);
  }

  if (findings.length === 0) {
    say('ok', 'durum', 'sistem çalışıyor');
  } else {
    for (const f of findings) say('stop', 'bulgu', f.finding);
  }

  const last = recent[0];
  if (last) {
    say(last.delivered ? 'ok' : 'stop', 'son uyarı', ago(last.sent_at),
      last.detail ?? undefined);
  }
}

/** Queue depth and the workers that are supposed to be draining it. */
async function queues(sql: Sql): Promise<void> {
  heading('Kuyruklar ve işçiler');

  const metrics = await sql<
    { queue_name: string; queue_length: string; oldest_msg_age_sec: number | null }[]
  >`select queue_name, queue_length, oldest_msg_age_sec from pgmq.metrics_all()`;

  // pgmq counts in bigint, which the driver hands over as a string. Comparing it
  // to 0 silently reports every empty queue as backed up.
  const depths = metrics.map((q) => ({ ...q, depth: Number(q.queue_length) }));

  for (const q of depths) {
    if (q.depth === 0) continue;
    const stuck = (q.oldest_msg_age_sec ?? 0) > 900;
    say(
      stuck ? 'stop' : 'watch',
      `kuyruk ${q.queue_name}`,
      `${q.depth} mesaj, en eskisi ${Math.round((q.oldest_msg_age_sec ?? 0) / 60)} dk`,
      stuck ? 'On beş dakikadır bekleyen bir mesaj: işçi ölmüş ya da işleyici yok.' : undefined,
    );
  }
  if (depths.every((q) => q.depth === 0)) say('ok', 'kuyruk', 'hepsi boş');

  const workers = await sql<{ role: string; last_seen_at: Date }[]>`
    select role, max(last_seen_at) as last_seen_at from worker_heartbeats group by role order by role
  `;
  if (workers.length === 0) {
    say('stop', 'işçi', 'hiç kayıt yok', 'Worker hiç çalışmamış: kuyruklar dolar, kimse boşaltmaz.');
    return;
  }
  for (const w of workers) {
    const silent = Date.now() - new Date(w.last_seen_at).getTime() > 300_000;
    say(silent ? 'stop' : 'ok', `işçi ${w.role}`, ago(w.last_seen_at));
  }
}

/**
 * The last few crawl passes, in their own terms.
 *
 * `documents_new` is what the pass actually stored - it used to be how many
 * items it touched, which read as output when it was only effort.
 */
async function crawls(sql: Sql): Promise<void> {
  heading('Son taramalar');

  const rows = await sql<
    {
      key: string;
      started_at: Date;
      outcome: string;
      documents_found: number | null;
      documents_new: number | null;
      notes_tr: string | null;
    }[]
  >`
    select s.key, c.started_at, c.outcome::text as outcome,
           c.documents_found, c.documents_new, c.notes_tr
      from crawl_runs c join sources s on s.id = c.source_id
     order by c.started_at desc
     limit 8
  `;

  for (const r of rows) {
    const bad = r.outcome !== 'success';
    say(
      bad ? 'watch' : 'ok',
      `${r.key} ${ago(r.started_at)}`,
      `${r.outcome}, listede ${r.documents_found ?? 0}, yeni ${r.documents_new ?? 0}`,
      r.notes_tr ?? undefined,
    );
  }
}

/**
 * What the models cost, and which source is costing it.
 *
 * Added because the spend had a display and no fuse, and the fuse now has no
 * display: an operator who cannot see how close the line is cannot tell a busy
 * week from a bug. The verdict is printed verbatim - `warn` is a number to look
 * at and nothing has stopped; `stop` means summarising has refused to start.
 */
async function spend(sql: Sql): Promise<void> {
  heading('Model harcaması');

  const [state] = await sql<
    {
      today_usd: string;
      month_usd: string;
      warn_daily_usd: string | null;
      stop_daily_usd: string | null;
      warn_monthly_usd: string | null;
      stop_monthly_usd: string | null;
      verdict: string;
    }[]
  >`select * from app.ai_spend_state()`;
  if (!state) return;

  const money = (value: string | null): string => (value === null ? '—' : `$${Number(value).toFixed(2)}`);

  say(
    state.verdict === 'stop' ? 'stop' : state.verdict === 'warn' ? 'watch' : 'ok',
    'bugün',
    `${money(state.today_usd)} / uyarı ${money(state.warn_daily_usd)} / sigorta ${money(state.stop_daily_usd)}`,
    state.verdict === 'stop'
      ? 'Sigorta attı: özetleme durdu. Bu seviyeye yoğunlukla değil hatayla ulaşılır.'
      : state.verdict === 'warn'
        ? 'Uyarı eşiği geçildi. İş durmadı; bakılması gereken bir sayı.'
        : undefined,
  );
  say('ok', 'bu ay',
    `${money(state.month_usd)} / uyarı ${money(state.warn_monthly_usd)} / sigorta ${money(state.stop_monthly_usd)}`);

  const bySource = await sql<
    { source_key: string; calls: string; documents: string; usd: string; usd_per_document: string | null }[]
  >`select * from app.ai_spend_by_source(30)`;

  if (bySource.length === 0) {
    say('ok', 'kaynak başına', 'kayıt yok', 'Gider kaydı 2026-09-26 tarihinde açıldı; önceki harcama crawl_runs tablosunda.');
    return;
  }

  // Only the expensive end. A list of twenty-two sources is a list nobody reads,
  // and the question this answers is "which one is unusual".
  for (const row of bySource.slice(0, 5)) {
    say('ok', `  ${row.source_key}`,
      `$${Number(row.usd).toFixed(4)}`,
      `${row.calls} çağrı, ${row.documents} belge` +
        (row.usd_per_document ? `, belge başına $${Number(row.usd_per_document).toFixed(4)}` : ''));
  }
}

/**
 * Things that are configured or not, read from the data rather than from env.
 *
 * An env var says what somebody intended. These rows say what the system can
 * actually do.
 */
async function readiness(sql: Sql): Promise<void> {
  heading('Hazırlık');

  const [row] = await sql<
    { mailboxes: number; dpa: number; orgs: number; suspended: number; robots_absent: number }[]
  >`
    select
      (select count(*) from email_accounts where revoked_at is null)::int as mailboxes,
      (select count(*) from organizations
        where dpa_accepted_at is not null and closed_at is null)::int as dpa,
      (select count(*) from organizations where closed_at is null)::int as orgs,
      (select count(*) from sources where status = 'suspended')::int as suspended,
      -- A null body is how "we asked and there was no robots file" is recorded,
      -- and it is deliberately not the same thing as a file that allows everything.
      (select count(*) from robots_cache where body is null)::int as robots_absent
  `;
  if (!row) return;

  say(row.mailboxes === 0 ? 'watch' : 'ok', 'bağlı posta kutusu', String(row.mailboxes),
    row.mailboxes === 0 ? 'Hiç kutu bağlı değilse onaylanan taslak kuyrukta bekler.' : undefined);
  say(row.orgs > 0 && row.dpa < row.orgs ? 'watch' : 'ok', 'DPA imzalamış büro',
    `${row.dpa}/${row.orgs}`);
  say(row.suspended > 0 ? 'watch' : 'ok', 'askıya alınmış kaynak', String(row.suspended));
  say('ok', 'robots.txt yok sayılan alan', String(row.robots_absent),
    'absent, izin verilmiş demek değildir.');
}

/**
 * Exported so a test can run the whole thing against a real database.
 *
 * Every query here names columns that only exist in the schema, and two were
 * wrong when this was written - `requested_at` for what is really
 * `attempted_at`, and a `status` column on robots_cache that never existed. Both
 * failed halfway through the report, after the sections above had already
 * printed something reassuring.
 */
export async function run(url: string): Promise<void> {
  const sql = postgres(url, { max: 1, onnotice: () => {} });
  try {
    console.log(`Mevzudar — ${new Date().toISOString()}`);
    await watchman(sql);
    await alerts(sql);
    await funnel(sql);
    await sources(sql);
    await requests(sql);
    await queues(sql);
    await crawls(sql);
    await spend(sql);
    await readiness(sql);
    console.log('\n!! bir kararı bekliyor,  ? bakmaya değer\n');
  } finally {
    await sql.end({ timeout: 5 });
  }
}

// Only when run as a command. Importing it - which the smoke test does - must
// neither print a report nor take the process down with it.
if (process.argv[1]?.endsWith('ops-status.js')) {
  const url = process.env['DATABASE_URL'];
  if (!url) {
    process.stderr.write('DATABASE_URL is not set\n');
    process.exit(1);
  }

  run(url).catch((error: unknown) => {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exit(1);
  });
}
