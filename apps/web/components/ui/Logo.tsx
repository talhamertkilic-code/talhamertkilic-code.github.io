import Image from 'next/image';

/**
 * The logo, used exactly as it was supplied.
 *
 * Not redrawn, not recoloured, not set in a different typeface - the file is
 * the artwork, cropped to its own bounding box with the near-black ground keyed
 * out so it can sit on any dark surface. That keying is the only thing done to
 * it, and it changes nothing you can see; it just stops the lockup carrying a
 * black rectangle onto a background that is not quite the same black.
 *
 * Because the wordmark is white, the lockup belongs on dark surfaces. Where the
 * page is paper - the working panel - the chrome around it is kept dark rather
 * than inverting the mark, which would be changing it.
 */
export function Logo({
  variant = 'lockup',
  className = '',
  priority = false,
}: {
  variant?: 'lockup' | 'mark';
  className?: string;
  priority?: boolean;
}) {
  if (variant === 'mark') {
    return (
      <Image
        src="/brand/mevzudar-mark.png"
        alt="Mevzudar"
        width={228}
        height={180}
        priority={priority}
        className={className}
      />
    );
  }

  return (
    <Image
      src="/brand/mevzudar-lockup.png"
      alt="Mevzudar — Hukuk Mevzuatı Platformu"
      width={900}
      height={180}
      priority={priority}
      className={className}
    />
  );
}
