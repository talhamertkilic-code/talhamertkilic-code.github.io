import { Section, SectionHead } from './Section';
import { Rich } from './Rich';
import { Reveal } from '@/components/ui/Reveal';
import type { SiteCopy } from '@/lib/copy';

/**
 * The pipeline, in four steps, on paper.
 *
 * Light ground here for a reason beyond variety: this is the section a
 * prospect reads closely, and a long explanatory passage is easier on paper
 * than on black. The switch also breaks a dark page into chapters.
 *
 * Step four is the one that sells. Everything before it is machinery; the
 * product's actual promise is that nothing leaves the building without a
 * lawyer's name on it.
 */

/** The last step is the one that sells, and the only one marked. */
const ACCENT_STEP = 3;

export function HowItWorks({ copy }: { copy: SiteCopy }) {
  return (
    <Section id="nasil" tone="paper">
      <SectionHead
        index={3}
        tone="paper"
        eyebrow={copy.how.eyebrow}
        title={<Rich text={copy.how.title} />}
        lede={copy.how.lede}
      />

      <div className="mt-16 grid grid-cols-1 gap-px overflow-hidden rounded-card border border-black/8 bg-black/8 sm:grid-cols-2 lg:grid-cols-4">
        {copy.how.steps.map((step, i) => (
          <Reveal key={step.title} delay={i * 110} variant="print">
            <article
              className={`group relative flex h-full flex-col bg-paper-50 p-7 transition-colors duration-500 hover:bg-white ${
                i === ACCENT_STEP ? 'ring-1 ring-inset ring-seal-500/25' : ''
              }`}
            >
              <div className="flex items-center gap-3">
                <span
                  className={`rail-number ${i === ACCENT_STEP ? 'text-seal-600' : 'text-text-on-paper-muted'}`}
                >
                  {String(i + 1).padStart(2, '0')}
                </span>
                <span
                  aria-hidden
                  className={`h-px flex-1 origin-left transition-transform duration-700 group-hover:scale-x-100 ${
                    i === ACCENT_STEP ? 'bg-seal-500/40 scale-x-100' : 'bg-black/12 scale-x-75'
                  }`}
                />
              </div>

              <h3 className="display mt-5 text-[22px] leading-[1.2] text-text-on-paper">
                {step.title}
              </h3>
              <p className="mt-3 flex-1 text-[14.5px] leading-[1.7] text-text-on-paper-muted">
                {step.body}
              </p>

              <p
                className={`cite mt-6 border-t pt-4 ${
                  i === ACCENT_STEP
                    ? 'border-seal-500/20 text-seal-600'
                    : 'border-black/8 text-text-on-paper-muted'
                }`}
              >
                {step.detail}
              </p>
            </article>
          </Reveal>
        ))}
      </div>
    </Section>
  );
}
