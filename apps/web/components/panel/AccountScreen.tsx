'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { Dialog, DialogButton } from '@/components/ui/Dialog';
import { ApiError, api, clearSession } from '@/lib/api';
import { MEMBERS } from '@/lib/panel-data';
import { usePanel } from './PanelContext';

/**
 * The person, as opposed to the firm.
 *
 * Notifications live here and not in the firm's settings because they belong
 * to whoever receives them (the API's `/ayarlar/bildirimler` has no role check
 * for the same reason). The four fields are the API's: `bildirimAdresi`,
 * `siklik`, `gunlukSaat`, `kritikHemen` - read on open, written on save.
 *
 * Until 2026-10-05 this section was the panel's sample data: "Kaydet" only drew
 * "Kaydedildi" and nothing reached the API, so no member could give an address.
 * It matters more now: the address is also where a password reset code goes.
 *
 * There is no product-news opt-in: we send no marketing mail, so there is no
 * consent to collect and keep (removed 2026-09-13).
 *
 * Closing the account says what goes and what stays before it happens: the
 * audit and delivery records outlive the account, and a person deleting their
 * account is owed that sentence first. The full list is the API's `kalanlarTr`.
 */

type Cadence = 'immediate' | 'daily' | 'off';

/** What `GET` and `PATCH /ayarlar/bildirimler` answer with. */
interface NotificationSettingsResponse {
  siklik: Cadence;
  gunlukSaat: number;
  kritikHemen: boolean;
  /** Absent when the member has no preference row yet. */
  bildirimAdresi?: string | null;
}

const CADENCES: { key: Cadence; labelTr: string; noteTr: string }[] = [
  { key: 'daily', labelTr: 'Günlük özet', noteTr: 'Bekleyen her şey tek iletide, seçtiğiniz saatte.' },
  { key: 'immediate', labelTr: 'Anında', noteTr: 'Her taramadan sonra bir ileti. Az yayın bekleyen bürolar için.' },
  { key: 'off', labelTr: 'Kapalı', noteTr: 'E-posta gelmez; panele girdiğinizde görürsünüz.' },
];

