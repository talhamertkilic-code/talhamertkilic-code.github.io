'use client';

import type { ReactNode } from 'react';
import type { OptionalCategory } from '@/lib/consent';
import { useConsent } from './useConsent';

/**
 * Renders its children only after the visitor agreed to the category.
 *
 * The way an optional tool is added to this site: register its cookies in
 * `CATEGORIES` (lib/consent.ts), then wrap its script -
 *
 *   <ConsentGate category="analytics"><Script src="…" /></ConsentGate>
 *
 * - so it is not in the page at all until there is consent, rather than loaded
 * and asked to behave. Withdrawing consent unmounts it on the next render.
 */
export function ConsentGate({ category, children }: { category: OptionalCategory; children: ReactNode }) {
  const { choice } = useConsent();
  return choice?.[category] ? <>{children}</> : null;
}

/** The footer's and the policy page's way back into the dialog. */
export { CookiePreferencesButton } from './CookiePreferencesButton';
