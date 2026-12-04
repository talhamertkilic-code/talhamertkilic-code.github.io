'use client';

import { useMemo, useState } from 'react';
import { AUDIENCE_LABEL, type Audience } from '@/lib/panel-data';

/**
 * The client list.
 *
 * Three columns of substance and nothing else, because three fields is all the
 * schema holds: address, name, segments. That is not a simplification for the
 * screen - `recipients` has nowhere to put more, deliberately, so that a field
 * nobody agreed to collect cannot appear later.
 *
 * The segment chips are the working part. Segments decide who each regulation
 * reaches, so they are editable here rather than buried in a detail page.
 */

interface Client {
  id: string;
  fullName: string | null;
  email: string;
  segmentler: Audience[];
  consentTr: string;
  addedAt: string;
  /** Set once somebody uses the unsubscribe link. They stay, and stay excluded. */
  optedOut?: boolean;
}

const CLIENTS: Client[] = [
  { id: 'c-1', fullName: 'Aylin Demir', email: 'aylin@ornekfintek.com', segmentler: ['investor'], consentTr: 'Mevcut müvekkil', addedAt: '2026-06-14' },
  { id: 'c-2', fullName: 'Kerem Yıldız', email: 'kerem@ornekodeme.com', segmentler: ['investor'], consentTr: 'Yazılı onay', addedAt: '2026-06-14' },
  { id: 'c-3', fullName: 'Selin Arda', email: 'selin@ornekpay.com', segmentler: ['investor', 'entrepreneur'], consentTr: 'Mevcut müvekkil', addedAt: '2026-07-02' },
  { id: 'c-4', fullName: 'Mert Kaya', email: 'mert@ornekbank.com', segmentler: ['investor'], consentTr: 'İYS', addedAt: '2026-07-19' },
  { id: 'c-5', fullName: 'Ece Tunç', email: 'ece@ornekyazilim.com', segmentler: ['entrepreneur'], consentTr: 'Web formu', addedAt: '2026-08-03' },
  { id: 'c-6', fullName: 'Barış Ok', email: 'baris@ornekticaret.com', segmentler: ['entrepreneur'], consentTr: 'Mevcut müvekkil', addedAt: '2026-08-11' },
  { id: 'c-7', fullName: 'Nihan Sarı', email: 'nihan@ornekgayrimenkul.com', segmentler: ['entrepreneur'], consentTr: 'Yazılı onay', addedAt: '2026-08-22' },
  { id: 'c-8', fullName: null, email: 'info@ornekinsaat.com', segmentler: ['entrepreneur'], consentTr: 'Web formu', addedAt: '2026-09-01' },
  { id: 'c-9', fullName: 'Deniz Akın', email: 'deniz@ornekmagaza.com', segmentler: ['entrepreneur'], consentTr: 'Mevcut müvekkil', addedAt: '2026-05-30', optedOut: true },
];

const SEGMENT_FILTERS: { key: Audience | 'all'; label: string }[] = [
  { key: 'all', label: 'Tümü' },
  { key: 'investor', label: 'Yatırımcı' },
  { key: 'entrepreneur', label: 'Girişimci' },
];

