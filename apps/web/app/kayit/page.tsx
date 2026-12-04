import Link from 'next/link';
import { Suspense } from 'react';
import { AuthShell } from '@/components/auth/AuthShell';
import { StartTrialButton } from '@/components/auth/StartTrialButton';
import { ChosenPlan } from '@/components/auth/ChosenPlan';
import { SignUpAside } from '@/components/auth/SignUpAside';
import { LIVE_SOURCE_COUNT, TRIAL } from '@/lib/product';
import { SITE_URL } from '@/lib/site';
import { pageJsonLd } from '@/lib/structured-data';

export const metadata = {
  title: 'Ücretsiz deneyin — mevzuat takibi 5 gün ücretsiz',
  description:
    `Mevzudar'ı ${TRIAL.days} gün ücretsiz deneyin: Resmî Gazete ve ${LIVE_SOURCE_COUNT} kurumu her gün okuyan ` +
    'mevzuat takibi, hukukçunun diliyle özetler. Kart bilgisi istemiyoruz.',
  alternates: { canonical: `${SITE_URL}/kayit` },
};

export default function SignUpPage() {
  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{
          __html: pageJsonLd({
            path: '/kayit',
            title: 'Ücretsiz deneyin',
            description: String(metadata.description),
          }),
        }}
      />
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
      aside={
        <Suspense fallback={null}>
          <SignUpAside />
        </Suspense>
      }
    >
      <div className="space-y-5">
        {/* Which package, before the button rather than after it. */}
        <Suspense fallback={<div className="h-[68px] rounded-xl bg-paper-50" />}>
          <ChosenPlan />
        </Suspense>

        {/* Reads the query string, so it needs its own boundary to prerender. */}
        <Suspense fallback={<div className="h-[52px] rounded-full bg-paper-50" />}>
          <StartTrialButton label="Google ile devam et" />
        </Suspense>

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
            Büro adı, adres ya da fatura bilgisi istemiyoruz. Girişten sonra ekibinizi panelden davet edersiniz.
          </Note>
        </div>

        {/* Accepting the terms is a contract; the KVKK notice is information and
            is not "accepted", so the sentence keeps the two apart. */}
        <p className="text-[12px] leading-[1.65] text-text-on-paper-muted">
          Devam ederek{' '}
          <Link href="/yasal/kullanim-kosullari" className="text-text-on-paper underline underline-offset-4">
            Kullanım Koşulları
          </Link>
          ’nı kabul etmiş olursunuz. Kişisel verilerinizin nasıl işlendiği{' '}
          <Link href="/yasal/kvkk-aydinlatma" className="text-text-on-paper underline underline-offset-4">
            KVKK Aydınlatma Metni
          </Link>
          ’nde, çerezler{' '}
          <Link href="/yasal/cerez-politikasi" className="text-text-on-paper underline underline-offset-4">
            Çerez Politikası
          </Link>
          ’nda anlatılır. Müvekkillerinize e-posta göndermeye başlamadan önce{' '}
          <Link href="/yasal/veri-isleme-sozlesmesi" className="text-text-on-paper underline underline-offset-4">
            Veri İşleyen Sözleşmesi
          </Link>
          ’ni ayrıca onaylamanız istenir.
        </p>
      </div>
    </AuthShell>
    </>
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
