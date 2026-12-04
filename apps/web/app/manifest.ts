import type { MetadataRoute } from 'next';

/**
 * Enough for "add to home screen" to produce something that looks like ours:
 * a lawyer who opens the panel every morning on a tablet gets an icon and a
 * window without browser chrome, starting in the panel rather than on the
 * landing page.
 */
// Built once: the static preview export (STATIC_PREVIEW=1) refuses a metadata
// route that is not explicitly static.
export const dynamic = 'force-static';

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: 'Mevzudar — Hukuk Mevzuatı Platformu',
    short_name: 'Mevzudar',
    description: 'Mevzuat değişikliğini bulur, özetler ve onayınızla müvekkilinize ulaştırır.',
    lang: 'tr',
    dir: 'ltr',
    start_url: '/panel',
    scope: '/',
    display: 'standalone',
    background_color: '#0d0d0f',
    theme_color: '#151515',
    categories: ['business', 'productivity'],
    icons: [
      { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
      { src: '/icons/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
  };
}
