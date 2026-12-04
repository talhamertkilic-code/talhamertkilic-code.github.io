'use client';

import { useSearchParams } from 'next/navigation';

/** Confirms a sign-out, so the login screen after "Çıkış yap" does not read as an error. */
export function SignedOutNotice() {
  const params = useSearchParams();
  if (params.get('cikis') !== '1') return null;
  return (
    <p role="status" className="rounded-xl border border-verdict-500/30 bg-verdict-500/[0.06] px-4 py-3 text-[13px] text-text-on-paper">
      Çıkış yaptınız. Oturumunuz bu cihazda kapandı.
    </p>
  );
}
