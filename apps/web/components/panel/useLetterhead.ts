'use client';

import { useMemo, useSyncExternalStore } from 'react';
import type { Letterhead } from '@/lib/export/article';
import { LETTERHEAD_EVENT, parseLetterhead, readLetterheadRaw } from '@/lib/letterhead';

/**
 * The letterhead kept in this browser, read the way the consent cookie is:
 * from the store itself rather than copied into state. The server has none to
 * read, so it renders "no letterhead" and the browser fills it in.
 */

function subscribe(onChange: () => void): () => void {
  window.addEventListener(LETTERHEAD_EVENT, onChange);
  // Another tab saving it fires `storage` here.
  window.addEventListener('storage', onChange);
  return () => {
    window.removeEventListener(LETTERHEAD_EVENT, onChange);
    window.removeEventListener('storage', onChange);
  };
}

const getServerSnapshot = () => '';

export function useLetterhead(): Letterhead {
  const raw = useSyncExternalStore(subscribe, readLetterheadRaw, getServerSnapshot);
  return useMemo(() => parseLetterhead(raw), [raw]);
}
