import { z } from 'zod';
import {
  APPROVER_ROLES,
  LANGUAGES,
  LICENSES,
  SECTORS,
  ValidationError,
  requireRole,
  type AuthProvider,
  type Language,
  type License,
  type Sector,
} from '@mr/core';
import {
  MAX_IMPORT_ROWS,
  addClient,
  importClients,
  listClients,
  removeClient,
  updateClient,
  type ConsentSource,
  type Database,
  type Segment,
} from '@mr/db';
import { authenticate } from './oauth-routes.js';
import type { HttpResponse } from './unsubscribe.js';
import { badRequest, intParam, parseBody } from './validation.js';

/**
 * The profile lists arrive as strings and are checked against the closed lists in
 * `addClient` / `updateClient`, which name every unknown value. The shape is
 * checked here; the vocabulary there, so the message lists exactly what to fix.
 */
const profileList = (field: string) =>
  z
    .array(z.string({ error: `${field} metin olmalı.` }).trim().min(1).max(80, `${field} en fazla 80 karakter olabilir.`), {
      error: `\`${field}\` bir liste olmalı.`,
    })
    .max(50, `En fazla 50 ${field} seçilebilir.`);

const topics = profileList('konular');

const addClientSchema = z.object({
  eposta: z.string({ error: '`eposta` gerekli.' }).trim().max(320, 'E-posta adresi çok uzun.'),
  segmentler: z
    .array(z.string({ error: 'Segment metin olmalı.' }), {
      error:
        '`segmentler` gerekli: entrepreneur ve/veya investor. Bu alan, müvekkile hangi mevzuatın gideceğini belirler.',
    })
    .max(10),
  onayKaynagi: z.string({
    error:
      '`onayKaynagi` gerekli: existing_client | written | iys | web_form. ' +
      'ETK ispat yükü büroya aittir; onayın nereden geldiği kayda geçmeden müvekkil eklenemez.',
  }),
  onayNotu: z.string().max(2_000, 'Onay notu en fazla 2.000 karakter olabilir.').optional(),
  konular: topics.optional(),
  sektorler: profileList('sektorler').optional(),
  lisanslar: profileList('lisanslar').optional(),
  dil: z.string().max(5).optional(),
});

/**
 * A spreadsheet's worth of clients, already read by the panel.
 *
 * The file itself never comes here: the browser reads it and sends each row's
 * address and labels, so whatever else the firm's spreadsheet holds - names,
 * phone numbers - stays on the firm's computer.
 */
const importSchema = z.object({
  satirlar: z
    .array(
      z.object({
        eposta: z.string({ error: 'Her satırda `eposta` gerekli.' }).trim().max(320, 'E-posta adresi çok uzun.'),
        segmentler: z.array(z.string({ error: 'Segment metin olmalı.' })).max(10),
        konular: topics.optional(),
        sektorler: profileList('sektorler').optional(),
        lisanslar: profileList('lisanslar').optional(),
        dil: z.string().max(5).optional(),
      }),
      { error: '`satirlar` bir liste olmalı.' },
    )
    .min(1, 'Dosyada müvekkil satırı yok.')
    .max(MAX_IMPORT_ROWS, `Bir seferde en fazla ${MAX_IMPORT_ROWS} satır yüklenebilir.`),
  onayKaynagi: z.string({
    error: '`onayKaynagi` gerekli: listedeki herkese yazma izninizin dayanağı.',
  }),
  onayNotu: z.string().max(2_000, 'Onay notu en fazla 2.000 karakter olabilir.').optional(),
  // The declaration is the batch's consent record. A literal `true`, so a
  // client that forgot to ask the lawyer cannot send it by default.
  beyan: z.literal(true, {
    error:
      '`beyan` gerekli: listedeki herkese bilgilendirme göndermeye dayanağınız olduğunu ' +
      've kişilerin aydınlatıldığını beyan etmeniz gerekir.',
  }),
  mevcutlariGuncelle: z.boolean().optional(),
  onizleme: z.boolean().optional(),
});

const patchClientSchema = z.object({
  segmentler: z.array(z.string({ error: 'Segment metin olmalı.' })).max(10).optional(),
  konular: topics.optional(),
  sektorler: profileList('sektorler').optional(),
  lisanslar: profileList('lisanslar').optional(),
  dil: z.string().max(5).optional(),
});

/**
 * The firm's client list.
 *
 * Reachable only on the Büro package, and enforced in three places rather than
 * here: a restrictive policy on `recipients`, an explicit org predicate in every
 * query, and the entitlement function both of those call. A Solo firm reaching
 * these endpoints gets an empty list and a refused write, which is the product
 * working rather than an error.
 *
 * Adding somebody to a mailing list is a decision with a legal consequence under
 * ETK, so it carries the same role bar as approving a draft: an assistant may
 * prepare a draft, and may not put a person on the list it goes to.
 */

export interface ClientDeps {
  db: Database;
  auth: AuthProvider;
  log?: (event: Record<string, unknown>) => void;
}

