import { z } from 'zod';
import type { AuthProvider } from '@mr/core';
import { closeAccount, type Database } from '@mr/db';
import { authenticate } from './authenticate.js';
import type { HttpResponse } from './unsubscribe.js';
import { parseBody } from './validation.js';

/**
 * Closing the account.
 *
 * Under KVKK m.7 this is a duty rather than a feature, and the panel has
 * promised it for as long as it has existed. Everything about what is erased
 * and what has to survive is decided in `app.close_account`; this route's whole
 * job is to make sure the person meant it.
 *
 * Deliberately available to a firm whose subscription has lapsed. A lapsed firm
 * is exactly the one most likely to want this, and an erasure request that
 * depends on paying is not an erasure request.
 */

export interface AccountDeps {
  db: Database;
  auth: AuthProvider;
  log?: (event: Record<string, unknown>) => void;
}

/**
 * Typed rather than a checkbox.
 *
 * There is no grace period and no undo - the firm is closed in that
 * transaction, and the identity that could sign back in is gone in the same
 * one. A confirmation somebody has to type is the cheapest way to be sure an
 * accidental DELETE never reaches here.
 */
const CONFIRMATION = 'HESABIMI KAPAT';

const schema = z
  .object({
    onay: z.literal(CONFIRMATION, {
      error: `Onay için \`onay\` alanına tam olarak "${CONFIRMATION}" yazılmalı. Bu işlem geri alınamaz.`,
    }),
  })
  .strict();

function json(status: number, payload: unknown): HttpResponse {
  return {
    status,
    contentType: 'application/json; charset=utf-8',
    body: JSON.stringify(payload),
    headers: { 'Cache-Control': 'no-store, private' },
  };
}

/** DELETE /hesap - close the firm, or leave it. */
export async function deleteAccount(
  deps: AccountDeps,
  authorization: string | undefined,
  body: unknown,
): Promise<HttpResponse> {
  // Reachable while lapsed, and while a revised notice is still outstanding:
  // refusing to let somebody leave until they accept a contract would be the
  // wrong way round.
  const user = await authenticate(deps, authorization, {
    allowLapsed: true,
    allowPendingLegal: true,
  });

  const parsed = parseBody(schema, body);
  if (!parsed.ok) return parsed.response;

  const result = await closeAccount(deps.db, user.orgId, user.userId);

  // Identifiers only, and never the address of the person who just asked to
  // stop having one here.
  deps.log?.({
    event: result.outcome === 'closed' ? 'account_closed' : 'membership_left',
    orgId: user.orgId,
    userId: user.userId,
    erasedRecipients: result.erasedRecipients,
  });

  return json(200, {
    sonuc: result.outcome === 'closed' ? 'buro_kapatildi' : 'burodan_ayrildiniz',
    silinenMuvekkil: result.erasedRecipients,
    notTr:
      result.outcome === 'closed'
        ? 'Büronuz kapatıldı. Müvekkil kayıtlarınız, taslaklarınız, takip listeniz ve ' +
          'ayarlarınız silindi; posta kutusu bağlantınız kapatıldı ve anahtarı silindi. ' +
          'Bu işlem geri alınamaz.'
        : 'Bu bürodan ayrıldınız. Büro üyeleriyle birlikte çalışmaya devam ediyor.',
    // Said plainly, because "her şey silindi" would not be true and the person
    // asking is entitled to know exactly what is not.
    kalanlarTr:
      result.outcome === 'closed'
        ? [
            'Denetim kaydı 3 yıl saklanır (KVKK hesap verebilirlik ilkesi).',
            'Müvekkile gönderilmiş ticari iletilerin gönderim kaydı 3 yıl saklanır (ETK ispat yükü büroya aittir).',
            'Abonelik geçmişi saklanır; kişisel veri içermez.',
            'Deneme hakkı kaydı, adresin geri çevrilemez özeti olarak kalır: deneme her posta kutusu için bir kezdir.',
          ]
        : [],
  });
}
