'use client';

import Link from 'next/link';
import { useMemo, useState } from 'react';
import {
  AUDIENCE_LABEL,
  STATUS_LABEL,
  type Draft,
  type DraftRecipient,
} from '@/lib/panel-data';

/**
 * The approval screen.
 *
 * The one screen where the product's central rule has to be visible rather than
 * merely enforced: an approval covers the text *and* the recipient list. So the
 * two sit side by side and the button counts the people it is about — "Onayla
 * ve 4 müvekkile gönder" — instead of saying "Onayla" and leaving the lawyer to
 * remember what they are agreeing to.
 *
 * Removing somebody is a toggle rather than a delete, and it stays visible with
 * a line through it. A name that vanishes when you click it gives no way to see
 * what you changed before you commit.
 */
export function DraftDetail({ draft }: { draft: Draft }) {
  const [styleIndex, setStyleIndex] = useState(0);
  const [removed, setRemoved] = useState<Set<string>>(
    () => new Set(draft.recipients.filter((r) => r.selection === 'removed_by_lawyer').map((r) => r.id)),
  );
  const [body, setBody] = useState(() => draft.summaries[0]?.bodyTr ?? '');
  const [editing, setEditing] = useState(false);

  const current = draft.summaries[styleIndex];
  const included = useMemo(
    () => draft.recipients.filter((r) => !removed.has(r.id)),
    [draft.recipients, removed],
  );

  function pickStyle(index: number) {
    setStyleIndex(index);
    setBody(draft.summaries[index]?.bodyTr ?? '');
    setEditing(false);
  }

  function toggle(id: string) {
    setRemoved((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  return (
    <div className="mx-auto max-w-[1180px]">
      <Link
        href="/panel"
        className="mb-5 inline-flex items-center gap-2 text-[13.5px] text-text-on-paper-muted transition-colors duration-200 hover:text-text-on-paper"
      >
        <svg width="14" height="14" viewBox="0 0 14 14" fill="none" aria-hidden>
          <path d="M8.5 3 4.5 7l4 4" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
        Taslaklar
      </Link>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1.55fr)_minmax(0,1fr)] lg:items-start">
        {/* ------------------------------ document ----------------------------- */}
        <div className="min-w-0 space-y-5">
          <section className="overflow-hidden rounded-card border border-black/8 bg-paper-50">
            <header className="border-b border-black/8 px-6 py-5">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
                <span className="cite text-text-on-paper-muted">{draft.sourceNameTr}</span>
                <span aria-hidden className="h-[3px] w-[3px] rounded-full bg-black/20" />
                <span className="cite text-text-on-paper-muted">{draft.officialRef}</span>
                <span aria-hidden className="h-[3px] w-[3px] rounded-full bg-black/20" />
                <span className="cite text-text-on-paper-muted">{formatDate(draft.publishedAt)}</span>
                <span className="cite ml-auto rounded-full bg-black/[0.05] px-2.5 py-1 text-text-on-paper-muted">
                  {STATUS_LABEL[draft.status]}
                </span>
              </div>
              <h2 className="display mt-3 text-[24px] leading-[1.24] text-text-on-paper">
                {draft.title}
              </h2>
            </header>

            {/* Style tabs. Every variant already exists; picking one costs nothing. */}
            <div className="flex gap-1 overflow-x-auto border-b border-black/8 px-4 py-3">
              {draft.summaries.map((variant, i) => (
                <button
                  key={variant.style}
                  type="button"
                  onClick={() => pickStyle(i)}
                  aria-pressed={styleIndex === i}
                  className={`shrink-0 rounded-lg px-3.5 py-2 text-[13px] transition-colors duration-200 ${
                    styleIndex === i
                      ? 'bg-ink-900 text-text-on-ink'
                      : 'text-text-on-paper-muted hover:bg-black/[0.04] hover:text-text-on-paper'
                  }`}
                >
                  {variant.styleNameTr}
                </button>
              ))}
            </div>

            <div className="px-6 py-6">
              <div className="mb-4 flex items-start justify-between gap-4">
                <div className="min-w-0">
                  <p className="eyebrow text-text-on-paper-muted">Konu</p>
                  <p className="mt-1.5 text-[16px] font-semibold leading-[1.4] text-text-on-paper">
                    {current?.subjectTr}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setEditing((v) => !v)}
                  className="shrink-0 rounded-lg border border-black/12 px-3 py-1.5 text-[12.5px] text-text-on-paper transition-colors duration-200 hover:border-black/25 hover:bg-black/[0.03]"
                >
                  {editing ? 'Bitir' : 'Düzenle'}
                </button>
              </div>

              {editing ? (
                <textarea
                  value={body}
                  onChange={(e) => setBody(e.target.value)}
                  rows={12}
                  className="w-full resize-y rounded-xl border border-seal-500/30 bg-white p-4 text-[15px] leading-[1.78] text-text-on-paper focus:border-seal-500/60 focus:outline-none"
                />
              ) : (
                <div className="whitespace-pre-line text-[15px] leading-[1.78] text-text-on-paper">
                  {body}
                </div>
              )}
            </div>
          </section>

          {/* Provenance. The answer to "where does this sentence come from". */}
          <section className="rounded-card border border-black/8 bg-paper-50 p-6">
            <h3 className="display text-[17px] text-text-on-paper">Kaynak ve doğrulama</h3>

            <ul className="mt-4 space-y-2.5">
              {draft.citations.map((citation) => (
                <li key={citation.quote} className="flex items-start gap-3">
                  <span
                    className={`mt-[3px] flex h-[15px] w-[15px] shrink-0 items-center justify-center rounded-full ${
                      citation.verified ? 'bg-verdict-500/15' : 'bg-seal-500/15'
                    }`}
                  >
                    <svg width="9" height="9" viewBox="0 0 9 9" fill="none" aria-hidden>
                      <path
                        d="M1.8 4.6 3.6 6.4 7.2 2.8"
                        stroke={citation.verified ? '#1f6f5c' : '#d51b2f'}
                        strokeWidth="1.6"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      />
                    </svg>
                  </span>
                  <p className="text-[14px] leading-[1.6] text-text-on-paper-muted">
                    “{citation.quote}” —{' '}
                    <span className={citation.verified ? 'text-verdict-600' : 'text-seal-600'}>
                      {citation.verified ? 'kaynak metinde doğrulandı' : 'doğrulanamadı'}
                    </span>
                  </p>
                </li>
              ))}
            </ul>

            <details className="mt-5 border-t border-black/8 pt-4">
              <summary className="cursor-pointer text-[13.5px] text-text-on-paper-muted transition-colors duration-200 hover:text-text-on-paper">
                Ham metni göster
              </summary>
              <p className="mt-3 rounded-lg bg-black/[0.03] p-4 font-mono text-[12.5px] leading-[1.7] text-text-on-paper-muted">
                {draft.rawExcerpt}
              </p>
              <a
                href={`https://${draft.sourceDomain}`}
                target="_blank"
                rel="noreferrer"
                className="mt-3 inline-flex items-center gap-1.5 text-[13px] text-seal-600 transition-opacity duration-200 hover:opacity-75"
              >
                {draft.sourceDomain} adresinde aç
                <span aria-hidden>↗</span>
              </a>
            </details>
          </section>
        </div>

        {/* ----------------------------- recipients ---------------------------- */}
        <aside className="space-y-5 lg:sticky lg:top-[88px]">
          <section className="overflow-hidden rounded-card border border-black/8 bg-paper-50">
            <header className="border-b border-black/8 px-5 py-4">
              <div className="flex items-baseline justify-between gap-3">
                <h3 className="display text-[17px] text-text-on-paper">Alıcılar</h3>
                <span className="cite text-text-on-paper-muted">
                  {included.length} / {draft.recipients.length}
                </span>
              </div>
              <p className="mt-1.5 text-[12.5px] leading-[1.6] text-text-on-paper-muted">
                Hedefleme {AUDIENCE_LABEL[draft.audience].toLocaleLowerCase('tr')} belgesi olarak
                seçti. Çıkardığınız müvekkile gönderilmez.
              </p>
            </header>

            <ul className="divide-y divide-black/6">
              {draft.recipients.map((recipient) => (
                <RecipientRow
                  key={recipient.id}
                  recipient={recipient}
                  excluded={removed.has(recipient.id)}
                  onToggle={() => toggle(recipient.id)}
                />
              ))}
            </ul>
          </section>

          {/* The gate. Deliberately states what is being agreed to. */}
          <section className="rounded-card border border-seal-500/25 bg-white p-5">
            <p className="text-[13px] leading-[1.65] text-text-on-paper-muted">
              Onayınız <span className="text-text-on-paper">hem metni hem listeyi</span> kapsar.
              Onaydan sonra listeye biri eklenirse gönderim durur ve yeniden onayınız istenir.
            </p>

            <button
              type="button"
              disabled={included.length === 0}
              className="seal-gradient glass-sweep mt-4 flex w-full items-center justify-center gap-2 rounded-full px-5 py-3.5 text-[14.5px] font-semibold text-white transition-all duration-300 hover:-translate-y-0.5 hover:shadow-[0_14px_38px_-14px_rgba(246,27,49,0.65)] disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:translate-y-0 disabled:hover:shadow-none"
            >
              <span className="relative z-10">
                {included.length === 0
                  ? 'Alıcı seçilmedi'
                  : `Onayla ve ${included.length} müvekkile gönder`}
              </span>
            </button>

            <div className="mt-2.5 flex gap-2">
              <button
                type="button"
                className="flex-1 rounded-full border border-black/12 px-4 py-2.5 text-[13px] text-text-on-paper transition-colors duration-200 hover:border-black/25 hover:bg-black/[0.03]"
              >
                Taslak olarak sakla
              </button>
              <button
                type="button"
                className="flex-1 rounded-full border border-black/12 px-4 py-2.5 text-[13px] text-text-on-paper-muted transition-colors duration-200 hover:border-seal-500/40 hover:text-seal-600"
              >
                Reddet
              </button>
            </div>
          </section>
        </aside>
      </div>
    </div>
  );
}

