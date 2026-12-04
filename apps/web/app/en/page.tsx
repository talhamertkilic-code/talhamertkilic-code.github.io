import type { Metadata } from 'next';
import { LandingPage } from '@/components/marketing/LandingPage';
import { landingMetadata } from '@/lib/copy/metadata';

/**
 * The same landing page in English. The Turkish site keeps the addresses it
 * has always had; the other two languages live under a prefix.
 */
export const metadata: Metadata = landingMetadata('en');

export default function EnglishHome() {
  return <LandingPage locale="en" />;
}
