'use client';

import Link from 'next/link';
import { useState } from 'react';
import { Section, SectionHead } from './Section';
import { Reveal } from '@/components/ui/Reveal';
import {
  CONTACT,
  PLANS,
  PLAN_COMPARISON,
  TRIAL,
  formatTry,
  yearlyMonthlyMinor,
  type ComparisonCell,
  type Plan,
} from '@/lib/product';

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
  // The plan a phone shows in the comparison: Büro, the one most questions are about.
  const [view, setView] = useState<Plan['key']>('buro');

  return (
    <Section id="fiyat" tone="ink" className="border-t border-white/6">
      <SectionHead
        index={8}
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
                    {/* "Önerilen", not "en çok tercih edilen": before the first
                        subscription, a popularity claim is one nobody can check. */}
                    <span className="cite rounded-full bg-seal-500 px-2.5 py-1 font-medium text-white">
                      önerilen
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
                  {/* Solo is the lawyer alone: no seats to count, so none are named. */}
                  <p className="eyebrow mb-4 text-text-on-ink-muted">
                    {plan.seats === 1
                      ? 'Neler dahil'
                      : plan.seats === null
                        ? 'Sınırsız kullanıcı'
                        : `${plan.seats} kullanıcıya kadar`}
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

      {/* ------------------------- the whole offer -------------------------- */}
      <Reveal delay={120}>
        <div className="mt-20">
          <h3 className="display text-center text-[clamp(1.5rem,2.6vw,2rem)] text-text-on-ink">
            Paketleri karşılaştırın
          </h3>
          <p className="mx-auto mt-3 max-w-[60ch] text-center text-[14px] leading-[1.7] text-text-on-ink-muted">
            Solo kısıtlı bir sürüm değil: bütün kaynaklar, okuma, özet ve takip özelliklerinin hepsi onda
            da var. Büro’yu ayıran, müvekkilinize büronuzun adresinden gönderim ve daha geniş bir ekip.
          </p>

          {/* Phones: one plan at a time. Three columns of marks do not fit
              beside a label at 390px, and a table that has to be scrolled
              sideways hides exactly what it is for. */}
          <div className="mt-8 sm:hidden">
            <div
              role="tablist"
              aria-label="Karşılaştırılan paket"
              className="grid grid-cols-3 gap-1 rounded-full border border-white/10 bg-ink-850/80 p-1"
            >
              {PLANS.map((plan) => (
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
                  {plan.nameTr}
                </button>
              ))}
            </div>
            <div role="tabpanel" className="mt-4 overflow-hidden rounded-[18px] border border-white/10 bg-ink-850">
              {PLAN_COMPARISON.map((group) => (
                <div key={group.titleTr}>
                  <p className="eyebrow bg-ink-800 px-4 py-2.5 text-text-on-ink-muted">{group.titleTr}</p>
                  <ul>
                    {group.rows.map((row) => (
                      <li
                        key={row.labelTr}
                        className="flex items-start justify-between gap-4 border-t border-white/[0.06] px-4 py-3"
                      >
                        <span
                          className={`text-[13.5px] leading-[1.5] ${
                            row.cells[view] === false ? 'text-text-on-ink-muted/70' : 'text-text-on-ink'
                          }`}
                        >
                          {row.labelTr}
                        </span>
                        <span className="shrink-0 pt-0.5 text-right">
                          <Cell value={row.cells[view]} />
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
              <caption className="sr-only">Solo, Büro ve Partner paketlerinin karşılaştırması</caption>
              <thead>
                <tr className="border-b border-white/10">
                  <th scope="col" className="sticky left-0 z-10 bg-ink-850 p-4 text-[12.5px] font-normal text-text-on-ink-muted sm:px-6">
                    Özellik
                  </th>
                  {PLANS.map((plan) => (
                    <th
                      key={plan.key}
                      scope="col"
                      className={`display w-[18%] p-4 text-center text-[18px] ${
                        plan.featured ? 'text-seal-300' : 'text-text-on-ink'
                      }`}
                    >
                      {plan.nameTr}
                    </th>
                  ))}
                </tr>
              </thead>
              {PLAN_COMPARISON.map((group) => (
                <tbody key={group.titleTr}>
                  <tr>
                    <th
                      scope="colgroup"
                      colSpan={PLANS.length + 1}
                      className="eyebrow bg-ink-800 px-4 py-2.5 text-left text-text-on-ink-muted sm:px-6"
                    >
                      {group.titleTr}
                    </th>
                  </tr>
                  {group.rows.map((row) => (
                    <tr key={row.labelTr} className="border-t border-white/[0.06]">
                      <th
                        scope="row"
                        className="sticky left-0 z-10 bg-ink-850 p-4 text-[13.5px] font-normal leading-[1.5] text-text-on-ink sm:px-6 sm:py-3.5"
                      >
                        {row.labelTr}
                      </th>
                      {PLANS.map((plan) => (
                        <td key={plan.key} className="p-4 text-center sm:py-3.5">
                          <Cell value={row.cells[plan.key]} />
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              ))}
            </table>
          </div>
          <p className="cite mt-4 text-center text-text-on-ink-muted">
            Fiyatlar KDV hariçtir · yıllık ödemede iki ay bedava · taahhüt yok
          </p>
        </div>
      </Reveal>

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

/** A mark, a dash, or a figure - and each said in words to a screen reader. */
function Cell({ value }: { value: ComparisonCell }) {
  if (value === true) {
    return (
      <>
        <svg className="mx-auto text-seal-500" width="14" height="14" viewBox="0 0 11 11" fill="none" aria-hidden>
          <path d="M1.8 5.6 4.2 8 9.2 2.8" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
        <span className="sr-only">var</span>
      </>
    );
  }
  if (value === false) {
    return (
      <>
        <svg className="mx-auto text-text-on-ink-muted/55" width="12" height="12" viewBox="0 0 12 12" fill="none" aria-hidden>
          <path d="M2.5 2.5l7 7M9.5 2.5l-7 7" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
        </svg>
        <span className="sr-only">yok</span>
      </>
    );
  }
  return <span className="text-[13.5px] text-text-on-ink">{value}</span>;
}
