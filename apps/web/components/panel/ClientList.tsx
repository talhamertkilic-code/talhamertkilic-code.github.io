'use client';

import { useMemo, useState } from 'react';
import { AUDIENCE_LABEL, CLIENTS, ORG, type Audience, type ClientRecord } from '@/lib/panel-data';

/**
 * The client list.
 *
 * Two columns of substance, because two fields is all a client record holds:
 * the address, and which segments they are in. Not a simplification for the
 * screen - `recipients` has nowhere to put a name, deliberately, so a field
 * nobody agreed to collect cannot appear later.
 *
 * Segments are the working part: they decide which regulation a client is
 * suggested for, so they are edited here rather than behind a detail page.
 */

const SEGMENT_FILTERS: { key: Audience | 'all'; label: string }[] = [
  { key: 'all', label: 'Tümü' },
  { key: 'investor', label: 'Yatırımcı' },
  { key: 'entrepreneur', label: 'Girişimci' },
];

export function ClientList() {
  const [clients, setClients] = useState<ClientRecord[]>(CLIENTS);
  const [segment, setSegment] = useState<Audience | 'all'>('all');
  const [query, setQuery] = useState('');
  const [adding, setAdding] = useState(false);
  const [draftEmail, setDraftEmail] = useState('');
  const [draftSegments, setDraftSegments] = useState<Set<'investor' | 'entrepreneur'>>(
    () => new Set(['entrepreneur']),
  );
  const [error, setError] = useState<string | null>(null);

  const active = clients.filter((c) => !c.optedOut).length;
  const atLimit = active >= ORG.clientLimit;

  const visible = useMemo(() => {
    const needle = query.trim().toLocaleLowerCase('tr');
    return clients.filter((client) => {
      if (segment !== 'all' && !client.segmentler.includes(segment as 'investor' | 'entrepreneur')) {
        return false;
      }
      if (!needle) return true;
      return client.email.toLocaleLowerCase('tr').includes(needle);
    });
  }, [clients, segment, query]);

  function add() {
    const email = draftEmail.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) {
      setError('Geçerli bir e-posta adresi girin.');
      return;
    }
    if (clients.some((c) => c.email === email)) {
      setError('Bu adres listede zaten var.');
      return;
    }
    if (draftSegments.size === 0) {
      setError('En az bir segment seçin — segment, hangi mevzuatın gideceğini belirler.');
      return;
    }
    if (atLimit) {
      setError(`Paketinizin sınırına ulaşıldı (${ORG.clientLimit} müvekkil).`);
      return;
    }

    setClients((prev) => [
      {
        id: `c-${Date.now()}`,
        email,
        segmentler: [...draftSegments],
        consentTr: 'Mevcut müvekkil',
        addedAt: new Date().toISOString().slice(0, 10),
      },
      ...prev,
    ]);
    setDraftEmail('');
    setError(null);
    setAdding(false);
  }

  function remove(id: string) {
    setClients((prev) => prev.filter((c) => c.id !== id));
  }

  function toggleSegment(id: string, seg: 'investor' | 'entrepreneur') {
    setClients((prev) =>
      prev.map((c) => {
        if (c.id !== id) return c;
        const next = c.segmentler.includes(seg)
          ? c.segmentler.filter((s) => s !== seg)
          : [...c.segmentler, seg];
        return { ...c, segmentler: next };
      }),
    );
  }

  return (
    <div className="mx-auto max-w-[1080px]">
      {/* The number that matters is how many would receive the next send. */}
      <div className="mb-6 grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Stat label="Gönderime açık" value={`${active}`} sub={`${ORG.clientLimit} sınır`} />
        <Stat label="Yatırımcı" value={`${clients.filter((c) => c.segmentler.includes('investor')).length}`} />
        <Stat label="Girişimci" value={`${clients.filter((c) => c.segmentler.includes('entrepreneur')).length}`} />
        <Stat label="Ayrılmış" value={`${clients.filter((c) => c.optedOut).length}`} sub="gönderim dışı" />
      </div>

      {/* Seat-style bar: "can I add one more" answered without arithmetic. */}
      <div className="mb-6 rounded-card border border-black/8 bg-paper-50 px-5 py-4">
        <div className="flex items-baseline justify-between gap-3">
          <p className="text-[13.5px] text-text-on-paper">Paket sınırı</p>
          <p className="cite text-text-on-paper-muted">
            {active} / {ORG.clientLimit} · {ORG.planTr}
          </p>
        </div>
        <div className="mt-2.5 h-2 overflow-hidden rounded-full bg-black/[0.07]">
          <div
            className={`h-full rounded-full transition-[width] duration-700 ease-[cubic-bezier(0.16,1,0.3,1)] ${
              atLimit ? 'bg-seal-600' : 'seal-gradient'
            }`}
            style={{ width: `${Math.min(100, (active / ORG.clientLimit) * 100)}%` }}
          />
        </div>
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

        <div className="flex gap-2">
          <label className="relative flex-1 sm:w-[240px] sm:flex-none">
            <span className="sr-only">Müvekkillerde ara</span>
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="E-posta ara…"
              className="w-full rounded-xl border border-black/8 bg-paper-50 px-3.5 py-2.5 text-[13.5px] text-text-on-paper placeholder:text-text-on-paper-muted/70 focus:border-seal-500/40 focus:outline-none"
            />
          </label>
          <button
            type="button"
            onClick={() => { setAdding((v) => !v); setError(null); }}
            disabled={atLimit && !adding}
            className="seal-gradient glass-sweep shrink-0 rounded-xl px-4 py-2.5 text-[13.5px] font-semibold text-white transition-transform duration-300 hover:-translate-y-0.5 disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:translate-y-0"
          >
            <span className="relative z-10">{adding ? 'Vazgeç' : 'Müvekkil ekle'}</span>
          </button>
        </div>
      </div>

      {/* ------------------------------ add form ---------------------------- */}
      {adding && (
        <div className="mb-4 rounded-card border border-seal-500/25 bg-white p-5">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
            <label className="flex-1">
              <span className="block text-[13px] font-medium text-text-on-paper">E-posta</span>
              <input
                autoFocus
                value={draftEmail}
                onChange={(e) => { setDraftEmail(e.target.value); setError(null); }}
                onKeyDown={(e) => { if (e.key === 'Enter') add(); }}
                placeholder="muvekkil@sirket.com"
                className="mt-1.5 w-full rounded-xl border border-black/10 bg-paper-50 px-3.5 py-2.5 text-[14px] text-text-on-paper placeholder:text-text-on-paper-muted/60 focus:border-seal-500/50 focus:bg-white focus:outline-none"
              />
            </label>

            <div>
              <span className="block text-[13px] font-medium text-text-on-paper">Segment</span>
              <div className="mt-1.5 flex gap-1.5">
                {(['investor', 'entrepreneur'] as const).map((seg) => {
                  const on = draftSegments.has(seg);
                  return (
                    <button
                      key={seg}
                      type="button"
                      onClick={() =>
                        setDraftSegments((prev) => {
                          const next = new Set(prev);
                          if (next.has(seg)) next.delete(seg);
                          else next.add(seg);
                          return next;
                        })
                      }
                      aria-pressed={on}
                      className={`rounded-xl border px-3.5 py-2.5 text-[13px] transition-colors duration-200 ${
                        on
                          ? 'border-seal-500 bg-seal-500/10 text-text-on-paper'
                          : 'border-black/10 text-text-on-paper-muted hover:border-black/25'
                      }`}
                    >
                      {AUDIENCE_LABEL[seg]}
                    </button>
                  );
                })}
              </div>
            </div>

            <button
              type="button"
              onClick={add}
              className="rounded-xl bg-ink-900 px-5 py-2.5 text-[13.5px] font-semibold text-text-on-ink transition-transform duration-200 hover:-translate-y-0.5"
            >
              Ekle
            </button>
          </div>

          {error && <p className="mt-3 text-[12.5px] text-seal-600">{error}</p>}

          <p className="mt-3 text-[12px] leading-[1.6] text-text-on-paper-muted">
            Yalnızca e-posta ve segment saklanır. Segment, hangi mevzuatın bu müvekkil için
            önerileceğini belirler — ama son kararı her zaman siz verirsiniz.
          </p>
        </div>
      )}

      {/* -------------------------------- list ------------------------------ */}
      <div className="overflow-hidden rounded-card border border-black/8 bg-paper-50">
        <ul className="divide-y divide-black/6">
          {visible.map((client) => (
            <li
              key={client.id}
              className="group flex flex-wrap items-center gap-x-4 gap-y-2 px-5 py-3.5 transition-colors duration-200 hover:bg-white"
            >
              <span className="min-w-0 flex-1">
                <span className={`block truncate text-[14px] text-text-on-paper ${client.optedOut ? 'opacity-50' : ''}`}>
                  {client.email}
                </span>
                {client.optedOut && (
                  <span className="cite text-text-on-paper-muted">
                    abonelikten ayrıldı · gönderim dışı
                  </span>
                )}
              </span>

              {/* Segments toggle in place: the field that decides suggestions is
                  the field a lawyer changes most. */}
              <span className="flex shrink-0 gap-1.5">
                {(['investor', 'entrepreneur'] as const).map((seg) => {
                  const on = client.segmentler.includes(seg);
                  return (
                    <button
                      key={seg}
                      type="button"
                      disabled={client.optedOut}
                      onClick={() => toggleSegment(client.id, seg)}
                      aria-pressed={on}
                      className={`rounded-full px-2.5 py-1 text-[12px] transition-colors duration-200 disabled:cursor-not-allowed ${
                        on
                          ? 'bg-black/[0.07] text-text-on-paper'
                          : 'border border-dashed border-black/15 text-text-on-paper-muted/60 hover:border-black/30'
                      }`}
                    >
                      {AUDIENCE_LABEL[seg]}
                    </button>
                  );
                })}
              </span>

              <span className="cite hidden w-[118px] shrink-0 whitespace-nowrap text-right text-text-on-paper-muted sm:block">
                {client.consentTr}
              </span>

              <button
                type="button"
                onClick={() => remove(client.id)}
                aria-label={`${client.email} adresini listeden çıkar`}
                className="shrink-0 rounded-lg px-2 py-1.5 text-text-on-paper-muted opacity-35 transition-all duration-200 hover:bg-seal-500/10 hover:text-seal-600 focus-visible:opacity-100 group-hover:opacity-100"
              >
                <svg width="14" height="14" viewBox="0 0 14 14" fill="none" aria-hidden>
                  <path d="M3 3.5h8M5.5 3.5V2.5h3v1M4.5 3.5l.5 8h4l.5-8" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
              </button>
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
        Müvekkilden yalnızca e-posta ve segment saklanır — ad tutulmaz. Abonelikten çıkan bir
        müvekkil listede kalır ama gönderim dışıdır: kaydı silmek, rızanın kanıtını da silmek
        olurdu.
      </p>
    </div>
  );
}

function Stat({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className="rounded-card border border-black/8 bg-paper-50 px-4 py-3.5">
      <p className="eyebrow text-text-on-paper-muted">{label}</p>
      <p className="display mt-1.5 text-[26px] leading-none text-text-on-paper">{value}</p>
      {sub && <p className="cite mt-1 text-text-on-paper-muted">{sub}</p>}
    </div>
  );
}
