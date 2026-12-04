import type { OperationsSnapshot } from './operations';

/**
 * The operations brain: from what the system says to what is wrong, what it
 * means, and what can be done about it.
 *
 * The snapshot is evidence; this turns it into problems, each one carrying its
 * runbook entry - what it means, where to look first, which intervention fits -
 * and a brief that can be handed to Claude word for word. The panel draws these;
 * nothing here renders anything, so every rule is a function a test can call.
 *
 * Severity is how soon a person must act, not how alarming it sounds:
 *   p1 - now: something is broken or a legal clock has run out
 *   p2 - today: it will break, or it is broken quietly
 *   p3 - know: worth a look, costs nothing to wait
 *
 * Deliberately no model call anywhere in this: the brain's judgment is the
 * operator's and Claude's, in the operator's own session. The panel costs
 * nothing to run and can advise nothing it has not been told.
 */

export type Severity = 'p1' | 'p2' | 'p3';
export type Area = 'veri' | 'sistem' | 'gönderim' | 'kvkk' | 'güvenlik' | 'yapılandırma' | 'müşteri';

export interface Action {
  /** The exact command, with the target filled in where the panel knows it. */
  command: string;
  whenTr: string;
}

export interface RunbookEntry {
  meaningTr: string;
  firstChecksTr: string[];
  actions: Action[];
}

export interface Problem {
  id: string;
  severity: Severity;
  area: Area;
  titleTr: string;
  /** What we see, as facts - the lines a brief carries. */
  facts: string[];
  runbook: RunbookEntry;
}

const ACT = 'npm run ops:act --';

/** A command Claude can run once the operator has said so; the why is theirs. */
function act(action: string, target: string, whenTr: string): Action {
  const aim = target === '-' ? '' : ` ${target}`;
  return { command: `${ACT} ${action}${aim} --as claude --why "<talimatınız>"`, whenTr };
}

// ------------------------------------------------------------------ runbook

