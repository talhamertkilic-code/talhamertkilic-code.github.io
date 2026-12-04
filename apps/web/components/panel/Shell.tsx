'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Logo } from '@/components/ui/Logo';
import { CURRENT_USER } from '@/lib/panel-data';
import { PLANS } from '@/lib/product';
import type { GatedFeature, PlanKey } from '@/lib/plan';
import { usePanel } from './PanelContext';
import { useInbox } from './InboxContext';

/**
 * The working panel's shell.
 *
 * Two surfaces, and the split is the whole layout decision. The rail is dark so
 * the logo sits on its own ground rather than being inverted, and the work area
 * is warm paper because a lawyer reads long text here and will have it open all
 * day.
 *
 * Nothing floats over anything. The rail is a grid column rather than a fixed
 * overlay, so the content area cannot slide underneath it, and the header is
 * sticky within its own column with an opaque background of its own - the two
 * commonest ways a panel ends up with text printed over text.
 *
 * A rail item the package does not open is still shown, with the package that
 * opens it, and clicking it explains rather than navigates. Hiding it would
 * leave a Solo firm not knowing the feature exists; a dead link would leave it
 * thinking the product is broken.
 */

type NavItem = {
  href: string;
  label: string;
  icon: (props: IconProps) => ReactNode;
  exact?: boolean;
  badge?: number;
  feature?: GatedFeature;
};

const NAV: NavItem[] = [
  {
    href: '/panel',
    label: 'Yayımlananlar',
    icon: DraftIcon,
    exact: true,
  },
  { href: '/panel/takip', label: 'Takip listesi', icon: WatchIcon },
  { href: '/panel/takvim', label: 'Uyum takvimi', icon: CalendarIcon },
  { href: '/panel/derleme', label: 'Haftalık derleme', icon: CompilationIcon },
  { href: '/panel/muvekkiller', label: 'Müvekkiller', icon: ClientIcon, feature: 'clients' },
  { href: '/panel/kaynaklar', label: 'Kaynaklar', icon: SourceIcon },
  { href: '/panel/uyeler', label: 'Ekip', icon: TeamIcon, feature: 'team' },
  { href: '/panel/ayarlar', label: 'Ayarlar', icon: SettingsIcon },
];

const SECONDARY: NavItem[] = [
  { href: '/panel/paket', label: 'Paket ve ödeme', icon: PlanIcon },
  { href: '/panel/yardim', label: 'Yardım', icon: HelpIcon },
];

