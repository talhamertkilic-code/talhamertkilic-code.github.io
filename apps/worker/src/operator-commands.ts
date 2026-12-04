import { HELP_TR, type OperatorCommand } from '@mr/alerts';
import { operationsSnapshot, requestSourceCrawl, type Database } from '@mr/db';

/**
 * Answering an operator's question from the phone they are holding.
 *
 * The alert channel used to be a loudspeaker: it said what broke and the only
 * reply available was going to a terminal. Which means the two questions that
 * actually get asked - "are the robots running?" and "that source failed, try it
 * again" - both cost a laptop and a VPN, and so mostly do not get asked at all.
 *
 * Replies are written for a lock screen: the answer first, the detail under it,
 * nothing that needs scrolling to find out whether something is wrong.
 */

export interface CommandDeps {
  db: Database;
  log: (event: Record<string, unknown>) => void;
  now?: () => Date;
}

/** "3 dk önce", "2 sa önce", "4 gün önce" - never a timestamp to subtract. */
export function ago(value: Date | null, now: Date): string {
  if (value === null) return 'hiç';
  const minutes = Math.floor((now.getTime() - value.getTime()) / 60_000);
  if (minutes < 1) return 'az önce';
  if (minutes < 60) return `${minutes} dk önce`;
  const hours = Math.floor(minutes / 60);
  if (hours < 48) return `${hours} sa önce`;
  return `${Math.floor(hours / 24)} gün önce`;
}

/** The clock in Istanbul, which is the one the person reading this is on. */
export function clock(value: Date | null): string {
  if (value === null) return '—';
  return new Intl.DateTimeFormat('tr-TR', {
    timeZone: 'Europe/Istanbul',
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  }).format(value);
}

export async function runCommand(
  deps: CommandDeps,
  command: OperatorCommand,
): Promise<string> {
  const now = (deps.now ?? (() => new Date()))();

  switch (command.kind) {
    case 'help':
      return HELP_TR;

    case 'status':
      return await status(deps, now);

    case 'sources':
      return await sources(deps, now);

    case 'crawl':
      return await crawl(deps, command.sourceKey);

    case 'unknown':
      return ['Bunu anlamadım.', '', HELP_TR].join('\n');
  }
}

async function status(deps: CommandDeps, now: Date): Promise<string> {
  const snap = await operationsSnapshot(deps.db);
  const lines: string[] = [];

  // The headline is the only line some people will read.
  lines.push(
    snap.findings.length === 0
      ? '🟢 Sistem çalışıyor.'
      : '🔴 Sistem çalışmıyor.',
  );

  for (const finding of snap.findings) lines.push(`• ${finding}`);

  lines.push('');
  lines.push(`Son tarama: ${ago(snap.totals.lastAttemptAt, now)} (${clock(snap.totals.lastAttemptAt)})`);
  lines.push(`Son belge:  ${ago(snap.totals.lastDocumentAt, now)} (${clock(snap.totals.lastDocumentAt)})`);
  lines.push('');
  lines.push(
    `Son 24 saat: ${snap.totals.attempts24h} istek` +
      (snap.totals.failures24h > 0 ? ` (${snap.totals.failures24h} hatalı)` : ' (hatasız)') +
      `, ${snap.totals.documents24h} belge, ${snap.totals.summaries24h} özet`,
  );

  if (snap.queues.length > 0) {
    lines.push('');
    lines.push('Kuyrukta bekleyen:');
    for (const q of snap.queues) {
      lines.push(`• ${q.queue}: ${q.waiting}${q.oldestMinutes === null ? '' : `, en eskisi ${q.oldestMinutes} dk`}`);
    }
  }

  const stale = snap.workers.filter((w) => w.minutesAgo > 20);
  if (stale.length > 0) {
    lines.push('');
    lines.push(`İşçi sessiz: ${stale.map((w) => `${w.role} (${ago(w.lastSeenAt, now)})`).join(', ')}`);
  }

  const open = snap.alerts.filter((a) => !a.acknowledged);
  if (open.length > 0) {
    lines.push('');
    lines.push(`Açık alarm: ${open.length}`);
    for (const a of open.slice(0, 5)) lines.push(`• ${a.severity.toUpperCase()} ${a.messageTr.slice(0, 90)}`);
  }

  return lines.join('\n');
}

async function sources(deps: CommandDeps, now: Date): Promise<string> {
  const snap = await operationsSnapshot(deps.db);
  const lines: string[] = ['Kaynaklar — en son ne zaman okundu, en son ne üretti', ''];

  const live = snap.sources.filter((s) => s.status === 'active');
  for (const s of live) {
    // The mark is the first character, so a column of them can be skimmed.
    const mark =
      s.frozenUntil !== null ? '🧊'
      : s.lastAttemptAt === null ? '⚪'
      : s.failures24h > 0 ? '🟠'
      : '🟢';
    lines.push(
      `${mark} ${s.key}\n    okundu ${ago(s.lastAttemptAt, now)} · belge ${ago(s.lastDocumentAt, now)} · 7g ${s.documents7d}`,
    );
  }

  const off = snap.sources.filter((s) => s.status !== 'active');
  if (off.length > 0) {
    lines.push('');
    lines.push(`Kapalı: ${off.map((s) => `${s.key} (${s.status})`).join(', ')}`);
  }

  lines.push('');
  lines.push('🧊 devre kesici açık · ⚪ hiç okunmadı · 🟠 son 24 saatte hata var');
  return lines.join('\n');
}

async function crawl(deps: CommandDeps, sourceKey: string): Promise<string> {
  const result = await requestSourceCrawl(deps.db, sourceKey);

  if (result.ok) {
    deps.log({ event: 'operator_crawl_requested', source: result.key });
    return [
      `✅ ${result.nameTr} sıraya alındı.`,
      '',
      'Nezaket kuralları yine geçerli: robots.txt, alan adı başına tek istek,',
      'aralarda beş saniye ve günlük bütçe. Atlanan tek şey yayın penceresi.',
      '',
      'Sonucu /durum ile görebilirsiniz.',
    ].join('\n');
  }

  if (result.reason === 'inactive') {
    return `⏸ ${result.nameTr} şu anda "${result.status}" durumda, taranmıyor.`;
  }

  return [
    `Böyle bir kaynak yok: ${sourceKey}`,
    ...(result.suggestions.length > 0
      ? ['', 'Bunu mu demek istediniz?', ...result.suggestions.map((s) => `• ${s}`)]
      : ['', 'Tam listeyi /kaynaklar ile görebilirsiniz.']),
  ].join('\n');
}
