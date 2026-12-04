import type { Metadata } from 'next';
import { LandingPage } from '@/components/marketing/LandingPage';
import { landingMetadata } from '@/lib/copy/metadata';

export const metadata: Metadata = landingMetadata('tr');

export default function Home() {
  return <LandingPage locale="tr" />;
}