export function ClientList() {
  const [segment, setSegment] = useState<Audience | 'all'>('all');
  const [query, setQuery] = useState('');

  const visible = useMemo(() => {
    const needle = query.trim().toLocaleLowerCase('tr');
    return CLIENTS.filter((client) => {
      if (segment !== 'all' && !client.segmentler.includes(segment)) return false;
      if (!needle) return true;
      return (
        client.email.toLocaleLowerCase('tr').includes(needle) ||
        (client.fullName ?? '').toLocaleLowerCase('tr').includes(needle)
      );
    });
  }, [segment, query]);

  const active = CLIENTS.filter((c) => !c.optedOut).length;

  return (
    <div className="mx-auto max-w-[1080px]">
      {/* Counts first: how many people would actually receive the next send. */}
      <div className="mb-6 grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Stat label="Toplam" value={String(CLIENTS.length)} />
        <Stat label="Gönderime açık" value={String(active)} />
        <Stat label="Yatırımcı" value={String(CLIENTS.filter((c) => c.segmentler.includes('investor')).length)} />
        <Stat label="Girişimci" value={String(CLIENTS.filter((c) => c.segmentler.includes('entrepreneur')).length)} />
      </div>

      <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex gap-1 rounded-xl border border-black/8 bg-paper-50 p-1">
          {SEGMENT_FILTERS.map((item) => {
            const on = segment === item.key;
            return (
              <button
                key={item.key}
                type="button"
                onClick={() => setSegment(item.key)}
                aria-pressed={on}
                className={`rounded-lg px-3.5 py-2 text-[13.5px] transition-colors duration-200 ${
                  on ? 'bg-ink-900 text-text-on-ink' : 'text-text-on-paper-muted hover:bg-black/[0.04] hover:text-text-on-paper'
                }`}
              >
                {item.label}
              </button>
            );
          })}
        </div>

        <label className="relative sm:w-[260px]">
          <span className="sr-only">Müvekkillerde ara</span>
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Ad veya e-posta…"
            className="w-full rounded-xl border border-black/8 bg-paper-50 px-3.5 py-2.5 text-[13.5px] text-text-on-paper placeholder:text-text-on-paper-muted/70 focus:border-seal-500/40 focus:outline-none"
          />
        </label>
      </div>

      <div className="overflow-hidden rounded-card border border-black/8 bg-paper-50">
        <ul className="divide-y divide-black/6">
          {visible.map((client) => (
            <li
              key={client.id}
              className="flex flex-wrap items-center gap-x-4 gap-y-2 px-5 py-4 transition-colors duration-200 hover:bg-white"
            >
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-black/[0.06] text-[12px] font-semibold text-text-on-paper">
                {initials(client.fullName ?? client.email)}
              </span>

              <div className="min-w-0 flex-1">
                <p className="truncate text-[14px] text-text-on-paper">
                  {client.fullName ?? client.email}
                  {client.optedOut && (
                    <span className="cite ml-2 rounded-full bg-black/[0.06] px-2 py-0.5 text-text-on-paper-muted">
                      ayrıldı
                    </span>
                  )}
                </p>
                {client.fullName && (
                  <p className="cite truncate text-text-on-paper-muted">{client.email}</p>
                )}
              </div>

              <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                {client.segmentler.map((seg) => (
                  <span
                    key={seg}
                    className="rounded-full bg-black/[0.05] px-2.5 py-1 text-[12px] text-text-on-paper"
                  >
                    {AUDIENCE_LABEL[seg]}
                  </span>
                ))}
              </div>

              <span className="cite w-[92px] shrink-0 text-right text-text-on-paper-muted">
                {client.consentTr}
              </span>
            </li>
          ))}
        </ul>

        {visible.length === 0 && (
          <p className="px-5 py-14 text-center text-[14px] text-text-on-paper-muted">
            Aramanıza uyan müvekkil yok.
          </p>
        )}
      </div>

      <p className="mt-4 text-[12.5px] leading-[1.65] text-text-on-paper-muted">
        Müvekkilden yalnızca e-posta, ad ve segment saklanır. Abonelikten çıkan bir müvekkil
        listede kalır ama gönderim dışıdır — kaydı silmek, rızanın kanıtını da silmek olurdu.
      </p>
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-card border border-black/8 bg-paper-50 px-4 py-3.5">
      <p className="eyebrow text-text-on-paper-muted">{label}</p>
      <p className="display mt-1.5 text-[26px] leading-none text-text-on-paper">{value}</p>
    </div>
  );
}

function initials(value: string): string {
  const source = value.includes('@') ? value.split('@')[0] ?? value : value;
  return source
    .split(/[\s.]+/)
    .slice(0, 2)
    .map((part) => part[0] ?? '')
    .join('')
    .toUpperCase();
}
