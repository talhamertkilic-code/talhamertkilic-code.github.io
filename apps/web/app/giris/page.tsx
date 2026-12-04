import Link from 'next/link';
import { AuthShell } from '@/components/auth/AuthShell';
import { Field } from '@/components/auth/Field';
import { TRIAL } from '@/lib/product';

export const metadata = { title: 'Giriş' };

export default function SignInPage() {
  return (
    <AuthShell
      title="Tekrar hoş geldiniz"
      lede="Büronuzun taslak kutusuna dönün."
      footer={
        <>
          Hesabınız yok mu?{' '}
          <Link href="/kayit" className="text-text-on-paper underline underline-offset-4">
            {TRIAL.days} gün ücretsiz deneyin
          </Link>
        </>
      }
      aside={<SignInAside />}
    >
      <form className="space-y-4" action="/panel">
        <Field
          id="eposta"
          name="eposta"
          type="email"
          label="E-posta"
          placeholder="ada@buronuz.com"
          required
          autoComplete="email"
        />
        <Field
          id="sifre"
          name="sifre"
          type="password"
          label="Şifre"
          placeholder="••••••••••"
          required
          autoComplete="current-password"
        />

        <div className="flex items-center justify-between pt-1">
          <label className="flex items-center gap-2 text-[13px] text-text-on-paper-muted">
            <input
              type="checkbox"
              name="hatirla"
              className="h-[15px] w-[15px] rounded border-black/20 accent-[#d51b2f]"
            />
            Beni hatırla
          </label>
          <Link
            href="/sifre-sifirla"
            className="text-[13px] text-text-on-paper-muted underline underline-offset-4 hover:text-text-on-paper"
          >
            Şifremi unuttum
          </Link>
        </div>

        <button
          type="submit"
          className="seal-gradient glass-sweep mt-2 flex w-full items-center justify-center rounded-full px-5 py-3.5 text-[14.5px] font-semibold text-white transition-all duration-300 hover:-translate-y-0.5 hover:shadow-[0_14px_38px_-14px_rgba(246,27,49,0.6)]"
        >
          <span className="relative z-10">Giriş yap</span>
        </button>
      </form>
    </AuthShell>
  );
}

function SignInAside() {
  return (
    <div className="relative max-w-[420px]">
      <div className="mb-6 flex items-center gap-3">
        <span className="rail-number text-seal-400">§00</span>
        <span aria-hidden className="h-px w-9 bg-seal-500/45" />
        <span className="eyebrow text-text-on-ink-muted">Bugün</span>
      </div>

      <h2 className="display text-[30px] leading-[1.14] text-text-on-ink">
        Resmî Gazete bu sabah <span className="seal-text">yayımlandı</span>.
      </h2>

      <p className="mt-5 text-[14.5px] leading-[1.72] text-text-on-ink-muted">
        Sizi ilgilendiren değişiklikler ayrıldı, özetlendi ve kutunuzda bekliyor. Onaylamadan
        hiçbiri kimseye gitmez.
      </p>
    </div>
  );
}
