import { Suspense } from 'react';
import { Shell } from '@/components/panel/Shell';
import { SettingsScreen } from '@/components/panel/SettingsScreen';

export const metadata = { title: 'Ayarlar' };

export default function SettingsPage() {
  return (
    <Shell title="Ayarlar" lede="Posta kutusu, sözleşmeler ve paket">
      {/* The screen reads `?posta=` from the Google callback; reading search
          params needs a Suspense boundary to prerender. */}
      <Suspense fallback={null}>
        <SettingsScreen />
      </Suspense>
    </Shell>
  );
}
