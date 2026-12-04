'use client';

import { useEffect, useState } from 'react';
import { Dialog, DialogButton } from '@/components/ui/Dialog';
import { MICROSOFT_SENDING_AVAILABLE } from '@/lib/product';
import type { MailProvider } from './PanelContext';

/**
 * Connecting the firm's sending mailbox - Gmail, or Outlook / Microsoft 365 -
 * with the permission said before the provider says it.
 *
 * Google's consent screen asks "Mevzudar'ın sizin adınıza e-posta göndermesine
 * izin verilsin mi?", Microsoft's lists "Send mail as you", and a lawyer who
 * meets either cold reads it as "this product wants my mailbox". So this dialog
 * says first, in our words, the one permission we ask for and the ones we do
 * not: `gmail.send` or Graph's `Mail.Send`, nothing that reads (CLAUDE.md red
 * line #7).
 *
 * The choice comes first because a Turkish law office is as likely to run on
 * Microsoft 365 as on Google Workspace, and a product that only offers Gmail
 * tells half of them to go and open a Gmail account.
 *
 * In the stand-in panel the provider step is simulated. Wired to the API, the
 * button posts to `/oauth/google/start` or `/oauth/microsoft/start` and the
 * browser goes to the provider; both callbacks return to `/ayarlar/posta?durum=…`.
 */

const PROVIDERS: Record<MailProvider, {
  nameTr: string;
  hintTr: string;
  scope: string;
  cannot: string[];
  steps: [string, string, string];
  continueTr: string;
  redirectingTr: string;
}> = {
  gmail: {
    nameTr: 'Gmail / Google Workspace',
    hintTr: 'Büronuzun adresi Google’da barınıyorsa',
    scope: 'gmail.send',
    cannot: [
      'Gelen kutunuzu ya da herhangi bir iletinizi okumak',
      'Taslak oluşturmak, iletileri silmek ya da düzenlemek',
      'Kişilerinize, takviminize ya da Drive’ınıza erişmek',
    ],
    steps: [
      'Google’ın izin ekranı açılır ve gönderme iznini sorar.',
      'İzin verdiğinizde Google bize bir erişim anahtarı verir; bu anahtar veritabanında ayrıca şifrelenerek saklanır.',
      'Ayarlar sayfasına dönersiniz. Bağlantıyı buradan ya da Google hesabınızın güvenlik ayarlarından istediğiniz an kaldırabilirsiniz.',
    ],
    continueTr: 'Google ile devam et',
    redirectingTr: 'Google’a yönlendiriliyor…',
  },
  microsoft: {
    nameTr: 'Outlook / Microsoft 365',
    hintTr: MICROSOFT_SENDING_AVAILABLE ? 'Büronuzun adresi Microsoft’ta barınıyorsa' : 'Yakında',
    scope: 'Mail.Send',
    cannot: [
      'Gelen kutunuzu ya da herhangi bir iletinizi okumak (Mail.Read istenmez)',
      'İletileri taşımak, silmek ya da düzenlemek',
      'Kişilerinize, takviminize, OneDrive ya da Teams’e erişmek',
    ],
    steps: [
      'Microsoft’un oturum ekranı açılır; büronuzun hesabını seçip gönderme iznini onaylarsınız.',
      'Microsoft 365 yöneticiniz uygulama onayını kısıtladıysa ekranda “yönetici onayı gerekli” yazar; yönetici tek seferlik onay verir.',
      'Erişim anahtarı veritabanında ayrıca şifrelenerek saklanır. Bağlantıyı buradan ya da Microsoft hesap ayarlarınızdan kaldırabilirsiniz.',
    ],
    continueTr: 'Microsoft ile devam et',
    redirectingTr: 'Microsoft’a yönlendiriliyor…',
  },
};

