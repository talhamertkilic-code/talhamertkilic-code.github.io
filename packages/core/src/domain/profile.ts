import { z } from 'zod';
import type { Topic } from './audience.js';

/**
 * A client's profile: which sector it works in, which regulated status it holds,
 * which language it reads.
 *
 * The audience split (entrepreneur / investor) and the topic list say what a
 * document is about. They cannot say *who* a rule binds. A payment services
 * regulation is "banking" by topic and "entrepreneur" by audience, and so it
 * would be suggested to every founder a firm advises - the construction company
 * included - while the one client it actually binds, the licensed payment
 * institution, looks no different from the rest. A law firm answers "does this
 * concern Client X" by the client's sector and licence, and so does this.
 *
 * Every value here is a closed list, enforced again by CHECK constraints on
 * `recipients` and `document_tags`. That is the point, not a convenience: a
 * profile made of fixed labels describes a company's regulatory position and
 * cannot hold a person's name, a note or anything else that is personal data
 * (CLAUDE.md red line #6). A free-text "sector" field would be a notes field by
 * another name within a month.
 *
 * Adding a value is a migration, deliberately - the classifier prompt, the
 * database and the panel have to learn it together.
 */

export const sectorSchema = z.enum([
  'fintech_payments',
  'banking_finance',
  'capital_markets',
  'crypto_assets',
  'insurance',
  'energy',
  'telecom_it',
  'ecommerce_retail',
  'manufacturing',
  'construction_real_estate',
  'health_pharma',
  'food_agriculture',
  'logistics_transport',
  'tourism',
  'media_advertising',
  'education',
  'automotive',
  'professional_services',
]);
export type Sector = z.infer<typeof sectorSchema>;

/**
 * A regulated status: something a company holds that a regulator's rules attach
 * to. Narrower than a sector, and the strongest signal targeting has - a
 * circular addressed to electronic money institutions concerns exactly the
 * clients holding that licence.
 */
export const licenseSchema = z.enum([
  'payment_institution',
  'e_money_institution',
  'bank',
  'financing_company',
  'investment_firm',
  'portfolio_manager',
  'crypto_asset_provider',
  'listed_company',
  'insurer',
  'insurance_intermediary',
  'energy_licensee',
  'telecom_operator',
  'ecommerce_intermediary',
  'aml_obliged',
  'data_controller_verbis',
  'incentive_holder',
  'technopark_rnd',
  'exporter',
  'public_contractor',
  'free_zone',
]);
export type License = z.infer<typeof licenseSchema>;

/** The language a client reads its alerts in. German since 20260915110000. */
export const languageSchema = z.enum(['tr', 'en', 'de']);
export type Language = z.infer<typeof languageSchema>;

/**
 * The languages a summary is translated into. Turkish is the original, never a
 * translation: every translation is made from the machine's Turkish summary.
 */
export const translationLanguageSchema = z.enum(['en', 'de']);
export type TranslationLanguage = z.infer<typeof translationLanguageSchema>;
export const TRANSLATION_LANGUAGES: readonly TranslationLanguage[] = translationLanguageSchema.options;

export const SECTORS: readonly Sector[] = sectorSchema.options;
export const LICENSES: readonly License[] = licenseSchema.options;
export const LANGUAGES: readonly Language[] = languageSchema.options;

export const TOPIC_LABELS_TR: Record<Topic, string> = {
  tax: 'Vergi',
  capital_markets: 'Sermaye piyasası',
  banking: 'Bankacılık',
  data_protection: 'Kişisel verilerin korunması',
  competition: 'Rekabet',
  labour: 'İş ve sosyal güvenlik',
  intellectual_property: 'Fikri ve sınai mülkiyet',
  incentives_and_grants: 'Teşvik ve destekler',
  foreign_trade: 'Dış ticaret ve gümrük',
  energy: 'Enerji',
  insurance: 'Sigorta',
  public_procurement: 'Kamu ihale',
  aml_and_fx: 'Suç gelirleri ve döviz',
  corporate: 'Şirketler hukuku',
  procedure_and_enforcement: 'Yargılama usulü, icra ve harçlar',
  real_estate: 'Gayrimenkul, kira ve imar',
  consumer: 'Tüketici hukuku',
  health: 'Sağlık ve ilaç',
  criminal: 'Ceza hukuku',
  family_and_inheritance: 'Aile ve miras',
  administrative: 'İdare hukuku',
  it_and_telecom: 'Bilişim, e-ticaret ve telekomünikasyon',
  environment: 'Çevre ve iklim',
};

