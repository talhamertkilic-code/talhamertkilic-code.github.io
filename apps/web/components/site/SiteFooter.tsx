import Link from 'next/link';
import { Logo } from '@/components/ui/Logo';
import { CookiePreferencesButton } from '@/components/consent/CookiePreferencesButton';
import { COMPANY } from '@/lib/company';
import { CONTACT } from '@/lib/product';

/**
 * The footer every public page ends on.
 *
 * The legal column is the one that earns this its own component: the terms,
 * the KVKK notice, the cookie policy and the "Çerez tercihleri" control have to
 * be reachable from every page, not only from the landing page, and a footer
 * copied into each page is a footer that drifts.
 */

const COLUMNS: { title: string; links: { href: string; label: string }[] }[] = [
  {
    title: 'Ürün',
    links: [
      { href: '/#nasil', label: 'Nasıl çalışır' },
      { href: '/#kaynaklar', label: 'Kaynaklar' },
      { href: '/#stiller', label: 'Özet stilleri' },
      { href: '/#fiyat', label: 'Fiyatlandırma' },
      { href: '/#sss', label: 'Sık sorulanlar' },
    ],
  },
  {
    title: 'Kurumsal',
    links: [
      { href: '/guvenlik', label: 'Güvenlik' },
      { href: '/bot', label: 'Tarayıcımız' },
      { href: '/iletisim', label: 'İletişim ve künye' },
      { href: '/yasal/alt-isleyenler', label: 'Alt veri işleyenler' },
    ],
  },
  {
    title: 'Yasal',
    links: [
      { href: '/yasal/kullanim-kosullari', label: 'Kullanım Koşulları' },
      { href: '/yasal/kvkk-aydinlatma', label: 'KVKK Aydınlatma Metni' },
      { href: '/yasal/gizlilik', label: 'Gizlilik Politikası' },
      { href: '/yasal/cerez-politikasi', label: 'Çerez Politikası' },
      { href: '/yasal/veri-isleme-sozlesmesi', label: 'Veri İşleyen Sözleşmesi' },
      { href: '/yasal', label: 'Tüm yasal metinler' },
    ],
  },
];

export function SiteFooter() {
  const linkClass = 'text-text-on-ink-muted transition-colors duration-300 hover:text-text-on-ink';

  return (
    <footer className="border-t border-white/8 bg-ink-900 py-14 text-text-on-ink">
      <div className="mx-auto max-w-[1240px] px-5 sm:px-8">
        <div className="flex flex-col gap-12 lg:flex-row lg:items-start lg:justify-between">
          <div className="max-w-[34ch]">
            <Link href="/" aria-label="Mevzudar ana sayfa" className="inline-block">
              <Logo className="h-[24px] w-auto" />
            </Link>
            <p className="mt-5 text-[13.5px] leading-[1.7] text-text-on-ink-muted">
              Türkiye mevzuatını her gün takip eder, hukukçunun okuyacağı biçimde özetler ve
              yalnızca onayınızla müvekkilinize ulaştırır.
            </p>
            <ul className="mt-6 space-y-2 text-[13.5px]">
              <li>
                <a href={`mailto:${CONTACT.email}`} className={linkClass}>
                  {CONTACT.email}
                </a>
              </li>
              <li>
                <a href={CONTACT.instagram} target="_blank" rel="noreferrer" className={linkClass}>
                  Instagram
                </a>
              </li>
            </ul>
          </div>

          <div className="grid grid-cols-2 gap-10 sm:grid-cols-3 sm:gap-14">
            {COLUMNS.map((column) => (
              <nav key={column.title} aria-label={column.title}>
                <p className="eyebrow mb-4 text-text-on-ink-muted">{column.title}</p>
                <ul className="space-y-2.5 text-[13.5px]">
                  {column.links.map((link) => (
                    <li key={link.href}>
                      {/* /bot is answered by the API (apps/api/src/bot-page.ts), not by
                          a route in this app, so it is a plain page load. */}
                      {link.href === '/bot' ? (
                        <a href={link.href} className={linkClass}>
                          {link.label}
                        </a>
                      ) : (
                        <Link href={link.href} className={linkClass}>
                          {link.label}
                        </Link>
                      )}
                    </li>
                  ))}
                </ul>
              </nav>
            ))}
          </div>
        </div>

        <div className="rule-seal my-10" />

        <div className="flex flex-col gap-4 text-[12.5px] text-text-on-ink-muted lg:flex-row lg:items-center lg:justify-between">
          <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
            <p>
              © {new Date().getFullYear()} {COMPANY.legalNameTr ?? COMPANY.brandTr}. Tüm hakları saklıdır.
            </p>
            <CookiePreferencesButton className="underline-offset-4 transition-colors duration-300 hover:text-text-on-ink hover:underline" />
            <Link href="/yasal/kvkk-basvuru" className="underline-offset-4 transition-colors duration-300 hover:text-text-on-ink hover:underline">
              KVKK başvurusu
            </Link>
          </div>
          <p className="cite">Mevzudar hukuki danışmanlık vermez; mevzuatı takip eder ve özetler.</p>
        </div>
      </div>
    </footer>
  );
}
