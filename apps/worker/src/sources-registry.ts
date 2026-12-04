import {
  DANISTAY_API_HEADERS,
  DANISTAY_LIST_URL,
  TBMM_API_HEADERS,
  YARGITAY_API_HEADERS,
  YARGITAY_LIST_URL,
  courtDecisionGuard,
  danistayListRequestBody,
  looksLikeDanistayList,
  looksLikeTbmmTeklifler,
  looksLikeYargitayList,
  parseDanistayList,
  parseTbmmTeklifler,
  parseYargitayList,
  readDanistayDecision,
  readYargitayDecision,
  tbmmListUrl,
  yargitayIdFromUrl,
  yargitayListRequestBody,
  looksLikeSanayiDuyurular,
  parseSanayiDuyurular,
  sanayiPersonalDataReason,
  SANAYI_API_HEADERS,
  SANAYI_DUYURULAR_URL,
  containsTurkishNationalId,
  looksLikeCesitliIlanlar,
  parseCesitliIlanlar,
  looksLikeBddkDuyuruListe,
  looksLikeBddkMevzuatListe,
  parseBddkDuyuruListe,
  parseBddkMevzuatListe,
  looksLikeEpdkDuyurular,
  parseEpdkDuyurular,
  looksLikeTuikLatest,
  parseTuikLatest,
  readTuikPress,
  tuikPressApiUrl,
  TUIK_API_HEADERS,
  TUIK_LATEST_URL,
  gibListRequest,
  gibDraftsRequest,
  looksLikeGibMevzuat,
  looksLikeGibTaslaklar,
  parseGibMevzuat,
  parseGibTaslaklar,
  KIK_LIST_URL,
  looksLikeKikDuyurular,
  parseKikDuyurular,
  hmbPortalListUrl,
  looksLikeHmbPortalPosts,
  parseHmbPortalPosts,
  AYM_API,
  aymDetailRequestBody,
  aymIdFromUrl,
  aymListRequestBody,
  looksLikeAymList,
  parseAymList,
  readAymDecision,
  looksLikeBtkHaberler,
  looksLikeKosgebDuyurular,
  looksLikeTicaretDuyurular,
  looksLikeTurkpatentDuyurular,
  looksLikeKvkkKararlar,
  looksLikeSgkDuyurular,
  looksLikeSpkBulten,
  looksLikeSpkBultenler,
  looksLikeTcmbBasin,
  parseBtkHaberler,
  parseKosgebDuyurular,
  parseKvkkKararlar,
  parseSgkDuyurular,
  parseSpkBultenler,
  parseTcmbBasin,
  parseTicaretDuyurular,
  ticaretDuyuruPublishedAt,
  parseTurkpatentDuyurular,
  splitSpkBulten,
} from '@mr/sources';
import type { AnnouncementSourceSpec } from './announcements.js';

/**
 * The institutions that publish an announcement list we can read.
 *
 * One entry per source, and the entry is the whole adapter: the generic pass
 * supplies politeness, conditional checking, deduplication, classification,
 * summarisation and fan-out, so what is left here is genuinely just "where, and
 * how do I read it".
 *
 * A source that is in this table but `paused` in the catalogue still does not
 * run - the scheduler never queues it. Un-pausing is deliberately the last line
 * of the commit that adds its parser and its fixture, so a half-built adapter
 * cannot start talking to an institution on its own.
 */
