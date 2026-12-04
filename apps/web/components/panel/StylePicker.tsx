'use client';

import { SUMMARY_STYLES } from '@/lib/product';

/**
 * Choosing which summary to produce.
 *
 * Eight names on a screen is a menu in a language the reader does not speak.
 * "Önce/Sonra" tells a lawyer nothing about whether it is the one they want
 * right now, so each card carries what the style is *for* - the situation you
 * reach for it in - and roughly how long it runs, because length is part of the
 * choice when you are deciding what to send a client.
 *
 * Only one summary is produced up front, and it is the flash bulletin: the one
 * that answers "does this concern me", which is the question that comes before
 * every other. The rest cost a model call, so they are produced when somebody
 * asks for one rather than eight times per publication on the chance that a
 * firm wants the FAQ.
 */
export function StylePicker({
  activeStyle,
  generating,
  generatedStyles,
  onPick,
}: {
  activeStyle: string | null;
  generating: string | null;
  /** Styles already produced for this document; free and instant to revisit. */
  generatedStyles: readonly string[];
  onPick: (style: string) => void;
}) {
  return (
    <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
      {SUMMARY_STYLES.map((style) => {
        const active = activeStyle === style.key;
        const busy = generating === style.key;
        const ready = generatedStyles.includes(style.key);

        return (
          <button
            key={style.key}
            type="button"
            onClick={() => onPick(style.key)}
            disabled={generating !== null}
            aria-pressed={active}
            className={`group relative overflow-hidden rounded-xl border p-4 text-left transition-all duration-300 disabled:cursor-wait ${
              active
                ? 'border-seal-500/45 bg-seal-500/[0.06] shadow-[0_6px_20px_-12px_rgba(213,27,47,0.5)]'
                : 'border-black/8 bg-paper-50 hover:border-black/20 hover:bg-white'
            }`}
          >
            <div className="flex items-start justify-between gap-3">
              <h4 className="display text-[16px] leading-tight text-text-on-paper">
                {style.nameTr}
              </h4>
              {ready ? (
                <span className="cite shrink-0 rounded-full bg-verdict-500/12 px-2 py-0.5 text-verdict-600">
                  hazır
                </span>
              ) : (
                <span className="cite shrink-0 text-text-on-paper-muted/70">{style.lengthTr}</span>
              )}
            </div>

            {/* What it is for, which is the part that makes the choice obvious. */}
            <p className="mt-2 text-[12.5px] leading-[1.6] text-text-on-paper-muted">
              {style.whenTr}
            </p>

            {busy && (
              <span
                aria-hidden
                className="absolute inset-x-0 bottom-0 h-[2px] overflow-hidden bg-black/5"
              >
                <span className="seal-gradient block h-full w-1/3 animate-[sweep_1.1s_ease-in-out_infinite]" />
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}
