import Link from 'next/link';
import type { ReactNode } from 'react';
import { Logo } from '@/components/ui/Logo';

/**
 * The frame around signing in and signing up.
 *
 * Split rather than centred: the form sits on paper at a comfortable reading
 * width, and the dark half carries the one argument that matters at this exact
 * moment - what the visitor is about to get, and what it costs to find out.
 *
 * The dark panel is hidden below lg. On a phone the form is the whole job and
 * a decorative column above it would only push it under the fold.
 */
export function AuthShell({
  children,
  title,
  lede,
  aside,
  footer,
}: {
  children: ReactNode;
  title: string;
  lede: string;
  aside: ReactNode;
  footer: ReactNode;
}) {
  return (
    <div className="min-h-screen lg:grid lg:grid-cols-[minmax(0,1fr)_minmax(0,0.85fr)]">
      {/* ------------------------------- form -------------------------------- */}
      <div className="flex min-h-screen flex-col bg-paper-100 px-5 py-8 [color-scheme:light] sm:px-10 lg:min-h-0 lg:px-16 lg:py-12">
        <Link href="/" className="mb-auto inline-flex w-fit rounded-lg bg-ink-900 px-3 py-2" aria-label="Mevzudar ana sayfa">
          <Logo priority className="h-[22px] w-auto" />
        </Link>

        <main id="icerik" className="mx-auto w-full max-w-[420px] py-12">
          <h1 className="display text-[32px] leading-[1.14] text-text-on-paper">{title}</h1>
          <p className="mt-3 text-[14.5px] leading-[1.7] text-text-on-paper-muted">{lede}</p>

          <div className="mt-8">{children}</div>
        </main>

        <div className="mt-auto flex flex-wrap items-center justify-between gap-x-6 gap-y-2 text-[13px] text-text-on-paper-muted">
          <div>{footer}</div>
          <nav aria-label="Yasal" className="flex gap-4 text-[12px]">
            <Link href="/yasal/kullanim-kosullari" className="hover:text-text-on-paper">Koşullar</Link>
            <Link href="/yasal/kvkk-aydinlatma" className="hover:text-text-on-paper">KVKK</Link>
            <Link href="/iletisim" className="hover:text-text-on-paper">İletişim</Link>
          </nav>
        </div>
      </div>

      {/* ------------------------------- aside ------------------------------- */}
      <aside className="grain relative isolate hidden overflow-hidden bg-ink-900 lg:flex lg:flex-col lg:justify-center lg:px-14">
        <div
          aria-hidden
          className="pointer-events-none absolute -right-[30%] top-[8%] -z-10 h-[560px] w-[560px] rounded-full opacity-[0.18] blur-[120px]"
          style={{ background: 'radial-gradient(circle, #F61B31 0%, #AD0A1A 45%, transparent 72%)' }}
        />
        <div aria-hidden className="ruled pointer-events-none absolute inset-0 -z-10 text-white opacity-50" />
        {aside}
      </aside>
    </div>
  );
}
