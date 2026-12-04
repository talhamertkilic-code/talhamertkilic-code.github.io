'use client';

import Link from 'next/link';
import { CALENDAR_ENTRIES, TODAY, daysUntil, relativeDayTr } from '@/lib/calendar';
import { CHANGES } from '@/lib/panel-data';
import { addDays, istanbulDay } from '@/lib/weeks';
import { useInbox } from './InboxContext';

/**
 * The morning in four numbers.
 *
 * What a lawyer wants to know before reading anything: how much is waiting and
 * how much of it is critical, which dates are close, whether a law they follow
 * was touched, and what already went out this week. Each number opens the list
 * behind it.
 */
export function TodayStrip() {
  const inbox = useInbox();
  const open = CHANGES.filter((c) => {
    const s = inbox.statusOf(c);
    return (s === 'pending_review' || s === 'edited') && !inbox.demotedBy(c);
  });
  const critical = open.filter((c) => c.urgency === 'critical').length;
  const soon = CALENDAR_ENTRIES.filter((e) => daysUntil(e.dueOn, TODAY) >= 0);
  const soonest = soon.reduce<number | null>((min, e) => {
    const d = daysUntil(e.dueOn, TODAY);
    return min === null || d < min ? d : min;
  }, null);
  const watchedOpen = open.filter((c) => inbox.watchedOf(c).length > 0).length;
  // The last seven days rather than "this week": on a Monday morning, this
  // week's number is always nought.
  const since = addDays(TODAY, -7);
  const approvedLately = CHANGES.filter((c) => {
    const a = inbox.approvalOf(c);
    return a !== null && istanbulDay(a.at) >= since;
  }).length;

  const cards: { href: string; value: number; label: string; note: string; tone?: 'seal' | 'brass' }[] = [
    {
      href: '/panel',
      value: open.length,
      label: 'incelemenizi bekliyor',
      note: critical > 0 ? `${critical} tanesi kritik` : 'kritik yok',
      ...(critical > 0 ? { tone: 'seal' as const } : {}),
    },
    {
      href: '/panel/takvim',
      value: soon.length,
      label: 'yaklaşan uyum tarihi',
      note: soonest === null ? 'yaklaşan tarih yok' : `en yakını: ${relativeDayTr(soonest)}`,
    },
    {
      href: '/panel/takip',
      value: watchedOpen,
      label: 'takip ettiğiniz kanuna dokunuyor',
      note: `${inbox.watched.length} kanun takipte`,
      ...(watchedOpen > 0 ? { tone: 'brass' as const } : {}),
    },
    {
      href: '/panel/derleme',
      value: approvedLately,
      label: 'son 7 günde onaylandı',
      note: 'haftalık derlemeye hazır',
    },
  ];

  return (
    <section aria-label="Bugün" className="mx-auto mb-6 max-w-[1080px]">
      <ul className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {cards.map((card) => (
          <li key={card.href}>
            <Link
              href={card.href}
              className="group flex h-full flex-col rounded-card border border-black/8 bg-paper-50 px-4 py-3.5 transition-colors hover:border-black/16 hover:bg-white"
            >
              <span
                className={`display text-[26px] leading-none ${
                  card.tone === 'seal' ? 'text-seal-600' : card.tone === 'brass' ? 'text-brass-500' : 'text-text-on-paper'
                }`}
              >
                {card.value}
              </span>
              <span className="mt-1.5 text-[13px] leading-[1.35] text-text-on-paper">{card.label}</span>
              <span className="cite mt-1 text-text-on-paper-muted">{card.note}</span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
