'use client';

import { useMemo, useState } from 'react';
import { DOCUMENT_AUDIENCE_LABEL, type ClientRecord } from '@/lib/panel-data';
import { matchReasonTr, selectRecipients, skipReasonTr, type Decision, type TargetDocument } from '@/lib/targeting';
import { LICENSE_SHORT_TR, SECTOR_SHORT_TR } from '@/lib/taxonomy';

/**
 * Who this change goes to.
 *
 * Two lists, because a lawyer checking a recipient list asks two questions:
 * "why is this client here?" and "why isn't that one?". The first list is what
 * targeting suggested, each line with the reason - the licence the instrument
 * names, the sector, or just the segment. The second is everyone else, each line
 * with the gate that left them off, and a button to overrule it.
 *
 * The reasons are the product's argument for being trusted with the list. A
 * suggestion that says "Ödeme kuruluşu" next to a client can be checked in a
 * second; one that says nothing has to be taken on faith, and a lawyer does not
 * put their name on faith.
 *
 * Opted-out and bounced addresses are counted, never offered: a lawyer may
 * overrule the engine's judgement of relevance, not a person's own "stop" (the
 * API refuses it too).
 */

export interface RecipientSelection {
  /** Suggested clients the lawyer took off. */
  removed: ReadonlySet<string>;
  /** Clients the engine left off and the lawyer put on. */
  added: ReadonlySet<string>;
}

export function chosenRecipients(
  document: TargetDocument,
  clients: readonly ClientRecord[],
  selection: RecipientSelection,
): ClientRecord[] {
  const decisions = decisionsFor(document, clients);
  return clients.filter((client) => {
    const decision = decisions.get(client.id);
    if (!decision) return false;
    if (decision.matched) return !selection.removed.has(client.id);
    return selection.added.has(client.id);
  });
}

function decisionsFor(document: TargetDocument, clients: readonly ClientRecord[]): Map<string, Decision> {
  const decisions = selectRecipients(
    document,
    clients.map((c) => ({
      id: c.id,
      segments: c.segmentler,
      topicInterests: c.konular,
      sectors: c.sektorler,
      licenses: c.lisanslar,
      optedOut: c.optedOut === true,
      suppressed: false,
    })),
  );
  return new Map(decisions.map((d) => [d.recipientId, d]));
}

