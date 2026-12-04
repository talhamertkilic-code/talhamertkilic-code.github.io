'use client';

import type { ReactNode } from 'react';
import { openCookiePreferences } from '@/lib/consent';

/**
 * Opens the cookie preferences from anywhere on the site.
 *
 * A button, not a link: it changes nothing about where you are, and a screen
 * reader should announce it as the control it is.
 */
export function CookiePreferencesButton({
  className = '',
  children = 'Çerez tercihleri',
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