function alertEntry(key: string, messageTr: string): { area: Area; titleTr: string; runbook: RunbookEntry } {
  if (key.endsWith(':silence')) {
    const source = key.slice(0, -':silence'.length);
    return {
      area: 'veri',
      titleTr: `${source}: kaynak sustu`,
      runbook: {
        meaningTr:
          'Bu kaynaktan, kendi yayın ritminin birkaç katı süredir yeni belge gelmiyor. Ya kurum gerçekten yayımlamıyor (tatil, dönem sonu) ya da ayrıştırıcı sayfanın değişen yapısını okuyamıyor — ikincisi hatasız susar, bu yüzden bu alarm var.',
        firstChecksTr: [
          'Kurumun sitesini tarayıcıda açın: son duyuru tarihi bizim son belgemizden yeni mi?',
          'Panodaki "Kaynaklar" satırı: istekler hatasız mı (200) yoksa hata mı veriyor?',
          'Yeni duyuru varsa ayrıştırıcı bozuk demektir: kaydedilmiş bir örnek sayfayla adaptör testi yazılır.',
        ],
        actions: [
          act('source-crawl', source, 'Kurumda yeni yayın var ve bir kez daha denemek istiyorsanız.'),
          act('alert-resolve', key, 'Kurum gerçekten yayımlamıyorsa (tatil vb.) ve alarm yersizse.'),
        ],
      },
    };
  }

  const deadLetter = /^queue:([a-z]+):dead_letter$/.exec(key);
  if (deadLetter) {
    const queue = deadLetter[1] ?? '';
    const msg = /\(([a-z]+:\d+)\)/.exec(messageTr)?.[1];
    return {
      area: queue === 'deliver' ? 'gönderim' : 'veri',
      titleTr: `Kuyruk ${queue}: bir iş beş denemede öldü`,
      runbook: {
        meaningTr:
          'Bir iş beş kez denendi ve her seferinde başarısız oldu; kendiliğinden bir daha denenmeyecek. Sebep düzelmeden yeniden denemek aynı hatayı üretir.',
        firstChecksTr: [
          'Alarm metnindeki "Sebep" satırı: geçici mi (bağlantı, zaman aşımı) yoksa kalıcı mı (işleyici yok, veri hatalı)?',
          'Tarama kuyruğundaysa: eski bir zamanlama tiki olabilir; kaynağı yeniden taratmak daha doğrudur.',
          'Gönderim kuyruğundaysa: büronun posta kutusu bağlantısı ve müvekkilin çıkış durumu.',
        ],
        actions: [
          ...(msg ? [act('dead-letter-retry', msg, 'Sebep giderildiyse, aynı işi bir kez daha denemek için.')] : []),
          act('alert-resolve', key, 'İş artık gereksizse (ör. bayat bir tarama tiki ya da test mesajı).'),
        ],
      },
    };
  }

  if (key.startsWith('partner:inquiry:')) {
    return {
      area: 'müşteri',
      titleTr: 'Partner görüşme talebi',
      runbook: {
        meaningTr: 'Bir büro Partner paketi için görüşme istedi. Bu bir arıza değil, satış: aynı gün dönülmesi beklenir.',
        firstChecksTr: ['Talep kaydındaki kullanıcı sayısı ve iletişim tercihi (panel → Üyeler → Partner talebi).'],
        actions: [act('alert-resolve', key, 'Büroyla iletişime geçildiyse.')],
      },
    };
  }

  if (key === 'notify:not-configured') {
    return {
      area: 'yapılandırma',
      titleTr: 'Hukukçu bildirimleri gönderilemiyor (SMTP yok)',
      runbook: {
        meaningTr:
          'Avukatlara giden bildirimler (onay bekleyen taslak, süre hatırlatması, davet) için e-posta sunucusu tanımlı değil. Bildirim fazına kadar bilinçli olarak böyle.',
        firstChecksTr: ['SMTP_URL ve NOTIFY_FROM_ADDRESS .env’de dolu mu? Türkiye’de bir sağlayıcı seçilmesi bekleniyor.'],
        actions: [],
      },
    };
  }

  return {
    area: 'sistem',
    titleTr: messageTr.split(/[.:]/)[0]?.slice(0, 80) || key,
    runbook: {
      meaningTr: 'Bu alarm türü için henüz bir rehber yazılmadı; metni aşağıda.',
      firstChecksTr: ['Alarm metni ve ne zamandan beri sürdüğü.', '`npm run ops:status` çıktısı.'],
      actions: [act('alert-resolve', key, 'Sebep bilinip giderildiyse.')],
    },
  };
}

// ----------------------------------------------------------------- problems

const SEVERITY_ORDER: Record<Severity, number> = { p1: 0, p2: 1, p3: 2 };

function severityOf(alertSeverity: string): Severity {
  return alertSeverity === 'p1' ? 'p1' : alertSeverity === 'p3' ? 'p3' : 'p2';
}

function minutesSince(iso: string | null | undefined, now: Date): number | null {
  if (!iso) return null;
  return Math.round((now.getTime() - new Date(iso).getTime()) / 60_000);
}

function hours(minutes: number): string {
  if (minutes < 90) return `${minutes} dk`;
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return m === 0 ? `${h} sa` : `${h} sa ${m} dk`;
}

/**
 * Everything the operator should know about, most urgent first.
 *
 * Built from four kinds of evidence: the watchman's findings (the system says
 * it is not working), open alerts (a person has been told), what the processes
 * report about themselves (a setting, a freeze), and counts that cross a line
 * (a stuck delivery, a legal deadline passed).
 */
