import { Shell } from '@/components/panel/Shell';
import { AccountScreen } from '@/components/panel/AccountScreen';
import { CURRENT_USER } from '@/lib/panel-data';

export const metadata = { title: 'Hesabım' };

export default function AccountPage() {
  return (
    <Shell title="Hesabım" lede={CURRENT_USER.email}>
      <AccountScreen />
    </Shell>
  );
}
