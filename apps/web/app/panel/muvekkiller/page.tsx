import { Shell } from '@/components/panel/Shell';
import { ClientList } from '@/components/panel/ClientList';

export const metadata = { title: 'Müvekkiller' };

export default function ClientsPage() {
  return (
    <Shell
      title="Müvekkiller"
      lede="Kime, hangi konuda yazdığınız buradan belirlenir"
      actions={
        <button
          type="button"
          className="seal-gradient glass-sweep rounded-full px-4 py-2.5 text-[13.5px] font-semibold text-white transition-transform duration-300 hover:-translate-y-0.5"
        >
          <span className="relative z-10">Müvekkil ekle</span>
        </button>
      }
    >
      <ClientList />
    </Shell>
  );
}
