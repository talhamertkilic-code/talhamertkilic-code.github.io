'use client';

import Link from 'next/link';
import { useMemo, useState } from 'react';
import { Dialog, DialogButton } from '@/components/ui/Dialog';
import {
  AUDIENCE_LABEL,
  CLIENTS,
  CONSENT_SOURCES,
  type Audience,
  type ClientRecord,
  type ConsentSourceKey,
} from '@/lib/panel-data';
import { limitReached } from '@/lib/plan';
import {
  LICENSES,
  LICENSE_SHORT_TR,
  SECTORS,
  SECTOR_SHORT_TR,
  type License,
  type Sector,
} from '@/lib/taxonomy';
import { ClientImportDialog, type ImportedClient } from './ClientImportDialog';
import { EMPTY_PROFILE, ProfileChips, ProfileFields, type ProfileValue } from './ProfileFields';
import { usePanel } from './PanelContext';

/**
 * The client list.
 *
 * A client record is an address, the segments it belongs to, and a profile made
 * of fixed labels - which licence the company holds, which sector it works in,
 * which topics it follows, which language it reads. No name: `recipients` has
 * nowhere to put one, deliberately, so a field nobody agreed to collect cannot
 * appear later.
 *
 * The profile is what turns "every investor client" into "the two clients this
 * circular actually binds", so it is one click from every row rather than
 * behind a detail page - and the list says how many profiles are still empty,
 * because an empty profile is the one thing standing between a firm and
 * precise suggestions.
 *
 * Adding a client asks two things the address alone does not answer: where the
 * permission to write to them came from, and the lawyer's word that it exists.
 * ETK puts the burden of proving consent on the sender - the firm - and the API
 * refuses a client without `onayKaynagi`. The product cannot check the claim;
 * it can refuse to let the record be skipped, and keep it as evidence.
 */

type SegmentKey = Exclude<Audience, 'both'>;
type ProfileFilter = 'all' | 'empty' | `l:${License}` | `s:${Sector}`;

const SEGMENT_FILTERS: { key: SegmentKey | 'all'; label: string }[] = [
  { key: 'all', label: 'Tümü' },
  { key: 'investor', label: 'Yatırımcı' },
  { key: 'entrepreneur', label: 'Girişimci' },
];

function profileOf(client: ClientRecord): ProfileValue {
  return { sektorler: client.sektorler, lisanslar: client.lisanslar, konular: client.konular, dil: client.dil };
}

function hasProfile(client: ClientRecord): boolean {
  return client.sektorler.length > 0 || client.lisanslar.length > 0;
}

