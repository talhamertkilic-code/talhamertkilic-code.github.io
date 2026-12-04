import type { OperationsSnapshot } from './operations';

/**
 * The operations brain: from what the system says to what is wrong, what it
 * means, and what to do about it - in words a firm's owner reads, not a
 * developer's.
 *
 * The first version spoke in the system's own names ("mevzuat-bilgi-sistemi:
 * kaynak sustu", "Kuyruk crawl: bir iş beş denemede öldü", "p2") and its owner
 * said, fairly, that looking at it told him very little. So every problem now
 * carries a plain title with the institution's real name, one sentence for
 * "what happened" and one for "what to do", and keeps the technical evidence -
 * keys, commands, runbook - one click further down, where Claude and the
 * terminal need it.
 *
 * Severity is how soon somebody must act:
 *   p1 (Hemen) - something is broken, or a legal clock has run out
 *   p2 (Bugün) - it will break, or it is broken quietly
 *   p3 (Bilgi) - worth knowing; costs nothing to wait
 *
 * No model call anywhere in this: the panel costs nothing to run, and the
 * judgment is the operator's and Claude's, in the operator's own session.
 */

export type Severity = 'p1' | 'p2' | 'p3';
export type Area = 'veri' | 'sistem' | 'gönderim' | 'kvkk' | 'güvenlik' | 'yapılandırma' | 'müşteri';

export const SEVERITY_WORD: Record<Severity, string> = { p1: 'Hemen', p2: 'Bugün', p3: 'Bilgi' };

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
  /** What a person reads first: plain Turkish, real names. */
  titleTr: string;
  /** Ne oldu? One sentence. */
  whatTr: string;
  /** Ne yapmalı? One sentence. */
  todoTr: string;
  /** The evidence, as the system states it - for the brief and the details. */
  facts: string[];
  runbook: RunbookEntry;
}

const ACT = 'npm run ops:act --';

/** A command Claude can run once the operator has said so; the why is theirs. */
function act(action: string, target: string, whenTr: string): Action {
  const aim = target === '-' ? '' : ` ${target}`;
  return { command: `${ACT} ${action}${aim} --as claude --why "<talimatınız>"`, whenTr };
}

/** What each queue does, in the words of the person reading the panel. */
const QUEUE_TR: Record<string, string> = {
  crawl: 'kaynak taraması',
  deliver: 'müvekkil e-postası',
  fanout: 'bürolara dağıtım',
  notify: 'bildirim ve bakım',
  retention: 'eski kayıtları temizleme',
  summarise: 'çeviri',
};

type Names = (sourceKey: string) => string;

// ------------------------------------------------------------------ runbook

interface Explained {
  area: Area;
  titleTr: string;
  whatTr: string;
  todoTr: string;
  runbook: RunbookEntry;
}

