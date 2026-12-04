'use client';

import Link from 'next/link';
import { useState } from 'react';
import { CURRENT_USER } from '@/lib/panel-data';
import { subjectLabelTr, suggestionSentenceTr, type Suggestion } from '@/lib/relevance';
import { useRelevance } from './RelevanceContext';

/**
 * The question the inbox asks once a pattern shows - and only asks.
 *
 * Shown in the inbox, and on the review screen right after the discard that
 * completed the pattern: the third "not ours" in a month is the moment the
 * question makes sense, not a week later on a settings page nobody opens.
 */
export function RelevanceSuggestion({ suggestion, tone = 'inbox' }: { suggestion: Suggestion; tone?: 'inbox' | 'rail' }) {
  const relevance = useRelevance();
  // Where the card outlives the question (the review rail), it answers in place;
  // in the inbox it leaves with the question and the inbox says what happened.
  const [done, setDone] = useState(false);
  const label = subjectLabelTr(suggestion);
  const canDecide = CURRENT_USER.role !== 'assistant';

  if (done && relevance.notice) return <DecisionNotice text={relevance.notice} />;

  return (
    <section
      aria-label="Öncelik önerisi"
      className={`rounded-card border border-brass-400/40 bg-brass-400/[0.07] ${tone === 'rail' ? 'p-5' : 'px-5 py-4 sm:px-6'}`}
    >
      <div className={tone === 'rail' ? '' : 'flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between'}>
        <div className="min-w-0">
          <p className="eyebrow text-brass-500">Kutunuz öğreniyor</p>
          <p className="mt-1.5 text-[13.5px] leading-[1.6] text-text-on-paper">{suggestionSentenceTr(suggestion)}</p>
          <p className="mt-1 text-[12.5px] leading-[1.6] text-text-on-paper-muted">
            {suggestion.kind === 'topic' ? `“${label}” konulu` : `${label} kaynaklı`} yayınlar düşük önceliğe alınsın mı?
            Kutunuzda kalırlar, bildirimde sayılmazlar. Kritik olanlar her zaman öne çıkar.
          </p>
        </div>
        {canDecide ? (
          <div className={`flex shrink-0 gap-2 ${tone === 'rail' ? 'mt-4' : ''}`}>
            <button
              type="button"
              onClick={() => {
                relevance.decide(suggestion, true);
                setDone(true);
              }}
              className="rounded-full bg-ink-900 px-4 py-2.5 text-[13px] font-semibold text-text-on-ink transition-colors hover:bg-ink-800"
            >
              Düşük önceliğe al
            </button>
            <button
              type="button"
              onClick={() => {
                relevance.decide(suggestion, false);
                setDone(true);
              }}
              className="rounded-full border border-black/15 px-4 py-2.5 text-[13px] text-text-on-paper-muted transition-colors hover:border-black/30 hover:text-text-on-paper"
            >
              Hayır, sorma
            </button>
          </div>
        ) : (
          <p className={`cite shrink-0 text-text-on-paper-muted ${tone === 'rail' ? 'mt-3' : ''}`}>Kararı bir avukat verir.</p>
        )}
      </div>
    </section>
  );
}

/** What a decision did, with the way back to it. */
export function DecisionNotice({ text, onDismiss }: { text: string; onDismiss?: () => void }) {
  return (
    <section role="status" className="flex items-start gap-3 rounded-card border border-verdict-500/30 bg-verdict-500/[0.05] px-5 py-4">
      <div className="min-w-0 flex-1">
        <p className="text-[13.5px] leading-[1.6] text-text-on-paper">{text}</p>
        <Link href="/panel/ayarlar#oncelik" className="mt-1 inline-block text-[12.5px] text-text-on-paper-muted underline underline-offset-4 hover:text-text-on-paper">
          Öncelik kuralları
        </Link>
      </div>
      {onDismiss && (
        <button type="button" onClick={onDismiss} aria-label="Kapat" className="-mr-1 rounded-full p-1.5 text-text-on-paper-muted hover:bg-black/[0.05]">
          <svg width="12" height="12" viewBox="0 0 14 14" fill="none" aria-hidden>
            <path d="M3 3l8 8M11 3l-8 8" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
          </svg>
        </button>
      )}
    </section>
  );
}
