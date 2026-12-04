import { Suspense } from 'react';
import { Shell } from '@/components/panel/Shell';
import { PackageScreen } from '@/components/panel/PackageScreen';

export const metadata = { title: 'Paket ve ödeme' };

export default function PackagePage() {
  return (
    <Shell title="Paket ve ödeme" lede="Paketiniz, kullanımınız, ödeme ve faturalar">
      {/* `?paket=&ozellik=` come from the upgrade dialog; reading them needs Suspense to prerender. */}
      <Suspense fallback={null}>
        <PackageScreen />
      </Suspense>
    </Shell>
  );
}