function explainAlert(key: string, messageTr: string, nameOf: Names): Explained {
  if (key.endsWith(':silence')) {
    const source = key.slice(0, -':silence'.length);
    const name = nameOf(source);
    const days = /(\d+) gündür/.exec(messageTr)?.[1];
    const usual = /~([\d.,]+) gün/.exec(messageTr)?.[1];
    return {
      area: 'veri',
      titleTr: `${name}: yeni belge gelmiyor`,
      whatTr:
        `Kurumun sitesine düzenli bakıyoruz ama ${days ? `${days} gündür` : 'bir süredir'} yeni bir şey okumadık` +
        (usual ? ` (bu kurum normalde ~${usual} günde bir yayımlıyor).` : '.'),
      todoTr:
        'Kurumun sitesine göz atın: yeni duyuru varsa okuyucumuz bozulmuştur, Claude’a gönderin. Yoksa kurum sadece sessizdir.',
      runbook: {
        meaningTr:
          'Bu kaynaktan, kendi yayın ritminin birkaç katı süredir yeni belge gelmiyor. Ya kurum gerçekten yayımlamıyor (tatil, dönem sonu) ya da ayrıştırıcı sayfanın değişen yapısını okuyamıyor — ikincisi hatasız susar, bu yüzden bu alarm var.',
        firstChecksTr: [
          'Kurumun sitesini tarayıcıda açın: son duyuru tarihi bizim son belgemizden yeni mi?',
          'Ayrıntılardaki kaynak tablosu: istekler hatasız mı yoksa hata mı veriyor?',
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
      titleTr: `Bir ${QUEUE_TR[queue] ?? queue} işi 5 denemede başarısız oldu`,
      whatTr: 'Sistem bir arka plan işini beş kez denedi, olmadı; kendiliğinden bir daha denemeyecek.',
      todoTr: 'Çoğu zaman eski ya da deneme amaçlı bir iştir. Claude’a gönderin; sebebine bakıp ya yeniden deneriz ya kapatırız.',
      runbook: {
        meaningTr:
          'Bir iş beş kez denendi ve her seferinde başarısız oldu. Sebep düzelmeden yeniden denemek aynı hatayı üretir.',
        firstChecksTr: [
          'Alarm metnindeki "Sebep": geçici mi (bağlantı, zaman aşımı) yoksa kalıcı mı (işleyici yok, veri hatalı)?',
          'Tarama işiyse eski bir zamanlama tiki olabilir; kaynağı yeniden taratmak daha doğrudur.',
          'E-posta işiyse: büronun posta kutusu bağlantısı ve müvekkilin abonelikten çıkıp çıkmadığı.',
        ],
        actions: [
          ...(msg ? [act('dead-letter-retry', msg, 'Sebep giderildiyse, aynı işi bir kez daha denemek için.')] : []),
          act('alert-resolve', key, 'İş artık gereksizse (bayat bir tarama tiki ya da test mesajı).'),
        ],
      },
    };
  }

  if (key.startsWith('partner:inquiry:')) {
    return {
      area: 'müşteri',
      titleTr: 'Bir büro Partner paketi için görüşme istiyor',
      whatTr: 'Bu bir arıza değil, satış talebi.',
      todoTr: 'Büroya dönün. Görüşme yapıldıysa alarmı kapatabiliriz.',
      runbook: {
        meaningTr: 'Bir büro Partner paketi için görüşme istedi; aynı gün dönülmesi beklenir.',
        firstChecksTr: ['Talep kaydındaki kullanıcı sayısı ve iletişim tercihi.'],
        actions: [act('alert-resolve', key, 'Büroyla iletişime geçildiyse.')],
      },
    };
  }

  if (key === 'notify:not-configured') {
    return {
      area: 'yapılandırma',
      titleTr: 'Avukatlara e-posta bildirimi henüz kurulmadı',
      whatTr: 'Onay bekleyen taslak ve uyum takvimi hatırlatması e-postaları gönderilemiyor.',
      todoTr:
        'Google Workspace adresi alınınca kurulacak (docs/bildirim-e-postasi-kurulumu.md); o zamana kadar bir şey yapmanız gerekmiyor.',
      runbook: {
        meaningTr:
          'Avukatlara giden bildirimler için e-posta sunucusu (SMTP) tanımlı değil. Google Workspace adresi alınana kadar bilinçli olarak böyle. Kurulunca bu alarm ilk bildirim geçişinde kendiliğinden kapanır.',
        firstChecksTr: [
          'SMTP_URL ve NOTIFY_FROM_ADDRESS .env’de dolu mu?',
          'npm run bildirim:kur — ayarları ve girişi dener; --dene <adres> ile gerçek bir deneme e-postası gönderir.',
        ],
        actions: [],
      },
    };
  }

  return {
    area: 'sistem',
    titleTr: messageTr.split(/[.:]/)[0]?.slice(0, 80) || key,
    whatTr: messageTr,
    todoTr: 'Bu tür bir alarm için henüz hazır bir açıklama yok; Claude’a gönderin.',
    runbook: {
      meaningTr: 'Bu alarm türü için henüz bir rehber yazılmadı.',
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

export function duration(minutes: number): string {
  if (minutes < 90) return `${minutes} dk`;
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return m === 0 ? `${h} sa` : `${h} sa ${m} dk`;
}

function trTime(iso: string): string {
  return new Date(iso).toLocaleString('tr-TR', { timeZone: 'Europe/Istanbul', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' });
}

/** Names as the reader knows them: "Mevzuat Bilgi Sistemi", not "mevzuat-bilgi-sistemi". */
export function sourceNames(snapshot: OperationsSnapshot): Names {
  const byKey = new Map(snapshot.sources.map((s) => [s.key, s.nameTr]));
  return (key) => byKey.get(key) ?? key;
}

/**
 * Everything the operator should know about, most urgent first.
 *
 * Four kinds of evidence: the watchman's findings (the system says it is not
 * working), open alerts (a person has been told), what the processes report
 * about themselves (a setting, a freeze), and counts that cross a line (a stuck
 * delivery, a legal deadline passed).
 */
export function problemsFrom(snapshot: OperationsSnapshot, now: Date = new Date()): Problem[] {
  const out: Problem[] = [];
  const system = snapshot.system;
  const worker = system?.worker?.detail ?? {};
  const nameOf = sourceNames(snapshot);

  for (const finding of snapshot.findings) {
    out.push({
      id: `finding:${finding.slice(0, 60)}`,
      severity: 'p1',
      area: 'sistem',
      titleTr: finding,
      whatTr: 'Nöbetçi, sistemin bir parçasının çalışmadığını söylüyor.',
      todoTr: 'Claude’a gönderin; birlikte bakalım.',
      facts: [finding],
      runbook: {
        meaningTr:
          'Nöbetçi (app.watchdog_findings) sistemin bir parçasının çalışmadığını söylüyor: işçi haber vermiyor, kuyruk birikiyor ya da gece sessiz kalması gerekirken istek atılıyor.',
        firstChecksTr: ['İşçi süreci çalışıyor mu? Bilgisayar uyudu mu?', '`npm run ops:status` — kuyruklar ve işçiler bölümü.'],
        actions: [act('watchdog-run', '-', 'Durumu düzelttikten sonra nöbetçinin yeniden bakması için.')],
      },
    });
  }

  for (const alert of snapshot.alerts) {
    const key = alert.dedupeKey ?? alert.id;
    const explained = explainAlert(key, alert.messageTr, nameOf);
    out.push({
      id: `alert:${key}`,
      severity: severityOf(alert.severity),
      area: explained.area,
      titleTr: explained.titleTr,
      whatTr: explained.whatTr,
      todoTr: explained.todoTr,
      facts: [
        alert.messageTr,
        `İlk görülme: ${trTime(alert.firstSeenAt)} · ${alert.occurrenceCount}. kez`,
        `Alarm anahtarı: ${key}`,
        ...(alert.notified ? [] : ['Bu alarm hiç kimseye gönderilmedi (Telegram tanımlı mı?).']),
      ],
      runbook: explained.runbook,
    });
  }

  for (const finding of system?.security ?? []) {
    out.push({
      id: `security:${finding}`,
      severity: 'p1',
      area: 'güvenlik',
      titleTr: 'Bir güvenlik kuralı delinmiş',
      whatTr: finding,
      todoTr: 'Bekletmeyin: hemen Claude’a gönderin.',
      facts: [finding],
      runbook: {
        meaningTr:
          'Şemada bir güvenlik kuralı delinmiş: kiracı ayrımı, API rolünün erişimi ya da herkese açık bir fonksiyon.',
        firstChecksTr: ['`npm run db:audit` — ayrıntı ve kabul listesi.', 'Son uygulanan migration.'],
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
      titleTr: 'Arka plan işçisi çalışmıyor',
      whatTr:
        reportedAgo === null
          ? 'İşçi hiç rapor vermedi.'
          : `İşçi ${duration(reportedAgo)}dır haber vermiyor: kaynak taraması, e-postalar ve alarmlar durmuş olabilir.`,
      todoTr: 'Bilgisayar uyku modunda mı bakın; değilse işçiyi yeniden başlatın ya da Claude’a gönderin.',
      facts: [reportedAgo === null ? 'worker_heartbeats’te yapılandırma raporu yok.' : `Son rapor ${duration(reportedAgo)} önce.`],
      runbook: {
        meaningTr:
          'İşçi süreci ya çalışmıyor ya da veritabanına ulaşamıyor. İşçi yoksa hiçbir kaynak taranmaz, hiçbir e-posta gitmez, alarmlar Telegram’a iletilmez.',
        firstChecksTr: ['Süreç çalışıyor mu? (Yerelde: `npm run worker:dev`.)', 'Bilgisayar uyku modunda mı? Bu makine sunucu değil (§3.6).'],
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
      titleTr: `Bilgisayar son 24 saatte ${gaps.length} kez uyudu`,
      whatTr: `Uyurken sistem dondu${longest ? `; en uzunu ${duration(longest.minutes)}` : ''}. O sürede kurumların yayın saatleri kaçtı.`,
      todoTr: 'Güç ayarlarında uykuyu kapatın. Kalıcı çözüm, uyumayan bir sunucuya taşımak (sunucu fazı).',
      facts: gaps.map((g) => `${duration(g.minutes)} donuk kaldı, ${trTime(g.endedAt)}’de uyandı`),
      runbook: {
        meaningTr:
          'Süreç ölmedi ama dondu: makine uyudu. Donukken yayın pencereleri kaçar ve uyanınca zamanlama tikleri bayat diye atılır. Ölü adam düğmesi bunu görmez, çünkü süreç canlı görünür.',
        firstChecksTr: ['Makinenin güç ayarları.', 'Kontrol listesi §3.6.'],
        actions: [],
      },
    });
  }

  if (worker.paidWorkPaused === true) {
    out.push({
      id: 'config:paid-work-paused',
      severity: 'p3',
      area: 'yapılandırma',
      titleTr: 'Yapay zekâ özetleri durduruldu (bilerek)',
      whatTr: 'Lansmana kadar para harcanmasın diye kaynak taraması ve çeviri kapalı; geri kalan her şey çalışıyor.',
      todoTr: 'Şimdilik bir şey yapmayın. Canlıya çıkış günü açılacak.',
      facts: ['PAID_WORK_PAUSED=true: tarama ve çeviri çalışmıyor; kuyruklar, saklama ve nöbetçi çalışıyor.'],
      runbook: {
        meaningTr:
          'Lansmana kadar bilerek açık: model çağrısı yapılmaz. Canlıya çıkış günü kaldırılmazsa hiçbir kaynak taranmaz ve ürün sessizce çalışmaz (kontrol listesi §3.7).',
        firstChecksTr: ['Canlıya çıkıldıysa .env’den kaldırılıp işçi yeniden başlatılır.'],
        actions: [],
      },
    });
  }

  if (worker.telegram === false) {
    out.push({
      id: 'config:no-telegram',
      severity: 'p1',
      area: 'yapılandırma',
      titleTr: 'Alarmlar hiçbir yere gitmiyor',
      whatTr: 'Telegram bağlantısı tanımlı değil: bir arıza olursa kimseye haber verilmez.',
      todoTr: 'Telegram’ı yeniden kurun (`npm run telegram:kur`) ya da Claude’a gönderin.',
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
      titleTr: 'Dış izleme henüz kurulmadı',
      whatTr: 'Sistem tamamen çökerse (elektrik, internet, bilgisayar kapalı) bize haber verecek dışarıda bir şey yok.',
      todoTr: 'Sunucu fazında kurulacak; şimdilik bu panoya ve Telegram’a bakın.',
      facts: ['HEALTHCHECK_PING_URL tanımlı değil.'],
      runbook: {
        meaningTr:
          'Nöbetçi sistemin içinde çalışır; sistem ölürse kendi ölümünü bildiremez. Dışarıdaki bir izleme servisi düzenli sinyal bekler, gelmeyince haber verir.',
        firstChecksTr: ['healthchecks.io benzeri bir servis ve .env’de HEALTHCHECK_PING_URL.'],
        actions: [],
      },
    });
  }

  if (worker.smtp === false && !snapshot.alerts.some((a) => a.dedupeKey === 'notify:not-configured')) {
    const explained = explainAlert('notify:not-configured', '', nameOf);
    out.push({
      id: 'config:no-smtp',
      severity: 'p3',
      area: 'yapılandırma',
      titleTr: explained.titleTr,
      whatTr: explained.whatTr,
      todoTr: explained.todoTr,
      facts: ['SMTP_URL / NOTIFY_FROM_ADDRESS tanımlı değil.'],
      runbook: explained.runbook,
    });
  }

  if (snapshot.api && snapshot.api.signIn === false) {
    out.push({
      id: 'config:no-sign-in',
      severity: 'p1',
      area: 'yapılandırma',
      titleTr: 'Giriş çalışmıyor',
      whatTr: 'Kimse kaydolamaz ve kimse giremez. Site açık görünür, panel açılmaz.',
      todoTr: 'Hemen Claude’a gönderin.',
      facts: ['API’de AUTH_JWT_SECRET eksik: oturum jetonları onunla imzalanıyor.'],
      runbook: {
        meaningTr: 'Kimlik doğrulama yapılandırması eksik; API giriş uçlarını hiç açmamış.',
        firstChecksTr: ['API’nin .env’i ve API başlarken yazdığı uyarı satırları.'],
        actions: [],
      },
    });
  }

  if (snapshot.api && snapshot.api.clientMailbox === false) {
    out.push({
      id: 'config:no-client-mailbox',
      severity: 'p2',
      area: 'yapılandırma',
      titleTr: 'Büro posta kutusu bağlayamıyor',
      whatTr:
        'Girilebilir ve her şey görülebilir, ama hiçbir büro kendi SMTP’sini bağlayamaz; ' +
        'müvekkil gönderimi baştan kurulamaz.',
      todoTr: 'Hemen Claude’a gönderin.',
      facts: ['API’de TOKEN_ENCRYPTION_KEY eksik: büronun SMTP şifresi onunla mühürlü.'],
      runbook: {
        meaningTr: 'Şifreleme anahtarı olmadan kaydedilen bir SMTP şifresi açık metin olurdu; API ucu hiç açmıyor.',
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
      titleTr: `Veritabanı bağlantıları dolmak üzere (${ours}/${limit})`,
      whatTr: 'Bağlantı sınırı dolarsa işler rastgele hata vermeye başlar.',
      todoTr: 'Açık kalmış fazla süreçleri (eski test ya da sunucu pencereleri) kapatın.',
      facts: (system?.database?.sessions ?? []).map((s) => `${s.role}: ${s.count}`),
      runbook: {
        meaningTr:
          'Oturum havuzu on beş bağlantıya izin veriyor; aşılınca yeni bağlantı EMAXCONNSESSION ile reddedilir.',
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
      titleTr: `${deliveries.stuck} müvekkil e-postası yarıda kaldı`,
      whatTr: 'Gönderim başladı ama bitmedi; müvekkile gidip gitmediği belirsiz.',
      todoTr: 'Körlemesine yeniden göndermeyin (iki kez gidebilir). Claude’a gönderin.',
      facts: [`30 dakikadır "gönderiliyor" durumunda: ${deliveries.stuck}`],
      runbook: {
        meaningTr:
          'Bir gönderim üstlenildi ama bitmedi: işçi gönderirken öldü ya da sağlayıcı cevap vermedi.',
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
      titleTr: `${deliveries.unsent} onaylı e-posta sırada bekliyor`,
      whatTr: 'Avukatın onayladığı e-postalar gönderim sırasına girememiş.',
      todoTr: 'Sistem on dakikada bir kendisi dener. Birikiyorsa Claude’a gönderin.',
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
      titleTr: `Son 24 saatte ${deliveries.failed24h} müvekkil e-postası gönderilemedi`,
      whatTr: 'E-posta sağlayıcısı reddetti ya da adres geri döndü.',
      todoTr: 'Claude’a gönderin; sebebine bakalım.',
      facts: [`Başarısız ya da geri dönen: ${deliveries.failed24h}`],
      runbook: {
        meaningTr: 'Geri dönen adres bastırma listesine girer ve bir daha yazılmaz.',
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
      whatTr: 'Bir müvekkilin "verimi verin / silin" başvurusu 30 günde cevaplanmadı.',
      todoTr: 'Hemen ilgili büroya haber verin.',
      facts: [`Açık başvuru: ${kvkk.open}, süresi geçen: ${kvkk.overdue}`],
      runbook: {
        meaningTr: 'KVKK m.13: başvuru otuz gün içinde cevaplanır. Süre geçtiyse büro (veri sorumlusu) yükümlülüğünü aşmıştır.',
        firstChecksTr: ['Hangi büronun başvurusu.'],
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
        titleTr: 'Bir KVKK başvurusunun süresi dolmak üzere',
        whatTr: 'Yasal 30 günlük sürenin bitmesine üç günden az kaldı.',
        todoTr: 'İlgili büroya hatırlatın.',
        facts: [`Açık başvuru: ${kvkk.open}`],
        runbook: {
          meaningTr: 'Yasal otuz günlük süre dolmak üzere; büro henüz cevaplamadı.',
          firstChecksTr: [],
          actions: [],
        },
      });
    }
  }

  // --- the dead, grouped per queue, when no alert already says so
  const byQueue = new Map<string, number[]>();
  for (const letter of system?.deadLetters ?? []) {
    byQueue.set(letter.queue, [...(byQueue.get(letter.queue) ?? []), letter.msgId]);
  }
  for (const [queue, ids] of byQueue) {
    if (snapshot.alerts.some((a) => a.dedupeKey === `queue:${queue}:dead_letter`)) continue;
    const explained = explainAlert(`queue:${queue}:dead_letter`, `(${queue}:${ids[0] ?? 0})`, nameOf);
    out.push({
      id: `dead:${queue}`,
      severity: 'p3',
      area: explained.area,
      titleTr: `Son 7 günde ${ids.length} ${QUEUE_TR[queue] ?? queue} işi başarısız oldu`,
      whatTr: explained.whatTr,
      todoTr: explained.todoTr,
      facts: ids.map((id) => `${queue}:${id}`),
      runbook: explained.runbook,
    });
  }

  // --- the firms, as numbers
  const drafts = system?.drafts;
  if (drafts && drafts.oldestAwaitingHours !== null && drafts.oldestAwaitingHours > 48) {
    out.push({
      id: 'drafts:waiting',
      severity: 'p3',
      area: 'müşteri',
      titleTr: `${drafts.awaitingReview} özet avukat onayı bekliyor`,
      whatTr: `En eskisi ${Math.round(drafts.oldestAwaitingHours / 24)} gündür bekliyor: bürolar taslaklara bakmıyor.`,
      todoTr: 'Arıza değil, sinyal. Bildirimler açık mı, büro ürünü kullanıyor mu — bakmaya değer.',
      facts: [`Bekleyen: ${drafts.awaitingReview}`],
      runbook: {
        meaningTr: 'Ya bildirim gitmiyor (SMTP) ya da ürün kullanılmıyor.',
        firstChecksTr: ['Hukukçu bildirimleri açık mı?'],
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
      titleTr: `${customers.trialsEndingIn48h} büronun denemesi 48 saat içinde bitiyor`,
      whatTr: 'Satın alma kararı anı.',
      todoTr: 'İsterseniz bu bürolara ulaşın.',
      facts: [`Denemede: ${customers.trialing}, ödeyen: ${customers.active}`],
      runbook: { meaningTr: 'Arıza değil; dönüşüm burada ölçülür.', firstChecksTr: [], actions: [] },
    });
  }

  return out.sort((a, b) => SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity]);
}

/** One sentence for the top of the page. */
export function verdictFrom(problems: Problem[]): { tone: 'good' | 'warn' | 'bad'; sentence: string } {
  const urgent = problems.filter((p) => p.severity === 'p1').length;
  const today = problems.filter((p) => p.severity === 'p2').length;
  if (urgent > 0) return { tone: 'bad', sentence: `${urgent} konu hemen bakılmalı${today ? `, ${today} konu da bugün` : ''}.` };
  if (today > 0) return { tone: 'warn', sentence: `Acil bir şey yok. Bugün bakılması gereken ${today} konu var.` };
  return { tone: 'good', sentence: problems.length ? 'Her şey çalışıyor; birkaç bilgi notu var.' : 'Her şey çalışıyor.' };
}

// ------------------------------------------------------------------ health

export type Health = 'iyi' | 'dikkat' | 'sorun' | 'bekleniyor';

export interface Tile {
  key: string;
  labelTr: string;
  health: Health;
  /** One sentence: the answer to the question the label asks. */
  sayTr: string;
}

/**
 * Six questions the owner asks, each answered in one word and one sentence.
 *
 * "bekleniyor" is its own state rather than a green light: nothing has gone
 * wrong with client e-mail when there are no firms yet, but saying "iyi" would
 * be claiming something nobody has seen work.
 */
export function healthFrom(snapshot: OperationsSnapshot, problems: Problem[], now: Date = new Date()): Tile[] {
  const system = snapshot.system;
  const worker = system?.worker?.detail ?? {};
  const has = (prefix: string) => problems.some((p) => p.id.startsWith(prefix));

  // Three states, not two: an API that has not reported yet is not a working
  // one, and saying "çalışıyor" about a process nobody has heard from is the
  // failure this panel exists to prevent.
  const site: Tile =
    snapshot.api?.signIn === false
      ? { key: 'site', labelTr: 'Site ve giriş', health: 'sorun', sayTr: 'Giriş çalışmıyor: kimse giremez.' }
      : snapshot.api?.signIn === true
        ? { key: 'site', labelTr: 'Site ve giriş', health: 'iyi', sayTr: 'Site açık, giriş çalışıyor.' }
        : { key: 'site', labelTr: 'Site ve giriş', health: 'bekleniyor', sayTr: 'API kendini bildirmedi.' };

  const silent = problems.filter((p) => p.id.endsWith(':silence')).length;
  const working = snapshot.sources.filter((s) => s.status === 'active').length;
  const lastDoc = minutesSince(snapshot.totals.lastDocumentAt, now);
  const flow: Tile = worker.paidWorkPaused
    ? {
        key: 'flow',
        labelTr: 'Mevzuat akışı',
        health: 'bekleniyor',
        sayTr: `Lansmana kadar durduruldu. ${working} kurum hazır bekliyor${lastDoc !== null ? `; son belge ${duration(lastDoc)} önce geldi` : ''}.`,
      }
    : silent > 0
      ? { key: 'flow', labelTr: 'Mevzuat akışı', health: 'dikkat', sayTr: `${working} kurumdan ${silent} tanesinden yeni belge gelmiyor.` }
      : {
          key: 'flow',
          labelTr: 'Mevzuat akışı',
          health: 'iyi',
          sayTr: `${working} kurum okunuyor${lastDoc !== null ? `; son belge ${duration(lastDoc)} önce geldi` : ''}.`,
        };

  const d = system?.deliveries;
  const firms = system?.customers?.firms ?? 0;
  const mail: Tile =
    d && d.stuck > 0
      ? { key: 'mail', labelTr: 'Müvekkil e-postaları', health: 'sorun', sayTr: `${d.stuck} e-posta yarıda kaldı.` }
      : d && (d.failed24h > 0 || d.unsent > 0)
        ? { key: 'mail', labelTr: 'Müvekkil e-postaları', health: 'dikkat', sayTr: `${d.failed24h} gönderilemedi, ${d.unsent} sırada bekliyor.` }
        : firms === 0
          ? { key: 'mail', labelTr: 'Müvekkil e-postaları', health: 'bekleniyor', sayTr: 'Henüz büro yok; gönderim başlamadı.' }
          : { key: 'mail', labelTr: 'Müvekkil e-postaları', health: 'iyi', sayTr: `Son 24 saatte ${d?.sent24h ?? 0} e-posta gitti.` };

  const alerts: Tile =
    worker.telegram === false
      ? { key: 'alerts', labelTr: 'Alarmlar', health: 'sorun', sayTr: 'Alarmlar hiçbir yere gitmiyor.' }
      : worker.deadMansSwitch === false
        ? { key: 'alerts', labelTr: 'Alarmlar', health: 'dikkat', sayTr: 'Telegram’a düşüyor; dış izleme henüz yok.' }
        : { key: 'alerts', labelTr: 'Alarmlar', health: 'iyi', sayTr: 'Telegram’a düşüyor, dış izleme var.' };

  const server: Tile = has('worker:silent')
    ? { key: 'server', labelTr: 'Sunucu', health: 'sorun', sayTr: 'Arka plan işçisi çalışmıyor.' }
    : has('worker:slept') || has('db:sessions')
      ? {
          key: 'server',
          labelTr: 'Sunucu',
          health: 'dikkat',
          sayTr: has('worker:slept') ? 'Bilgisayar son 24 saatte uyudu.' : 'Veritabanı bağlantıları dolmak üzere.',
        }
      : { key: 'server', labelTr: 'Sunucu', health: 'iyi', sayTr: 'İşçi çalışıyor, uyku yok.' };

  const cost: Tile = {
    key: 'cost',
    labelTr: 'Yapay zekâ harcaması',
    health: worker.paidWorkPaused ? 'bekleniyor' : 'iyi',
    sayTr: `Bugün $${snapshot.totals.costUsd24h.toFixed(2)}, son 30 günde $${snapshot.totals.costUsd30d.toFixed(2)}${worker.paidWorkPaused ? ' — şu an harcama yok' : ''}.`,
  };

  return [site, flow, mail, alerts, server, cost];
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
    `Önem: ${SEVERITY_WORD[problem.severity]} · Alan: ${problem.area} · Pano okundu: ${now.toLocaleString('tr-TR', { timeZone: 'Europe/Istanbul' })}`,
    '',
    `Ne oldu: ${problem.whatTr}`,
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
