'use client';

import { useState } from 'react';
import { ago, clock, type OperationsSnapshot, type ProcessReport } from '@/lib/operations';
import { briefFor, type Problem, type Severity } from '@/lib/ops-brain';

/**
 * The operations brain, drawn: what is wrong first, then the system as a whole.
 *
 * Each problem is a card with the three things a person needs at two in the
 * morning - what it means, where to look, what can be done - and two buttons
 * that copy: the intervention's exact command, and a brief to paste to Claude.
 * The panel itself changes nothing (the hands are the terminal, see ops:act);
 * it hands over everything needed to decide.
 */

const SEVERITY_TR: Record<Severity, { label: string; card: string; text: string }> = {
  p1: { label: 'ACİL', card: 'border-seal-500/50 bg-seal-900/25', text: 'text-seal-300' },
  p2: { label: 'BUGÜN', card: 'border-amber-400/40 bg-amber-400/[0.07]', text: 'text-amber-300' },
  p3: { label: 'BİLGİ', card: 'border-white/15 bg-white/[0.03]', text: 'text-text-on-ink-muted' },
};

/** Copies, and says so for two seconds; shows the text when the browser refuses. */
function CopyButton({ text, label }: { text: string; label: string }) {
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
        className="rounded-full border border-white/20 px-3.5 py-1.5 text-[12.5px] text-text-on-ink transition-colors duration-300 hover:bg-white/[0.07]"
      >
        {state === 'done' ? 'Kopyalandı' : label}
      </button>
      {state === 'manual' && (
        <textarea
          readOnly
          value={text}
          rows={6}
          className="w-full rounded-lg border border-white/15 bg-ink-900 p-2 font-mono text-[11.5px] text-text-on-ink"
          onFocus={(e) => e.currentTarget.select()}
        />
      )}
    </span>
  );
}

