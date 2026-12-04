'use client';

import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { PLANS, TRIAL, formatTry, yearlyMonthlyMinor } from '@/lib/product';

/**
 * Which package the trial will start on.
 *
 * The pricing table sends the choice here in the query string, and this repeats
 * it back. A trial that quietly begins on a tier the firm did not choose is the
 * bug this whole detour is fixing: the button said "try it free" and the answer
 * to "free trial of what" has to be on screen before anyone signs in.
 *
 * Arriving with no choice at all is legitimate - someone typed the URL - so the
 * fallback is a prompt to pick rather than a silent default.
 */
export function ChosenPlan() {
  const params = useSearchParams();
  const plan = PLANS.find((p) => p.key === params.get('paket') && p.monthlyMinor !== null);
  const yearly = params.get('donem') === 'yearly';

  if (!plan) {
    return (
      <div className="rounded-xl border border-dashed border-black/14 bg-paper-50 px-4 py-3.5">
        <p className="text-[13.5px] text-text-on-paper">Hangi paketi deneyeceksiniz?</p>
        <Link
          href="/#fiyat"
          className="mt-1 inline-block text-[13px] text-seal-600 underline underline-offset-4"
        >
          Paketlere bakın
        </Link>
      </div>
    );
  }

  const minor = yearly ? yearlyMonthlyMinor(plan) : plan.monthlyMinor;

  return (
    <div className="flex items-center gap-3 rounded-xl border border-black/10 bg-paper-50 px-4 py-3.5">
      <span
        aria-hidden
        className="seal-gradient flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-[13px] font-semibold text-white"
      >
        {plan.nameTr[0]}
      </span>

      <div className="min-w-0 flex-1">
        <p className="text-[13.5px] text-text-on-paper">
          <span className="font-semibold">{plan.nameTr}</span> paketi · {TRIAL.days} gün ücretsiz
        </p>
        <p className="cite mt-0.5 truncate text-text-on-paper-muted">
          sonrası {formatTry(minor ?? 0)} ₺/ay{yearly ? ' · yıllık ödeme' : ''}
        </p>
      </div>

      <Link
        href="/#fiyat"
        className="shrink-0 text-[12.5px] text-text-on-paper-muted underline underline-offset-4 transition-colors hover:text-text-on-paper"
      >
        değiştir
      </Link>
    </div>
  );
}
