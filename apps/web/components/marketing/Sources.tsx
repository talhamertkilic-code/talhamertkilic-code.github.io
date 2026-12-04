import { Section, SectionHead } from './Section';
import { Rich } from './Rich';
import { Reveal } from '@/components/ui/Reveal';
import { LIVE_SOURCE_COUNT, SOURCES, SOURCES_UPDATED_AT, VIA_GAZETTE_COUNT } from '@/lib/product';
import { formatOffWindow, formatSchedule, offWindowSummary } from '@/lib/copy/schedule';
import { LOCALE_TAG, type Locale } from '@/lib/i18n';
import type { SiteCopy } from '@/lib/copy';

/**
 * Which institutions we read, when, and what we do not read yet.
 *
 * Every line here comes from the running catalogue (`catalogue.generated.ts`,
 * written from the `sources` table): the windows are the windows the scheduler
 * opens, the rhythm is its polling interval. The earlier version was typed by
 * hand and said "2'si bugün canlı" for days after nineteen were live - an
 * understatement is still a claim a careful buyer cannot check, and a lawyer is
 * a careful buyer.
 *
 * The two tiers below the grid are said at the same size as the rest: the
 * institutions we follow only through the Gazette, and the ones we do not read
 * at all, each with the reason.
 */
export function Sources({ copy, locale }: { copy: SiteCopy; locale: Locale }) {
  const live = SOURCES.filter((s) => s.state === 'live');
  const viaGazette = SOURCES.filter((s) => s.state === 'via_gazette');
  const pending = SOURCES.filter((s) => s.state === 'pending');

  return (
    <Section id="kaynaklar" tone="ink" className="border-t border-white/6">
      <div className="grid grid-cols-1 gap-8 lg:grid-cols-[minmax(0,1fr)_minmax(0,0.8fr)] lg:items-end lg:gap-16">
        <SectionHead
          index={5}
          eyebrow={copy.sources.eyebrow}
          title={<Rich text={copy.sources.title(LIVE_SOURCE_COUNT)} />}
          lede={copy.sources.lede(LIVE_SOURCE_COUNT, VIA_GAZETTE_COUNT)}
        />

        {/* What this section is, in the words a firm searches with. Said once,
            where it is also true: the list below is the answer to it. */}
        <p className="sr-only">{copy.sources.summary(LIVE_SOURCE_COUNT)}</p>

        <Reveal delay={120}>
          <p className="flex items-start gap-3 rounded-card border border-white/8 bg-ink-850/50 p-5 text-[13.5px] leading-[1.7] text-text-on-ink-muted">
            <span aria-hidden className="mt-0.5 text-seal-500">⚖</span>
            <span>
              <Rich text={copy.sources.note} />
            </span>
          </p>
        </Reveal>
      </div>

      {/* ------------------------------- live -------------------------------- */}
      <div className="mt-14 flex items-center justify-between gap-4">
        <p className="eyebrow text-text-on-ink-muted">{copy.sources.live}</p>
        <p className="cite text-text-on-ink-muted">{copy.sources.catalogue(formatDay(SOURCES_UPDATED_AT, locale))}</p>
      </div>

      <ul className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {live.map((source, i) => (
          <li key={source.key} className={source.key === 'resmi-gazete' ? 'sm:col-span-2 lg:col-span-3' : undefined}>
            <Reveal delay={Math.min(i, 8) * 45} className="h-full">
              <article
                className={`glass-sweep flex h-full flex-col rounded-card border p-5 transition-colors duration-500 ${
                  source.key === 'resmi-gazete'
                    ? 'border-seal-500/35 bg-gradient-to-br from-seal-900/30 to-ink-850/70 hover:border-seal-500/55'
                    : 'border-white/8 bg-ink-850/60 hover:border-white/18'
                }`}
              >
                <div className="flex items-center gap-2.5">
                  <span className="relative flex h-1.5 w-1.5 shrink-0">
                    <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-seal-400 opacity-60" />
                    <span className="relative inline-flex h-1.5 w-1.5 rounded-full bg-seal-500" />
                  </span>
                  <h3 className="text-[15px] font-semibold leading-snug text-text-on-ink">
                    {copy.sources.names[source.key] ?? source.nameTr}
                  </h3>
                </div>
                <p className="mt-2 flex-1 text-[13px] leading-[1.6] text-text-on-ink-muted">
                  {copy.sources.coverage[source.key]?.coverage ?? source.coverageTr}
                </p>
                <p className="cite mt-4 border-t border-white/8 pt-3 text-[11.5px] leading-[1.6] text-text-on-ink-muted">
                  {formatSchedule(source, copy.schedule)}
                  {source.key === 'resmi-gazete' && (
                    <>
                      <br />
                      {formatOffWindow(source, copy.schedule)} · {copy.sources.gazetteExtra}
                    </>
                  )}
                </p>
              </article>
            </Reveal>
          </li>
        ))}
      </ul>

      {/* ------------------------ via the Gazette, and not yet ------------------------ */}
      <div className="mt-12 grid grid-cols-1 gap-8 lg:grid-cols-2">
        <Reveal>
          <div>
            <p className="eyebrow mb-4 text-text-on-ink-muted">{copy.sources.viaGazette}</p>
            <ul className="space-y-3">
              {viaGazette.map((source) => (
                <li key={source.key} className="rounded-card border border-white/8 bg-ink-850/40 p-4">
                  <p className="text-[14px] font-semibold text-text-on-ink">
                    {copy.sources.names[source.key] ?? source.nameTr}
                  </p>
                  <p className="mt-1 text-[13px] leading-[1.6] text-text-on-ink-muted">
                    {copy.sources.coverage[source.key]?.coverage}. {copy.sources.coverage[source.key]?.note}
                  </p>
                </li>
              ))}
            </ul>
          </div>
        </Reveal>

        <Reveal delay={90}>
          <div>
            <p className="eyebrow mb-4 text-text-on-ink-muted">{copy.sources.pending}</p>
            <ul className="space-y-3">
              {pending.map((source) => (
                <li key={source.key} className="rounded-card border border-dashed border-white/10 p-4">
                  <p className="text-[14px] font-semibold text-text-on-ink">
                    {copy.sources.names[source.key] ?? source.nameTr}
                  </p>
                  <p className="mt-1 text-[13px] leading-[1.6] text-text-on-ink-muted">
                    {copy.sources.coverage[source.key]?.note}
                  </p>
                </li>
              ))}
            </ul>
          </div>
        </Reveal>
      </div>

      <Reveal>
        <p className="mt-8 text-[12.5px] leading-[1.7] text-text-on-ink-muted">
          {offWindowSummary(live, copy)}
        </p>
      </Reveal>
    </Section>
  );
}

function formatDay(iso: string, locale: Locale): string {
  return new Intl.DateTimeFormat(LOCALE_TAG[locale], {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  }).format(new Date(`${iso}T12:00:00Z`));
}
