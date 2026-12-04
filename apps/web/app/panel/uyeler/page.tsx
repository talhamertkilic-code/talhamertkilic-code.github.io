import { Shell } from '@/components/panel/Shell';
import { ORG } from '@/lib/panel-data';

export const metadata = { title: 'Ekip' };

/**
 * Seats and roles.
 *
 * The seat count is shown as a bar rather than as "3/6" alone, because the
 * question behind it is "can I invite one more" and a bar answers that without
 * arithmetic. Pending invitations occupy a seat and are listed among the
 * members for the same reason - the limit counts them, so the screen must too.
 */

const MEMBERS = [
  { name: 'Av. Talha Kılıç', email: 'talha@ornekhukuk.com', roleTr: 'Yönetici', state: 'active' as const },
  { name: 'Av. Selin Aydın', email: 'selin@ornekhukuk.com', roleTr: 'Hukukçu', state: 'active' as const },
  { name: 'Deniz Yılmaz', email: 'deniz@ornekhukuk.com', roleTr: 'Asistan', state: 'active' as const },
  { name: null, email: 'yeni.avukat@ornekhukuk.com', roleTr: 'Hukukçu', state: 'invited' as const },
];

const ROLE_NOTE: Record<string, string> = {
  Yönetici: 'Her şeyi yapabilir; posta kutusu bağlar, üye davet eder',
  Hukukçu: 'Taslak düzenler ve onaylar',
  Asistan: 'Taslak okur ve düzenler, onaylayamaz',
};

export default function TeamPage() {
  const used = MEMBERS.length;
  const percent = Math.min(100, Math.round((used / ORG.seatsTotal) * 100));

  return (
    <Shell
      title="Ekip"
      lede={`${used} / ${ORG.seatsTotal} koltuk kullanılıyor`}
      actions={
        <button
          type="button"
          disabled={used >= ORG.seatsTotal}
          className="seal-gradient glass-sweep rounded-full px-4 py-2.5 text-[13.5px] font-semibold text-white transition-transform duration-300 hover:-translate-y-0.5 disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:translate-y-0"
        >
          <span className="relative z-10">Üye davet et</span>
        </button>
      }
    >
      <div className="mx-auto max-w-[860px] space-y-6">
        <section className="rounded-card border border-black/8 bg-paper-50 p-5">
          <div className="flex items-baseline justify-between gap-3">
            <p className="text-[14px] text-text-on-paper">Koltuklar</p>
            <p className="cite text-text-on-paper-muted">
              {used} / {ORG.seatsTotal} · {ORG.planTr}
            </p>
          </div>
          <div className="mt-3 h-2 overflow-hidden rounded-full bg-black/[0.07]">
            <div
              className="seal-gradient h-full rounded-full transition-[width] duration-700 ease-[cubic-bezier(0.16,1,0.3,1)]"
              style={{ width: `${percent}%` }}
            />
          </div>
          <p className="mt-2.5 text-[12.5px] text-text-on-paper-muted">
            Bekleyen davetler de koltuk tutar. Bir daveti iptal ederek yer açabilirsiniz.
          </p>
        </section>

        <section className="overflow-hidden rounded-card border border-black/8 bg-paper-50">
          <ul className="divide-y divide-black/6">
            {MEMBERS.map((member) => (
              <li key={member.email} className="flex flex-wrap items-center gap-4 px-5 py-4">
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-black/[0.06] text-[12px] font-semibold text-text-on-paper">
                  {(member.name ?? member.email)
                    .replace(/^Av\.\s*/i, '')
                    .split(/[\s.@]+/)
                    .slice(0, 2)
                    .map((part) => part[0] ?? '')
                    .join('')
                    .toUpperCase()}
                </span>

                <div className="min-w-0 flex-1">
                  <p className="truncate text-[14px] text-text-on-paper">
                    {member.name ?? member.email}
                    {member.state === 'invited' && (
                      <span className="cite ml-2 rounded-full bg-brass-400/15 px-2 py-0.5 text-brass-500">
                        davet bekliyor
                      </span>
                    )}
                  </p>
                  {member.name && <p className="cite truncate text-text-on-paper-muted">{member.email}</p>}
                </div>

                <div className="shrink-0 text-right">
                  <p className="text-[13.5px] text-text-on-paper">{member.roleTr}</p>
                  <p className="cite text-text-on-paper-muted">{ROLE_NOTE[member.roleTr]}</p>
                </div>
              </li>
            ))}
          </ul>
        </section>

        <p className="text-[12.5px] leading-[1.7] text-text-on-paper-muted">
          Son yönetici hesaptan çıkarılamaz ve rolü düşürülemez. Bu kural veritabanında
          zorunludur: yöneticisiz kalmış bir büronun posta kutusu bağlayacak, üye davet edecek
          ya da KVKK başvurusu cevaplayacak kimsesi olmaz.
        </p>
      </div>
    </Shell>
  );
}
