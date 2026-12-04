'use client';

import Link from 'next/link';
import { useEffect, useMemo, useState } from 'react';
import {
  CHANGES,
  DOCUMENT_AUDIENCE_LABEL,
  STATUS_LABEL,
  formatDateTr,
  type DraftStatus,
  type PublishedChange,
} from '@/lib/panel-data';
import { subjectLabelTr, type RelevanceRule } from '@/lib/relevance';
import { lawLabelTr, lawShortTr } from '@/lib/laws';
import { LICENSE_LABELS_TR, LICENSE_SHORT_TR, TOPIC_LABELS_TR, type Topic } from '@/lib/taxonomy';
import { useInbox } from './InboxContext';
import { DecisionNotice, RelevanceSuggestion } from './RelevanceSuggestion';

/**
 * What was published, and what still needs a look.
 *
 * The row shows the flash bulletin rather than the title alone. A regulation's
 * official title says almost nothing - "…Değişiklik Yapılmasına Dair
 * Yönetmelik" describes half of everything the Gazette prints - so the line
 * that decides whether to open it is the sixty-word summary underneath.
 *
 * A list of substantial rows rather than a table: the job here is one document
 * at a time, and a row with room answers "is this mine" faster than eight narrow
 * columns do.
 *
 * What the firm's own rules moved aside waits in its own tab rather than
 * disappearing: out of the way of the morning, out of the notification email,
 * and one click from being read.
 */

type Filter = DraftStatus | 'all' | 'low';

const FILTERS: { key: Filter; label: string }[] = [
  { key: 'pending_review', label: 'İncelenmedi' },
  { key: 'edited', label: 'Üzerinde çalışılan' },
  { key: 'approved', label: 'Onaylandı' },
  { key: 'low', label: 'Düşük öncelik' },
  { key: 'all', label: 'Tümü' },
];

