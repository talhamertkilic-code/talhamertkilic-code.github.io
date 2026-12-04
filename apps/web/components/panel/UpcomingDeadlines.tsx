'use client';

import Link from 'next/link';
import { calendarRows, dateParts, daysUntil, isComputed, relativeDayTr } from '@/lib/calendar';

/**
 * The next dates on the compliance calendar, where the working day starts.
 *
 * The inbox answers "what was published"; this strip answers "what is coming",
 * which is the question that costs a firm when nobody asks it. Three at most:
 * the full list is one click away, and a fourth line here would push the inbox -
 * the thing the lawyer came to do - below the fold.
 */
export function UpcomingDeadlines() {
  const next = calendarRows()
    .filter((r) => daysUntil(r.dueOn) >= 0)
    .sort((a, b) => a.dueOn.localeCompare(b.dueOn))
    .slice(0, 3);

  if (next.length === 0) return null;

  return (
    <section aria-labelledby="yaklasan-tarihler" className="mx-auto mb-6 max-w-[1080px]">
      <div className="mb-2.5 flex items-baseline justify-between gap-3">
        <h2 id="yaklasan-tarihler" className="eyebrow text-text-on-paper-muted">
          Yaklaşan tarihler
        </h2>
        <Link href="/panel/takvim" className="text-[12.5px] text-seal-600 underline underline-offset-4">
          Uyum takvimi
        </Link>
      </div>
      <ol className="grid grid-cols-1 gap-3 md:grid-cols-3">
        {next.map((row) => {
          const parts = dateParts(row.dueOn);
          const days = daysUntil(row.dueOn);
          return (
            <li key={`${row.changeId}-${row.kind}-${row.dueOn}`}>
              <Link
                href={`/panel/mevzuat/${row.changeId}`}
                className="group flex h-full gap-3 rounded-card border border-black/8 bg-paper-50 p-3.5 transition-colors duration-200 hover:border-black/16 hover:bg-white"
              >
                <span
                  className={`flex w-[52px] shrink-0 flex-col items-center justify-center rounded-lg py-1.5 ${
                    row.kind === 'effective' ? 'bg-ink-900 text-text-on-ink' : 'seal-gradient text-white'
                  }`}
                >
                  <span className="display text-[20px] leading-none">{parts.day}</span>
                  <span className="cite mt-0.5 uppercase opacity-85">{parts.monthShortTr}</span>
                </span>
                <span className="min-w-0">
                  <span className="cite block text-text-on-paper-muted">
                    {row.kind === 'effective' ? 'Yürürlük' : 'Son tarih'} · {relativeDayTr(days)}
                    {isComputed(row.basis) ? ' · hesaplandı' : ''}
                  </span>
                  <span className="mt-1 line-clamp-2 block text-[13.5px] font-medium leading-[1.4] text-text-on-paper">
                    {row.change.flash.subjectTr}
                  </span>
                </span>
              </Link>
            </li>
          );
        })}
      </ol>
    </section>
  );
}
