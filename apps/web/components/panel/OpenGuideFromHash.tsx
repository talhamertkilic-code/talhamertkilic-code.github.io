'use client';

import { useEffect } from 'react';

/**
 * Opens the help entry the address points at - `/panel/yardim#posta-kutusu`.
 *
 * Other screens link straight to one answer ("Adım adım anlatım" on the mailbox
 * card), and the entries are closed `<details>`. A browser scrolls to a closed
 * one on a fresh load but does not open it, and a client-side navigation does
 * neither: the lawyer landed on a list of closed questions, which is exactly
 * the moment they needed the one that was asked for.
 */
export function OpenGuideFromHash() {
  useEffect(() => {
    function open() {
      const id = decodeURIComponent(window.location.hash.slice(1));
      if (!id) return;
      const target = document.getElementById(id);
      if (target instanceof HTMLDetailsElement) {
        target.open = true;
        target.scrollIntoView({ block: 'start' });
      }
    }
    open();
    window.addEventListener('hashchange', open);
    return () => window.removeEventListener('hashchange', open);
  }, []);
  return null;
}