export function ClientList() {
  const [clients, setClients] = useState<ClientRecord[]>(CLIENTS);
  const [segment, setSegment] = useState<SegmentKey | 'all'>('all');
  const [profileFilter, setProfileFilter] = useState<ProfileFilter>('all');
  const [query, setQuery] = useState('');
  const [adding, setAdding] = useState(false);
  const [draftEmail, setDraftEmail] = useState('');
  const [draftSegments, setDraftSegments] = useState<Set<SegmentKey>>(() => new Set(['entrepreneur']));
  const [draftProfile, setDraftProfile] = useState<ProfileValue>(EMPTY_PROFILE);
  const [consentSource, setConsentSource] = useState<ConsentSourceKey | null>(null);
  const [consentNote, setConsentNote] = useState('');
  const [attested, setAttested] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<ClientRecord | null>(null);
  const [importing, setImporting] = useState(false);
  const [imported, setImported] = useState<{ added: number; updated: number } | null>(null);
  const panel = usePanel();
  const limit = panel.plan.clientLimit;

  // An opted-out record stays on the list as evidence and does not hold a place:
  // the package counts the clients the firm may still write to, the way
  // `app.recipients_in_use` does (20260920100000).
  const active = clients.filter((c) => !c.optedOut);
  const atLimit = limitReached(panel.plan, 'client_limit', active.length);
  const withoutProfile = active.filter((c) => !hasProfile(c)).length;

  // Only the labels this firm's clients actually hold are offered as filters:
  // twenty licences nobody holds is a menu, not a filter.
  const heldLicenses = useMemo(
    () => LICENSES.filter((l) => clients.some((c) => c.lisanslar.includes(l))),
    [clients],
  );
  const heldSectors = useMemo(
    () => SECTORS.filter((s) => clients.some((c) => c.sektorler.includes(s))),
    [clients],
  );

  const visible = useMemo(() => {
    const needle = query.trim().toLocaleLowerCase('tr');
    return clients.filter((client) => {
      if (segment !== 'all' && !client.segmentler.includes(segment)) return false;
      if (profileFilter === 'empty' && hasProfile(client)) return false;
      if (profileFilter.startsWith('l:') && !client.lisanslar.includes(profileFilter.slice(2) as License)) return false;
      if (profileFilter.startsWith('s:') && !client.sektorler.includes(profileFilter.slice(2) as Sector)) return false;
      if (!needle) return true;
      return client.email.toLocaleLowerCase('tr').includes(needle);
    });
  }, [clients, segment, profileFilter, query]);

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
    if (!consentSource) {
      setError('Onayın kaynağını seçin — ETK’da ispat yükü gönderen büroya aittir.');
      return;
    }
    if (!attested) {
      setError('Bu kişiye bilgilendirme göndermeye izniniz olduğunu onaylayın.');
      return;
    }
    if (atLimit) {
      panel.openUpgrade('client_limit');
      return;
    }

    const source = CONSENT_SOURCES.find((c) => c.key === consentSource);
    setClients((prev) => [
      {
        id: `c-${Date.now()}`,
        email,
        segmentler: [...draftSegments],
        ...draftProfile,
        consentTr: source?.labelTr ?? 'Mevcut müvekkil',
        addedAt: new Date().toISOString().slice(0, 10),
      },
      ...prev,
    ]);
    setDraftEmail('');
    setDraftProfile(EMPTY_PROFILE);
    setConsentSource(null);
    setConsentNote('');
    setAttested(false);
    setError(null);
    setAdding(false);
  }

  function startAdding() {
    if (adding) {
      setAdding(false);
      setError(null);
      return;
    }
    if (atLimit) {
      panel.openUpgrade('client_limit');
      return;
    }
    // The agreement comes first: until the owner has accepted it, the database
    // refuses the insert, so the form would only lead to a refusal.
    panel.requireDpa(() => {
      setAdding(true);
      setError(null);
    });
  }

  function startImport() {
    if (atLimit) {
      panel.openUpgrade('client_limit');
      return;
    }
    panel.requireDpa(() => {
      setImported(null);
      setImporting(true);
    });
  }

  function applyImport(result: { add: ImportedClient[]; update: ImportedClient[] }, consentTr: string) {
    const today = new Date().toISOString().slice(0, 10);
    const updates = new Map(result.update.map((c) => [c.email, c]));
    setClients((prev) => [
      ...result.add.map((c, i) => ({ id: `c-import-${Date.now()}-${i}`, ...c, consentTr, addedAt: today })),
      ...prev.map((client) => {
        const next = updates.get(client.email);
        return next ? { ...client, ...next } : client;
      }),
    ]);
    setImported({ added: result.add.length, updated: result.update.length });
    setImporting(false);
  }

  function remove(id: string) {
    setClients((prev) => prev.filter((c) => c.id !== id));
  }

  function save(updated: ClientRecord) {
    setClients((prev) => prev.map((c) => (c.id === updated.id ? updated : c)));
    setEditing(null);
  }

  return (
    <div className="mx-auto max-w-[1080px]">
      {/* The number that matters is how many would receive the next send. */}
      <div className="mb-6 grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Stat label="Gönderime açık" value={`${active.length}`} sub={limit === null ? 'sınırsız' : `${limit} sınır`} />
        <Stat label="Yatırımcı" value={`${active.filter((c) => c.segmentler.includes('investor')).length}`} />
        <Stat label="Girişimci" value={`${active.filter((c) => c.segmentler.includes('entrepreneur')).length}`} />
        <Stat
          label="Profili boş"
          value={`${withoutProfile}`}
          sub={withoutProfile === 0 ? 'hepsi dolu' : 'öneriler daha geniş'}
          onClick={withoutProfile > 0 ? () => setProfileFilter('empty') : undefined}
        />
      </div>

      {/* The agreement, said where the list is, while it is missing. */}
      {!panel.dpaAcceptedAt && (
        <div className="mb-6 flex flex-wrap items-center gap-4 rounded-card border border-seal-500/25 bg-seal-500/[0.05] px-5 py-4">
          <p className="min-w-0 flex-1 text-[13.5px] leading-[1.6] text-text-on-paper">
            <span className="font-semibold">Veri İşleyen Sözleşmesi onaylanmadı.</span> Onaylanana kadar yeni
            müvekkil eklenemez; veritabanı kaydı reddeder.
          </p>
          <button
            type="button"
            onClick={() => panel.requireDpa()}
            className="shrink-0 rounded-full bg-ink-900 px-4 py-2.5 text-[13px] font-semibold text-text-on-ink transition-transform duration-200 hover:-translate-y-0.5"
          >
            Sözleşmeyi incele
          </button>
        </div>
      )}

      {/* Seat-style bar: "can I add one more" answered without arithmetic. */}
      <div className="mb-6 rounded-card border border-black/8 bg-paper-50 px-5 py-4">
        <div className="flex items-baseline justify-between gap-3">
          <p className="text-[13.5px] text-text-on-paper">Paket sınırı</p>
          <p className="cite text-text-on-paper-muted">
            {active.length} / {limit ?? 'sınırsız'} · {panel.plan.nameTr}
          </p>
        </div>
        <div className="mt-2.5 h-2 overflow-hidden rounded-full bg-black/[0.07]">
          <div
            className={`h-full rounded-full transition-[width] duration-700 ease-[cubic-bezier(0.16,1,0.3,1)] ${
              atLimit ? 'bg-seal-600' : 'seal-gradient'
            }`}
            style={{ width: `${limit === null ? 8 : Math.min(100, (active.length / Math.max(1, limit)) * 100)}%` }}
          />
        </div>
        {atLimit && (
          <p className="mt-2.5 text-[12.5px] text-text-on-paper-muted">
            Sınıra ulaştınız.{' '}
            <button type="button" onClick={() => panel.openUpgrade('client_limit')} className="text-seal-600 underline underline-offset-4">
              Daha fazlası için
            </button>
          </p>
        )}
      </div>

      <div className="mb-4 flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex flex-wrap items-center gap-2">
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

          <label className="relative">
            <span className="sr-only">Profile göre süz</span>
            <select
              value={profileFilter}
              onChange={(e) => setProfileFilter(e.target.value as ProfileFilter)}
              className="appearance-none rounded-xl border border-black/8 bg-paper-50 py-2.5 pl-3.5 pr-9 text-[13.5px] text-text-on-paper focus:border-seal-500/40 focus:outline-none"
            >
              <option value="all">Her profil</option>
              <option value="empty">Profili boş olanlar</option>
              {heldLicenses.length > 0 && (
                <optgroup label="Lisans ve statü">
                  {heldLicenses.map((l) => (
                    <option key={l} value={`l:${l}`}>{LICENSE_SHORT_TR[l]}</option>
                  ))}
                </optgroup>
              )}
              {heldSectors.length > 0 && (
                <optgroup label="Sektör">
                  {heldSectors.map((s) => (
                    <option key={s} value={`s:${s}`}>{SECTOR_SHORT_TR[s]}</option>
                  ))}
                </optgroup>
              )}
            </select>
            <svg
              className="pointer-events-none absolute right-3.5 top-1/2 -translate-y-1/2 text-text-on-paper-muted"
              width="12" height="12" viewBox="0 0 12 12" fill="none" aria-hidden
            >
              <path d="M3 4.5 6 7.5l3-3" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </label>
        </div>

        <div className="flex gap-2">
          <label className="relative flex-1 lg:w-[240px] lg:flex-none">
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
            onClick={startImport}
            className="shrink-0 rounded-xl border border-black/12 bg-paper-50 px-3.5 py-2.5 text-[13.5px] font-semibold text-text-on-paper transition-colors duration-200 hover:border-black/25 hover:bg-white"
          >
            Excel / CSV
          </button>
          <button
            type="button"
            onClick={startAdding}
            className="seal-gradient glass-sweep shrink-0 rounded-xl px-4 py-2.5 text-[13.5px] font-semibold text-white transition-transform duration-300 hover:-translate-y-0.5"
          >
            <span className="relative z-10">{adding ? 'Vazgeç' : 'Müvekkil ekle'}</span>
          </button>
        </div>
      </div>

      {imported && (
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-card border border-verdict-500/30 bg-verdict-500/[0.05] px-5 py-3.5" role="status">
          <p className="text-[13.5px] text-text-on-paper">
            <span className="font-semibold">{imported.added} müvekkil eklendi</span>
            {imported.updated > 0 ? `, ${imported.updated} müvekkil güncellendi` : ''}. Her biri seçtiğiniz onay
            dayanağıyla kaydedildi.
          </p>
          {withoutProfile > 0 && (
            <button
              type="button"
              onClick={() => setProfileFilter('empty')}
              className="text-[13px] font-semibold text-seal-600 underline underline-offset-4"
            >
              Profili boş olanları göster
            </button>
          )}
        </div>
      )}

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
          </div>

          <details open className="group mt-5 rounded-xl border border-black/8 bg-paper-50/60">
            <summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-4 py-3">
              <span>
                <span className="block text-[13px] font-medium text-text-on-paper">
                  Profil <span className="font-normal text-text-on-paper-muted">(isteğe bağlı, önerilir)</span>
                </span>
                <span className="mt-0.5 block text-[12px] text-text-on-paper-muted">
                  Lisans ve sektör girilirse öneriler isabetli olur: ödeme kuruluşlarına yönelik bir düzenleme
                  yalnızca ödeme kuruluşu müvekkillerinize önerilir.
                </span>
              </span>
              <span aria-hidden className="shrink-0 text-text-on-paper-muted transition-transform duration-300 group-open:rotate-180">
                <svg width="14" height="14" viewBox="0 0 14 14" fill="none">
                  <path d="M3.5 5.5 7 9l3.5-3.5" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
              </span>
            </summary>
            <div className="border-t border-black/8 px-4 py-4">
              <ProfileFields value={draftProfile} onChange={setDraftProfile} compact />
            </div>
          </details>

          <fieldset className="mt-5">
            <legend className="text-[13px] font-medium text-text-on-paper">
              Bu kişiye yazma izniniz nereden geliyor?
            </legend>
            <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-2">
              {CONSENT_SOURCES.map((source) => {
                const on = consentSource === source.key;
                return (
                  <label
                    key={source.key}
                    className={`flex cursor-pointer items-start gap-3 rounded-xl border p-3 transition-colors duration-200 ${
                      on ? 'border-seal-500 bg-seal-500/[0.06]' : 'border-black/10 hover:border-black/25'
                    }`}
                  >
                    <input
                      type="radio"
                      name="onay-kaynagi"
                      value={source.key}
                      checked={on}
                      onChange={() => { setConsentSource(source.key); setError(null); }}
                      className="mt-0.5 h-4 w-4 shrink-0 accent-[#d51b2f]"
                    />
                    <span>
                      <span className="block text-[13px] font-medium text-text-on-paper">{source.labelTr}</span>
                      <span className="mt-0.5 block text-[12px] leading-[1.5] text-text-on-paper-muted">{source.hintTr}</span>
                    </span>
                  </label>
                );
              })}
            </div>
          </fieldset>

          <label className="mt-4 block">
            <span className="block text-[13px] font-medium text-text-on-paper">
              Kanıt notu <span className="font-normal text-text-on-paper-muted">(isteğe bağlı)</span>
            </span>
            <input
              value={consentNote}
              onChange={(e) => setConsentNote(e.target.value.slice(0, 2000))}
              placeholder="ör. 12.03.2026 tarihli hizmet sözleşmesi, Ek-3 bilgilendirme onayı"
              className="mt-1.5 w-full rounded-xl border border-black/10 bg-paper-50 px-3.5 py-2.5 text-[13.5px] text-text-on-paper placeholder:text-text-on-paper-muted/60 focus:border-seal-500/50 focus:bg-white focus:outline-none"
            />
            <span className="mt-1 block text-[11.5px] text-text-on-paper-muted">
              Onayı nerede bulacağınızı yazın; belgenin kendisini değil. Kişisel veri eklemeyin.
            </span>
          </label>

          <label className="mt-4 flex cursor-pointer items-start gap-3 rounded-xl bg-paper-100 p-3.5">
            <input
              type="checkbox"
              checked={attested}
              onChange={(e) => { setAttested(e.target.checked); setError(null); }}
              className="mt-0.5 h-4 w-4 shrink-0 accent-[#d51b2f]"
            />
            <span className="text-[12.5px] leading-[1.6] text-text-on-paper">
              Bu kişiye mevzuat bilgilendirmesi göndermek için yukarıda seçtiğim dayanağa sahip
              olduğumu ve kişinin{' '}
              <Link href="/yasal/muvekkil-aydinlatma-sablonu" target="_blank" className="underline underline-offset-4">
                aydınlatıldığını
              </Link>{' '}
              beyan ederim. Beyan, kaynak ve tarih kayıt altına alınır.
            </span>
          </label>

          {error && (
            <p className="mt-3 text-[12.5px] text-seal-600" role="alert">
              {error}
            </p>
          )}

          <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
            <p className="max-w-[60ch] text-[12px] leading-[1.6] text-text-on-paper-muted">
              Yalnızca e-posta, segment, profil etiketleri ve onay kaydı saklanır. Öneri yalnızca öneridir;
              son kararı her zaman siz verirsiniz.
            </p>
            <button
              type="button"
              onClick={add}
              className="rounded-xl bg-ink-900 px-5 py-2.5 text-[13.5px] font-semibold text-text-on-ink transition-transform duration-200 hover:-translate-y-0.5"
            >
              Müvekkili ekle
            </button>
          </div>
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
                <span className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1">
                  {client.optedOut ? (
                    <span className="cite text-text-on-paper-muted">abonelikten ayrıldı · gönderim dışı</span>
                  ) : hasProfile(client) || client.dil !== 'tr' ? (
                    <ProfileChips sektorler={client.sektorler} lisanslar={client.lisanslar} dil={client.dil} />
                  ) : (
                    <button
                      type="button"
                      onClick={() => setEditing(client)}
                      className="cite rounded-full border border-dashed border-black/20 px-2 py-0.5 text-text-on-paper-muted transition-colors hover:border-seal-500/50 hover:text-seal-600"
                    >
                      profil yok · ekle
                    </button>
                  )}
                  {client.konular.length > 0 && !client.optedOut && (
                    <span className="cite text-text-on-paper-muted" title="Yalnızca seçilen konular için önerilir">
                      {client.konular.length} konu
                    </span>
                  )}
                </span>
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
                      onClick={() =>
                        save({
                          ...client,
                          segmentler: on ? client.segmentler.filter((s) => s !== seg) : [...client.segmentler, seg],
                        })
                      }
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

              <span className="flex shrink-0 items-center gap-1">
                <button
                  type="button"
                  disabled={client.optedOut}
                  onClick={() => setEditing(client)}
                  aria-label={`${client.email} profilini düzenle`}
                  className="rounded-lg px-2 py-1.5 text-[12.5px] text-text-on-paper-muted transition-colors duration-200 hover:bg-black/[0.05] hover:text-text-on-paper disabled:opacity-30"
                >
                  Profil
                </button>
                <button
                  type="button"
                  onClick={() => remove(client.id)}
                  aria-label={`${client.email} adresini listeden çıkar`}
                  className="rounded-lg px-2 py-1.5 text-text-on-paper-muted opacity-35 transition-all duration-200 hover:bg-seal-500/10 hover:text-seal-600 focus-visible:opacity-100 group-hover:opacity-100"
                >
                  <svg width="14" height="14" viewBox="0 0 14 14" fill="none" aria-hidden>
                    <path d="M3 3.5h8M5.5 3.5V2.5h3v1M4.5 3.5l.5 8h4l.5-8" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                </button>
              </span>
            </li>
          ))}
        </ul>

        {visible.length === 0 && (
          <p className="px-5 py-14 text-center text-[14px] text-text-on-paper-muted">
            {profileFilter === 'empty' ? 'Profili boş müvekkil kalmadı.' : 'Aramanıza uyan müvekkil yok.'}
          </p>
        )}
      </div>

      <p className="mt-4 text-[12.5px] leading-[1.65] text-text-on-paper-muted">
        Müvekkilden yalnızca e-posta, segment ve sabit listelerden seçilen profil etiketleri saklanır — ad,
        not ya da serbest metin tutulmaz. Abonelikten çıkan bir müvekkil listede kalır ama gönderim dışıdır:
        kaydı silmek, rızanın kanıtını da silmek olurdu.
      </p>

      {editing && <EditProfileDialog client={editing} onClose={() => setEditing(null)} onSave={save} />}

      {importing && (
        <ClientImportDialog
          existing={new Map(clients.map((c) => [c.email, { optedOut: c.optedOut === true }]))}
          limit={limit}
          inUse={clients.length}
          onClose={() => setImporting(false)}
          onImport={applyImport}
          onUpgrade={() => {
            setImporting(false);
            panel.openUpgrade('client_limit');
          }}
        />
      )}
    </div>
  );
}

