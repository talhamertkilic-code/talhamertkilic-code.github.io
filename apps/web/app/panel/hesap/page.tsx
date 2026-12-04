import { Shell } from '@/components/panel/Shell';
import { AccountScreen } from '@/components/panel/AccountScreen';

export const metadata = { title: 'Hesabım' };

export default function AccountPage() {
  return (
    // A description, not the username: this is a server component and the
    // real one now lives behind `GET /ben`, in the client panel context - the
    // account screen below shows it prominently in its own "Giriş adı" field.
    <Shell title="Hesabım" lede="Giriş adınız, güvenliğiniz ve bildirim tercihleriniz">
      <AccountScreen />
    </Shell>
  );
}
