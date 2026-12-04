import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { LEGAL_DOCUMENTS, type AuthProvider, type LegalDocument } from '@mr/core';
import {
  acceptLegalDocument,
  currentLegalVersion,
  legalDocumentHash,
  listLegalAcceptances,
  type Database,
} from '@mr/db';
import { authenticate } from './authenticate.js';
import type { HttpResponse } from './unsubscribe.js';
import { parseBody } from './validation.js';

/**
 * The texts, and the register of who accepted them.
 *
 * The documents are files on disk rather than rows or React pages, and that is
 * the decision the rest of this file follows from. A consent record has to say
 * *which text* was accepted, and the only way to mean that is to have the text:
 * the version label is a name for something, and the SHA-256 is what stops the
 * something from changing afterwards.
 *
 * So the panel shows what this endpoint serves, this endpoint hashes what it
 * served, and the acceptance stores that hash. The published pages under
 * /yasal/... are the same documents rendered for the web; the file is the one
 * that was put in front of the person and the one that can be produced two years
 * from now when somebody asks.
 *
 * The hash is computed here rather than sent by the browser, because a hash the
 * client chooses is not evidence of anything.
 */

const LEGAL_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', 'legal');

interface LoadedDocument {
  document: LegalDocument;
  titleTr: string;
  /** Where the same document is published for the web. */
  url: string;
  text: string;
  sha256: string;
}

const TITLES: Record<LegalDocument, string> = {
  kvkk_aydinlatma: 'KVKK Aydınlatma Metni',
  kullanim_kosullari: 'Kullanım Koşulları',
  veri_isleme_sozlesmesi: 'Veri İşleyen Sözleşmesi',
};

const SLUGS: Record<LegalDocument, string> = {
  kvkk_aydinlatma: 'kvkk-aydinlatma',
  kullanim_kosullari: 'kullanim-kosullari',
  veri_isleme_sozlesmesi: 'veri-isleme-sozlesmesi',
};

/**
 * Read once, at boot.
 *
 * Deliberately not lazily and not cached-on-first-use: a missing or unreadable
 * document is a deployment that cannot take a consent, and the place to find
 * that out is the first second of the process rather than the first firm that
 * tries to accept something.
 */
function loadDocuments(publicBaseUrl: string): Map<LegalDocument, LoadedDocument> {
  const base = publicBaseUrl.replace(/\/+$/, '');
  const loaded = new Map<LegalDocument, LoadedDocument>();

  for (const document of LEGAL_DOCUMENTS) {
    const text = readFileSync(join(LEGAL_DIR, `${SLUGS[document]}.md`), 'utf8');
    loaded.set(document, {
      document,
      titleTr: TITLES[document],
      url: `${base}/yasal/${SLUGS[document]}`,
      text,
      sha256: legalDocumentHash(text),
    });
  }

  return loaded;
}

export interface LegalDeps {
  db: Database;
  auth: AuthProvider;
  publicBaseUrl: string;
  log?: (event: Record<string, unknown>) => void;
}

function json(status: number, payload: unknown): HttpResponse {
  return {
    status,
    contentType: 'application/json; charset=utf-8',
    body: JSON.stringify(payload),
    headers: { 'Cache-Control': 'no-store, private' },
  };
}

