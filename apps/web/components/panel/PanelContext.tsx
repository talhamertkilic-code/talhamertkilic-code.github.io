'use client';

import { useRouter } from 'next/navigation';
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import {
  LEGAL_HREFS,
  LEGAL_TITLES,
  roleLabelTr,
  type LegalAcceptance,
  type LegalDocumentKey,
  type MembershipRoleKey,
} from '@/lib/panel-data';
import { planAllows, type GatedFeature, type PlanKey } from '@/lib/plan';
import { planByKey, type Plan } from '@/lib/product';
import { ApiError, api, clearSession, loadSession, signOut } from '@/lib/api';
import { UpgradeDialog } from './UpgradeDialog';
import { DpaDialog } from './DpaDialog';
import {
  ConnectMailboxDialog,
  type DetectedMailbox,
  type MailboxAttempt,
  type MailboxDraft,
  type MailboxProblem,
} from './ConnectMailboxDialog';
import { InboxProvider } from './InboxContext';
import { LegalConsentGate } from './LegalConsentGate';

/**
 * The firm the panel is drawn for, and the three dialogs any screen can open.
 *
 * Identity, the legal gate and the package come from `GET /ben` now
 * (2026-09-27) - the mock in lib/panel-data.ts supplied all three until then,
 * which is exactly why the consent dialog kept reappearing: a full page load
 * reset it to "still pending" regardless of what `POST /yasal/kabul` had
 * actually recorded, because nothing here had ever asked the API what was true.
 * The mailbox followed on 2026-10-01 (`/ayarlar/posta`). The client list and
 * the drafts are still the stand-in - that is a larger phase - but who is signed in, what they still have to accept and
 * whether the trial is still live are not things this screen should be
 * guessing at.
 *
 * The dialogs live here rather than on each page because the same question is
 * asked from several places: "Müvekkil ekle" on the list, "Gönder" on a draft,
 * and the onboarding card all need the agreement signed first, and each of
 * them should show the same agreement.
 */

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
  /** The SMTP server the firm connected, e.g. `smtp.office365.com`. */
  host: string;
  connectedAt: string;
  /** The worker's last failure sending through it, if the latest attempt failed. */
  lastError: string | null;
}

interface PanelState {
  plan: Plan;
  /** True while any part of the panel still runs on example data. */
  preview: boolean;
  setPreviewPlan: (key: PlanKey) => void;
  trialDaysLeft: number;
  dpaAcceptedAt: string | null;
  mailbox: Mailbox | null;
  isOwner: boolean;
  /** The signed-in person - real, from `GET /ben`. */
  username: string;
  role: MembershipRoleKey;
  roleTr: 'Yönetici' | 'Hukukçu' | 'Asistan';
  allows: (feature: GatedFeature) => boolean;
  /** Shows why a feature is out of reach and what opens it. */
  openUpgrade: (feature: GatedFeature) => void;
  /** Asks for the agreement; runs `then` once it is accepted. */
  requireDpa: (then?: () => void) => void;
  /**
   * Every legal text this firm has accepted, newest first - `GET /yasal/kabuller`.
   * The settings screen shows it, because "what did we agree to and when?" is a
   * question the firm has to be able to answer without asking us.
   */
  legalAcceptances: readonly LegalAcceptance[];
  openMailbox: () => void;
  /** `DELETE /ayarlar/posta`. Throws, so the screen can say it did not work. */
  disconnectMailbox: () => Promise<void>;
  /** Moves the preview to a package the way the upgrade flow would. */
  upgradeTo: (key: PlanKey) => void;
  delivery: DeliverySettings;
  setDelivery: (patch: Partial<DeliverySettings>) => void;
}

const PanelContext = createContext<PanelState | null>(null);

/** `GET /ayarlar/posta` - see apps/api/src/mailbox-routes.ts `getMailbox`. */
interface MailboxResponse {
  postaKutusu: {
    adres: string;
    sunucu: string;
    baglanmaTarihi: string;
    sonHata: string | null;
    sonHataTarihi: string | null;
  } | null;
}

