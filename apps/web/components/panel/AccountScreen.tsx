'use client';

import Link from 'next/link';
import { useState } from 'react';
import { Dialog, DialogButton } from '@/components/ui/Dialog';
import { CURRENT_USER, MEMBERS } from '@/lib/panel-data';
import { usePanel } from './PanelContext';

/**
 * The person, as opposed to the firm.
 *
 * Notifications live here and not in the firm's settings because they belong
 * to whoever receives them (the API's `/ayarlar/bildirimler` has no role check
 * for the same reason). The three fields are the API's: `siklik`,
 * `gunlukSaat`, `kritikHemen`.
 *
 * There is no product-news opt-in: we send no marketing mail, so there is no
 * consent to collect and keep (removed 2026-09-13).
 *
 * Closing the account says what goes and what stays before it happens: the
 * audit and delivery records outlive the account, and a person deleting their
 * account is owed that sentence first. The full list is the API's `kalanlarTr`.
 */

type Cadence = 'immediate' | 'daily' | 'off';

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
  const [closing, setClosing] = useState(false);

  // What `app.close_account` will do: the last owner closes the firm, anybody
  // else - an owner beside another owner included (20260922110000) - leaves it.
  const active = MEMBERS.filter((m) => m.state === 'active');
  const closesFirm = CURRENT_USER.role === 'owner' && active.filter((m) => m.roleTr === 'Yönetici').length === 1;
  const others = active.length - 1;

  function exportData() {
    // The person's own data, as the panel knows it. The firm's records - its
    // clients, its drafts - are the firm's, and are exported by the firm.
    const payload = {
      disaAktarimTarihi: new Date().toISOString(),
      kullanici: { eposta: CURRENT_USER.email, rol: CURRENT_USER.roleTr },
      buro: { paket: panel.plan.nameTr },
      bildirimTercihleri: { siklik: cadence, gunlukSaat: hour, kritikHemen: critical },
      girisYontemi: 'Google',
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
          <Field label="E-posta" value={CURRENT_USER.email} mono />
          <Field label="Rol" value={CURRENT_USER.roleTr} />
        </dl>
        <p className="mt-4 text-[12.5px] leading-[1.65] text-text-on-paper-muted">
          Hakkınızda yalnızca e-posta adresinizi tutarız; adınızı, adresinizi ya da fatura bilgilerinizi
          istemeyiz. Mevzudar’ın ayrı bir şifresi de yoktur.
        </p>
      </section>

      {/* ------------------------------ security ---------------------------- */}
      <section className="rounded-card border border-black/8 bg-paper-50 p-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0 flex-1 basis-[300px]">
            <h2 className="display text-[18px] text-text-on-paper">Giriş ve güvenlik</h2>
            <p className="mt-1.5 text-[13.5px] leading-[1.65] text-text-on-paper-muted">
              Giriş Google ile yapılır. Hesabınızın güvenliği Google hesabınızın güvenliğidir: iki adımlı
              doğrulamanın açık olduğundan emin olun.
            </p>
          </div>
          <button
            type="button"
            onClick={() => setSignOutAll(true)}
            className="shrink-0 rounded-full border border-black/15 px-4 py-2.5 text-[13.5px] text-text-on-paper transition-colors hover:border-black/30 hover:bg-black/[0.03]"
          >
            Tüm cihazlardan çıkış yap
          </button>
        </div>
      </section>

      {/* --------------------------- notifications -------------------------- */}
      <section id="bildirimler" className="scroll-mt-24 rounded-card border border-black/8 bg-paper-50 p-6">
        <h2 className="display text-[18px] text-text-on-paper">Bildirimler</h2>
        <p className="mt-1.5 text-[13.5px] leading-[1.65] text-text-on-paper-muted">
          İncelemenizi bekleyen yayınlar için size ne zaman yazalım? İletide yalnızca sayılar ve mevzuat
          başlıkları olur; müvekkil adı ya da adresi hiçbir zaman e-postaya konmaz.
        </p>

        <fieldset className="mt-4">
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
        </div>

        <div className="mt-5 flex items-center gap-3">
          <button
            type="button"
            onClick={() => setSaved(true)}
            className="rounded-full bg-ink-900 px-5 py-2.5 text-[13.5px] font-semibold text-text-on-ink transition-transform hover:-translate-y-0.5"
          >
            Kaydet
          </button>
          {saved && (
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
          description="Bu cihaz dahil, açık olan bütün oturumlarınız kapanır. Tekrar girmek için Google ile giriş yapmanız yeterli."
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

      {closing && <CloseAccountDialog closesFirm={closesFirm} others={others} onClose={() => setClosing(false)} />}
    </div>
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
