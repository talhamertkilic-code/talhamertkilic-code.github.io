'use client';

import { useMemo, useSyncExternalStore } from 'react';
import { CONSENT_EVENT, parseChoice, readConsentCookie, type ConsentChoice } from '@/lib/consent';

/**
 * The visitor's stored choice, read from the cookie and kept in step with it.
 *
 * `useSyncExternalStore` rather than state set in an effect: the cookie is the
 * source of truth, and every banner, gate and settings page reads the same one.
 * On the server there is no cookie to read, so the server snapshot is a
 * sentinel and nothing consent-dependent renders until the browser has looked.
 */

const SERVER = 'server-snapshot';

function subscribe(onChange: () => void): () => void {
  window.addEventListener(CONSENT_EVENT, onChange);
  // Another tab changing the choice does not fire our event; focus is a cheap,
  // reliable moment to look again.
  window.addEventListener('focus', onChange);
  return () => {
    window.removeEventListener(CONSENT_EVENT, onChange);
    window.removeEventListener('focus', onChange);
  };
}

const getSnapshot = () => readConsentCookie(document.cookie) ?? '';
const getServerSnapshot = () => SERVER;

export function useConsent(): { ready: boolean; choice: ConsentChoice | null } {
  const raw = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
  return useMemo(
    () => (raw === SERVER ? { ready: false, choice: null } : { ready: true, choice: parseChoice(raw) }),
    [raw],
  );
}
