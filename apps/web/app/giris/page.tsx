import Link from 'next/link';
import { Suspense } from 'react';
import { SITE_URL } from '@/lib/site';
import { AuthShell } from '@/components/auth/AuthShell';
import { SignedOutNotice } from '@/components/auth/SignedOutNotice';
import { SignInForm } from '@/components/auth/SignInForm';
import { TRIAL } from '@/lib/product';

/**
 * A door rather than a page: nobody searches for it, it has nothing to say to
 * somebody who has not signed up, and an indexed one competes with the page
 * that should answer the query. Out of the index and out of the sitemap.
 */
export const metadata = {
  title: 'Giriş',
  description: 'Mevzudar hesabınıza girin.',
  robots: { index: false, follow: true },
  alternates: { canonical: `${SITE_URL}/giris` },
};

export default function SignInPage() {
  return (
    <AuthShell
      title="Tekrar hoş geldiniz"
      lede="Büronuzun kutusuna dönün."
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
      <div className="space-y-5">
        <Suspense fallback={null}>
          <SignedOutNotice />
        </Suspense>
        <SignInForm />

        <p className="border-t border-black/8 pt-5 text-[12.5px] leading-[1.65] text-text-on-paper-muted">
          Giriş için Google ya da başka bir sağlayıcı hesabı istemiyoruz; e-posta adresinizi de
          tutmuyoruz. Büronuzdan başka biri erişmeli ise ekip sayfasından davet edin — davet edilen
          kişi kendi giriş adını ve şifresini oluşturur.
        </p>

        {/* Accepting is an act, not a side effect of arriving: the panel asks
            for both texts before it opens, and records who accepted which
            version. This is the pointer, not the consent. */}
        <p className="text-[12px] leading-[1.65] text-text-on-paper-muted">
          <Link href="/yasal/kullanim-kosullari" className="text-text-on-paper underline underline-offset-4">
            Kullanım Koşulları
          </Link>{' '}
          ·{' '}
          <Link href="/yasal/kvkk-aydinlatma" className="text-text-on-paper underline underline-offset-4">
            KVKK Aydınlatma Metni
          </Link>
        </p>
      </div>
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
        Sizi ilgilendiren değişiklikler ayrıldı, ham metniyle birlikte kutunuzda bekliyor. Özeti
        hangi biçimde isteyeceğinize siz karar verirsiniz; onaylamadan hiçbiri kimseye gitmez.
      </p>
    </div>
  );
}
