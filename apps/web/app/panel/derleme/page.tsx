import { Shell } from '@/components/panel/Shell';
import { WeeklyCompilation } from '@/components/panel/WeeklyCompilation';

export const metadata = { title: 'Haftalık derleme' };

export default function CompilationPage() {
  return (
    <Shell title="Haftalık derleme" lede="Haftanın onaylanan yazıları, sitenizde tek yazı olarak">
      <WeeklyCompilation />
    </Shell>
  );
}
