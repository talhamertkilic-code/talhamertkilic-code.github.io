import Link from 'next/link';
import { AuthShell } from '@/components/auth/AuthShell';
import { Field } from '@/components/auth/Field';
import { TRIAL, PLANS } from '@/lib/product';

export const metadata = {
  title: 'Ücretsiz deneyin',
  description: `${TRIAL.days} gün ücretsiz. Kart bilgisi istemiyoruz.`,
};

export default function SignUpPage() {
  return (
    <AuthShell
      title={`${TRIAL.days} gün ücretsiz deneyin`}
      lede="Kart bilgisi istemiyoruz. Deneme bitiminde hesabınız kendiliğinden durur; devam etmek isterseniz ödeme bilgilerinizi o zaman istiyoruz."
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
      <form className="space-y-4" action="/panel">
        <Field
          id="buro"
          name="buro"
          label="Büro adı"
          placeholder="Örnek Hukuk Bürosu"
          required
          autoComplete="organization"
        />
        <Field
          id="ad"
          name="ad"
          label="Ad soyad"
          placeholder="Av. Ada Yılmaz"
          required
          autoComplete="name"
        />
        <Field
          id="eposta"
          name="eposta"
          type="email"
          label="E-posta"
          placeholder="ada@buronuz.com"
          required
          autoComplete="email"
          hint="Deneme her e-posta adresi için bir kez geçerlidir."
        />
        <Field
          id="sifre"
          name="sifre"
          type="password"
          label="Şifre"
          placeholder="En az 10 karakter"
          required
          minLength={10}
          autoComplete="new-password"
        />

        <button
          type="submit"
          className="seal-gradient glass-sweep mt-2 flex w-full items-center justify-center rounded-full px-5 py-3.5 text-[14.5px] font-semibold text-white transition-all duration-300 hover:-translate-y-0.5 hover:shadow-[0_14px_38px_-14px_rgba(246,27,49,0.6)]"
        >
          <span className="relative z-10">{TRIAL.days} gün ücretsiz başlat</span>
        </button>

        <p className="pt-1 text-[12px] leading-[1.6] text-text-on-paper-muted">
          Devam ederek kullanım koşullarını ve aydınlatma metnini kabul etmiş olursunuz. Müvekkil
          verisi işlemeye başlamadan önce ayrıca veri işleyen sözleşmesini imzalamanız gerekir.
        </p>
      </form>
    </AuthShell>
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
