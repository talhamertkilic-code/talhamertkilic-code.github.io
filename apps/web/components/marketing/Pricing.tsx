'use client';

import Link from 'next/link';
import { useState } from 'react';
import { Section, SectionHead } from './Section';
import { Rich } from './Rich';
import { Reveal } from '@/components/ui/Reveal';
import type { ComparisonCell, Plan } from '@/lib/product';
import type { ComparisonGroupText } from '@/lib/copy/comparison';

type Cycle = 'monthly' | 'yearly';

/**
 * One plan's card, with every figure already formatted.
 *
 * The cycle toggle is client state, so both prices travel with the card and
 * this component only chooses between them. Nothing is computed from the plan
 * record here: this is a client component, and the dictionary that names these
 * things carries all three languages.
 */
export interface PlanCard {
  key: Plan['key'];
  name: string;
  tagline: string;
  features: readonly string[];
  cta: string;
  featured: boolean;
  /** Null for the plan quoted on request. */
  monthly: string | null;
  yearlyMonthly: string | null;
  yearlyNote: string;
  monthlyNote: string;
  trialDays: number | null;
  trialLabel: string | null;
  /** Where the card's button goes; the cycle is appended by the toggle. */
  href: string;
  external: boolean;
  seatsLabel: string;
}

export interface PricingText {
  eyebrow: string;
  title: string;
  lede: string;
  cycleLabel: string;
  monthly: string;
  yearly: string;
  yearlyNote: string;
  recommended: string;
  quote: string;
  quoteNote: string;
  perMonth: string;
  noCard: string;
  onboarding: string;
  withTeam: string;
  compareTitle: string;
  compareLede: string;
  compareTabs: string;
  compareFeature: string;
  compareCaption: string;
  compareFootnote: string;
  trialFootnote: string;
  yes: string;
  no: string;
}

/**
 * Pricing.
 *
 * Two decisions carry this section. The first is that the trial is stated
 * before the price, not after it: a firm deciding whether to read on wants to
 * know what it costs to find out, and the answer is nothing and no card.
 *
 * The second is that yearly is shown as a monthly equivalent with the saving
 * named in months rather than in percent. "İki ay bedava" is a number a
 * partner can hold; "%17 indirim" is one they have to work out.
 */