/** The dialog's draft, in the API's words. */
function mailboxBody(draft: MailboxDraft): Record<string, unknown> {
  return {
    adres: draft.address,
    sunucu: draft.host,
    port: draft.port,
    guvenlik: draft.security,
    kullaniciAdi: draft.username,
    sifre: draft.password,
    // The schema accepts only `false` here, and only its presence means
    // anything: absent is the default, verified TLS.
    ...(draft.allowInvalidCert ? { sertifikayiDogrulama: false } : {}),
  };
}

/**
 * `POST /ayarlar/posta/dene` or `PUT /ayarlar/posta`, answered as the dialog
 * wants it.
 *
 * A refused login is a 400 with a body, not an exception worth surfacing as
 * one: `sorun` is the cause the dialog words per provider, `sertifikaSorunu`
 * is what unlocks the certificate checkbox. Anything without that body - no
 * network, a 429, a 403 for a lawyer - is shown as the API said it.
 */
async function mailboxCall(path: string, method: string, draft: MailboxDraft): Promise<MailboxAttempt> {
  try {
    const answer = await api<{ uyarilar?: string[] }>(path, { method, body: mailboxBody(draft) });
    return { ok: true, warnings: answer.uyarilar ?? [] };
  } catch (problem) {
    if (legalPendingIn(problem)) return { ok: false, error: problem instanceof Error ? problem.message : '' };
    if (problem instanceof ApiError && problem.body['baglandi'] === false) {
      return {
        ok: false,
        error: problem.message,
        certificateProblem: problem.body['sertifikaSorunu'] === true,
        problem: (problem.body['sorun'] as MailboxProblem | undefined) ?? 'other',
        warnings: (problem.body['uyarilar'] as string[] | undefined) ?? [],
      };
    }
    return { ok: false, error: problem instanceof Error ? problem.message : 'Bağlantı kurulamadı.' };
  }
}

/**
 * A legal text went pending while the panel was open - a new version of the
 * notice was published - and the API now answers every route with 451.
 *
 * Measured 2026-10-02: the mailbox dialog's provider lookup got that 451, read
 * it as "detection failed" and quietly showed the provider list, so the lawyer
 * was asked to pick a provider the video had just promised we would find. The
 * request was refused for a reason the panel can act on, so it acts on it: the
 * gate comes up, and everything behind it waits.
 */
let onLegalPending: ((pending: LegalDocumentKey[]) => void) | null = null;

function legalPendingIn(problem: unknown): boolean {
  if (problem instanceof ApiError && problem.status === 451) {
    const pending = problem.body['bekleyenMetinler'];
    if (Array.isArray(pending) && pending.length > 0) onLegalPending?.(pending as LegalDocumentKey[]);
    return true;
  }
  return false;
}

async function detectMailbox(address: string): Promise<DetectedMailbox> {
  let answer: {
    saglayici: string;
    sifreyleGirisKapali?: boolean;
    adaylar: { sunucu: string; port: number; guvenlik: 'tls' | 'starttls' }[];
  };
  try {
    answer = await api('/ayarlar/posta/saglayici', { method: 'POST', body: { adres: address } });
  } catch (problem) {
    legalPendingIn(problem);
    throw problem;
  }
  return {
    providerId: answer.saglayici,
    passwordLoginClosed: answer.sifreyleGirisKapali === true,
    candidates: answer.adaylar.map((candidate) => ({
      host: candidate.sunucu,
      port: candidate.port,
      security: candidate.guvenlik,
    })),
  };
}

