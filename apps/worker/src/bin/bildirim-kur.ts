import { z } from 'zod';
import { loadConfig } from '@mr/core';
import {
  createSmtpSender,
  createSmtpTransport,
  describeSmtpFailure,
  renderDeadlineReminder,
  renderNotification,
  smtpSettingsWarnings,
  transportOptions,
} from '@mr/delivery';

/**
 * Setting up the lawyer notification mail, and proving it arrives.
 *
 *   npm run bildirim:kur                                   # the settings, and a login check
 *   npm run bildirim:kur -- --dene avukat@example.com      # plus both emails, for real
 *
 * The notification code had been written and tested against a fake transport
 * while `SMTP_URL` stayed empty, so the first real login would otherwise have
 * happened in production, at 08:15, with nobody watching. This reads the
 * connection string from `.env`, never prints the password, and says what is
 * wrong in the terms of the setting to change rather than the SMTP reply code.
 *
 * `--dene` sends the two emails a lawyer actually receives - "drafts are
 * waiting" and the compliance calendar reminder - with the real templates and
 * clearly marked sample content, then says what to look for in the headers:
 * delivered is not the same as trusted, and a notification in the spam folder
 * fails exactly as silently as one never sent. Nothing is written to the
 * database; a test message is not a notification.
 */

/**
 * The whole run, returning its exit code rather than calling `process.exit`:
 * exiting with sockets still closing crashed Node on Windows (telegram-kur).
 */
async function main(): Promise<number> {
  const config = loadConfig();

  if (!config.SMTP_URL || !config.NOTIFY_FROM_ADDRESS) {
    console.error(
      [
        'Bildirim e-postası kapalı: .env dosyasında SMTP_URL ve NOTIFY_FROM_ADDRESS boş.',
        '',
        'Google Workspace ile (ayrıntı: docs/bildirim-e-postasi-kurulumu.md):',
        '1. Gönderecek hesapta 2 adımlı doğrulamayı açın.',
        '2. myaccount.google.com/apppasswords adresinden bir uygulama şifresi oluşturun.',
        '3. .env dosyasına yazın (sohbete değil), şifre boşluksuz:',
        '     SMTP_URL=smtps://bildirim@mevzudar.com:UYGULAMASIFRESI@smtp.gmail.com:465',
        '     NOTIFY_FROM_ADDRESS=bildirim@mevzudar.com',
        '4. Bu komutu --dene <adresiniz> ile yeniden çalıştırın.',
      ].join('\n'),
    );
    return 1;
  }

  const from = { address: config.NOTIFY_FROM_ADDRESS, name: config.NOTIFY_FROM_NAME };
  const options = transportOptions(config.SMTP_URL);

  console.log(`Sunucu:     ${options.host}:${options.port} (${options.secure ? 'doğrudan TLS' : 'STARTTLS'})`);
  console.log(`Oturum:     ${options.auth?.user ?? '(kimlik doğrulamasız — IP izinli röle)'}`);
  console.log(`Gönderen:   ${config.NOTIFY_FROM_NAME} <${config.NOTIFY_FROM_ADDRESS}>`);
  console.log(`Bağlantılar: ${config.PUBLIC_BASE_URL}`);

  const warnings = smtpSettingsWarnings({
    url: config.SMTP_URL,
    fromAddress: config.NOTIFY_FROM_ADDRESS,
    publicBaseUrl: config.PUBLIC_BASE_URL,
  });
  if (warnings.length > 0) {
    console.log('\nDikkat:');
    for (const w of warnings) console.log(`  • ${w}`);
  }

  const transport = createSmtpTransport(config.SMTP_URL);
  try {
    // A login, not a send: a wrong password stops here and nobody gets a
    // half-configured message.
    await transport.verify();
    console.log('\n✅ Sunucuya bağlanıldı ve oturum açıldı.');

    const index = process.argv.indexOf('--dene');
    if (index === -1) {
      console.log('Gerçek bir deneme e-postası için: npm run bildirim:kur -- --dene <adresiniz>');
      return 0;
    }

    const to = z.email().safeParse(process.argv[index + 1]);
    if (!to.success) {
      console.error('\n--dene bir e-posta adresi ister: npm run bildirim:kur -- --dene avukat@example.com');
      return 1;
    }

    const sender = createSmtpSender({ url: config.SMTP_URL, from, transport });
    const base = config.PUBLIC_BASE_URL.replace(/\/+$/, '');
    const settingsUrl = `${base}/ayarlar/bildirimler`;
    const sample = 'DENEME — kurulum denemesidir, gerçek bir yayın değildir';

    const waiting = renderNotification({
      pendingCount: 3,
      drafts: [
        { title: `${sample} (acil örnek)`, sourceNameTr: 'Resmî Gazete', isCritical: true, recipientCount: 4 },
        { title: `${sample} (örnek 2)`, sourceNameTr: 'KVKK', isCritical: false, recipientCount: 0 },
        { title: `${sample} (örnek 3)`, sourceNameTr: 'SPK', isCritical: false, recipientCount: 2 },
      ],
      inboxUrl: `${base}/panel`,
      settingsUrl,
    });

    // Istanbul's calendar, as the real reminder uses: just after midnight here is
    // still yesterday in UTC.
    const inAWeek = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Istanbul' }).format(
      new Date(Date.now() + 7 * 86_400_000),
    );
    const reminder = renderDeadlineReminder({
      lines: [
        {
          subjectTr: 'Örnek uyum süresi',
          documentTitle: sample,
          sourceNameTr: 'Resmî Gazete',
          officialRef: null,
          kind: 'deadline',
          dueOn: inAWeek,
          daysBefore: 7,
          computed: false,
          recipientCount: 0,
          url: `${base}/panel/takvim`,
        },
      ],
      calendarUrl: `${base}/panel/takvim`,
      settingsUrl,
    });

    const messages = [
      { label: 'Bekleyen taslaklar bildirimi', rendered: waiting },
      { label: 'Uyum takvimi hatırlatması', rendered: reminder },
    ];

    for (const [i, { label, rendered }] of messages.entries()) {
      const result = await sender.send({
        from,
        to: { address: to.data },
        subject: `[Deneme ${i + 1}/${messages.length}] ${rendered.subjectTr}`,
        textBody: rendered.textBody,
        htmlBody: rendered.htmlBody,
        unsubscribeUrl: settingsUrl,
        oneClickUnsubscribe: false,
      });
      console.log(`✅ ${label} gönderildi · Message-ID ${result.providerMessageId}`);
    }

    console.log(
      [
        '',
        `İki ileti ${to.data} adresine gitti. Şimdi bakılacaklar:`,
        '  1. Gelen kutusu — spam klasöründeyse alan adı kayıtları (SPF/DKIM/DMARC) eksik demektir.',
        '  2. Gmail’de iletiyi açın → ⋮ → "Orijinali göster": SPF, DKIM ve DMARC üçü de PASS olmalı.',
        '  3. Türkçe konu satırı düzgün okunuyor mu (ö, ş, ı, ğ)?',
        '',
        'Sonra worker’ı yeniden başlatın; açılışta "lawyer notifications are disabled" uyarısı çıkmamalı.',
      ].join('\n'),
    );
    return 0;
  } catch (error) {
    console.error(`\n❌ ${describeSmtpFailure(error)}`);
    return 1;
  } finally {
    transport.close();
  }
}

process.exitCode = await main();
