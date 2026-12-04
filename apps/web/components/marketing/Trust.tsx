import { Section, SectionHead } from './Section';
import { Rich } from './Rich';
import { Reveal } from '@/components/ui/Reveal';
import type { SiteCopy } from '@/lib/copy';

/**
 * The guarantees, stated as rules rather than as adjectives.
 *
 * "Güvenli" and "KVKK uyumlu" are what every competitor writes. What a lawyer
 * can actually evaluate is a rule: nothing sends without approval, approval
 * covers the recipient list, no client data reaches the model. Each of these is
 * enforced in the database rather than in a policy document, which is the part
 * worth saying.
 */

export function Trust({ copy }: { copy: SiteCopy }) {
  return (
    <Section id="guven" tone="paper">
      <div className="grid grid-cols-1 gap-14 lg:grid-cols-[minmax(0,0.85fr)_minmax(0,1.15fr)] lg:gap-20">
        <div className="lg:sticky lg:top-28 lg:self-start">
          <SectionHead
            index={7}
            tone="paper"
            eyebrow={copy.trust.eyebrow}
            title={<Rich text={copy.trust.title} />}
            lede={copy.trust.lede}
          />

          <Reveal delay={220}>
            <a
              href="/bot"
              className="mt-8 inline-flex items-center gap-2 border-b border-seal-500/40 pb-0.5 text-[14px] text-text-on-paper transition-colors duration-300 hover:border-seal-500"
            >
              {copy.trust.botLink}
              <span aria-hidden>→</span>
            </a>
          </Reveal>
        </div>

        <div className="grid grid-cols-1 gap-px overflow-hidden rounded-card border border-black/8 bg-black/8 sm:grid-cols-2">
          {copy.trust.rules.map((rule, i) => (
            <Reveal
              key={rule.title}
              delay={i * 80}
              // An odd count in two columns leaves a grey hole beside the last
              // card; the last one takes the whole row instead.
              className={i === copy.trust.rules.length - 1 && copy.trust.rules.length % 2 === 1 ? 'sm:col-span-2' : ''}
            >
              <article className="group h-full bg-paper-50 p-6 transition-colors duration-500 hover:bg-white sm:p-7">
                <div className="flex items-start justify-between gap-3">
                  <span className="rail-number text-text-on-paper-muted">
                    {String(i + 1).padStart(2, '0')}
                  </span>
                  <span className="cite rounded-full border border-seal-500/25 bg-seal-500/[0.06] px-2.5 py-1 text-seal-600">
                    {rule.tag}
                  </span>
                </div>
                <h3 className="display mt-4 text-[19px] leading-[1.24] text-text-on-paper">
                  {rule.title}
                </h3>
                <p className="mt-2.5 text-[14px] leading-[1.7] text-text-on-paper-muted">
                  {rule.body}
                </p>
              </article>
            </Reveal>
          ))}
        </div>
      </div>
    </Section>
  );
}
