'use client';

import { useMemo } from 'react';
import { AUDIENCE_LABEL, type Audience, type ClientRecord } from '@/lib/panel-data';

export type AudienceFilter = Exclude<Audience, 'both'> | 'all';

/**
 * Who this change goes to.
 *
 * The classifier's read is a suggestion and is labelled as one. It is the
 * lawyer who knows that a payments regulation matters to the construction
 * client who is about to launch a wallet, and a system that refuses to send it
 * there is a system they work around rather than with.
 *
 * So the three buttons set the list, and then every individual line is still
 * editable. The suggestion saves the ninety per cent case; the checkboxes
 * handle the ten per cent that actually needed a lawyer.
 */
export function RecipientPicker({
  clients,
  suggested,
  filter,
  onFilter,
  excluded,
  onToggle,
  limit,
}: {
  clients: readonly ClientRecord[];
  /** What the classifier proposed, shown so the lawyer can see what they are overriding. */
  suggested: Audience;
  filter: AudienceFilter;
  onFilter: (next: AudienceFilter) => void;
  excluded: ReadonlySet<string>;
  onToggle: (id: string) => void;
  /** The package's client ceiling; null when there is none. */
  limit: number | null;
}) {
  const sendable = useMemo(() => clients.filter((c) => !c.optedOut), [clients]);

  const inFilter = useMemo(
    () =>
      filter === 'all' ? sendable : sendable.filter((c) => c.segmentler.includes(filter)),
    [sendable, filter],
  );

  const chosen = inFilter.filter((c) => !excluded.has(c.id));

  const OPTIONS: { key: AudienceFilter; label: string }[] = [
    { key: 'investor', label: 'Yatırımcı' },
    { key: 'entrepreneur', label: 'Girişimci' },
    { key: 'all', label: 'Tümü' },
  ];

  return (
    <section className="overflow-hidden rounded-card border border-black/8 bg-paper-50">
      <header className="border-b border-black/8 px-5 py-4">
        <div className="flex items-baseline justify-between gap-3">
          <h3 className="display text-[17px] text-text-on-paper">Kime gidecek</h3>
          <span className="cite text-text-on-paper-muted">
            {chosen.length} / {sendable.length}
          </span>
        </div>

        {/* The suggestion, named as a suggestion. */}
        <p className="mt-2 flex items-start gap-2 text-[12.5px] leading-[1.6] text-text-on-paper-muted">
          <span aria-hidden className="mt-[1px] text-brass-500">◆</span>
          <span>
            Sistem bunu{' '}
            <span className="text-text-on-paper">
              {AUDIENCE_LABEL[suggested].toLocaleLowerCase('tr')}
            </span>{' '}
            belgesi olarak okudu — öneri, karar sizin.
          </span>
        </p>

        <div className="mt-3 flex gap-1 rounded-lg border border-black/8 bg-white p-1">
          {OPTIONS.map((option) => {
            const on = filter === option.key;
            // Narrowed inside the branch: `option.key` is the filter union,
            // and `segmentler` only holds the two concrete segments.
            const count =
              option.key === 'all'
                ? sendable.length
                : sendable.filter((c) => c.segmentler.includes(option.key as 'investor' | 'entrepreneur'))
                    .length;
            return (
              <button
                key={option.key}
                type="button"
                onClick={() => onFilter(option.key)}
                aria-pressed={on}
                className={`flex flex-1 items-center justify-center gap-1.5 rounded-md px-2 py-1.5 text-[12.5px] transition-colors duration-200 ${
                  on
                    ? 'bg-ink-900 text-text-on-ink'
                    : 'text-text-on-paper-muted hover:bg-black/[0.04] hover:text-text-on-paper'
                }`}
              >
                {option.label}
                <span className={`cite ${on ? 'text-text-on-ink-muted' : 'text-text-on-paper-muted/70'}`}>
                  {count}
                </span>
              </button>
            );
          })}
        </div>
      </header>

      <ul className="max-h-[330px] divide-y divide-black/6 overflow-y-auto">
        {inFilter.map((client) => {
          const out = excluded.has(client.id);
          return (
            <li key={client.id} className="flex items-center gap-3 px-5 py-2.5">
              <button
                type="button"
                onClick={() => onToggle(client.id)}
                aria-pressed={!out}
                aria-label={`${client.email} ${out ? 'listeye ekle' : 'listeden çıkar'}`}
                className={`flex h-[17px] w-[17px] shrink-0 items-center justify-center rounded-[5px] border transition-colors duration-200 ${
                  out ? 'border-black/20' : 'border-seal-500 bg-seal-500'
                }`}
              >
                {!out && (
                  <svg width="10" height="10" viewBox="0 0 10 10" fill="none" aria-hidden>
                    <path d="M2 5.2 4 7.2 8 3" stroke="#fff" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                )}
              </button>

              <span
                className={`min-w-0 flex-1 truncate text-[13px] text-text-on-paper ${
                  out ? 'line-through opacity-45' : ''
                }`}
              >
                {client.email}
              </span>

              <span className="flex shrink-0 gap-1">
                {client.segmentler.map((seg) => (
                  <span
                    key={seg}
                    className="cite rounded-full bg-black/[0.05] px-1.5 py-0.5 text-text-on-paper-muted"
                    title={AUDIENCE_LABEL[seg]}
                  >
                    {seg === 'investor' ? 'Y' : 'G'}
                  </span>
                ))}
              </span>
            </li>
          );
        })}

        {inFilter.length === 0 && (
          <li className="px-5 py-8 text-center text-[13px] text-text-on-paper-muted">
            Bu segmentte müvekkil yok.
          </li>
        )}
      </ul>

      <footer className="border-t border-black/8 px-5 py-3">
        <p className="cite text-text-on-paper-muted">
          {sendable.length} / {limit ?? 'sınırsız'} müvekkil · paket sınırı
        </p>
      </footer>
    </section>
  );
}