export function RecipientPicker({
  document,
  clients,
  selection,
  onChange,
  limit,
}: {
  document: TargetDocument;
  clients: readonly ClientRecord[];
  selection: RecipientSelection;
  onChange: (next: RecipientSelection) => void;
  /** The package's client ceiling; null when there is none. */
  limit: number | null;
}) {
  const [showOthers, setShowOthers] = useState(false);
  const decisions = useMemo(() => decisionsFor(document, clients), [document, clients]);

  const suggested = clients.filter((c) => decisions.get(c.id)?.matched);
  const others = clients.filter((c) => {
    const d = decisions.get(c.id);
    return d && !d.matched && d.skippedBecause !== 'opted_out' && d.skippedBecause !== 'suppressed';
  });
  const unreachable = clients.length - suggested.length - others.length;
  const added = others.filter((c) => selection.added.has(c.id));
  const notAdded = others.filter((c) => !selection.added.has(c.id));
  const chosenCount = suggested.filter((c) => !selection.removed.has(c.id)).length + added.length;
  const narrowedByProfile = others.filter((c) => {
    const d = decisions.get(c.id);
    return d && !d.matched && d.skippedBecause === 'profile_mismatch';
  }).length;

  function toggleRemoved(id: string) {
    const removed = new Set(selection.removed);
    if (removed.has(id)) removed.delete(id);
    else removed.add(id);
    onChange({ ...selection, removed });
  }

  function toggleAdded(id: string) {
    const next = new Set(selection.added);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    onChange({ ...selection, added: next });
  }

  const addressed = [
    ...document.licenses.map((l) => LICENSE_SHORT_TR[l]),
    ...document.sectors.map((s) => SECTOR_SHORT_TR[s]),
  ];

  return (
    <section className="overflow-hidden rounded-card border border-black/8 bg-paper-50">
      <header className="border-b border-black/8 px-5 py-4">
        <div className="flex items-baseline justify-between gap-3">
          <h3 className="display text-[17px] text-text-on-paper">Kime gidecek</h3>
          <span className="cite text-text-on-paper-muted">{chosenCount} müvekkil</span>
        </div>

        {/* The suggestion, named as a suggestion, with what it was based on. */}
        <p className="mt-2 flex items-start gap-2 text-[12.5px] leading-[1.6] text-text-on-paper-muted">
          <span aria-hidden className="mt-[1px] text-brass-500">◆</span>
          <span>
            Sistem bunu{' '}
            <span className="text-text-on-paper">{DOCUMENT_AUDIENCE_LABEL[document.audience].toLocaleLowerCase('tr')}</span>{' '}
            belgesi olarak okudu
            {addressed.length > 0 ? (
              <>
                {' '}ve <span className="text-text-on-paper">{addressed.join(', ')}</span> için yazıldığını
                tespit etti
              </>
            ) : null}
            . Öneri, karar sizin.
          </span>
        </p>
        {narrowedByProfile > 0 && (
          <p className="mt-1.5 pl-5 text-[12px] leading-[1.55] text-text-on-paper-muted">
            Profil sayesinde {narrowedByProfile} müvekkil elendi — segmentleri uyuyordu ama bu düzenleme onlara
            hitap etmiyor.
          </p>
        )}
      </header>

      <ul className="max-h-[360px] divide-y divide-black/6 overflow-y-auto">
        {suggested.map((client) => {
          const decision = decisions.get(client.id);
          if (!decision?.matched) return null;
          const out = selection.removed.has(client.id);
          const reason = matchReasonTr(decision);
          return (
            <li key={client.id} className="flex items-center gap-3 px-5 py-2.5">
              <Check checked={!out} label={`${client.email} ${out ? 'listeye geri ekle' : 'listeden çıkar'}`} onClick={() => toggleRemoved(client.id)} />
              <span className={`min-w-0 flex-1 ${out ? 'opacity-45' : ''}`}>
                <span className={`block truncate text-[13px] text-text-on-paper ${out ? 'line-through' : ''}`}>
                  {client.email}
                </span>
              </span>
              {client.dil !== 'tr' && (
                <span
                  title={client.dil === 'en' ? 'İngilizce okuyor' : 'Almanca okuyor'}
                  className="cite shrink-0 rounded-full border border-black/12 px-1.5 py-0.5 text-text-on-paper"
                >
                  {client.dil.toUpperCase()}
                </span>
              )}
              <span
                title={
                  reason.strength === 'license'
                    ? 'Düzenlemenin hitap ettiği lisans müvekkilin profilinde'
                    : reason.strength === 'sector'
                      ? 'Düzenlemenin hitap ettiği sektör müvekkilin profilinde'
                      : 'Genel düzenleme; segment eşleşmesi'
                }
                className={`shrink-0 rounded-full px-2 py-0.5 text-[11.5px] ${
                  reason.strength === 'license'
                    ? 'border border-seal-500/30 bg-seal-500/[0.07] text-text-on-paper'
                    : reason.strength === 'sector'
                      ? 'bg-brass-400/15 text-text-on-paper'
                      : 'bg-black/[0.05] text-text-on-paper-muted'
                }`}
              >
                {reason.labelTr}
              </span>
            </li>
          );
        })}

        {added.map((client) => (
          <li key={client.id} className="flex items-center gap-3 bg-white/60 px-5 py-2.5">
            <Check checked label={`${client.email} listeden çıkar`} onClick={() => toggleAdded(client.id)} />
            <span className="min-w-0 flex-1 truncate text-[13px] text-text-on-paper">{client.email}</span>
            <span className="cite shrink-0 rounded-full bg-ink-900 px-2 py-0.5 text-text-on-ink">sizin eklediğiniz</span>
          </li>
        ))}

        {suggested.length === 0 && added.length === 0 && (
          <li className="px-5 py-8 text-center text-[13px] leading-[1.6] text-text-on-paper-muted">
            {document.audience === 'none'
              ? 'Bu yayın müvekkil için değil; kimse önerilmedi.'
              : 'Bu yayının hitap ettiği müvekkiliniz yok. Aşağıdan elle ekleyebilirsiniz.'}
          </li>
        )}
      </ul>

      {others.length > 0 && (
        <div className="border-t border-black/8">
          <button
            type="button"
            onClick={() => setShowOthers((v) => !v)}
            aria-expanded={showOthers}
            className="flex w-full items-center justify-between gap-3 px-5 py-3 text-left text-[12.5px] text-text-on-paper-muted transition-colors hover:text-text-on-paper"
          >
            <span>
              Önerilmeyenler <span className="cite">({notAdded.length})</span> — neden önerilmediklerini görün
            </span>
            <svg
              width="12" height="12" viewBox="0 0 12 12" fill="none" aria-hidden
              className={`shrink-0 transition-transform duration-300 ${showOthers ? 'rotate-180' : ''}`}
            >
              <path d="M3 4.5 6 7.5l3-3" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </button>
          {showOthers && (
            <ul className="max-h-[280px] divide-y divide-black/6 overflow-y-auto border-t border-black/6 bg-white/40">
              {notAdded.map((client) => {
                const decision = decisions.get(client.id);
                if (!decision || decision.matched) return null;
                return (
                  <li key={client.id} className="flex items-start gap-3 px-5 py-2.5">
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[13px] text-text-on-paper">{client.email}</span>
                      <span className="mt-0.5 block text-[11.5px] leading-[1.5] text-text-on-paper-muted">
                        {skipReasonTr(decision.skippedBecause, document, {
                          segments: client.segmentler,
                          topicInterests: client.konular,
                        })}
                      </span>
                    </span>
                    <button
                      type="button"
                      onClick={() => toggleAdded(client.id)}
                      className="shrink-0 rounded-full border border-black/12 px-2.5 py-1 text-[12px] text-text-on-paper transition-colors hover:border-seal-500/50 hover:text-seal-600"
                    >
                      Ekle
                    </button>
                  </li>
                );
              })}
              {notAdded.length === 0 && (
                <li className="px-5 py-4 text-[12.5px] text-text-on-paper-muted">Hepsini eklediniz.</li>
              )}
            </ul>
          )}
        </div>
      )}

      <footer className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 border-t border-black/8 px-5 py-3">
        <p className="cite text-text-on-paper-muted">
          {clients.length} / {limit ?? 'sınırsız'} müvekkil · paket sınırı
        </p>
        {unreachable > 0 && (
          <p className="cite text-text-on-paper-muted" title="Abonelikten ayrılan ya da adresi geri dönen müvekkile gönderilemez">
            {unreachable} gönderim dışı
          </p>
        )}
      </footer>
    </section>
  );
}

function Check({ checked, label, onClick }: { checked: boolean; label: string; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={checked}
      aria-label={label}
      className={`flex h-[17px] w-[17px] shrink-0 items-center justify-center rounded-[5px] border transition-colors duration-200 ${
        checked ? 'border-seal-500 bg-seal-500' : 'border-black/20'
      }`}
    >
      {checked && (
        <svg width="10" height="10" viewBox="0 0 10 10" fill="none" aria-hidden>
          <path d="M2 5.2 4 7.2 8 3" stroke="#fff" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      )}
    </button>
  );
}
