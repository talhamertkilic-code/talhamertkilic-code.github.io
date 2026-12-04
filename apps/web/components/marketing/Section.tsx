import type { ReactNode } from 'react';
import { Reveal } from '@/components/ui/Reveal';

/**
 * A section, numbered like an article of a statute.
 *
 * The §-rail is the page's spine: it runs down the left margin from the hero to
 * the footer and gives a long scroll a sense of place. It is also the one thing
 * on the page that could only belong to a legal product.
 */
export function SectionHead({
  index,
  eyebrow,
  title,
  lede,
  tone = 'ink',
  align = 'left',
}: {
  /** Zero-padded on render: 2 becomes §02. */
  index: number;
  eyebrow: string;
  title: ReactNode;
  lede?: ReactNode;
  tone?: 'ink' | 'paper';
  align?: 'left' | 'center';
}) {
  const muted = tone === 'paper' ? 'text-text-on-paper-muted' : 'text-text-on-ink-muted';
  const strong = tone === 'paper' ? 'text-text-on-paper' : 'text-text-on-ink';

  return (
    <div className={align === 'center' ? 'mx-auto max-w-[62ch] text-center' : 'max-w-[66ch]'}>
      <Reveal>
        <div className={`mb-6 flex items-center gap-3 ${align === 'center' ? 'justify-center' : ''}`}>
          <span className="rail-number text-seal-500">§{String(index).padStart(2, '0')}</span>
          <span aria-hidden className="h-px w-9 bg-seal-500/45" />
          <span className={`eyebrow ${muted}`}>{eyebrow}</span>
        </div>
      </Reveal>

      <Reveal delay={90}>
        <h2 className={`display text-[clamp(2rem,4.2vw,3.1rem)] ${strong}`}>{title}</h2>
      </Reveal>

      {lede && (
        <Reveal delay={170}>
          <p className={`mt-5 text-[16.5px] leading-[1.72] ${muted}`}>{lede}</p>
        </Reveal>
      )}
    </div>
  );
}

export function Section({
  id,
  children,
  tone = 'ink',
  className = '',
}: {
  id?: string;
  children: ReactNode;
  tone?: 'ink' | 'paper';
  className?: string;
}) {
  const ground =
    tone === 'paper'
      ? 'bg-paper-100 text-text-on-paper'
      : 'bg-ink-900 text-text-on-ink';

  return (
    <section
      id={id}
      className={`grain relative isolate overflow-hidden ${ground} py-24 sm:py-32 ${className}`}
    >
      <div className="mx-auto max-w-[1240px] px-5 sm:px-8">{children}</div>
    </section>
  );
}
