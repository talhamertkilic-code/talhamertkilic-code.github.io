'use client';

import type { ReactNode } from 'react';

/**
 * The three pieces every form on this page is made of.
 *
 * Extracted because sign-in, sign-up and recovery are the same form with
 * different fields, and three copies of a label-input pair drift: one of them
 * ends up without the `autoComplete` that lets a password manager fill it, and
 * that is the copy somebody uses on a phone.
 */

export function Field({
  label,
  name,
  value,
  onChange,
  type = 'text',
  autoComplete,
  required,
  hint,
  error,
  inputMode,
}: {
  label: string;
  name: string;
  value: string;
  onChange: (value: string) => void;
  type?: 'text' | 'password';
  autoComplete?: string;
  required?: boolean;
  hint?: ReactNode;
  error?: string | null;
  /** `numeric` for a mailed code, so a phone shows the number pad. */
  inputMode?: 'text' | 'numeric';
}) {
  const hintId = hint ? `${name}-hint` : undefined;
  const errorId = error ? `${name}-error` : undefined;

  return (
    <div>
      <label htmlFor={name} className="block text-[13px] font-medium text-text-on-paper">
        {label}
      </label>
      <input
        id={name}
        name={name}
        type={type}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        {...(autoComplete ? { autoComplete } : {})}
        {...(inputMode ? { inputMode } : {})}
        required={required}
        aria-describedby={[hintId, errorId].filter(Boolean).join(' ') || undefined}
        aria-invalid={error ? true : undefined}
        className={`mt-1.5 w-full rounded-xl border bg-white px-3.5 py-2.5 text-[14.5px] text-text-on-paper outline-none transition-colors duration-200 placeholder:text-text-on-paper-muted/60 focus:border-seal-500 focus:ring-2 focus:ring-seal-500/20 ${
          error ? 'border-seal-500' : 'border-black/12'
        }`}
      />
      {hint ? (
        <p id={hintId} className="mt-1.5 text-[12px] leading-[1.6] text-text-on-paper-muted">
          {hint}
        </p>
      ) : null}
      {error ? (
        <p id={errorId} className="mt-1.5 text-[12.5px] leading-[1.6] text-seal-600">
          {error}
        </p>
      ) : null}
    </div>
  );
}

/**
 * What went wrong, where the person is looking.
 *
 * `role="alert"` rather than a silent div: a screen reader that never announces
 * the refusal leaves somebody pressing the same button.
 */
export function FormError({ message, note }: { message: string | null; note?: string | null }) {
  if (!message) return null;
  return (
    <div role="alert" className="rounded-xl border border-seal-500/30 bg-seal-500/[0.06] px-4 py-3">
      <p className="text-[13px] leading-[1.55] text-text-on-paper">{message}</p>
      {note ? (
        <p className="mt-1.5 text-[12.5px] leading-[1.6] text-text-on-paper-muted">{note}</p>
      ) : null}
    </div>
  );
}

export function SubmitButton({
  busy,
  busyLabel,
  children,
}: {
  busy: boolean;
  busyLabel: string;
  children: ReactNode;
}) {
  return (
    <button
      type="submit"
      disabled={busy}
      className="w-full rounded-full bg-ink-900 px-5 py-3.5 text-[14.5px] font-medium text-white transition-all duration-300 hover:-translate-y-0.5 hover:shadow-[0_12px_30px_-14px_rgba(0,0,0,0.6)] disabled:translate-y-0 disabled:cursor-wait disabled:opacity-60 disabled:shadow-none"
    >
      {busy ? busyLabel : children}
    </button>
  );
}