export function Problems({ problems, snapshot, now }: { problems: Problem[]; snapshot: OperationsSnapshot; now: Date }) {
  if (problems.length === 0) return null;
  return (
    <section className="mt-8">
      <h2 className="eyebrow text-text-on-ink-muted">Sorunlar · en acili önce</h2>
      <ul className="mt-3 space-y-3">
        {problems.map((problem) => {
          const tone = SEVERITY_TR[problem.severity];
          return (
            <li key={problem.id} className={`rounded-card border p-5 ${tone.card}`}>
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <p className="text-[15px] font-semibold leading-snug text-text-on-ink">{problem.titleTr}</p>
                <span className={`cite ${tone.text}`}>
                  {tone.label} · {problem.area}
                </span>
              </div>

              <details className="mt-2">
                <summary className="cursor-pointer text-[13px] text-text-on-ink-muted hover:text-text-on-ink">
                  Ne görüyoruz, ne demek, ne yapılır
                </summary>
                <ul className="mt-2 space-y-1 text-[13px] leading-[1.6] text-text-on-ink-muted">
                  {problem.facts.map((fact) => (
                    <li key={fact}>• {fact}</li>
                  ))}
                </ul>
                <p className="mt-3 text-[13.5px] leading-[1.65] text-text-on-ink">{problem.runbook.meaningTr}</p>
                {problem.runbook.firstChecksTr.length > 0 && (
                  <>
                    <p className="eyebrow mt-3 text-text-on-ink-muted">İlk bakılacaklar</p>
                    <ul className="mt-1.5 space-y-1 text-[13px] leading-[1.6] text-text-on-ink-muted">
                      {problem.runbook.firstChecksTr.map((check) => (
                        <li key={check}>• {check}</li>
                      ))}
                    </ul>
                  </>
                )}
                {problem.runbook.actions.length > 0 && (
                  <>
                    <p className="eyebrow mt-3 text-text-on-ink-muted">Müdahaleler (terminalden, onayla)</p>
                    <ul className="mt-1.5 space-y-2">
                      {problem.runbook.actions.map((action) => (
                        <li key={action.command} className="flex flex-wrap items-center gap-2">
                          <code className="rounded bg-ink-900/80 px-2 py-1 font-mono text-[11.5px] text-text-on-ink">
                            {action.command}
                          </code>
                          <CopyButton text={action.command} label="Komutu kopyala" />
                          <span className="w-full text-[12.5px] text-text-on-ink-muted">{action.whenTr}</span>
                        </li>
                      ))}
                    </ul>
                  </>
                )}
              </details>

              <div className="mt-3">
                <CopyButton text={briefFor(problem, snapshot, now)} label="Claude’a gönder" />
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function Flag({ label, on, good = true }: { label: string; on: boolean | undefined; good?: boolean }) {
  const known = on !== undefined;
  const fine = known && on === good;
  return (
    <li className="flex items-center justify-between gap-3 text-[13px]">
      <span className="text-text-on-ink-muted">{label}</span>
      <span className={known ? (fine ? 'text-verdict-500' : 'text-amber-300') : 'text-text-on-ink-muted/60'}>
        {known ? (on ? 'açık' : 'kapalı') : '—'}
      </span>
    </li>
  );
}

function uptime(report: ProcessReport, now: Date): string {
  return report.startedAt ? `${ago(report.startedAt, now)} başladı` : 'bilinmiyor';
}

export function SystemPanel({ snapshot, now }: { snapshot: OperationsSnapshot; now: Date }) {
  const system = snapshot.system;
  const worker = system.worker.detail;
  const api = snapshot.api ?? {};
  const ours = system.database.sessions
    .filter((s) => s.role === 'postgres' || s.role === 'mr_app')
    .reduce((sum, s) => sum + s.count, 0);
  const gaps = worker.sleep?.gaps24h ?? [];

  return (
    <section className="mt-8 grid grid-cols-1 gap-3 lg:grid-cols-3">
      <div className="rounded-card border border-white/10 bg-ink-850/60 p-5">
        <p className="eyebrow text-text-on-ink-muted">İşçi</p>
        <p className="cite mt-1 text-text-on-ink-muted">
          rapor {system.worker.reportedAt ? ago(system.worker.reportedAt, now) : 'yok'} · {uptime(worker, now)}
        </p>
        <ul className="mt-3 space-y-1.5">
          <Flag label="Para harcayan işler" on={worker.paidWorkPaused === undefined ? undefined : !worker.paidWorkPaused} />
          <Flag label="Hukukçu e-postası (SMTP)" on={worker.smtp} />
          <Flag label="Telegram alarmları" on={worker.telegram} />
          <Flag label="Ölü adam düğmesi" on={worker.deadMansSwitch} />
        </ul>
        <p className="eyebrow mt-4 text-text-on-ink-muted">Uyku (24 saat)</p>
        {gaps.length === 0 ? (
          <p className="mt-1.5 text-[13px] text-verdict-500">Donma yok</p>
        ) : (
          <ul className="mt-1.5 space-y-1 text-[13px] text-amber-300">
            {gaps.map((g) => (
              <li key={g.endedAt}>
                {Math.floor(g.minutes / 60)} sa {g.minutes % 60} dk · {clock(g.endedAt)}’de uyandı
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="rounded-card border border-white/10 bg-ink-850/60 p-5">
        <p className="eyebrow text-text-on-ink-muted">API</p>
        <p className="cite mt-1 text-text-on-ink-muted">
          {api.nodeEnv ?? '—'} · {uptime(api, now)}
        </p>
        <ul className="mt-3 space-y-1.5">
          <Flag label="Google girişi ve Gmail" on={api.googleOAuth} />
          <Flag label="Outlook / Microsoft 365 (yakında)" on={api.microsoftOAuth} good={false} />
          <Flag label="Ayrı API rolü (RLS)" on={api.separateAppRole} />
          <Flag label="Vekil sunucuya güven" on={api.trustProxy} good={false} />
        </ul>
      </div>

      <div className="rounded-card border border-white/10 bg-ink-850/60 p-5">
        <p className="eyebrow text-text-on-ink-muted">Veritabanı</p>
        <ul className="mt-3 space-y-1.5 text-[13px]">
          <li className="flex justify-between gap-3">
            <span className="text-text-on-ink-muted">Bizim oturumlar</span>
            <span className={ours >= system.database.sessionLimit - 3 ? 'text-amber-300' : 'text-text-on-ink'}>
              {ours} / {system.database.sessionLimit}
            </span>
          </li>
          <li className="flex justify-between gap-3">
            <span className="text-text-on-ink-muted">Boyut</span>
            <span className="text-text-on-ink">{system.database.sizeMb} MB</span>
          </li>
          <li className="flex justify-between gap-3">
            <span className="text-text-on-ink-muted">Migration</span>
            <span className="text-text-on-ink">{system.database.migrations}</span>
          </li>
          <li className="flex justify-between gap-3">
            <span className="text-text-on-ink-muted">Güvenlik bulgusu</span>
            <span className={system.security.length ? 'text-seal-400' : 'text-verdict-500'}>
              {system.security.length || 'yok'}
            </span>
          </li>
        </ul>
        <p className="cite mt-3 break-all text-text-on-ink-muted">{system.database.lastMigration ?? '—'}</p>
      </div>
    </section>
  );
}

export function BusinessPanel({ snapshot }: { snapshot: OperationsSnapshot }) {
  const { customers, drafts, deliveries, kvkk } = snapshot.system;
  const cells: { label: string; value: string; note: string }[] = [
    { label: 'Bürolar', value: String(customers.firms), note: `${customers.signups7d} yeni (7 gün)` },
    {
      label: 'Denemede',
      value: String(customers.trialing),
      note: customers.trialsEndingIn48h ? `${customers.trialsEndingIn48h} tanesi 48 saatte bitiyor` : 'yakın biten yok',
    },
    { label: 'Ödeyen', value: String(customers.active), note: customers.pastDue ? `${customers.pastDue} ödemesi gecikmiş` : 'gecikme yok' },
    { label: 'Müvekkil', value: String(customers.clients), note: `${customers.users} kullanıcı` },
    {
      label: 'İnceleme bekleyen',
      value: String(drafts.awaitingReview),
      note: drafts.oldestAwaitingHours === null ? '—' : `en eskisi ${drafts.oldestAwaitingHours} sa`,
    },
    {
      label: 'Gönderim (24 sa)',
      value: String(deliveries.sent24h),
      note: `${deliveries.failed24h} başarısız · ${deliveries.stuck} takılı · ${deliveries.unsent} kuyruk dışı`,
    },
    {
      label: 'KVKK başvurusu',
      value: String(kvkk.open),
      note: kvkk.overdue ? `${kvkk.overdue} tanesinin süresi geçti` : kvkk.nextDueAt ? `en yakını ${clock(kvkk.nextDueAt)}` : 'açık yok',
    },
  ];

  return (
    <section className="mt-8">
      <h2 className="eyebrow text-text-on-ink-muted">Bürolar ve gönderim · yalnızca sayılar</h2>
      <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-7">
        {cells.map((cell) => (
          <div key={cell.label} className="rounded-card border border-white/10 bg-ink-850/60 p-4">
            <p className="eyebrow text-text-on-ink-muted">{cell.label}</p>
            <p className="display mt-2 text-[22px] text-text-on-ink">{cell.value}</p>
            <p className="cite mt-1 text-text-on-ink-muted">{cell.note}</p>
          </div>
        ))}
      </div>
    </section>
  );
}

const ACTOR_TR = { operator: 'operatör', claude: 'Claude', telegram: 'Telegram' } as const;
const OUTCOME_TR = {
  done: { label: 'yapıldı', tone: 'text-verdict-500' },
  refused: { label: 'reddedildi', tone: 'text-amber-300' },
  failed: { label: 'başarısız', tone: 'text-seal-400' },
} as const;

export function Interventions({ snapshot, now }: { snapshot: OperationsSnapshot; now: Date }) {
  const rows = snapshot.system.interventions;
  return (
    <section className="mt-8">
      <h2 className="eyebrow text-text-on-ink-muted">Müdahale günlüğü</h2>
      {rows.length === 0 ? (
        <p className="mt-3 text-[13.5px] text-text-on-ink-muted">
          Henüz müdahale yok. Müdahaleler terminalden yapılır:{' '}
          <code className="font-mono text-[12px] text-text-on-ink">npm run ops:act -- list</code>
        </p>
      ) : (
        <ul className="mt-3 divide-y divide-white/8 rounded-card border border-white/10 bg-ink-850/60">
          {rows.map((row) => (
            <li key={`${row.happenedAt}-${row.action}`} className="p-4">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <span className="text-[13.5px] text-text-on-ink">
                  <span className="font-semibold">{ACTOR_TR[row.actor]}</span> · {row.action}{' '}
                  {row.target !== '-' && <code className="font-mono text-[12px]">{row.target}</code>}
                </span>
                <span className="cite text-text-on-ink-muted">
                  <span className={OUTCOME_TR[row.outcome].tone}>{OUTCOME_TR[row.outcome].label}</span> ·{' '}
                  {ago(row.happenedAt, now)}
                </span>
              </div>
              <p className="mt-1 text-[13px] text-text-on-ink-muted">Sebep: {row.reason}</p>
              {row.messageTr && <p className="mt-0.5 text-[13px] text-text-on-ink-muted">Sonuç: {row.messageTr}</p>}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
