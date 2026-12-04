'use client';

import { useState, type ReactNode } from 'react';
import { VERDICT_TR, ago, clock, verdict, type OperationsSnapshot } from '@/lib/operations';
import { SEVERITY_WORD, briefFor, type Health, type Problem, type Severity, type Tile } from '@/lib/ops-brain';

/**
 * The operations brain, drawn for the person who owns the firm, not the one
 * who wrote the code.
 *
 * Read top to bottom it answers three questions in order: is everything all
 * right (six tiles, one word each), what needs doing (a to-do list in plain
 * Turkish, each item with "what happened" and "what to do"), and - only for
 * whoever wants it - the evidence, folded away at the bottom. The first version
 * led with the evidence, and its owner said looking at it told him very little.
 *
 * "Claude'a gönder" copies the problem to the clipboard and nothing else: no
 * request leaves the browser. The fix happens in the operator's own terminal,
 * with Claude, on the operator's word.
 */

// ------------------------------------------------------------------ bits

const HEALTH_STYLE: Record<Health, { word: string; dot: string; pill: string }> = {
  iyi: { word: 'İyi', dot: 'bg-verdict-500', pill: 'bg-verdict-500/10 text-verdict-600' },
  dikkat: { word: 'Dikkat', dot: 'bg-brass-400', pill: 'bg-brass-400/15 text-brass-500' },
  sorun: { word: 'Sorun', dot: 'bg-seal-500', pill: 'bg-seal-500/10 text-seal-600' },
  bekleniyor: { word: 'Bekleniyor', dot: 'bg-black/25', pill: 'bg-black/[0.05] text-text-on-paper-muted' },
};

const SEVERITY_STYLE: Record<Severity, { stripe: string; pill: string }> = {
  p1: { stripe: 'bg-seal-500', pill: 'bg-seal-500/10 text-seal-600' },
  p2: { stripe: 'bg-brass-400', pill: 'bg-brass-400/15 text-brass-500' },
  p3: { stripe: 'bg-black/15', pill: 'bg-black/[0.05] text-text-on-paper-muted' },
};

/** Copies, and says so; shows the text to copy by hand when the browser refuses. */
function CopyButton({ text, label, primary = false }: { text: string; label: string; primary?: boolean }) {
  const [state, setState] = useState<'idle' | 'done' | 'manual'>('idle');
  return (
    <span className="inline-flex flex-col gap-2">
      <button
        type="button"
        onClick={() => {
          navigator.clipboard.writeText(text).then(
            () => {
              setState('done');
              setTimeout(() => setState('idle'), 2000);
            },
            () => setState('manual'),
          );
        }}
        className={
          primary
            ? 'rounded-full bg-ink-900 px-4 py-2 text-[13px] font-semibold text-text-on-ink transition-colors duration-200 hover:bg-ink-800'
            : 'rounded-full border border-black/15 px-3 py-1.5 text-[12.5px] text-text-on-paper transition-colors duration-200 hover:bg-black/[0.04]'
        }
      >
        {state === 'done' ? 'Kopyalandı ✓' : label}
      </button>
      {state === 'manual' && (
        <textarea
          readOnly
          value={text}
          rows={6}
          aria-label="Kopyalanacak metin"
          className="w-full rounded-lg border border-black/15 bg-white p-2 font-mono text-[11.5px] text-text-on-paper"
          onFocus={(e) => e.currentTarget.select()}
        />
      )}
    </span>
  );
}

// ------------------------------------------------------------------ health

