'use client';

import { useState } from 'react';
import { Dialog, DialogButton } from '@/components/ui/Dialog';
import { MEMBERS, type Member } from '@/lib/panel-data';
import { limitReached } from '@/lib/plan';
import { LockedFeature } from './LockedFeature';
import { Shell } from './Shell';
import { usePanel } from './PanelContext';

/**
 * Seats and roles.
 *
 * The seat count is shown as a bar rather than as "3/6" alone, because the
 * question behind it is "can I invite one more" and a bar answers that without
 * arithmetic. Pending invitations occupy a seat and are listed among the
 * members for the same reason - the limit counts them, so the screen must too.
 *
 * When every seat is taken the invite button still works: it explains which
 * package has more, instead of greying out and leaving the owner to guess.
 */

const ROLE_NOTE: Record<Member['roleTr'], string> = {
  Yönetici: 'Her şeyi yapabilir; posta kutusu bağlar, üye davet eder, sözleşmeyi kabul eder',
  Hukukçu: 'Taslak düzenler ve onaylar, müvekkil ekler',
  Asistan: 'Taslak okur ve düzenler; onaylayamaz, müvekkil ekleyemez',
};

export function TeamScreen() {
  const panel = usePanel();
  // Solo is the lawyer alone: there is no team to show, only what Büro opens.
  if (!panel.allows('team')) {
    return (
      <Shell title="Ekip">
        <LockedFeature feature="team" />
      </Shell>
    );
  }
  return <Team />;
}