export function problemsFrom(snapshot: OperationsSnapshot, now: Date = new Date()): Problem[] {
  const out: Problem[] = [];
  const system = snapshot.system;
  const worker = system?.worker?.detail ?? {};

  for (const finding of snapshot.findings) {
    out.push({
      id: `finding:${finding.slice(0, 60)}`,
      severity: 'p1',
      area: 'sistem',
      titleTr: finding,
      facts: [finding],
      runbook: {
        meaningTr:
          'Nöbetçi (app.watchdog_findings) sistemin bir parçasının çalışmadığını söylüyor: işçi haber vermiyor, kuyruk birikiyor ya da gece sessiz kalması gerekirken istek atılıyor.',
        firstChecksTr: [
          'İşçi süreci çalışıyor mu? Bilgisayar uyudu mu? (Panodaki "Sistem" bölümü: uyku kesintileri.)',
          '`npm run ops:status` — kuyruklar ve işçiler bölümü.',
        ],
        actions: [act('watchdog-run', '-', 'Durumu düzelttikten sonra nöbetçinin yeniden bakması için.')],
      },
    });
  }

  for (const alert of snapshot.alerts) {
    const entry = alertEntry(alert.dedupeKey ?? alert.id, alert.messageTr);
    out.push({
      id: `alert:${alert.dedupeKey ?? alert.id}`,
      severity: severityOf(alert.severity),
      area: entry.area,
      titleTr: entry.titleTr,
      facts: [
        alert.messageTr,
        `İlk görülme: ${new Date(alert.firstSeenAt).toLocaleString('tr-TR', { timeZone: 'Europe/Istanbul' })} · ${alert.occurrenceCount}. kez`,
        `Alarm anahtarı: ${alert.dedupeKey ?? alert.id}`,
        ...(alert.notified ? [] : ['Bu alarm hiç kimseye gönderilmedi (Telegram tanımlı mı?).']),
      ],
      runbook: entry.runbook,
    });
  }

  for (const finding of system?.security ?? []) {
    out.push({
      id: `security:${finding}`,
      severity: 'p1',
      area: 'güvenlik',
      titleTr: finding,
      facts: [finding],
      runbook: {
        meaningTr:
          'Şemada bir güvenlik kuralı delinmiş: kiracı ayrımı, API rolünün erişimi ya da herkese açık bir fonksiyon. Bunlar düzeltilmeden bekletilmez.',
        firstChecksTr: ['`npm run db:audit` — ayrıntı ve kabul listesi.', 'Son uygulanan migration (Sistem bölümünde).'],
        actions: [],
      },
    });
  }

  // --- what the worker says about itself
  const reportedAgo = minutesSince(system?.worker?.reportedAt, now);
  if (reportedAgo === null || reportedAgo > 5) {
    out.push({
      id: 'worker:silent',
      severity: 'p1',
      area: 'sistem',
      titleTr: reportedAgo === null ? 'İşçi hiç rapor vermedi' : `İşçi ${hours(reportedAgo)}dır rapor vermiyor`,
      facts: [reportedAgo === null ? 'worker_heartbeats’te yapılandırma raporu yok.' : `Son rapor ${hours(reportedAgo)} önce.`],
      runbook: {
        meaningTr:
          'İşçi süreci ya çalışmıyor ya da veritabanına ulaşamıyor. İşçi yoksa hiçbir kaynak taranmaz, hiçbir e-posta gitmez, nöbetçinin alarmları Telegram’a iletilmez.',
        firstChecksTr: [
          'Süreç çalışıyor mu? (Yerelde: `npm run worker:dev`; sunucuda: servis durumu.)',
          'Bilgisayar uyku modunda mı? Bu makine sunucu değil (kontrol listesi §3.6).',
        ],
        actions: [],
      },
    });
  }

  const gaps = worker.sleep?.gaps24h ?? [];
  if (gaps.length > 0) {
    const longest = gaps[0];
    out.push({
      id: 'worker:slept',
      severity: 'p2',
      area: 'sistem',
      titleTr: `İşçi son 24 saatte ${gaps.length} kez uyutuldu${longest ? `, en uzunu ${hours(longest.minutes)}` : ''}`,
      facts: gaps.map(
        (g) =>
          `${hours(g.minutes)} donuk kaldı, ${new Date(g.endedAt).toLocaleString('tr-TR', { timeZone: 'Europe/Istanbul' })}’de uyandı`,
      ),
      runbook: {
        meaningTr:
          'Süreç ölmedi ama dondu: makine uyudu. Donukken yayın pencereleri kaçar ve uyanınca zamanlama tikleri bayat diye atılır. Ölü adam düğmesi bunu görmez, çünkü süreç canlı görünür.',
        firstChecksTr: ['Makinenin güç ayarları (uyku kapalı mı?).', 'Kalıcı çözüm: uyumayan bir sunucu (kontrol listesi §3.6, sunucu fazı).'],
        actions: [],
      },
    });
  }

  if (worker.paidWorkPaused === true) {
    out.push({
      id: 'config:paid-work-paused',
      severity: 'p3',
      area: 'yapılandırma',
      titleTr: 'Para harcayan işler durdurulmuş (PAID_WORK_PAUSED)',
      facts: ['Tarama ve çeviri çalışmıyor; kuyruklar, saklama ve nöbetçi çalışıyor.'],
      runbook: {
        meaningTr:
          'Lansmana kadar bilerek açık: model çağrısı yapılmaz. Canlıya çıkış günü kaldırılmazsa hiçbir kaynak taranmaz ve ürün sessizce çalışmaz (kontrol listesi §3.7).',
        firstChecksTr: ['Canlıya çıkıldı mı? Çıkıldıysa .env’den kaldırılıp işçi yeniden başlatılır.'],
        actions: [],
      },
    });
  }

  if (worker.telegram === false) {
    out.push({
      id: 'config:no-telegram',
      severity: 'p1',
      area: 'yapılandırma',
      titleTr: 'Alarmların gideceği yer yok (Telegram tanımsız)',
      facts: ['TELEGRAM_BOT_TOKEN ya da TELEGRAM_CHAT_IDS boş.'],
      runbook: {
        meaningTr: 'Nöbetçi alarm yazmaya devam eder ama kimse duymaz. Bu panoya bakılmadıkça hiçbir arıza fark edilmez.',
        firstChecksTr: ['.env’deki iki değişken; `npm run telegram:kur`.'],
        actions: [],
      },
    });
  }

  if (worker.deadMansSwitch === false) {
    out.push({
      id: 'config:no-dead-mans-switch',
      severity: 'p2',
      area: 'yapılandırma',
      titleTr: 'Ölü adam düğmesi yok (HEALTHCHECK_PING_URL)',
      facts: ['İşçi tümden ölürse bunu dışarıdan haber verecek bir şey yok.'],
      runbook: {
        meaningTr:
          'Nöbetçi sistemin içinde çalışır; sistem ölürse kendi ölümünü bildiremez. Dışarıdaki bir izleme servisi düzenli sinyal bekler, gelmeyince haber verir. Sunucu fazının parçası.',
        firstChecksTr: ['healthchecks.io benzeri bir servis ve .env’de HEALTHCHECK_PING_URL.'],
        actions: [],
      },
    });
  }

  if (worker.smtp === false && !snapshot.alerts.some((a) => a.dedupeKey === 'notify:not-configured')) {
    out.push({
      id: 'config:no-smtp',
      severity: 'p3',
      area: 'yapılandırma',
      titleTr: 'Hukukçu bildirimleri kapalı (SMTP yok)',
      facts: ['Taslak bildirimi, süre hatırlatması ve davet e-postası gitmiyor.'],
      runbook: alertEntry('notify:not-configured', '').runbook,
    });
  }

  if (snapshot.api && snapshot.api.googleOAuth === false) {
    out.push({
      id: 'config:no-google',
      severity: 'p1',
      area: 'yapılandırma',
      titleTr: 'Google girişi ve Gmail bağlantısı kapalı',
      facts: ['API’de GOOGLE_OAUTH_CLIENT_ID / SECRET ya da TOKEN_ENCRYPTION_KEY eksik.'],
      runbook: {
        meaningTr: 'Kimse kaydolamaz, giremez ve büro Gmail’ini bağlayamaz.',
        firstChecksTr: ['API’nin .env’i ve API başlarken yazdığı uyarı satırları.'],
        actions: [],
      },
    });
  }

  // --- the database
  const ours = (system?.database?.sessions ?? [])
    .filter((s) => s.role === 'postgres' || s.role === 'mr_app')
    .reduce((sum, s) => sum + s.count, 0);
  const limit = system?.database?.sessionLimit ?? 15;
  if (ours >= limit - 3) {
    out.push({
      id: 'db:sessions',
      severity: ours >= limit ? 'p1' : 'p2',
      area: 'sistem',
      titleTr: `Veritabanı oturumları sınıra yakın: ${ours}/${limit}`,
      facts: (system?.database?.sessions ?? []).map((s) => `${s.role}: ${s.count}`),
      runbook: {
        meaningTr:
          'Oturum havuzu on beş bağlantıya izin veriyor; aşılınca yeni bağlantı EMAXCONNSESSION ile reddedilir ve işler rastgele başarısız olur.',
        firstChecksTr: ['Aynı anda çalışan işçi/API/test süreçleri (Windows’ta kapanmamış eski node süreçleri dahil).'],
        actions: [],
      },
    });
  }

  // --- sending
  const deliveries = system?.deliveries;
  if (deliveries && deliveries.stuck > 0) {
    out.push({
      id: 'deliveries:stuck',
      severity: 'p1',
      area: 'gönderim',
      titleTr: `${deliveries.stuck} gönderim yarım kaldı (30 dakikadır "gönderiliyor")`,
      facts: [`Takılan: ${deliveries.stuck}`],
      runbook: {
        meaningTr:
          'Bir gönderim üstlenildi ama bitmedi: işçi gönderirken öldü ya da sağlayıcı cevap vermedi. Müvekkile gidip gitmediği belirsizdir; körlemesine yeniden göndermek iki kez yazmak olabilir.',
        firstChecksTr: ['Büronun posta kutusundaki "Gönderilmiş" klasörü.', 'İşçi günlüğünde deliver satırları.'],
        actions: [],
      },
    });
  }
  if (deliveries && deliveries.unsent > 0) {
    out.push({
      id: 'deliveries:unsent',
      severity: 'p2',
      area: 'gönderim',
      titleTr: `${deliveries.unsent} onaylı gönderim kuyruğa yazılamamış`,
      facts: [`Kuyruğa girmeyi bekleyen: ${deliveries.unsent}`],
      runbook: {
        meaningTr: 'On dakikalık süpürme bunları kendiliğinden kuyruğa alır; birikiyorsa süpürme ya da işçi çalışmıyor.',
        firstChecksTr: ['cron işi requeue-unsent-deliveries.'],
        actions: [act('deliveries-sweep', '-', 'Süpürmeyi beklemeden şimdi kuyruğa almak için.')],
      },
    });
  }
  if (deliveries && deliveries.failed24h > 0) {
    out.push({
      id: 'deliveries:failed',
      severity: 'p2',
      area: 'gönderim',
      titleTr: `Son 24 saatte ${deliveries.failed24h} gönderim başarısız`,
      facts: [`Başarısız ya da geri dönen: ${deliveries.failed24h}`],
      runbook: {
        meaningTr: 'Sağlayıcı reddetti ya da adres geri döndü. Geri dönen adres bastırma listesine girer ve bir daha yazılmaz.',
        firstChecksTr: ['deliveries.failure_reason; büronun posta kutusu bağlantısı hâlâ geçerli mi?'],
        actions: [],
      },
    });
  }

  // --- KVKK: a legal clock
  const kvkk = system?.kvkk;
  if (kvkk && kvkk.overdue > 0) {
    out.push({
      id: 'kvkk:overdue',
      severity: 'p1',
      area: 'kvkk',
      titleTr: `${kvkk.overdue} KVKK başvurusunun yasal süresi geçti`,
      facts: [`Açık başvuru: ${kvkk.open}, süresi geçen: ${kvkk.overdue}`],
      runbook: {
        meaningTr: 'KVKK m.13: başvuru otuz gün içinde cevaplanır. Süre geçtiyse büro (veri sorumlusu) yükümlülüğünü aşmıştır; büroya hemen haber verilir.',
        firstChecksTr: ['Hangi büronun başvurusu (panelde büro kendi başvurularını görür).'],
        actions: [],
      },
    });
  } else if (kvkk && kvkk.nextDueAt) {
    const left = minutesSince(kvkk.nextDueAt, now);
    if (left !== null && -left < 3 * 24 * 60) {
      out.push({
        id: 'kvkk:due-soon',
        severity: 'p2',
        area: 'kvkk',
        titleTr: 'Bir KVKK başvurusunun süresi üç günden az',
        facts: [`Açık başvuru: ${kvkk.open}`],
        runbook: {
          meaningTr: 'Yasal otuz günlük süre dolmak üzere; büro henüz cevaplamadı.',
          firstChecksTr: ['Büroya hatırlatma (bildirim fazında otomatik olacak).'],
          actions: [],
        },
      });
    }
  }

  // --- the dead, grouped per queue
  const byQueue = new Map<string, number[]>();
  for (const letter of system?.deadLetters ?? []) {
    byQueue.set(letter.queue, [...(byQueue.get(letter.queue) ?? []), letter.msgId]);
  }
  for (const [queue, ids] of byQueue) {
    if (snapshot.alerts.some((a) => a.dedupeKey === `queue:${queue}:dead_letter`)) continue;
    out.push({
      id: `dead:${queue}`,
      severity: 'p3',
      area: queue === 'deliver' ? 'gönderim' : 'veri',
      titleTr: `Kuyruk ${queue}: son 7 günde ${ids.length} iş beş denemede öldü`,
      facts: ids.map((id) => `${queue}:${id}`),
      runbook: alertEntry(`queue:${queue}:dead_letter`, `(${queue}:${ids[0] ?? 0})`).runbook,
    });
  }

  // --- the firms, as numbers
  const drafts = system?.drafts;
  if (drafts && drafts.oldestAwaitingHours !== null && drafts.oldestAwaitingHours > 48) {
    out.push({
      id: 'drafts:waiting',
      severity: 'p3',
      area: 'müşteri',
      titleTr: `${drafts.awaitingReview} taslak incelenmeyi bekliyor; en eskisi ${Math.round(drafts.oldestAwaitingHours / 24)} gün`,
      facts: [`Bekleyen: ${drafts.awaitingReview}`],
      runbook: {
        meaningTr: 'Bürolar taslaklara bakmıyor: ya bildirim gitmiyor (SMTP) ya da ürün kullanılmıyor. Arıza değil, sinyal.',
        firstChecksTr: ['Hukukçu bildirimleri açık mı?', 'Hangi paket, hangi büro türü (sayılarla).'],
        actions: [],
      },
    });
  }
  const customers = system?.customers;
  if (customers && customers.trialsEndingIn48h > 0) {
    out.push({
      id: 'customers:trials-ending',
      severity: 'p3',
      area: 'müşteri',
      titleTr: `${customers.trialsEndingIn48h} denemenin süresi 48 saat içinde bitiyor`,
      facts: [`Denemede: ${customers.trialing}, ödeyen: ${customers.active}`],
      runbook: {
        meaningTr: 'Satın alma kararı anı. Arıza değil; ödeme bağlandığında dönüşüm burada ölçülür.',
        firstChecksTr: [],
        actions: [],
      },
    });
  }

  return out.sort((a, b) => SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity]);
}

