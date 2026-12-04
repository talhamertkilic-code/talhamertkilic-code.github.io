'use client';

import { useSearchParams } from 'next/navigation';
import { PLANS, TRIAL } from '@/lib/product';

/**
 * What the trial includes, for the package the visitor picked.
 *
 * It used to list Büro's features under "tam sürüm, kısıtlama yok" whatever
 * was chosen - so a firm that picked Solo read that it would be emailing its
 * clients on day one. Each package now speaks for itself, and Büro says the
 * one condition on its client sending: the processing agreement, accepted in
 * the panel when the firm is about to hold client data.
 */
export function SignUpAside() {
  const params = useSearchParams();
  const plan = PLANS.find((p) => p.key === params.get('paket') && p.monthlyMinor !== null) ?? PLANS[1];
  const delivers = plan?.clientDelivery ?? false;
  const features = (plan?.featuresTr ?? []).filter((line) => !line.endsWith('her şey'));

  return (
    <div className="relative max-w-[440px]">
      <div className="mb-6 flex items-center gap-3">
        <span className="rail-number text-seal-400">§00</span>
        <span aria-hidden className="h-px w-9 bg-seal-500/45" />
        <span className="eyebrow text-text-on-ink-muted">{plan?.nameTr} denemesine dahil</span>
      </div>

      <h2 className="display text-[30px] leading-[1.14] text-text-on-ink">
        {TRIAL.days} gün, {plan?.nameTr} paketinin tamamı.
        <br />
        <span className="seal-text">Kart bilgisi yok.</span>
      </h2>

      <ul className="mt-8 space-y-3.5">
        {features.slice(0, 7).map((feature) => (
          <li key={feature} className="flex items-start gap-3 text-[14px] leading-[1.6] text-text-on-ink-muted">
            <svg className="mt-[5px] shrink-0 text-seal-500" width="11" height="11" viewBox="0 0 11 11" fill="none" aria-hidden>
              <path d="M1.8 5.6 4.2 8 9.2 2.8" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
            <span>{feature}</span>
          </li>
        ))}
      </ul>

      <div className="rule-seal my-8" />

      <p className="text-[13px] leading-[1.7] text-text-on-ink-muted">
        {delivers
          ? 'Deneme süresince müvekkillerinize gerçekten e-posta gönderebilirsiniz — ama yalnızca Veri İşleyen Sözleşmesi’ni onayladıktan ve her taslağı alıcı listesiyle birlikte siz onayladıktan sonra. Onaysız hiçbir ileti çıkmaz.'
          : 'Müvekkile e-posta gönderimi Büro paketindedir. Deneme sırasında istediğiniz an Büro’ya ücretsiz geçebilirsiniz.'}
      </p>
    </div>
  );
}
