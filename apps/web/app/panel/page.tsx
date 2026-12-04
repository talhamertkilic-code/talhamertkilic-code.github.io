import { Shell } from '@/components/panel/Shell';
import { ChangeInbox } from '@/components/panel/ChangeInbox';
import { Onboarding } from '@/components/panel/Onboarding';
import { UpcomingDeadlines } from '@/components/panel/UpcomingDeadlines';
import { InboxLede } from '@/components/panel/InboxLede';
import { TodayStrip } from '@/components/panel/TodayStrip';

export const metadata = { title: 'Yayımlananlar' };

export default function PanelPage() {
  return (
    <Shell title="Yayımlananlar" lede={<InboxLede />}>
      <TodayStrip />
      <Onboarding />
      <UpcomingDeadlines />
      <ChangeInbox />
    </Shell>
  );
}
