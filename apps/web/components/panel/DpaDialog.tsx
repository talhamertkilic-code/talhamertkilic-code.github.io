'use client';

import { useState } from 'react';
import { Dialog, DialogButton } from '@/components/ui/Dialog';

/**
 * The data-processing agreement, asked for at the moment it becomes necessary.
 *
 * Not at signup: a firm that never adds a client never holds a client's
 * personal data, and has no reason to approve an agreement it will not use -
 * on any package, since every package sends to clients (2026-10-05). It is asked
 * the first time the firm is about to put a client on a list - the moment it
 * becomes a data controller - and the database agrees: `app.assert_dpa_signed`
 * refuses the insert on `recipients` until `organizations.dpa_accepted_at` is set.
 *
 * An approval, not a signature ceremony: the dialog says in plain words what
 * the firm is agreeing to and what happens either way. "Onaylıyorum" opens the
 * client features; "Onaylamıyorum" closes the dialog and leaves them shut,
 * with the rest of the product untouched. Only an owner can approve
 * (`app.accept_dpa` checks the role); anyone else is told who can.
 */

const POINTS: { title: string; body: string }[] = [
  {
    title: 'Sorumluluk sizde',
    body:
      'Müvekkillerinizin e-posta adresi üzerinde veri sorumlusu büronuzdur. Onayları almak, ' +
      'müvekkilleri aydınlatmak ve taleplerini karşılamak büronuza aittir; Mevzudar bu veriyi ' +
      'yalnızca sizin talimatınızla, bu hizmet için işler.',
  },
  {
    title: 'Hangi veri',
    body:
      'Yalnızca müvekkilin e-posta adresi, segmenti, sabit listelerden seçilen profil etiketleri ' +
      've onay kaydı (isterseniz onayın nerede durduğunu belirten kısa bir not). Ad, telefon ya da ' +
      'adres tutulmaz — şemada bu alanlar yok.',
  },
  {
    title: 'Yapay zekâya gitmez',
    body:
      'Özetleme girdisi yalnızca kamuya açık mevzuat metnidir. Müvekkil adresi yalnızca gönderim ' +
      'anında iletiye eklenir.',
  },
  {
    title: 'Abonelikten çıkan silinir',
    body:
      'Her müvekkil iletisinin altında tek tıkla çıkma bağlantısı bulunur. Müvekkil onayladığında ' +
      'aboneliği biter, kuyruktaki iletileri iptal edilir ve kişisel verisi sistemden silinir. ' +
      'Adresinin geri çevrilemez özeti bastırma listesinde kalır: aynı adres yeniden eklenip ' +
      'yazılamaz. Bu işlemi büro geri alamaz.',
  },
  {
    title: 'Saklanan tek şey',
    body:
      'Gönderilmiş ticari iletilerin kaydı, 6563 sayılı Kanun’un ispat yükü nedeniyle 3 yıl ' +
      'saklanır. Bu kayıtlarda ad ya da e-posta adresi yer almaz.',
  },
  {
    title: 'Güvenlik ve bildirim',
    body:
      'Büro verileri birbirinden ayrı ve şifreli tutulur. Bir ihlal olursa size en geç 24 saat ' +
      'içinde haber veririz; KVK Kurumu’na bildirim veri sorumlusu olarak büronuza aittir.',
  },
];

export function DpaDialog({
  isOwner,
  onClose,
  onAccept,
}: {
  isOwner: boolean;
  onClose: () => void;
  /** Records the acceptance against `POST /yasal/kabul`. Throws on failure. */
  onAccept: () => Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function confirm(): Promise<void> {
    setBusy(true);
    setError(null);
    try {
      await onAccept();
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : 'Onay kaydedilemedi. Yeniden deneyin.');
      setBusy(false);
    }
    // No `finally`: on success the dialog is closed by the caller, and setting
    // `busy` false first would flash the button back to its resting state.
  }

  return (
    <Dialog
      open
      onClose={onClose}
      size="md"
      eyebrow="Müvekkil özellikleri"
      title="Veri İşleyen Sözleşmesi"
      description="Müvekkil listesi ve müvekkile gönderim bu sözleşmeyi onaylamanızla açılır. Onaylamazsanız bu özellikler kapalı kalır; Mevzudar’ın geri kalanını kullanmaya devam edersiniz."
      footer={
        isOwner ? (
          <>
            <DialogButton variant="quiet" onClick={onClose}>
              Onaylamıyorum
            </DialogButton>
            <DialogButton variant="primary" disabled={busy} onClick={() => void confirm()}>
              {busy ? 'Kaydediliyor…' : 'Onaylıyorum'}
            </DialogButton>
          </>
        ) : (
          <DialogButton onClick={onClose}>Anladım</DialogButton>
        )
      }
    >
      {error && (
        <p role="alert" className="mb-4 rounded-xl border border-seal-500/30 bg-seal-500/[0.06] px-4 py-3 text-[13px] text-text-on-paper">
          {error}
        </p>
      )}
      <ul className="space-y-2.5">
        {POINTS.map((point) => (
          <li key={point.title} className="rounded-xl border border-black/8 bg-white px-4 py-3">
            <p className="text-[13.5px] font-semibold text-text-on-paper">{point.title}</p>
            <p className="mt-0.5 text-[12.5px] leading-[1.6] text-text-on-paper-muted">{point.body}</p>
          </li>
        ))}
      </ul>

      <p className="mt-4 text-[12.5px] leading-[1.6] text-text-on-paper-muted">
        Tam metin:{' '}
        <a
          href="/yasal/veri-isleme-sozlesmesi"
          target="_blank"
          rel="noopener noreferrer"
          className="text-text-on-paper underline underline-offset-4"
        >
          Veri İşleyen Sözleşmesi
        </a>
        . Onay tarihi kayda geçer. Onaylamazsanız müvekkil özellikleri kapalı kalır; ürünün geri kalanı olduğu gibi çalışır.
      </p>

      {!isOwner && (
        <p className="mt-4 rounded-xl border border-brass-400/35 bg-brass-400/[0.07] p-4 text-[13px] leading-[1.6] text-text-on-paper">
          Bu onayı büro yöneticisi verir. Yöneticinizden panelde <span className="font-semibold">Ayarlar → Sözleşmeler</span>{' '}
          bölümünden onaylamasını isteyin.
        </p>
      )}
    </Dialog>
  );
}