export function Pricing({
  text,
  plans,
  comparison,
}: {
  text: PricingText;
  plans: readonly PlanCard[];
  comparison: readonly ComparisonGroupText[];
}) {
  const [cycle, setCycle] = useState<Cycle>('monthly');
  // The plan a phone shows in the comparison: Büro, the one most questions are about.
  const [view, setView] = useState<Plan['key']>('buro');

  return (
    <Section id="fiyat" tone="ink" className="border-t border-white/6">
      <SectionHead
        index={8}
        align="center"
        eyebrow={text.eyebrow}
        title={<Rich text={text.title} />}
        lede={text.lede}
      />

      {/* --------------------------- cycle toggle --------------------------- */}
      <Reveal delay={220}>
        <div className="mt-12 flex flex-col items-center gap-3">
          <div
            role="radiogroup"
            aria-label={text.cycleLabel}
            className="relative inline-flex rounded-full border border-white/10 bg-ink-850/80 p-1"
          >
            {/* The moving pill. One element sliding beats two swapping colour. */}
            <span
              aria-hidden
              className="absolute inset-y-1 w-[calc(50%-4px)] rounded-full bg-white transition-transform duration-500 ease-[cubic-bezier(0.16,1,0.3,1)]"
              style={{ transform: cycle === 'yearly' ? 'translateX(calc(100% + 8px))' : 'none' }}
            />
            {(
              [
                { key: 'monthly', label: text.monthly },
                { key: 'yearly', label: text.yearly },
              ] as const
            ).map((option) => (
              <button
                key={option.key}
                type="button"
                role="radio"
                aria-checked={cycle === option.key}
                onClick={() => setCycle(option.key)}
                className={`relative z-10 w-[116px] rounded-full px-5 py-2.5 text-[14px] font-medium transition-colors duration-300 ${
                  cycle === option.key ? 'text-ink-900' : 'text-text-on-ink-muted hover:text-text-on-ink'
                }`}
              >
                {option.label}
              </button>
            ))}
          </div>

          <p
            className={`cite transition-all duration-500 ${
              cycle === 'yearly'
                ? 'translate-y-0 text-seal-300 opacity-100'
                : '-translate-y-1 text-transparent opacity-0'
            }`}
          >
            {text.yearlyNote}
          </p>
        </div>
      </Reveal>

      {/* ------------------------------ cards ------------------------------- */}
      <div className="mt-12 grid grid-cols-1 items-stretch gap-6 lg:grid-cols-3">
        {plans.map((plan, i) => {
          const contact = plan.monthly === null;
          const price = cycle === 'yearly' ? plan.yearlyMonthly : plan.monthly;

          return (
            <Reveal key={plan.key} delay={i * 130} className="h-full">
              <article
                data-featured={plan.featured}
                className={`edge-lit group relative flex h-full flex-col overflow-hidden rounded-[18px] border transition-all duration-500 ${
                  plan.featured
                    ? 'border-seal-500/35 bg-gradient-to-b from-ink-800 to-ink-850 shadow-[0_26px_70px_-32px_rgba(246,27,49,0.55)] lg:-translate-y-4'
                    : 'border-white/10 bg-ink-850/60 hover:border-white/20 hover:-translate-y-1'
                }`}
              >
                {plan.featured && (
                  <div className="absolute right-5 top-5">
                    {/* "Önerilen", not "en çok tercih edilen": before the first
                        subscription, a popularity claim is one nobody can check. */}
                    <span className="cite rounded-full bg-seal-500 px-2.5 py-1 font-medium text-white">
                      {text.recommended}
                    </span>
                  </div>
                )}

                <div className="p-7 sm:p-8">
                  <h3 className="display text-[24px] text-text-on-ink">{plan.name}</h3>
                  <p className="mt-1.5 text-[14px] text-text-on-ink-muted">{plan.tagline}</p>

                  {/* Price. The whole block is keyed on the cycle so it re-enters
                      when the toggle moves, rather than silently swapping digits. */}
                  <div className="mt-7 min-h-[92px]">
                    {contact ? (
                      <>
                        <p className="display text-[44px] leading-none text-text-on-ink">{text.quote}</p>
                        <p className="mt-2.5 text-[13.5px] text-text-on-ink-muted">{text.quoteNote}</p>
                      </>
                    ) : (
                      <div key={cycle} className="anim-rise">
                        <div className="flex items-baseline gap-1.5">
                          <span className="display text-[52px] leading-none text-text-on-ink">
                            {price}
                          </span>
                          <span className="text-[17px] text-text-on-ink-muted">₺</span>
                          <span className="ml-1 text-[13.5px] text-text-on-ink-muted">{text.perMonth}</span>
                        </div>
                        <p className="cite mt-2.5 text-text-on-ink-muted">
                          {cycle === 'yearly' ? plan.yearlyNote : plan.monthlyNote}
                        </p>
                      </div>
                    )}
                  </div>

                  {/* Trial. Given a band of its own, because it is the offer. */}
                  {plan.trialDays ? (
                    <div className="mt-6 flex items-center gap-3 rounded-xl border border-seal-500/25 bg-seal-900/20 px-4 py-3">
                      <span className="seal-gradient flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-[13px] font-bold text-white">
                        {plan.trialDays}
                      </span>
                      <div className="min-w-0">
                        <p className="text-[13.5px] font-semibold text-text-on-ink">{plan.trialLabel}</p>
                        <p className="cite text-text-on-ink-muted">{text.noCard}</p>
                      </div>
                    </div>
                  ) : (
                    <div className="mt-6 flex items-center gap-3 rounded-xl border border-white/10 bg-white/[0.03] px-4 py-3">
                      <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-white/15 text-[13px] text-text-on-ink">
                        ⚖
                      </span>
                      <div className="min-w-0">
                        <p className="text-[13.5px] font-semibold text-text-on-ink">{text.onboarding}</p>
                        <p className="cite text-text-on-ink-muted">{text.withTeam}</p>
                      </div>
                    </div>
                  )}

                  <Link
                    href={
                      plan.external
                        ? plan.href
                        : // The choice made here is carried into signup, so the
                          // trial starts on the plan the firm actually picked.
                          `${plan.href}?paket=${plan.key}&donem=${cycle}`
                    }
                    className={`glass-sweep mt-6 flex w-full items-center justify-center gap-2 rounded-full px-5 py-3.5 text-[14.5px] font-semibold transition-all duration-300 hover:-translate-y-0.5 ${
                      plan.featured
                        ? 'seal-gradient text-white hover:shadow-[0_16px_44px_-14px_rgba(246,27,49,0.65)]'
                        : 'border border-white/15 text-text-on-ink hover:border-white/30 hover:bg-white/[0.05]'
                    }`}
                  >
                    <span className="relative z-10">{plan.cta}</span>
                  </Link>
                </div>

                {/* Features */}
                <div className="mt-auto border-t border-white/8 p-7 sm:p-8">
                  {/* Solo is the lawyer alone: no seats to count, so none are named. */}
                  <p className="eyebrow mb-4 text-text-on-ink-muted">{plan.seatsLabel}</p>
                  <ul className="space-y-2.5">
                    {plan.features.map((feature) => (
                      <li key={feature} className="flex items-start gap-2.5 text-[13.5px] leading-[1.6] text-text-on-ink-muted">
                        <svg
                          className="mt-[5px] shrink-0 text-seal-500"
                          width="11" height="11" viewBox="0 0 11 11" fill="none" aria-hidden
                        >
                          <path d="M1.8 5.6 4.2 8 9.2 2.8" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
                        </svg>
                        <span>{feature}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              </article>
            </Reveal>
          );
        })}
      </div>

      {/* ------------------------- the whole offer -------------------------- */}
      <Reveal delay={120}>
        <div className="mt-20">
          <h3 className="display text-center text-[clamp(1.5rem,2.6vw,2rem)] text-text-on-ink">
            {text.compareTitle}
          </h3>
          <p className="mx-auto mt-3 max-w-[60ch] text-center text-[14px] leading-[1.7] text-text-on-ink-muted">
            {text.compareLede}
          </p>

          {/* Phones: one plan at a time. Three columns of marks do not fit
              beside a label at 390px, and a table that has to be scrolled
              sideways hides exactly what it is for. */}
          <div className="mt-8 sm:hidden">
            <div
              role="tablist"
              aria-label={text.compareTabs}
              className="grid grid-cols-3 gap-1 rounded-full border border-white/10 bg-ink-850/80 p-1"
            >
              {plans.map((plan) => (
                <button
                  key={plan.key}
                  type="button"
                  role="tab"
                  aria-selected={view === plan.key}
                  onClick={() => setView(plan.key)}
                  className={`rounded-full py-2 text-[13.5px] font-medium transition-colors duration-300 ${
                    view === plan.key ? 'bg-white text-ink-900' : 'text-text-on-ink-muted'
                  }`}
                >
                  {plan.name}
                </button>
              ))}
            </div>
            <div role="tabpanel" className="mt-4 overflow-hidden rounded-[18px] border border-white/10 bg-ink-850">
              {comparison.map((group) => (
                <div key={group.key}>
                  <p className="eyebrow bg-ink-800 px-4 py-2.5 text-text-on-ink-muted">{group.title}</p>
                  <ul>
                    {group.rows.map((row) => (
                      <li
                        key={row.key}
                        className="flex items-start justify-between gap-4 border-t border-white/[0.06] px-4 py-3"
                      >
                        <span
                          className={`text-[13.5px] leading-[1.5] ${
                            row.cells[view] === false ? 'text-text-on-ink-muted/70' : 'text-text-on-ink'
                          }`}
                        >
                          {row.label}
                        </span>
                        <span className="shrink-0 pt-0.5 text-right">
                          <Cell value={row.cells[view]} text={text} />
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          </div>

          <div className="mt-8 hidden overflow-x-auto rounded-[18px] border border-white/10 bg-ink-850 sm:block">
            <table className="w-full min-w-[680px] border-collapse text-left">
              <caption className="sr-only">{text.compareCaption}</caption>
              <thead>
                <tr className="border-b border-white/10">
                  <th scope="col" className="sticky left-0 z-10 bg-ink-850 p-4 text-[12.5px] font-normal text-text-on-ink-muted sm:px-6">
                    {text.compareFeature}
                  </th>
                  {plans.map((plan) => (
                    <th
                      key={plan.key}
                      scope="col"
                      className={`display w-[18%] p-4 text-center text-[18px] ${
                        plan.featured ? 'text-seal-300' : 'text-text-on-ink'
                      }`}
                    >
                      {plan.name}
                    </th>
                  ))}
                </tr>
              </thead>
              {comparison.map((group) => (
                <tbody key={group.key}>
                  <tr>
                    <th
                      scope="colgroup"
                      colSpan={plans.length + 1}
                      className="eyebrow bg-ink-800 px-4 py-2.5 text-left text-text-on-ink-muted sm:px-6"
                    >
                      {group.title}
                    </th>
                  </tr>
                  {group.rows.map((row) => (
                    <tr key={row.key} className="border-t border-white/[0.06]">
                      <th
                        scope="row"
                        className="sticky left-0 z-10 bg-ink-850 p-4 text-[13.5px] font-normal leading-[1.5] text-text-on-ink sm:px-6 sm:py-3.5"
                      >
                        {row.label}
                      </th>
                      {plans.map((plan) => (
                        <td key={plan.key} className="p-4 text-center sm:py-3.5">
                          <Cell value={row.cells[plan.key]} text={text} />
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              ))}
            </table>
          </div>
          <p className="cite mt-4 text-center text-text-on-ink-muted">
            {text.compareFootnote}
          </p>
        </div>
      </Reveal>

      {/* The one thing every buyer wonders and nobody writes down. */}
      <Reveal delay={200}>
        <p className="mx-auto mt-10 max-w-[64ch] text-center text-[13.5px] leading-[1.7] text-text-on-ink-muted">
          <Rich text={text.trialFootnote} />
        </p>
      </Reveal>
    </Section>
  );
}

/** A mark, a dash, or a figure - and each said in words to a screen reader. */
function Cell({ value, text }: { value: ComparisonCell; text: PricingText }) {
  if (value === true) {
    return (
      <>
        <svg className="mx-auto text-seal-500" width="14" height="14" viewBox="0 0 11 11" fill="none" aria-hidden>
          <path d="M1.8 5.6 4.2 8 9.2 2.8" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
        <span className="sr-only">{text.yes}</span>
      </>
    );
  }
  if (value === false) {
    return (
      <>
        <svg className="mx-auto text-text-on-ink-muted/55" width="12" height="12" viewBox="0 0 12 12" fill="none" aria-hidden>
          <path d="M2.5 2.5l7 7M9.5 2.5l-7 7" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
        </svg>
        <span className="sr-only">{text.no}</span>
      </>
    );
  }
  return <span className="text-[13.5px] text-text-on-ink">{value}</span>;
}
