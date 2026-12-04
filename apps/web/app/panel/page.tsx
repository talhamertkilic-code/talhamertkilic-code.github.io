import { Shell } from '@/components/panel/Shell';
import { DraftInbox } from '@/components/panel/DraftInbox';
import { DRAFTS } from '@/lib/panel-data';

export const metadata = { title: 'Taslaklar' };

export default function PanelPage() {
  const waiting = DRAFTS.filter((d) => d.status === 'pending_review').length;

  return (
    <Shell
      title="Taslaklar"
      lede={
        waiting > 0
          ? `${waiting} taslak onayınızı bekliyor`
          : 'Onay bekleyen taslak yok'
      }
    >
      <DraftInbox />
    </Shell>
  );
}
