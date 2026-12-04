'use client';

import { useEffect, useRef, type ElementType, type ReactNode } from 'react';

/**
 * Reveals its children the first time they are scrolled into view.
 *
 * An IntersectionObserver rather than a scroll listener, and it disconnects
 * after firing: a page with forty of these should not be doing forty pieces of
 * work on every frame of a scroll.
 *
 * The animation itself lives in CSS (`.reveal`, `.reveal-print`), so a visitor
 * who has asked for reduced motion is served by the media query rather than by
 * anything this component has to remember to check.
 */
export function Reveal({
  children,
  delay = 0,
  variant = 'rise',
  as: Tag = 'div',
  className = '',
  once = true,
}: {
  children: ReactNode;
  /** Milliseconds. Used to stagger siblings. */
  delay?: number;
  /** `print` wipes downward like a sheet leaving a press; `rise` lifts. */
  variant?: 'rise' | 'print';
  as?: ElementType;
  className?: string;
  once?: boolean;
}) {
  const ref = useRef<HTMLElement>(null);

  useEffect(() => {
    const node = ref.current;
    if (!node) return;

    // Already past it on load - a deep link, or a restored scroll position.
    // Show it rather than animating something the visitor never saw arrive.
    if (node.getBoundingClientRect().top < 0) {
      node.dataset.seen = 'true';
      return;
    }

    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            (entry.target as HTMLElement).dataset.seen = 'true';
            if (once) observer.disconnect();
          } else if (!once) {
            (entry.target as HTMLElement).dataset.seen = 'false';
          }
        }
      },
      // A little before the edge, so the motion finishes as it reaches reading height.
      { threshold: 0.12, rootMargin: '0px 0px -8% 0px' },
    );

    observer.observe(node);
    return () => observer.disconnect();
  }, [once]);

  return (
    <Tag
      ref={ref}
      className={`${variant === 'print' ? 'reveal-print' : 'reveal'} ${className}`}
      style={{ '--reveal-delay': `${delay}ms` } as React.CSSProperties}
    >
      {children}
    </Tag>
  );
}