export function createLegalRoutes(deps: LegalDeps): {
  getDocuments: () => Promise<HttpResponse>;
  postAccept: (authorization: string | undefined, body: unknown) => Promise<HttpResponse>;
  getRegister: (authorization: string | undefined) => Promise<HttpResponse>;
} {
  const documents = loadDocuments(deps.publicBaseUrl);

  /**
   * GET /yasal/metinler - the texts themselves.
   *
   * Unauthenticated, because the consent dialog is shown to somebody who has
   * just registered and has not accepted anything yet, and because a legal
   * notice behind a login is a notice nobody was given.
   */
  async function getDocuments(): Promise<HttpResponse> {
    const versions = await Promise.all(
      LEGAL_DOCUMENTS.map(async (document) => ({
        document,
        version: await currentLegalVersion(deps.db, document),
      })),
    );

    return {
      status: 200,
      contentType: 'application/json; charset=utf-8',
      body: JSON.stringify({
        metinler: versions.map(({ document, version }) => {
          const loaded = documents.get(document);
          return {
            belge: document,
            baslikTr: loaded?.titleTr,
            surum: version,
            adres: loaded?.url,
            metin: loaded?.text,
            ozet: loaded?.sha256,
          };
        }),
      }),
      // Public and identical for everyone, but a version can change under a
      // running panel, and a cached copy would be the panel asking somebody to
      // accept a text that is no longer on offer - which the database refuses.
      headers: { 'Cache-Control': 'no-store' },
    };
  }

  const acceptSchema = z
    .object({
      belge: z.enum(LEGAL_DOCUMENTS, { error: 'Bilinmeyen metin.' }),
      surum: z.string().min(1).max(32),
      /**
       * The digest of what the panel displayed.
       *
       * Not stored - the server's own hash is what goes in the register - and
       * not ignored either: if they differ, the person accepted something other
       * than what we would record, and the honest answer is to refuse and send
       * them back to a freshly loaded text.
       */
      ozet: z.string().regex(/^[0-9a-f]{64}$/, 'Metin özeti geçersiz.'),
    })
    .strict();

  /** POST /yasal/kabul - record an acceptance. */
  async function postAccept(
    authorization: string | undefined,
    body: unknown,
  ): Promise<HttpResponse> {
    // Allowed through the legal gate, obviously: this is the gate's exit. Also
    // allowed while lapsed, because a firm whose trial ended still has to be
    // able to accept a revised notice before it can do anything else.
    const user = await authenticate(deps, authorization, {
      allowPendingLegal: true,
      allowLapsed: true,
    });

    const parsed = parseBody(acceptSchema, body);
    if (!parsed.ok) return parsed.response;

    const loaded = documents.get(parsed.data.belge);
    if (!loaded) return json(404, { error: 'Bilinmeyen metin.' });

    if (parsed.data.ozet !== loaded.sha256) {
      return json(409, {
        error: 'Onayladığınız metin güncel metinden farklı. Sayfayı yenileyip yeniden okuyun.',
        guncelOzet: loaded.sha256,
      });
    }

    try {
      const acceptedAt = await acceptLegalDocument(deps.db, user.orgId, {
        userId: user.userId,
        document: parsed.data.belge,
        version: parsed.data.surum,
        documentUrl: loaded.url,
        documentSha256: loaded.sha256,
      });

      deps.log?.({
        event: 'legal_accepted',
        orgId: user.orgId,
        userId: user.userId,
        document: parsed.data.belge,
        version: parsed.data.surum,
      });

      return json(200, {
        belge: parsed.data.belge,
        surum: parsed.data.surum,
        kabulTarihi: acceptedAt.toISOString(),
        ozet: loaded.sha256,
        notTr:
          parsed.data.belge === 'veri_isleme_sozlesmesi'
            ? 'Veri İşleyen Sözleşmesi büronuz adına kabul edildi. Artık müvekkil kaydedebilirsiniz. ' +
              'Kabul kaydı, metnin özetiyle birlikte silinmeksizin saklanır.'
            : 'Onayınız kaydedildi. Kabul ettiğiniz metnin sürümü ve özeti saklanır; ' +
              'metin değişirse yeniden onayınız istenir.',
      });
    } catch (error) {
      // `app.accept_legal_document` refuses a stale version and a non-owner
      // accepting the DPA, both with a sentence written for the reader.
      const message = error instanceof Error ? error.message : String(error);
      if (/güncel sürümü|yalnızca büro sahibi|üyesi değil/i.test(message)) {
        return json(409, { error: message.replace(/^[A-Z_]+:\s*/, '') });
      }
      throw error;
    }
  }

  /**
   * GET /yasal/kabuller - the firm's own register.
   *
   * Every member's acknowledgements, not only the reader's, because the firm is
   * the party that has to be able to produce them. This is the screen behind
   * "Sözleşmeler" in the panel and the answer to the letter that arrives two
   * years from now.
   */
  async function getRegister(authorization: string | undefined): Promise<HttpResponse> {
    const user = await authenticate(deps, authorization, { allowLapsed: true });
    const acceptances = await listLegalAcceptances(deps.db, user.orgId);

    return json(200, {
      kabuller: acceptances.map((entry) => ({
        belge: entry.document,
        baslikTr: TITLES[entry.document],
        surum: entry.version,
        adres: entry.documentUrl,
        ozet: entry.documentSha256,
        kabulTarihi: entry.acceptedAt.toISOString(),
        kabulEden: { id: entry.userId, kullaniciAdi: entry.username },
        // Whether the text they accepted is still the one on offer. A firm
        // looking at this list needs to see the row that has gone stale.
        guncelMi: documents.get(entry.document)?.sha256 === entry.documentSha256,
      })),
      notTr:
        'Bu kayıtlar silinmez. Her satır, kabul anında gösterilen metnin SHA-256 özetini taşır: ' +
        'hangi metnin kabul edildiği sonradan değiştirilemez.',
    });
  }

  return { getDocuments, postAccept, getRegister };
}
