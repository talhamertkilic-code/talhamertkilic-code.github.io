import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { PanelProvider } from '@/components/panel/PanelContext';

/**
 * Everything behind sign-in.
 *
 * Not for search engines: a crawler that indexed the panel would index a login
 * wall at best, and a firm's working screen at worst. `robots.ts` keeps them
 * out of the path as well; this is the belt to that brace.
 */
export const metadata: Metadata = {
  robots: { index: false, follow: false, nocache: true },
};

export default function PanelLayout({ children }: { children: ReactNode }) {
  return <PanelProvider>{children}</PanelProvider>;
}
