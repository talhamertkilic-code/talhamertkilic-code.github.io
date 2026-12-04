import { Rich } from './Rich';
import { Reveal } from '@/components/ui/Reveal';
import { Logo } from '@/components/ui/Logo';
import { SiteFooter } from '@/components/site/SiteFooter';
import { CONTACT, TRIAL } from '@/lib/product';
import type { Locale } from '@/lib/i18n';
import { localePath } from '@/lib/i18n';
import type { SiteCopy } from '@/lib/copy';

/**
 * The last ask, then the footer every public page shares.
 *
 * The closing block is the only place on the page where the mark is shown large.
 * Holding it back until here means it lands as a signature rather than as
 * decoration, which is how a seal is meant to work.
 */
export function Closing({ copy, locale }: { copy: SiteCopy; locale: Locale }) {
  return (
    <>
      <section className="grain relative isolate overflow-hidden border-t border-white/6 bg-ink-950 py-28 sm:py-36">
        <div
          aria-hidden
          className="pointer-events-none absolute left-1/2 top-1/2 -z-10 h-[560px] w-[860px] -translate-x-1/2 -translate-y-1/2 opacity-[0.16] blur-[120px]"
          style={{ background: 'radial-gradient(ellipse, #F61B31 0%, #AD0A1A 45%, transparent 72%)' }}
        />
        <div aria-hidden className="ruled pointer-events-none absolute inset-0 -z-10 text-white opacity-40" />

        <div className="mx-auto max-w-[1240px] px-5 text-center sm:px-8">
          <Reveal>
            <div className="anim-drift mx-auto mb-10 w-fit">
              <Logo variant="mark" className="h-[62px] w-auto" />
            </div>
          </Reveal>

          <Reveal delay={100}>
            <h2 className="display mx-auto max-w-[18ch] text-[clamp(2.2rem,5.2vw,3.8rem)] text-text-on-ink">
              <Rich text={copy.closing.title} />
            </h2>
          </Reveal>

          <Reveal delay={190}>
            <p className="mx-auto mt-6 max-w-[52ch] text-[16.5px] leading-[1.72] text-text-on-ink-muted">
              {copy.closing.text(TRIAL.days)}
            </p>
          </Reveal>

          <Reveal delay={280}>
            <div className="mt-10 flex flex-wrap items-center justify-center gap-3">
              <a
                href={`${localePath(locale)}#fiyat`}
                className="glass-sweep group relative inline-flex items-center gap-2.5 rounded-full bg-white px-7 py-4 text-[15px] font-semibold text-ink-900 transition-all duration-300 hover:-translate-y-0.5 hover:shadow-[0_18px_50px_-14px_rgba(246,27,49,0.6)]"
              >
                <span className="relative z-10">{copy.closing.cta(TRIAL.days)}</span>
                <svg
                  className="relative z-10 transition-transform duration-300 group-hover:translate-x-1"
                  width="15" height="15" viewBox="0 0 15 15" fill="none" aria-hidden
                >
                  <path d="M3 7.5h9m0 0L8.5 4m3.5 3.5L8.5 11" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
              </a>
              <a
                href={`mailto:${CONTACT.email}?subject=${encodeURIComponent(copy.closing.mailSubject)}`}
                className="inline-flex items-center rounded-full border border-white/14 px-7 py-4 text-[15px] text-text-on-ink transition-all duration-300 hover:border-white/30 hover:bg-white/[0.04]"
              >
                {copy.closing.write}
              </a>
            </div>
          </Reveal>
        </div>
      </section>

      <SiteFooter copy={copy} locale={locale} />
    </>
  );
}
