import { CATALOGUE } from '../catalogue.generated';
import { SOURCES } from '../product';
import type { Locale } from '../i18n';

/**
 * The catalogue in three languages.
 *
 * Turkish is read from the running catalogue and `product.ts`, as before. The
 * English and German names keep the Turkish short name in brackets: it is the
 * name a foreign reader will meet in the Turkish text of every document, and
 * the one their Turkish counsel uses.
 *
 * `copy.test.ts` checks every catalogued source has a name and a coverage line
 * in each language, so a source added to the catalogue cannot appear on the
 * English page in Turkish.
 */

export interface SourceText {
  coverage: string;
  note?: string;
}

export const SOURCE_NAMES: Record<Locale, Record<string, string>> = {
  tr: Object.fromEntries(CATALOGUE.map((s) => [s.key, s.nameTr])),
  en: {
    'aym-kararlar': 'Constitutional Court decisions database (AYM)',
    bddk: 'Banking Regulation and Supervision Agency (BDDK)',
    btk: 'Information and Communication Technologies Authority (BTK)',
    'danistay-kurullar': 'Council of State (Danıştay)',
    epdk: 'Energy Market Regulatory Authority (EPDK)',
    gib: 'Revenue Administration (GİB)',
    hmb: 'Ministry of Treasury and Finance',
    kap: 'Public Disclosure Platform (KAP)',
    kik: 'Public Procurement Authority (KİK)',
    kosgeb: 'KOSGEB, the SME development agency',
    kvkk: 'Personal Data Protection Authority (KVKK)',
    masak: 'Financial Crimes Investigation Board (MASAK)',
    'mevzuat-bilgi-sistemi': 'Legislation Information System (Mevzuat Bilgi Sistemi)',
    'rekabet-kurumu': 'Turkish Competition Authority',
    'resmi-gazete': 'Official Gazette (Resmî Gazete)',
    'sanayi-bakanligi': 'Ministry of Industry and Technology',
    seddk: 'Insurance and Private Pension Regulation and Supervision Agency (SEDDK)',
    sgk: 'Social Security Institution (SGK)',
    spk: 'Capital Markets Board (SPK)',
    'tbmm-teklifler': 'Grand National Assembly — bills (TBMM)',
    tcmb: 'Central Bank of the Republic of Türkiye (TCMB)',
    'ticaret-bakanligi': 'Ministry of Trade',
    'ticaret-sicil-gazetesi': 'Turkish Trade Registry Gazette',
    tuik: 'Turkish Statistical Institute (TÜİK)',
    turkpatent: 'Turkish Patent and Trademark Office (TÜRKPATENT)',
    'yargitay-hgk': 'Court of Cassation — Assembly of Civil Chambers (Yargıtay HGK)',
  },
  de: {
    'aym-kararlar': 'Entscheidungsdatenbank des Verfassungsgerichts (AYM)',
    bddk: 'Bankenregulierungs- und Aufsichtsbehörde (BDDK)',
    btk: 'Behörde für Informations- und Kommunikationstechnologien (BTK)',
    'danistay-kurullar': 'Staatsrat (Danıştay)',
    epdk: 'Regulierungsbehörde für den Energiemarkt (EPDK)',
    gib: 'Steuerverwaltung (GİB)',
    hmb: 'Ministerium für Finanzen und Schatz',
    kap: 'Offenlegungsplattform (KAP)',
    kik: 'Behörde für öffentliche Auftragsvergabe (KİK)',
    kosgeb: 'KOSGEB, die Förderagentur für KMU',
    kvkk: 'Datenschutzbehörde (KVKK)',
    masak: 'Behörde zur Ermittlung von Finanzkriminalität (MASAK)',
    'mevzuat-bilgi-sistemi': 'Rechtsinformationssystem (Mevzuat Bilgi Sistemi)',
    'rekabet-kurumu': 'Türkische Wettbewerbsbehörde',
    'resmi-gazete': 'Amtsblatt (Resmî Gazete)',
    'sanayi-bakanligi': 'Ministerium für Industrie und Technologie',
    seddk: 'Aufsichtsbehörde für Versicherungen und private Altersvorsorge (SEDDK)',
    sgk: 'Sozialversicherungsanstalt (SGK)',
    spk: 'Kapitalmarktbehörde (SPK)',
    'tbmm-teklifler': 'Große Nationalversammlung — Gesetzentwürfe (TBMM)',
    tcmb: 'Zentralbank der Republik Türkei (TCMB)',
    'ticaret-bakanligi': 'Handelsministerium',
    'ticaret-sicil-gazetesi': 'Türkisches Handelsregisterblatt',
    tuik: 'Türkisches Statistikinstitut (TÜİK)',
    turkpatent: 'Türkisches Patent- und Markenamt (TÜRKPATENT)',
    'yargitay-hgk': 'Kassationshof — Große Zivilkammer (Yargıtay HGK)',
  },
};

export const COVERAGE_TR: Record<string, SourceText> = Object.fromEntries(
  SOURCES.map((s) => [s.key, { coverage: s.coverageTr, ...(s.noteTr ? { note: s.noteTr } : {}) }]),
);