function json(status: number, payload: unknown): HttpResponse {
  return {
    status,
    contentType: 'application/json; charset=utf-8',
    body: JSON.stringify(payload),
    // A client list is personal data. Nothing here may sit in a shared cache.
    headers: { 'Cache-Control': 'no-store, no-cache, must-revalidate, private' },
  };
}

const SEGMENTS: readonly string[] = ['entrepreneur', 'investor'];

/** GET /muvekkiller */
export async function getClients(
  deps: ClientDeps,
  authorization: string | undefined,
  query: URLSearchParams,
): Promise<HttpResponse> {
  const user = await authenticate(deps, authorization);

  const segment = query.get('segment');
  if (segment && !SEGMENTS.includes(segment)) {
    return json(400, { error: `segment ${SEGMENTS.join(' | ')} olmalı.` });
  }

  const limit = intParam(query, 'adet', { fallback: 50, min: 1, max: 200 });
  if (!limit.ok) return limit.response;
  const offset = intParam(query, 'atla', { fallback: 0, min: 0, max: 1_000_000 });
  if (!offset.ok) return offset.response;
  const search = query.get('ara');
  if (search && search.length > 200) return badRequest('`ara` en fazla 200 karakter olabilir.');

  const sector = query.get('sektor');
  if (sector && !(SECTORS as readonly string[]).includes(sector)) return badRequest('`sektor` tanınmayan bir değer.');
  const license = query.get('lisans');
  if (license && !(LICENSES as readonly string[]).includes(license)) return badRequest('`lisans` tanınmayan bir değer.');
  const language = query.get('dil');
  if (language && !(LANGUAGES as readonly string[]).includes(language)) return badRequest('`dil` tr veya en olmalı.');

  const { clients, total } = await listClients(deps.db, user.orgId, {
    search: search ?? undefined,
    segment: (segment as Segment | null) ?? undefined,
    sector: (sector as Sector | null) ?? undefined,
    license: (license as License | null) ?? undefined,
    language: (language as Language | null) ?? undefined,
    includeOptedOut: query.get('cikanlarDahil') === 'true',
    limit: limit.value,
    offset: offset.value,
  });

  // Counts only in the log; the response carries the list because that is what
  // was asked for, but nothing about it goes anywhere it is not needed.
  deps.log?.({ event: 'clients_listed', orgId: user.orgId, returned: clients.length });

  return json(200, { muvekkiller: clients, toplam: total });
}

/**
 * POST /muvekkiller
 *
 * `onayKaynagi` is required because ETK puts the burden of proving consent on
 * the firm, and a list built without recording where each person came from
 * cannot be defended later. The product cannot verify the claim - only the firm
 * knows - but it can refuse to let the record be skipped.
 */
export async function postClient(
  deps: ClientDeps,
  authorization: string | undefined,
  body: unknown,
): Promise<HttpResponse> {
  const user = await authenticate(deps, authorization);
  requireRole(user, APPROVER_ROLES, 'müvekkil ekleme');

  const parsed = parseBody(addClientSchema, body ?? {});
  if (!parsed.ok) return parsed.response;
  const input = parsed.data;

  try {
    // Segment and consent-source values, and the address itself, are checked by
    // addClient against the database's own lists; the schema only guarantees
    // their shape.
    const client = await addClient(deps.db, user.orgId, {
      email: input.eposta,
      segments: input.segmentler as Segment[],
      topicInterests: input.konular,
      sectors: input.sektorler,
      licenses: input.lisanslar,
      language: input.dil,
      consentSource: input.onayKaynagi as 'existing_client' | 'written' | 'iys' | 'web_form',
      consentEvidence: input.onayNotu,
      userId: user.userId,
    });

    // The address is not logged: the audit trail records a pseudonym, and a log
    // line would be a second copy with weaker access rules than the table.
    deps.log?.({ event: 'client_added', orgId: user.orgId, clientId: client.id });
    return json(201, client);
  } catch (error) {
    if (error instanceof ValidationError) return json(400, { error: error.message });
    if (isPackageRefusal(error)) return refusedForPackage();
    throw error;
  }
}

/**
 * POST /muvekkiller/toplu - a list of clients from a spreadsheet.
 *
 * `onizleme: true` validates and counts without writing, and the panel shows
 * that answer before the lawyer confirms: which rows will be added, which are
 * already on the list, which cannot be imported and why, and whether the file
 * fits the package. The real import is all or nothing.
 */
