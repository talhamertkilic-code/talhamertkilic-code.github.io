import { PLANS, planByKey, type Plan } from './product';

/**
 * What the panel draws for each package, and what it says when a button is out
 * of reach.
 *
 * This is the screen's copy of the entitlements, not the entitlements. The one
 * authority is `app.org_has_entitlement` in the database (CLAUDE.md): a firm
 * that got past these checks - an old tab, a hand-written request - is still
 * refused by the API and by the row policy on `recipients`. What this file
 * decides is only whether a lawyer clicking a locked feature - the team on
 * Solo, a client past the package's ceiling - sees a dead end or an
 * explanation, and it should always be an explanation.
 */

export type PlanKey = Plan['key'];

/**
 * The things a package can put out of reach.
 *
 * The first four are one entitlement, `client_delivery.enabled`, seen from four
 * screens. They are separate keys only so the dialog can name what was clicked;
 * they open and close together, because a split gate leaves half a door open.
 */
export type GatedFeature =
  | 'clients'
  | 'delivery'
  | 'mailbox'
  | 'dsr'
  | 'team'
  | 'seats'
  | 'client_limit'
  | 'custom_source';

interface FeatureCopy {
  titleTr: string;
  /** What the feature does, in one or two sentences. */
  whatTr: string;
}

export const FEATURE_COPY: Record<GatedFeature, FeatureCopy> = {
  clients: {
    titleTr: 'Müvekkil listesi',
    whatTr:
      'Müvekkillerinizi e-posta adresi, segmenti ve isterseniz sektör ve lisansıyla kaydedersiniz; her yeni yayında sistem kimi ilgilendirdiğini gerekçesiyle önerir, siz karar verirsiniz.',
  },
  delivery: {
    titleTr: 'Müvekkile gönderim',
    whatTr:
      'Onayladığınız özet, büronuzun kendi posta kutusundan müvekkillerinize gider. Onay hem metni hem alıcı listesini kapsar.',
  },
  mailbox: {
    titleTr: 'Gönderim posta kutusu',
    whatTr:
      'Büronuzun posta kutusunu SMTP ile bağlarsınız: sunucu, port, kullanıcı adı ve şifre. Gmail, Microsoft 365, Yandex, Zoho ve kendi sunucunuz çalışır. SMTP’nin okuma komutu yoktur; posta kutunuz okunamaz.',
  },
  dsr: {
    titleTr: 'Veri sahibi başvuruları',
    whatTr:
      'Müvekkiliniz “hakkımda ne tutuyorsunuz?” ya da “beni silin” derse (KVKK), cevabı buradan, otuz günlük yasal süresi içinde verirsiniz: verisini tek tıkla dışa aktarır ya da silersiniz.',
  },
  team: {
    titleTr: 'Ekip',
    whatTr:
      'Büronuzdan başka kişilerin panele girmesi: asistan taslağı hazırlar ve düzenler, onayı avukat verir. Solo tek kullanıcılıdır — yalnızca siz.',
  },
  seats: {
    titleTr: 'Ek kullanıcı koltuğu',
    whatTr: 'Büronuzdan daha fazla kişinin panele girmesi, taslak hazırlaması ve onaylaması.',
  },
  client_limit: {
    titleTr: 'Daha fazla müvekkil',
    whatTr: 'Paketinizin müvekkil sınırının üzerinde kayıt ve gönderim.',
  },
  custom_source: {
    titleTr: 'Büronuza özel kaynak',
    whatTr:
      'Katalogda olmayan bir kurumun, bir meslek kuruluşunun ya da sektör düzenleyicisinin yayınlarını yalnızca büronuz için izlemek.',
  },
};

/** Whether the package draws this feature as open. */
export function planAllows(plan: Plan, feature: GatedFeature): boolean {
  switch (feature) {
    case 'clients':
    case 'delivery':
    case 'mailbox':
    case 'dsr':
      return plan.clientDelivery;
    case 'custom_source':
      return plan.customSources;
    case 'team':
      // Solo is one lawyer; a team starts at the second seat.
      return plan.seats === null || plan.seats > 1;
    case 'seats':
    case 'client_limit':
      // Limits are counted, not switched; see `limitReached`.
      return true;
  }
}

/** True when one more seat or client would pass the package's ceiling. */
export function limitReached(plan: Plan, feature: 'seats' | 'client_limit', used: number): boolean {
  const limit = feature === 'seats' ? plan.seats : plan.clientLimit;
  return limit !== null && used >= limit;
}

/**
 * The package that opens the feature, or null when the firm already has the
 * top one and the answer is a conversation rather than an upgrade.
 */
export function upgradeTarget(plan: Plan, feature: GatedFeature): Plan | null {
  const order: PlanKey[] = ['solo', 'buro', 'partner'];
  const next = order.slice(order.indexOf(plan.key) + 1).map(planByKey);
  switch (feature) {
    case 'clients':
    case 'delivery':
    case 'mailbox':
    case 'dsr':
      return next.find((p) => p.clientDelivery) ?? null;
    case 'custom_source':
      return next.find((p) => p.customSources) ?? null;
    case 'team':
      return next.find((p) => p.seats === null || p.seats > 1) ?? null;
    case 'seats':
      return next.find((p) => p.seats === null || (plan.seats !== null && p.seats > plan.seats)) ?? null;
    case 'client_limit':
      return (
        next.find((p) => p.clientLimit === null || (plan.clientLimit !== null && p.clientLimit > plan.clientLimit)) ??
        null
      );
  }
}

/**
 * Why the line is where it is, for the features that sit on it.
 *
 * Said in the dialog because "upgrade to use this" with no reason reads as a
 * paywall on a button. Since 2026-10-05 every package sends to clients, so the
 * line is no longer between having a client list and not: it is how many
 * clients and how many people. The figures are read from `PLANS`, so this
 * sentence cannot drift from the price table.
 */
const solo = planByKey('solo');
const buro = planByKey('buro');
export const DELIVERY_LINE_TR =
  `Müvekkile gönderim her pakette vardır; paketler müvekkil sayısında ve ekipte ayrılır: ` +
  `${solo.nameTr} ${solo.clientLimit} müvekkil ve yalnızca siz, ${buro.nameTr} ${buro.clientLimit} müvekkil ve ` +
  `${buro.seats} kişiye kadar ekip. Gönderim büronuzu müvekkillerinin kişisel verisi üzerinde veri sorumlusu ` +
  'yaptığı için Veri İşleyen Sözleşmesi ile birlikte, bilerek açılır.';

export const ALL_PLANS = PLANS;
