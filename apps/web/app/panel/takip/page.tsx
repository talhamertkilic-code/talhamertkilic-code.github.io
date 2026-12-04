import { Shell } from '@/components/panel/Shell';
import { WatchList } from '@/components/panel/WatchList';

export const metadata = { title: 'Takip listesi' };

export default function WatchListPage() {
  return (
    <Shell title="Takip listesi" lede="Takip ettiğiniz kanunlar ve onlara dokunan her yayın">
      <WatchList />
    </Shell>
  );
}
