'use client';

import type { ReactNode } from 'react';
import { ASKS_CONSENT, openCookiePreferences } from '@/lib/consent';

/**
 * Opens the cookie preferences from anywhere on the site.
 *
 * A button, not a link: it changes nothing about where you are, and a screen
 * reader should announce it as the control it is.
 */
export function CookiePreferencesButton({
  className = '',
  children = ASKS_CONSENT ? 'Çerez tercihleri' : 'Çerezler',
}: {
  className?: string;
  children?: ReactNode;
}) {
  return (
    <button type="button" onClick={openCookiePreferences} className={className}>
      {children}
    </button>
  );
}
