import {
  gibListRequest,
  looksLikeGibMevzuat,
  parseGibMevzuat,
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
    indexes: [
      { url: gibListRequest('sirkuler').url, labelTr: 'Sirküler' },
      { url: gibListRequest('ozelge').url, labelTr: 'Özelgeler' },
    ],
    indexRequest: (index) => gibListRequest(index.url.includes('/ozelge/') ? 'ozelge' : 'sirkuler'),
    parse: (json, listUrl) => parseGibMevzuat(json, listUrl.includes('/ozelge/') ? 'ozelge' : 'sirkuler'),
    looksLikeIndex: looksLikeGibMevzuat,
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
];

export function announcementSpecFor(key: string): AnnouncementSourceSpec | undefined {
  return ANNOUNCEMENT_SOURCES.find((spec) => spec.key === key);
}