function EditProfileDialog({
  client,
  onClose,
  onSave,
}: {
  client: ClientRecord;
  onClose: () => void;
  onSave: (next: ClientRecord) => void;
}) {
  const [profile, setProfile] = useState<ProfileValue>(profileOf(client));

  return (
    <Dialog
      open
      onClose={onClose}
      size="lg"
      eyebrow="Müvekkil profili"
      title={client.email}
      description="Profil, hangi yayının bu müvekkile önerileceğini belirler. Boş bırakılan alan hiçbir yayını elemez."
      footer={
        <>
          <DialogButton variant="quiet" onClick={onClose}>
            Vazgeç
          </DialogButton>
          <DialogButton variant="primary" onClick={() => onSave({ ...client, ...profile })}>
            Kaydet
          </DialogButton>
        </>
      }
    >
      <ProfileFields value={profile} onChange={setProfile} />
    </Dialog>
  );
}

function Stat({
  label,
  value,
  sub,
  onClick,
}: {
  label: string;
  value: string;
  sub?: string;
  onClick?: () => void;
}) {
  const body = (
    <>
      <p className="eyebrow text-text-on-paper-muted">{label}</p>
      <p className="display mt-1.5 text-[26px] leading-none text-text-on-paper">{value}</p>
      {sub && <p className="cite mt-1 text-text-on-paper-muted">{sub}</p>}
    </>
  );
  if (onClick) {
    return (
      <button
        type="button"
        onClick={onClick}
        className="rounded-card border border-brass-400/35 bg-brass-400/[0.06] px-4 py-3.5 text-left transition-colors duration-200 hover:border-brass-400/60"
      >
        {body}
      </button>
    );
  }
  return <div className="rounded-card border border-black/8 bg-paper-50 px-4 py-3.5">{body}</div>;
}
