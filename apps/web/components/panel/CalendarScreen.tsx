'use client';

import Link from 'next/link';
import { useMemo, useState } from 'react';
import {
  BASIS_LABEL_TR,
  TODAY,
  calendarRows,
  dateParts,
  daysUntil,
  isComputed,
  relativeDayTr,
  type CalendarRow,
  type EntryKind,
} from '@/lib/calendar';
import { CURRENT_USER } from '@/lib/panel-data';
import { CalendarFeedDialog } from './CalendarFeedDialog';
import { usePanel } from './PanelContext';

/**
 * The compliance calendar.
 *
 * The question a lawyer has on a Monday morning is not "what was published" but
 * "what comes into force, or falls due, before I next look" - and until now the
 * answer lived in whichever calendar somebody remembered to copy it into. Every
 * date here was read out of the regulation's own text, and each one carries the
 * sentence that set it, so "where does 1 July come from?" is answered on the
 * line that says 1 July.
 *
 * A date computed from a period ("altı ay içinde") is marked as computed and
 * asks to be checked: the arithmetic is ours, and a lawyer counting a statutory
 * period is right not to take anyone's word for it.
 */

type View = 'upcoming' | 'past' | 'all';
type KindFilter = EntryKind | 'all';

const VIEWS: { key: View; label: string }[] = [
  { key: 'upcoming', label: 'Yaklaşan' },
  { key: 'past', label: 'Geçmiş' },
  { key: 'all', label: 'Tümü' },
];

const KINDS: { key: KindFilter; label: string }[] = [
  { key: 'all', label: 'Hepsi' },
  { key: 'effective', label: 'Yürürlük' },
  { key: 'deadline', label: 'Son tarih' },
];

