'use client';

import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from 'react';
import { ORG, CURRENT_USER } from '@/lib/panel-data';
import { planAllows, type GatedFeature, type PlanKey } from '@/lib/plan';
import { planByKey, type Plan } from '@/lib/product';
import { UpgradeDialog } from './UpgradeDialog';
import { DpaDialog } from './DpaDialog';
import { ConnectMailboxDialog } from './ConnectMailboxDialog';
import { InboxProvider } from './InboxContext';

/**
 * The firm the panel is drawn for, and the three dialogs any screen can open.
 *
 * Today this is fed by the stand-in data in lib/panel-data.ts, and `preview`
 * says so: the rail shows a package switch so the Solo, Büro and Partner
 * screens can be looked at without editing code. When the panel is wired to
 * `GET /ben`, the package, the agreement date and the mailbox come from there
 * and the switch disappears - the screens below read only this context.
 *
 * The dialogs live here rather than on each page because the same question is
 * asked from several places: "Müvekkil ekle" on the list, "Gönder" on a draft,
 * and the onboarding card all need the agreement signed first, and each of
 * them should show the same agreement.
 */

export type MailProvider = 'gmail' | 'microsoft';

/**
 * How client emails go out - `GET /ayarlar/gonderim` when wired. The colour is
 * also the accent of the Word exports.
 */
export interface DeliverySettings {
  cadence: 'daily' | 'weekly';
  /** ISO day of the week, Monday = 1. */
  weekday: number;
  hour: number;
  brandColor: string | null;
}

export interface Mailbox {
  email: string;
  /** Which provider the firm connected: Gmail / Google Workspace or Outlook / Microsoft 365. */
  provider: MailProvider;
  connectedAt: string;
}

interface PanelState {
  plan: Plan;
  /** True while the panel runs on example data rather than the API. */
  preview: boolean;
  setPreviewPlan: (key: PlanKey) => void;
  trialDaysLeft: number;
  dpaAcceptedAt: string | null;
  mailbox: Mailbox | null;
  isOwner: boolean;
  allows: (feature: GatedFeature) => boolean;
  /** Shows why a feature is out of reach and what opens it. */
  openUpgrade: (feature: GatedFeature) => void;
  /** Asks for the agreement; runs `then` once it is accepted. */
  requireDpa: (then?: () => void) => void;
  openMailbox: () => void;
  disconnectMailbox: () => void;
  /** Moves the preview to a package the way the upgrade flow would. */
  upgradeTo: (key: PlanKey) => void;
  delivery: DeliverySettings;
  setDelivery: (patch: Partial<DeliverySettings>) => void;
}

const PanelContext = createContext<PanelState | null>(null);

export function PanelProvider({ children }: { children: ReactNode }) {
  const [planKey, setPlanKey] = useState<PlanKey>(ORG.planKey);
  const [dpaAcceptedAt, setDpaAcceptedAt] = useState<string | null>(ORG.dpaAcceptedAt);
  const [mailbox, setMailbox] = useState<Mailbox | null>(null);
  const [upgradeFeature, setUpgradeFeature] = useState<GatedFeature | null>(null);
  const [dpaRequest, setDpaRequest] = useState<{ then?: () => void } | null>(null);
  const [mailboxOpen, setMailboxOpen] = useState(false);
  const [delivery, setDeliveryState] = useState<DeliverySettings>({ cadence: 'daily', weekday: 5, hour: 18, brandColor: null });
  const setDelivery = useCallback((patch: Partial<DeliverySettings>) => setDeliveryState((prev) => ({ ...prev, ...patch })), []);

  const plan = planByKey(planKey);

  const setPreviewPlan = useCallback((key: PlanKey) => {
    setPlanKey(key);
    // A Solo firm has no clients and so no reason to have signed; an
    // established Büro firm has. The preview jumps between those two states.
    const delivers = planByKey(key).clientDelivery;
    setDpaAcceptedAt(delivers ? ORG.dpaAcceptedAt : null);
    if (!delivers) setMailbox(null);
  }, []);

  const upgradeTo = useCallback((key: PlanKey) => {
    setPlanKey(key);
  }, []);

  const requireDpa = useCallback(
    (then?: () => void) => {
      if (dpaAcceptedAt) {
        then?.();
        return;
      }
      setDpaRequest({ then });
    },
    [dpaAcceptedAt],
  );

  const value = useMemo<PanelState>(
    () => ({
      plan,
      preview: true,
      setPreviewPlan,
      trialDaysLeft: ORG.trialDaysLeft,
      dpaAcceptedAt,
      mailbox,
      isOwner: CURRENT_USER.role === 'owner',
      allows: (feature) => planAllows(plan, feature),
      openUpgrade: setUpgradeFeature,
      requireDpa,
      openMailbox: () => setMailboxOpen(true),
      disconnectMailbox: () => setMailbox(null),
      upgradeTo,
      delivery,
      setDelivery,
    }),
    [plan, setPreviewPlan, dpaAcceptedAt, mailbox, requireDpa, upgradeTo, delivery, setDelivery],
  );

  return (
    <PanelContext.Provider value={value}>
      <InboxProvider>{children}</InboxProvider>

      {upgradeFeature && (
        <UpgradeDialog
          feature={upgradeFeature}
          plan={plan}
          trialDaysLeft={ORG.trialDaysLeft}
          onClose={() => setUpgradeFeature(null)}
        />
      )}

      {dpaRequest && (
        <DpaDialog
          isOwner={CURRENT_USER.role === 'owner'}
          onClose={() => setDpaRequest(null)}
          onAccept={() => {
            setDpaAcceptedAt(new Date().toISOString());
            const then = dpaRequest.then;
            setDpaRequest(null);
            then?.();
          }}
        />
      )}

      {mailboxOpen && (
        <ConnectMailboxDialog
          onClose={() => setMailboxOpen(false)}
          onConnected={(email, provider) => {
            setMailbox({ email, provider, connectedAt: new Date().toISOString() });
          }}
          suggestedEmail={CURRENT_USER.email}
        />
      )}
    </PanelContext.Provider>
  );
}

export function usePanel(): PanelState {
  const state = useContext(PanelContext);
  if (!state) throw new Error('usePanel must be used inside <PanelProvider> (app/panel/layout.tsx)');
  return state;
}
