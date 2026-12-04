/**
 * The closed lists a client profile and a classified document are made of, as
 * the panel shows them.
 *
 * The authority is `packages/core/src/domain/profile.ts` (and `audience.ts` for
 * topics): the classifier's prompt is built from those lists, the API validates
 * against them, and CHECK constraints in the database refuse anything else. This
 * is the panel's copy, kept because the web app does not bundle the server
 * packages - and `taxonomy.test.ts` compares it with the original, so the day a
 * value is added there and not here the build says so rather than a lawyer
 * finding an untranslated key on the screen.
 *
 * The profile is made of fixed labels on purpose (CLAUDE.md red line #6): a
 * sector and a licence describe a company's regulatory position and cannot hold a
 * name or a note. There is no free-text field to add, here or anywhere.
 */

export const TOPICS = [
  'tax',
  'capital_markets',
  'banking',
  'data_protection',
  'competition',
  'labour',
  'intellectual_property',
  'incentives_and_grants',
  'foreign_trade',
  'energy',
  'insurance',
  'public_procurement',
  'aml_and_fx',
  'corporate',
  'procedure_and_enforcement',
  'real_estate',
  'consumer',
  'health',
  'criminal',
  'family_and_inheritance',
  'administrative',
  'it_and_telecom',
  'environment',
] as const;
export type Topic = (typeof TOPICS)[number];

export const SECTORS = [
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
] as const;
export type Sector = (typeof SECTORS)[number];

export const LICENSES = [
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
] as const;
export type License = (typeof LICENSES)[number];

export const LANGUAGES = ['tr', 'en', 'de'] as const;
export type Language = (typeof LANGUAGES)[number];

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

/**
 * Licences in the order a lawyer thinks of them: by the regulator whose rules
 * attach to them. The picker draws one group per regulator, so "which of my
 * clients answer to SPK" is a glance rather than a search.
 */
export const LICENSE_GROUPS: readonly { regulatorTr: string; licenses: readonly License[] }[] = (() => {
  const groups = new Map<string, License[]>();
  for (const license of LICENSES) {
    const regulator = LICENSE_REGULATOR_TR[license];
    groups.set(regulator, [...(groups.get(regulator) ?? []), license]);
  }
  return [...groups].map(([regulatorTr, licenses]) => ({ regulatorTr, licenses }));
})();

/** A short form for a chip, where the full licence name would wrap. */
export const LICENSE_SHORT_TR: Record<License, string> = {
  payment_institution: 'Ödeme kuruluşu',
  e_money_institution: 'E-para kuruluşu',
  bank: 'Banka',
  financing_company: 'Finansman şirketi',
  investment_firm: 'Aracı kurum',
  portfolio_manager: 'Portföy yönetimi',
  crypto_asset_provider: 'Kripto hizmet sağlayıcı',
  listed_company: 'Halka açık',
  insurer: 'Sigorta şirketi',
  insurance_intermediary: 'Sigorta aracısı',
  energy_licensee: 'EPDK lisansı',
  telecom_operator: 'BTK işletmeci',
  ecommerce_intermediary: 'E-ticaret aracısı',
  aml_obliged: 'MASAK yükümlüsü',
  data_controller_verbis: 'VERBİS',
  incentive_holder: 'Teşvik belgesi',
  technopark_rnd: 'Teknopark / Ar-Ge',
  exporter: 'İhracatçı',
  public_contractor: 'Kamu ihalesi',
  free_zone: 'Serbest bölge',
};

/** A short form for a sector chip. */
export const SECTOR_SHORT_TR: Record<Sector, string> = {
  fintech_payments: 'Fintek',
  banking_finance: 'Bankacılık',
  capital_markets: 'Sermaye piyasası',
  crypto_assets: 'Kripto',
  insurance: 'Sigorta',
  energy: 'Enerji',
  telecom_it: 'Telekom ve yazılım',
  ecommerce_retail: 'E-ticaret',
  manufacturing: 'Sanayi',
  construction_real_estate: 'İnşaat',
  health_pharma: 'Sağlık',
  food_agriculture: 'Gıda',
  logistics_transport: 'Lojistik',
  tourism: 'Turizm',
  media_advertising: 'Medya',
  education: 'Eğitim',
  automotive: 'Otomotiv',
  professional_services: 'Danışmanlık',
};