export function CalendarScreen() {
  const panel = usePanel();
  const [view, setView] = useState<View>('upcoming');
  const [kind, setKind] = useState<KindFilter>('all');
  const [feedOpen, setFeedOpen] = useState(false);
  const [subscribed, setSubscribed] = useState(false);

  const rows = useMemo(() => calendarRows(), []);
  const upcoming = rows.filter((r) => daysUntil(r.dueOn) >= 0);
  const withinWeek = upcoming.filter((r) => daysUntil(r.dueOn) <= 7).length;
  const withinMonth = upcoming.filter((r) => daysUntil(r.dueOn) <= 30).length;
  const toCheck = upcoming.filter((r) => isComputed(r.basis)).length;

  const visible = rows
    .filter((r) => (view === 'upcoming' ? daysUntil(r.dueOn) >= 0 : view === 'past' ? daysUntil(r.dueOn) < 0 : true))
    .filter((r) => kind === 'all' || r.kind === kind)
    .sort((a, b) => (view === 'past' ? b.dueOn.localeCompare(a.dueOn) : a.dueOn.localeCompare(b.dueOn)));

  const months = groupByMonth(visible);
  const today = dateParts(TODAY);
  const delivers = panel.allows('delivery');

  return (
    <div className="mx-auto max-w-[1080px]">
      <div className="mb-6 grid grid-cols-2 gap-3 lg:grid-cols-[repeat(3,minmax(0,1fr))_minmax(0,1.35fr)]">
        <Stat label="7 gün içinde" value={withinWeek} tone={withinWeek > 0 ? 'urgent' : 'plain'} />
        <Stat label="30 gün içinde" value={withinMonth} tone="plain" />
        <Stat label="Teyit edilecek" value={toCheck} sub="süreden hesaplanan" tone={toCheck > 0 ? 'check' : 'plain'} />
        <button
          type="button"
          onClick={() => setFeedOpen(true)}
          className="group col-span-2 flex items-center gap-4 rounded-card border border-black/8 bg-ink-900 px-5 py-4 text-left text-text-on-ink transition-transform duration-300 hover:-translate-y-0.5 lg:col-span-1"
        >
          <span aria-hidden className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-white/[0.08]">
            <svg width="20" height="20" viewBox="0 0 20 20" fill="none">
              <rect x="3" y="4.5" width="14" height="12" rx="2" stroke="currentColor" strokeWidth="1.5" />
              <path d="M3 8.5h14M7 2.8v3.2M13 2.8v3.2" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
              <path d="m8 12.4 1.6 1.6L12.6 11" stroke="#ff4f60" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </span>
          <span className="min-w-0">
            <span className="block text-[14px] font-semibold">
              {subscribed ? 'Takviminize bağlı' : 'Outlook / Google Takvim’e ekle'}
            </span>
            <span className="mt-0.5 block text-[12px] leading-[1.5] text-text-on-ink-muted">
              {subscribed ? 'Adresi görmek ya da yenilemek için' : 'Tarihler kendi takviminizde, 7 ve 1 gün önce hatırlatmayla'}
            </span>
          </span>
        </button>
      </div>

      <div className="mb-5 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <Segmented options={VIEWS} value={view} onChange={setView} label="Görünüm" />
        <Segmented options={KINDS} value={kind} onChange={setKind} label="Tarih türü" />
      </div>

      {months.length === 0 ? (
        <div className="rounded-card border border-dashed border-black/12 bg-paper-50 px-6 py-16 text-center">
          <p className="display text-[20px] text-text-on-paper">
            {view === 'past' ? 'Geçmişte bir tarih yok' : 'Yaklaşan bir tarih yok'}
          </p>
          <p className="mx-auto mt-2 max-w-[52ch] text-[14px] leading-[1.7] text-text-on-paper-muted">
            Takip ettiğiniz bir düzenleme yürürlük ya da son tarih belirlediğinde burada, onu belirleyen cümleyle
            birlikte görünür.
          </p>
        </div>
      ) : (
        <div className="space-y-8">
          {view === 'all' && (
            <p className="cite text-text-on-paper-muted">
              bugün · {today.day} {today.monthTr} {today.year}, {today.weekdayTr}
            </p>
          )}
          {months.map((month) => (
            <section key={month.key} aria-labelledby={`ay-${month.key}`}>
              <header className="mb-3 flex items-baseline gap-3 border-b border-black/8 pb-2">
                <h2 id={`ay-${month.key}`} className="display text-[20px] text-text-on-paper">
                  {month.label}
                </h2>
                <span className="cite text-text-on-paper-muted">{month.rows.length} tarih</span>
              </header>
              <ol className="space-y-3">
                {month.rows.map((row) => (
                  <li key={`${row.changeId}-${row.kind}-${row.dueOn}`}>
                    <Entry row={row} showCount={delivers} />
                  </li>
                ))}
              </ol>
            </section>
          ))}
        </div>
      )}

      <p className="mt-8 max-w-[76ch] text-[12.5px] leading-[1.7] text-text-on-paper-muted">
        Tarihler yayımlanan metnin kendisinden okunur; her tarih onu belirleyen cümleyle gelir. Metin bir tarih ya da
        hesaplanabilir bir süre vermiyorsa (ör. “eşiği aştığı tarihten itibaren otuz gün içinde”) takvime tarih
        konmaz — o yükümlülük yayının özetinde durur.
      </p>

      {feedOpen && (
        <CalendarFeedDialog
          subscribed={subscribed}
          canManage={CURRENT_USER.role !== 'assistant'}
          onClose={() => setFeedOpen(false)}
          onChange={setSubscribed}
        />
      )}
    </div>
  );
}