export function ChangeInbox() {
  const [filter, setFilter] = useState<Filter>('pending_review');
  const [query, setQuery] = useState('');
  const [watchedOnly, setWatchedOnly] = useState(false);
  const [topic, setTopic] = useState<Topic | ''>('');
  const inbox = useInbox();
  const { notice, clearNotice } = inbox;
  // Said once: leaving the inbox clears it.
  useEffect(() => clearNotice, [clearNotice]);

  const matches = useMemo(() => {
    return (change: PublishedChange, key: Filter): boolean => {
      const status = inbox.statusOf(change);
      const demoted = inbox.demotedBy(change) !== null;
      if (key === 'all') return true;
      if (key === 'low') return demoted;
      // Open work in the normal tabs is what the rules have not moved aside.
      if (key === 'pending_review' || key === 'edited') return status === key && !demoted;
      return status === key;
    };
  }, [inbox]);

  const visible = useMemo(() => {
    const needle = query.trim().toLocaleLowerCase('tr');
    return CHANGES.filter((change) => {
      if (!matches(change, filter)) return false;
      if (watchedOnly && inbox.watchedOf(change).length === 0) return false;
      if (topic && !change.topics.includes(topic)) return false;
      if (!needle) return true;
      return (
        change.title.toLocaleLowerCase('tr').includes(needle) ||
        change.officialRef.toLocaleLowerCase('tr').includes(needle) ||
        change.flash.subjectTr.toLocaleLowerCase('tr').includes(needle) ||
        change.topics.some((t) => TOPIC_LABELS_TR[t].toLocaleLowerCase('tr').includes(needle))
      );
    });
  }, [filter, query, matches, watchedOnly, topic, inbox]);

  // Only the subjects that appear, so the list never offers an empty filter.
  const topicsPresent = useMemo(
    () => [...new Set(CHANGES.flatMap((c) => c.topics))].sort((a, b) => TOPIC_LABELS_TR[a].localeCompare(TOPIC_LABELS_TR[b], 'tr')),
    [],
  );

  const counts = useMemo(() => {
    const map = new Map<Filter, number>();
    for (const item of FILTERS) map.set(item.key, CHANGES.filter((c) => matches(c, item.key)).length);
    return map;
  }, [matches]);

  return (
    <div className="mx-auto max-w-[1080px]">
      {notice && (
        <div className="mb-5">
          <DecisionNotice text={notice} onDismiss={clearNotice} />
        </div>
      )}
      {inbox.suggestions.length > 0 && (
        <div className="mb-5 space-y-3">
          {inbox.suggestions.slice(0, 2).map((s) => (
            <RelevanceSuggestion key={`${s.kind}-${s.topic ?? s.sourceNameTr}`} suggestion={s} />
          ))}
        </div>
      )}

      <div className="mb-6 flex flex-col gap-3">
        <div
          role="tablist"
          aria-label="Durum"
          className="flex max-w-full gap-1 self-start overflow-x-auto rounded-xl border border-black/8 bg-paper-50 p-1"
        >
          {FILTERS.map((item) => {
            const active = filter === item.key;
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
                  {counts.get(item.key) ?? 0}
                </span>
              </button>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          aria-pressed={watchedOnly}
          onClick={() => setWatchedOnly((v) => !v)}
          title="Yalnızca takip ettiğiniz kanunlara dokunan yayınlar"
          className={`rounded-xl border px-3.5 py-2.5 text-[13px] transition-colors ${
            watchedOnly ? 'border-brass-500/50 bg-brass-400/15 text-text-on-paper' : 'border-black/8 bg-paper-50 text-text-on-paper-muted hover:text-text-on-paper'
          }`}
        >
          Takip listem
        </button>
        <label className="relative">
          <span className="sr-only">Konu</span>
          <select
            value={topic}
            onChange={(e) => setTopic(e.target.value as Topic | '')}
            className="rounded-xl border border-black/8 bg-paper-50 py-2.5 pl-3 pr-8 text-[13px] text-text-on-paper focus:border-seal-500/40 focus:outline-none"
          >
            <option value="">Tüm konular</option>
            {topicsPresent.map((t) => (
              <option key={t} value={t}>
                {TOPIC_LABELS_TR[t]}
              </option>
            ))}
          </select>
        </label>
        <label className="relative min-w-[200px] flex-1">
          <span className="sr-only">Ara</span>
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
      </div>

      {filter === 'low' && (
        <p className="mb-4 text-[13px] leading-[1.65] text-text-on-paper-muted">
          Kurallarınızın geri plana aldığı yayınlar. Bildirim e-postasında sayılmazlar; kritik bir yayın hiçbir
          kuralla buraya düşmez.{' '}
          <Link href="/panel/ayarlar#oncelik" className="text-text-on-paper underline underline-offset-4">
            Kuralları düzenle
          </Link>
        </p>
      )}

      {visible.length === 0 ? (
        <Empty query={query} low={filter === 'low'} />
      ) : (
        <ul className="space-y-3">
          {visible.map((change) => (
            <li key={change.id}>
              <ChangeRow
                change={change}
                status={inbox.statusOf(change)}
                demotedBy={inbox.demotedBy(change)}
                watched={inbox.watchedOf(change)}
              />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

const SPINE: Record<PublishedChange['urgency'], string> = {
  critical: 'bg-gradient-to-b from-seal-400 to-seal-600',
  normal: 'bg-brass-400/70',
  low: 'bg-black/12',
};

function ChangeRow({
  change,
  status,
  demotedBy,
  watched,
}: {
  change: PublishedChange;
  status: DraftStatus;
  demotedBy: RelevanceRule | null;
  watched: number[];
}) {
  return (
    <Link
      href={`/panel/mevzuat/${change.id}`}
      className={`group relative flex overflow-hidden rounded-card border border-black/8 transition-all duration-300 hover:border-black/16 hover:bg-white hover:shadow-[0_10px_30px_-16px_rgba(0,0,0,0.25)] ${
        demotedBy || status === 'discarded' ? 'bg-paper-100/70' : 'bg-paper-50'
      }`}
    >
      <span aria-hidden className={`w-[3px] shrink-0 ${SPINE[change.urgency]}`} />

      <div className="min-w-0 flex-1 p-5 sm:p-6">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
          <span className="cite text-text-on-paper-muted">{change.sourceNameTr}</span>
          <span aria-hidden className="h-[3px] w-[3px] rounded-full bg-black/20" />
          <span className="cite text-text-on-paper-muted">{change.officialRef}</span>
          <span aria-hidden className="h-[3px] w-[3px] rounded-full bg-black/20" />
          <span className="cite text-text-on-paper-muted">{formatDateTr(change.publishedAt)}</span>
          {change.urgency === 'critical' && (
            <span className="cite ml-auto rounded-full bg-seal-500/10 px-2.5 py-0.5 font-medium text-seal-600">
              kritik
            </span>
          )}
        </div>

        {/* The flash bulletin's subject leads. The official title is beneath it,
            because the title is what it is called and this is what it says. */}
        <h2 className="display mt-2.5 text-[18px] leading-[1.32] text-text-on-paper sm:text-[19px]">
          {change.flash.subjectTr}
        </h2>

        <p className="mt-2 line-clamp-2 text-[14px] leading-[1.62] text-text-on-paper-muted">
          {change.flash.bodyTr}
        </p>

        <p className="cite mt-2.5 line-clamp-1 text-text-on-paper-muted/70">{change.title}</p>

        <div className="mt-4 flex flex-wrap items-center gap-2">
          {change.suggestedAudience === 'none' ? (
            <span className="rounded-full bg-ink-900 px-2.5 py-1 text-[12px] text-text-on-ink">
              Avukat notu · müvekkile gitmez
            </span>
          ) : (
            <span className="rounded-full bg-black/[0.05] px-2.5 py-1 text-[12px] text-text-on-paper">
              önerilen: {DOCUMENT_AUDIENCE_LABEL[change.suggestedAudience]}
            </span>
          )}
          {change.licenses.map((license) => (
            <span
              key={license}
              title={`Düzenleme ${LICENSE_LABELS_TR[license].toLocaleLowerCase('tr')} statüsündekilere hitap ediyor`}
              className="rounded-full border border-seal-500/30 bg-seal-500/[0.06] px-2.5 py-1 text-[12px] text-text-on-paper"
            >
              {LICENSE_SHORT_TR[license]}
            </span>
          ))}
          {change.topics.map((topic) => (
            <span
              key={topic}
              className="rounded-full border border-black/8 px-2.5 py-1 text-[12px] text-text-on-paper-muted"
            >
              {TOPIC_LABELS_TR[topic]}
            </span>
          ))}
          {watched.map((law) => (
            <span
              key={law}
              title={`Takip listenizdeki ${lawLabelTr(law)}${change.lawRefs.find((r) => r.number === law)?.relation === 'amends' ? ' değişiyor' : ' anılıyor'}`}
              className="rounded-full border border-brass-500/40 bg-brass-400/15 px-2.5 py-1 text-[12px] text-text-on-paper"
            >
              takip · {lawShortTr(law)}
            </span>
          ))}
          {demotedBy && (
            <span
              title="Öncelik kurallarınızdan biri bu yayını geri plana aldı. Bildirim e-postasında sayılmaz."
              className="rounded-full bg-black/[0.06] px-2.5 py-1 text-[12px] text-text-on-paper-muted"
            >
              düşük öncelik · {subjectLabelTr(demotedBy)}
            </span>
          )}
          {change.origin === 'backfill' && (
            <span
              title="Hesabınız açılmadan önceki 30 gün içinde yayımlandı; ilk gününüz boş kalmasın diye kutunuza eklendi."
              className="rounded-full border border-dashed border-black/20 px-2.5 py-1 text-[12px] text-text-on-paper-muted"
            >
              hesabınızdan önce · son 30 gün
            </span>
          )}
          <span
            className={`cite ml-auto rounded-full px-2.5 py-1 ${
              status === 'approved'
                ? 'bg-verdict-500/10 text-verdict-600'
                : status === 'edited'
                  ? 'bg-brass-400/12 text-brass-500'
                  : 'bg-black/[0.05] text-text-on-paper-muted'
            }`}
          >
            {STATUS_LABEL[status]}
          </span>
        </div>
      </div>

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

function Empty({ query, low }: { query: string; low: boolean }) {
  return (
    <div className="rounded-card border border-dashed border-black/12 bg-paper-50 px-6 py-16 text-center">
      <p className="display text-[20px] text-text-on-paper">
        {query ? 'Aramanıza uyan yayın yok' : low ? 'Geri plana alınmış yayın yok' : 'Bu kutuda bir şey yok'}
      </p>
      <p className="mx-auto mt-2 max-w-[46ch] text-[14px] leading-[1.7] text-text-on-paper-muted">
        {query
          ? 'Farklı bir başlık, RG sayısı veya konu deneyin.'
          : low
            ? 'İlgilendirmediğini söylediğiniz yayınlardan bir örüntü çıkınca size soracağız; onayınız olmadan hiçbir şey buraya düşmez.'
            : 'Kaynaklar her gün taranıyor. Sizi ilgilendiren bir değişiklik yayımlandığında burada göreceksiniz.'}
      </p>
    </div>
  );
}