export const COVERAGE_EN: Record<string, SourceText> = {
  'resmi-gazete': { coverage: 'The daily issue and supplementary issues: laws, regulations, communiqués, board and court decisions' },
  'mevzuat-bilgi-sistemi': { coverage: 'The list of legislation updated today' },
  kvkk: { coverage: 'Principle decisions and board decisions' },
  spk: { coverage: 'The CMB Bulletin, decision by decision' },
  sgk: { coverage: 'Announcements' },
  'ticaret-bakanligi': { coverage: 'Announcements' },
  kosgeb: { coverage: 'Support and programme announcements' },
  turkpatent: { coverage: 'Announcements' },
  btk: { coverage: 'News and authority announcements' },
  tcmb: { coverage: 'Press releases: monetary policy, reserve requirements, foreign exchange rules' },
  'aym-kararlar': { coverage: 'Norm review decisions' },
  masak: { coverage: 'Announcements' },
  hmb: { coverage: 'Press and ministry announcements' },
  kik: { coverage: 'Authority announcements' },
  gib: { coverage: 'Circulars, private rulings and drafts open for comment' },
  bddk: { coverage: 'Board decisions not published in the Official Gazette, licensing actions, drafts, regulatory announcements' },
  tuik: { coverage: 'Press bulletins — including the CPI that sets the rent increase cap' },
  epdk: { coverage: 'Announcements' },
  'sanayi-bakanligi': { coverage: 'Announcements (attachments excluded)' },
  'yargitay-hgk': { coverage: 'Decisions of the Assembly of Civil Chambers (decisions unifying case law come through the Official Gazette)' },
  'danistay-kurullar': { coverage: 'Decisions of the Plenary Chambers for Administrative and Tax Cases' },
  'tbmm-teklifler': { coverage: 'Group bills and bills past committee — before they become law' },
  'rekabet-kurumu': {
    coverage: 'Its notices published in the Official Gazette',
    note: 'The authority’s website is closed to automated access; we are corresponding with it for permission.',
  },
  seddk: {
    coverage: 'Its notices published in the Official Gazette',
    note: 'The authority’s website is open to search engines only; its written permission is pending.',
  },
  kap: {
    coverage: 'Material event disclosures',
    note: 'KAP disclosures are available only under a data distribution agreement; that process is still to be started.',
  },
  'ticaret-sicil-gazetesi': {
    coverage: 'Company notices',
    note: 'The notices contain personal data and sit behind a membership; a separate product decision is pending.',
  },
};

export const COVERAGE_DE: Record<string, SourceText> = {
  'resmi-gazete': { coverage: 'Tagesausgabe und Sonderausgaben: Gesetze, Verordnungen, Mitteilungen, Behörden- und Gerichtsentscheidungen' },
  'mevzuat-bilgi-sistemi': { coverage: 'Die Liste der heute aktualisierten Rechtsvorschriften' },
  kvkk: { coverage: 'Grundsatzentscheidungen und Beschlüsse des Datenschutzrats' },
  spk: { coverage: 'Das SPK-Bulletin, Beschluss für Beschluss' },
  sgk: { coverage: 'Bekanntmachungen' },
  'ticaret-bakanligi': { coverage: 'Bekanntmachungen' },
  kosgeb: { coverage: 'Förder- und Programmbekanntmachungen' },
  turkpatent: { coverage: 'Bekanntmachungen' },
  btk: { coverage: 'Nachrichten und Bekanntmachungen der Behörde' },
  tcmb: { coverage: 'Pressemitteilungen: Geldpolitik, Mindestreserven, Devisenvorschriften' },
  'aym-kararlar': { coverage: 'Entscheidungen der Normenkontrolle' },
  masak: { coverage: 'Bekanntmachungen' },
  hmb: { coverage: 'Presse- und Ministeriumsmitteilungen' },
  kik: { coverage: 'Bekanntmachungen der Behörde' },
  gib: { coverage: 'Rundschreiben, verbindliche Auskünfte und zur Stellungnahme veröffentlichte Entwürfe' },
  bddk: { coverage: 'Nicht im Amtsblatt veröffentlichte Beschlüsse, Lizenzierungen, Entwürfe, Regulierungsmitteilungen' },
  tuik: { coverage: 'Pressemitteilungen — einschließlich des VPI, der die Obergrenze für Mieterhöhungen bestimmt' },
  epdk: { coverage: 'Bekanntmachungen' },
  'sanayi-bakanligi': { coverage: 'Bekanntmachungen (ohne Anhänge)' },
  'yargitay-hgk': { coverage: 'Entscheidungen der Großen Zivilkammer (Entscheidungen zur Vereinheitlichung der Rechtsprechung kommen über das Amtsblatt)' },
  'danistay-kurullar': { coverage: 'Entscheidungen der Plenarkammern für Verwaltungs- und Steuersachen' },
  'tbmm-teklifler': { coverage: 'Fraktionsentwürfe und Gesetzentwürfe nach dem Ausschuss — bevor sie Gesetz werden' },
  'rekabet-kurumu': {
    coverage: 'Ihre im Amtsblatt veröffentlichten Bekanntmachungen',
    note: 'Die Website der Behörde ist für automatisierten Zugriff gesperrt; wir stehen wegen einer Genehmigung mit ihr in Kontakt.',
  },
  seddk: {
    coverage: 'Ihre im Amtsblatt veröffentlichten Bekanntmachungen',
    note: 'Die Website der Behörde ist nur für Suchmaschinen geöffnet; eine schriftliche Genehmigung steht aus.',
  },
  kap: {
    coverage: 'Ad-hoc-Mitteilungen',
    note: 'KAP-Mitteilungen sind nur mit einem Datenvertriebsvertrag erhältlich; das Verfahren wird noch eingeleitet.',
  },
  'ticaret-sicil-gazetesi': {
    coverage: 'Unternehmensbekanntmachungen',
    note: 'Die Bekanntmachungen enthalten personenbezogene Daten und erfordern eine Mitgliedschaft; eine gesonderte Produktentscheidung steht aus.',
  },
};
