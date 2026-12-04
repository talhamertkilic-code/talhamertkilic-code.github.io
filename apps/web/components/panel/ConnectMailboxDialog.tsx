'use client';

import { useEffect, useState } from 'react';
import { Dialog, DialogButton } from '@/components/ui/Dialog';

/**
 * Connecting the firm's Gmail, with the permission said before Google says it.
 *
 * Google's consent screen will ask "Mevzudar'ın sizin adınıza e-posta
 * göndermesine izin verilsin mi?", and a lawyer who meets that sentence cold
 * reads it as "this product wants my mailbox". So this dialog says first, in
 * our words, the one scope we ask for and the ones we do not: `gmail.send`
 * only. Reading and draft scopes are a red line in CLAUDE.md - `gmail.compose`
 * alone would put the product under a yearly CASA audit.
 *
 * In the stand-in panel the Google step is simulated. Wired to the API, the
 * button posts to `/oauth/google/start` and the browser goes to Google; the
 * callback returns to `/ayarlar/posta?durum=…`, which redirects to Settings.
 */

const CAN = ['Onayladığınız iletileri büronuzun adresinden göndermek'];
const CANNOT = [
  'Gelen kutunuzu ya da herhangi bir iletinizi okumak',
  'Taslak oluşturmak, iletileri silmek ya da düzenlemek',
  'Kişilerinize, takviminize ya da Drive’ınıza erişmek',
];

export function ConnectMailboxDialog({
  onClose,
  onConnected,
  suggestedEmail,
}: {
  onClose: () => void;
  onConnected: (email: string) => void;
  suggestedEmail: string;
}) {
  const [stage, setStage] = useState<'explain' | 'redirecting' | 'done'>('explain');

  useEffect(() => {
    if (stage !== 'redirecting') return;
    const timer = window.setTimeout(() => {
      onConnected(suggestedEmail);
      setStage('done');
    }, 1400);
    return () => window.clearTimeout(timer);
  }, [stage, onConnected, suggestedEmail]);

  if (stage === 'done') {
    return (
      <Dialog
        open
        onClose={onClose}
        size="sm"
        eyebrow="Bağlandı"
        title="Gmail hesabınız bağlandı"
        description={
          <>
            Onayladığınız iletiler artık <span className="cite text-text-on-paper">{suggestedEmail}</span>{' '}
            adresinden çıkacak. Bağlantıyı istediğiniz an Ayarlar’dan kaldırabilirsiniz.
          </>
        }
        footer={
          <DialogButton variant="primary" onClick={onClose}>
            Tamam
          </DialogButton>
        }
      />
    );
  }

  return (
    <Dialog
      open
      onClose={onClose}
      size="md"
      eyebrow="Gönderim posta kutusu"
      title="Gmail hesabınızı bağlayın"
      description="Müvekkil e-postaları büronuzun kendi adresinden çıkar. Bunun için Google’dan tek bir izin isteriz: sizin adınıza e-posta gönderme izni."
      footer={
        <>
          <DialogButton variant="quiet" onClick={onClose}>
            Vazgeç
          </DialogButton>
          <button
            type="button"
            disabled={stage === 'redirecting'}
            onClick={() => setStage('redirecting')}
            className="inline-flex items-center justify-center gap-3 rounded-full border border-black/12 bg-white px-5 py-3 text-[14px] font-medium text-[#1f1f1f] transition-all duration-300 hover:-translate-y-0.5 hover:shadow-[0_12px_30px_-14px_rgba(0,0,0,0.4)] disabled:cursor-wait disabled:opacity-60"
          >
            <GoogleMark />
            {stage === 'redirecting' ? 'Google’a yönlendiriliyor…' : 'Google ile devam et'}
          </button>
        </>
      }
    >
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div className="rounded-xl border border-verdict-500/25 bg-verdict-500/[0.05] p-4">
          <p className="eyebrow text-verdict-600">İzin verdiğiniz</p>
          <ul className="mt-2.5 space-y-2">
            {CAN.map((line) => (
              <li key={line} className="flex items-start gap-2 text-[13px] leading-[1.55] text-text-on-paper">
                <span aria-hidden className="text-verdict-600">✓</span>
                {line}
              </li>
            ))}
          </ul>
          <p className="cite mt-3 text-text-on-paper-muted">kapsam: gmail.send</p>
        </div>
        <div className="rounded-xl border border-black/8 bg-white p-4">
          <p className="eyebrow text-text-on-paper-muted">İstemediğimiz</p>
          <ul className="mt-2.5 space-y-2">
            {CANNOT.map((line) => (
              <li key={line} className="flex items-start gap-2 text-[13px] leading-[1.55] text-text-on-paper-muted">
                <span aria-hidden className="text-seal-600">✕</span>
                {line}
              </li>
            ))}
          </ul>
        </div>
      </div>

      <ol className="mt-5 space-y-2.5 text-[13px] leading-[1.6] text-text-on-paper-muted">
        <li>
          <span className="rail-number mr-2 text-seal-600">01</span>
          Google’ın izin ekranı açılır ve gönderme iznini sorar.
        </li>
        <li>
          <span className="rail-number mr-2 text-seal-600">02</span>
          İzin verdiğinizde Google bize bir erişim anahtarı verir; bu anahtar veritabanında ayrıca
          şifrelenerek saklanır.
        </li>
        <li>
          <span className="rail-number mr-2 text-seal-600">03</span>
          Ayarlar sayfasına dönersiniz. Bağlantıyı buradan ya da Google hesabınızın güvenlik
          ayarlarından istediğiniz an kaldırabilirsiniz.
        </li>
      </ol>

      <p className="mt-4 text-[12px] leading-[1.6] text-text-on-paper-muted">
        Bağlamak gönderim başlatmaz: hiçbir ileti, siz bir taslağı ve alıcı listesini onaylamadan çıkmaz.
      </p>
    </Dialog>
  );
}

function GoogleMark() {
  return (
    <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden className="shrink-0">
      <path fill="#4285F4" d="M17.64 9.205c0-.639-.057-1.252-.164-1.841H9v3.481h4.844c-.209 1.125-.843 2.078-1.796 2.717v2.258h2.909c1.702-1.567 2.683-3.874 2.683-6.615z" />
      <path fill="#34A853" d="M9 18c2.43 0 4.467-.806 5.956-2.18l-2.909-2.258c-.806.54-1.837.859-3.047.859-2.344 0-4.328-1.583-5.036-3.71H.957v2.332A9 9 0 0 0 9 18z" />
      <path fill="#FBBC05" d="M3.964 10.71A5.41 5.41 0 0 1 3.682 9c0-.593.102-1.17.282-1.71V4.958H.957A9 9 0 0 0 0 9c0 1.452.348 2.827.957 4.042l3.007-2.332z" />
      <path fill="#EA4335" d="M9 3.58c1.321 0 2.508.454 3.44 1.346l2.582-2.582C13.463.892 11.426 0 9 0A9 9 0 0 0 .957 4.958L3.964 7.29C4.672 5.163 6.656 3.58 9 3.58z" />
    </svg>
  );
}