export function Shell({
  children,
  title,
  lede,
  actions,
}: {
  children: ReactNode;
  title: string;
  lede?: ReactNode;
  actions?: ReactNode;
}) {
  const pathname = usePathname();
  const [railOpen, setRailOpen] = useState(false);
  const panel = usePanel();
  // What is waiting on a decision - the number the inbox header says too. Not
  // what the firm's own rules moved aside: that waits in its own tab.
  const waiting = useInbox().waiting;

  return (
    <div className="min-h-screen bg-paper-100 [color-scheme:light] lg:grid lg:grid-cols-[264px_minmax(0,1fr)]">
      {/* ------------------------------- rail -------------------------------- */}
      <aside
        className={`fixed inset-y-0 left-0 z-40 flex w-[264px] flex-col border-r border-white/8 bg-ink-900 transition-transform duration-400 ease-[cubic-bezier(0.16,1,0.3,1)] lg:sticky lg:top-0 lg:h-screen lg:translate-x-0 ${
          railOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        <div className="flex h-[68px] shrink-0 items-center border-b border-white/8 px-5">
          <Link href="/" aria-label="Mevzudar">
            <Logo priority className="h-[24px] w-auto" />
          </Link>
        </div>

        {/* Firm + plan. Kept at the top because "which firm am I in" is the
            question a multi-firm user asks before anything else. */}
        <div className="border-b border-white/8 px-5 py-4">
          <p className="truncate text-[14px] font-semibold text-text-on-ink">Büronuz</p>
          <div className="mt-1.5 flex items-center gap-2">
            <Link
              href="/panel/paket"
              className="cite rounded-full border border-white/12 px-2 py-0.5 text-text-on-ink-muted transition-colors hover:border-white/25 hover:text-text-on-ink"
            >
              {panel.plan.nameTr}
            </Link>
            {panel.trialDaysLeft > 0 && (
              <span className="cite rounded-full bg-seal-500/15 px-2 py-0.5 text-seal-300">
                deneme · {panel.trialDaysLeft} gün
              </span>
            )}
          </div>

          {panel.preview && <PreviewSwitch value={panel.plan.key} onChange={panel.setPreviewPlan} />}
        </div>

        <nav className="flex-1 overflow-y-auto p-3" aria-label="Panel menüsü">
          <div className="space-y-0.5">
            {NAV.map((item) => {
              const active = item.exact ? pathname === item.href : pathname.startsWith(item.href);
              const locked = item.feature ? !panel.allows(item.feature) : false;
              const badge = item.href === '/panel' ? waiting : item.badge;
              const Icon = item.icon;
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  onClick={(event) => {
                    if (locked && item.feature) {
                      event.preventDefault();
                      panel.openUpgrade(item.feature);
                    }
                    setRailOpen(false);
                  }}
                  aria-current={active ? 'page' : undefined}
                  aria-describedby={locked ? 'kilitli-ozellik' : undefined}
                  className={`group relative flex items-center gap-3 rounded-lg px-3 py-2.5 text-[14px] transition-colors duration-200 ${
                    active
                      ? 'bg-white/[0.07] text-text-on-ink'
                      : 'text-text-on-ink-muted hover:bg-white/[0.04] hover:text-text-on-ink'
                  }`}
                >
                  {/* The active marker is a seal-coloured tick in the margin. */}
                  <span
                    aria-hidden
                    className={`absolute left-0 top-1/2 h-5 w-[2.5px] -translate-y-1/2 rounded-r-full bg-seal-500 transition-opacity duration-200 ${
                      active ? 'opacity-100' : 'opacity-0'
                    }`}
                  />
                  <Icon active={active} />
                  <span className="flex-1">{item.label}</span>
                  {locked ? (
                    <span className="cite flex items-center gap-1 rounded-full border border-white/12 px-1.5 py-0.5 text-[10.5px] text-text-on-ink-muted">
                      <LockIcon />
                      Büro
                    </span>
                  ) : badge ? (
                    <span className="cite flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-seal-500 px-1.5 font-medium text-white">
                      {badge}
                    </span>
                  ) : null}
                </Link>
              );
            })}
          </div>
          <span id="kilitli-ozellik" className="sr-only">
            Paketinizde kapalı; tıklayınca hangi pakette olduğu açıklanır.
          </span>

          <div className="mt-4 space-y-0.5 border-t border-white/6 pt-3">
            {SECONDARY.map((item) => {
              const active = pathname.startsWith(item.href);
              const Icon = item.icon;
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  onClick={() => setRailOpen(false)}
                  aria-current={active ? 'page' : undefined}
                  className={`flex items-center gap-3 rounded-lg px-3 py-2 text-[13px] transition-colors duration-200 ${
                    active
                      ? 'bg-white/[0.07] text-text-on-ink'
                      : 'text-text-on-ink-muted hover:bg-white/[0.04] hover:text-text-on-ink'
                  }`}
                >
                  <Icon active={active} />
                  {item.label}
                </Link>
              );
            })}
          </div>
        </nav>

        <UserMenu />
      </aside>

      {/* Scrim, mobile only. */}
      {railOpen && (
        <button
          type="button"
          aria-label="Menüyü kapat"
          onClick={() => setRailOpen(false)}
          className="fixed inset-0 z-30 bg-ink-950/50 backdrop-blur-sm lg:hidden"
        />
      )}

      {/* ------------------------------- work -------------------------------- */}
      <div className="flex min-w-0 flex-col">
        <TrialBar daysLeft={panel.trialDaysLeft} planName={panel.plan.nameTr} />

        <header className="sticky top-0 z-20 border-b border-black/8 bg-paper-100/92 backdrop-blur-md">
          <div className="flex min-h-[68px] flex-wrap items-center gap-4 px-5 py-3.5 sm:px-8">
            <button
              type="button"
              onClick={() => setRailOpen(true)}
              aria-label="Menüyü aç"
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-black/12 text-text-on-paper lg:hidden"
            >
              <span className="relative block h-[9px] w-[15px]">
                <span className="absolute inset-x-0 top-0 h-[1.5px] bg-current" />
                <span className="absolute inset-x-0 bottom-0 h-[1.5px] bg-current" />
              </span>
            </button>

            <div className="min-w-0 flex-1">
              <h1 className="display truncate text-[22px] leading-tight text-text-on-paper">{title}</h1>
              {lede && <p className="mt-0.5 truncate text-[13px] text-text-on-paper-muted">{lede}</p>}
            </div>

            {actions && <div className="flex shrink-0 items-center gap-2">{actions}</div>}
          </div>
        </header>

        <main id="icerik" className="flex-1 px-5 py-7 sm:px-8 sm:py-9">
          {children}
        </main>
      </div>
    </div>
  );
}

/**
 * The trial, said once at the top of every screen.
 *
 * A firm on day three of five should not have to go looking for what happens
 * on day six. Quiet while there is time, and it says the one fact that makes a
 * trial safe to start: no card was taken, so nothing is charged.
 */
function TrialBar({ daysLeft, planName }: { daysLeft: number; planName: string }) {
  if (daysLeft <= 0) return null;
  return (
    <div className="flex flex-wrap items-center justify-center gap-x-3 gap-y-1 border-b border-seal-500/15 bg-seal-500/[0.06] px-5 py-2 text-center text-[12.5px] text-text-on-paper">
      <span>
        <span className="font-semibold">{planName}</span> denemesi · {daysLeft} gün kaldı. Kart bilgisi
        almadık; süre dolunca hesabınız durur, ücret alınmaz.
      </span>
      <Link href="/panel/paket" className="font-semibold text-seal-600 underline underline-offset-4">
        Paketi seç
      </Link>
    </div>
  );
}

/**
 * The package switch, shown only while the panel runs on example data.
 *
 * It exists so the three packages can be looked at as a firm would see them -
 * what Solo locks, what Büro opens - and it goes the day the panel reads the
 * package from `GET /ben`.
 */
function PreviewSwitch({ value, onChange }: { value: PlanKey; onChange: (key: PlanKey) => void }) {
  return (
    <div className="mt-3.5 rounded-lg border border-dashed border-white/12 p-2">
      <p className="cite px-1 text-[10.5px] text-text-on-ink-muted">önizleme · örnek veri · paket</p>
      <div className="mt-1.5 grid grid-cols-3 gap-1" role="radiogroup" aria-label="Önizlenecek paket">
        {PLANS.map((plan) => (
          <button
            key={plan.key}
            type="button"
            role="radio"
            aria-checked={value === plan.key}
            onClick={() => onChange(plan.key)}
            className={`rounded-md px-1.5 py-1 text-[11.5px] transition-colors duration-200 ${
              value === plan.key
                ? 'bg-white text-ink-900'
                : 'text-text-on-ink-muted hover:bg-white/[0.06] hover:text-text-on-ink'
            }`}
          >
            {plan.nameTr}
          </button>
        ))}
      </div>
    </div>
  );
}

/** Who is signed in, and the two things a person does with that: their account, and leaving. */
function UserMenu() {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onPointer = (event: PointerEvent) => {
      if (!ref.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    document.addEventListener('pointerdown', onPointer);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onPointer);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const itemClass =
    'flex items-center gap-2.5 px-3.5 py-2.5 text-[13px] text-text-on-ink-muted hover:bg-white/[0.05] hover:text-text-on-ink';

  return (
    <div ref={ref} className="relative shrink-0 border-t border-white/8 p-3">
      {open && (
        <div
          role="menu"
          aria-label="Hesap menüsü"
          className="absolute inset-x-3 bottom-[calc(100%-4px)] overflow-hidden rounded-xl border border-white/10 bg-ink-800 py-1.5 shadow-[0_20px_50px_-20px_rgba(0,0,0,0.8)]"
        >
          <Link role="menuitem" href="/panel/hesap" onClick={() => setOpen(false)} className={itemClass}>
            <AccountIcon /> Hesabım ve bildirimler
          </Link>
          <Link role="menuitem" href="/panel/yardim" onClick={() => setOpen(false)} className={itemClass}>
            <HelpIcon /> Yardım
          </Link>
          <div className="my-1 border-t border-white/8" />
          <Link role="menuitem" href="/giris?cikis=1" onClick={() => setOpen(false)} className={itemClass}>
            <LogoutIcon /> Çıkış yap
          </Link>
        </div>
      )}

      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-haspopup="menu"
        className="flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left transition-colors duration-200 hover:bg-white/[0.05]"
      >
        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-white/[0.08] text-[12px] font-semibold text-text-on-ink">
          {initials(CURRENT_USER.email)}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[13px] text-text-on-ink">{CURRENT_USER.email}</span>
          <span className="cite block truncate text-text-on-ink-muted">{CURRENT_USER.roleTr}</span>
        </span>
        <svg
          width="12"
          height="12"
          viewBox="0 0 12 12"
          fill="none"
          aria-hidden
          className={`shrink-0 text-text-on-ink-muted transition-transform duration-200 ${open ? 'rotate-180' : ''}`}
        >
          <path d="M3 7.5 6 4.5l3 3" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </button>
    </div>
  );
}

/** Two letters from the address, since there is no name to take them from. */
function initials(email: string): string {
  return email.slice(0, 2).toLocaleUpperCase('tr');
}

/* ---------------------------------------------------------------------- *
 * Icons. Drawn rather than imported: five glyphs is not worth a dependency,
 * and hand-drawn ones can share the rail's 1.5px stroke exactly.
 * ---------------------------------------------------------------------- */

type IconProps = { active?: boolean };
const stroke = (active?: boolean) => (active ? '#f5f5f5' : '#a3a09b');

function DraftIcon({ active }: IconProps) {
  return (
    <svg width="17" height="17" viewBox="0 0 17 17" fill="none" aria-hidden>
      <path d="M4 2.5h6.5L14 6v8.5H4z" stroke={stroke(active)} strokeWidth="1.4" strokeLinejoin="round" />
      <path d="M10.2 2.6V6H14M6.4 9h5M6.4 11.4h3.2" stroke={stroke(active)} strokeWidth="1.4" strokeLinecap="round" />
    </svg>
  );
}

function CalendarIcon({ active }: IconProps) {
  return (
    <svg width="17" height="17" viewBox="0 0 17 17" fill="none" aria-hidden>
      <rect x="2.6" y="3.6" width="11.8" height="10.8" rx="1.6" stroke={stroke(active)} strokeWidth="1.4" />
      <path d="M2.6 7h11.8M5.8 2.2v2.6M11.2 2.2v2.6" stroke={stroke(active)} strokeWidth="1.4" strokeLinecap="round" />
      <path d="M6 10.4h1.4M9.6 10.4H11" stroke={stroke(active)} strokeWidth="1.4" strokeLinecap="round" />
    </svg>
  );
}

function WatchIcon({ active }: IconProps) {
  return (
    <svg width="17" height="17" viewBox="0 0 17 17" fill="none" aria-hidden>
      <path d="M4.4 2.6h8.2v12l-4.1-2.9-4.1 2.9z" stroke={stroke(active)} strokeWidth="1.4" strokeLinejoin="round" />
      <path d="M6.6 6.2h3.8" stroke={stroke(active)} strokeWidth="1.4" strokeLinecap="round" />
    </svg>
  );
}

function CompilationIcon({ active }: IconProps) {
  return (
    <svg width="17" height="17" viewBox="0 0 17 17" fill="none" aria-hidden>
      <rect x="3.2" y="2.4" width="10.6" height="12.2" rx="1.4" stroke={stroke(active)} strokeWidth="1.4" />
      <path d="M5.8 5.6h5.4M5.8 8.4h5.4M5.8 11.2h3.2" stroke={stroke(active)} strokeWidth="1.4" strokeLinecap="round" />
    </svg>
  );
}

function ClientIcon({ active }: IconProps) {
  return (
    <svg width="17" height="17" viewBox="0 0 17 17" fill="none" aria-hidden>
      <circle cx="8.5" cy="6" r="2.6" stroke={stroke(active)} strokeWidth="1.4" />
      <path d="M3.4 14c0-2.5 2.3-4.2 5.1-4.2s5.1 1.7 5.1 4.2" stroke={stroke(active)} strokeWidth="1.4" strokeLinecap="round" />
    </svg>
  );
}

function SourceIcon({ active }: IconProps) {
  return (
    <svg width="17" height="17" viewBox="0 0 17 17" fill="none" aria-hidden>
      <path d="M2.6 5.4 8.5 2.4l5.9 3v1.1H2.6z" stroke={stroke(active)} strokeWidth="1.4" strokeLinejoin="round" />
      <path d="M4.6 7.6v4.6M8.5 7.6v4.6M12.4 7.6v4.6M2.6 14.4h11.8" stroke={stroke(active)} strokeWidth="1.4" strokeLinecap="round" />
    </svg>
  );
}

function TeamIcon({ active }: IconProps) {
  return (
    <svg width="17" height="17" viewBox="0 0 17 17" fill="none" aria-hidden>
      <circle cx="6.4" cy="6.2" r="2.2" stroke={stroke(active)} strokeWidth="1.4" />
      <path d="M11.2 4.4a2.2 2.2 0 0 1 0 3.7" stroke={stroke(active)} strokeWidth="1.4" strokeLinecap="round" />
      <path d="M2.4 13.6c0-2.1 1.8-3.4 4-3.4s4 1.3 4 3.4M12 10.4c1.6.3 2.6 1.4 2.6 3.2" stroke={stroke(active)} strokeWidth="1.4" strokeLinecap="round" />
    </svg>
  );
}

function SettingsIcon({ active }: IconProps) {
  return (
    <svg width="17" height="17" viewBox="0 0 17 17" fill="none" aria-hidden>
      <circle cx="8.5" cy="8.5" r="2.1" stroke={stroke(active)} strokeWidth="1.4" />
      <path
        d="M8.5 2.2v1.6M8.5 13.2v1.6M14.8 8.5h-1.6M3.8 8.5H2.2M12.95 4.05l-1.13 1.13M5.18 11.82l-1.13 1.13M12.95 12.95l-1.13-1.13M5.18 5.18 4.05 4.05"
        stroke={stroke(active)}
        strokeWidth="1.4"
        strokeLinecap="round"
      />
    </svg>
  );
}

function PlanIcon({ active }: IconProps) {
  return (
    <svg width="17" height="17" viewBox="0 0 17 17" fill="none" aria-hidden>
      <rect x="2.4" y="4" width="12.2" height="9" rx="1.6" stroke={stroke(active)} strokeWidth="1.4" />
      <path d="M2.6 7h11.8M5 10.4h2.6" stroke={stroke(active)} strokeWidth="1.4" strokeLinecap="round" />
    </svg>
  );
}

function HelpIcon({ active }: IconProps) {
  return (
    <svg width="17" height="17" viewBox="0 0 17 17" fill="none" aria-hidden>
      <circle cx="8.5" cy="8.5" r="6" stroke={stroke(active)} strokeWidth="1.4" />
      <path d="M6.9 6.7a1.7 1.7 0 1 1 2.4 1.6c-.5.2-.8.6-.8 1.1v.4" stroke={stroke(active)} strokeWidth="1.4" strokeLinecap="round" />
      <circle cx="8.5" cy="11.9" r=".8" fill={stroke(active)} />
    </svg>
  );
}

function AccountIcon() {
  return (
    <svg width="15" height="15" viewBox="0 0 17 17" fill="none" aria-hidden>
      <circle cx="8.5" cy="6" r="2.6" stroke="currentColor" strokeWidth="1.4" />
      <path d="M3.4 14c0-2.5 2.3-4.2 5.1-4.2s5.1 1.7 5.1 4.2" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
    </svg>
  );
}

function LogoutIcon() {
  return (
    <svg width="15" height="15" viewBox="0 0 17 17" fill="none" aria-hidden>
      <path d="M7 3.2H4.2a1.2 1.2 0 0 0-1.2 1.2v8.2a1.2 1.2 0 0 0 1.2 1.2H7" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
      <path d="M10.6 5.6 13.5 8.5l-2.9 2.9M13.3 8.5H6.8" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function LockIcon() {
  return (
    <svg width="9" height="10" viewBox="0 0 9 10" fill="none" aria-hidden>
      <rect x="1" y="4.2" width="7" height="5" rx="1" stroke="currentColor" strokeWidth="1.1" />
      <path d="M2.6 4.2V3a1.9 1.9 0 0 1 3.8 0v1.2" stroke="currentColor" strokeWidth="1.1" />
    </svg>
  );
}