function Team() {
  const panel = usePanel();
  const seats = panel.plan.seats;
  const [members, setMembers] = useState<Member[]>(MEMBERS);
  const [inviting, setInviting] = useState(false);

  const visible = seats === null ? members : members.slice(0, seats);
  const used = visible.length;
  const full = limitReached(panel.plan, 'seats', used);
  const percent = seats === null ? 12 : Math.min(100, Math.round((used / seats) * 100));

  return (
    <Shell
      title="Ekip"
      lede={`${used} / ${seats ?? 'sınırsız'} koltuk kullanılıyor`}
      actions={
        <button
          type="button"
          onClick={() => (full ? panel.openUpgrade('seats') : setInviting(true))}
          className="seal-gradient glass-sweep rounded-full px-4 py-2.5 text-[13.5px] font-semibold text-white transition-transform duration-300 hover:-translate-y-0.5"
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
              {used} / {seats ?? 'sınırsız'} · {panel.plan.nameTr}
            </p>
          </div>
          <div className="mt-3 h-2 overflow-hidden rounded-full bg-black/[0.07]">
            <div
              className={`h-full rounded-full transition-[width] duration-700 ease-[cubic-bezier(0.16,1,0.3,1)] ${full ? 'bg-seal-600' : 'seal-gradient'}`}
              style={{ width: `${percent}%` }}
            />
          </div>
          <p className="mt-2.5 text-[12.5px] text-text-on-paper-muted">
            Bekleyen davetler de koltuk tutar. Bir daveti iptal ederek yer açabilirsiniz.
            {full && (
              <>
                {' '}
                <button type="button" onClick={() => panel.openUpgrade('seats')} className="text-seal-600 underline underline-offset-4">
                  Daha fazla koltuk
                </button>
              </>
            )}
          </p>
        </section>

        <section className="overflow-hidden rounded-card border border-black/8 bg-paper-50">
          <ul className="divide-y divide-black/6">
            {visible.map((member) => (
              <li key={member.email} className="flex flex-wrap items-center gap-4 px-5 py-4">
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-black/[0.06] text-[12px] font-semibold text-text-on-paper">
                  {member.email.slice(0, 2).toLocaleUpperCase('tr')}
                </span>

                <div className="min-w-0 flex-1">
                  <p className="truncate text-[14px] text-text-on-paper">
                    {member.email}
                    {member.state === 'invited' && (
                      <span className="cite ml-2 rounded-full bg-brass-400/15 px-2 py-0.5 text-brass-500">davet bekliyor</span>
                    )}
                  </p>
                </div>

                <div className="shrink-0 text-right">
                  <p className="text-[13.5px] text-text-on-paper">{member.roleTr}</p>
                  <p className="cite max-w-[260px] text-text-on-paper-muted">{ROLE_NOTE[member.roleTr]}</p>
                </div>

                {member.state === 'invited' && (
                  <button
                    type="button"
                    onClick={() => setMembers((prev) => prev.filter((m) => m.email !== member.email))}
                    className="shrink-0 rounded-full border border-black/12 px-3 py-1.5 text-[12px] text-text-on-paper-muted transition-colors hover:border-seal-500/40 hover:text-seal-600"
                  >
                    Daveti iptal et
                  </button>
                )}
              </li>
            ))}
          </ul>
        </section>

        <p className="text-[12.5px] leading-[1.7] text-text-on-paper-muted">
          Son yönetici hesaptan çıkarılamaz ve rolü düşürülemez. Bu kural veritabanında zorunludur:
          yöneticisiz kalmış bir büronun posta kutusu bağlayacak, üye davet edecek ya da KVKK başvurusu
          cevaplayacak kimsesi olmaz.
        </p>
      </div>

      {inviting && (
        <InviteDialog
          onClose={() => setInviting(false)}
          taken={members.map((m) => m.email)}
          onInvite={(email, roleTr) => {
            setMembers((prev) => [...prev, { email, roleTr, state: 'invited' }]);
            setInviting(false);
          }}
        />
      )}
    </Shell>
  );
}

function InviteDialog({
  onClose,
  onInvite,
  taken,
}: {
  onClose: () => void;
  onInvite: (email: string, roleTr: 'Hukukçu' | 'Asistan') => void;
  taken: string[];
}) {
  const [email, setEmail] = useState('');
  const [roleTr, setRoleTr] = useState<'Hukukçu' | 'Asistan'>('Hukukçu');
  const [error, setError] = useState<string | null>(null);

  function submit() {
    const value = email.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(value)) {
      setError('Geçerli bir e-posta adresi girin.');
      return;
    }
    if (taken.includes(value)) {
      setError('Bu adres ekipte ya da bekleyen davetlerde zaten var.');
      return;
    }
    onInvite(value, roleTr);
  }

  return (
    <Dialog
      open
      onClose={onClose}
      size="sm"
      eyebrow="Ekip"
      title="Üye davet et"
      description="Davet bağlantısı 7 gün geçerlidir. Davet edilen kişi kendi giriş adını ve şifresini bağlantıdan kendisi oluşturur; siz şifre belirlemezsiniz."
      footer={
        <>
          <DialogButton variant="quiet" onClick={onClose}>
            Vazgeç
          </DialogButton>
          <DialogButton variant="primary" onClick={submit}>
            Daveti gönder
          </DialogButton>
        </>
      }
    >
      <label className="block">
        <span className="block text-[13px] font-medium text-text-on-paper">E-posta</span>
        <input
          autoFocus
          type="email"
          value={email}
          onChange={(e) => {
            setEmail(e.target.value);
            setError(null);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') submit();
          }}
          placeholder="avukat@buronuz.com"
          className="mt-1.5 w-full rounded-xl border border-black/10 bg-white px-3.5 py-2.5 text-[14px] text-text-on-paper placeholder:text-text-on-paper-muted/60 focus:border-seal-500/50 focus:outline-none"
        />
      </label>

      <fieldset className="mt-4">
        <legend className="text-[13px] font-medium text-text-on-paper">Rol</legend>
        <div className="mt-2 grid grid-cols-2 gap-2">
          {(['Hukukçu', 'Asistan'] as const).map((role) => (
            <label
              key={role}
              className={`cursor-pointer rounded-xl border p-3 transition-colors ${
                roleTr === role ? 'border-seal-500 bg-seal-500/[0.06]' : 'border-black/10 hover:border-black/25'
              }`}
            >
              <input
                type="radio"
                name="rol"
                checked={roleTr === role}
                onChange={() => setRoleTr(role)}
                className="sr-only"
              />
              <span className="block text-[13.5px] font-medium text-text-on-paper">{role}</span>
              <span className="mt-0.5 block text-[11.5px] leading-[1.5] text-text-on-paper-muted">{ROLE_NOTE[role]}</span>
            </label>
          ))}
        </div>
      </fieldset>

      {error && (
        <p className="mt-3 text-[12.5px] text-seal-600" role="alert">
          {error}
        </p>
      )}
    </Dialog>
  );
}
