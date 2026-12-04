'use client';

import { useState, type ReactNode } from 'react';
import {
  LANGUAGES,
  LANGUAGE_LABELS_TR,
  LICENSE_GROUPS,
  LICENSE_LABELS_TR,
  LICENSE_SHORT_TR,
  SECTORS,
  SECTOR_LABELS_TR,
  SECTOR_SHORT_TR,
  TOPICS,
  TOPIC_LABELS_TR,
  type Language,
  type License,
  type Sector,
  type Topic,
} from '@/lib/taxonomy';

/**
 * A client's profile, as the lawyer fills it in.
 *
 * Four questions, in the order they sharpen a suggestion: which regulated
 * status the client holds, which sector it works in, which topics it wants to
 * hear about, and which language it reads. Every answer is a label from a fixed
 * list - there is no box to type into, because a free-text field about a client
 * is a notes field, and notes are where personal data collects (CLAUDE.md red
 * line #6).
 *
 * Nothing here is required. An empty profile narrows nothing: the client is
 * suggested for everything their segment covers, exactly as before profiles
 * existed. What a filled-in profile buys is precision - the payment institution
 * gets the payment-services circular and the construction company does not.
 */

export interface ProfileValue {
  sektorler: Sector[];
  lisanslar: License[];
  konular: Topic[];
  dil: Language;
}

export const EMPTY_PROFILE: ProfileValue = { sektorler: [], lisanslar: [], konular: [], dil: 'tr' };

function toggle<T>(list: readonly T[], value: T): T[] {
  return list.includes(value) ? list.filter((v) => v !== value) : [...list, value];
}

export function ProfileFields({
  value,
  onChange,
  compact = false,
}: {
  value: ProfileValue;
  onChange: (next: ProfileValue) => void;
  /** Tighter spacing, for the add form where the profile sits under other fields. */
  compact?: boolean;
}) {
  const [narrowTopics, setNarrowTopics] = useState(value.konular.length > 0);
  const gap = compact ? 'space-y-4' : 'space-y-5';

  return (
    <div className={gap}>
      {/* ------------------------------ licences ------------------------------ */}
      <fieldset>
        <legend className="flex w-full items-baseline justify-between gap-3">
          <span className="text-[13px] font-medium text-text-on-paper">Lisans ve statü</span>
          <span className="cite text-text-on-paper-muted">en güçlü sinyal · {value.lisanslar.length} seçili</span>
        </legend>
        <p className="mt-1 text-[12px] leading-[1.55] text-text-on-paper-muted">
          Bir düzenleme “ödeme kuruluşları” gibi belirli bir statüye hitap ediyorsa, yalnızca o statüdeki
          müvekkillere önerilir.
        </p>
        <div className="mt-2.5 space-y-2">
          {LICENSE_GROUPS.map((group) => (
            <div key={group.regulatorTr} className="flex flex-col gap-1.5 sm:flex-row sm:items-start sm:gap-3">
              <span className="cite w-[150px] shrink-0 pt-[7px] text-text-on-paper-muted">{group.regulatorTr}</span>
              <div className="flex flex-wrap gap-1.5">
                {group.licenses.map((license) => (
                  <Chip
                    key={license}
                    on={value.lisanslar.includes(license)}
                    title={LICENSE_LABELS_TR[license]}
                    onClick={() => onChange({ ...value, lisanslar: toggle(value.lisanslar, license) })}
                  >
                    {LICENSE_SHORT_TR[license]}
                  </Chip>
                ))}
              </div>
            </div>
          ))}
        </div>
      </fieldset>

      {/* ------------------------------ sectors ------------------------------- */}
      <fieldset>
        <legend className="flex w-full items-baseline justify-between gap-3">
          <span className="text-[13px] font-medium text-text-on-paper">Sektör</span>
          <span className="cite text-text-on-paper-muted">{value.sektorler.length} seçili</span>
        </legend>
        <div className="mt-2 flex flex-wrap gap-1.5">
          {SECTORS.map((sector) => (
            <Chip
              key={sector}
              on={value.sektorler.includes(sector)}
              title={SECTOR_LABELS_TR[sector]}
              onClick={() => onChange({ ...value, sektorler: toggle(value.sektorler, sector) })}
            >
              {SECTOR_SHORT_TR[sector]}
            </Chip>
          ))}
        </div>
      </fieldset>

      {/* ------------------------------- topics ------------------------------- */}
      <fieldset>
        <legend className="text-[13px] font-medium text-text-on-paper">Konular</legend>
        <div className="mt-2 flex gap-1 rounded-lg border border-black/8 bg-white p-1" role="radiogroup" aria-label="Konu tercihi">
          {[
            { key: false, label: 'Segmentindeki her konu' },
            { key: true, label: 'Yalnızca seçtiklerim' },
          ].map((option) => {
            const on = narrowTopics === option.key;
            return (
              <button
                key={String(option.key)}
                type="button"
                role="radio"
                aria-checked={on}
                onClick={() => {
                  setNarrowTopics(option.key);
                  if (!option.key) onChange({ ...value, konular: [] });
                }}
                className={`flex-1 rounded-md px-2.5 py-1.5 text-[12.5px] transition-colors duration-200 ${
                  on ? 'bg-ink-900 text-text-on-ink' : 'text-text-on-paper-muted hover:bg-black/[0.04] hover:text-text-on-paper'
                }`}
              >
                {option.label}
              </button>
            );
          })}
        </div>
        {narrowTopics && (
          <div className="mt-2.5 flex flex-wrap gap-1.5">
            {TOPICS.map((topic) => (
              <Chip
                key={topic}
                on={value.konular.includes(topic)}
                onClick={() => onChange({ ...value, konular: toggle(value.konular, topic) })}
              >
                {TOPIC_LABELS_TR[topic]}
              </Chip>
            ))}
          </div>
        )}
        {narrowTopics && value.konular.length === 0 && (
          <p className="mt-2 text-[12px] text-text-on-paper-muted">
            Konu seçmezseniz müvekkil segmentindeki her konu için önerilmeye devam eder.
          </p>
        )}
      </fieldset>

      {/* ------------------------------ language ------------------------------ */}
      <fieldset>
        <legend className="text-[13px] font-medium text-text-on-paper">Özet dili</legend>
        <div className="mt-2 flex flex-wrap items-center gap-3">
          <div className="flex gap-1 rounded-lg border border-black/8 bg-white p-1" role="radiogroup" aria-label="Özet dili">
            {LANGUAGES.map((language) => {
              const on = value.dil === language;
              return (
                <button
                  key={language}
                  type="button"
                  role="radio"
                  aria-checked={on}
                  onClick={() => onChange({ ...value, dil: language })}
                  className={`rounded-md px-3.5 py-1.5 text-[12.5px] transition-colors duration-200 ${
                    on ? 'bg-ink-900 text-text-on-ink' : 'text-text-on-paper-muted hover:bg-black/[0.04] hover:text-text-on-paper'
                  }`}
                >
                  {LANGUAGE_LABELS_TR[language]}
                </button>
              );
            })}
          </div>
          {value.dil !== 'tr' && (
            <span className="text-[12px] leading-[1.5] text-text-on-paper-muted">
              {value.dil === 'en'
                ? 'Onayladığınız özetin İngilizcesi de hazırlanır; bu müvekkile İngilizce gider.'
                : 'Onayladığınız özetin Almancası da hazırlanır; bu müvekkile Almanca gider.'}
            </span>
          )}
        </div>
      </fieldset>
    </div>
  );
}

