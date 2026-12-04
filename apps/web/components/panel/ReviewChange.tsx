'use client';

import Link from 'next/link';
import { useMemo, useState } from 'react';
import { Dialog, DialogButton } from '@/components/ui/Dialog';
import {
  CLIENTS,
  formatDateTr,
  formatDateTimeTr,
  type GeneratedSummary,
  type PublishedChange,
} from '@/lib/panel-data';
import {
  SUBJECT_LABEL,
  TRANSLATION_LANGUAGES,
  TRANSLATION_NAMES,
  TRANSLATION_POSSESSIVE,
  translationFor,
  translationIsStale,
  type TranslatedText,
  type TranslationLanguage,
} from '@/lib/translations';
import { articleFrom, translatedArticleFrom } from '@/lib/export/from-panel';
import { lawLabelTr } from '@/lib/laws';
import { discardReason, subjectLabelTr, type Suggestion } from '@/lib/relevance';
import { summaryFor } from '@/lib/summaries';
import type { TargetDocument } from '@/lib/targeting';
import { LICENSE_LABELS_TR, SECTOR_LABELS_TR, TOPIC_LABELS_TR } from '@/lib/taxonomy';
import { SourceText } from './SourceText';
import { StylePicker } from './StylePicker';
import { RecipientPicker, chosenRecipients, type RecipientSelection } from './RecipientPicker';
import { usePanel } from './PanelContext';
import { DiscardDialog } from './DiscardDialog';
import { ExportDialog } from './ExportDialog';
import { useInbox } from './InboxContext';
import { RelevanceSuggestion } from './RelevanceSuggestion';

type Lens = GeneratedSummary['audience'];

const LENS_LABEL: Record<Lens, string> = {
  entrepreneur: 'Girişimci bakışı',
  investor: 'Yatırımcı bakışı',
  practice: 'Avukat notu',
};

/**
 * Reviewing one published change.
 *
 * Built in the order a lawyer actually works, which is not the order the
 * pipeline produces things:
 *
 *   1. What was published, and when we saw it.
 *   2. The flash bulletin - sixty words that answer "does this concern me".
 *   3. The text itself, with the passages the bulletin leaned on marked, so the
 *      answer to "where did that come from" is a glance rather than a search.
 *   4. Only then, a style to write it up in - chosen after they have decided it
 *      matters, and produced on request rather than eight at a time.
 *   5. Who it goes to, suggested and overridable.
 *   6. Approve, which covers both the text and that list.
 *
 * The earlier version dropped a finished summary in front of the lawyer and
 * asked them to trust it. This one shows its working first.
 *
 * Steps 5 and 6 depend on the package. On Solo there is no client list, so the
 * approval files the text in the firm's archive and the recipient column says
 * where sending lives instead of showing an empty picker. On Büro the approval
 * is confirmed in a dialog that restates what it covers - this text, these
 * people - because that sentence is the product's promise (CLAUDE.md red line
 * 2) and it should be read at the moment it is given.
 */
