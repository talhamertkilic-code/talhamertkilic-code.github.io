'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useState } from 'react';
import { Dialog, DialogButton } from '@/components/ui/Dialog';
import { ASKS_CONSENT, CATEGORIES, OPEN_PREFERENCES_EVENT, saveChoice, type OptionalCategory } from '@/lib/consent';
import { COOKIE_COPY, type CookieCopy } from '@/lib/copy/cookies';
import { LOCALE_TAG, localeFromPathname, type Locale } from '@/lib/i18n';
import { useConsent } from './useConsent';

/**
 * The cookie notice and the preferences dialog behind it.
 *
 * The notice appears until a choice is stored, and again when the choice
 * expires or the version changes. It is one sentence and three controls, the
 * way every site asks - the detail lives in the policy and the preferences,
 * where a visitor who wants it goes looking. It does not block the page:
 * nothing optional runs before a choice either way.
 *
 * "Reddet" and "Kabul et" are the same button, twice. The Kurum's guide is
 * explicit that refusing must be as easy as accepting, and a grey "reject"
 * under a red "accept" is the dark pattern it names.
 *
 * The notice sits in the root layout, which is shared by all three languages,
 * so it reads its own from the path - as the skip link does.
 *
 * With nothing optional in use (`ASKS_CONSENT` false) there is nothing to
 * accept or refuse, and the notice says so: one sentence and "Tamam", which
 * stores that it was seen so it is not shown on every page.
 */
export function CookieConsent() {
  const { ready, choice } = useConsent();
  const [preferencesOpen, setPreferencesOpen] = useState(false);
  const locale = localeFromPathname(usePathname());
  const text = COOKIE_COPY[locale];

  useEffect(() => {
    const open = () => setPreferencesOpen(true);
    window.addEventListener(OPEN_PREFERENCES_EVENT, open);
    return () => window.removeEventListener(OPEN_PREFERENCES_EVENT, open);
  }, []);

  const showNotice = ready && choice === null && !preferencesOpen;

  return (
    <>
      {showNotice && (
        <section
          role="region"
          aria-label={text.region}
          className="anim-rise fixed inset-x-3 bottom-3 z-[70] rounded-[18px] border border-white/12 bg-ink-850/96 p-5 text-text-on-ink shadow-[0_30px_90px_-30px_rgba(0,0,0,0.75)] backdrop-blur-xl sm:inset-x-auto sm:bottom-5 sm:right-5 sm:max-w-[400px]"
        >
          <p className="text-[13.5px] leading-[1.6] text-text-on-ink-muted">
            {ASKS_CONSENT ? text.noticeBefore : text.noticeNecessaryOnly}
            <Link href="/yasal/cerez-politikasi" className="text-text-on-ink underline underline-offset-4">
              {text.policy}
            </Link>
            {text.noticeAfter}
          </p>

          {ASKS_CONSENT ? (
            <div className="mt-4 flex items-center gap-2.5">
              <button
                type="button"
                onClick={() => setPreferencesOpen(true)}
                className="mr-auto text-[12.5px] text-text-on-ink-muted underline underline-offset-4 transition-colors duration-200 hover:text-text-on-ink"
              >
                {text.settings}
              </button>
              <ChoiceButton onClick={() => saveChoice({ analytics: false, marketing: false })}>
                {text.reject}
              </ChoiceButton>
              <ChoiceButton onClick={() => saveChoice({ analytics: true, marketing: true })}>
                {text.accept}
              </ChoiceButton>
            </div>
          ) : (
            <div className="mt-4 flex justify-end">
              <ChoiceButton onClick={() => saveChoice({ analytics: false, marketing: false })}>{text.ok}</ChoiceButton>
            </div>
          )}
        </section>
      )}

      {preferencesOpen && (
        <PreferencesDialog
          initial={{ analytics: choice?.analytics ?? false, marketing: choice?.marketing ?? false }}
          decidedAt={choice?.decidedAt ?? null}
          text={text}
          locale={locale}
          onClose={() => setPreferencesOpen(false)}
        />
      )}
    </>
  );
}

function ChoiceButton({ children, onClick }: { children: React.ReactNode; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="rounded-full border border-white/18 bg-white/[0.06] px-4 py-2.5 text-[13.5px] font-semibold text-text-on-ink transition-colors duration-200 hover:border-white/35 hover:bg-white/[0.12]"
    >
      {children}
    </button>
  );
}