export const SECTOR_LABELS_TR: Record<Sector, string> = {
  fintech_payments: 'Ödeme ve elektronik para (fintek)',
  banking_finance: 'Bankacılık ve finansman',
  capital_markets: 'Sermaye piyasası ve portföy yönetimi',
  crypto_assets: 'Kripto varlıklar',
  insurance: 'Sigorta ve bireysel emeklilik',
  energy: 'Enerji ve doğal kaynaklar',
  telecom_it: 'Telekomünikasyon ve yazılım',
  ecommerce_retail: 'E-ticaret ve perakende',
  manufacturing: 'Sanayi ve imalat',
  construction_real_estate: 'İnşaat ve gayrimenkul',
  health_pharma: 'Sağlık, ilaç ve tıbbi cihaz',
  food_agriculture: 'Gıda ve agro',
  logistics_transport: 'Lojistik ve ulaştırma',
  tourism: 'Turizm ve konaklama',
  media_advertising: 'Medya, reklam ve eğlence',
  education: 'Eğitim',
  automotive: 'Otomotiv',
  professional_services: 'Profesyonel hizmetler ve danışmanlık',
};

export const LICENSE_LABELS_TR: Record<License, string> = {
  payment_institution: 'Ödeme kuruluşu',
  e_money_institution: 'Elektronik para kuruluşu',
  bank: 'Banka',
  financing_company: 'Finansal kiralama, faktoring veya finansman şirketi',
  investment_firm: 'Aracı kurum veya yatırım kuruluşu',
  portfolio_manager: 'Portföy yönetim şirketi',
  crypto_asset_provider: 'Kripto varlık hizmet sağlayıcı',
  listed_company: 'Halka açık şirket',
  insurer: 'Sigorta, reasürans veya emeklilik şirketi',
  insurance_intermediary: 'Sigorta acentesi veya brokeri',
  energy_licensee: 'EPDK lisans sahibi',
  telecom_operator: 'Elektronik haberleşme işletmecisi',
  ecommerce_intermediary: 'Elektronik ticaret aracı hizmet sağlayıcı',
  aml_obliged: 'MASAK yükümlüsü',
  data_controller_verbis: 'VERBİS kaydı olan veri sorumlusu',
  incentive_holder: 'Yatırım teşvik belgesi sahibi',
  technopark_rnd: 'Teknopark, Ar-Ge veya tasarım merkezi',
  exporter: 'İhracatçı',
  public_contractor: 'Kamu ihalelerine katılan',
  free_zone: 'Serbest bölge kullanıcısı',
};

/** Which regulator's rules a licence answers to. Shown next to the label. */
export const LICENSE_REGULATOR_TR: Record<License, string> = {
  payment_institution: 'TCMB',
  e_money_institution: 'TCMB',
  bank: 'BDDK',
  financing_company: 'BDDK',
  investment_firm: 'SPK',
  portfolio_manager: 'SPK',
  crypto_asset_provider: 'SPK',
  listed_company: 'SPK · KAP',
  insurer: 'SEDDK',
  insurance_intermediary: 'SEDDK',
  energy_licensee: 'EPDK',
  telecom_operator: 'BTK',
  ecommerce_intermediary: 'Ticaret Bakanlığı',
  aml_obliged: 'MASAK',
  data_controller_verbis: 'KVKK',
  incentive_holder: 'Sanayi ve Teknoloji Bakanlığı',
  technopark_rnd: 'Sanayi ve Teknoloji Bakanlığı',
  exporter: 'Ticaret Bakanlığı',
  public_contractor: 'KİK',
  free_zone: 'Ticaret Bakanlığı',
};

export const LANGUAGE_LABELS_TR: Record<Language, string> = {
  tr: 'Türkçe',
  en: 'İngilizce',
  de: 'Almanca',
};

/** English labels, used where an English-reading client sees a tag. */
export const TOPIC_LABELS_EN: Record<Topic, string> = {
  tax: 'Tax',
  capital_markets: 'Capital markets',
  banking: 'Banking',
  data_protection: 'Data protection',
  competition: 'Competition',
  labour: 'Employment and social security',
  intellectual_property: 'Intellectual property',
  incentives_and_grants: 'Incentives and grants',
  foreign_trade: 'Foreign trade and customs',
  energy: 'Energy',
  insurance: 'Insurance',
  public_procurement: 'Public procurement',
  aml_and_fx: 'AML and foreign exchange',
  corporate: 'Corporate law',
  procedure_and_enforcement: 'Civil procedure, enforcement and fees',
  real_estate: 'Real estate, lease and zoning',
  consumer: 'Consumer law',
  health: 'Healthcare and pharmaceuticals',
  criminal: 'Criminal law',
  family_and_inheritance: 'Family and inheritance',
  administrative: 'Administrative law',
  it_and_telecom: 'IT, e-commerce and telecoms',
  environment: 'Environment and climate',
};

/**
 * Parse a list of profile values, reporting the ones that are not on the list.
 *
 * Returned rather than thrown, so an import of a hundred rows can say which
 * cell in which row was wrong instead of failing on the first.
 */
export function parseProfileValues<T extends string>(
  values: readonly string[],
  allowed: readonly T[],
): { valid: T[]; invalid: string[] } {
  const valid: T[] = [];
  const invalid: string[] = [];
  for (const raw of values) {
    const value = raw.trim();
    if (value.length === 0) continue;
    if ((allowed as readonly string[]).includes(value)) {
      if (!valid.includes(value as T)) valid.push(value as T);
    } else {
      invalid.push(value);
    }
  }
  return { valid, invalid };
}
