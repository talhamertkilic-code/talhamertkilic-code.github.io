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
  description: 'E-postanıza gelen kodla ya da kurtarma kodunuzla Mevzudar şifrenizi sıfırlayın.',
  robots: { index: false, follow: true },
  alternates: { canonical: `${SITE_URL}/sifre-kurtarma` },
};

export default function RecoverPage() {
  return (
    <AuthShell
      title="Şifrenizi sıfırlayın"
      lede="Bildirim adresinize gelen kodla ya da kayıtta verilen kurtarma kodunuzla."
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
        <span className="eyebrow text-text-on-ink-muted">İki yol</span>
      </div>

      <h2 className="display text-[30px] leading-[1.14] text-text-on-ink">
        Kimliğiniz giriş adınız; <span className="seal-text">adresiniz yalnızca kodun gittiği yer</span>.
      </h2>

      <p className="mt-5 text-[14.5px] leading-[1.72] text-text-on-ink-muted">
        Panelde bir bildirim adresi verdiyseniz, giriş adınızı yazdığınızda oraya 15 dakika geçerli,
        8 haneli bir kod göndeririz. Kod giriş adınız olmadan işe yaramaz ve beş yanlış denemeden
        sonra geçersiz olur.
      </p>

      <p className="mt-4 text-[14.5px] leading-[1.72] text-text-on-ink-muted">
        Adres vermediyseniz ya da e-postanıza ulaşamıyorsanız, kayıt sırasında bir kez gösterilen
        kurtarma kodunuz geçerlidir. Büro üyesiyseniz büronuzun sahibi de panelden şifrenizi
        sıfırlayabilir.
      </p>
    </div>
  );
}