export function HealthGrid({ tiles }: { tiles: Tile[] }) {
  return (
    <section aria-label="Genel durum" className="mt-6 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
      {tiles.map((tile) => {
        const style = HEALTH_STYLE[tile.health];
        return (
          <div key={tile.key} className="rounded-card border border-black/8 bg-white p-5">
            <div className="flex items-center justify-between gap-3">
              <p className="text-[13px] font-medium text-text-on-paper-muted">{tile.labelTr}</p>
              <span className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[12px] font-semibold ${style.pill}`}>
                <span aria-hidden className={`h-1.5 w-1.5 rounded-full ${style.dot}`} />
                {style.word}
              </span>
            </div>
            <p className="mt-2.5 text-[14.5px] leading-[1.55] text-text-on-paper">{tile.sayTr}</p>
          </div>
        );
      })}
    </section>
  );
}

// ------------------------------------------------------------------- to-do

export function TodoList({ problems, snapshot, now }: { problems: Problem[]; snapshot: OperationsSnapshot; now: Date }) {
  return (
    <section className="mt-10">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="display text-[22px] text-text-on-paper">Yapılacaklar</h2>
        <p className="text-[13px] text-text-on-paper-muted">
          En acili üstte · “Claude’a gönder” sorunu panoya kopyalar, bu terminale yapıştırın
        </p>
      </div>

      {problems.length === 0 ? (
        <p className="mt-4 rounded-card border border-black/8 bg-white p-5 text-[14.5px] text-text-on-paper">
          Yapılacak bir şey yok.
        </p>
      ) : (
        <ol className="mt-4 space-y-3">
          {problems.map((problem) => {
            const style = SEVERITY_STYLE[problem.severity];
            return (
              <li key={problem.id} className="relative overflow-hidden rounded-card border border-black/8 bg-white">
                <span aria-hidden className={`absolute inset-y-0 left-0 w-1 ${style.stripe}`} />
                <div className="p-5 pl-6">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <p className="text-[16px] font-semibold leading-snug text-text-on-paper">{problem.titleTr}</p>
                    <span className={`shrink-0 rounded-full px-2.5 py-0.5 text-[12px] font-semibold ${style.pill}`}>
                      {SEVERITY_WORD[problem.severity]}
                    </span>
                  </div>

                  <dl className="mt-3 grid grid-cols-1 gap-x-6 gap-y-2 text-[14px] leading-[1.6] sm:grid-cols-[110px_minmax(0,1fr)]">
                    <dt className="font-medium text-text-on-paper-muted">Ne oldu?</dt>
                    <dd className="text-text-on-paper">{problem.whatTr}</dd>
                    <dt className="font-medium text-text-on-paper-muted">Ne yapmalı?</dt>
                    <dd className="text-text-on-paper">{problem.todoTr}</dd>
                  </dl>

                  <div className="mt-4 flex flex-wrap items-center gap-3">
                    <CopyButton text={briefFor(problem, snapshot, now)} label="Claude’a gönder" primary />
                    <details className="group w-full sm:w-auto">
                      <summary className="cursor-pointer list-none text-[13px] text-text-on-paper-muted underline underline-offset-4 hover:text-text-on-paper">
                        Teknik ayrıntı
                      </summary>
                      <TechnicalDetail problem={problem} />
                    </details>
                  </div>
                </div>
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}

function TechnicalDetail({ problem }: { problem: Problem }) {
  return (
    <div className="mt-3 w-full rounded-lg bg-paper-100 p-4 text-[13px] leading-[1.6] text-text-on-paper">
      <p className="font-medium text-text-on-paper-muted">Sistemin söylediği</p>
      <ul className="mt-1 space-y-1">
        {problem.facts.map((fact) => (
          <li key={fact} className="break-words">• {fact}</li>
        ))}
      </ul>
      <p className="mt-3 font-medium text-text-on-paper-muted">Ne demek</p>
      <p className="mt-1">{problem.runbook.meaningTr}</p>
      {problem.runbook.firstChecksTr.length > 0 && (
        <>
          <p className="mt-3 font-medium text-text-on-paper-muted">İlk bakılacaklar</p>
          <ul className="mt-1 space-y-1">
            {problem.runbook.firstChecksTr.map((check) => (
              <li key={check}>• {check}</li>
            ))}
          </ul>
        </>
      )}
      {problem.runbook.actions.length > 0 && (
        <>
          <p className="mt-3 font-medium text-text-on-paper-muted">Müdahale komutları (terminalden, onayınızla)</p>
          <ul className="mt-1.5 space-y-2.5">
            {problem.runbook.actions.map((action) => (
              <li key={action.command}>
                <p>{action.whenTr}</p>
                <div className="mt-1 flex flex-wrap items-center gap-2">
                  <code className="break-all rounded bg-white px-2 py-1 font-mono text-[11.5px]">{action.command}</code>
                  <CopyButton text={action.command} label="Komutu kopyala" />
                </div>
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}

// ----------------------------------------------------------------- details

/** A folded section: a line that says what is inside, and the inside. */
function Fold({ title, summary, children }: { title: string; summary: string; children: ReactNode }) {
  return (
    <details className="group rounded-card border border-black/8 bg-white">
      <summary className="flex cursor-pointer list-none items-center justify-between gap-4 p-5">
        <span>
          <span className="block text-[15px] font-semibold text-text-on-paper">{title}</span>
          <span className="mt-0.5 block text-[13px] text-text-on-paper-muted">{summary}</span>
        </span>
        <span aria-hidden className="text-[18px] text-text-on-paper-muted transition-transform duration-200 group-open:rotate-45">
          +
        </span>
      </summary>
      <div className="border-t border-black/8 p-5">{children}</div>
    </details>
  );
}

function Row({ label, value, tone = 'plain' }: { label: string; value: string; tone?: 'plain' | 'good' | 'warn' | 'bad' }) {
  const color =
    tone === 'good' ? 'text-verdict-600' : tone === 'warn' ? 'text-brass-500' : tone === 'bad' ? 'text-seal-600' : 'text-text-on-paper';
  return (
    <li className="flex items-baseline justify-between gap-4 py-1.5 text-[14px]">
      <span className="text-text-on-paper-muted">{label}</span>
      <span className={`text-right font-medium ${color}`}>{value}</span>
    </li>
  );
}

const SOURCE_TONE: Record<'good' | 'warn' | 'bad' | 'off', string> = {
  good: 'text-verdict-600',
  warn: 'text-brass-500',
  bad: 'text-seal-600',
  off: 'text-text-on-paper-muted',
};

export function Details({ snapshot, now }: { snapshot: OperationsSnapshot; now: Date }) {
  const system = snapshot.system;
  const worker = system.worker.detail;
  const api = snapshot.api ?? {};
  const t = snapshot.totals;
  const verdicts = snapshot.sources.map((s) => verdict(s, now));
  const working = verdicts.filter((v) => v === 'working').length;
  const troubled = verdicts.filter((v) => v === 'failing' || v === 'frozen' || v === 'quiet').length;
  const ours = system.database.sessions
    .filter((s) => s.role === 'postgres' || s.role === 'mr_app')
    .reduce((sum, s) => sum + s.count, 0);
  const c = system.customers;
  const d = system.deliveries;
  const k = system.kvkk;

  return (
    <section className="mt-10 space-y-3 pb-16">
      <h2 className="display text-[22px] text-text-on-paper">Ayrıntılar</h2>

      <Fold
        title="Kurumlar"
        summary={`${snapshot.sources.length} kurum · ${working} düzenli okunuyor${troubled ? ` · ${troubled} tanesinde sorun var` : ''}`}
      >
        <div className="overflow-x-auto">
          <table className="w-full min-w-[560px] border-collapse text-left text-[13.5px]">
            <thead>
              <tr className="text-text-on-paper-muted">
                <th scope="col" className="pb-2 font-medium">Kurum</th>
                <th scope="col" className="pb-2 font-medium">Durum</th>
                <th scope="col" className="pb-2 font-medium">Son okuma</th>
                <th scope="col" className="pb-2 font-medium">Son belge</th>
                <th scope="col" className="pb-2 text-right font-medium">7 günde belge</th>
              </tr>
            </thead>
            <tbody>
              {snapshot.sources.map((source) => {
                const said = VERDICT_TR[verdict(source, now)];
                return (
                  <tr key={source.key} className="border-t border-black/[0.06]">
                    <th scope="row" className="py-2 pr-3 font-normal text-text-on-paper">{source.nameTr}</th>
                    <td className={`py-2 pr-3 ${SOURCE_TONE[said.tone]}`}>{said.label}</td>
                    <td className="py-2 pr-3 text-text-on-paper-muted">{ago(source.lastAttemptAt, now)}</td>
                    <td className="py-2 pr-3 text-text-on-paper-muted">{ago(source.lastDocumentAt, now)}</td>
                    <td className="py-2 text-right text-text-on-paper-muted">{source.documents7d}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </Fold>

      <Fold
        title="Sistem"
        summary={`İşçi ${system.worker.reportedAt ? `${ago(system.worker.reportedAt, now)} rapor verdi` : 'rapor vermiyor'} · veritabanı bağlantısı ${ours}/${system.database.sessionLimit}`}
      >
        <div className="grid grid-cols-1 gap-8 md:grid-cols-3">
          <div>
            <p className="text-[13px] font-semibold text-text-on-paper">Arka plan işçisi</p>
            <ul className="mt-2 divide-y divide-black/[0.06]">
              <Row label="Durum" value={system.worker.reportedAt ? `Çalışıyor, ${ago(worker.startedAt ?? null, now)} başladı` : 'Rapor yok'} tone={system.worker.reportedAt ? 'good' : 'bad'} />
              <Row label="Yapay zekâ özetleri" value={worker.paidWorkPaused ? 'Durduruldu (bilerek)' : 'Çalışıyor'} tone={worker.paidWorkPaused ? 'warn' : 'good'} />
              <Row label="Avukat bildirimleri" value={worker.smtp ? 'Çalışıyor' : 'Kurulmadı'} tone={worker.smtp ? 'good' : 'warn'} />
              <Row label="Telegram alarmları" value={worker.telegram ? 'Çalışıyor' : 'Kurulmadı'} tone={worker.telegram ? 'good' : 'bad'} />
              <Row label="Dış izleme" value={worker.deadMansSwitch ? 'Var' : 'Kurulmadı'} tone={worker.deadMansSwitch ? 'good' : 'warn'} />
              <Row
                label="Uyku (24 saat)"
                value={(worker.sleep?.gaps24h.length ?? 0) === 0 ? 'Uyumadı' : `${worker.sleep?.gaps24h.length} kez uyudu`}
                tone={(worker.sleep?.gaps24h.length ?? 0) === 0 ? 'good' : 'warn'}
              />
            </ul>
          </div>
          <div>
            <p className="text-[13px] font-semibold text-text-on-paper">Site ve API</p>
            <ul className="mt-2 divide-y divide-black/[0.06]">
              <Row label="Durum" value={`Çalışıyor, ${ago(api.startedAt ?? null, now)} başladı`} tone="good" />
              <Row label="Giriş" value={api.signIn ? 'Çalışıyor' : 'Çalışmıyor'} tone={api.signIn ? 'good' : 'bad'} />
              <Row
                label="Büro posta kutusu bağlama"
                value={api.clientMailbox ? 'Açık' : 'Kapalı'}
                tone={api.clientMailbox ? 'good' : 'bad'}
              />
              <Row label="Büro verisi ayrımı" value={api.separateAppRole ? 'Açık' : 'Kapalı'} tone={api.separateAppRole ? 'good' : 'bad'} />
              <Row label="Ortam" value={api.nodeEnv === 'production' ? 'Canlı' : 'Geliştirme'} />
            </ul>
          </div>
          <div>
            <p className="text-[13px] font-semibold text-text-on-paper">Veritabanı</p>
            <ul className="mt-2 divide-y divide-black/[0.06]">
              <Row
                label="Bağlantılar"
                value={`${ours} / ${system.database.sessionLimit}`}
                tone={ours >= system.database.sessionLimit - 3 ? 'warn' : 'good'}
              />
              <Row label="Güvenlik denetimi" value={system.security.length ? `${system.security.length} bulgu` : 'Temiz'} tone={system.security.length ? 'bad' : 'good'} />
              <Row label="Boyut" value={`${system.database.sizeMb} MB`} />
              <Row label="Son değişiklik" value={system.database.lastMigrationAt ? clock(system.database.lastMigrationAt) : '—'} />
            </ul>
            <p className="mt-2 break-all text-[11.5px] text-text-on-paper-muted">{system.database.lastMigration ?? ''}</p>
          </div>
        </div>
        <ul className="mt-6 grid grid-cols-2 gap-x-8 divide-black/[0.06] sm:grid-cols-4">
          <Row label="Son tarama" value={ago(t.lastAttemptAt, now)} />
          <Row label="Son belge" value={ago(t.lastDocumentAt, now)} />
          <Row label="24 saatte istek" value={`${t.attempts24h}${t.failures24h ? ` (${t.failures24h} hatalı)` : ''}`} />
          <Row label="24 saatte belge" value={`${t.documents24h}`} />
        </ul>
      </Fold>

      <Fold title="Bürolar ve gönderim" summary={`${c.firms} büro · ${c.clients} müvekkil · son 24 saatte ${d.sent24h} e-posta`}>
        <ul className="grid grid-cols-1 gap-x-10 sm:grid-cols-2">
          <Row label="Bürolar (yeni, 7 gün)" value={`${c.firms} (${c.signups7d})`} />
          <Row label="Denemede" value={`${c.trialing}${c.trialsEndingIn48h ? ` · ${c.trialsEndingIn48h} tanesi 48 saatte bitiyor` : ''}`} />
          <Row label="Ödeyen" value={`${c.active}${c.pastDue ? ` · ${c.pastDue} gecikmiş` : ''}`} />
          <Row label="Aboneliği bitmiş" value={`${c.lapsed}`} />
          <Row label="Kullanıcı / müvekkil" value={`${c.users} / ${c.clients}`} />
          <Row label="Onay bekleyen özet" value={`${system.drafts.awaitingReview}`} />
          <Row label="Gönderilen e-posta (24 sa)" value={`${d.sent24h}`} />
          <Row label="Gönderilemeyen / yarıda kalan" value={`${d.failed24h} / ${d.stuck}`} tone={d.failed24h || d.stuck ? 'warn' : 'plain'} />
          <Row label="KVKK başvurusu (açık)" value={`${k.open}${k.overdue ? ` · ${k.overdue} süresi geçti` : ''}`} tone={k.overdue ? 'bad' : 'plain'} />
        </ul>
      </Fold>

      <Fold
        title="Müdahale geçmişi"
        summary={system.interventions.length ? `${system.interventions.length} kayıt · en sonuncusu ${ago(system.interventions[0]?.happenedAt ?? null, now)}` : 'Henüz müdahale yok'}
      >
        {system.interventions.length === 0 ? (
          <p className="text-[14px] text-text-on-paper-muted">
            Müdahaleler terminalden yapılır ve burada görünür. Liste için:{' '}
            <code className="font-mono text-[12.5px]">npm run ops:act -- list</code>
          </p>
        ) : (
          <ul className="divide-y divide-black/[0.06]">
            {system.interventions.map((row) => (
              <li key={`${row.happenedAt}-${row.action}`} className="py-3 text-[14px]">
                <p className="text-text-on-paper">
                  <span className="font-semibold">{row.actor === 'claude' ? 'Claude' : row.actor === 'telegram' ? 'Telegram' : 'Siz'}</span>{' '}
                  · {row.messageTr || `${row.action} ${row.target}`}
                </p>
                <p className="mt-0.5 text-[13px] text-text-on-paper-muted">
                  {ago(row.happenedAt, now)} · sebep: {row.reason} ·{' '}
                  {row.outcome === 'done' ? 'yapıldı' : row.outcome === 'refused' ? 'reddedildi' : 'başarısız'}
                </p>
              </li>
            ))}
          </ul>
        )}
      </Fold>

      <Fold
        title="Arka plan işleri"
        summary={`${snapshot.queues.reduce((n, q) => n + q.waiting, 0)} iş sırada · ${system.deadLetters.length} başarısız iş (7 gün)`}
      >
        <ul className="divide-y divide-black/[0.06]">
          {snapshot.workers.map((w) => (
            <Row key={w.role} label={`İşçi: ${w.role}`} value={ago(w.lastSeenAt, now)} tone={w.minutesAgo > 20 ? 'bad' : 'plain'} />
          ))}
          {snapshot.queues.map((q) => (
            <Row key={q.queue} label={`Sırada: ${q.queue}`} value={`${q.waiting}${q.oldestMinutes !== null ? ` · en eskisi ${q.oldestMinutes} dk` : ''}`} />
          ))}
          {system.deadLetters.map((l) => (
            <Row key={`${l.queue}:${l.msgId}`} label={`Başarısız iş ${l.queue}:${l.msgId}`} value={clock(l.archivedAt)} tone="warn" />
          ))}
        </ul>
      </Fold>
    </section>
  );
}
