import { LIVE_SOURCE_COUNT, TRIAL } from '../product';
import { COVERAGE_DE, SOURCE_NAMES } from './sources';
import type { SiteCopy } from './tr';
import { COOKIE_COPY } from './cookies';

/**
 * The public site in German.
 *
 * The audience is the client who reads German, and the German-speaking counsel
 * who advises them on Turkish law - so institutions keep their Turkish short
 * form in brackets and the legal texts stay Turkish, exactly as in `en.ts`.
 *
 * The lawyer is addressed as `Sie` and never gendered: work is done by `die
 * Kanzlei`, approval is `die Freigabe`. "Anwältin oder Anwalt" in every second
 * sentence reads as a form, not as a page.
 */

export const de: SiteCopy = {
  meta: {
    title: 'Mevzudar — türkisches Recht, jeden Tag gelesen',
    description:
      'Wir verfolgen das Amtsblatt (Resmî Gazete) und die türkischen Aufsichtsbehörden jeden Tag, fassen jede Änderung so zusammen, wie eine Kanzlei sie schreiben würde, und schreiben — erst nach Ihrer Freigabe — im Namen Ihrer Kanzlei an Ihre Mandanten.',
    ogDescription:
      'Findet die Änderung, bevor Sie danach suchen, fasst sie zusammen und bringt sie mit Ihrer Freigabe zu Ihrem Mandanten.',
    ogLocale: 'de_DE',
  },

  nav: {
    home: 'Mevzudar Startseite',
    menu: 'Hauptmenü',
    openMenu: 'Menü öffnen',
    links: [
      { id: 'nasil', label: 'Wie es funktioniert' },
      { id: 'ozellikler', label: 'Jeden Tag' },
      { id: 'kaynaklar', label: 'Quellen' },
      { id: 'stiller', label: 'Formate' },
      { id: 'guven', label: 'Sicherheit' },
      { id: 'fiyat', label: 'Preise' },
    ],
    signIn: 'Anmelden',
    ctaShort: 'Kostenlos testen',
    ctaLong: (days: number) => `${days} Tage kostenlos testen`,
    language: 'Sprache',
  },

  hero: {
    marker: 'Plattform für türkisches Recht',
    line1: ['Das Recht', 'hat sich geändert.'],
    line2: ['Ihr Mandant', 'soll es'],
    accent: 'von Ihnen',
    tail: ' erfahren.',
    lede: (sources: number) =>
      `Vom Amtsblatt über die Entscheidungen der großen Kammern von Kassationshof und Staatsrat bis zu den Gesetzentwürfen im Parlament lesen wir ${sources} Quellen — jede zu ihrer Veröffentlichungszeit. Was ein von Ihnen verfolgtes Gesetz berührt, wird gesondert markiert, in acht Formaten zusammengefasst, nach betroffenen Mandanten sortiert und {erst nach Ihrer Freigabe} aus dem eigenen E-Mail-Konto Ihrer Kanzlei versendet.`,
    cta: (days: number) => `${days} Tage kostenlos testen`,
    secondary: 'Ansehen, wie es funktioniert',
    points: ['Keine Kartendaten', 'Nichts einzurichten', 'Jederzeit beenden'],
  },

  document: {
    source: 'Resmî Gazete',
    ref: 'RG 33364 · 04.09.2026',
    type: 'VERORDNUNG',
    title: 'Änderung der Verordnung über Zahlungsdienste und die Ausgabe von E-Geld',
    stages: [
      { label: 'Abgerufen', meta: '169 ms · 200' },
      { label: 'Klassifiziert', meta: 'Investor · Steuern' },
      { label: 'Zusammengefasst', meta: 'Kurzmeldung · Zitate geprüft' },
      { label: 'Wartet auf Freigabe', meta: 'in der Kanzlei' },
    ],
    style: 'Kurzmeldung',
    words: '62 Wörter',
    summary:
      'Bei der Fernidentifizierung ist künftig eine {Lebenderkennung} vorgeschrieben. Für Zahlungs- und E-Geld-Institute gilt die Frist [01.01.2027]. Bestehende Verträge müssen nicht erneuert werden; die Prozesse zur Neukundenannahme sind anzupassen.',
    targeted: 'Zielgruppe:',
    audience: '4 Investor-Mandanten',
    notAudience: 'Gründer',
    approve: 'Freigeben und senden',
    approveNote: 'Ohne Freigabe geht keine E-Mail hinaus',
  },

  stakes: {
    eyebrow: 'Warum es nötig ist',
    title: 'Eine Änderung verpasst man nicht beim *Lesen*,| sondern beim Sortieren.',
    lede: 'Das Problem ist nicht zu wenig Information, sondern zu viel. An jedem Werktag erscheinen Hunderte Seiten, und daraus die drei Zeilen herauszutrennen, die Ihren Mandanten betreffen, ist keine Arbeit, die man sich für jeden Morgen wünscht.',
    costs: [
      {
        title: 'Ihr Mandant erfährt es von der Konkurrenz',
        body: 'Die Rechnung für eine verpasste Änderung wird nicht vor Gericht beglichen, sondern im Termin: „Warum haben Sie uns das nicht gesagt?“',
      },
      {
        title: 'Die Übergangsfrist läuft still an',
        body: 'Sie beginnt mit der Veröffentlichung. Wenn es jemandem auffällt, ist die Hälfte schon vorbei.',
      },
      {
        title: 'Auch Lesen kostet',
        body: 'Das Amtsblatt erscheint an jedem Werktag, und das meiste darin betrifft Sie nicht. Die eigentliche Arbeit ist, das Übrige herauszutrennen.',
      },
    ],
  },

  how: {
    eyebrow: 'Wie es funktioniert',
    title: 'Vier Schritte. Der letzte liegt *bei Ihnen*.',
    lede: 'Kein durchgängig automatisches System — mit Absicht. Die Maschine findet, sortiert und schreibt; unterschrieben wird in der Kanzlei.',
    steps: [
      {
        title: 'Wir lesen höflich',
        body: 'Wir lernen, wann eine Quelle veröffentlicht, und rufen sie nur in diesem Fenster ab. Pro Domain eine Anfrage zur Zeit, dazwischen mindestens fünf Sekunden. Sagt eine Behörde „langsamer“, werden wir langsamer.',
        detail: 'robots.txt wird beachtet · jede Anfrage protokolliert',
      },
      {
        title: 'Wir sortieren',
        body: 'Jedes eingehende Dokument wird klassifiziert: wen es betrifft, welches Thema, wie dringend, ob es ein von Ihnen verfolgtes Gesetz berührt. Was niemanden betrifft — Ausschreibungen, Personalbekanntmachungen — fällt heraus, bevor ein Modell es überhaupt sieht.',
        detail: 'Ihre Beobachtungsliste · Investor / Gründer',
      },
      {
        title: 'Wir fassen zusammen',
        body: 'In acht verschiedenen Formaten. Jedes Zitat wird gegen den Quelltext geprüft; eine Zusammenfassung, die diese Prüfung nicht besteht, erreicht den Betrieb nie.',
        detail: 'Zitatprüfung verpflichtend',
      },
      {
        title: 'Sie geben frei',
        body: 'Der Entwurf kommt zusammen mit seiner Empfängerliste zu Ihnen. Ihre Freigabe umfasst den Text und die Liste — ändert sich die Liste danach, stoppt der Versand von selbst.',
        detail: 'ohne Freigabe geht keine E-Mail hinaus',
      },
    ],
  },

  workday: {
    eyebrow: 'Jeden Tag',
    title: 'Liest, sichtet und schreibt für Sie vor.| *Die Unterschrift bleibt bei Ihnen.*',
    lede: 'Mevzudar ist kein Archiv, sondern ein Schreibtisch, den Sie jeden Morgen aufschlagen: allein sichtet er Ihre Agenda, mit einer Kanzlei im Rücken legt er den Mandantenbrief zur Freigabe bereit.',
    desks: {
      solo: {
        eyebrow: 'Allein',
        title: 'Jeden Morgen eine *gesichtete* Agenda.',
        lede: 'Was sich geändert hat, was davon Sie betrifft, welches Datum näher rückt — Sie wissen es, bevor Sie zu lesen beginnen. Auch der Beitrag für Ihre eigene Website entsteht aus dem Text, den Sie freigegeben haben.',
        plans: 'In Solo, Büro und Partner',
      },
      buro: {
        eyebrow: 'Mit Ihrer Kanzlei',
        title: 'Der Mandantenbrief ist keine Aufgabe, sondern *eine Freigabe*.',
        lede: 'An den richtigen Mandanten, aus der eigenen Adresse Ihrer Kanzlei, mit Ihrer Freigabe. Das Team bereitet vor, die Freigabe erteilt die Kanzlei; an den Rest erinnert das System.',
        plans: 'In Büro und Partner',
      },
    },
  },

  sources: {
    eyebrow: 'Quellen',
    title: (live: number) => `Regelmäßige Daten aus ${live} Institutionen.~*Jede zu ihrer Stunde.*`,
    summary: (live: number) =>
      `Überwachung des türkischen Rechts für Kanzleien: ${live} Institutionen, vom Amtsblatt bis zu Entscheidungen von Kassations- und Staatsrat.`,
    lede: (live: number, viaGazette: number) =>
      `Wir lesen ${live} Quellen, darunter das Amtsblatt, zu den Zeiten, zu denen die jeweilige Institution veröffentlicht. Weitere ${viaGazette} verfolgen wir über ihre Bekanntmachungen im Amtsblatt. Was wir noch nicht lesen können, steht mit Begründung unten.`,
    note: 'Wir sehen auch außerhalb des Fensters nach — Behörden veröffentlichen mitunter zu unerwarteter Stunde —, zwischen 00:00 und 06:00 Uhr stellen wir jedoch keine Anfrage. Pro Domain eine Anfrage zur Zeit, dazwischen mindestens fünf Sekunden; wir beachten [robots.txt] und protokollieren jede Anfrage.',
    live: 'Wird direkt gelesen',
    catalogue: (date: string) => `Katalog: ${date}`,
    viaGazette: 'Über das Amtsblatt verfolgt',
    pending: 'Noch nicht gelesen',
    gazetteExtra:
      'Sonderausgaben aus ihren eigenen Verzeichnissen; eine unvollständig gebliebene Ausgabe wird binnen sieben Tagen ergänzt',
    offWindowSummary: (fastest: string, slowest: string, gazette: string | null) =>
      `Außerhalb des Fensters wird je nach Quelle ${fastest} bis ${slowest} geprüft` +
      (gazette ? `; das Amtsblatt ${gazette} (außer 00:00–06:00 Uhr).` : '.'),
    names: SOURCE_NAMES.de,
    coverage: COVERAGE_DE,
  },

  schedule: {
    everyDay: 'Täglich',
    weekdays: 'Werktags',
    dayShort: ['So', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa'],
    and: ' und ',
    rhythm: (minutes: number) => {
      if (minutes < 60) return `alle ${minutes} Minuten`;
      const hours = minutes / 60;
      return hours === 1 ? 'stündlich' : `alle ${hours} Stunden`;
    },
    offWindow: (rhythm: string) => `Außerhalb des Fensters ${rhythm} geprüft (außer 00:00–06:00 Uhr)`,
  },

  styles: {
    eyebrow: 'Formate',
    title: 'Eine Änderung, für *acht verschiedene* Leser.',
    lede: 'Die Notiz an Ihre Partner und die E-Mail an Ihren Mandanten können nicht derselbe Text sein. Die Kurzmeldung liegt in dem Moment vor, in dem etwas veröffentlicht wird; welches der übrigen Formate Sie nutzen, entscheiden Sie.',
    items: {
      flash: {
        name: 'Kurzmeldung',
        desc: '60–90 Wörter. Was geschehen ist, wen es berührt, ab wann es gilt. Ein Blick auf dem Telefon.',
        sample: 'Bei der Fernidentifizierung ist eine Lebenderkennung vorgeschrieben. Frist: 01.01.2027.',
      },
      executive: {
        name: 'Management-Zusammenfassung',
        desc: '200–300 Wörter. Kontext, was sich ändert, praktische Wirkung, empfohlene Maßnahme.',
        sample:
          'Die Änderung betrifft unmittelbar die Prozesse zur Neukundenannahme; bestehende Verträge werden nicht erneuert…',
      },
      action_list: {
        name: 'Maßnahmenliste',
        desc: 'Punkt für Punkt „tun Sie dies“. Zu jedem Punkt eine verantwortliche Stelle und, sofern vorhanden, eine Frist.',
        sample: '☐ Lebenderkennung in den Identifizierungsprozess aufnehmen — IT · 01.01.2027',
      },
      before_after: {
        name: 'Vorher / Nachher',
        desc: 'Alte und neue Fassung nebeneinander. Der geänderte Wortlaut wird wörtlich zitiert.',
        sample: 'Alt: „Videogespräch“ · Neu: „Videogespräch und Lebenderkennung“',
      },
      risk_card: {
        name: 'Risiko- und Sanktionskarte',
        desc: 'Was bei einem Verstoß droht, der Rahmen der Bußgelder, der Umsetzungsfahrplan.',
        sample: 'Verstoß: Bußgeld. Umsetzungsfrist: 4 Monate. Verantwortlich: Compliance.',
      },
      client_letter: {
        name: 'Mandantenbrief',
        desc: 'Eine höfliche E-Mail ohne Fachjargon, so wie sie ist versandfertig.',
        sample:
          'Sehr geehrte Damen und Herren, wir möchten Sie auf eine Änderung hinweisen, die Zahlungsinstitute betrifft…',
      },
      faq: {
        name: 'Fragen und Antworten',
        desc: 'Die 3–5 Fragen, die ein Mandant wirklich stellt, mit kurzen Antworten.',
        sample: '„Müssen wir bestehende Kunden erneut identifizieren?“ — Nein.',
      },
      technical: {
        name: 'Fachliche Anmerkung',
        desc: 'Von Juristen für Juristen. Artikelnummern, Verweisungskette, Übergangsvorschriften.',
        sample: 'Die Änderung in Art. 12/3 ist zusammen mit der Übergangsvorschrift Art. 4 zu lesen. Fundstelle: RG 33364.',
      },
    },
  },

  trust: {
    eyebrow: 'Sicherheit und Compliance',
    title: 'Kein Versprechen. *Eine Regel.*',
    lede: 'Was folgt, ist kein Marketing, sondern die Arbeitsweise des Systems. Das meiste davon ist in der Datenbank erzwungen — selbst ein Programmfehler kann es nicht biegen.',
    botLink: 'Über unseren Crawler',
    rules: [
      {
        title: 'Ohne Freigabe geht keine E-Mail hinaus',
        body: 'Das ist keine Einstellung, sondern eine Datenbankregel. Für einen nicht freigegebenen Entwurf kann kein Versandeintrag entstehen — auch dann nicht, wenn die Anwendung sich irrt.',
        tag: 'in der Datenbank erzwungen',
      },
      {
        title: 'Die Freigabe umfasst die Empfängerliste',
        body: 'Mit Ihrer Freigabe wird die Liste versiegelt. Kommt danach jemand hinzu, stoppt der Versand und fragt erneut nach Ihrer Freigabe. Unter Ihrem Namen geht keine Liste hinaus, die Sie nicht gesehen haben.',
        tag: 'Listenänderung stoppt den Versand',
      },
      {
        title: 'Mandantendaten erreichen die KI nicht',
        body: 'Das Modell sieht ausschließlich öffentlich zugängliche Rechtstexte. Die E-Mail-Adresse Ihres Mandanten wird erst im Moment des Versands auf unserer Seite eingesetzt.',
        tag: 'rote Linie',
      },
      {
        title: 'Jeder Satz hat eine Quelle',
        body: 'Die Zitate einer Zusammenfassung werden gegen den Quelltext geprüft. Lässt sich eines nicht bestätigen, erreicht diese Zusammenfassung den Betrieb nie — sie wird nicht geflickt und nicht veröffentlicht.',
        tag: 'Zitatprüfung',
      },
      {
        title: 'Keine Kanzlei sieht die andere',
        body: 'Die Trennung der Kanzleien ist zeilenweise in der Datenbank erzwungen. Ein Fehler in der Anwendungsschicht kann die Mandantenliste einer anderen Kanzlei nicht offenlegen.',
        tag: 'Sicherheit auf Zeilenebene',
      },
      {
        title: 'Wir speichern nur das Nötige',
        body: 'Vom Mandanten: eine E-Mail-Adresse, ein Segment und Profilmerkmale aus festen Listen — nicht einmal den Namen. Von Ihnen verlangen wir weder Kanzleinamen noch Anschrift oder Rechnungsdaten. Was nicht gespeichert ist, kann nicht gestohlen werden.',
        tag: 'KVKK · ETK',
      },
      {
        title: 'Verstummt eine Quelle, merken wir es zuerst',
        body: 'Wir messen den Veröffentlichungsrhythmus jeder Quelle. Wer länger als erwartet schweigt, uns abweist oder dessen Seite bricht, löst einen Alarm auf dem Telefon unseres Teams aus. Für das Amtsblatt gibt es zudem einen zweiten Weg hinein.',
        tag: 'kein stiller Ausfall',
      },
      {
        title: 'Ihre Website rühren wir nicht an',
        body: 'Den freigegebenen Beitrag bereiten wir für Ihre Website oder für Word in Ihrem Browser auf; veröffentlichen tun Sie. Wir fragen nicht nach Ihrem Website-Passwort, und Briefkopf und Logo erreichen unseren Server nicht.',
        tag: 'wir verlangen keinen Zugang',
      },
    ],
  },

  pricing: {
    eyebrow: 'Preise',
    title: (days: number) => `Erst *${days} Tage* testen.`,
    lede: 'Wir fragen nicht nach Kartendaten. Endet der Test, stoppt Ihr Konto von selbst — niemand bucht still etwas ab.',
    cycleLabel: 'Abrechnungszeitraum',
    monthly: 'Monatlich',
    yearly: 'Jährlich',
    yearlyNote: 'bei jährlicher Zahlung zwei Monate geschenkt',
    recommended: 'empfohlen',
    quote: 'Auf Anfrage',
    quoteNote: 'Sprechen wir über die Größe Ihrer Kanzlei.',
    perMonth: '/ Monat',
    yearlyTotal: (total: string) => `${total} ₺ einmal im Jahr, zzgl. MwSt.`,
    monthlyNote: 'monatlich, zzgl. MwSt.',
    trialDays: (days: number) => `${days} Tage kostenlos`,
    noCard: 'keine Kartendaten',
    onboarding: 'Unterstützung bei der Einführung',
    withTeam: 'gemeinsam mit unserem Team',
    seatsSolo: 'Enthalten',
    seatsUnlimited: 'Unbegrenzt viele Nutzer',
    seatsUpTo: (n: number) => `Bis zu ${n} Nutzer`,
    compareTitle: 'Pakete vergleichen',
    compareLede:
      'Solo ist keine beschnittene Fassung: alle Quellen und sämtliche Lese-, Zusammenfassungs- und Beobachtungsfunktionen sind auch dort enthalten. Büro unterscheidet der Versand an Ihre Mandanten aus der Adresse Ihrer Kanzlei und das größere Team.',
    compareTabs: 'Verglichenes Paket',
    compareFeature: 'Funktion',
    compareCaption: 'Vergleich der Pakete Solo, Büro und Partner',
    compareFootnote: 'Preise zzgl. MwSt. · bei jährlicher Zahlung zwei Monate geschenkt · keine Bindung',
    trialFootnote:
      'Der Test gilt {einmal} je E-Mail-Adresse. Am Ende wird nichts automatisch abgebucht; möchten Sie fortfahren, fragen wir dann nach Ihren Zahlungsdaten.',
    yes: 'ja',
    no: 'nein',
    partnerMailSubject: 'Anfrage zum Partner-Paket',
  },

  plans: {
    solo: {
      name: 'Solo',
      tagline: 'Für Einzelkanzleien und kleine Büros',
      features: [
        `Regelmäßige Daten aus ${LIVE_SOURCE_COUNT} Institutionen — darunter Kassationshof, Staatsrat und Parlament`,
        'Acht Formate, Volltext und Zitatprüfung',
        'Zusammenfassungen auf Türkisch, Englisch und Deutsch',
        'Beobachtungsliste: Gesetze über ihre Nummer verfolgen',
        'Lernender Posteingang und die Leiste „Heute“',
        'Compliance-Kalender: Outlook / Google Kalender, Erinnerung 7 Tage und 1 Tag vorher',
        'Export für Ihre Website und für Word, dazu die Wochenübersicht',
        'Vom ersten Tag an gefüllt: die Änderungen dieser Woche und jede noch offene Frist',
      ],
      cta: `${TRIAL.days} Tage kostenlos testen`,
    },
    buro: {
      name: 'Büro',
      tagline: 'Für Kanzleien, die ihren Mandanten aus dem eigenen Konto schreiben',
      features: [
        'Alles aus Solo',
        'Team: die Assistenz bereitet vor, die Kanzlei gibt frei',
        'Versand aus dem eigenen Gmail- oder Outlook- / Microsoft-365-Konto der Kanzlei',
        'Liste mit bis zu 50 Mandanten; Massenimport per Excel / CSV',
        'Zielgruppenauswahl nach Mandantenprofil — die Freigabe umfasst die Empfängerliste',
        'Täglicher oder wöchentlicher Mandantenbrief in der Farbe Ihrer Kanzlei',
        'Freigegebene Übersetzung für Mandanten, die Englisch oder Deutsch lesen',
      ],
      cta: `${TRIAL.days} Tage kostenlos testen`,
    },
    partner: {
      name: 'Partner',
      tagline: 'Für Unternehmensgröße und besondere Anforderungen',
      features: [
        'Alles aus Büro',
        'Unbegrenzt viele Mandanten',
        'Eigene Quellen für Ihre Kanzlei',
        'Eigenes Format und eigene Vorlage',
        'Bevorzugter Support und Einführung',
        'Unternehmensvertrag und Rechnungsstellung',
      ],
      cta: 'Gespräch anfragen',
    },
  },

  capabilities: {
    watch: {
      name: 'Beobachtungsliste',
      short: 'Beobachtungsliste',
      body: 'Wählen Sie die Gesetze, die Sie verfolgen, über ihre Nummer: 6698, 6102, 4857. Jede neue Vorschrift, die auf sie verweist, wird gesondert markiert, und kein Filter kann sie in den Hintergrund schieben.',
    },
    today: {
      name: 'Die Leiste „Heute“',
      short: 'Die Leiste „Heute“',
      body: 'Was auf Ihre Durchsicht wartet, welche Umsetzungsfristen näher rücken, was ein von Ihnen verfolgtes Gesetz berührt und was in den letzten sieben Tagen freigegeben wurde: Sie beginnen den Tag mit vier Zahlen, hinter jeder öffnet sich die zugehörige Liste.',
    },
    'learning-inbox': {
      name: 'Lernender Posteingang',
      short: 'Lernender Posteingang',
      body: 'Beim Schließen eines Dokuments geben Sie den Grund an. War dasselbe Thema oder dieselbe Quelle in dreißig Tagen dreimal ohne Nutzen, fragt das Panel, ob es sie künftig niedriger einstufen soll. Ohne Ihre Zustimmung legt es nichts beiseite; Kritisches fällt nie heraus.',
    },
    languages: {
      name: 'Zusammenfassungen auf Türkisch, Englisch und Deutsch',
      short: 'Zusammenfassungen in drei Sprachen',
      body: 'Lesen Sie jede Zusammenfassung mit einem Klick auf Englisch oder Deutsch. Eine Übersetzung, die nicht jedes Datum und jeden Betrag genau überträgt, wird nicht verwendet.',
    },
    early: {
      name: 'Bevor es Gesetz wird: Entwürfe, Vorlagen, Entscheidungen der Obergerichte',
      short: 'Bevor es Gesetz wird',
      body: 'Gesetzentwürfe im Parlament, zur Stellungnahme veröffentlichte Entwürfe der Behörden, Entscheidungen der großen Kammern von Kassationshof und Staatsrat. Sie können Ihren Mandanten vorbereiten, bevor die Änderung kommt.',
    },
    publish: {
      name: 'Export für Ihre Website und für Word, dazu die Wochenübersicht',
      short: 'Auf Ihrer Website veröffentlichen',
      body: 'Nehmen Sie den freigegebenen Beitrag als HTML, Markdown oder Word mit Briefkopf und fügen Sie ihn in Ihren Beitrag bei WordPress, Wix oder Webflow ein. Die Beiträge einer Woche erscheinen auch als ein einziger Artikel. Auf Ihre Website greifen wir nicht zu.',
    },
    calendar: {
      name: 'Compliance-Kalender und Erinnerungen',
      short: 'Compliance-Kalender und Erinnerungen',
      body: 'Inkrafttretens- und Fristtermine landen in Ihrem Outlook- oder Google-Kalender, mit einer Erinnerung 7 Tage und 1 Tag vorher.',
    },
    'first-day': {
      name: 'Vom ersten Tag an gefüllt: die Änderungen dieser Woche',
      short: 'Vom ersten Tag an gefüllt',
      body: 'Am Tag Ihrer Anmeldung öffnet sich das Panel nicht leer: die Änderungen dieser Woche liegen mit ihren Zusammenfassungen bereit, und daneben jede Vorschrift, deren Umsetzungsfrist noch bevorsteht - gleich wann sie bekannt gemacht wurde. Kein Monatsstapel: das meiste davon wäre längst abgelaufen.',
    },
    'own-mailbox': {
      name: 'Versand aus dem eigenen Gmail- oder Outlook- / Microsoft-365-Konto der Kanzlei',
      short: 'Aus Ihrer eigenen Adresse',
      body: 'Die E-Mail an den Mandanten geht aus der eigenen Adresse Ihrer Kanzlei hinaus. Wir bitten nur um die Erlaubnis zu senden; Ihr Postfach lesen wir nicht, Entwürfe schreiben wir dort nicht.',
    },
    targeting: {
      name: 'Zielgruppenauswahl nach Mandantenprofil',
      short: 'An den richtigen Mandanten',
      body: 'Das Profil wird aus festen Listen gewählt: Thema, Branche, Lizenz, Sprache. Was Investoren betrifft, geht an Investoren, was Gründer betrifft, an Gründer; Ihre Freigabe umfasst auch die Empfängerliste.',
    },
    import: {
      name: 'Massenimport von Mandanten per Excel / CSV',
      short: 'Massenimport per Excel',
      body: 'Laden Sie Ihre Mandantenliste auf einmal aus Excel oder CSV hoch. Die Datei wird auf Ihrem Rechner im Browser gelesen; außer der Adresse verlangen wir keine personenbezogenen Daten, nicht einmal den Namen.',
    },
    cadence: {
      name: 'Täglicher oder wöchentlicher Mandantenbrief',
      short: 'Wöchentlicher Brief',
      body: 'Jeden Abend oder an einem Tag in der Woche: statt fünf einzelner E-Mails erhält Ihr Mandant freitags eine einzige Übersicht. Kritisches geht weiterhin in dem Moment, in dem Sie es freigeben.',
    },
    identity: {
      name: 'Die Markenfarbe Ihrer Kanzlei',
      short: 'Die Farbe Ihrer Kanzlei',
      body: 'Die E-Mails tragen die Farbe Ihrer Kanzlei. Logo, Kanzleiname und Signatur bleiben in Ihrem Browser; auf unserem Server werden sie nicht gespeichert.',
    },
    'client-languages': {
      name: 'Freigegebene Übersetzung für Mandanten, die Englisch oder Deutsch lesen',
      short: 'In der Sprache des Mandanten',
      body: 'Ist die Sprache Ihres Mandanten Englisch oder Deutsch, geht der Text in dieser Sprache hinaus. Haben Sie das Türkische bearbeitet, wird ohne Durchsicht der Übersetzung keine Freigabe erteilt.',
    },
    team: {
      name: 'Team: die Assistenz bereitet vor, die Kanzlei gibt frei',
      short: 'Team: die Assistenz bereitet vor, die Kanzlei gibt frei',
      body: 'In Büro bis zu sechs Personen: die Assistenz bereitet den Entwurf vor und bearbeitet ihn, freigegeben wird er anwaltlich. Wer was und mit welcher Empfängerliste freigegeben hat, ist protokolliert. Solo ist für eine Person.',
    },
  },

  comparison: {
    groups: {
      reading: 'Lesen und Zusammenfassen',
      daily: 'Jeden Tag',
      clients: 'Versand an Mandanten',
      team: 'Team und Service',
    },
    rows: {
      sources: (live: number, viaGazette: number) =>
        `Regelmäßige Daten aus ${live} Institutionen, ${viaGazette} über das Amtsblatt`,
      styles: 'Acht Formate, Volltext und Herkunftsnachweis',
      verification: 'Zitatprüfung: eine ungeprüfte Zusammenfassung geht nicht hinaus',
      drafts: 'Entwurf bearbeiten, freigeben und archivieren',
      'client-count': 'Anzahl der Mandanten',
      unsubscribe:
        'Der Mandant kann sich über den Link in Ihrer E-Mail abmelden; wer sich abmeldet, wird nicht erneut angeschrieben',
      dsr: 'Ein Klick, wenn ein Mandant Auskunft oder Löschung verlangt (KVKK)',
      seats: 'Nutzerplätze',
      cancel: 'Abonnement jederzeit beenden, Benachrichtigungen abschalten — keine Bindung',
      'custom-source': 'Eigene Quellen für Ihre Kanzlei',
      'custom-style': 'Eigenes Format und eigene Vorlage',
      support: 'Bevorzugter Support und Einführung',
      trial: 'Test',
    },
    unlimited: 'Unbegrenzt',
    trial: (days: number) => `${days} Tage, ohne Karte`,
    byArrangement: 'Nach Absprache',
  },

  faq: {
    eyebrow: 'Häufige Fragen',
    title: 'Die *Antwort*, bevor Sie fragen.',
    lede: 'Was eine Kanzlei im ersten Gespräch fragt. Auch die unangenehmen Fragen stehen hier.',
    items: (live: number, viaGazette: number) => [
      {
        q: 'Was ist, wenn die KI etwas falsch zusammenfasst?',
        a: 'Zunächst: keine Zusammenfassung geht unmittelbar an einen Mandanten. Jeder Entwurf kommt zu Ihnen, Sie können ihn bearbeiten, und ohne Freigabe können Sie ihn nicht versenden. Zweitens wird jedes Zitat automatisch mit dem Quelltext verglichen; lässt sich eines nicht bestätigen, erreicht diese Zusammenfassung den Betrieb nie. Der Volltext ist immer einen Klick entfernt.',
      },
      {
        q: 'Gehen die Daten meines Mandanten an die KI?',
        a: 'Nein. Die einzige Eingabe für das Modell sind öffentlich zugängliche Rechtstexte. Die E-Mail-Adresse Ihres Mandanten wird erst im Moment des Versands auf unserem Server eingesetzt; den Namen speichern wir überhaupt nicht. Das ist keine Vorliebe, sondern eine der roten Linien des Systems.',
      },
      {
        q: 'In wessen Namen gehen die E-Mails hinaus?',
        a: 'In Ihrem. Im Paket Büro verbinden Sie Ihr eigenes Gmail- oder Outlook- / Microsoft-365-Konto, und die Nachricht geht aus der eigenen Adresse Ihrer Kanzlei hinaus. Wir bitten nur um die Erlaubnis zu senden — nicht darum, Ihr Postfach zu lesen oder Entwürfe anzulegen.',
      },
      {
        q: 'Wer ist nach KVKK verantwortlich?',
        a: 'Für die Mandantendaten sind Sie verantwortliche Stelle, wir sind Auftragsverarbeiter. Das halten wir in einem Auftragsverarbeitungsvertrag fest (KVKK Art. 12/2): Sie geben ihn einmal im Panel frei, und vorher kann kein Mandantendatensatz angelegt werden.',
      },
      {
        q: 'Wie viele Quellen laufen tatsächlich?',
        a: `${live} Institutionen lesen wir direkt und regelmäßig — das Amtsblatt (samt Sonderausgaben), das Rechtsinformationssystem, die Große Zivilkammer des Kassationshofs, die Plenarkammern des Staatsrats, das Verfassungsgericht, Gesetzentwürfe im Parlament, KVKK, SPK, BDDK, TCMB, GİB (samt der zur Stellungnahme veröffentlichten Entwürfe), SGK und weitere. Weitere ${viaGazette} Institutionen (Wettbewerbsbehörde und SEDDK) verfolgen wir über ihre Bekanntmachungen im Amtsblatt, weil ihre Websites für automatisierten Zugriff gesperrt sind und wir auf ihre Genehmigung warten. KAP und das Handelsregisterblatt fehlen noch; der Abschnitt Quellen nennt den Grund.`,
      },
      {
        q: 'Wie veröffentliche ich einen freigegebenen Beitrag auf meiner eigenen Website?',
        a: 'Neben jedem freigegebenen Beitrag steht eine Schaltfläche „Exportieren“. Bei WordPress, Wix oder Webflow kopieren Sie das HTML, setzen die Überschrift in das Titelfeld und den Text in das Inhaltsfeld — er erscheint im Design Ihrer eigenen Website. Ist Ihre Website selbst programmiert, erhalten Sie eine Markdown-Datei; betreut sie eine Agentur, eine Word-Datei mit Briefkopf. Die Beiträge einer Woche erscheinen auch als ein einziger Übersichtsartikel. Veröffentlichen tun Sie; nach Ihrem Website-Passwort fragen wir nicht.',
      },
      {
        q: 'Kann ich bestimmte Gesetze verfolgen?',
        a: 'Ja. Sie nehmen ein Gesetz über seine Nummer in Ihre Beobachtungsliste auf — 6698, 6102, 4857. Jede neue Vorschrift, die darauf verweist oder es ändert, wird in Ihrem Posteingang gesondert markiert, und kein Prioritätsfilter kann sie in den Hintergrund schieben.',
      },
      {
        q: 'Bekommen meine Mandanten jeden Tag eine E-Mail?',
        a: 'Das entscheiden Sie: jeden Abend oder an einem Tag in der Woche (voreingestellt freitags). Bei der wöchentlichen Einstellung erhält Ihr Mandant die freigegebenen Beiträge der Woche als eine einzige Übersicht. Eine kritische Änderung wartet nicht auf den Rhythmus — sie geht, sobald Sie sie freigeben.',
      },
      {
        q: 'Was passiert, wenn die Website einer Behörde ausfällt?',
        a: 'Wir messen den üblichen Veröffentlichungsrhythmus jeder Quelle; liefert eine Website wiederholt Fehler, weist sie uns ab oder wird ihre Seite unlesbar, erreicht ein Alarm das Telefon unseres Teams und wir stellen eine Zeit lang keine Anfragen mehr. Kehrt die Website zurück, werden die zwischenzeitlichen Veröffentlichungen nachgelesen. Für das Amtsblatt gibt es einen zweiten Weg: öffnet sich das Tagesverzeichnis nicht, lesen wir dieselbe Ausgabe über die Archivseite. Und da Gesetze, Verordnungen und Mitteilungen ohnehin im Amtsblatt erscheinen, erreichen uns diese Texte auch dann über das Amtsblatt, wenn die Website der Behörde ausfällt.',
      },
      {
        q: 'Wie schnell sehen Sie eine neue Veröffentlichung?',
        a: 'Wir lesen jede Institution zu ihren eigenen Veröffentlichungszeiten: das Amtsblatt morgens und abends alle dreißig Minuten, die meisten Behörden werktags während der Dienstzeiten stündlich. Auch außerhalb des Fensters sehen wir seltener nach, denn Behörden veröffentlichen mitunter zu unerwarteter Stunde. Zwischen 00:00 und 06:00 Uhr stellen wir keine Anfragen.',
      },
      {
        q: 'Belasten Sie die Websites der Behörden?',
        a: 'Nein, und wir nehmen das ernst. Pro Domain eine Anfrage zur Zeit, dazwischen mindestens fünf Sekunden, und nur zu den Veröffentlichungszeiten der Institution. Wir beachten robots.txt, geben uns bei jeder Anfrage zu erkennen, und bittet uns eine Behörde aufzuhören, hören wir noch am selben Werktag auf.',
      },
      {
        q: 'Ist das Panel während des Tests leer?',
        a: 'Nein. Am Tag Ihrer Anmeldung liegen die Änderungen dieser Woche mit ihren Zusammenfassungen in Ihrem Posteingang - und daneben jede Vorschrift, deren Umsetzungsfrist noch bevorsteht, gleich wann sie bekannt gemacht wurde. Einen Monatsstapel geben wir nicht: das meiste wäre längst abgelaufen.',
      },
      {
        q: 'Wird am Ende des Tests automatisch abgebucht?',
        a: 'Nein. Zu Beginn des Tests fragen wir nicht nach Kartendaten, also gibt es auch nichts abzubuchen. Läuft die Zeit ab, stoppt Ihr Konto; möchten Sie fortfahren, fragen wir dann nach Ihren Zahlungsdaten.',
      },
      {
        q: 'Kann ich jederzeit aufhören?',
        a: 'Ja, es gibt keine Bindung. Im Monatspaket endet es zum Ende des Zeitraums. Sie können Ihre Daten exportieren und ihre Löschung verlangen; trifft ein Löschverlangen ein, hören die Mandantenadressen auf, Adressen zu sein, und es bleibt nur der Einwilligungsnachweis als Beleg.',
      },
    ],
  },

  closing: {
    title: 'Wer liest morgen früh das *Amtsblatt?*',
    text: (days: number) =>
      `Testen Sie ${days} Tage lang kostenlos. Wir fragen nicht nach Kartendaten, es gibt nichts einzurichten, und Sie können jederzeit aufhören.`,
    cta: (days: number) => `${days} Tage kostenlos testen`,
    write: 'Schreiben Sie uns',
    mailSubject: 'Zu Mevzudar',
  },

  footer: {
    tagline:
      'Wir verfolgen das türkische Recht jeden Tag, fassen es so zusammen, wie eine Kanzlei es schreiben würde, und bringen es nur mit Ihrer Freigabe zu Ihrem Mandanten.',
    product: 'Produkt',
    company: 'Unternehmen',
    legal: 'Rechtliches',
    productLinks: [
      { id: 'nasil', label: 'Wie es funktioniert' },
      { id: 'kaynaklar', label: 'Quellen' },
      { id: 'stiller', label: 'Formate' },
      { id: 'fiyat', label: 'Preise' },
      { id: 'sss', label: 'Häufige Fragen' },
    ],
    companyLinks: [
      { href: '/guvenlik', label: 'Sicherheit' },
      { href: '/bot', label: 'Unser Crawler' },
      { href: '/iletisim', label: 'Kontakt und Impressum' },
      { href: '/yasal/alt-isleyenler', label: 'Unterauftragsverarbeiter' },
    ],
    legalLinks: [
      { href: '/yasal/kullanim-kosullari', label: 'Nutzungsbedingungen' },
      { href: '/yasal/kvkk-aydinlatma', label: 'KVKK-Informationstext' },
      { href: '/yasal/gizlilik', label: 'Datenschutzerklärung' },
      { href: '/yasal/cerez-politikasi', label: 'Cookie-Richtlinie' },
      { href: '/yasal/veri-isleme-sozlesmesi', label: 'Auftragsverarbeitungsvertrag' },
      { href: '/yasal', label: 'Alle Rechtstexte' },
    ],
    legalNote: 'Die Rechtstexte werden auf Türkisch veröffentlicht und sind in türkischer Sprache verbindlich.',
    rights: (year: number, name: string) => `© ${year} ${name}. Alle Rechte vorbehalten.`,
    cookiePreferences: 'Cookie-Einstellungen',
    kvkkRequest: 'KVKK-Antrag',
    disclaimer: 'Mevzudar erbringt keine Rechtsberatung; es verfolgt Rechtsvorschriften und fasst sie zusammen.',
  },

  cookies: COOKIE_COPY.de,

  auth: {
    legalNav: { terms: 'Bedingungen', kvkk: 'KVKK', contact: 'Kontakt', label: 'Rechtliches' },
    signUp: {
      metaTitle: 'Kostenlos testen',
      metaDescription: (days: number) => `${days} Tage kostenlos. Wir fragen nicht nach Kartendaten.`,
      title: (days: number) => `${days} Tage kostenlos testen`,
      lede: 'Melden Sie sich mit Ihrem Google-Konto an, damit ist die Registrierung erledigt. Wir fragen nicht nach Kartendaten; endet der Test, stoppt Ihr Konto von selbst.',
      haveAccount: 'Sie haben bereits ein Konto?',
      signIn: 'Anmelden',
      google: 'Mit Google fortfahren',
      notes: [
        'Für Mevzudar legen Sie kein eigenes Passwort an. Die Anmeldung läuft immer über Ihr Google-Konto — es gibt kein Passwort, das vergessen, abfließen oder weitergegeben werden könnte.',
        'Der kostenlose Test gilt {einmal} je E-Mail-Adresse. Auch wenn Sie Ihr Konto löschen, öffnet sich mit derselben Adresse kein zweiter Test.',
        'Wir fragen nicht nach Kanzleinamen, Anschrift oder Rechnungsdaten. Nach der Anmeldung laden Sie Ihr Team aus dem Panel ein.',
      ],
      terms: [
        { text: 'Mit dem Fortfahren akzeptieren Sie die ' },
        { text: 'Nutzungsbedingungen', href: '/yasal/kullanim-kosullari' },
        { text: '. Wie Ihre personenbezogenen Daten verarbeitet werden, erklärt der ' },
        { text: 'KVKK-Informationstext', href: '/yasal/kvkk-aydinlatma' },
        { text: ', die Cookies erklärt die ' },
        { text: 'Cookie-Richtlinie', href: '/yasal/cerez-politikasi' },
        { text: '. Bevor Sie Ihren Mandanten E-Mails senden, geben Sie zusätzlich den ' },
        { text: 'Auftragsverarbeitungsvertrag', href: '/yasal/veri-isleme-sozlesmesi' },
        { text: ' frei.' },
      ],
    },
    signIn: {
      metaTitle: 'Anmelden',
      title: 'Willkommen zurück',
      lede: 'Zurück in den Posteingang Ihrer Kanzlei.',
      noAccount: 'Noch kein Konto?',
      trial: (days: number) => `${days} Tage kostenlos testen`,
      google: 'Mit Google anmelden',
      noPassword: [
        {
          text: 'Mevzudar hat kein eigenes Passwort. Sie melden sich immer mit Google an; deshalb gibt es hier auch kein Passwort zurückzusetzen. Braucht jemand anderes aus Ihrer Kanzlei Zugang, laden Sie ihn über die ',
        },
        { text: 'Teamseite', href: '/panel/uyeler' },
        { text: ' ein.' },
      ],
      terms: [
        { text: 'Mit der Anmeldung akzeptieren Sie die ' },
        { text: 'Nutzungsbedingungen', href: '/yasal/kullanim-kosullari' },
        { text: ' · ' },
        { text: 'KVKK-Informationstext', href: '/yasal/kvkk-aydinlatma' },
      ],
      signedOut: 'Sie haben sich abgemeldet. Ihre Sitzung auf diesem Gerät ist beendet.',
      asideEyebrow: 'Heute',
      asideTitle: 'Das Amtsblatt ist heute Morgen *erschienen*.',
      asideText:
        'Die Änderungen, die Sie betreffen, sind herausgetrennt und warten samt Volltext in Ihrem Posteingang. In welchem Format Sie die Zusammenfassung möchten, entscheiden Sie; ohne Ihre Freigabe geht nichts an irgendjemanden.',
    },
    plan: {
      which: 'Welches Paket möchten Sie testen?',
      see: 'Pakete ansehen',
      trial: (name: string, days: number) => `${name} · ${days} Tage kostenlos`,
      then: (price: string, yearly: boolean) => `danach ${price} ₺/Monat${yearly ? ' · jährliche Zahlung' : ''}`,
      change: 'ändern',
      includedIn: (name: string) => `im Test von ${name} enthalten`,
      asideTitle: (days: number, name: string) => `${days} Tage, ${name} vollständig.~*Keine Kartendaten.*`,
      deliversNote:
        'Während des Tests können Sie Ihren Mandanten tatsächlich E-Mails senden — aber erst, nachdem Sie den Auftragsverarbeitungsvertrag freigegeben haben und jeden Entwurf samt Empfängerliste selbst freigeben. Ohne Freigabe geht keine Nachricht hinaus.',
      soloNote:
        'Der Versand an Mandanten gehört zum Paket Büro. Während des Tests können Sie jederzeit kostenlos zu Büro wechseln.',
    },
  },
};