export function ReviewChange({ change }: { change: PublishedChange }) {
  const inbox = useInbox();
  // An approved draft opens on the words that were approved, not on the flash
  // bulletin it started from.
  const [initial] = useState(() => inbox.approvalOf(change));
  const [summary, setSummary] = useState<GeneratedSummary>(() =>
    initial && initial.style !== change.flash.style
      ? summaryFor(change, initial.style, change.suggestedAudience === 'none' ? 'practice' : change.suggestedAudience === 'entrepreneur' ? 'entrepreneur' : 'investor')
      : change.flash,
  );
  const [generating, setGenerating] = useState<string | null>(null);
  const [produced, setProduced] = useState<string[]>(() => (initial ? [...new Set(['flash', initial.style])] : ['flash']));
  const [body, setBody] = useState(initial?.body ?? change.flash.bodyTr);
  const [subject, setSubject] = useState(initial?.subject ?? change.flash.subjectTr);
  const [editing, setEditing] = useState(false);
  // English and German: the shared machine translation, the firm's own text once
  // saved, and when each language was last touched. Every plan reads them;
  // sending one to a client who reads it is Büro's.
  const [lang, setLang] = useState<'tr' | TranslationLanguage>('tr');
  const [translations, setTranslations] = useState<Record<TranslationLanguage, TranslatedText | null>>(() => ({
    en: translationFor(change.id, 'flash', 'en'),
    de: translationFor(change.id, 'flash', 'de'),
  }));
  const [editingForeign, setEditingForeign] = useState(false);
  const [trEditedAt, setTrEditedAt] = useState<number | null>(null);
  const [foreignEditedAt, setForeignEditedAt] = useState<Record<TranslationLanguage, number | null>>({ en: null, de: null });
  const [litQuote, setLitQuote] = useState<string | null>(null);
  const [showText, setShowText] = useState(true);

  // What targeting reads about this document: the same four fields the API's
  // fan-out reads from `document_tags`.
  const document = useMemo<TargetDocument>(
    () => ({
      audience: change.suggestedAudience,
      topics: change.topics,
      sectors: change.sectors,
      licenses: change.licenses,
    }),
    [change],
  );
  const practiceOnly = change.suggestedAudience === 'none';
  const [selection, setSelection] = useState<RecipientSelection>({ removed: new Set(), added: new Set() });
  const [confirming, setConfirming] = useState(false);
  const [discarding, setDiscarding] = useState(false);
  const [exporting, setExporting] = useState(false);
  // The suggestion this discard completed, asked right here rather than later.
  const [followUp, setFollowUp] = useState<Suggestion | null>(null);
  const panel = usePanel();
  const closed = inbox.closedOf(change);
  // Held by the inbox rather than here, so an approval outlives this screen: the
  // inbox tab, the weekly compilation and a return visit all see it.
  const approved = inbox.approvalOf(change);
  const demotedBy = inbox.demotedBy(change);
  const delivers = panel.allows('delivery') && !practiceOnly;

  // The lens the summary is written through. A document for both audiences is
  // summarised twice, once each way; the lawyer picks which to read and send.
  const [lens, setLens] = useState<Lens>(
    practiceOnly ? 'practice' : change.suggestedAudience === 'entrepreneur' ? 'entrepreneur' : 'investor',
  );
  const audience = lens;

  const chosen = useMemo(() => chosenRecipients(document, CLIENTS, selection), [document, selection]);
  const readersOf = (language: TranslationLanguage) => chosen.filter((c) => c.dil === language).length;
  const staleOf = (language: TranslationLanguage) =>
    translationIsStale({ trEditedAt, translationEditedAt: foreignEditedAt[language] });
  const readyOf = (language: TranslationLanguage) => {
    const text = translations[language];
    return text !== null && text.subject.trim().length > 0 && text.body.trim().length > 0;
  };
  // What approval waits for, for each language with readers on the list: a text
  // in it, reviewed after the last change to the Turkish. The API refuses the
  // same approval for the same reasons.
  const blocksOf = (language: TranslationLanguage) =>
    delivers && readersOf(language) > 0 && (!readyOf(language) || staleOf(language));
  const blocking = TRANSLATION_LANGUAGES.find(blocksOf) ?? null;
  const foreign = lang === 'tr' ? null : lang;

  /** The same style, read through the other audience's lens. */
  function switchLens(next: Lens) {
    if (next === lens) return;
    setLens(next);
    const rewritten = summaryFor(change, summary.style, next);
    setSummary(rewritten);
    setSubject(rewritten.subjectTr);
    setBody(rewritten.bodyTr);
    setEditing(false);
    resetTranslations(summary.style);
  }

  /** A new text in Turkish is a new text in every language: the firm's edits of the old one do not carry over. */
  function resetTranslations(style: string) {
    setTranslations({ en: translationFor(change.id, style, 'en'), de: translationFor(change.id, style, 'de') });
    setEditingForeign(false);
    setTrEditedAt(null);
    setForeignEditedAt({ en: null, de: null });
  }

  async function pickStyle(style: string) {
    if (style === summary.style) return;
    setGenerating(style);
    // Stands in for the model call. Kept visible rather than instant because a
    // summary that appears with no elapsed time reads as something that was
    // already sitting there, which is the impression this screen exists to undo.
    await new Promise((resolve) => setTimeout(resolve, style === 'flash' ? 220 : 1100));
    const next = summaryFor(change, style, audience);
    setSummary(next);
    setSubject(next.subjectTr);
    setBody(next.bodyTr);
    setProduced((prev) => (prev.includes(style) ? prev : [...prev, style]));
    setEditing(false);
    resetTranslations(style);
    setGenerating(null);
  }

  return (
    <div className="mx-auto max-w-[1220px]">
      <Link
        href="/panel"
        className="mb-5 inline-flex items-center gap-2 text-[13.5px] text-text-on-paper-muted transition-colors duration-200 hover:text-text-on-paper"
      >
        <svg width="14" height="14" viewBox="0 0 14 14" fill="none" aria-hidden>
          <path d="M8.5 3 4.5 7l4 4" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
        Yayımlananlar
      </Link>

      {inbox.watchedOf(change).length > 0 && (
        <p className="mb-4 rounded-xl border border-brass-500/35 bg-brass-400/[0.1] px-4 py-3 text-[13px] leading-[1.6] text-text-on-paper">
          <span className="font-semibold">Takip listenizde.</span>{' '}
          {inbox
            .watchedOf(change)
            .map((law) => `${lawLabelTr(law)} ${change.lawRefs.find((r) => r.number === law)?.relation === 'amends' ? 'değişiyor' : 'anılıyor'}`)
            .join('; ')}
          .{' '}
          <Link href="/panel/takip" className="underline underline-offset-4">
            Takip listesi
          </Link>
        </p>
      )}

      {demotedBy && (
        <p className="mb-4 rounded-xl border border-black/8 bg-paper-50 px-4 py-3 text-[13px] leading-[1.6] text-text-on-paper-muted">
          <span className="font-semibold text-text-on-paper">Düşük öncelik.</span> “{subjectLabelTr(demotedBy)}” kuralınız bu
          yayını geri plana aldı; bildirim e-postasında sayılmaz.{' '}
          <Link href="/panel/ayarlar#oncelik" className="text-text-on-paper underline underline-offset-4">
            Kuralı gör
          </Link>
        </p>
      )}

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)] lg:items-start">
        <div className="min-w-0 space-y-5">
          {/* ------------------------- 1. what was published ------------------- */}
          <section className="overflow-hidden rounded-card border border-black/8 bg-paper-50">
            <div aria-hidden className="seal-gradient h-[3px] w-full" />
            <div className="px-6 py-5">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
                <span className="cite text-text-on-paper-muted">{change.sourceNameTr}</span>
                <span aria-hidden className="h-[3px] w-[3px] rounded-full bg-black/20" />
                <span className="cite text-text-on-paper-muted">{change.officialRef}</span>
                <span aria-hidden className="h-[3px] w-[3px] rounded-full bg-black/20" />
                <span className="cite text-text-on-paper-muted">
                  {formatDateTr(change.publishedAt)} tarihinde yayımlandı
                </span>
                {change.urgency === 'critical' && (
                  <span className="cite ml-auto rounded-full bg-seal-500/10 px-2.5 py-0.5 font-medium text-seal-600">
                    kritik
                  </span>
                )}
              </div>

              <h2 className="display mt-3 text-[23px] leading-[1.26] text-text-on-paper">
                {change.title}
              </h2>

              {/* Provenance of the fetch itself. A firm asked "when did you see
                  this" should not have to ask us. */}
              <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-black/8 pt-4">
                <span className="cite text-text-on-paper-muted">
                  bize ulaştı: {formatDateTimeTr(change.observedAt)}
                </span>
                <a
                  href={change.sourceUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 text-[13px] text-seal-600 transition-opacity duration-200 hover:opacity-75"
                >
                  Kaynağında aç
                  <span aria-hidden>↗</span>
                </a>
                <span className="ml-auto flex flex-wrap gap-1.5">
                  {change.topics.map((topic) => (
                    <span
                      key={topic}
                      className="rounded-full border border-black/8 px-2.5 py-0.5 text-[12px] text-text-on-paper-muted"
                    >
                      {TOPIC_LABELS_TR[topic]}
                    </span>
                  ))}
                </span>
              </div>

              {/* Who the instrument itself says it is for. The line that makes the
                  recipient list checkable: a lawyer who reads "Ödeme kuruluşu"
                  here knows why the bank client is not on the list. */}
              {(change.licenses.length > 0 || change.sectors.length > 0 || practiceOnly) && (
                <div className="mt-3 flex flex-wrap items-center gap-2 rounded-xl bg-paper-100 px-3.5 py-2.5">
                  <span className="eyebrow text-text-on-paper-muted">Kime hitap ediyor</span>
                  {practiceOnly ? (
                    <span className="text-[13px] text-text-on-paper">
                      Müvekkillerinize değil, size: yargılama ve meslek pratiği.
                    </span>
                  ) : (
                    <>
                      {change.licenses.map((license) => (
                        <span
                          key={license}
                          className="rounded-full border border-seal-500/30 bg-seal-500/[0.06] px-2.5 py-0.5 text-[12px] text-text-on-paper"
                        >
                          {LICENSE_LABELS_TR[license]}
                        </span>
                      ))}
                      {change.sectors.map((sector) => (
                        <span key={sector} className="rounded-full bg-brass-400/15 px-2.5 py-0.5 text-[12px] text-text-on-paper">
                          {SECTOR_LABELS_TR[sector]}
                        </span>
                      ))}
                    </>
                  )}
                </div>
              )}
            </div>
          </section>

          {/* ------------------------- 2 + 4. the summary ---------------------- */}
          <section className="overflow-hidden rounded-card border border-black/8 bg-paper-50">
            <header className="flex flex-wrap items-center justify-between gap-3 border-b border-black/8 px-6 py-4">
              <div className="min-w-0">
                <p className="eyebrow text-seal-600">{summary.styleNameTr}</p>
                <p className="cite mt-1 text-text-on-paper-muted">
                  {summary.style === 'flash'
                    ? 'belge geldiğinde üretildi'
                    : `${formatDateTimeTr(summary.generatedAt)} · ${summary.model}`}
                  {' · '}
                  {LENS_LABEL[lens]}
                </p>
              </div>
              {change.suggestedAudience === 'both' && (
                <div className="flex gap-1 rounded-lg border border-black/8 bg-white p-1" role="radiogroup" aria-label="Özetin bakışı">
                  {(['entrepreneur', 'investor'] as const).map((key) => (
                    <button
                      key={key}
                      type="button"
                      role="radio"
                      aria-checked={lens === key}
                      onClick={() => switchLens(key)}
                      className={`rounded-md px-2.5 py-1 text-[12px] transition-colors duration-200 ${
                        lens === key ? 'bg-ink-900 text-text-on-ink' : 'text-text-on-paper-muted hover:text-text-on-paper'
                      }`}
                    >
                      {key === 'entrepreneur' ? 'Girişimci' : 'Yatırımcı'}
                    </button>
                  ))}
                </div>
              )}
              <div className="flex shrink-0 items-center gap-2">
                {/* Every plan reads a summary in three languages; the dot marks a
                    language its readers on the list are still waiting for. */}
                <div className="flex gap-1 rounded-lg border border-black/8 bg-white p-1" role="tablist" aria-label="Metnin dili">
                  {(['tr', ...TRANSLATION_LANGUAGES] as const).map((key) => (
                    <button
                      key={key}
                      type="button"
                      role="tab"
                      aria-selected={lang === key}
                      onClick={() => {
                        setLang(key);
                        setEditingForeign(false);
                      }}
                      className={`relative rounded-md px-2.5 py-1 text-[12px] transition-colors duration-200 ${
                        lang === key ? 'bg-ink-900 text-text-on-ink' : 'text-text-on-paper-muted hover:text-text-on-paper'
                      }`}
                    >
                      {key === 'tr' ? 'Türkçe' : TRANSLATION_NAMES[key]}
                      {key !== 'tr' && blocksOf(key) && (
                        <span aria-hidden className="absolute -right-1 -top-1 h-2 w-2 rounded-full bg-seal-500" />
                      )}
                    </button>
                  ))}
                </div>
                <button
                  type="button"
                  disabled={approved !== null}
                  title={approved ? 'Onaylanan metin değiştirilemez; onay bu metni kapsadı.' : undefined}
                  onClick={() => (foreign ? setEditingForeign((v) => !v) : setEditing((v) => !v))}
                  className="rounded-lg border border-black/12 px-3 py-1.5 text-[12.5px] text-text-on-paper transition-colors duration-200 hover:border-black/25 hover:bg-black/[0.03] disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-transparent"
                >
                  {(foreign ? editingForeign : editing) ? 'Düzenlemeyi bitir' : 'Düzenle'}
                </button>
              </div>
            </header>

            {delivers &&
              TRANSLATION_LANGUAGES.filter((language) => readersOf(language) > 0 && staleOf(language)).map((language) => (
                <div
                  key={language}
                  className="flex flex-wrap items-center gap-3 border-b border-brass-400/30 bg-brass-400/[0.08] px-6 py-3"
                  role="status"
                >
                  <p className="min-w-0 flex-1 text-[13px] leading-[1.55] text-text-on-paper">
                    Türkçe metni değiştirdiniz. {TRANSLATION_NAMES[language]} okuyan {readersOf(language)} alıcı için{' '}
                    {TRANSLATION_NAMES[language]} metni de gözden geçirip kaydedin — makine çevirisi özgün Türkçe özetten yapıldı.
                  </p>
                  {lang !== language && (
                    <button
                      type="button"
                      onClick={() => {
                        setLang(language);
                        setEditingForeign(true);
                      }}
                      className="shrink-0 text-[13px] font-semibold text-seal-600 underline underline-offset-4"
                    >
                      {TRANSLATION_NAMES[language]} metni aç
                    </button>
                  )}
                </div>
              ))}

            {foreign ? (
              <ForeignText
                language={foreign}
                text={translations[foreign]}
                editing={editingForeign}
                edited={foreignEditedAt[foreign] !== null}
                stale={staleOf(foreign)}
                ready={readyOf(foreign)}
                onChange={(text) => setTranslations((prev) => ({ ...prev, [foreign]: text }))}
                onWriteOwn={() => {
                  setTranslations((prev) => ({ ...prev, [foreign]: { subject: '', body: '' } }));
                  setEditingForeign(true);
                }}
                onSave={() => {
                  setForeignEditedAt((prev) => ({ ...prev, [foreign]: Date.now() }));
                  setEditingForeign(false);
                }}
              />
            ) : (
            <div className="px-6 py-5">
              <p className="eyebrow text-text-on-paper-muted">Konu</p>
              {editing ? (
                <input
                  value={subject}
                  onChange={(e) => {
                    setSubject(e.target.value);
                    setTrEditedAt(Date.now());
                  }}
                  className="mt-1.5 w-full rounded-lg border border-seal-500/30 bg-white px-3 py-2 text-[15.5px] font-semibold text-text-on-paper focus:border-seal-500/60 focus:outline-none"
                />
              ) : (
                <p className="mt-1.5 text-[16px] font-semibold leading-[1.4] text-text-on-paper">
                  {subject}
                </p>
              )}

              <div className="mt-5">
                {editing ? (
                  <textarea
                    value={body}
                    onChange={(e) => {
                      setBody(e.target.value);
                      setTrEditedAt(Date.now());
                    }}
                    rows={14}
                    className="w-full resize-y rounded-xl border border-seal-500/30 bg-white p-4 text-[15px] leading-[1.78] text-text-on-paper focus:border-seal-500/60 focus:outline-none"
                  />
                ) : (
                  <div className="whitespace-pre-line text-[15px] leading-[1.78] text-text-on-paper">
                    {body}
                  </div>
                )}
              </div>
            </div>
            )}

            {/* ----------------------- 3. why it says that -------------------- */}
            <div className="border-t border-black/8 bg-white/50 px-6 py-5">
              <div className="flex items-baseline justify-between gap-3">
                <h3 className="display text-[16px] text-text-on-paper">Bu özet neye dayanıyor</h3>
                <span className="cite text-text-on-paper-muted">
                  {summary.citations.length} pasaj · tamamı doğrulandı
                </span>
              </div>

              <ol className="mt-4 space-y-3.5">
                {summary.citations.map((citation, i) => (
                  <li
                    key={citation.quote}
                    onMouseEnter={() => setLitQuote(citation.quote)}
                    onMouseLeave={() => setLitQuote(null)}
                    className={`rounded-xl border p-4 transition-colors duration-200 ${
                      litQuote === citation.quote
                        ? 'border-seal-500/35 bg-seal-500/[0.05]'
                        : 'border-black/8 bg-paper-50'
                    }`}
                  >
                    <div className="flex items-start gap-3">
                      <span className="rail-number mt-1 shrink-0 text-text-on-paper-muted">
                        {String(i + 1).padStart(2, '0')}
                      </span>
                      <div className="min-w-0">
                        <p className="border-l-2 border-seal-500/40 pl-3 text-[13.5px] italic leading-[1.6] text-text-on-paper">
                          “{citation.quote}”
                        </p>
                        {/* The half that turns provenance into trust. */}
                        <p className="mt-2.5 text-[13px] leading-[1.65] text-text-on-paper-muted">
                          <span className="text-text-on-paper">Neden bu pasaj: </span>
                          {citation.reasonTr}
                        </p>
                      </div>
                      <span
                        className="cite ml-auto shrink-0 rounded-full bg-verdict-500/12 px-2 py-0.5 text-verdict-600"
                        title="Alıntı, kaynak metinle birebir karşılaştırıldı"
                      >
                        doğrulandı
                      </span>
                    </div>
                  </li>
                ))}
              </ol>

              <p className="mt-4 text-[12.5px] leading-[1.65] text-text-on-paper-muted">
                Her alıntı yayımlanan metinle birebir karşılaştırılır. Doğrulanamayan bir alıntı
                varsa özet üretilmez — düzeltilmez, size hiç gösterilmez.
              </p>
            </div>
          </section>

          {/* ------------------------ the text as published -------------------- */}
          <section className="overflow-hidden rounded-card border border-black/8 bg-paper-50">
            <button
              type="button"
              onClick={() => setShowText((v) => !v)}
              className="flex w-full items-center justify-between gap-3 px-6 py-4 text-left"
            >
              <div>
                <h3 className="display text-[16px] text-text-on-paper">
                  {change.bodySource === 'ocr'
                    ? 'Taranmış belgeden okunan metin'
                    : 'Yayımlandığı hâliyle tam metin'}
                </h3>
                <p className="cite mt-0.5 text-text-on-paper-muted">
                  özetin dayandığı pasajlar işaretli
                </p>
              </div>
              <span
                aria-hidden
                className={`shrink-0 text-text-on-paper-muted transition-transform duration-300 ${
                  showText ? 'rotate-180' : ''
                }`}
              >
                <svg width="14" height="14" viewBox="0 0 14 14" fill="none">
                  <path d="M3.5 5.5 7 9l3.5-3.5" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
              </span>
            </button>

            {showText && (
              <div className="border-t border-black/8 px-6 py-5">
                {/* Said before the text rather than after it. A lawyer who reads the
            passages first and learns afterwards that they are a transcription
            has already formed the judgement we needed to qualify. */}
        {change.bodySource === 'ocr' && (
          <div className="mx-6 mb-4 flex items-start gap-3 rounded-xl border border-brass-400/35 bg-brass-400/[0.07] px-4 py-3">
            <span aria-hidden className="mt-[1px] shrink-0 text-brass-500">⚠</span>
            <p className="text-[12.5px] leading-[1.65] text-text-on-paper">
              Kurum bu belgeyi <span className="font-semibold">metin olarak değil, taranmış
              görüntü olarak</span> yayımlamış. Aşağıdaki metin, o görüntünün bizim tarafımızdan
              makineyle okunmuş hâlidir; özetteki alıntılar da bu okumaya dayanır.{' '}
              <span className="text-text-on-paper-muted">
                Kurumun kendi cümlesini görmek için kaynaktaki PDF’e bakın — bağlantı yukarıda.
              </span>
            </p>
          </div>
        )}

        <SourceText
                  text={change.fullText}
                  citations={summary.citations}
                  activeQuote={litQuote}
                  onHoverCitation={setLitQuote}
                />
              </div>
            )}
          </section>

          {/* --------------------------- style picker -------------------------- */}
          {!approved && (
          <section className="rounded-card border border-black/8 bg-paper-50 p-6">
            <h3 className="display text-[17px] text-text-on-paper">Başka bir biçimde yaz</h3>
            <p className="mt-1.5 max-w-[62ch] text-[13px] leading-[1.65] text-text-on-paper-muted">
              Yukarıdaki flaş bülten belge gelir gelmez üretildi. Diğerleri seçtiğinizde üretilir —
              sekizini birden hazırlamak, yedisini kimse okumadan üretmek olurdu.
            </p>

            <div className="mt-5">
              <StylePicker
                activeStyle={summary.style}
                generating={generating}
                generatedStyles={produced}
                onPick={pickStyle}
              />
            </div>
          </section>
          )}
        </div>

        {/* ------------------------------ right rail ------------------------- */}
        <aside className="space-y-5 lg:sticky lg:top-[88px]">
          {/* A closed publication has no list to check: the rail says what was decided. */}
          {closed ? null : practiceOnly ? (
            <section className="rounded-card border border-black/8 bg-paper-50 p-5">
              <p className="eyebrow text-text-on-paper-muted">Avukat notu · müvekkile gitmez</p>
              <p className="mt-3 text-[13.5px] leading-[1.65] text-text-on-paper">
                Bu yayın hiçbir müvekkil segmentini değil, sizin pratiğinizi ilgilendiriyor: özet size
                göre yazıldı ve kimseye gönderilmez.
              </p>
              <p className="mt-2 text-[12.5px] leading-[1.65] text-text-on-paper-muted">
                Onay, notu arşivinize alır. Yürürlük tarihi ve süreler uyum takviminize düşer.
              </p>
            </section>
          ) : delivers ? (
            <RecipientPicker
              document={document}
              clients={CLIENTS}
              selection={selection}
              onChange={setSelection}
              limit={panel.plan.clientLimit}
            />
          ) : (
            <section className="rounded-card border border-dashed border-black/15 bg-paper-50 p-5">
              <p className="eyebrow flex items-center gap-2 text-text-on-paper-muted">
                <svg width="10" height="11" viewBox="0 0 9 10" fill="none" aria-hidden>
                  <rect x="1" y="4.2" width="7" height="5" rx="1" stroke="currentColor" strokeWidth="1.1" />
                  <path d="M2.6 4.2V3a1.9 1.9 0 0 1 3.8 0v1.2" stroke="currentColor" strokeWidth="1.1" />
                </svg>
                Alıcılar · Büro paketinde
              </p>
              <p className="mt-3 text-[13.5px] leading-[1.65] text-text-on-paper">
                Bu değişikliği hangi müvekkillerinizin ilgilendirdiğini sistem önerir ve onayınızla
                büronuzun kendi posta kutusundan (Gmail ya da Outlook) onlara gönderir.
              </p>
              <p className="mt-2 text-[12.5px] leading-[1.65] text-text-on-paper-muted">
                Solo’da özetin tamamı sizde: düzenler, onaylar, arşivlersiniz. Müvekkile gönderim
                Büro paketindedir.
              </p>
              <button
                type="button"
                onClick={() => panel.openUpgrade('delivery')}
                className="mt-4 w-full rounded-full border border-black/15 px-4 py-2.5 text-[13px] font-semibold text-text-on-paper transition-colors hover:border-black/30 hover:bg-black/[0.03]"
              >
                Müvekkile gönderimi incele
              </button>
            </section>
          )}

          {closed ? (
            <>
              <section className="rounded-card border border-black/10 bg-paper-50 p-5" role="status">
                <p className="eyebrow text-text-on-paper-muted">Kapatıldı</p>
                <p className="mt-2 text-[14px] font-semibold leading-[1.45] text-text-on-paper">
                  {discardReason(closed.reason).labelTr}
                </p>
                {closed.note && <p className="mt-1.5 text-[13px] leading-[1.6] text-text-on-paper-muted">“{closed.note}”</p>}
                <p className="mt-3 text-[12.5px] leading-[1.6] text-text-on-paper-muted">
                  {discardReason(closed.reason).teaches
                    ? 'Kutunuz bunu not etti. Bir örüntü çıkarsa size soracak; kendiliğinden hiçbir şeyi geri plana almaz.'
                    : closed.reason === 'ozet_hatali'
                      ? 'Özet ekibimize iletildi. Bu seçim kutunuzun sıralamasını değiştirmez.'
                      : 'Kaydedildi. Bu seçim kutunuzun sıralamasını değiştirmez.'}
                </p>
                <Link
                  href="/panel"
                  className="mt-4 inline-flex text-[13px] font-semibold text-seal-600 underline underline-offset-4"
                >
                  Sıradaki yayına dön
                </Link>
              </section>
              {followUp && <RelevanceSuggestion suggestion={followUp} tone="rail" />}
            </>
          ) : approved ? (
            <section className="rounded-card border border-verdict-500/30 bg-verdict-500/[0.05] p-5" role="status">
              <p className="eyebrow text-verdict-600">Onaylandı</p>
              <p className="mt-2 text-[14px] font-semibold leading-[1.45] text-text-on-paper">
                {!delivers
                  ? 'Taslak onaylandı ve arşive alındı.'
                  : approved.queued
                    ? `${approved.recipients ?? chosen.length} müvekkile gönderim kuyruğa alındı.`
                    : `${approved.recipients ?? chosen.length} müvekkile gönderim, posta kutusu bağlanınca başlayacak.`}
              </p>
              <p className="cite mt-1.5 text-text-on-paper-muted">
                {formatDateTimeTr(approved.at)} · {approved.styleNameTr}
              </p>
              {/* The firm's website is where many of these end up: the approved
                  words, ready to paste, edited there as the firm already does. */}
              <button
                type="button"
                onClick={() => setExporting(true)}
                className="mt-4 flex w-full items-center justify-center gap-2 rounded-full bg-ink-900 px-4 py-2.5 text-[13px] font-semibold text-text-on-ink transition-colors hover:bg-ink-800"
              >
                Web sitesi için dışa aktar
              </button>
              {delivers && !approved.queued && (
                <button
                  type="button"
                  onClick={panel.openMailbox}
                  className="mt-3 text-[13px] font-semibold text-seal-600 underline underline-offset-4"
                >
                  Posta kutusunu bağla
                </button>
              )}
              <p className="mt-3 text-[12px] leading-[1.6] text-text-on-paper-muted">
                Onay hem bu metni hem listeyi kapsar. Listede değişiklik olursa gönderim durur ve
                yeniden onayınız istenir.
              </p>
            </section>
          ) : (
            <section className="rounded-card border border-seal-500/25 bg-white p-5">
              {delivers && !panel.mailbox && (
                <div className="mb-4 rounded-xl border border-brass-400/35 bg-brass-400/[0.07] px-3.5 py-3 text-[12.5px] leading-[1.6] text-text-on-paper">
                  Posta kutunuz bağlı değil. Onaylarsanız ileti kuyrukta bekler, hesap bağlandığında
                  çıkar.{' '}
                  <button type="button" onClick={panel.openMailbox} className="font-semibold text-seal-600 underline underline-offset-4">
                    Şimdi bağla
                  </button>
                </div>
              )}

              <p className="text-[13px] leading-[1.65] text-text-on-paper-muted">
                {delivers ? (
                  <>
                    Onayınız <span className="text-text-on-paper">hem metni hem listeyi</span> kapsar.
                    Onaydan sonra listeye biri eklenirse gönderim durur ve yeniden onayınız istenir.
                  </>
                ) : (
                  <>
                    Onay, metni bu hâliyle büronuzun arşivine alır; kim, ne zaman onayladı kayda geçer.
                  </>
                )}
              </p>

              <button
                type="button"
                disabled={(delivers && chosen.length === 0) || generating !== null || blocking !== null}
                onClick={() =>
                  delivers
                    ? setConfirming(true)
                    : inbox.approve(change, {
                        at: new Date().toISOString(),
                        subject,
                        body,
                        style: summary.style,
                        styleNameTr: summary.styleNameTr,
                        recipients: 0,
                        queued: false,
                      })
                }
                className="seal-gradient glass-sweep mt-4 flex w-full items-center justify-center rounded-full px-5 py-3.5 text-[14.5px] font-semibold text-white transition-all duration-300 hover:-translate-y-0.5 hover:shadow-[0_14px_38px_-14px_rgba(246,27,49,0.65)] disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:translate-y-0 disabled:hover:shadow-none"
              >
                <span className="relative z-10">
                  {!delivers
                    ? 'Onayla ve arşive al'
                    : chosen.length === 0
                      ? 'Alıcı seçilmedi'
                      : blocking
                        ? !readyOf(blocking)
                          ? `${TRANSLATION_NAMES[blocking]} metin bekleniyor`
                          : `Önce ${TRANSLATION_NAMES[blocking]} metni gözden geçirin`
                        : `Onayla ve ${chosen.length} müvekkile gönder`}
                </span>
              </button>

              <p className="cite mt-2.5 text-center text-text-on-paper-muted">
                {summary.styleNameTr} · {LENS_LABEL[lens]}
                {delivers
                  ? TRANSLATION_LANGUAGES.filter((language) => readersOf(language) > 0)
                      .map((language) => ` · ${readersOf(language)} alıcıya ${TRANSLATION_NAMES[language]}`)
                      .join('')
                  : ''}
              </p>

              <div className="mt-3 flex gap-2">
                <button
                  type="button"
                  className="flex-1 rounded-full border border-black/12 px-4 py-2.5 text-[13px] text-text-on-paper transition-colors duration-200 hover:border-black/25 hover:bg-black/[0.03]"
                >
                  Sakla
                </button>
                <button
                  type="button"
                  onClick={() => setDiscarding(true)}
                  className="flex-1 rounded-full border border-black/12 px-4 py-2.5 text-[13px] text-text-on-paper-muted transition-colors duration-200 hover:border-seal-500/40 hover:text-seal-600"
                >
                  İlgilendirmiyor
                </button>
              </div>
            </section>
          )}
        </aside>

        {exporting && approved && (
          <ExportDialog
            turkish={articleFrom(change, { subject: approved.subject, body: approved.body })}
            translations={{
              en: translatedArticleFrom(change, approved.style, 'en'),
              de: translatedArticleFrom(change, approved.style, 'de'),
            }}
            accent={panel.delivery.brandColor}
            onClose={() => setExporting(false)}
          />
        )}

        {discarding && (
          <DiscardDialog
            onClose={() => setDiscarding(false)}
            onDiscard={(reason, note) => {
              setFollowUp(inbox.discard(change, reason, note));
              setDiscarding(false);
            }}
          />
        )}

        {confirming && (
          <Dialog
            open
            onClose={() => setConfirming(false)}
            size="md"
            eyebrow="Onay"
            title={`Bu metni ${chosen.length} müvekkile göndermeyi onaylıyorsunuz`}
            description="Onayınız iki şeyi birlikte kapsar: aşağıdaki metin ve aşağıdaki alıcı listesi. Liste onaydan sonra değişirse gönderim kendiliğinden durur ve yeniden onayınız istenir."
            footer={
              <>
                <DialogButton variant="quiet" onClick={() => setConfirming(false)}>
                  Geri dön
                </DialogButton>
                <DialogButton
                  variant="primary"
                  onClick={() => {
                    inbox.approve(change, {
                      at: new Date().toISOString(),
                      subject,
                      body,
                      style: summary.style,
                      styleNameTr: summary.styleNameTr,
                      recipients: chosen.length,
                      queued: panel.mailbox !== null,
                    });
                    setConfirming(false);
                  }}
                >
                  Onaylıyorum
                </DialogButton>
              </>
            }
          >
            <div className="rounded-xl border border-black/8 bg-white p-4">
              <p className="eyebrow text-text-on-paper-muted">Konu</p>
              <p className="mt-1 text-[14px] font-semibold leading-[1.45] text-text-on-paper">{subject}</p>
              <p className="cite mt-2 text-text-on-paper-muted">
                {summary.styleNameTr} · {body.split(/\s+/).filter(Boolean).length} kelime
              </p>
              {TRANSLATION_LANGUAGES.map((language) => {
                const text = translations[language];
                if (readersOf(language) === 0 || !text) return null;
                return (
                  <div key={language} className="mt-3 border-t border-black/6 pt-3" lang={language}>
                    <p className="eyebrow text-text-on-paper-muted" lang="tr">
                      {TRANSLATION_NAMES[language]} · {readersOf(language)} alıcı
                    </p>
                    <p className="mt-1 text-[14px] font-semibold leading-[1.45] text-text-on-paper">{text.subject}</p>
                    <p className="cite mt-1 text-text-on-paper-muted" lang="tr">
                      Onayınız {TRANSLATION_NAMES[language]} metni de kapsar; {TRANSLATION_NAMES[language]} okuyan
                      müvekkillere bu metin gider.
                    </p>
                  </div>
                );
              })}
            </div>
            <div className="mt-3 rounded-xl border border-black/8 bg-white p-4">
              <p className="eyebrow text-text-on-paper-muted">Alıcılar · {chosen.length}</p>
              <ul className="mt-2 max-h-[180px] space-y-1 overflow-y-auto">
                {chosen.map((client) => (
                  <li key={client.id} className="cite text-text-on-paper">
                    {client.email}
                  </li>
                ))}
              </ul>
            </div>
            <p className="mt-3 text-[12.5px] leading-[1.6] text-text-on-paper-muted">
              {panel.mailbox
                ? `İletiler ${panel.mailbox.email} adresinden çıkar. Her iletide abonelikten çıkma bağlantısı bulunur.`
                : 'Posta kutunuz bağlı değil: iletiler kuyrukta bekler ve hesap bağlandığında çıkar.'}
            </p>
          </Dialog>
        )}
      </div>
    </div>
  );
}

