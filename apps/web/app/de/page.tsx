import type { Metadata } from 'next';
import { LandingPage } from '@/components/marketing/LandingPage';
import { landingMetadata } from '@/lib/copy/metadata';

export const metadata: Metadata = landingMetadata('de');

export default function GermanHome() {
  return <LandingPage locale="de" />;
}
