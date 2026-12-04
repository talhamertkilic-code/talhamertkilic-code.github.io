'use client';

import Link from 'next/link';
import { useEffect } from 'react';

/**
 * Something below the root layout threw while rendering.
 *
 * The page keeps the site's chrome (this renders inside the root layout) and
 * says three things: it is our fault, trying again is safe, and here is a code
 * support can find. The digest is the only detail shown - an error message can
 * carry a query or an address, and this screen may be photographed.
 */
export default function RouteError({
  error,
  retry,
}: {
  error: Error & { digest?: string };
  retry: () => void;
}) {
  useEffect(() => {
    // Server errors are already in the server log under this digest; a client
    // error is only visible in the console, which is where support will ask.
    console.error(error);
  }, [error]);

  return (
    <main id="icerik" className="grain relative isolate flex min-h-screen items-center bg-ink-900 text-text-on-ink">
      <div aria-hidden className="ruled pointer-events-none absolute inset-0 -z-10 text-white opacity-40" />
      <div className="mx-auto w-full max-w-[860px] px-5 py-24 sm:px-8">
        <div className="mb-6 flex items-center gap-3">
          <span className="rail-number text-seal-400">§500</span>
          <span aria-hidden className="h-px w-9 bg-seal-500/45" />
          <span className="eyebrow text-text-on-ink-muted">Beklenmeyen hata</span>
        </div>
        <h1 className="display text-[clamp(2.2rem,5.4vw,3.8rem)]">
          Bir şey <span className="seal-text">ters gitti</span>.
        </h1>
        <p className="mt-5 max-w-[56ch] text-[16.5px] leading-[1.72] text-text-on-ink-muted">
          Hata bizde. Sayfayı yeniden denemek güvenlidir: yarım kalmış bir işlem tekrarlanmaz, onaylanmamış hiçbir
          e-posta gönderilmez.
        </p>
        {error.digest && (
          <p className="cite mt-4 text-text-on-ink-muted">
            başvuru kodu: <span className="text-text-on-ink">{error.digest}</span>
          </p>
        )}
        <div className="mt-9 flex flex-wrap gap-3">
          <button
            type="button"
            onClick={() => retry()}
            className="glass-sweep rounded-full bg-white px-6 py-3.5 text-[14.5px] font-semibold text-ink-900 transition-transform duration-300 hover:-translate-y-0.5"
          >
            <span className="relative z-10">Yeniden dene</span>
          </button>
          <Link
            href="/"
            className="rounded-full border border-white/14 px-6 py-3.5 text-[14.5px] text-text-on-ink transition-colors hover:border-white/30 hover:bg-white/[0.04]"
          >
            Ana sayfa
          </Link>
          <a
            href="mailto:infomevzudar@gmail.com?subject=Hata%20bildirimi"
            className="rounded-full border border-white/14 px-6 py-3.5 text-[14.5px] text-text-on-ink transition-colors hover:border-white/30 hover:bg-white/[0.04]"
          >
            Bize bildirin
          </a>
        </div>
      </div>
    </main>
  );
}
