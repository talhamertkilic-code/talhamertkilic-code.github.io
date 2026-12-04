'use client';

import Link from 'next/link';
import { useState } from 'react';
import { CHANGES, CLIENTS } from '@/lib/panel-data';
import { usePanel } from './PanelContext';

/**
 * The first-week checklist, in the order the product needs things.
 *
 * It is also the answer to "how do we ask the firm for permission": each
 * permission is its own step, asked for when it becomes necessary and not
 * before - the agreement when the firm is about to hold client data, the mailbox
 * permission when it is about to send, the consent record when it adds a
 * person. Nothing is bundled into signup, where it would be clicked through.
 *
 * Without client delivery the client steps are shown locked rather than
 * hidden, so a firm can see the whole road. Every package has it since
 * 2026-10-05.
 */

interface Step {
  key: string;
  title: string;
  body: string;
  done: boolean;
  locked?: boolean;
  action?: { label: string; href?: string; onClick?: () => void };
}

export function Onboarding() {
  const panel = usePanel();
  const [hidden, setHidden] = useState(false);
  const firstPending = CHANGES.find((change) => change.status === 'pending_review');
  const delivers = panel.allows('delivery');

  const steps: Step[] = [
    {
      key: 'buro',
      title: 'Büronuz açıldı',
      body: 'Giriş adınız ve şifreniz Mevzudar’ın kendi hesabıdır. Bu haftanın yayınları ve süresi dolmamış her yükümlülük kutunuzda; yenileri yayımlandıkça gelir.',
      done: true,
    },
    {
      key: 'dpa',
      title: 'Veri İşleyen Sözleşmesi',
      body: delivers
        ? 'Müvekkil verisi üzerinde siz veri sorumlusu, biz veri işleyen oluruz. Kabul edilmeden müvekkil kaydı açılamaz.'
        : 'Yalnızca müvekkile gönderim açıkken gerekir; şu an paketinizde kapalı.',
      done: panel.dpaAcceptedAt !== null,
      locked: !delivers,
      action: delivers
        ? { label: 'İncele ve onayla', onClick: () => panel.requireDpa() }
        : { label: 'Paketinizde kapalı', onClick: () => panel.openUpgrade('clients') },
    },
    {
      key: 'mailbox',
      title: 'Posta kutunu bağla',
      body: 'Sağlayıcınızın SMTP ayarları — Gmail, Microsoft 365, Yandex ya da kendi sunucunuz. Gelen kutunuz okunamaz: SMTP’nin okuma komutu yoktur. İletiler büronuzun adresinden çıkar.',
      done: panel.mailbox !== null,
      locked: !delivers,
      action: delivers
        ? { label: 'Bağla', onClick: panel.openMailbox }
        : { label: 'Paketinizde kapalı', onClick: () => panel.openUpgrade('mailbox') },
    },
    {
      key: 'clients',
      title: 'Müvekkillerini ekle',
      body: 'E-posta, segment, isterseniz sektör ve lisans; her kişi için onayın kaynağı. ETK’da ispat yükü gönderene aittir; kayıt bunu sizin için tutar.',
      done: delivers && panel.dpaAcceptedAt !== null && CLIENTS.length > 0,
      locked: !delivers,
      action: delivers
        ? { label: 'Müvekkiller', href: '/panel/muvekkiller' }
        : { label: 'Paketinizde kapalı', onClick: () => panel.openUpgrade('clients') },
    },
    {
      key: 'review',
      title: 'İlk yayını incele ve onayla',
      body: delivers
        ? 'Özeti okuyun, dayandığı pasajlara bakın, alıcıları gözden geçirin. Onayınız hem metni hem listeyi kapsar.'
        : 'Özeti okuyun, dayandığı pasajlara bakın, düzenleyin ve onaylayın. Onaylanan metin arşive alınır.',
      done: false,
      action: firstPending ? { label: 'İncele', href: `/panel/mevzuat/${firstPending.id}` } : undefined,
    },
  ];

  const countable = steps.filter((step) => !step.locked);
  const doneCount = countable.filter((step) => step.done).length;
  if (hidden || doneCount === countable.length) return null;

  return (
    <section aria-labelledby="kurulum-baslik" className="mx-auto mb-7 max-w-[1080px] overflow-hidden rounded-card border border-black/8 bg-paper-50">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-black/8 px-5 py-4 sm:px-6">
        <div>
          <h2 id="kurulum-baslik" className="display text-[18px] text-text-on-paper">
            Kurulum
          </h2>
          <p className="cite mt-0.5 text-text-on-paper-muted">
            {doneCount} / {countable.length} tamamlandı · {panel.plan.nameTr}
          </p>
        </div>
        <div className="flex items-center gap-3">
          <div className="h-1.5 w-32 overflow-hidden rounded-full bg-black/[0.07]" aria-hidden>
            <div className="seal-gradient h-full rounded-full" style={{ width: `${(doneCount / countable.length) * 100}%` }} />
          </div>
          <button
            type="button"
            onClick={() => setHidden(true)}
            className="text-[12.5px] text-text-on-paper-muted underline-offset-4 hover:text-text-on-paper hover:underline"
          >
            Gizle
          </button>
        </div>
      </div>

      <ol className="divide-y divide-black/6">
        {steps.map((step, i) => (
          <li key={step.key} className={`flex flex-wrap items-start gap-x-4 gap-y-2 px-5 py-4 sm:px-6 ${step.locked ? 'opacity-70' : ''}`}>
            <span
              aria-hidden
              className={`mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[11px] font-semibold ${
                step.done
                  ? 'bg-verdict-500 text-white'
                  : step.locked
                    ? 'border border-dashed border-black/20 text-text-on-paper-muted'
                    : 'border border-seal-500/50 text-seal-600'
              }`}
            >
              {step.done ? '✓' : i + 1}
            </span>
            <div className="min-w-0 flex-1 basis-[240px]">
              <p className={`text-[14px] ${step.done ? 'text-text-on-paper-muted line-through decoration-black/20' : 'text-text-on-paper'}`}>
                {step.title}
                <span className="sr-only">{step.done ? ' — tamamlandı' : step.locked ? ' — paketinizde kapalı' : ''}</span>
              </p>
              <p className="mt-0.5 text-[12.5px] leading-[1.6] text-text-on-paper-muted">{step.body}</p>
            </div>
            {!step.done && step.action && (
              step.action.href ? (
                <Link
                  href={step.action.href}
                  className="shrink-0 rounded-full border border-black/12 px-3.5 py-2 text-[12.5px] font-semibold text-text-on-paper transition-colors hover:border-black/25 hover:bg-black/[0.03]"
                >
                  {step.action.label}
                </Link>
              ) : (
                <button
                  type="button"
                  onClick={step.action.onClick}
                  className={`shrink-0 rounded-full px-3.5 py-2 text-[12.5px] font-semibold transition-colors ${
                    step.locked
                      ? 'border border-dashed border-black/20 text-text-on-paper-muted hover:border-black/35'
                      : 'bg-ink-900 text-text-on-ink hover:bg-ink-700'
                  }`}
                >
                  {step.action.label}
                </button>
              )
            )}
          </li>
        ))}
      </ol>
    </section>
  );
}
