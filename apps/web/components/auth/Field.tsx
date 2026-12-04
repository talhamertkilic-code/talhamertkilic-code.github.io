import type { InputHTMLAttributes, ReactNode } from 'react';

/**
 * One labelled input.
 *
 * The label stays visible rather than living in the placeholder. A
 * placeholder-as-label disappears the moment somebody starts typing - exactly
 * when a form with five fields most needs it - and it takes the field's
 * accessible name with it.
 */
export function Field({
  label,
  hint,
  id,
  ...props
}: InputHTMLAttributes<HTMLInputElement> & { label: string; hint?: ReactNode; id: string }) {
  return (
    <div>
      <label htmlFor={id} className="block text-[13px] font-medium text-text-on-paper">
        {label}
      </label>
      <input
        id={id}
        {...props}
        className="mt-1.5 w-full rounded-xl border border-black/10 bg-paper-50 px-3.5 py-3 text-[14.5px] text-text-on-paper transition-colors duration-200 placeholder:text-text-on-paper-muted/60 focus:border-seal-500/50 focus:bg-white focus:outline-none"
      />
      {hint && <p className="mt-1.5 text-[12px] leading-[1.55] text-text-on-paper-muted">{hint}</p>}
    </div>
  );
}