function RecipientRow({
  recipient,
  excluded,
  onToggle,
}: {
  recipient: DraftRecipient;
  excluded: boolean;
  onToggle: () => void;
}) {
  return (
    <li className="flex items-center gap-3 px-5 py-3">
      <button
        type="button"
        onClick={onToggle}
        aria-pressed={!excluded}
        aria-label={`${recipient.email} ${excluded ? 'listeye ekle' : 'listeden çıkar'}`}
        className={`flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-[5px] border transition-colors duration-200 ${
          excluded
            ? 'border-black/20 bg-transparent'
            : 'border-seal-500 bg-seal-500'
        }`}
      >
        {!excluded && (
          <svg width="10" height="10" viewBox="0 0 10 10" fill="none" aria-hidden>
            <path d="M2 5.2 4 7.2 8 3" stroke="#fff" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        )}
      </button>

      <div className={`min-w-0 flex-1 ${excluded ? 'opacity-45' : ''}`}>
        <p className={`truncate text-[13.5px] text-text-on-paper ${excluded ? 'line-through' : ''}`}>
          {recipient.fullName ?? recipient.email}
        </p>
        {recipient.fullName && (
          <p className="cite truncate text-text-on-paper-muted">{recipient.email}</p>
        )}
      </div>

      {recipient.selection === 'added_by_lawyer' && (
        <span className="cite shrink-0 rounded-full border border-black/10 px-2 py-0.5 text-text-on-paper-muted">
          elle eklendi
        </span>
      )}
    </li>
  );
}

function formatDate(iso: string): string {
  return new Intl.DateTimeFormat('tr-TR', { day: '2-digit', month: 'long', year: 'numeric' }).format(
    new Date(iso),
  );
}
