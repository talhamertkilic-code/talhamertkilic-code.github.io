import { LIVE_SOURCE_COUNT, TRIAL } from '../product';
import { COVERAGE_EN, SOURCE_NAMES } from './sources';
import type { SiteCopy } from './tr';
import { COOKIE_COPY } from './cookies';

/**
 * The public site in English.
 *
 * Typed as `SiteCopy`, so a key the Turkish dictionary has and this one lacks
 * is a compile error rather than a Turkish sentence on an English page.
 *
 * Two things are deliberately not translated. Institution names keep their
 * Turkish short form in brackets - `Resmî Gazete`, `KVKK` - because that is
 * what the reader meets in the document itself and what their Turkish counsel
 * says on the phone. And the legal texts stay Turkish: they are binding in
 * Turkish, and the footer says so rather than implying an English version.
 */

export const en: SiteCopy = {
  meta: {
    title: 'Mevzudar — Turkish Legislation, Read Every Day',
    // Under 160 characters, or a result shows half a sentence. The long version
    // of this line lives in the hero, where there is room for it.
    description:
      'Turkish legislation monitoring: we read the Resmî Gazete and the regulators daily, summarise each change for lawyers, and write to clients once you approve.',
    ogDescription: 'Finds the change before you go looking, summarises it, and reaches your client with your approval.',
    ogLocale: 'en_GB',
  },

  nav: {
    home: 'Mevzudar home',
    menu: 'Main menu',
    openMenu: 'Open menu',
    links: [
      { id: 'nasil', label: 'How it works' },
      { id: 'ozellikler', label: 'Every day' },
      { id: 'kaynaklar', label: 'Sources' },
      { id: 'stiller', label: 'Summary styles' },
      { id: 'guven', label: 'Security' },
      { id: 'fiyat', label: 'Pricing' },
    ],
    signIn: 'Sign in',
    ctaShort: 'Try it free',
    ctaLong: (days: number) => `Try ${days} days free`,
    language: 'Language',
  },

  hero: {
    marker: 'Turkish Legislation Platform',
    line1: ['The law', 'changed.'],
    line2: ['Let your client', 'hear it'],
    accent: 'from you',
    tail: '.',
    lede: (sources: number) =>
      `From the Resmî Gazete to the plenary decisions of the Court of Cassation and the Council of State and the bills before the Assembly, we read ${sources} sources — each at the hour it publishes. Anything touching a law you follow is flagged separately, summarised in eight different forms, sorted by which of your clients it concerns, and {only after you have approved it} sent from your firm’s own email account.`,
    cta: (days: number) => `Try ${days} days free`,
    secondary: 'See how it works',
    points: ['No card details', 'Nothing to set up', 'Leave whenever you like'],
  },

  document: {
    source: 'Resmî Gazete',
    ref: 'RG 33364 · 04.09.2026',
    type: 'REGULATION',
    title: 'Amendment to the Regulation on Payment Services and Electronic Money Issuance',
    stages: [
      { label: 'Fetched', meta: '169 ms · 200' },
      { label: 'Classified', meta: 'investor · tax' },
      { label: 'Summarised', meta: 'flash bulletin · citations verified' },
      { label: 'Awaiting approval', meta: 'with the lawyer' },
    ],
    style: 'Flash Bulletin',
    words: '62 words',
    summary:
      'Remote identity verification now requires {liveness detection}. Payment and e-money institutions have until [01.01.2027]. Existing contracts need not be renewed; new customer onboarding flows must be updated.',
    targeted: 'Targeted:',
    audience: '4 investor clients',
    notAudience: 'entrepreneur',
    approve: 'Approve and send',
    approveNote: 'No email leaves without approval',
  },

  stakes: {
    eyebrow: 'Why it matters',
    title: 'You miss a change by *failing to sort*,| not by failing to read.',
    lede: 'The problem is not that information is scarce but that there is too much of it. Hundreds of pages are published every working day, and picking out the three lines that concern your client is not work anybody wants to do before breakfast.',
    costs: [
      {
        title: 'Your client hears it from your competitor',
        body: 'The bill for a missed change is not paid in court. It is paid in a meeting: “Why didn’t you tell us about this?”',
      },
      {
        title: 'The compliance clock starts quietly',
        body: 'A transition period begins running on the day of publication. By the time anyone notices, half of it has gone.',
      },
      {
        title: 'Reading is a cost of its own',
        body: 'The Resmî Gazete appears every working day and most of it does not concern you. The work is separating the part that does.',
      },
    ],
  },

  how: {
    eyebrow: 'How it works',
    title: 'Four steps. The last one is *yours*.',
    lede: 'Not an end-to-end automatic system — deliberately. The machine finds, sorts and writes; the lawyer signs.',
    steps: [
      {
        title: 'We read politely',
        body: 'We learn when a source publishes and crawl only in that window. One request at a time per domain, at least five seconds apart. If an institution says slow down, we slow down.',
        detail: 'robots.txt respected · every request logged',
      },
      {
        title: 'We sort',
        body: 'Every incoming document is classified: whom it concerns, which subject, how urgent, whether it touches a law you follow. The parts that concern nobody — tender notices, staffing announcements — are dropped before a model ever sees them.',
        detail: 'your watch list · investor / entrepreneur split',
      },
      {
        title: 'We summarise',
        body: 'In eight different forms. Every quotation in a summary is checked against the source text; a summary that fails verification never reaches production.',
        detail: 'citation check mandatory',
      },
      {
        title: 'You approve',
        body: 'The draft reaches you together with its recipient list. Your approval covers both the text and the list — if the list changes afterwards, sending stops by itself.',
        detail: 'no email leaves without approval',
      },
    ],
  },

  workday: {
    eyebrow: 'Every day',
    title: 'It reads, sifts and drafts for you.| *The signature stays yours.*',
    lede: 'Mevzudar is not an archive. It is a desk you open each morning: on your own it sifts your agenda, and with a firm behind you it brings the client bulletin ready for approval.',
    desks: {
      solo: {
        eyebrow: 'On your own',
        title: 'A *sifted* agenda, every morning.',
        lede: 'What changed, which of it concerns you, which date is coming up — you know before you start reading. The piece for your own website comes out of the text you approved.',
        plans: 'In Solo, Büro and Partner',
      },
      buro: {
        eyebrow: 'With your firm',
        title: 'The client bulletin is not a task. It is *an approval*.',
        lede: 'To the right client, from your firm’s own address, with your approval. The team prepares it, the lawyer signs it, and the system remembers the rest.',
        plans: 'In Büro and Partner',
      },
    },
  },

  sources: {
    eyebrow: 'Sources',
    title: (live: number) => `Regular data from ${live} institutions.~*Each at its own hour.*`,
    summary: (live: number) =>
      `Turkish legislation monitoring for law firms: ${live} institutions, from the Resmî Gazete to Court of Cassation and Council of State rulings.`,
    lede: (live: number, viaGazette: number) =>
      `We read ${live} sources, the Resmî Gazete among them, at the hours the institution publishes. A further ${viaGazette} we follow through their notices in the Resmî Gazete. The ones we cannot read yet are listed below with the reason.`,
    note: 'We look outside the window too — institutions sometimes publish at an unexpected hour — but we send no request between 00:00 and 06:00. One request at a time per domain, at least five seconds apart; we respect [robots.txt] and log every request.',
    live: 'Read directly',
    catalogue: (date: string) => `catalogue: ${date}`,
    viaGazette: 'Followed through the Resmî Gazete',
    pending: 'Not read yet',
    gazetteExtra: 'supplementary issues from their own indexes; an issue left unfinished is completed within seven days',
    offWindowSummary: (fastest: string, slowest: string, gazette: string | null) =>
      `Outside the window, checks run from ${fastest} to ${slowest} depending on the source` +
      (gazette ? `; the Resmî Gazete is checked ${gazette} (00:00–06:00 excepted).` : '.'),
    names: SOURCE_NAMES.en,
    coverage: COVERAGE_EN,
  },

  schedule: {
    everyDay: 'Every day',
    weekdays: 'Weekdays',
    dayShort: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'],
    and: ' and ',
    rhythm: (minutes: number) => {
      if (minutes < 60) return `every ${minutes} minutes`;
      const hours = minutes / 60;
      return hours === 1 ? 'hourly' : `every ${hours} hours`;
    },
    offWindow: (rhythm: string) => `Outside the window, checked ${rhythm} (00:00–06:00 excepted)`,
  },

  styles: {
    eyebrow: 'Summary styles',
    title: 'One change, for *eight different* readers.',
    lede: 'The note you write your partner and the email you send your client cannot be the same text. The flash bulletin for every publication is ready the moment it lands; which of the other forms you use is your decision.',
    items: {
      flash: {
        name: 'Flash Bulletin',
        desc: '60–90 words. What happened, whom it touches, when it takes effect. One glance on a phone.',
        sample: 'Remote identity verification now requires liveness detection. Transition: 01.01.2027.',
      },
      executive: {
        name: 'Executive Summary',
        desc: '200–300 words. Context, what changed, the practical effect, the recommended action.',
        sample: 'The amendment bears directly on new customer onboarding flows; existing contracts are not renewed…',
      },
      action_list: {
        name: 'Action List',
        desc: 'Point by point: “do this”. Each item with an owner and, where there is one, a deadline.',
        sample: '☐ Add a liveness step to the identity flow — IT · 01.01.2027',
      },
      before_after: {
        name: 'Before / After',
        desc: 'The old provision and the new one side by side. The changed wording is quoted verbatim.',
        sample: 'Old: “video call” · New: “video call and liveness detection”',
      },
      risk_card: {
        name: 'Risk & Sanction Card',
        desc: 'What follows a breach, the range of administrative fines, the compliance timetable.',
        sample: 'Breach: administrative fine. Compliance window: 4 months. Owner: the compliance team.',
      },
      client_letter: {
        name: 'Letter to the Client',
        desc: 'A courteous email with the jargon taken out, ready to send as it stands.',
        sample: 'Dear Sir or Madam, we should like to bring to your attention a change affecting payment institutions…',
      },
      faq: {
        name: 'Questions & Answers',
        desc: 'The 3–5 questions a client will actually ask, with short answers.',
        sample: '“Must we re-verify our existing customers?” — No.',
      },
      technical: {
        name: 'Technical Note',
        desc: 'Lawyer to lawyer. Article numbers, the chain of citations, transitional provisions.',
        sample: 'The amendment to art. 12/3 is to be read together with provisional art. 4. Ref: RG 33364.',
      },
    },
  },

  trust: {
    eyebrow: 'Security and compliance',
    title: 'Not a promise. *A rule.*',
    lede: 'What follows is not marketing copy; it is how the system works. Most of it is enforced in the database, which means that even a bug in the software cannot bend it.',
    botLink: 'About our crawler',
    rules: [
      {
        title: 'No email goes out without approval',
        body: 'This is not a setting but a database rule. No delivery record can be created for an unapproved draft — even if the application gets it wrong.',
        tag: 'enforced in the database',
      },
      {
        title: 'Approval covers the recipient list',
        body: 'The moment you approve, the list is sealed. If somebody is added afterwards, sending stops and asks for your approval again. No list goes out under your name that you have not seen.',
        tag: 'sending stops if the list changes',
      },
      {
        title: 'Client data never reaches the AI',
        body: 'The only thing the model sees is public legislative text. Your client’s email address is added to the message at the moment of sending, on our side.',
        tag: 'a red line',
      },
      {
        title: 'Every sentence has a source',
        body: 'Quotations in a summary are checked against the source text. If one cannot be verified, that summary never reaches production — it is not patched, and it is not published.',
        tag: 'citation check',
      },
      {
        title: 'No firm can see another',
        body: 'Tenant separation is enforced row by row in the database. A mistake in the application layer cannot expose another firm’s client list.',
        tag: 'row-level security',
      },
      {
        title: 'We keep only what is needed',
        body: 'From a client: an email address, a segment, and profile labels chosen from fixed lists — not even a name. From you we ask for no firm name, address or billing details. Data that is not kept cannot be stolen.',
        tag: 'KVKK · ETK',
      },
      {
        title: 'If a source falls silent, we notice first',
        body: 'We measure the publishing rhythm of every source. One that stays quiet longer than expected, refuses us, or breaks its own page raises an alarm on our team’s phone. The Resmî Gazete has a second way in as well.',
        tag: 'no silent failure',
      },
      {
        title: 'We never touch your website',
        body: 'The piece you approved is prepared for your website or for Word in your own browser; publishing it is yours to do. We do not ask for your site password, and your letterhead and logo never reach our server.',
        tag: 'no access requested',
      },
    ],
  },

  pricing: {
    eyebrow: 'Pricing',
    title: (days: number) => `Try it *free for ${days} days*.`,
    lede: 'We do not ask for card details. When the trial ends your account simply stops — nobody is charged quietly.',
    cycleLabel: 'Billing period',
    monthly: 'Monthly',
    yearly: 'Yearly',
    yearlyNote: 'two months free on yearly billing',
    recommended: 'recommended',
    quote: 'On request',
    quoteNote: 'Let us talk about the scale of your firm.',
    perMonth: '/ month',
    yearlyTotal: (total: string) => `${total} ₺ once a year, VAT included`,
    monthlyNote: 'monthly, VAT included',
    trialDays: (days: number) => `${days} days free`,
    noCard: 'no card details',
    onboarding: 'Onboarding support',
    withTeam: 'with our team',
    seatsSolo: 'What is included',
    seatsUnlimited: 'Unlimited users',
    seatsUpTo: (n: number) => `Up to ${n} users`,
    compareTitle: 'Compare the plans',
    compareLede:
      'Solo is not a limited edition: every source, and all of the reading, summarising and watching, are in it too. What sets Büro apart is sending to your clients from your firm’s address, and a larger team.',
    compareTabs: 'Plan being compared',
    compareFeature: 'Feature',
    compareCaption: 'A comparison of the Solo, Büro and Partner plans',
    compareFootnote: 'Prices include VAT · two months free on yearly billing · no commitment',
    trialFootnote:
      'The trial is available {once} per email address. Nothing is charged automatically when it ends; if you decide to continue, we ask for your payment details then.',
    yes: 'yes',
    no: 'no',
    partnerMailSubject: 'Partner plan enquiry',
  },

  plans: {
    solo: {
      name: 'Solo',
      tagline: 'For the single lawyer and the small office',
      features: [
        `Regular data from ${LIVE_SOURCE_COUNT} institutions — the Court of Cassation, the Council of State and the Assembly among them`,
        'Eight summary styles, raw text and citation checks',
        'Summaries in Turkish, English and German',
        'Watch list: follow a law by its number',
        'A learning inbox and the “Today” strip',
        'Compliance calendar: Outlook / Google Calendar, reminders 7 days and 1 day ahead',
        'Export for your website and for Word, plus a weekly digest',
        'Full from day one: this week’s changes, and every obligation still ahead',
      ],
      cta: `Try ${TRIAL.days} days free`,
    },
    buro: {
      name: 'Büro',
      tagline: 'For firms that write to their clients from their own account',
      features: [
        'Everything in Solo',
        'A team: the assistant prepares, the lawyer approves',
        'Sending from the firm’s own Gmail account (Outlook / Microsoft 365 coming soon)',
        'A list of up to 50 clients; bulk upload by Excel / CSV',
        'Targeting by client profile — approval covers the recipient list',
        'A daily or weekly client bulletin, in your firm’s colour',
        'Approved translations for clients who read English or German',
      ],
      cta: `Try ${TRIAL.days} days free`,
    },
    partner: {
      name: 'Partner',
      tagline: 'For enterprise scale and particular needs',
      features: [
        'Everything in Büro',
        'Unlimited clients',
        'Sources added for your firm alone',
        'A summary style and template of your own',
        'Priority support and onboarding',
        'Enterprise contract and invoicing',
      ],
      cta: 'Request a call',
    },
  },

  capabilities: {
    watch: {
      name: 'Watch list',
      short: 'Watch list',
      body: 'Choose the laws you follow by number: 6698, 6102, 4857. Every new regulation citing them is flagged separately, and no filter can push it into the background.',
    },
    today: {
      name: 'The “Today” strip',
      short: 'The “Today” strip',
      body: 'Waiting for your review, compliance dates coming up, anything touching a law you follow, and what was approved in the last seven days: you start the day with four numbers, each opening the list behind it.',
    },
    'learning-inbox': {
      name: 'A learning inbox',
      short: 'A learning inbox',
      body: 'When you close a document you say why. If the same subject or source has been no use to you three times in thirty days, the panel asks whether to lower its priority from now on. It puts nothing aside without your say-so, and critical items never drop.',
    },
    languages: {
      name: 'Summaries in Turkish, English and German',
      short: 'Summaries in three languages',
      body: 'Read any summary in English or German with one click. A translation that does not carry every date and figure across exactly is not used.',
    },
    early: {
      name: 'Before it becomes law: bills, drafts, high court decisions',
      short: 'Before it becomes law',
      body: 'Bills before the Assembly, drafts opened for comment, plenary decisions of the Court of Cassation and the Council of State. You can prepare your client before the change arrives.',
    },
    publish: {
      name: 'Export for your website and for Word, plus a weekly digest',
      short: 'Publish on your own site',
      body: 'Take the piece you approved as HTML, Markdown or letterheaded Word and paste it into your post on WordPress, Wix or Webflow. The week’s pieces also come out as a single article. We never reach into your site.',
    },
    calendar: {
      name: 'Compliance calendar and reminders',
      short: 'Compliance calendar and reminders',
      body: 'Entry-into-force dates and deadlines land in your Outlook or Google Calendar, with a reminder 7 days and 1 day ahead.',
    },
    'first-day': {
      name: 'Full from day one: this week’s changes',
      short: 'Full from day one',
      body: 'The panel does not open empty on the day you sign up: this week’s changes are there with their summaries, and beside them every regulation whose compliance date has not yet arrived, however long ago it was announced. Not a month’s pile - most of it would already be spent.',
    },
    'own-mailbox': {
      name: 'Sending from the firm’s own Gmail account (Outlook / Microsoft 365 coming soon)',
      short: 'From your own address',
      body: 'Email to a client leaves from your firm’s own address. We ask only for permission to send; we do not read your mailbox and we do not write drafts.',
    },
    targeting: {
      name: 'Targeting by client profile',
      short: 'To the right client',
      body: 'A profile is chosen from fixed lists: subject, sector, licence, language. What concerns an investor goes to investors, what concerns an entrepreneur goes to entrepreneurs; your approval covers the recipient list as well.',
    },
    import: {
      name: 'Bulk client upload by Excel / CSV',
      short: 'Bulk upload by Excel',
      body: 'Upload your client list in one go from Excel or CSV. The file is read on your own computer, in the browser; we ask for no personal data beyond the address, not even a name.',
    },
    cadence: {
      name: 'A daily or weekly client bulletin',
      short: 'Weekly bulletin',
      body: 'Every evening, or one day a week: instead of five separate emails your client gets a single digest on Friday. Critical items still go the moment they are approved.',
    },
    identity: {
      name: 'Your firm’s brand colour',
      short: 'Your firm’s colour',
      body: 'Emails carry your firm’s colour. The logo, the firm’s name and the signature stay in your browser; they are not kept on our server.',
    },
    'client-languages': {
      name: 'Approved translations for clients who read English or German',
      short: 'In the client’s language',
      body: 'If your client’s language is English or German, that is the language it goes in. If you edited the Turkish, no approval is given until you have reviewed the translation too.',
    },
    team: {
      name: 'A team: the assistant prepares, the lawyer approves',
      short: 'A team: the assistant prepares, the lawyer approves',
      body: 'Up to six people on Büro: the assistant prepares and edits the draft, the lawyer approves it. Who approved what, and with which recipient list, is on record. Solo is a single user.',
    },
  },

  comparison: {
    groups: {
      reading: 'Reading and summaries',
      daily: 'Every day',
      clients: 'Sending to clients',
      team: 'Team and service',
    },
    rows: {
      sources: (live: number, viaGazette: number) =>
        `Regular data from ${live} institutions, ${viaGazette} through the Resmî Gazete`,
      styles: 'Eight summary styles, raw text and provenance',
      verification: 'Citation checks: an unverified summary never goes out',
      drafts: 'Draft editing, approval and archive',
      'client-count': 'Number of clients',
      unsubscribe: 'A client can leave the list from the link in your email; nobody who leaves is written to again',
      dsr: 'One click when a client asks for their data or for its deletion (KVKK)',
      seats: 'User seats',
      cancel: 'End the subscription whenever you like, turn notifications off — no commitment',
      'custom-source': 'Sources added for your firm alone',
      'custom-style': 'A summary style and template of your own',
      support: 'Priority support and onboarding',
      trial: 'Trial',
    },
    unlimited: 'Unlimited',
    trial: (days: number) => `${days} days, no card`,
    byArrangement: 'By arrangement',
  },

  faq: {
    eyebrow: 'Frequently asked',
    title: 'The *answers*, before you ask.',
    lede: 'What a lawyer asks in the first meeting. The hard ones are here too.',
    items: (live: number, viaGazette: number) => [
      {
        q: 'What if the AI summarises something wrongly?',
        a: 'First of all: no summary goes straight to a client. Every draft comes to you, you can edit it, and you cannot send it without approving it. Second, every quotation in a summary is compared automatically against the source text; if one cannot be verified, that summary never reaches production. The raw text is always one click away.',
      },
      {
        q: 'Does my client’s data go to the AI?',
        a: 'No. The only input the model gets is public legislative text. Your client’s email address is added to the message on our server at the moment of sending, and we never keep their name at all. This is not a preference but one of the system’s red lines.',
      },
      {
        q: 'Whose name do the emails go out under?',
        a: 'Yours. On the Büro plan you connect your own Gmail account (Outlook / Microsoft 365 coming soon) and the message leaves from your firm’s own address. We ask only for permission to send — never to read your mailbox or to create drafts.',
      },
      {
        q: 'Who is the data controller under KVKK?',
        a: 'You are the data controller for client data; we are the processor. We establish that with a Data Processing Agreement (KVKK art. 12/2): you approve it once in the panel, and no client record can be created before you do.',
      },
      {
        q: 'How many sources actually work?',
        a: `We read ${live} institutions directly and regularly — the Resmî Gazete (supplementary issues included), the Legislation Information System, the Court of Cassation’s Assembly of Civil Chambers, the plenary chambers of the Council of State, the Constitutional Court, bills before the Assembly, KVKK, SPK, BDDK, TCMB, GİB (including drafts opened for comment), SGK and others. A further ${viaGazette} institutions (the Competition Authority and SEDDK) we follow through their notices in the Resmî Gazete, because their sites are closed to automated access and we are waiting for their permission. KAP and the Trade Registry Gazette are not there yet; the Sources section says why.`,
      },
      {
        q: 'How do I publish an approved piece on my own website?',
        a: 'Next to every piece you approve there is an “Export” button. On WordPress, Wix or Webflow you copy the HTML, paste the heading into the title field and the body into the content field, and the text appears in your site’s own theme. If your site is hand-coded you get a Markdown file; if an agency runs it, a letterheaded Word file. The week’s pieces also come out as a single digest article. Publishing is yours to do; we do not ask for your site password.',
      },
      {
        q: 'Can I follow particular laws?',
        a: 'Yes. You add a law to your watch list by number — 6698, 6102, 4857. Every new regulation that cites or amends it is flagged separately in your inbox, and no priority filter can push it into the background.',
      },
      {
        q: 'Will my clients get an email every day?',
        a: 'You choose: every evening, or one day a week (Friday by default). On the weekly setting your client receives that week’s approved pieces as a single digest. A critical change does not wait for the rhythm — it goes the moment you approve it.',
      },
      {
        q: 'What happens if an institution’s site goes down?',
        a: 'We measure the normal publishing rhythm of every source; if a site errors repeatedly, refuses us, or its page becomes unreadable, an alarm reaches our team’s phone and we stop requesting for a while. When the site returns, what was published in between is read retrospectively. The Resmî Gazete has a second route: if the day’s index will not open, we read the same issue from the Gazette’s archive page. And since laws, regulations and communiqués appear in the Resmî Gazete in any case, those texts reach us through the Gazette even when an institution’s own site is down.',
      },
      {
        q: 'How soon do you see a new publication?',
        a: 'We read each institution at its own publishing hours: the Resmî Gazete every half hour, morning and evening; most institutions hourly during working hours on weekdays. We look outside the window as well, less often, because institutions sometimes publish at an unexpected hour. Between 00:00 and 06:00 we send no requests.',
      },
      {
        q: 'Are you a burden on these institutions’ websites?',
        a: 'No, and we take the question seriously. One request at a time per domain, at least five seconds apart, and only during the institution’s publishing hours. We respect robots.txt, we carry our identity on every request, and if an institution asks us to stop we stop within the same working day.',
      },
      {
        q: 'Will the panel open empty during the trial?',
        a: 'No. On the day you sign up, this week’s changes are in your inbox with their summaries - and beside them every regulation whose compliance date is still ahead, whenever it was announced. We do not hand over a month of it: most would already be spent, and opening your first morning on forty items you will not read teaches the wrong thing about what this panel is for.',
      },
      {
        q: 'Am I charged automatically when the trial ends?',
        a: 'No. We do not ask for card details when the trial starts, so there is nothing to charge. When the time is up your account stops; if you want to continue, we ask for your payment details then.',
      },
      {
        q: 'Can I leave whenever I want?',
        a: 'Yes, there is no commitment. On a monthly plan it stops at the end of the period. You can export your data and ask for it to be deleted; when a deletion request arrives, client addresses cease to be addresses and only the consent record remains, as evidence.',
      },
    ],
  },

  closing: {
    title: 'Who is going to read the Resmî Gazete *tomorrow morning?*',
    text: (days: number) =>
      `Try it free for ${days} days. We do not ask for card details, there is nothing to set up, and you can leave whenever you like.`,
    cta: (days: number) => `Try ${days} days free`,
    write: 'Write to us',
    mailSubject: 'About Mevzudar',
  },

  footer: {
    tagline:
      'We follow Turkish legislation every day, summarise it in the form a lawyer would write it, and deliver it to your client only with your approval.',
    product: 'Product',
    company: 'Company',
    legal: 'Legal',
    productLinks: [
      { id: 'nasil', label: 'How it works' },
      { id: 'kaynaklar', label: 'Sources' },
      { id: 'stiller', label: 'Summary styles' },
      { id: 'fiyat', label: 'Pricing' },
      { id: 'sss', label: 'Frequently asked' },
    ],
    companyLinks: [
      { href: '/guvenlik', label: 'Security' },
      { href: '/bot', label: 'Our crawler' },
      { href: '/iletisim', label: 'Contact and company details' },
      { href: '/yasal/alt-isleyenler', label: 'Sub-processors' },
    ],
    legalLinks: [
      { href: '/yasal/kullanim-kosullari', label: 'Terms of Use' },
      { href: '/yasal/kvkk-aydinlatma', label: 'KVKK Privacy Notice' },
      { href: '/yasal/gizlilik', label: 'Privacy Policy' },
      { href: '/yasal/cerez-politikasi', label: 'Cookie Policy' },
      { href: '/yasal/veri-isleme-sozlesmesi', label: 'Data Processing Agreement' },
      { href: '/yasal', label: 'All legal texts' },
    ],
    legalNote: 'The legal texts are published in Turkish and are binding in Turkish.',
    rights: (year: number, name: string) => `© ${year} ${name}. All rights reserved.`,
    cookiePreferences: 'Cookie preferences',
    kvkkRequest: 'KVKK request',
    disclaimer: 'Mevzudar does not give legal advice; it follows legislation and summarises it.',
  },

  cookies: COOKIE_COPY.en,

  auth: {
    legalNav: { terms: 'Terms', kvkk: 'KVKK', contact: 'Contact', label: 'Legal' },
    signUp: {
      metaTitle: 'Try it free',
      metaDescription: (days: number) => `${days} days free. We do not ask for card details.`,
      title: (days: number) => `Try it free for ${days} days`,
      lede: 'Sign in with your Google account and the registration is done. We do not ask for card details; when the trial ends your account stops by itself.',
      haveAccount: 'Already have an account?',
      signIn: 'Sign in',
      google: 'Continue with Google',
      notes: [
        'You do not create a separate password for Mevzudar. Signing in is always through your Google account — there is no password to forget, to leak or to share.',
        'The free trial is available {once} per email address. Even if you delete your account, a second trial does not open on the same address.',
        'We do not ask for a firm name, an address or billing details. After signing in you invite your team from the panel.',
      ],
      terms: [
        { text: 'By continuing you accept the ' },
        { text: 'Terms of Use', href: '/yasal/kullanim-kosullari' },
        { text: '. How your personal data is processed is explained in the ' },
        { text: 'KVKK Privacy Notice', href: '/yasal/kvkk-aydinlatma' },
        { text: ', and cookies in the ' },
        { text: 'Cookie Policy', href: '/yasal/cerez-politikasi' },
        { text: '. Before you begin sending email to your clients you are asked to approve the ' },
        { text: 'Data Processing Agreement', href: '/yasal/veri-isleme-sozlesmesi' },
        { text: ' as well.' },
      ],
    },
    signIn: {
      metaTitle: 'Sign in',
      title: 'Welcome back',
      lede: 'Return to your firm’s inbox.',
      noAccount: 'No account yet?',
      trial: (days: number) => `Try it free for ${days} days`,
      google: 'Sign in with Google',
      noPassword: [
        {
          text: 'Mevzudar has no password of its own. You always sign in with Google, which is why there is no password to reset here either. If somebody else at your firm needs access, invite them from the ',
        },
        { text: 'team page', href: '/panel/uyeler' },
        { text: '.' },
      ],
      terms: [
        { text: 'By signing in you accept the ' },
        { text: 'Terms of Use', href: '/yasal/kullanim-kosullari' },
        { text: ' · ' },
        { text: 'KVKK Privacy Notice', href: '/yasal/kvkk-aydinlatma' },
      ],
      signedOut: 'You have signed out. Your session on this device is closed.',
      asideEyebrow: 'Today',
      asideTitle: 'The Resmî Gazete was *published* this morning.',
      asideText:
        'The changes that concern you have been sorted out and are waiting in your inbox with their raw text. Which form you want the summary in is your decision; until you approve it, none of it goes to anyone.',
    },
    plan: {
      which: 'Which plan would you like to try?',
      see: 'See the plans',
      trial: (name: string, days: number) => `${name} · ${days} days free`,
      then: (price: string, yearly: boolean) => `then ${price} ₺/month${yearly ? ' · billed yearly' : ''}`,
      change: 'change',
      includedIn: (name: string) => `included in the ${name} trial`,
      asideTitle: (days: number, name: string) => `${days} days, the whole of ${name}.~*No card details.*`,
      deliversNote:
        'During the trial you can genuinely send email to your clients — but only after you have approved the Data Processing Agreement, and only after you have approved each draft together with its recipient list. Nothing goes out without approval.',
      soloNote:
        'Sending email to clients is part of the Büro plan. You can move up to Büro free of charge at any point during the trial.',
    },
  },
};