function PreferencesDialog({
  initial,
  decidedAt,
  text,
  locale,
  onClose,
}: {
  initial: Record<OptionalCategory, boolean>;
  decidedAt: Date | null;
  text: CookieCopy;
  locale: Locale;
  onClose: () => void;
}) {
  const [selection, setSelection] = useState(initial);
  // Open on what is stored when there is nothing to choose: the list is the whole point then.
  const [expanded, setExpanded] = useState<string | null>(ASKS_CONSENT ? null : 'necessary');

  function commit(next: Record<OptionalCategory, boolean>) {
    saveChoice(next);
    onClose();
  }

  return (
    <Dialog
      open
      onClose={onClose}
      tone="ink"
      size="lg"
      title={ASKS_CONSENT ? text.title : text.titleNecessaryOnly}
      description={
        <>
          {ASKS_CONSENT ? text.description : text.descriptionNecessaryOnly}
          {ASKS_CONSENT && decidedAt && (
            <span className="cite mt-2 block">
              {text.lastChoice(
                decidedAt.toLocaleDateString(LOCALE_TAG[locale], {
                  day: 'numeric',
                  month: 'long',
                  year: 'numeric',
                }),
              )}
            </span>
          )}
        </>
      }
      footer={
        ASKS_CONSENT ? (
          <>
            <DialogButton tone="ink" onClick={() => commit({ analytics: false, marketing: false })}>
              {text.rejectAll}
            </DialogButton>
            <DialogButton tone="ink" onClick={() => commit(selection)}>
              {text.save}
            </DialogButton>
            <DialogButton tone="ink" onClick={() => commit({ analytics: true, marketing: true })}>
              {text.acceptAll}
            </DialogButton>
          </>
        ) : (
          <DialogButton tone="ink" onClick={() => commit({ analytics: false, marketing: false })}>
            {text.close}
          </DialogButton>
        )
      }
    >
      <ul className="space-y-3">
        {CATEGORIES.map((category) => {
          const key = category.key;
          const on = category.required ? true : selection[key as OptionalCategory];
          const isOpen = expanded === key;
          // Turkish is written beside the cookies themselves, in lib/consent.
          const words = text.categories?.[key] ?? {
            title: category.titleTr,
            description: category.descriptionTr,
            basis: category.basisTr,
          };
          return (
            <li key={key} className="rounded-2xl border border-white/10 bg-white/[0.03]">
              <div className="flex items-start gap-4 p-4">
                <div className="min-w-0 flex-1">
                  <p className="text-[14.5px] font-semibold text-text-on-ink">{words.title}</p>
                  <p className="mt-1 text-[13px] leading-[1.65] text-text-on-ink-muted">{words.description}</p>
                  <button
                    type="button"
                    onClick={() => setExpanded(isOpen ? null : key)}
                    aria-expanded={isOpen}
                    className="mt-2 text-[12.5px] text-seal-300 underline-offset-4 hover:underline"
                  >
                    {isOpen ? text.hideDetail : text.detail(category.cookies.length)}
                  </button>
                </div>

                {category.required ? (
                  <span className="cite mt-0.5 shrink-0 rounded-full bg-white/[0.08] px-2.5 py-1 text-text-on-ink-muted">
                    {text.alwaysOn}
                  </span>
                ) : (
                  <button
                    type="button"
                    role="switch"
                    aria-checked={on}
                    aria-label={words.title}
                    onClick={() => setSelection((prev) => ({ ...prev, [key]: !prev[key as OptionalCategory] }))}
                    className={`relative mt-0.5 h-[26px] w-[46px] shrink-0 rounded-full transition-colors duration-300 ${
                      on ? 'bg-seal-500' : 'bg-white/15'
                    }`}
                  >
                    <span
                      aria-hidden
                      className={`absolute left-0 top-[3px] h-5 w-5 rounded-full bg-white shadow transition-transform duration-300 ${
                        on ? 'translate-x-[23px]' : 'translate-x-[3px]'
                      }`}
                    />
                  </button>
                )}
              </div>

              {isOpen && (
                <div className="border-t border-white/8 px-4 py-3.5">
                  <p className="cite text-text-on-ink-muted">{text.basis(words.basis)}</p>
                  {category.cookies.length === 0 ? (
                    <p className="mt-2 text-[12.5px] text-text-on-ink-muted">{text.none}</p>
                  ) : (
                    <ul className="mt-2.5 space-y-2.5">
                      {category.cookies.map((cookie) => {
                        const said = text.cookieText?.[cookie.name] ?? {
                          provider: cookie.providerTr,
                          purpose: cookie.purposeTr,
                          duration: cookie.durationTr,
                        };
                        return (
                          <li key={cookie.name} className="text-[12.5px] leading-[1.6] text-text-on-ink-muted">
                            <span className="cite text-text-on-ink">{cookie.name}</span> · {said.provider} ·{' '}
                            {said.duration}
                            <br />
                            {said.purpose}
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </div>
              )}
            </li>
          );
        })}
      </ul>

      <p className="mt-4 text-[12.5px] text-text-on-ink-muted">
        {text.moreInfo}{' '}
        <Link href="/yasal/cerez-politikasi" onClick={onClose} className="text-text-on-ink underline underline-offset-4">
          {text.policy}
        </Link>{' '}
        ·{' '}
        <Link href="/yasal/kvkk-aydinlatma" onClick={onClose} className="text-text-on-ink underline underline-offset-4">
          {text.kvkkNotice}
        </Link>
      </p>
    </Dialog>
  );
}
