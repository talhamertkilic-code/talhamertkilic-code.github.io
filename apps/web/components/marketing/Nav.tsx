'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { Logo } from '@/components/ui/Logo';

// Absolute (`/#…`) so the bar works on the legal pages too: on the landing page
// the browser still treats them as in-page jumps.
const LINKS = [
  { href: '/#nasil', label: 'Nasıl çalışır' },
  { href: '/#ozellikler', label: 'Her gün' },
  { href: '/#kaynaklar', label: 'Kaynaklar' },
  { href: '/#stiller', label: 'Özet stilleri' },
  { href: '/#guven', label: 'Güvenlik' },
  { href: '/#fiyat', label: 'Fiyatlandırma' },
];

export function Nav() {
  const [lifted, setLifted] = useState(false);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    // The bar only earns its background once the hero has started to leave;
    // over the hero it should be glass so the artwork reads uninterrupted.
    const onScroll = () => setLifted(window.scrollY > 24);
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  return (
    <header
      className={`fixed inset-x-0 top-0 z-50 transition-[background-color,border-color,backdrop-filter] duration-500 ${
        lifted
          ? 'border-b border-white/8 bg-ink-900/82 backdrop-blur-xl'
          : 'border-b border-transparent bg-transparent'
      }`}
    >
      <div className="mx-auto flex h-[72px] max-w-[1240px] items-center justify-between gap-6 px-5 sm:px-8">
        <Link href="/" className="group flex shrink-0 items-center" aria-label="Mevzudar ana sayfa">
          <Logo priority className="h-[26px] w-auto transition-opacity duration-300 group-hover:opacity-85" />
        </Link>

        <nav className="hidden items-center gap-1 lg:flex" aria-label="Ana menü">
          {LINKS.map((link) => (
            <a
              key={link.href}
              href={link.href}
              className="relative rounded-full px-3.5 py-2 text-[13.5px] text-text-on-ink-muted transition-colors duration-300 hover:text-text-on-ink"
            >
              {link.label}
            </a>
          ))}
        </nav>

        <div className="flex items-center gap-2.5">
          <Link
            href="/giris"
            className="hidden rounded-full px-4 py-2 text-[13.5px] text-text-on-ink-muted transition-colors duration-300 hover:text-text-on-ink sm:block"
          >
            Giriş
          </Link>
          {/* Two labels, one button. At 390px the full sentence wraps onto a
              second line and pushes the logo into the burger; the short form
              keeps the bar one line tall without losing the offer. */}
          <Link
            href="/#fiyat"
            className="glass-sweep group relative whitespace-nowrap rounded-full bg-white px-4 py-2.5 text-[13px] font-medium text-ink-900 transition-transform duration-300 hover:-translate-y-0.5 sm:px-5 sm:text-[13.5px]"
          >
            <span className="relative z-10 sm:hidden">Ücretsiz dene</span>
            <span className="relative z-10 hidden sm:inline">5 gün ücretsiz dene</span>
          </Link>

          <button
            type="button"
            onClick={() => setOpen((v) => !v)}
            aria-expanded={open}
            aria-label="Menüyü aç"
            className="flex h-9 w-9 items-center justify-center rounded-full border border-white/12 lg:hidden"
          >
            <span className="relative block h-[9px] w-[15px]">
              <span
                className={`absolute inset-x-0 top-0 h-[1.5px] bg-current transition-transform duration-300 ${open ? 'translate-y-[4px] rotate-45' : ''}`}
              />
              <span
                className={`absolute inset-x-0 bottom-0 h-[1.5px] bg-current transition-transform duration-300 ${open ? '-translate-y-[3.5px] -rotate-45' : ''}`}
              />
            </span>
          </button>
        </div>
      </div>

      {/* Mobile sheet. Height-animated so it slides rather than snapping. */}
      <div
        className={`overflow-hidden border-t border-white/6 bg-ink-900/95 backdrop-blur-xl transition-[max-height,opacity] duration-500 lg:hidden ${
          open ? 'max-h-[420px] opacity-100' : 'max-h-0 opacity-0'
        }`}
      >
        <nav className="mx-auto flex max-w-[1240px] flex-col px-5 py-3 sm:px-8">
          {LINKS.map((link, i) => (
            <a
              key={link.href}
              href={link.href}
              onClick={() => setOpen(false)}
              style={{ transitionDelay: `${open ? i * 45 : 0}ms` }}
              className={`border-b border-white/5 py-3.5 text-[15px] text-text-on-ink-muted transition-all duration-500 hover:text-text-on-ink ${
                open ? 'translate-x-0 opacity-100' : '-translate-x-3 opacity-0'
              }`}
            >
              {link.label}
            </a>
          ))}
          <Link href="/giris" onClick={() => setOpen(false)} className="py-3.5 text-[15px]">
            Giriş
          </Link>
        </nav>
      </div>
    </header>
  );
}