export async function postClientImport(
  deps: ClientDeps,
  authorization: string | undefined,
  /** Called only once the caller is known: the import body may be large. */
  readBody: () => Promise<unknown>,
): Promise<HttpResponse> {
  const user = await authenticate(deps, authorization);
  requireRole(user, APPROVER_ROLES, 'toplu müvekkil ekleme');

  const body = await readBody();
  const parsed = parseBody(importSchema, body ?? {});
  if (!parsed.ok) return parsed.response;
  const input = parsed.data;

  try {
    const result = await importClients(deps.db, user.orgId, {
      rows: input.satirlar.map((row) => ({
        email: row.eposta,
        segments: row.segmentler,
        topicInterests: row.konular,
        sectors: row.sektorler,
        licenses: row.lisanslar,
        language: row.dil,
      })),
      consentSource: input.onayKaynagi as ConsentSource,
      consentEvidence: input.onayNotu,
      updateExisting: input.mevcutlariGuncelle === true,
      dryRun: input.onizleme === true,
      userId: user.userId,
    });

    // Counts only: the rows carry addresses, and a log line is a copy of them
    // with weaker access rules than the table.
    deps.log?.({
      event: result.dryRun ? 'clients_import_previewed' : 'clients_imported',
      orgId: user.orgId,
      added: result.added,
      updated: result.updated,
      skipped: result.skipped,
    });

    return json(result.dryRun ? 200 : 201, {
      onizleme: result.dryRun,
      eklenen: result.added,
      guncellenen: result.updated,
      atlanan: result.skipped,
      sinir: { paket: result.limit, kullanilan: result.inUse, asim: result.overLimitBy },
      satirlar: result.rows.map((r) => ({
        satir: r.row,
        eposta: r.email,
        sonuc: r.outcome === 'add' ? 'eklenecek' : r.outcome === 'update' ? 'guncellenecek' : 'atlandi',
        ...(r.reasonTr ? { neden: r.reasonTr } : {}),
      })),
    });
  } catch (error) {
    if (error instanceof ValidationError) return json(400, { error: error.message });
    if (isPackageRefusal(error)) return refusedForPackage();
    throw error;
  }
}

/** PATCH /muvekkiller/:id - segments, topics and profile; never the address. */
export async function patchClient(
  deps: ClientDeps,
  authorization: string | undefined,
  clientId: string,
  body: unknown,
): Promise<HttpResponse> {
  const user = await authenticate(deps, authorization);
  requireRole(user, APPROVER_ROLES, 'müvekkil güncelleme');

  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    return badRequest('Gövde bir JSON nesnesi olmalı.');
  }
  if ('eposta' in body) {
    return json(400, {
      error:
        'E-posta adresi değiştirilemez. Adres değişirse onay kaydı, bastırma ' +
        'kontrolü ve gönderim geçmişi başka bir kişiye taşınmış olur; yeni adres ' +
        'yeni bir müvekkildir ve kendi onayını gerektirir.',
    });
  }

  try {
    const parsed = parseBody(patchClientSchema, body);
    if (!parsed.ok) return parsed.response;
    const updated = await updateClient(deps.db, user.orgId, {
      clientId,
      segments: parsed.data.segmentler as Segment[] | undefined,
      topicInterests: parsed.data.konular,
      sectors: parsed.data.sektorler,
      licenses: parsed.data.lisanslar,
      language: parsed.data.dil,
      userId: user.userId,
    });

    if (!updated) return json(404, { error: 'Müvekkil bulunamadı.' });
    return json(200, updated);
  } catch (error) {
    if (error instanceof ValidationError) return json(400, { error: error.message });
    if (isPackageRefusal(error)) return refusedForPackage();
    throw error;
  }
}

/**
 * DELETE /muvekkiller/:id
 *
 * Removes them from the list and cancels anything queued. It is not an erasure:
 * the delivery records stay for three years as ETK proof, and a client asking to
 * be erased goes through the KVKK endpoint, which says plainly what is kept.
 */
export async function deleteClient(
  deps: ClientDeps,
  authorization: string | undefined,
  clientId: string,
): Promise<HttpResponse> {
  const user = await authenticate(deps, authorization);
  requireRole(user, APPROVER_ROLES, 'müvekkil çıkarma');

  try {
    const { removed } = await removeClient(deps.db, user.orgId, { clientId, userId: user.userId });
    if (!removed) return json(404, { error: 'Müvekkil bulunamadı.' });

    deps.log?.({ event: 'client_removed', orgId: user.orgId, clientId });
    return json(200, {
      cikarildi: true,
      notTr:
        'Müvekkil listeden çıkarıldı ve bekleyen gönderimleri iptal edildi. ' +
        'Gönderim kayıtları ETK ispat yükümlülüğü nedeniyle saklanmaya devam eder. ' +
        'Müvekkil kişisel verisinin silinmesini talep ettiyse /kvkk uçlarını kullanın.',
    });
  } catch (error) {
    if (isPackageRefusal(error)) return refusedForPackage();
    throw error;
  }
}

/**
 * The restrictive policy on `recipients` refuses the write for a Solo firm, and
 * Postgres reports that as a policy violation rather than as a business rule.
 * Translating it here means the firm is told what to do about it instead of
 * seeing a database error.
 */
function isPackageRefusal(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return /row-level security|policy|insufficient_privilege|new row violates/i.test(message);
}

function refusedForPackage(): HttpResponse {
  return json(403, {
    error:
      'Müvekkil listesi Büro ve üstü paketlere dahildir. Solo pakette mevzuat ' +
      'takibi, özetler ve onay akışının tamamı çalışır; müvekkile gönderim bulunmaz.',
  });
}
