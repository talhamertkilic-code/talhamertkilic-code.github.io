'use client';

import { useEffect, useId, useRef, type ReactNode } from 'react';

/**
 * A modal dialog on the platform's own `<dialog>` element.
 *
 * Not a div with a z-index: `showModal()` puts the dialog in the top layer,
 * makes everything behind it inert, traps focus and restores it on close, and
 * gives Escape for free - the four things a hand-rolled modal gets wrong one
 * at a time. What is left to do here is tell React when it closed, lock the
 * page's scroll, and close on a click outside the panel.
 */
export function Dialog({
  open,
  onClose,
  title,
  description,
  children,
  footer,
  size = 'md',
  tone = 'paper',
  eyebrow,
}: {
  open: boolean;
  onClose: () => void;
  title: ReactNode;
  description?: ReactNode;
  children?: ReactNode;
  footer?: ReactNode;
  size?: 'sm' | 'md' | 'lg';
  tone?: 'paper' | 'ink';
  eyebrow?: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const descriptionId = useId();

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const root = document.documentElement;
    const previous = root.style.overflow;
    root.style.overflow = 'hidden';
    return () => {
      root.style.overflow = previous;
    };
  }, [open]);

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    // Escape fires `cancel`; a `<form method="dialog">` fires `close`. Both are
    // routed through onClose so the parent's state stays the one truth.
    const onCancel = (event: Event) => {
      event.preventDefault();
      onClose();
    };
    const onNativeClose = () => {
      if (open) onClose();
    };
    dialog.addEventListener('cancel', onCancel);
    dialog.addEventListener('close', onNativeClose);
    return () => {
      dialog.removeEventListener('cancel', onCancel);
      dialog.removeEventListener('close', onNativeClose);
    };
  }, [onClose, open]);

  const width = size === 'sm' ? 'max-w-[440px]' : size === 'lg' ? 'max-w-[760px]' : 'max-w-[560px]';
  const surface =
    tone === 'ink'
      ? 'border-white/10 bg-ink-850 text-text-on-ink [color-scheme:dark]'
      : 'border-black/10 bg-paper-50 text-text-on-paper [color-scheme:light]';
  const muted = tone === 'ink' ? 'text-text-on-ink-muted' : 'text-text-on-paper-muted';

  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      aria-describedby={description ? descriptionId : undefined}
      onClick={(event) => {
        // A click on the dialog element itself is a click on the backdrop:
        // the panel inside stops it from reaching here.
        if (event.target === ref.current) onClose();
      }}
      className={`mz-dialog m-auto w-[calc(100vw-2rem)] ${width} overflow-visible border-0 bg-transparent p-0`}
    >
      <div
        onClick={(event) => event.stopPropagation()}
        className={`relative max-h-[calc(100dvh-2rem)] overflow-y-auto rounded-[18px] border shadow-[0_40px_120px_-40px_rgba(0,0,0,0.6)] ${surface}`}
      >
        <div aria-hidden className="seal-gradient h-[3px] w-full rounded-t-[18px]" />
        <div className="px-6 pb-6 pt-5 sm:px-7">
          <div className="flex items-start justify-between gap-4">
            <div className="min-w-0">
              {eyebrow && <p className="eyebrow mb-2 text-seal-500">{eyebrow}</p>}
              <h2 id={titleId} className="display text-[23px] leading-[1.2]">
                {title}
              </h2>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Kapat"
              className={`-mr-2 -mt-1 flex h-9 w-9 shrink-0 items-center justify-center rounded-full transition-colors duration-200 ${
                tone === 'ink' ? 'hover:bg-white/[0.07]' : 'hover:bg-black/[0.05]'
              } ${muted}`}
            >
              <svg width="14" height="14" viewBox="0 0 14 14" fill="none" aria-hidden>
                <path d="M3 3l8 8M11 3l-8 8" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
              </svg>
            </button>
          </div>

          {description && (
            <div id={descriptionId} className={`mt-2.5 text-[14px] leading-[1.7] ${muted}`}>
              {description}
            </div>
          )}

          {children && <div className="mt-5">{children}</div>}

          {footer && <div className="mt-6 flex flex-col-reverse gap-2.5 sm:flex-row sm:justify-end">{footer}</div>}
        </div>
      </div>
    </dialog>
  );
}

/** The dialog's buttons, so every modal in the product has the same weights. */
export function DialogButton({
  children,
  onClick,
  variant = 'secondary',
  tone = 'paper',
  disabled,
  type = 'button',
  href,
}: {
  children: ReactNode;
  onClick?: () => void;
  variant?: 'primary' | 'secondary' | 'quiet';
  tone?: 'paper' | 'ink';
  disabled?: boolean;
  type?: 'button' | 'submit';
  href?: string;
}) {
  const base =
    'inline-flex items-center justify-center gap-2 rounded-full px-5 py-3 text-[14px] font-semibold transition-all duration-300 disabled:cursor-not-allowed disabled:opacity-40';
  const look =
    variant === 'primary'
      ? 'seal-gradient glass-sweep text-white hover:-translate-y-0.5 hover:shadow-[0_14px_36px_-14px_rgba(246,27,49,0.6)] disabled:hover:translate-y-0 disabled:hover:shadow-none'
      : variant === 'quiet'
        ? tone === 'ink'
          ? 'font-medium text-text-on-ink-muted hover:text-text-on-ink'
          : 'font-medium text-text-on-paper-muted hover:text-text-on-paper'
        : tone === 'ink'
          ? 'border border-white/15 text-text-on-ink hover:border-white/30 hover:bg-white/[0.05]'
          : 'border border-black/12 text-text-on-paper hover:border-black/25 hover:bg-black/[0.03]';

  if (href) {
    return (
      <a href={href} className={`${base} ${look}`}>
        <span className="relative z-10">{children}</span>
      </a>
    );
  }

  return (
    <button type={type} onClick={onClick} disabled={disabled} className={`${base} ${look}`}>
      <span className="relative z-10">{children}</span>
    </button>
  );
}
