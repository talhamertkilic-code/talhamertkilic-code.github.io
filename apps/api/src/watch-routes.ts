import { z } from 'zod';
import { LAW_CATALOG, ValidationError, lawLabelTr } from '@mr/core';
import { listWatchedLaws, unwatchLaw, watchLaw, type WatchedLaw } from '@mr/db';
import type { DraftDeps } from './draft-routes.js';
import { authenticate } from './oauth-routes.js';
import type { HttpResponse } from './unsubscribe.js';
import { parseBody } from './validation.js';

/**
 * The firm's watch list: the laws it follows by number.
 *
 * Open to every member. Following a law can only bring something forward -
 * a document citing it is never moved aside by a relevance rule - so an
 * assistant adding one hides nothing from a lawyer.
 */

const lawNumber = z
  .number({ error: '`numara` bir kanun numarası olmalı.' })
  .int('`numara` tam sayı olmalı.')
  .min(1, '`numara` 1 ile 9999 arasında olmalı.')
  .max(9999, '`numara` 1 ile 9999 arasında olmalı.');

const watchSchema = z.object({ numara: lawNumber }).strict();

function json(status: number, payload: unknown): HttpResponse {
  return {
    status,
    contentType: 'application/json; charset=utf-8',
    body: JSON.stringify(payload),
    headers: { 'Cache-Control': 'no-store, private' },
  };
}

/**
 * What to call the law.
 *
 * The curated catalogue first - it spells the sixty-four laws a firm is most
 * likely to follow the way they are cited. Then the name the documents
 * themselves give it, which covers the rest and cannot be wrong about which law
 * it belongs to. A bare number only when nothing has named it yet.
 */
function nameOf(law: WatchedLaw): string {
  const catalogued = LAW_CATALOG.find((l) => l.number === law.lawNumber);
  if (catalogued) return `${law.lawNumber} sayılı ${catalogued.nameTr}`;
  return law.observedNameTr === null
    ? lawLabelTr(law.lawNumber)
    : `${law.lawNumber} sayılı ${law.observedNameTr}`;
}

function view(law: WatchedLaw): Record<string, unknown> {
  return {
    numara: law.lawNumber,
    ad: nameOf(law),
    eklenme: law.createdAt.toISOString(),
    son30Gun: law.recentDrafts,
    son30GunDegisiklik: law.recentAmendments,
    sonGorulme: law.lastSeenAt?.toISOString() ?? null,
    // The other half of the promise: the law's own consolidated text, which
    // mevzuat.gov.tr reports separately from the instrument that amended it.
    metniGuncellendi30Gun: law.recentConsolidations,
    metinSonGuncelleme: law.lastConsolidatedOn,
  };
}

/** GET /mevzuat/takip - the list, and the laws offered by name. */
export async function getWatchList(deps: DraftDeps, authorization: string | undefined): Promise<HttpResponse> {
  const user = await authenticate(deps, authorization);
  const laws = await listWatchedLaws(deps.db, user.orgId);
  return json(200, {
    kanunlar: laws.map(view),
    katalog: LAW_CATALOG.map((l) => ({ numara: l.number, ad: l.nameTr })),
  });
}

/** POST /mevzuat/takip - follow a law by its number. */
export async function postWatchedLaw(
  deps: DraftDeps,
  authorization: string | undefined,
  body: unknown,
): Promise<HttpResponse> {
  const user = await authenticate(deps, authorization);
  const parsed = parseBody(watchSchema, body ?? {});
  if (!parsed.ok) return parsed.response;

  try {
    const result = await watchLaw(deps.db, user.orgId, { lawNumber: parsed.data.numara, userId: user.userId });
    deps.log?.({ event: 'law_watched', orgId: user.orgId, law: parsed.data.numara, reprioritised: result.reprioritised });
    return json(result.added ? 201 : 200, {
      eklendi: result.added,
      etkilenen: result.reprioritised,
      notTr: result.added
        ? `${lawLabelTr(parsed.data.numara)} takip listenizde. Ona atıf yapan ya da onu değiştiren her yayın öne çıkar.`
        : 'Bu kanun zaten takip listenizde.',
    });
  } catch (error) {
    if (error instanceof ValidationError) return json(400, { error: error.message });
    throw error;
  }
}

/** DELETE /mevzuat/takip/:numara */
export async function deleteWatchedLaw(
  deps: DraftDeps,
  authorization: string | undefined,
  rawNumber: string,
): Promise<HttpResponse> {
  const user = await authenticate(deps, authorization);
  const parsed = lawNumber.safeParse(Number(rawNumber));
  if (!parsed.success) return json(400, { error: 'Geçerli bir kanun numarası verin.' });

  const result = await unwatchLaw(deps.db, user.orgId, { lawNumber: parsed.data, userId: user.userId });
  if (!result.removed) return json(404, { error: 'Bu kanun takip listenizde yok.' });
  deps.log?.({ event: 'law_unwatched', orgId: user.orgId, law: parsed.data });
  return json(200, { kaldirildi: true, etkilenen: result.reprioritised });
}