function Chip({
  on,
  onClick,
  title,
  children,
}: {
  on: boolean;
  onClick: () => void;
  title?: string;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={on}
      title={title}
      className={`rounded-full border px-3 py-1.5 text-[12.5px] leading-none transition-colors duration-200 ${
        on
          ? 'border-seal-500 bg-seal-500/10 text-text-on-paper'
          : 'border-black/10 bg-white text-text-on-paper-muted hover:border-black/25 hover:text-text-on-paper'
      }`}
    >
      {children}
    </button>
  );
}

/** The profile as a row of chips, strongest first, for lists and pickers. */
export function ProfileChips({
  sektorler,
  lisanslar,
  dil,
  max = 3,
}: {
  sektorler: readonly Sector[];
  lisanslar: readonly License[];
  dil: Language;
  max?: number;
}) {
  const items = [
    ...lisanslar.map((l) => ({ key: `l-${l}`, label: LICENSE_SHORT_TR[l], title: LICENSE_LABELS_TR[l], strong: true })),
    ...sektorler.map((s) => ({ key: `s-${s}`, label: SECTOR_SHORT_TR[s], title: SECTOR_LABELS_TR[s], strong: false })),
  ];
  const shown = items.slice(0, max);
  const rest = items.length - shown.length;

  return (
    <span className="flex flex-wrap items-center gap-1">
      {shown.map((item) => (
        <span
          key={item.key}
          title={item.title}
          className={`rounded-full px-2 py-0.5 text-[11.5px] leading-[1.35] ${
            item.strong ? 'border border-seal-500/30 bg-seal-500/[0.06] text-text-on-paper' : 'bg-black/[0.05] text-text-on-paper-muted'
          }`}
        >
          {item.label}
        </span>
      ))}
      {rest > 0 && <span className="cite text-text-on-paper-muted">+{rest}</span>}
      {dil !== 'tr' && (
        <span
          title={dil === 'en' ? 'İngilizce okuyor' : 'Almanca okuyor'}
          className="cite rounded-full border border-black/12 px-1.5 py-0.5 text-text-on-paper"
        >
          {dil.toUpperCase()}
        </span>
      )}
    </span>
  );
}