/** What `GET /ben` answers - see apps/api/src/onboarding-routes.ts `getMe`. */
interface GetMeResponse {
  kullanici: { id: string; kullaniciAdi: string; rol: MembershipRoleKey };
  buro: { id: string; kisaAd: string; kvkkSozlesmesiKabulTarihi: string | null };
  bekleyenMetinler: LegalDocumentKey[];
  paket: {
    anahtar: PlanKey;
    ad: string;
    fiyatlandirmaKipi: string;
    abonelikDurumu: string;
    /** The same authority `authenticate()` gates every other route on. */
    abonelikCanli: boolean;
    donemSonu: string | null;
    muvekkileGonderim: boolean;
  };
}

/** `GET /yasal/metinler` - unauthenticated, the texts and what accepting one needs. */
interface LegalTextsResponse {
  metinler: { belge: LegalDocumentKey; baslikTr: string; surum: string; adres: string; ozet: string }[];
}

/** `GET /yasal/kabuller` - the firm's own register. Refused with 451 while anything is pending. */
interface LegalRegisterResponse {
  kabuller: {
    belge: LegalDocumentKey;
    baslikTr: string;
    surum: string;
    adres: string;
    kabulTarihi: string;
    kabulEden: { id: string; kullaniciAdi: string };
  }[];
}

/** What `POST /yasal/kabul` needs for one document: its current version and digest. */
type LegalCatalog = Partial<Record<LegalDocumentKey, { surum: string; ozet: string }>>;

/** Days left on a trial, or 0 for anything else - a paid period is not a countdown. */
function trialDaysLeft(status: string, periodEnd: string | null): number {
  if (status !== 'trialing' || !periodEnd) return 0;
  return Math.max(0, Math.ceil((new Date(periodEnd).getTime() - Date.now()) / 86_400_000));
}

