import { Shell } from '@/components/panel/Shell';
import { ChangeInbox } from '@/components/panel/ChangeInbox';
import { Onboarding } from '@/components/panel/Onboarding';
import { UpcomingDeadlines } from '@/components/panel/UpcomingDeadlines';
import { CHANGES } from '@/lib/panel-data';

export const metadata = { title: 'Yayımlananlar' };

export default function PanelPage() {
  const waiting = CHANGES.filter((c) => c.status === 'pending_review').length;

  return (
    <Shell
      title="Yayımlananlar"
      lede={waiting > 0 ? `${waiting} yayın incelemenizi bekliyor` : 'İncelenmemiş yayın yok'}
    >
      <Onboarding />
      <UpcomingDeadlines />
      <ChangeInbox />
    </Shell>
  );
}