export const ANNOUNCEMENT_SOURCES: readonly AnnouncementSourceSpec[] = [
  {
    key: 'kvkk',
    nameTr: 'Kişisel Verileri Koruma Kurumu',
    // Two lists, and a firm needs both. `İlke Kararları` bind every data
    // controller in the country - they are the ones that change what a client
    // must do. `Kurul Kararları` are decided on individual complaints and matter
    // when a client's own situation matches one. Reading only the first would
    // miss the enforcement pattern; only the second, the rules.
    indexes: [
      { url: 'https://www.kvkk.gov.tr/Icerik/7201/ilke-kararlari', labelTr: 'İlke Kararları' },
      { url: 'https://www.kvkk.gov.tr/Icerik/5419/kurul-kararlari', labelTr: 'Kurul Kararları' },
    ],
    parse: parseKvkkKararlar,
    looksLikeIndex: looksLikeKvkkKararlar,
  },
  {
    key: 'spk',
    nameTr: 'Sermaye Piyasası Kurulu',
    // The Board does not publish decisions one at a time: it meets, and
    // everything it decided appears together in a numbered bulletin as one PDF.
    // So one item here is a week of decisions, and the summary has to read like
    // one - which is why this source gets the bulletin list rather than the
    // announcements page, where only press notices live.
    indexes: [
      {
        url: 'https://spk.gov.tr/spk-bultenleri/2026-yili-spk-bultenleri',
        labelTr: 'SPK Bülteni',
      },
    ],
    parse: parseSpkBultenler,
    looksLikeIndex: looksLikeSpkBultenler,
    // One bulletin is a week of unrelated decisions, and summarising it whole
    // failed its citation check for the right reason: no sentence of a
    // collection supports a claim about the collection. Cut along the seams the
    // institution itself put in - its lettered sections - each becomes its own
    // document with its own summary.
    split: (bodyText) =>
      looksLikeSpkBulten(bodyText)
        ? splitSpkBulten(bodyText).map((section) => ({
            key: section.letter,
            titleSuffixTr: `${section.letter}. ${section.headingTr}`,
            text: section.text,
          }))
        : [],
  },
  {
    key: 'sgk',
    nameTr: 'Sosyal Güvenlik Kurumu',
    indexes: [{ url: 'https://sgk.gov.tr/duyuru', labelTr: 'Duyurular' }],
    parse: parseSgkDuyurular,
    looksLikeIndex: looksLikeSgkDuyurular,
  },
  {
    key: 'ticaret-bakanligi',
    nameTr: 'Ticaret Bakanlığı',
    // The busiest of the four in practice: customs system outages, changes to
    // the list of countries issuing electronic movement certificates, free
    // trade agreement consultations. These stop a shipment the same afternoon.
    indexes: [{ url: 'https://ticaret.gov.tr/duyurular', labelTr: 'Duyurular' }],
    parse: parseTicaretDuyurular,
    looksLikeIndex: looksLikeTicaretDuyurular,
    // The list prints no dates; the announcement's own page does.
    detailPublishedAt: ticaretDuyuruPublishedAt,
  },
  {
    key: 'kosgeb',
    nameTr: 'KOSGEB',
    indexes: [
      { url: 'https://kosgeb.gov.tr/site/tr/genel/liste/2/duyurular', labelTr: 'Duyurular' },
    ],
    parse: parseKosgebDuyurular,
    looksLikeIndex: looksLikeKosgebDuyurular,
  },
  {
    key: 'turkpatent',
    nameTr: 'Türk Patent ve Marka Kurumu',
    // Its homepage is a JavaScript shell, which had it filed as needing a
    // browser; the list is server-rendered React. Worth remembering the next
    // time a homepage looks hopeless.
    indexes: [{ url: 'https://www.turkpatent.gov.tr/duyurular', labelTr: 'Duyurular' }],
    parse: parseTurkpatentDuyurular,
    looksLikeIndex: looksLikeTurkpatentDuyurular,
  },
  {
    key: 'aym-kararlar',
    nameTr: 'Anayasa Mahkemesi',
    // Norm review: the decisions that strike down or uphold a provision of a law.
    // When the Court annuls an article, every contract and every client position
    // built on it changes the day the annulment takes effect.
    //
    // On the structured channel, and the reason is worth keeping. The decision
    // pages are an application shell, and the browser was pointed at them first
    // - which is how it was found that the app reads everything from one public
    // endpoint that answers a plain POST, and that loading a single decision the
    // app fired ten calls in a few seconds and got `429 Too Many Requests`. The
    // browser would have had us throttled by the Constitutional Court's database
    // on the first page. One request at a time, five seconds apart, does not.
    indexes: [{ url: AYM_API, labelTr: 'Norm Denetimi Kararları' }],
    indexRequest: () => ({
      url: AYM_API,
      method: 'POST',
      body: aymListRequestBody('NormDenetimi'),
      contentType: 'application/json',
    }),
    parse: (json) => parseAymList(json, 'NormDenetimi'),
    looksLikeIndex: looksLikeAymList,
    itemRequest: (item) => {
      const id = aymIdFromUrl(item.url);
      return id
        ? {
            url: AYM_API,
            method: 'POST',
            body: aymDetailRequestBody(id, 'NormDenetimi'),
            contentType: 'application/json',
          }
        : null;
    },
    readItem: (body) => readAymDecision(new TextDecoder('utf-8').decode(body)),
  },
  {
    key: 'masak',
    nameTr: 'Mali Suçları Araştırma Kurulu',
    // AML and counter-terrorist-financing guidance, the annual administrative
    // penalty amounts, and the typologies a bank's compliance team is expected
    // to know. A firm advising any obliged party - banks, payment institutions,
    // exchanges, notaries, lawyers themselves - reads this or answers for it.
    //
    // Filed under the browser channel: every page is a 78-character shell.
    // Rendering it showed the application reads its lists from a public JSON
    // endpoint that answers a plain GET, and each post arrives with its full
    // body - so one request per pass reads the whole list, where a browser would
    // have spent a render plus a request per item.
    indexes: [
      {
        url: hmbPortalListUrl('https://masak.hmb.gov.tr', 'duyurular'),
        labelTr: 'Duyurular',
      },
    ],
    parse: parseHmbPortalPosts,
    looksLikeIndex: looksLikeHmbPortalPosts,
  },
  {
    key: 'hmb',
    nameTr: 'Hazine ve Maliye Bakanlığı',
    // The same portal software as MASAK, on its own host. Press notices carry
    // the borrowing strategy and the auction calendar; ministry notices carry
    // the rest. Many press notices are a single line and a PDF - the pass
    // follows the one attachment and reads that.
    indexes: [
      {
        url: hmbPortalListUrl('https://www.hmb.gov.tr', 'basin-duyurulari'),
        labelTr: 'Basın Duyuruları',
      },
      {
        url: hmbPortalListUrl('https://www.hmb.gov.tr', 'bakanlik-duyurulari'),
        labelTr: 'Bakanlık Duyuruları',
      },
    ],
    parse: parseHmbPortalPosts,
    looksLikeIndex: looksLikeHmbPortalPosts,
  },
  {
    key: 'kik',
    nameTr: 'Kamu İhale Kurumu',
    // Communiqué changes, EKAP rule changes and stakeholder consultations on
    // procurement rules - a firm advising anyone who bids on public contracts
    // needs these the week they appear.
    //
    // Filed under the browser channel because /TumDuyurular.aspx has no list in
    // its HTML. The page's own script fetches it from DuyuruDataGetir.ashx, which
    // answers a plain GET, so no browser. The detail pages are server-rendered
    // WebForms, which is what exposed the extractor deleting whole pages along
    // with their <form>.
    indexes: [{ url: KIK_LIST_URL, labelTr: 'Duyurular' }],
    parse: (json) => parseKikDuyurular(json),
    looksLikeIndex: looksLikeKikDuyurular,
  },
  {
    key: 'gib',
    nameTr: 'Gelir İdaresi Başkanlığı',
    // Circulars and private rulings, which is the part of GİB a tax practice
    // actually works from. Circulars are the administration's reading of the law
    // and where a deadline extension first appears; they are never in the Resmî
    // Gazete, so this is the only place we can see them. Rulings are published
    // anonymised and are the best evidence of how a tax office will treat the
    // same facts.
    //
    // Filed under the browser channel: the portal is a Next.js application with
    // no announcement list and no /duyurular. Its legislation search page reads
    // from a POST endpoint that answers a plain request, and each item carries
    // its full text - one request per list, none per item.
    //
    // And the drafts open for comment (2026-09-14): a tax change before it is
    // made, with the date by which a firm can still answer it.
    indexes: [
      { url: gibListRequest('sirkuler').url, labelTr: 'Sirküler' },
      { url: gibListRequest('ozelge').url, labelTr: 'Özelgeler' },
      { url: gibDraftsRequest().url, labelTr: 'Görüşe açılan taslaklar' },
    ],
    indexRequest: (index) =>
      index.url.includes('/taslak/')
        ? gibDraftsRequest()
        : gibListRequest(index.url.includes('/ozelge/') ? 'ozelge' : 'sirkuler'),
    parse: (json, listUrl) =>
      listUrl.includes('/taslak/')
        ? parseGibTaslaklar(json)
        : parseGibMevzuat(json, listUrl.includes('/ozelge/') ? 'ozelge' : 'sirkuler'),
    // Drafts have no page link, so their answer has its own shape.
    looksLikeIndex: (json) => looksLikeGibMevzuat(json) || looksLikeGibTaslaklar(json),
  },
  {
    key: 'bddk',
    nameTr: 'Bankacılık Düzenleme ve Denetleme Kurumu',
    // Filed as "connection failed" for a week; the failure was a DNS record -
    // `bddk.org.tr` does not resolve, `www.bddk.org.tr` serves everything.
    //
    // Two of these lists exist nowhere else we read. Board decisions that are
    // never published in the Resmî Gazete, which the Gazette pass cannot see by
    // definition; and licences granted and revoked, which a finance practice
    // otherwise hears about from a client. Drafts and regulatory announcements
    // complete the picture.
    indexes: [
      { url: 'https://www.bddk.org.tr/Mevzuat/Liste/56', labelTr: 'Resmî Gazete’de yayımlanmayan kurul kararları' },
      { url: 'https://www.bddk.org.tr/Duyuru/Liste/48', labelTr: 'Kuruluş duyuruları' },
      { url: 'https://www.bddk.org.tr/Mevzuat/Liste/58', labelTr: 'Düzenleme taslakları' },
      { url: 'https://www.bddk.org.tr/Duyuru/Liste/40', labelTr: 'Mevzuat duyuruları' },
    ],
    parse: (html, listUrl) =>
      listUrl.includes('/Mevzuat/') ? parseBddkMevzuatListe(html, listUrl) : parseBddkDuyuruListe(html, listUrl),
    looksLikeIndex: (html) => looksLikeBddkMevzuatListe(html) || looksLikeBddkDuyuruListe(html),
  },
  {
    key: 'tuik',
    nameTr: 'Türkiye İstatistik Kurumu',
    // Press releases from the data portal's own API. Filed for a year as "needs
    // an account" - that was the SDMX statistics service; the releases need no
    // login, only the portal's own X-Requested-With header. robots.txt on this
    // host allows every agent by name.
    //
    // The CPI release is the reason: rent increases on renewal are capped at the
    // twelve-month average (TBK m.344), and the release states it in a sentence.
    indexes: [{ url: TUIK_LATEST_URL, labelTr: 'Haber bültenleri' }],
    indexRequest: () => ({ url: TUIK_LATEST_URL, method: 'GET', headers: TUIK_API_HEADERS }),
    parse: (json) => parseTuikLatest(json),
    looksLikeIndex: looksLikeTuikLatest,
    itemRequest: (item) => {
      const url = tuikPressApiUrl(item.url);
      return url ? { url, method: 'GET', headers: TUIK_API_HEADERS } : null;
    },
    readItem: (body) => readTuikPress(new TextDecoder('utf-8').decode(body)),
  },
  {
    key: 'epdk',
    nameTr: 'Enerji Piyasası Düzenleme Kurumu',
    // The announcement list is server-rendered; it looked empty only because its
    // links use single quotes. The page loads reCAPTCHA for its keyword search
    // and that search is not used - neither is the token-free endpoint beside
    // it, since calling an unguarded twin of a guarded endpoint is what the
    // guard exists to stop.
    indexes: [{ url: 'https://www.epdk.gov.tr/Detay/Icerik/4-0-1/duyurular', labelTr: 'Duyurular' }],
    parse: parseEpdkDuyurular,
    looksLikeIndex: looksLikeEpdkDuyurular,
  },
  {
    key: 'sanayi-bakanligi',
    nameTr: 'Sanayi ve Teknoloji Bakanlığı',
    // The ministry's site is behind an F5 WAF that turns us away, and we make no
    // request there - not for pages, not for annexes. The list comes from the
    // API the site itself is drawn from, and that answer carries each
    // announcement's body in full: OSB land allocation calls, zoning plan
    // approvals, the metrology notices. Nothing else is asked for, and the spec
    // says so, so that no parser change can turn into a request to www.
    indexes: [{ url: SANAYI_DUYURULAR_URL, labelTr: 'Duyurular (api.sanayi.gov.tr)' }],
    indexRequest: () => ({ url: SANAYI_DUYURULAR_URL, method: 'GET', headers: SANAYI_API_HEADERS }),
    parse: (json) => parseSanayiDuyurular(json),
    looksLikeIndex: looksLikeSanayiDuyurular,
    fetchItems: false,
    // Provincial registry notices are dropped by the parser; this is the check
    // behind it, for one that arrives under the ministry's own name.
    guardText: sanayiPersonalDataReason,
  },
  {
    key: 'tcmb',
    nameTr: 'Türkiye Cumhuriyet Merkez Bankası',
    // The first source on the browser channel, and it earned it: the page the
    // server sends is a menu, the press list is built by script, and there is no
    // feed, sitemap or JSON endpoint behind it. Measured twice - structurally,
    // then rendered - before reaching for a browser.
    //
    // Worth the cost. The policy rate decision, reserve requirement changes and
    // the FX rules a company treasury runs on are all announced here.
    channel: 'browser',
    // What proves the list arrived. Waiting for the network to go quiet answers
    // a different question and gets it wrong in both directions: a page with a
    // polling widget never goes quiet, and one that failed to load its list goes
    // quiet immediately.
    browserWait: { selector: '.block-collection-box', settleMs: 1_200 },
    indexes: [
      {
        url: 'https://www.tcmb.gov.tr/wps/wcm/connect/TR/TCMB+TR/Main+Menu/Duyurular/Basin',
        labelTr: 'Basın Duyuruları',
      },
    ],
    parse: parseTcmbBasin,
    looksLikeIndex: looksLikeTcmbBasin,
  },
  {
    key: 'btk',
    nameTr: 'Bilgi Teknolojileri ve İletişim Kurumu',
    // The thinnest in signal, included anyway. Most of what BTK posts here is
    // institutional and the classifier drops it; the regulator of every
    // telecoms operator in the country also announces regulatory moves on this
    // page, and watching it costs almost nothing - items are deduplicated by
    // URL before any request, and a summary is paid for once, globally.
    indexes: [{ url: 'https://btk.gov.tr/haberler', labelTr: 'Haberler' }],
    parse: parseBtkHaberler,
    looksLikeIndex: looksLikeBtkHaberler,
  },
  {
    key: 'yargitay-hgk',
    nameTr: 'Yargıtay Hukuk Genel Kurulu',
    // The decisions practitioners cite as settled law: a General Assembly
    // resolving a first-instance court's resistance to a chamber. The
    // İçtihadı Birleştirme decisions arrive through the Resmî Gazete.
    //
    // Structured: the search page's own JSON calls, measured 2026-09-14 (see
    // packages/sources/src/yargitay). Procedural decisions - "the file is sent
    // to the 3rd Chamber" - are recorded and linked, never summarised.
    indexes: [{ url: YARGITAY_LIST_URL, labelTr: 'Hukuk Genel Kurulu Kararları' }],
    indexRequest: () => ({
      url: YARGITAY_LIST_URL,
      method: 'POST',
      body: yargitayListRequestBody('Hukuk Genel Kurulu'),
      contentType: 'application/json; charset=UTF-8',
      headers: YARGITAY_API_HEADERS,
    }),
    parse: (json) => parseYargitayList(json, 'Hukuk Genel Kurulu'),
    looksLikeIndex: looksLikeYargitayList,
    itemRequest: (item) =>
      yargitayIdFromUrl(item.url) ? { url: item.url, method: 'GET', headers: YARGITAY_API_HEADERS } : null,
    readItem: (body) => readYargitayDecision(new TextDecoder('utf-8').decode(body)),
    guardText: courtDecisionGuard,
    transcribeScans: false,
    horizonDays: 150,
  },
  {
    key: 'danistay-kurullar',
    nameTr: 'Danıştay',
    // The İdare and Vergi Dava Daireleri Kurulu: administrative and tax law
    // settled between the chambers, and regulations annulled outright. A
    // regulation provision the İDDK strikes out stops binding everyone it
    // covered, which is exactly the kind of change a firm is paid to notice.
    //
    // Same platform as Yargıtay's. Danıştay prints each party's UETS
    // e-notification code; the reader removes them before anything is stored.
    indexes: [
      { url: `${DANISTAY_LIST_URL}#iddk`, labelTr: 'İdare Dava Daireleri Kurulu' },
      { url: `${DANISTAY_LIST_URL}#vddk`, labelTr: 'Vergi Dava Daireleri Kurulu' },
    ],
    // The fragment rides along: fetch never sends one, and it keeps the two
    // boards' lists apart in index_fingerprints, which is keyed by this URL.
    indexRequest: (index) => ({
      url: index.url,
      method: 'POST',
      body: danistayListRequestBody(index.url.endsWith('#vddk') ? 'Vergi Dava Daireleri Kurulu' : 'İdare Dava Daireleri Kurulu'),
      contentType: 'application/json; charset=UTF-8',
      headers: DANISTAY_API_HEADERS,
    }),
    // Both boards answer at the same address, so the index's fragment says which
    // board a list is; the parser keeps only that board's rows.
    parse: (json, baseUrl) =>
      parseDanistayList(json, baseUrl.endsWith('#vddk') ? 'Vergi Dava Daireleri Kurulu' : 'İdare Dava Daireleri Kurulu'),
    looksLikeIndex: looksLikeDanistayList,
    itemRequest: (item) => ({ url: item.url, method: 'GET' }),
    readItem: (body) => readDanistayDecision(new TextDecoder('utf-8').decode(body)),
    guardText: courtDecisionGuard,
    transcribeScans: false,
    horizonDays: 365,
  },
  {
    key: 'tbmm-teklifler',
    nameTr: 'TBMM Kanun Teklifleri',
    // A law before it is law. Bills a party group submits - twenty signatures or
    // more - and anything past committee; single-member bills rarely reach the
    // floor, and a firm told about each of them would stop reading within a
    // week. Enacted bills are left to the Resmî Gazete.
    //
    // Structured: the results table's own data endpoint answers a plain GET
    // (measured 2026-09-14). The bill text is a PDF on cdn.tbmm.gov.tr.
    indexes: [{ url: tbmmListUrl(), labelTr: 'Kanun Teklifleri' }],
    indexRequest: (index) => ({ url: index.url, method: 'GET', headers: TBMM_API_HEADERS }),
    parse: (json) => parseTbmmTeklifler(json),
    looksLikeIndex: looksLikeTbmmTeklifler,
  },
];