/** One sentence for the top of the page. */
export function verdictFrom(problems: Problem[]): { tone: 'good' | 'warn' | 'bad'; sentence: string } {
  const urgent = problems.filter((p) => p.severity === 'p1').length;
  const today = problems.filter((p) => p.severity === 'p2').length;
  if (urgent > 0) return { tone: 'bad', sentence: `${urgent} acil sorun var${today ? `, ${today} tanesi bugün bakılmalı` : ''}.` };
  if (today > 0) return { tone: 'warn', sentence: `Acil bir şey yok; ${today} sorun bugün bakılmalı.` };
  return { tone: 'good', sentence: problems.length ? 'Her şey çalışıyor; birkaç bilgi notu var.' : 'Her şey çalışıyor.' };
}

/**
 * The brief: a problem, handed to Claude in one paste.
 *
 * Written for a reader who has the repository and the database but not the
 * panel: what is wrong, the evidence, what the runbook says, which
 * interventions exist - and the rules of engagement, so that the answer is a
 * diagnosis and a proposal, and nothing is changed before the operator says so.
 */
export function briefFor(problem: Problem, snapshot: OperationsSnapshot, now: Date = new Date()): string {
  const worker = snapshot.system?.worker?.detail ?? {};
  const flags = [
    `para anahtarı ${worker.paidWorkPaused ? 'KAPALI (model çağrısı yok)' : 'açık'}`,
    `SMTP ${worker.smtp ? 'var' : 'yok'}`,
    `Telegram ${worker.telegram ? 'var' : 'yok'}`,
    `ölü adam düğmesi ${worker.deadMansSwitch ? 'var' : 'yok'}`,
  ].join(' · ');

  const lines = [
    `# Mevzudar arıza panosu — olay`,
    '',
    `**${problem.titleTr}**`,
    `Önem: ${problem.severity.toUpperCase()} · Alan: ${problem.area} · Pano okundu: ${now.toLocaleString('tr-TR', { timeZone: 'Europe/Istanbul' })}`,
    '',
    '## Ne görüyoruz',
    ...problem.facts.map((f) => `- ${f}`),
    '',
    '## Rehber ne diyor',
    problem.runbook.meaningTr,
    ...(problem.runbook.firstChecksTr.length
      ? ['', 'İlk bakılacaklar:', ...problem.runbook.firstChecksTr.map((c) => `- ${c}`)]
      : []),
    '',
    '## Olası müdahaleler (yalnızca onayımla)',
    ...(problem.runbook.actions.length
      ? problem.runbook.actions.map((a) => `- \`${a.command}\` — ${a.whenTr}`)
      : ['- Bu sorun için hazır bir müdahale yok; teşhis ve kod/yapılandırma değişikliği gerekebilir.']),
    '',
    '## Sistemin durumu',
    `- İşçi: ${flags}`,
    `- Son migration: ${snapshot.system?.database?.lastMigration ?? '—'}`,
    `- Son tarama: ${snapshot.totals.lastAttemptAt ?? '—'} · son belge: ${snapshot.totals.lastDocumentAt ?? '—'}`,
    '',
    '## Senden istediğim',
    'Teşhis et: kodu, veritabanını ve `npm run ops:status` çıktısını oku. Ne olduğunu ve ne önerdiğini söyle.',
    'Bir müdahale gerekiyorsa önce ne yapacağını yaz; benim onayımla `--as claude` ve benim talimatımla `--why` vererek çalıştır.',
    'Para harcayan hiçbir şey yapma (model çağrısı, PAID_WORK_PAUSED’ı kaldırmak) ve canlı veride geri alınamayan bir şey yapma.',
  ];
  return lines.join('\n');
}
