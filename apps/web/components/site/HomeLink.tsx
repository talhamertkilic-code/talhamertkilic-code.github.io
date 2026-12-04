'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import type { MouseEvent, ReactNode } from 'react';

/**
 * The logo's link: to the top of the landing page, from anywhere.
 *
 * A plain `<Link href="/">` did nothing on the landing page itself. Next treats
 * a link to the page you are on as a navigation that is already complete, so
 * the URL lost its `#fiyat` and the page stayed exactly where it was - measured
 * at 3.000 px down before and after the click. From every other page the link
 * already worked, so only that one case is taken over here.
 */
export function HomeLink({
  href,
  className,
  ariaLabel,
  children,
}: {
  href: string;
  className?: string;
  ariaLabel: string;
  children: ReactNode;
}) {
  const pathname = usePathname();

  function onClick(event: MouseEvent<HTMLAnchorElement>): void {
    // A modified click is somebody opening a new tab; leave it to the browser.
    if (pathname !== href || event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return;
    event.preventDefault();
    if (window.location.hash) window.history.replaceState(window.history.state, '', href);
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    window.scrollTo({ top: 0, behavior: reduce ? 'auto' : 'smooth' });
  }

  return (
    <Link href={href} className={className} aria-label={ariaLabel} onClick={onClick}>
      {children}
    </Link>
  );
}
