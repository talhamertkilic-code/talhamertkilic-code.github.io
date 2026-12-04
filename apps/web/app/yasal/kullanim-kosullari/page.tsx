import type { Metadata } from 'next';
import { LegalPage } from '@/components/legal/LegalPage';
import { parseLegalDocument, readLegalDocument } from '@/lib/legal-document';

export const metadata: Metadata = {
  title: 'Kullanım Koşulları',
  description:
    'Mevzudar hizmetinin kapsamı, paketler ve ücretsiz deneme, kullanıcının ve Mevzudar’ın yükümlülükleri, sorumluluğun sınırları.',
  alternates: { canonical: '/yasal/kullanim-kosullari' },
};

/**
 * One of the three texts accepted in the panel, rendered from the very file the
 * API hashes when somebody accepts it (`apps/api/legal/kullanim-kosullari.md`). Edit the
 * file, not this page - and a changed file is a new version: bump
 * `legal_version.*` in a migration so everyone is asked again.
 */
export default function TermsPage() {
  const doc = parseLegalDocument(readLegalDocument('kullanim-kosullari'));
  return (
    <LegalPage
      path="/yasal/kullanim-kosullari"
      description={String(metadata.description)}
      title={doc.title}
      summary={doc.summary}
      version={doc.version}
      sections={doc.sections}
    />
  );
}