export function announcementSpecFor(key: string): AnnouncementSourceSpec | undefined {
  return ANNOUNCEMENT_SOURCES.find((spec) => spec.key === key);
}

/**
 * One day's "Çeşitli İlânlar", read for Rekabet Kurumu and SEDDK.
 *
 * Built per day because the index's address is the day's: the Gazette pass
 * hands it over when it reads the fihrist. Attributed to the Resmî Gazete,
 * because that is where these notices were published - and every firm follows
 * the Gazette, so no subscription has to exist for sources that are paused.
 *
 * The two switches are the point of this spec. Registry-like notices can name
 * private individuals, so a text carrying a national identity number is never
 * sent to a model, and a scanned notice is never transcribed - a picture cannot
 * be checked for personal data before a model has read it.
 */
export function gazetteNoticesSpec(indexUrl: string): AnnouncementSourceSpec {
  return {
    key: 'resmi-gazete',
    nameTr: 'Resmî Gazete',
    indexes: [{ url: indexUrl, labelTr: 'Çeşitli İlânlar (Rekabet Kurumu, SEDDK)' }],
    parse: (html, baseUrl) => parseCesitliIlanlar(html, baseUrl),
    looksLikeIndex: looksLikeCesitliIlanlar,
    // The Gazette's notice pages are windows-1254, like its items.
    charset: 'windows-1254',
    guardText: (text) =>
      containsTurkishNationalId(text)
        ? 'Kişisel veri (T.C. kimlik numarası) içeriyor — modele gönderilmedi, bağlantı verildi'
        : null,
    transcribeScans: false,
  };
}
