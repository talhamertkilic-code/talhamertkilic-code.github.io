'use client';

import Link from 'next/link';
import { useState } from 'react';
import { Section, SectionHead } from './Section';
import { Reveal } from '@/components/ui/Reveal';
import { CONTACT, PLANS, TRIAL, formatTry, yearlyMonthlyMinor } from '@/lib/product';

type Cycle = 'monthly' | 'yearly';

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
export function Pricing() {
  const [cycle, setCycle] = useState<Cycle>('monthly');

  return (
    <Section id="fiyat" tone="ink" className="border-t border-white/6">
      <SectionHead
        index={7}
        align="center"
        eyebrow="Fiyatlandırma"
        title={
          <>
            Önce <span className="seal-text">{TRIAL.days} gün</span> deneyin.
          </>
        }
        lede="Kart bilgisi istemiyoruz. Deneme biterse hesabınız kendiliğinden durur — kimse sessizce ücret çekmez."
      />

      {/* --------------------------- cycle toggle --------------------------- */}
      <Reveal delay={220}>
        <div className="mt-12 flex flex-col items-center gap-3">
          <div
            role="radiogroup"
            aria-label="Faturalandırma dönemi"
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
                { key: 'monthly', label: 'Aylık' },
                { key: 'yearly', label: 'Yıllık' },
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
            yıllık ödemede iki ay bedava
          </p>
        </div>
      </Reveal>

      {/* ------------------------------ cards ------------------------------- */}
      <div className="mt-12 grid grid-cols-1 items-stretch gap-6 lg:grid-cols-3">
        {PLANS.map((plan, i) => {
          const contact = plan.monthlyMinor === null;
          const price = cycle === 'yearly' ? yearlyMonthlyMinor(plan) : plan.monthlyMinor;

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
                    <span className="cite rounded-full bg-seal-500 px-2.5 py-1 font-medium text-white">
                      en çok tercih edilen
                    </span>
                  </div>
                )}

                <div className="p-7 sm:p-8">
                  <h3 className="display text-[24px] text-text-on-ink">{plan.nameTr}</h3>
                  <p className="mt-1.5 text-[14px] text-text-on-ink-muted">{plan.taglineTr}</p>

                  {/* Price. The whole block is keyed on the cycle so it re-enters
                      when the toggle moves, rather than silently swapping digits. */}
                  <div className="mt-7 min-h-[92px]">
                    {contact ? (
                      <>
                        <p className="display text-[44px] leading-none text-text-on-ink">
                          Teklif usulü
                        </p>
                        <p className="mt-2.5 text-[13.5px] text-text-on-ink-muted">
                          Büronuzun ölçeğine göre konuşalım.
                        </p>
                      </>
                    ) : (
                      <div key={cycle} className="anim-rise">
                        <div className="flex items-baseline gap-1.5">
                          <span className="display text-[52px] leading-none text-text-on-ink">
                            {formatTry(price!)}
                          </span>
                          <span className="text-[17px] text-text-on-ink-muted">₺</span>
                          <span className="ml-1 text-[13.5px] text-text-on-ink-muted">/ ay</span>
                        </div>
                        <p className="cite mt-2.5 text-text-on-ink-muted">
                          {cycle === 'yearly'
                            ? `yıllık ${formatTry(plan.yearlyTotalMinor!)} ₺ tek seferde, KDV hariç`
                            : 'aylık, KDV hariç'}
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
                        <p className="text-[13.5px] font-semibold text-text-on-ink">
                          {plan.trialDays} gün ücretsiz
                        </p>
                        <p className="cite text-text-on-ink-muted">kart bilgisi istemiyoruz</p>
                      </div>
                    </div>
                  ) : (
                    <div className="mt-6 flex items-center gap-3 rounded-xl border border-white/10 bg-white/[0.03] px-4 py-3">
                      <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-white/15 text-[13px] text-text-on-ink">
                        ⚖
                      </span>
                      <div className="min-w-0">
                        <p className="text-[13.5px] font-semibold text-text-on-ink">
                          Devreye alma desteği
                        </p>
                        <p className="cite text-text-on-ink-muted">ekibimizle birlikte</p>
                      </div>
                    </div>
                  )}

                  <Link
                    href={
                      contact
                        ? `mailto:${CONTACT.email}?subject=Partner%20paketi%20g%C3%B6r%C3%BC%C5%9Fme%20talebi`
                        : // The choice made here is carried into signup, so the
                          // trial starts on the plan the firm actually picked.
                          `/kayit?paket=${plan.key}&donem=${cycle}`
                    }
                    className={`glass-sweep mt-6 flex w-full items-center justify-center gap-2 rounded-full px-5 py-3.5 text-[14.5px] font-semibold transition-all duration-300 hover:-translate-y-0.5 ${
                      plan.featured
                        ? 'seal-gradient text-white hover:shadow-[0_16px_44px_-14px_rgba(246,27,49,0.65)]'
                        : 'border border-white/15 text-text-on-ink hover:border-white/30 hover:bg-white/[0.05]'
                    }`}
                  >
                    <span className="relative z-10">{plan.ctaTr}</span>
                  </Link>
                </div>

                {/* Features */}
                <div className="mt-auto border-t border-white/8 p-7 sm:p-8">
                  <p className="eyebrow mb-4 text-text-on-ink-muted">
                    {plan.seats === null ? 'Sınırsız koltuk' : `${plan.seats} kullanıcı koltuğu`}
                  </p>
                  <ul className="space-y-2.5">
                    {plan.featuresTr.map((feature) => (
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

      {/* The one thing every buyer wonders and nobody writes down. */}
      <Reveal delay={200}>
        <p className="mx-auto mt-10 max-w-[64ch] text-center text-[13.5px] leading-[1.7] text-text-on-ink-muted">
          Deneme süresi her e-posta adresi için <span className="text-text-on-ink">bir kez</span>{' '}
          geçerlidir. Deneme bitiminde otomatik ücret alınmaz; devam etmek isterseniz ödeme
          bilgilerinizi o zaman istiyoruz.
        </p>
      </Reveal>
    </Section>
  );
}
