import Link from 'next/link';
import { Suspense } from 'react';
import { AuthShell } from '@/components/auth/AuthShell';
import { GoogleButton } from '@/components/auth/GoogleButton';
import { ChosenPlan } from '@/components/auth/ChosenPlan';
import { TRIAL, PLANS } from '@/lib/product';

export const metadata = {
  title: 'Ücretsiz deneyin',
  description: `${TRIAL.days} gün ücretsiz. Kart bilgisi istemiyoruz.`,
};

export default function SignUpPage() {
  return (
    <AuthShell
      title={`${TRIAL.days} gün ücretsiz deneyin`}
      lede="Google hesabınızla girin, kayıt biter. Kart bilgisi istemiyoruz; deneme bitiminde hesabınız kendiliğinden durur."
      footer={
        <>
          Zaten hesabınız var mı?{' '}
          <Link href="/giris" className="text-text-on-paper underline underline-offset-4">
            Giriş yapın
          </Link>
        </>
      }
      aside={<SignUpAside />}
    >
      <div className="space-y-5">
        {/* Which package, before the button rather than after it. */}
        <Suspense fallback={<div className="h-[68px] rounded-xl bg-paper-50" />}>
          <ChosenPlan />
        </Suspense>

        <GoogleButton label="Google ile devam et" />

        <div className="space-y-2.5 border-t border-black/8 pt-5">
          <Note>
            Mevzudar için ayrı bir şifre oluşturmuyorsunuz. Giriş her zaman Google hesabınızla
            olur — unutulacak, sızacak ya da paylaşılacak bir parola yok.
          </Note>
          <Note>
            Ücretsiz deneme her e-posta adresi için <strong className="font-semibold text-text-on-paper">bir kez</strong>{' '}
            geçerlidir. Hesabınızı silseniz de aynı adresle ikinci bir deneme açılmaz.
          </Note>
          <Note>
            Büro adınızı ve ekibinizi girişten sonra panelde tamamlarsınız; birkaç saniyelik iş.
          </Note>
        </div>

        <p className="text-[12px] leading-[1.6] text-text-on-paper-muted">
          Devam ederek kullanım koşullarını ve aydınlatma metnini kabul etmiş olursunuz. Müvekkil
          verisi işlemeye başlamadan önce ayrıca veri işleyen sözleşmesini imzalamanız gerekir.
        </p>
      </div>
    </AuthShell>
  );
}

function Note({ children }: { children: React.ReactNode }) {
  return (
    <p className="flex items-start gap-2.5 text-[12.5px] leading-[1.65] text-text-on-paper-muted">
      <svg className="mt-[4px] shrink-0 text-seal-500" width="11" height="11" viewBox="0 0 11 11" fill="none" aria-hidden>
        <path d="M1.8 5.6 4.2 8 9.2 2.8" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
      <span>{children}</span>
    </p>
  );
}

function SignUpAside() {
  const buro = PLANS.find((plan) => plan.key === 'buro');

  return (
    <div className="relative max-w-[440px]">
      <div className="mb-6 flex items-center gap-3">
        <span className="rail-number text-seal-400">§00</span>
        <span aria-hidden className="h-px w-9 bg-seal-500/45" />
        <span className="eyebrow text-text-on-ink-muted">Denemeye dahil</span>
      </div>

      <h2 className="display text-[30px] leading-[1.14] text-text-on-ink">
        Beş gün, tam sürüm.
        <br />
        <span className="seal-text">Kısıtlama yok.</span>
      </h2>

      <ul className="mt-8 space-y-3.5">
        {(buro?.featuresTr ?? []).slice(1).map((feature) => (
          <li
            key={feature}
            className="flex items-start gap-3 text-[14px] leading-[1.6] text-text-on-ink-muted"
          >
            <svg
              className="mt-[5px] shrink-0 text-seal-500"
              width="11"
              height="11"
              viewBox="0 0 11 11"
              fill="none"
              aria-hidden
            >
              <path
                d="M1.8 5.6 4.2 8 9.2 2.8"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
            <span>{feature}</span>
          </li>
        ))}
      </ul>

      <div className="rule-seal my-8" />

      <p className="text-[13px] leading-[1.7] text-text-on-ink-muted">
        Deneme süresince müvekkillerinize gerçekten e-posta gönderebilirsiniz — ama yalnızca siz
        onayladıktan sonra. Onaysız hiçbir ileti çıkmaz.
      </p>
    </div>
  );
}