export function AccountScreen() {
  const panel = usePanel();
  const [cadence, setCadence] = useState<Cadence>('daily');
  const [hour, setHour] = useState(8);
  const [critical, setCritical] = useState(true);
  const [saved, setSaved] = useState(false);
  const [signOutAll, setSignOutAll] = useState(false);
  const [changingPassword, setChangingPassword] = useState(false);
  const [closing, setClosing] = useState(false);
  /**
   * The only address the product holds about a member, and only because they
   * typed it here. Empty is the default and a valid answer: identity is a
   * username, so there is nothing to fall back on and nothing to leak.
   */
  const [notifyEmail, setNotifyEmail] = useState('');
  /**
   * Set only from the API's answer. The panel starts in preview and boots into
   * the real session a moment later, so "ready" must not be a state that the
   * preview can leave behind: saving before the real values arrived would write
   * the defaults over the member's own settings.
   */
  const [loaded, setLoaded] = useState<'pending' | 'ok' | 'failed'>('pending');
  const settingsState: 'loading' | 'ready' | 'failed' = panel.preview
    ? 'ready'
    : loaded === 'ok'
      ? 'ready'
      : loaded === 'failed'
        ? 'failed'
        : 'loading';
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  function apply(settings: NotificationSettingsResponse) {
    setCadence(settings.siklik);
    setHour(settings.gunlukSaat);
    setCritical(settings.kritikHemen);
    setNotifyEmail(settings.bildirimAdresi ?? '');
  }

  useEffect(() => {
    // The static preview has no session and no API; its sample values stay.
    if (panel.preview) return;
    let cancelled = false;
    api<NotificationSettingsResponse>('/ayarlar/bildirimler')
      .then((settings) => {
        if (cancelled) return;
        apply(settings);
        setLoaded('ok');
      })
      .catch(() => {
        if (!cancelled) setLoaded('failed');
      });
    return () => {
      cancelled = true;
    };
  }, [panel.preview]);

  async function saveSettings() {
    setSaveError(null);
    if (panel.preview) {
      setSaved(true);
      return;
    }
    setSaving(true);
    try {
      const settings = await api<NotificationSettingsResponse>('/ayarlar/bildirimler', {
        method: 'PATCH',
        body: {
          siklik: cadence,
          gunlukSaat: hour,
          kritikHemen: critical,
          // Empty removes it; the API distinguishes that from leaving it alone.
          bildirimAdresi: notifyEmail.trim(),
        },
      });
      apply(settings);
      setSaved(true);
    } catch (error) {
      setSaveError(error instanceof ApiError ? error.message : 'Kaydedilemedi. Yeniden deneyin.');
    } finally {
      setSaving(false);
    }
  }

  // What `app.close_account` will do: the last owner closes the firm, anybody
  // else - an owner beside another owner included (20260922110000) - leaves it.
  const active = MEMBERS.filter((m) => m.state === 'active');
  const closesFirm = panel.isOwner && active.filter((m) => m.roleTr === 'Yönetici').length === 1;
  const others = active.length - 1;

  function exportData() {
    // The person's own data, as the panel knows it. The firm's records - its
    // clients, its drafts - are the firm's, and are exported by the firm.
    const payload = {
      disaAktarimTarihi: new Date().toISOString(),
      kullanici: { kullaniciAdi: panel.username, rol: panel.roleTr },
      buro: { paket: panel.plan.nameTr },
      bildirimTercihleri: {
        siklik: cadence,
        gunlukSaat: hour,
        kritikHemen: critical,
        bildirimAdresi: notifyEmail.trim() || null,
      },
      girisYontemi: 'Kullanıcı adı ve şifre',
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'mevzudar-verilerim.json';
    link.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="mx-auto max-w-[860px] space-y-5">
      {/* ------------------------------ profile ----------------------------- */}
      <section className="rounded-card border border-black/8 bg-paper-50 p-6">
        <h2 className="display text-[18px] text-text-on-paper">Profil</h2>
        <dl className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Field label="Giriş adı" value={panel.username} mono />
          <Field label="Rol" value={panel.roleTr} />
        </dl>
        <p className="mt-4 text-[12.5px] leading-[1.65] text-text-on-paper-muted">
          Hakkınızda yalnızca bu giriş adını ve şifrenizin özetini tutarız; adınızı, e-posta adresinizi,
          telefonunuzu ya da fatura bilgilerinizi istemeyiz. Bildirim isterseniz aşağıya bir adres
          yazarsınız — o da yalnızca bildirim ve şifre sıfırlama kodu göndermek içindir ve dilediğiniz zaman
          silebilirsiniz.
        </p>
      </section>

      {/* ------------------------------ security ---------------------------- */}
      <section className="rounded-card border border-black/8 bg-paper-50 p-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0 flex-1 basis-[300px]">
            <h2 className="display text-[18px] text-text-on-paper">Giriş ve güvenlik</h2>
            <p className="mt-1.5 text-[13.5px] leading-[1.65] text-text-on-paper-muted">
              Giriş adınız ve şifreniz Mevzudar’ın kendi hesabıdır; başka bir sağlayıcıya bağlı değildir.
              Şifrenizi değiştirdiğinizde bu cihaz dahil bütün oturumlarınız kapanır; yeni şifrenizle yeniden
              girersiniz.
            </p>
          </div>
          <div className="flex shrink-0 flex-wrap gap-2">
            <button
              type="button"
              onClick={() => setChangingPassword(true)}
              className="rounded-full border border-black/15 px-4 py-2.5 text-[13.5px] text-text-on-paper transition-colors hover:border-black/30 hover:bg-black/[0.03]"
            >
              Şifreyi değiştir
            </button>
            <button
              type="button"
              onClick={() => setSignOutAll(true)}
              className="rounded-full border border-black/15 px-4 py-2.5 text-[13.5px] text-text-on-paper transition-colors hover:border-black/30 hover:bg-black/[0.03]"
            >
              Tüm cihazlardan çıkış yap
            </button>
          </div>
        </div>
      </section>

      {/* --------------------------- notifications -------------------------- */}
      <section id="bildirimler" className="scroll-mt-24 rounded-card border border-black/8 bg-paper-50 p-6">
        <h2 className="display text-[18px] text-text-on-paper">Bildirimler</h2>
        <p className="mt-1.5 text-[13.5px] leading-[1.65] text-text-on-paper-muted">
          İncelemenizi bekleyen yayınlar için size ne zaman yazalım? İletide yalnızca sayılar ve mevzuat
          başlıkları olur; müvekkil adı ya da adresi hiçbir zaman e-postaya konmaz.
        </p>

        {/*
          The address comes first because without it nothing below has any
          effect: since 2026-09-25 identity is a username, so this is the only
          address the product has for a member, and a cadence chosen with the
          field empty is a setting that silently does nothing.
        */}
        <label className="mt-4 block">
          <span className="block text-[13px] font-medium text-text-on-paper">Bildirim adresi</span>
          <span className="mt-0.5 block text-[12px] leading-[1.55] text-text-on-paper-muted">
            Bildirimleri ve şifrenizi unutursanız sıfırlama kodunu nereye gönderelim? Girişte e-posta
            istemiyoruz; burası boşsa bildirim gönderilmez ve şifrenizi yalnızca kurtarma kodunuzla
            sıfırlayabilirsiniz. Boşaltırsanız adres silinir.
          </span>
          <input
            type="email"
            inputMode="email"
            autoComplete="email"
            value={notifyEmail}
            placeholder="avukat@buronuz.av.tr"
            onChange={(e) => {
              setNotifyEmail(e.target.value);
              setSaved(false);
            }}
            className="mt-2 w-full max-w-[420px] rounded-xl border border-black/12 bg-white px-3.5 py-2.5 text-[14px] text-text-on-paper focus:border-seal-500/50 focus:outline-none"
          />
        </label>

        <fieldset className="mt-5">
          <legend className="sr-only">Bildirim sıklığı</legend>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
            {CADENCES.map((option) => (
              <label
                key={option.key}
                className={`cursor-pointer rounded-xl border p-3.5 transition-colors ${
                  cadence === option.key ? 'border-seal-500 bg-seal-500/[0.06]' : 'border-black/10 hover:border-black/25'
                }`}
              >
                <input
                  type="radio"
                  name="siklik"
                  checked={cadence === option.key}
                  onChange={() => {
                    setCadence(option.key);
                    setSaved(false);
                  }}
                  className="sr-only"
                />
                <span className="block text-[13.5px] font-medium text-text-on-paper">{option.labelTr}</span>
                <span className="mt-0.5 block text-[12px] leading-[1.5] text-text-on-paper-muted">{option.noteTr}</span>
              </label>
            ))}
          </div>
        </fieldset>

        {cadence === 'daily' && (
          <label className="mt-4 flex items-center gap-3 text-[13.5px] text-text-on-paper">
            Özet saati
            <select
              value={hour}
              onChange={(e) => {
                setHour(Number(e.target.value));
                setSaved(false);
              }}
              className="rounded-lg border border-black/12 bg-white px-3 py-2 text-[13.5px] text-text-on-paper"
            >
              {Array.from({ length: 24 }, (_, h) => (
                <option key={h} value={h}>
                  {String(h).padStart(2, '0')}:00
                </option>
              ))}
            </select>
            <span className="cite text-text-on-paper-muted">İstanbul saati</span>
          </label>
        )}

        <div className="mt-5 space-y-3 border-t border-black/8 pt-5">
          <Toggle
            checked={critical}
            onChange={(v) => {
              setCritical(v);
              setSaved(false);
            }}
            title="Kritik mevzuatı beklemeden bildir"
            note="Son tarihli bir yükümlülük getiren düzenleme, günlük özeti beklemez."
          />
          {/*
            Not a toggle: following a law is the choice, and the notice is what
            following it means. A separate switch would let a firm keep a watch
            list that tells it nothing - which is the state the watch list was
            in until 2026-09-26.
          */}
          <p className="text-[12.5px] leading-[1.6] text-text-on-paper-muted">
            <Link href="/panel/takip" className="text-text-on-paper underline underline-offset-4">
              Takip listenizdeki
            </Link>{' '}
            bir kanunun yürürlükteki metni değişirse, sıklık ayarınızı beklemeden aynı adrese yazarız.
            İleti neyin değiştiğini söylemez; kanunun adını, tarihi ve metnin bağlantısını taşır.
          </p>
        </div>

        <div className="mt-5 flex items-center gap-3">
          <button
            type="button"
            onClick={() => void saveSettings()}
            disabled={saving || settingsState !== 'ready'}
            className="rounded-full bg-ink-900 px-5 py-2.5 text-[13.5px] font-semibold text-text-on-ink transition-transform hover:-translate-y-0.5 disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:translate-y-0"
          >
            {saving ? 'Kaydediliyor…' : 'Kaydet'}
          </button>
          {settingsState === 'loading' && (
            <span role="status" className="text-[13px] text-text-on-paper-muted">
              Tercihleriniz yükleniyor…
            </span>
          )}
          {settingsState === 'failed' && (
            <span role="alert" className="text-[13px] text-seal-600">
              Tercihleriniz yüklenemedi. Sayfayı yenileyip tekrar deneyin.
            </span>
          )}
          {saveError && (
            <span role="alert" className="text-[13px] text-seal-600">
              {saveError}
            </span>
          )}
          {saved && !saveError && (
            <span role="status" className="text-[13px] text-verdict-600">
              Kaydedildi
            </span>
          )}
        </div>
      </section>

      {/* ------------------------------- data ------------------------------- */}
      <section className="rounded-card border border-black/8 bg-paper-50 p-6">
        <h2 className="display text-[18px] text-text-on-paper">Verileriniz</h2>
        <p className="mt-1.5 text-[13.5px] leading-[1.65] text-text-on-paper-muted">
          Hakkınızda tuttuğumuz bilgileri indirebilir, düzeltilmesini ya da silinmesini isteyebilirsiniz.
          Nasıl işlediğimiz{' '}
          <Link href="/yasal/kvkk-aydinlatma" className="text-text-on-paper underline underline-offset-4">
            KVKK Aydınlatma Metni
          </Link>
          ’nde; başvuru yolları{' '}
          <Link href="/yasal/kvkk-basvuru" className="text-text-on-paper underline underline-offset-4">
            KVKK Başvuru Rehberi
          </Link>
          ’nde.
        </p>
        <button
          type="button"
          onClick={exportData}
          className="mt-4 rounded-full border border-black/15 px-4 py-2.5 text-[13.5px] text-text-on-paper transition-colors hover:border-black/30 hover:bg-black/[0.03]"
        >
          Verilerimi indir (JSON)
        </button>
      </section>

      <section id="hesap-kapat" className="scroll-mt-24 rounded-card border border-seal-500/20 bg-paper-50 p-6">
        <h2 className="display text-[18px] text-text-on-paper">Hesabı kapat</h2>
        <p className="mt-1.5 text-[13.5px] leading-[1.65] text-text-on-paper-muted">
          Hesabınız ve büro üyeliğiniz silinir, oturumlarınız kapanır. Büronun tek yöneticisiyseniz büro da
          kapanır. Neyin kaldığını kapatmadan önce gösteriyoruz.
        </p>
        <button
          type="button"
          onClick={() => setClosing(true)}
          className="mt-4 rounded-full border border-seal-500/35 px-4 py-2.5 text-[13.5px] font-semibold text-seal-600 transition-colors hover:bg-seal-500/[0.06]"
        >
          Hesabımı kapat
        </button>
      </section>

      {signOutAll && (
        <Dialog
          open
          onClose={() => setSignOutAll(false)}
          size="sm"
          title="Tüm cihazlardan çıkış"
          description="Bu cihaz dahil, açık olan bütün oturumlarınız kapanır. Tekrar girmek için giriş adınız ve şifreniz yeterli."
          footer={
            <>
              <DialogButton variant="quiet" onClick={() => setSignOutAll(false)}>
                Vazgeç
              </DialogButton>
              <DialogButton href="/giris?cikis=1">Çıkış yap</DialogButton>
            </>
          }
        />
      )}

      {changingPassword && (
        <ChangePasswordDialog preview={panel.preview} onClose={() => setChangingPassword(false)} />
      )}

      {closing && <CloseAccountDialog closesFirm={closesFirm} others={others} onClose={() => setClosing(false)} />}
    </div>
  );
}

/**
 * Changing the password, which since 2026-09-25 is the only credential there is.
 *
 * The current one is asked for because a browser somebody left open should not
 * be enough to lock its owner out of their own firm - `POST /sifre` requires it
 * for the same reason, and the check that matters is the server's.
 *
 * What it does not offer is a way out for somebody who has forgotten it. That
 * is deliberate and it is the recovery code: we hold no address for a member
 * unless they gave one for notifications, so there is nowhere to send a reset
 * link. The owner can reissue a member's password; the owner's own way back is
 * the code they were shown once at registration.
 */
/**
 * `POST /sifre`. Until 2026-10-05 this dialog was sample data in every session:
 * "Değiştir" drew "Önizleme: şifre değişmedi" and nothing reached the API. Now
 * only the static preview keeps that answer. A change ends every session - this
 * one too (`20261005130000`) - so success leaves for the sign-in screen.
 */
function ChangePasswordDialog({ preview, onClose }: { preview: boolean; onClose: () => void }) {
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [again, setAgain] = useState('');
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<{ field: string | null; message: string } | null>(null);
  const router = useRouter();

  async function change() {
    setProblem(null);
    if (preview) {
      setDone(true);
      return;
    }
    setBusy(true);
    try {
      await api('/sifre', { method: 'POST', body: { mevcutSifre: current, yeniSifre: next } });
      // Every refresh token was revoked with the change and this access token is
      // now refused too; keeping either would only produce a confusing 401.
      clearSession();
      router.replace('/giris?durum=sifre-degisti');
    } catch (error) {
      const failure = error instanceof ApiError ? error : null;
      const field = failure?.body['alan'];
      setProblem({
        field: typeof field === 'string' ? field : null,
        message:
          failure?.status === 429
            ? 'Çok fazla deneme yapıldı. Lütfen bir süre sonra yeniden deneyin.'
            : (failure?.message ?? 'Şifre değiştirilemedi. Yeniden deneyin.'),
      });
      setBusy(false);
    }
  }

  // The server is the authority (`passwordProblem` in @mr/core); this is only
  // enough to stop the obvious mistakes before a round trip.
  const tooShort = next.length > 0 && next.length < 10;
  const mismatch = again.length > 0 && again !== next;
  const ready = current.length > 0 && next.length >= 10 && again === next;

  return (
    <Dialog
      open
      onClose={onClose}
      size="sm"
      eyebrow="Giriş ve güvenlik"
      title={done ? 'Önizleme: şifre değişmedi' : 'Şifreyi değiştir'}
      description={
        done
          ? 'Önizlemede şifre değiştirilmez. Gerçek hesapta değiştirdiğiniz anda diğer cihazlardaki oturumlar kapanır.'
          : 'Yeni şifre en az 10 karakter olmalı. Uzunluk karmaşıklıktan daha çok işe yarar; bir parola cümlesi iyi bir seçimdir.'
      }
      footer={
        done ? (
          <DialogButton onClick={onClose}>Tamam</DialogButton>
        ) : (
          <>
            <DialogButton variant="quiet" onClick={onClose}>
              Vazgeç
            </DialogButton>
            <DialogButton disabled={!ready || busy} onClick={() => void change()}>
              {busy ? 'Değiştiriliyor…' : 'Değiştir'}
            </DialogButton>
          </>
        )
      }
    >
      {!done && (
        <div className="space-y-3.5">
          <PasswordField
            label="Şu anki şifreniz"
            value={current}
            autoComplete="current-password"
            onChange={setCurrent}
            problem={problem?.field === 'mevcutSifre' ? problem.message : undefined}
          />
          <PasswordField
            label="Yeni şifre"
            value={next}
            autoComplete="new-password"
            onChange={setNext}
            problem={
              tooShort ? 'En az 10 karakter.' : problem?.field === 'yeniSifre' ? problem.message : undefined
            }
          />
          <PasswordField
            label="Yeni şifre (tekrar)"
            value={again}
            autoComplete="new-password"
            onChange={setAgain}
            problem={mismatch ? 'İki şifre aynı değil.' : undefined}
          />
          {problem && problem.field === null && (
            <p role="alert" className="text-[12.5px] text-seal-600">
              {problem.message}
            </p>
          )}
        </div>
      )}
    </Dialog>
  );
}

function PasswordField({
  label,
  value,
  autoComplete,
  onChange,
  problem,
}: {
  label: string;
  value: string;
  autoComplete: string;
  onChange: (value: string) => void;
  problem?: string;
}) {
  return (
    <label className="block">
      <span className="block text-[13px] text-text-on-paper">{label}</span>
      <input
        type="password"
        value={value}
        autoComplete={autoComplete}
        onChange={(e) => onChange(e.target.value)}
        className="mt-1.5 w-full rounded-xl border border-black/12 bg-white px-3.5 py-2.5 text-[14px] text-text-on-paper focus:border-seal-500/50 focus:outline-none"
      />
      {problem && <span className="mt-1 block text-[12px] text-seal-600">{problem}</span>}
    </label>
  );
}

/**
 * Says what `DELETE /hesap` will actually do, before it does it.
 *
 * Until 2026-09-22 this told the last owner they could not close (the API
 * closes the firm) and promised erasure "within 30 days" (it is immediate).
 * The screen and the database now describe the same thing: the last owner
 * closes the firm, everybody else leaves it, and neither can be undone.
 */
function CloseAccountDialog({
  closesFirm,
  others,
  onClose,
}: {
  closesFirm: boolean;
  others: number;
  onClose: () => void;
}) {
  const [typed, setTyped] = useState('');
  const [done, setDone] = useState(false);
  const phrase = 'HESABIMI KAPAT';

  const description = closesFirm
    ? `Büronun tek yöneticisisiniz: hesabınızla birlikte büro da kapanır. Müvekkil kayıtları, taslaklar, takip listesi ve ayarlar silinir, posta kutusu bağlantısı kaldırılır${
        others > 0 ? `; ekipteki ${others} kişi de erişimini kaybeder` : ''
      }. Denetim ve gönderim kayıtları yasal zorunluluk nedeniyle 3 yıl saklanır. İşlem hemen yapılır ve geri alınamaz.`
    : 'Büro üyeliğiniz ve bildirim tercihleriniz silinir; başka bir büroya üye değilseniz hesabınız da silinir. Büro çalışmaya devam eder. Denetim kaydındaki işlemleriniz 3 yıl saklanır. İşlem hemen yapılır ve geri alınamaz.';

  return (
    <Dialog
      open
      onClose={onClose}
      size="md"
      eyebrow="Hesabı kapat"
      title={done ? 'Önizleme: hesap kapatılmadı' : closesFirm ? 'Büronuz da kapanacak' : 'Hesabınızı kapatmak üzeresiniz'}
      description={
        done ? 'Önizlemede hesap kapatılmaz. Gerçek hesapta bu işlem hemen yapılır.' : description
      }
      footer={
        done ? (
          <DialogButton onClick={onClose}>Tamam</DialogButton>
        ) : (
          <>
            <DialogButton variant="quiet" onClick={onClose}>
              Vazgeç
            </DialogButton>
            <DialogButton disabled={typed.trim().toLocaleUpperCase('tr') !== phrase} onClick={() => setDone(true)}>
              Hesabımı kapat
            </DialogButton>
          </>
        )
      }
    >
      {!done && closesFirm && others > 0 && (
        <p className="mb-4 text-[13px] leading-[1.6] text-text-on-paper-muted">
          Büro devam etsin mi?{' '}
          <Link href="/panel/uyeler" className="text-text-on-paper underline underline-offset-4">
            Önce başka birini yönetici yapın
          </Link>
          ; o zaman yalnızca siz ayrılırsınız.
        </p>
      )}
      {!done && (
        <label className="block">
          <span className="block text-[13px] text-text-on-paper">
            Onaylamak için <span className="cite font-semibold">{phrase}</span> yazın
          </span>
          <input
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
            className="mt-1.5 w-full rounded-xl border border-black/12 bg-white px-3.5 py-2.5 text-[14px] text-text-on-paper focus:border-seal-500/50 focus:outline-none"
          />
        </label>
      )}
    </Dialog>
  );
}

function Field({ label, value, mono }: { label: string; value: string; mono?: boolean }) {
  return (
    <div>
      <dt className="eyebrow text-text-on-paper-muted">{label}</dt>
      <dd className={`mt-1.5 text-[14px] text-text-on-paper ${mono ? 'cite text-[13px]' : ''}`}>{value}</dd>
    </div>
  );
}

function Toggle({
  checked,
  onChange,
  title,
  note,
}: {
  checked: boolean;
  onChange: (value: boolean) => void;
  title: string;
  note: string;
}) {
  return (
    <div className="flex items-start gap-4">
      <div className="min-w-0 flex-1">
        <p className="text-[13.5px] text-text-on-paper">{title}</p>
        <p className="mt-0.5 text-[12.5px] leading-[1.6] text-text-on-paper-muted">{note}</p>
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-label={title}
        onClick={() => onChange(!checked)}
        className={`relative mt-0.5 h-[26px] w-[46px] shrink-0 rounded-full transition-colors duration-300 ${checked ? 'bg-seal-500' : 'bg-black/15'}`}
      >
        <span
          aria-hidden
          className={`absolute left-0 top-[3px] h-5 w-5 rounded-full bg-white shadow transition-transform duration-300 ${
            checked ? 'translate-x-[23px]' : 'translate-x-[3px]'
          }`}
        />
      </button>
    </div>
  );
}
