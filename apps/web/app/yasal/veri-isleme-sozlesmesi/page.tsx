import type { Metadata } from 'next';
import { LegalPage } from '@/components/legal/LegalPage';
import { parseLegalDocument, readLegalDocument } from '@/lib/legal-document';

export const metadata: Metadata = {
  title: 'Veri İşleyen Sözleşmesi',
  description:
    'Büro paketinde müvekkil verisi üzerinde büro veri sorumlusu, Mevzudar veri işleyendir. KVKK m.12/2 kapsamındaki sözleşme.',
  alternates: { canonical: '/yasal/veri-isleme-sozlesmesi' },
};

/**
 * One of the three texts accepted in the panel, rendered from the very file the
 * API hashes when somebody accepts it (`apps/api/legal/veri-isleme-sozlesmesi.md`). Edit the
 * file, not this page - and a changed file is a new version: bump
 * `legal_version.*` in a migration so everyone is asked again.
 */
export default function DpaPage() {
  const doc = parseLegalDocument(readLegalDocument('veri-isleme-sozlesmesi'));
  return (
    <LegalPage
      path="/yasal/veri-isleme-sozlesmesi"
      description={String(metadata.description)}
      title={doc.title}
      summary={doc.summary}
      version={doc.version}
      sections={doc.sections}
    />
  );
}