/**
 * A summary in English or German: the machine translation of the machine's
 * Turkish, or the firm's own text once saved. Any plan reads it here; a client
 * who reads the language receives it only on Büro and Partner, after approval.
 */
function ForeignText({
  language,
  text,
  editing,
  edited,
  stale,
  ready,
  onChange,
  onWriteOwn,
  onSave,
}: {
  language: TranslationLanguage;
  text: TranslatedText | null;
  editing: boolean;
  edited: boolean;
  stale: boolean;
  ready: boolean;
  onChange: (text: TranslatedText) => void;
  onWriteOwn: () => void;
  onSave: () => void;
}) {
  const name = TRANSLATION_NAMES[language];
  if (!text) {
    return (
      <div className="px-6 py-5">
        <div className="rounded-xl border border-dashed border-black/15 bg-white px-5 py-8 text-center">
          <p className="text-[14px] font-medium text-text-on-paper">Bu biçimin {TRANSLATION_POSSESSIVE[language]} hazırlanıyor</p>
          <p className="mx-auto mt-1.5 max-w-[52ch] text-[12.5px] leading-[1.6] text-text-on-paper-muted">
            Çeviri, özgün Türkçe özetten yapılır ve tarihler ile sayılar karşılaştırılmadan gösterilmez. İsterseniz {name} metni
            kendiniz de yazabilirsiniz.
          </p>
          <button
            type="button"
            onClick={onWriteOwn}
            className="mt-4 rounded-full border border-black/12 px-4 py-2 text-[13px] text-text-on-paper hover:border-black/25"
          >
            {name} metni kendim yazacağım
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="px-6 py-5" lang={language}>
      <p className="eyebrow text-text-on-paper-muted">{SUBJECT_LABEL[language]}</p>
      {editing ? (
        <input
          value={text.subject}
          onChange={(e) => onChange({ ...text, subject: e.target.value })}
          className="mt-1.5 w-full rounded-lg border border-seal-500/30 bg-white px-3 py-2 text-[15.5px] font-semibold text-text-on-paper focus:border-seal-500/60 focus:outline-none"
        />
      ) : (
        <p className="mt-1.5 text-[16px] font-semibold leading-[1.4] text-text-on-paper">{text.subject}</p>
      )}
      <div className="mt-5">
        {editing ? (
          <textarea
            value={text.body}
            onChange={(e) => onChange({ ...text, body: e.target.value })}
            rows={12}
            className="w-full resize-y rounded-xl border border-seal-500/30 bg-white p-4 text-[15px] leading-[1.78] text-text-on-paper focus:border-seal-500/60 focus:outline-none"
          />
        ) : (
          <div className="whitespace-pre-line text-[15px] leading-[1.78] text-text-on-paper">{text.body}</div>
        )}
      </div>
      <div className="mt-4 flex flex-wrap items-center justify-between gap-3" lang="tr">
        <p className="cite text-text-on-paper-muted">
          {edited ? `sizin ${name} metniniz · kaydedildi` : 'makine çevirisi · tarih ve sayılar Türkçe metinle karşılaştırıldı'}
        </p>
        <button
          type="button"
          disabled={!ready}
          onClick={onSave}
          className={`rounded-full px-4 py-2 text-[13px] font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${
            stale ? 'bg-ink-900 text-text-on-ink' : 'border border-black/12 text-text-on-paper hover:border-black/25'
          }`}
        >
          {stale ? `İnceledim, ${name} metni kaydet` : `${name} metni kaydet`}
        </button>
      </div>
    </div>
  );
}
