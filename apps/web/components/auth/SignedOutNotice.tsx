'use client';

import { useSearchParams } from 'next/navigation';
import { useEffect } from 'react';
import { signOut } from '@/lib/api';

/**
 * Confirms a sign-out, so the login screen reads as the reason it happened
 * rather than as an unexplained error.
 *
 * Two reasons land here: "Çıkış yap" (`cikis=1`), and the panel discovering
 * the session no longer holds - `GET /ben` answering 401 or "this account has
 * no firm" (`durum=oturum-bitti`), which is a different sentence because
 * "you signed out" would not be true. A third since 2026-10-05: the member
 * changed their password in the panel (`durum=sifre-degisti`), which ends every
 * session, this one included.
 *
 * `cikis=1` is also where signing out happens. Every "Çıkış yap" in the panel
 * links here, and until 2026-10-09 this page only said the session had ended
 * while the session stayed in local storage and the refresh token stayed live.
 * `signOut` is idempotent, so a reload of this page or a session already
 * cleared by the caller costs nothing.
 */
export function SignedOutNotice() {
  const params = useSearchParams();
  const durum = params.get('durum');
  const signingOut = params.get('cikis') === '1';

  useEffect(() => {
    if (signingOut) void signOut();
  }, [signingOut]);

  if (signingOut) {
    return (
      <p role="status" className="rounded-xl border border-verdict-500/30 bg-verdict-500/[0.06] px-4 py-3 text-[13px] text-text-on-paper">
        Çıkış yaptınız. Oturumunuz bu cihazda kapandı.
      </p>
    );
  }

  if (durum === 'sifre-degisti') {
    return (
      <p role="status" className="rounded-xl border border-verdict-500/30 bg-verdict-500/[0.06] px-4 py-3 text-[13px] text-text-on-paper">
        Şifreniz değiştirildi ve bütün oturumlarınız kapatıldı. Yeni şifrenizle giriş yapın.
      </p>
    );
  }

  if (durum === 'oturum-bitti') {
    return (
      <p role="status" className="rounded-xl border border-brass-400/30 bg-brass-400/[0.07] px-4 py-3 text-[13px] text-text-on-paper">
        Oturumunuz sona erdi. Yeniden giriş yapın.
      </p>
    );
  }

  return null;
}