export function PanelProvider({ children }: { children: ReactNode }) {
  const router = useRouter();

  // ---------------------------------------------------------------- identity
  const [booted, setBooted] = useState(false);
  const [bootError, setBootError] = useState<string | null>(null);
  const [locked, setLocked] = useState<{ status: string; planNameTr: string; endsAt: string | null } | null>(null);
  const [username, setUsername] = useState('');
  const [role, setRole] = useState<MembershipRoleKey>('lawyer');

  // -------------------------------------------------------------------- plan
  const [planKey, setPlanKey] = useState<PlanKey>('solo');
  const [subscriptionStatus, setSubscriptionStatus] = useState('trialing');
  const [periodEnd, setPeriodEnd] = useState<string | null>(null);
  const [dpaAcceptedAt, setDpaAcceptedAt] = useState<string | null>(null);

  // ------------------------------------------------------------------- legal
  const [pendingLegal, setPendingLegal] = useState<LegalDocumentKey[]>([]);
  const [legalAcceptances, setLegalAcceptances] = useState<readonly LegalAcceptance[]>([]);
  const [legalCatalog, setLegalCatalog] = useState<LegalCatalog>({});

  // ------------------------------------------------------------- mailbox
  const [mailbox, setMailbox] = useState<Mailbox | null>(null);
  // ---------------------------------------------------- still the stand-in
  const [upgradeFeature, setUpgradeFeature] = useState<GatedFeature | null>(null);
  const [dpaRequest, setDpaRequest] = useState<{ then?: () => void } | null>(null);
  const [mailboxOpen, setMailboxOpen] = useState(false);
  const [delivery, setDeliveryState] = useState<DeliverySettings>({ cadence: 'daily', weekday: 5, hour: 18, brandColor: null });
  const setDelivery = useCallback((patch: Partial<DeliverySettings>) => setDeliveryState((prev) => ({ ...prev, ...patch })), []);

  const plan = planByKey(planKey);

  /**
   * Fetch what accepting a document needs, once, lazily: most sessions never
   * open the gate at all (nothing pending), so this is not paid for at boot.
   */
  const legalCatalogFor = useCallback(async (): Promise<LegalCatalog> => {
    if (Object.keys(legalCatalog).length > 0) return legalCatalog;
    const texts = await api<LegalTextsResponse>('/yasal/metinler', { auth: false });
    const catalog: LegalCatalog = {};
    for (const doc of texts.metinler) catalog[doc.belge] = { surum: doc.surum, ozet: doc.ozet };
    setLegalCatalog(catalog);
    return catalog;
  }, [legalCatalog]);

  /** Read the firm's own register, once nothing is pending - `getRegister` 451s otherwise. */
  const loadLegalRegister = useCallback(async (): Promise<void> => {
    try {
      const register = await api<LegalRegisterResponse>('/yasal/kabuller');
      setLegalAcceptances(
        register.kabuller.map((k) => ({
          document: k.belge,
          titleTr: k.baslikTr,
          version: k.surum,
          href: LEGAL_HREFS[k.belge],
          acceptedAt: k.kabulTarihi,
          byUsername: k.kabulEden.kullaniciAdi,
        })),
      );
    } catch {
      // Not fatal: the settings screen's register is empty until the next
      // successful read, which is a worse-looking screen, not a wrong one.
    }
  }, []);

  /** What is connected - `GET /ayarlar/posta`. Not fatal: the card says "not connected". */
  const loadMailbox = useCallback(async (): Promise<void> => {
    try {
      const answer = await api<MailboxResponse>('/ayarlar/posta');
      const box = answer.postaKutusu;
      setMailbox(
        box
          ? { email: box.adres, host: box.sunucu, connectedAt: box.baglanmaTarihi, lastError: box.sonHata }
          : null,
      );
    } catch {
      setMailbox(null);
    }
  }, []);

  const disconnectMailbox = useCallback(async (): Promise<void> => {
    await api('/ayarlar/posta', { method: 'DELETE' });
    setMailbox(null);
  }, []);

  // A 451 from any call puts the gate back up.
  useEffect(() => {
    onLegalPending = (pending) => {
      setMailboxOpen(false);
      setPendingLegal(pending);
    };
    return () => {
      onLegalPending = null;
    };
  }, []);

  // -------------------------------------------------------------- boot once
  useEffect(() => {
    let cancelled = false;

    async function boot(): Promise<void> {
      if (!loadSession()) {
        router.replace('/giris');
        return;
      }

      let me: GetMeResponse;
      try {
        me = await api<GetMeResponse>('/ben');
      } catch (problem) {
        if (cancelled) return;
        if (problem instanceof ApiError && (problem.status === 401 || problem.status === 404)) {
          clearSession();
          router.replace('/giris?durum=oturum-bitti');
          return;
        }
        setBootError(
          problem instanceof ApiError ? problem.message : 'Sunucuya ulaşılamadı. Bağlantınızı kontrol edin.',
        );
        setBooted(true);
        return;
      }
      if (cancelled) return;

      setUsername(me.kullanici.kullaniciAdi);
      setRole(me.kullanici.rol);
      setPlanKey(me.paket.anahtar);
      setSubscriptionStatus(me.paket.abonelikDurumu);
      setPeriodEnd(me.paket.donemSonu);
      setDpaAcceptedAt(me.buro.kvkkSozlesmesiKabulTarihi);
      setPendingLegal(me.bekleyenMetinler);
      setLocked(
        me.paket.abonelikCanli
          ? null
          : { status: me.paket.abonelikDurumu, planNameTr: me.paket.ad, endsAt: me.paket.donemSonu },
      );

      // Both are refused with 451 while a legal text is pending; the gate reads
      // them itself once the last one is accepted (`acceptLegal`).
      if (me.bekleyenMetinler.length === 0) {
        await loadLegalRegister();
        if (me.paket.abonelikCanli) await loadMailbox();
      }
      if (!cancelled) setBooted(true);
    }

    void boot();
    return () => {
      cancelled = true;
    };
    // Runs once: a route change inside the panel must not re-run the whole
    // boot sequence, which is the exact bug this replaces.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const setPreviewPlan = useCallback((key: PlanKey) => {
    // Kept for `PackageScreen`'s downgrade dialog, which has nowhere real to
    // post to yet - there is no payment provider (canliya-cikis-kontrol-listesi
    // 6A) - so a downgrade is still drawn locally rather than persisted.
    setPlanKey(key);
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

  /**
   * One acceptance, recorded through `POST /yasal/kabul`.
   *
   * Throws on failure rather than swallowing it, so the gate and the DPA
   * dialog - the only two callers - can show that it did not work instead of
   * quietly closing over a text nobody actually accepted.
   */
  const acceptLegal = useCallback(
    async (document: LegalDocumentKey) => {
      const catalog = await legalCatalogFor();
      const current = catalog[document];
      if (!current) {
        throw new Error('Metin okunamadı. Sayfayı yenileyip yeniden deneyin.');
      }

      const response = await api<{ kabulTarihi: string }>('/yasal/kabul', {
        method: 'POST',
        body: { belge: document, surum: current.surum, ozet: current.ozet },
      });

      setPendingLegal((previous) => {
        const next = previous.filter((key) => key !== document);
        // The last one cleared: the register can be read now, and this is the
        // one moment worth refreshing it from - everything before it was 451.
        if (next.length === 0 && previous.length > 0) {
          void loadLegalRegister();
          void loadMailbox();
        }
        return next;
      });
      setLegalAcceptances((previous) => [
        {
          document,
          titleTr: LEGAL_TITLES[document],
          version: current.surum,
          href: LEGAL_HREFS[document],
          acceptedAt: response.kabulTarihi,
          byUsername: username,
        },
        ...previous,
      ]);
    },
    [legalCatalogFor, loadLegalRegister, loadMailbox, username],
  );

  const value = useMemo<PanelState>(
    () => ({
      plan,
      preview: !booted,
      setPreviewPlan,
      trialDaysLeft: trialDaysLeft(subscriptionStatus, periodEnd),
      dpaAcceptedAt,
      mailbox,
      isOwner: role === 'owner',
      username,
      role,
      roleTr: roleLabelTr(role),
      allows: (feature) => planAllows(plan, feature),
      openUpgrade: setUpgradeFeature,
      requireDpa,
      legalAcceptances,
      openMailbox: () => setMailboxOpen(true),
      disconnectMailbox,
      upgradeTo,
      delivery,
      setDelivery,
    }),
    [
      plan, booted, setPreviewPlan, subscriptionStatus, periodEnd, dpaAcceptedAt, mailbox, role, username,
      requireDpa, legalAcceptances, upgradeTo, delivery, setDelivery, disconnectMailbox,
    ],
  );

  if (!booted) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-paper-50">
        <p className="text-[13.5px] text-text-on-paper-muted">Yükleniyor…</p>
      </div>
    );
  }

  if (bootError) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-paper-50 p-6">
        <div className="max-w-[420px] rounded-card border border-black/10 bg-white p-6 text-center">
          <p className="text-[14px] font-medium text-text-on-paper">{bootError}</p>
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="mt-4 rounded-full bg-ink-900 px-5 py-2.5 text-[13.5px] font-medium text-white"
          >
            Yeniden dene
          </button>
        </div>
      </div>
    );
  }

  return (
    <PanelContext.Provider value={value}>
      {/* Legal takes priority over the lock below: `POST /yasal/kabul` is
          explicitly answered even for a lapsed firm, and a person must be able
          to clear a revised notice whether or not they have paid. */}
      {pendingLegal.length > 0 ? (
        <LegalConsentGate
          pending={pendingLegal}
          onAccept={acceptLegal}
          onSignOut={() => {
            void signOut();
            router.push('/giris?cikis=1');
          }}
        />
      ) : locked ? (
        <TrialLockedScreen
          status={locked.status}
          planNameTr={locked.planNameTr}
          endsAt={locked.endsAt}
          onSignOut={() => {
            void signOut();
            router.push('/giris?cikis=1');
          }}
        />
      ) : (
        <>
          <InboxProvider>{children}</InboxProvider>

          {upgradeFeature && (
            <UpgradeDialog
              feature={upgradeFeature}
              plan={plan}
              trialDaysLeft={trialDaysLeft(subscriptionStatus, periodEnd)}
              onClose={() => setUpgradeFeature(null)}
            />
          )}

          {dpaRequest && (
            <DpaDialog
              isOwner={role === 'owner'}
              onClose={() => setDpaRequest(null)}
              onAccept={async () => {
                await acceptLegal('veri_isleme_sozlesmesi');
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
              onConnected={(email, host) => {
                setMailbox({ email, host, connectedAt: new Date().toISOString(), lastError: null });
              }}
              // GET /ben carries no address - the firm types its own.
              suggestedEmail={mailbox?.email ?? ''}
              onDetect={detectMailbox}
              onTest={(draft) => mailboxCall('/ayarlar/posta/dene', 'POST', draft)}
              onSave={(draft) => mailboxCall('/ayarlar/posta', 'PUT', draft)}
            />
          )}
        </>
      )}
    </PanelContext.Provider>
  );
}

/**
 * The screen a lapsed trial actually sees.
 *
 * "5 günlük süre bitince panelden atmalı kişi" - the user's own requirement
 * (2026-09-27). `authenticate()` already refuses every real route with 402 the
 * instant `current_period_end` passes; this is that same fact drawn as a
 * screen instead of a JSON body. There is no payment provider wired yet
 * (canliya-cikis-kontrol-listesi 6A), so the way out is a person rather than a
 * checkout - and the one promise that matters most is stated plainly, because
 * it is the first thing anyone in this state asks.
 */
function TrialLockedScreen({
  status,
  planNameTr,
  endsAt,
  onSignOut,
}: {
  status: string;
  planNameTr: string;
  endsAt: string | null;
  onSignOut: () => void;
}) {
  const endedTr = endsAt
    ? new Date(endsAt).toLocaleDateString('tr-TR', { day: 'numeric', month: 'long', year: 'numeric' })
    : null;

  return (
    <div className="flex min-h-screen items-center justify-center bg-paper-50 p-4">
      <div className="w-full max-w-[520px] rounded-card border border-black/10 bg-white p-7 text-center shadow-[0_40px_120px_-40px_rgba(0,0,0,0.5)]">
        <p className="eyebrow text-seal-600">
          {status === 'past_due' ? 'Ödeme alınamadı' : 'Deneme süreniz doldu'}
        </p>
        <h1 className="display mt-2 text-[22px] leading-[1.25] text-text-on-paper">
          {planNameTr} paketine devam etmek için ödeme gerekiyor
        </h1>
        <p className="mt-3 text-[13.5px] leading-[1.65] text-text-on-paper-muted">
          {endedTr ? `Süreniz ${endedTr} tarihinde doldu. ` : ''}
          Büronuzun taslakları, takip listesi ve ayarları silinmedi; ödeme tamamlandığında kaldığınız
          yerden devam edersiniz.
        </p>
        <p className="mt-4 text-[13px] leading-[1.6] text-text-on-paper-muted">
          Ödeme sistemi henüz bu ekrana bağlanmadı.
        </p>
        <div className="mt-6 flex items-center justify-center gap-3">
          <a
            href="mailto:infomevzudar@gmail.com"
            className="rounded-full bg-ink-900 px-5 py-2.5 text-[13.5px] font-medium text-white"
          >
            Bize yazın
          </a>
          <button
            type="button"
            onClick={onSignOut}
            className="text-[13px] text-text-on-paper-muted underline underline-offset-4"
          >
            Çıkış yap
          </button>
        </div>
      </div>
    </div>
  );
}

export function usePanel(): PanelState {
  const state = useContext(PanelContext);
  if (!state) throw new Error('usePanel must be used inside <PanelProvider> (app/panel/layout.tsx)');
  return state;
}
