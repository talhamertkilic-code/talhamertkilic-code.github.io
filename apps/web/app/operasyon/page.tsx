import type { Metadata } from 'next';
import { OperationsBoard } from '@/components/operations/OperationsBoard';

/**
 * The operations view.
 *
 * Deployable anywhere - it holds no secret, reads one endpoint that carries no
 * tenant data, and keeps the operator key in the browser that typed it. Not in
 * the sitemap and not indexable: it is for us, and a page search engines list is
 * a page people find.
 */
export const metadata: Metadata = {
  title: 'Operasyon',
  robots: { index: false, follow: false },
};

export default function OperationsPage() {
  return (
    <main className="min-h-screen bg-paper-100 text-text-on-paper [color-scheme:light]">
      <OperationsBoard />
    </main>
  );
}
