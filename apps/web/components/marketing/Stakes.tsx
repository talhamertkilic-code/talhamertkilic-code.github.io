import { Section, SectionHead } from './Section';
import { Rich } from './Rich';
import { Reveal } from '@/components/ui/Reveal';
import type { SiteCopy } from '@/lib/copy';

/**
 * Why this is worth paying for, without inventing a statistic.
 *
 * There is no survey behind "firms miss 40% of changes" and putting one on the
 * page would be the kind of claim a lawyer checks. What is true and quite
 * enough: the Gazette publishes every weekday, nobody reads all of it, and the
 * cost of the one you missed is paid in front of a client.
 *
 * The cards sit at three different heights on purpose. A tidy row of three
 * reads as a template; an offset row reads as a composition, and the eye moves
 * through it in order.
 */

/** The cards sit at three heights; the words are in lib/copy. */
const OFFSETS = ['lg:mt-0', 'lg:mt-14', 'lg:mt-28'];

export function Stakes({ copy }: { copy: SiteCopy }) {
  return (
    <Section id="neden" tone="ink" className="border-t border-white/6">
      <div className="grid grid-cols-1 gap-14 lg:grid-cols-[minmax(0,0.92fr)_minmax(0,1.08fr)] lg:gap-16">
        <div className="lg:sticky lg:top-28 lg:self-start">
          <SectionHead
            index={2}
            eyebrow={copy.stakes.eyebrow}
            title={<Rich text={copy.stakes.title} />}
            lede={copy.stakes.lede}
          />
        </div>

        <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-1">
          {copy.stakes.costs.map((cost, i) => (
            <Reveal key={cost.title} delay={i * 120} className={OFFSETS[i] ?? ''}>
              <article className="edge-lit group relative h-full overflow-hidden rounded-card border border-white/8 bg-ink-850/60 p-6 transition-all duration-500 hover:border-white/16 hover:bg-ink-800/80 sm:p-7 lg:max-w-[440px]">
                <span className="rail-number text-seal-500/70">{String(i + 1).padStart(2, '0')}</span>
                <h3 className="display mt-4 text-[21px] leading-[1.22] text-text-on-ink">
                  {cost.title}
                </h3>
                <p className="mt-3 text-[14.5px] leading-[1.7] text-text-on-ink-muted">
                  {cost.body}
                </p>
              </article>
            </Reveal>
          ))}
        </div>
      </div>
    </Section>
  );
}
