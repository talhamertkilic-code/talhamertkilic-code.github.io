import Link from 'next/link';
import { SITE_URL } from '@/lib/site';
import { AuthShell } from '@/components/auth/AuthShell';
import { RecoverForm } from '@/components/auth/RecoverForm';

/**
 * Out of the index, like the sign-in page and for the same reason: nobody
 * searches for it, it has nothing to say to somebody without an account, and an
 * indexed one competes with the page that should answer the query.
 */
export const metadata = {
  title: 'Şifre kurtarma',
  description: 'Kurtarma kodunuzla Mevzudar şifrenizi sıfırlayın.',
  robots: { index: false, follow: true },
  alternates: { canonical: `${SITE_URL}/sifre-kurtarma` },
};

export default function RecoverPage() {
  return (
    <AuthShell
      title="Şifrenizi sıfırlayın"
      lede="Kayıt olurken bir kez gösterilen kurtarma kodunuzla."
      footer={
        <>
          Kodunuz elinizde mi?{' '}
          <Link href="/giris" className="text-text-on-paper underline underline-offset-4">
            Giriş yapın
          </Link>
        </>
      }
      aside={<RecoverAside />}
    >
      <RecoverForm />
    </AuthShell>
  );
}

function RecoverAside() {
  return (
    <div className="relative max-w-[420px]">
      <div className="mb-6 flex items-center gap-3">
        <span className="rail-number text-seal-400">§00</span>
        <span aria-hidden className="h-px w-9 bg-seal-500/45" />
        <span className="eyebrow text-text-on-ink-muted">Neden bir kod</span>
      </div>

      <h2 className="display text-[30px] leading-[1.14] text-text-on-ink">
        Tutmadığımız adrese <span className="seal-text">bağlantı gönderemeyiz</span>.
      </h2>

      <p className="mt-5 text-[14.5px] leading-[1.72] text-text-on-ink-muted">
        Mevzudar sizden e-posta adresi istemez; giriş adınız ve şifrenizin geri çevrilemez özeti
        dışında bir kimlik bilginiz bizde durmaz. Bunun bedeli, unutulan şifre için gönderilecek bir
        bağlantının da olmamasıdır — yerine kayıt sırasında bir kez gösterilen kurtarma kodu vardır.
      </p>

      <p className="mt-4 text-[14.5px] leading-[1.72] text-text-on-ink-muted">
        Büro üyesiyseniz, kodunuz olmasa da büronuzun sahibi panelden şifrenizi sıfırlayabilir.
      </p>
    </div>
  );
}