function Entry({ row, showCount }: { row: CalendarRow; showCount: boolean }) {
  const days = daysUntil(row.dueOn);
  const parts = dateParts(row.dueOn);
  const computed = isComputed(row.basis);
  const soon = days >= 0 && days <= 7;
  const past = days < 0;

  return (
    <article
      className={`grid grid-cols-[64px_minmax(0,1fr)] gap-4 rounded-card border bg-paper-50 p-4 transition-colors duration-200 hover:bg-white sm:grid-cols-[76px_minmax(0,1fr)_auto] sm:p-5 ${
        soon ? 'border-seal-500/35' : 'border-black/8'
      } ${past ? 'opacity-75' : ''}`}
    >
      <div
        className={`flex flex-col items-center justify-center rounded-xl py-2.5 text-center ${
          row.kind === 'effective' ? 'bg-ink-900 text-text-on-ink' : 'seal-gradient text-white'
        }`}
      >
        <span className="display text-[28px] leading-none">{parts.day}</span>
        <span className="cite mt-1 uppercase tracking-wide opacity-85">{parts.monthShortTr}</span>
        <span className="mt-0.5 hidden text-[10.5px] opacity-70 sm:block">{parts.weekdayTr}</span>
      </div>

      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
          <span
            className={`rounded-full px-2 py-0.5 text-[11.5px] font-medium ${
              row.kind === 'effective' ? 'bg-black/[0.07] text-text-on-paper' : 'bg-seal-500/10 text-seal-600'
            }`}
          >
            {row.kind === 'effective' ? 'Yürürlük' : 'Son tarih'}
          </span>
          <span className={`cite ${soon ? 'font-semibold text-seal-600' : 'text-text-on-paper-muted'}`}>
            {relativeDayTr(days)}
          </span>
          <span aria-hidden className="h-[3px] w-[3px] rounded-full bg-black/20" />
          <span className="cite text-text-on-paper-muted">
            {row.change.sourceNameTr} · {row.change.officialRef}
          </span>
        </div>

        <h3 className="mt-2 text-[15.5px] font-semibold leading-[1.4] text-text-on-paper">{row.change.flash.subjectTr}</h3>
        <p className="mt-0.5 line-clamp-1 text-[12.5px] text-text-on-paper-muted">{row.change.title}</p>

        <blockquote className="mt-3 border-l-2 border-seal-500/40 pl-3 text-[13px] italic leading-[1.6] text-text-on-paper">
          “{row.quote}”
        </blockquote>

        <p
          className={`mt-2 flex flex-wrap items-center gap-1.5 text-[12px] ${
            computed ? 'text-brass-500' : 'text-text-on-paper-muted'
          }`}
        >
          <span aria-hidden>{computed ? '⚖' : '✓'}</span>
          {BASIS_LABEL_TR[row.basis]}
          {computed && <span className="text-text-on-paper-muted">· süre hesabını teyit edin</span>}
        </p>
      </div>

      <div className="col-span-2 flex items-center justify-between gap-3 border-t border-black/6 pt-3 sm:col-span-1 sm:flex-col sm:items-end sm:justify-between sm:border-0 sm:pt-0">
        {showCount && row.recipientCount > 0 ? (
          <span className="cite text-text-on-paper-muted" title="Bu yayının önerildiği müvekkil sayısı">
            {row.recipientCount} müvekkil
          </span>
        ) : row.change.suggestedAudience === 'none' ? (
          <span className="cite text-text-on-paper-muted">avukat notu</span>
        ) : (
          <span />
        )}
        <Link
          href={`/panel/mevzuat/${row.changeId}`}
          className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border border-black/12 px-3 py-1.5 text-[12.5px] text-text-on-paper transition-colors hover:border-black/25 hover:bg-black/[0.03]"
        >
          Yayını aç <span aria-hidden>→</span>
        </Link>
      </div>
    </article>
  );
}

function groupByMonth(rows: readonly CalendarRow[]): { key: string; label: string; rows: CalendarRow[] }[] {
  const groups = new Map<string, CalendarRow[]>();
  for (const row of rows) {
    const key = row.dueOn.slice(0, 7);
    groups.set(key, [...(groups.get(key) ?? []), row]);
  }
  return [...groups].map(([key, list]) => {
    const parts = dateParts(`${key}-01`);
    return { key, label: `${parts.monthTr} ${parts.year}`, rows: list };
  });
}

function Stat({ label, value, sub, tone }: { label: string; value: number; sub?: string; tone: 'plain' | 'urgent' | 'check' }) {
  const ring = tone === 'urgent' ? 'border-seal-500/35 bg-seal-500/[0.05]' : tone === 'check' ? 'border-brass-400/35 bg-brass-400/[0.06]' : 'border-black/8 bg-paper-50';
  return (
    <div className={`rounded-card border px-4 py-3.5 ${ring}`}>
      <p className="eyebrow text-text-on-paper-muted">{label}</p>
      <p className={`display mt-1.5 text-[26px] leading-none ${tone === 'urgent' ? 'text-seal-600' : 'text-text-on-paper'}`}>{value}</p>
      {sub && <p className="cite mt-1 text-text-on-paper-muted">{sub}</p>}
    </div>
  );
}

function Segmented<T extends string>({
  options,
  value,
  onChange,
  label,
}: {
  options: readonly { key: T; label: string }[];
  value: T;
  onChange: (next: T) => void;
  label: string;
}) {
  return (
    <div role="radiogroup" aria-label={label} className="flex gap-1 rounded-xl border border-black/8 bg-paper-50 p-1">
      {options.map((option) => {
        const on = option.key === value;
        return (
          <button
            key={option.key}
            type="button"
            role="radio"
            aria-checked={on}
            onClick={() => onChange(option.key)}
            className={`rounded-lg px-3.5 py-2 text-[13.5px] transition-colors duration-200 ${
              on ? 'bg-ink-900 text-text-on-ink' : 'text-text-on-paper-muted hover:bg-black/[0.04] hover:text-text-on-paper'
            }`}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
}
