import type { Metadata } from 'next';
import { LegalPage } from '@/components/legal/LegalPage';
import { parseLegalDocument, readLegalDocument } from '@/lib/legal-document';

export const metadata: Metadata = {
  title: 'KVKK Aydınlatma Metni',
  description:
    'Mevzudar hangi kişisel verileri, hangi amaç ve hukuki sebeple işler; kime aktarır, ne kadar saklar ve KVKK m.11 kapsamındaki haklarınızı nasıl kullanırsınız.',
  alternates: { canonical: '/yasal/kvkk-aydinlatma' },
};

/**
 * One of the three texts accepted in the panel, rendered from the very file the
 * API hashes when somebody accepts it (`apps/api/legal/kvkk-aydinlatma.md`). Edit the
 * file, not this page - and a changed file is a new version: bump
 * `legal_version.*` in a migration so everyone is asked again.
 */
export default function KvkkNoticePage() {
  const doc = parseLegalDocument(readLegalDocument('kvkk-aydinlatma'));
  return (
    <LegalPage
      path="/yasal/kvkk-aydinlatma"
      description={String(metadata.description)}
      title={doc.title}
      summary={doc.summary}
      version={doc.version}
      sections={doc.sections}
    />
  );
}
