import { Shell } from '@/components/panel/Shell';
import { CalendarScreen } from '@/components/panel/CalendarScreen';

export const metadata = { title: 'Uyum takvimi' };

export default function CalendarPage() {
  return (
    <Shell
      title="Uyum takvimi"
      lede="Takip ettiğiniz mevzuatın yürürlük ve son tarihleri — her tarih, onu belirleyen cümleyle"
    >
      <CalendarScreen />
    </Shell>
  );
}