export function ConnectMailboxDialog({
  onClose,
  onConnected,
  suggestedEmail,
}: {
  onClose: () => void;
  onConnected: (email: string, provider: MailProvider) => void;
  suggestedEmail: string;
}) {
  const [provider, setProvider] = useState<MailProvider>('gmail');
  const [stage, setStage] = useState<'explain' | 'redirecting' | 'done'>('explain');
  const copy = PROVIDERS[provider];

  useEffect(() => {
    if (stage !== 'redirecting') return;
    const timer = window.setTimeout(() => {
      onConnected(suggestedEmail, provider);
      setStage('done');
    }, 1400);
    return () => window.clearTimeout(timer);
  }, [stage, onConnected, suggestedEmail, provider]);

  if (stage === 'done') {
    return (
      <Dialog
        open
        onClose={onClose}
        size="sm"
        eyebrow="Bağlandı"
        title={`${provider === 'gmail' ? 'Gmail' : 'Outlook'} hesabınız bağlandı`}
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
      title="Büronuzun posta kutusunu bağlayın"
      description="Müvekkil e-postaları büronuzun kendi adresinden çıkar. Bunun için e-posta sağlayıcınızdan tek bir izin isteriz: sizin adınıza e-posta gönderme izni."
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
            {provider === 'gmail' ? <GoogleMark /> : <MicrosoftMark />}
            {stage === 'redirecting' ? copy.redirectingTr : copy.continueTr}
          </button>
        </>
      }
    >
      <div role="radiogroup" aria-label="E-posta sağlayıcısı" className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        {(Object.keys(PROVIDERS) as MailProvider[]).map((key) => {
          const on = provider === key;
          // Built and tested, not offered yet (product.ts): shown, not choosable.
          const soon = key === 'microsoft' && !MICROSOFT_SENDING_AVAILABLE;
          return (
            <button
              key={key}
              type="button"
              role="radio"
              aria-checked={on}
              aria-disabled={soon || undefined}
              disabled={stage === 'redirecting' || soon}
              onClick={() => setProvider(key)}
              className={`flex items-center gap-3 rounded-xl border p-3.5 text-left transition-colors duration-200 disabled:cursor-not-allowed ${
                on ? 'border-seal-500 bg-seal-500/[0.06]' : 'border-black/10 bg-white hover:border-black/25'
              } ${soon ? 'opacity-55 hover:border-black/10' : ''}`}
            >
              {key === 'gmail' ? <GoogleMark /> : <MicrosoftMark />}
              <span className="min-w-0">
                <span className="block text-[13.5px] font-semibold text-text-on-paper">{PROVIDERS[key].nameTr}</span>
                <span className="block text-[12px] text-text-on-paper-muted">{PROVIDERS[key].hintTr}</span>
              </span>
            </button>
          );
        })}
      </div>

      <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div className="rounded-xl border border-verdict-500/25 bg-verdict-500/[0.05] p-4">
          <p className="eyebrow text-verdict-600">İzin verdiğiniz</p>
          <ul className="mt-2.5 space-y-2">
            <li className="flex items-start gap-2 text-[13px] leading-[1.55] text-text-on-paper">
              <span aria-hidden className="text-verdict-600">✓</span>
              Onayladığınız iletileri büronuzun adresinden göndermek
            </li>
          </ul>
          <p className="cite mt-3 text-text-on-paper-muted">kapsam: {copy.scope}</p>
        </div>
        <div className="rounded-xl border border-black/8 bg-white p-4">
          <p className="eyebrow text-text-on-paper-muted">İstemediğimiz</p>
          <ul className="mt-2.5 space-y-2">
            {copy.cannot.map((line) => (
              <li key={line} className="flex items-start gap-2 text-[13px] leading-[1.55] text-text-on-paper-muted">
                <span aria-hidden className="text-seal-600">✕</span>
                {line}
              </li>
            ))}
          </ul>
        </div>
      </div>

      <ol className="mt-5 space-y-2.5 text-[13px] leading-[1.6] text-text-on-paper-muted">
        {copy.steps.map((step, i) => (
          <li key={step}>
            <span className="rail-number mr-2 text-seal-600">{String(i + 1).padStart(2, '0')}</span>
            {step}
          </li>
        ))}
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

/** Microsoft's four squares, as its sign-in button guidelines draw them. */
function MicrosoftMark() {
  return (
    <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden className="shrink-0">
      <rect x="0" y="0" width="8.5" height="8.5" fill="#F25022" />
      <rect x="9.5" y="0" width="8.5" height="8.5" fill="#7FBA00" />
      <rect x="0" y="9.5" width="8.5" height="8.5" fill="#00A4EF" />
      <rect x="9.5" y="9.5" width="8.5" height="8.5" fill="#FFB900" />
    </svg>
  );
}
