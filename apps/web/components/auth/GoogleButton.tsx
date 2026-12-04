import Link from 'next/link';

/**
 * The only way in.
 *
 * There is no Mevzudar password, and that is a product decision rather than a
 * missing feature: a firm that sends mail from its own Gmail account is already
 * connecting Google, so a second credential would buy nothing and add one more
 * secret to leak. It also removes the entire password surface - reset mail,
 * rotation, breach lists, the lot.
 *
 * Drawn to Google's own identity spec: white ground, the four-colour mark, and
 * the label text they permit. Not restyled to match the brand, because a sign-in
 * button that looks unfamiliar is one people hesitate over.
 */
export function GoogleButton({ label, href = '/panel' }: { label: string; href?: string }) {
  return (
    <Link
      href={href}
      className="group flex w-full items-center justify-center gap-3 rounded-full border border-black/12 bg-white px-5 py-3.5 text-[14.5px] font-medium text-[#1f1f1f] transition-all duration-300 hover:-translate-y-0.5 hover:border-black/20 hover:shadow-[0_12px_30px_-14px_rgba(0,0,0,0.4)]"
    >
      <GoogleMark />
      {label}
    </Link>
  );
}

function GoogleMark() {
  return (
    <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden className="shrink-0">
      <path
        fill="#4285F4"
        d="M17.64 9.205c0-.639-.057-1.252-.164-1.841H9v3.481h4.844c-.209 1.125-.843 2.078-1.796 2.717v2.258h2.909c1.702-1.567 2.683-3.874 2.683-6.615z"
      />
      <path
        fill="#34A853"
        d="M9 18c2.43 0 4.467-.806 5.956-2.18l-2.909-2.258c-.806.54-1.837.859-3.047.859-2.344 0-4.328-1.583-5.036-3.71H.957v2.332A9 9 0 0 0 9 18z"
      />
      <path
        fill="#FBBC05"
        d="M3.964 10.71A5.41 5.41 0 0 1 3.682 9c0-.593.102-1.17.282-1.71V4.958H.957A9 9 0 0 0 0 9c0 1.452.348 2.827.957 4.042l3.007-2.332z"
      />
      <path
        fill="#EA4335"
        d="M9 3.58c1.321 0 2.508.454 3.44 1.346l2.582-2.582C13.463.892 11.426 0 9 0A9 9 0 0 0 .957 4.958L3.964 7.29C4.672 5.163 6.656 3.58 9 3.58z"
      />
    </svg>
  );
}
