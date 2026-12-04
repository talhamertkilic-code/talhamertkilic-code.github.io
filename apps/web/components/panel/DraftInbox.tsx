'use client';

import Link from 'next/link';
import { useMemo, useState } from 'react';
import {
  AUDIENCE_LABEL,
  DRAFTS,
  STATUS_LABEL,
  type Draft,
  type DraftStatus,
} from '@/lib/panel-data';

/**
 * The draft inbox: the screen a lawyer actually lives in.
 *
 * Built as a list of substantial rows rather than a dense table. A table wins
 * when you compare values down a column; here the job is to decide one document
 * at a time - is this mine, who does it touch, is it urgent - and a row with
 * room to breathe answers that faster than eight narrow columns.
 *
 * Urgency is carried by a coloured spine on the left edge rather than by a
 * badge. Badges compete with the title for attention; a spine is read without
 * being looked at.
 */

const FILTERS: { key: DraftStatus | 'all'; label: string }[] = [
  { key: 'pending_review', label: 'Onay bekliyor' },
  { key: 'edited', label: 'Düzenlendi' },
  { key: 'approved', label: 'Onaylandı' },
  { key: 'all', label: 'Tümü' },
];

export function DraftInbox() {
  const [filter, setFilter] = useState<DraftStatus | 'all'>('pending_review');
  const [query, setQuery] = useState('');

  const visible = useMemo(() => {
    const needle = query.trim().toLocaleLowerCase('tr');
    return DRAFTS.filter((draft) => {
      if (filter !== 'all' && draft.status !== filter) return false;
      if (!needle) return true;
      return (
        draft.title.toLocaleLowerCase('tr').includes(needle) ||
        draft.officialRef.toLocaleLowerCase('tr').includes(needle) ||
        draft.topics.some((t) => t.toLocaleLowerCase('tr').includes(needle))
      );
    });
  }, [filter, query]);

  const counts = useMemo(() => {
    const map = new Map<string, number>();
    for (const draft of DRAFTS) map.set(draft.status, (map.get(draft.status) ?? 0) + 1);
    map.set('all', DRAFTS.length);
    return map;
  }, []);

  return (
    <div className="mx-auto max-w-[1080px]">
      {/* ----------------------------- controls ----------------------------- */}
      <div className="mb-6 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div
          role="tablist"
          aria-label="Taslak durumu"
          className="flex gap-1 overflow-x-auto rounded-xl border border-black/8 bg-paper-50 p-1"
        >
          {FILTERS.map((item) => {
            const active = filter === item.key;
            const count = counts.get(item.key) ?? 0;
            return (
              <button
                key={item.key}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setFilter(item.key)}
                className={`flex shrink-0 items-center gap-2 rounded-lg px-3.5 py-2 text-[13.5px] transition-colors duration-200 ${
                  active
                    ? 'bg-ink-900 text-text-on-ink'
                    : 'text-text-on-paper-muted hover:bg-black/[0.04] hover:text-text-on-paper'
                }`}
              >
                {item.label}
                <span className={`cite ${active ? 'text-text-on-ink-muted' : 'text-text-on-paper-muted'}`}>
                  {count}
                </span>
              </button>
            );
          })}
        </div>

        <label className="relative sm:w-[260px]">
          <span className="sr-only">Taslaklarda ara</span>
          <svg
            className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-text-on-paper-muted"
            width="15" height="15" viewBox="0 0 15 15" fill="none" aria-hidden
          >
            <circle cx="6.6" cy="6.6" r="4.4" stroke="currentColor" strokeWidth="1.4" />
            <path d="m10 10 3 3" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
          </svg>
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Başlık, RG sayısı, konu…"
            className="w-full rounded-xl border border-black/8 bg-paper-50 py-2.5 pl-10 pr-3.5 text-[13.5px] text-text-on-paper placeholder:text-text-on-paper-muted/70 focus:border-seal-500/40 focus:outline-none"
          />
        </label>
      </div>

      {/* ------------------------------- list -------------------------------- */}
      {visible.length === 0 ? (
        <Empty query={query} />
      ) : (
        <ul className="space-y-3">
          {visible.map((draft, i) => (
            <li key={draft.id} className="reveal" data-seen="true" style={{ '--reveal-delay': `${i * 50}ms` } as React.CSSProperties}>
              <DraftRow draft={draft} />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

const SPINE: Record<Draft['urgency'], string> = {
  critical: 'bg-gradient-to-b from-seal-400 to-seal-600',
  normal: 'bg-brass-400/70',
  low: 'bg-black/12',
};

function DraftRow({ draft }: { draft: Draft }) {
  const primary = draft.summaries[0];
  const active = draft.recipients.filter((r) => r.selection !== 'removed_by_lawyer').length;

  return (
    <Link
      href={`/panel/taslak/${draft.id}`}
      className="group relative flex gap-0 overflow-hidden rounded-card border border-black/8 bg-paper-50 transition-all duration-300 hover:border-black/16 hover:bg-white hover:shadow-[0_10px_30px_-16px_rgba(0,0,0,0.25)]"
    >
      {/* Urgency spine. */}
      <span aria-hidden className={`w-[3px] shrink-0 ${SPINE[draft.urgency]}`} />

      <div className="min-w-0 flex-1 p-5 sm:p-6">
        {/* Line 1: where it came from, and when. */}
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
          <span className="cite text-text-on-paper-muted">{draft.sourceNameTr}</span>
          <span aria-hidden className="h-[3px] w-[3px] rounded-full bg-black/20" />
          <span className="cite text-text-on-paper-muted">{draft.officialRef}</span>
          <span aria-hidden className="h-[3px] w-[3px] rounded-full bg-black/20" />
          <span className="cite text-text-on-paper-muted">{formatDate(draft.publishedAt)}</span>

          {draft.urgency === 'critical' && (
            <span className="cite ml-auto rounded-full bg-seal-500/10 px-2.5 py-0.5 font-medium text-seal-600">
              kritik
            </span>
          )}
        </div>

        {/* Line 2: the title, which is the thing being decided about. */}
        <h2 className="display mt-2.5 text-[18px] leading-[1.32] text-text-on-paper sm:text-[19px]">
          {draft.title}
        </h2>

        {/* Line 3: the summary's own subject line. */}
        {primary && (
          <p className="mt-2 line-clamp-2 text-[14px] leading-[1.62] text-text-on-paper-muted">
            {primary.subjectTr}
          </p>
        )}

        {/* Line 4: the facts that decide what happens next. */}
        <div className="mt-4 flex flex-wrap items-center gap-2">
          <Chip>{AUDIENCE_LABEL[draft.audience]}</Chip>
          <Chip>{active} müvekkil</Chip>
          <Chip>{draft.summaries.length} özet stili</Chip>
          {draft.topics.map((topic) => (
            <Chip key={topic} subtle>
              {topic}
            </Chip>
          ))}

          <span
            className={`cite ml-auto rounded-full px-2.5 py-1 ${
              draft.status === 'approved'
                ? 'bg-verdict-500/10 text-verdict-600'
                : draft.status === 'edited'
                  ? 'bg-brass-400/12 text-brass-500'
                  : 'bg-black/[0.05] text-text-on-paper-muted'
            }`}
          >
            {STATUS_LABEL[draft.status]}
          </span>
        </div>
      </div>

      {/* Affordance: the row moves you somewhere. */}
      <span
        aria-hidden
        className="flex shrink-0 items-center pr-5 text-text-on-paper-muted transition-transform duration-300 group-hover:translate-x-1 group-hover:text-seal-600"
      >
        <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
          <path d="M6 3.5 10.5 8 6 12.5" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </span>
    </Link>
  );
}

function Chip({ children, subtle = false }: { children: React.ReactNode; subtle?: boolean }) {
  return (
    <span
      className={`rounded-full px-2.5 py-1 text-[12px] ${
        subtle
          ? 'border border-black/8 text-text-on-paper-muted'
          : 'bg-black/[0.05] text-text-on-paper'
      }`}
    >
      {children}
    </span>
  );
}

function Empty({ query }: { query: string }) {
  return (
    <div className="rounded-card border border-dashed border-black/12 bg-paper-50 px-6 py-16 text-center">
      <p className="display text-[20px] text-text-on-paper">
        {query ? 'Aramanıza uyan taslak yok' : 'Bu kutuda taslak yok'}
      </p>
      <p className="mx-auto mt-2 max-w-[46ch] text-[14px] leading-[1.7] text-text-on-paper-muted">
        {query
          ? 'Farklı bir başlık, RG sayısı veya konu deneyin.'
          : 'Kaynaklar her gün taranıyor. Sizi ilgilendiren bir değişiklik yayımlandığında taslağı burada göreceksiniz.'}
      </p>
    </div>
  );
}

function formatDate(iso: string): string {
  return new Intl.DateTimeFormat('tr-TR', { day: '2-digit', month: 'long', year: 'numeric' }).format(
    new Date(iso),
  );
}
