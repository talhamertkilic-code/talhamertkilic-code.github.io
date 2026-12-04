import { Shell } from '@/components/panel/Shell';
import { ClientsScreen } from '@/components/panel/ClientsScreen';

export const metadata = { title: 'Müvekkiller' };

export default function ClientsPage() {
  return (
    <Shell
      title="Müvekkiller"
      lede="E-posta, segment ve profil — kime, hangi yayını önereceğimiz buradan belirlenir"
    >
      {/* No "add" button in the header: the list owns that flow, and two buttons
          with the same label on one screen is the confusion this panel avoids. */}
      <ClientsScreen />
    </Shell>
  );
}
