import type { Metadata, Viewport } from 'next';
import { Fraunces, IBM_Plex_Mono, IBM_Plex_Sans } from 'next/font/google';
import { CookieConsent } from '@/components/consent/CookieConsent';
import './globals.css';

/**
 * Three faces, each doing one job.
 *
 * Fraunces sets the headlines: a variable serif with enough contrast to carry
 * authority without tipping into decoration, and - the reason it is here rather
 * than a safer serif - it has the Turkish diacritics properly drawn, which a
 * surprising number of display faces do not.
 *
 * IBM Plex Sans runs the interface. It was drawn for technical documentation,
 * which is exactly the register a compliance product wants: engineered, plain,
 * unexcited.
 *
 * IBM Plex Mono carries citations. A reference like `RG 33364` or `TBK m.344`
 * is scanned by shape rather than read, and tabular figures make a column of
 * them line up the way they would in a printed index.
 */
const fraunces = Fraunces({
  subsets: ['latin', 'latin-ext'],
  variable: '--font-fraunces',
  display: 'swap',
  axes: ['SOFT', 'WONK', 'opsz'],
});

const plexSans = IBM_Plex_Sans({
  subsets: ['latin', 'latin-ext'],
  weight: ['400', '500', '600', '700'],
  variable: '--font-plex-sans',
  display: 'swap',
});

const plexMono = IBM_Plex_Mono({
  subsets: ['latin', 'latin-ext'],
  weight: ['400', '500'],
  variable: '--font-plex-mono',
  display: 'swap',
});

export const metadata: Metadata = {
  metadataBase: new URL('https://mevzudar.com'),
  title: {
    default: 'Mevzudar — Hukuk Mevzuatı Platformu',
    template: '%s · Mevzudar',
  },
  description:
    'Resmî Gazete ve mevzuat kaynaklarını her gün takip eder, değişikliği hukukçunun okuyacağı biçimde özetler, onayınızdan sonra müvekkilinize sizin adınıza yazar.',
  keywords: [
    'mevzuat takibi',
    'Resmî Gazete takip',
    'hukuk bürosu yazılımı',
    'mevzuat değişikliği bildirimi',
    'müvekkil bilgilendirme',
    'KVKK uyum',
  ],
  applicationName: 'Mevzudar',
  authors: [{ name: 'Mevzudar' }],
  // A citation like "RG 33364" or a date is not a phone number; iOS underlining
  // them as one is a small, constant wrongness on a legal page.
  formatDetection: { telephone: false, address: false, email: false },
  openGraph: {
    type: 'website',
    locale: 'tr_TR',
    siteName: 'Mevzudar',
    title: 'Mevzudar — Hukuk Mevzuatı Platformu',
    description:
      'Mevzuat değişikliğini siz aramadan bulur, özetler ve onayınızla müvekkilinize ulaştırır.',
  },
  twitter: {
    card: 'summary_large_image',
    title: 'Mevzudar — Hukuk Mevzuatı Platformu',
    description:
      'Mevzuat değişikliğini siz aramadan bulur, özetler ve onayınızla müvekkilinize ulaştırır.',
  },
  robots: { index: true, follow: true },
};

export const viewport: Viewport = {
  themeColor: '#151515',
  colorScheme: 'dark',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html
      lang="tr"
      className={`${fraunces.variable} ${plexSans.variable} ${plexMono.variable}`}
    >
      <body className="antialiased">
        {/* First stop for a keyboard: past the navigation, straight to the page. */}
        <a
          href="#icerik"
          className="sr-only z-[100] rounded-full bg-white px-5 py-3 text-[14px] font-semibold text-ink-900 focus:not-sr-only focus:fixed focus:left-4 focus:top-4"
        >
          İçeriğe geç
        </a>
        {/* Without JavaScript nothing would ever mark a reveal as seen, and every
            animated section would stay invisible. Show them all instead. */}
        <noscript
          dangerouslySetInnerHTML={{
            __html:
              '<style>.reveal,.reveal-print{opacity:1!important;transform:none!important;clip-path:none!important}</style>',
          }}
        />
        {children}
        <CookieConsent />
      </body>
    </html>
  );
}
