'use client';

import { useState } from 'react';
import { Dialog, DialogButton } from '@/components/ui/Dialog';

/**
 * Putting the compliance calendar into Outlook, Google Calendar or Apple
 * Calendar.
 *
 * A subscription address rather than an export: an exported file is a copy that
 * stops being true the day a new regulation arrives, and a subscription keeps
 * updating. The address is a credential - calendar apps cannot sign in - so the
 * dialog says so, shows it once, and offers a new one that invalidates the old.
 *
 * In the stand-in panel the address is made up here. Wired to the API it comes
 * from `POST /takvim/abonelik`, which keeps only its hash.
 */

const STEPS: { app: string; steps: string }[] = [
  {
    app: 'Outlook (web ve Microsoft 365)',
    steps: 'Takvim → Takvim ekle → İnternetten abone ol → adresi yapıştırın ve “Mevzudar” adını verin.',
  },
  {
    app: 'Outlook (Windows)',
    steps: 'Takvim → Takvim Ekle → İnternetten → adresi yapıştırın.',
  },
  {
    app: 'Google Takvim',
    steps:
      'Diğer takvimler yanındaki + → URL ile → adresi yapıştırın. Google abonelikleri birkaç saatte bir yeniler ve takvimin kendi hatırlatmalarını göstermez; hatırlatmalar e-postayla gelir.',
  },
  {
    app: 'Apple Takvim',
    steps: 'Dosya → Yeni Takvim Aboneliği → adresi yapıştırın.',
  },
];

function madeUpToken(): string {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function CalendarFeedDialog({
  subscribed,
  canManage,
  onClose,
  onChange,
}: {
  subscribed: boolean;
  /** Owners and lawyers make and remove the address; an assistant does not. */
  canManage: boolean;
  onClose: () => void;
  onChange: (subscribed: boolean) => void;
}) {
  const [address, setAddress] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [replaced, setReplaced] = useState(false);

  function create() {
    setReplaced(subscribed);
    setAddress(`${window.location.origin}/takvim/ics/${madeUpToken()}`);
    setCopied(false);
    onChange(true);
  }

  async function copy() {
    if (!address) return;
    try {
      await navigator.clipboard.writeText(address);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  }

  return (
    <Dialog
      open
      onClose={onClose}
      size="lg"
      eyebrow="Uyum takvimi"
      title="Tarihleri kendi takviminize ekleyin"
      description="Yürürlük ve son tarihler Outlook, Google ya da Apple takviminizde görünür; 7 gün ve 1 gün önce hatırlatılırsınız. Yeni bir düzenleme geldiğinde takvim kendiliğinden güncellenir."
      footer={
        <>
          {subscribed && canManage && (
            <DialogButton
              variant="quiet"
              onClick={() => {
                setAddress(null);
                onChange(false);
              }}
            >
              Aboneliği kaldır
            </DialogButton>
          )}
          <DialogButton variant="secondary" onClick={onClose}>
            Kapat
          </DialogButton>
          {canManage && (
            <DialogButton variant="primary" onClick={create}>
              {subscribed ? 'Yeni adres oluştur' : 'Abonelik adresi oluştur'}
            </DialogButton>
          )}
        </>
      }
    >
      {address ? (
        <div className="rounded-xl border border-verdict-500/25 bg-verdict-500/[0.05] p-4">
          <p className="text-[13px] font-medium text-text-on-paper">
            {replaced ? 'Yeni adresiniz — önceki adres artık çalışmıyor' : 'Abonelik adresiniz'}
          </p>
          <div className="mt-2.5 flex flex-col gap-2 sm:flex-row">
            <input
              readOnly
              value={address}
              onFocus={(e) => e.currentTarget.select()}
              aria-label="Takvim abonelik adresi"
              className="cite min-w-0 flex-1 rounded-lg border border-black/10 bg-white px-3 py-2.5 text-[12.5px] text-text-on-paper"
            />
            <button
              type="button"
              onClick={copy}
              className="shrink-0 rounded-lg bg-ink-900 px-4 py-2.5 text-[13px] font-semibold text-text-on-ink"
            >
              {copied ? 'Kopyalandı' : 'Kopyala'}
            </button>
          </div>
          <p className="mt-2 text-[12px] leading-[1.55] text-text-on-paper-muted">
            Adres bir kez gösterilir; biz yalnızca özetini saklarız. Kaybederseniz yenisini oluşturun.
          </p>
        </div>
      ) : subscribed ? (
        <p className="rounded-xl bg-paper-100 px-4 py-3 text-[13px] leading-[1.6] text-text-on-paper">
          Büronuzun bir abonelik adresi var. Güvenlik gereği adres yeniden gösterilmez; yeni bir takvim uygulamasına
          eklemek için yeni adres oluşturun — önceki adres o anda çalışmayı bırakır.
        </p>
      ) : null}

      {!canManage && (
        <p className="mt-3 rounded-xl bg-paper-100 px-4 py-3 text-[13px] leading-[1.6] text-text-on-paper-muted">
          Abonelik adresini büro yöneticisi ya da bir hukukçu oluşturur.
        </p>
      )}

      <div className="mt-5">
        <p className="eyebrow text-text-on-paper-muted">Nasıl eklenir</p>
        <ul className="mt-2.5 divide-y divide-black/6 rounded-xl border border-black/8 bg-white">
          {STEPS.map((item) => (
            <li key={item.app} className="px-4 py-3">
              <p className="text-[13px] font-medium text-text-on-paper">{item.app}</p>
              <p className="mt-0.5 text-[12.5px] leading-[1.55] text-text-on-paper-muted">{item.steps}</p>
            </li>
          ))}
        </ul>
      </div>

      <p className="mt-4 flex items-start gap-2 text-[12px] leading-[1.6] text-text-on-paper-muted">
        <span aria-hidden className="text-brass-500">⚠</span>
        <span>
          Adresi bilen herkes takvimi görebilir. Takvimde müvekkil bilgisi yoktur — yalnızca düzenlemelerin adları,
          tarihleri ve tarihi belirleyen cümleler. Adres paylaşıldıysa yenisini oluşturun; adresi oluşturan kişi bürodan
          ayrılınca adres kendiliğinden çalışmayı bırakır.
        </span>
      </p>
    </Dialog>
  );
}
