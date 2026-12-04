import { createDatabase } from '../client.js';
import {
  OPS_ACTIONS,
  OPS_ACTION_HELP_TR,
  intervene,
  isOpsAction,
  isOpsActor,
  recentInterventions,
  type InterventionRequest,
} from '../ops-actions.js';

/**
 * Intervene in the running system, and have it written down.
 *
 *   npm run ops:act -- list
 *   npm run ops:act -- log
 *   npm run ops:act -- <action> <target> --why "<instruction>" [--as operator|claude]
 *
 * The terminal is the hands of the operations brain on purpose. The panel is
 * read over one shared token, and a leaked token that could also close alerts
 * would let someone hide the very failures the panel exists to show; this needs
 * the database's own credentials, which live on the machine that runs us. So
 * the panel shows the command, and whoever holds the keys - the operator, or
 * Claude on the operator's word - runs it.
 *
 * `--why` is required and is recorded verbatim. When Claude runs this it passes
 * `--as claude` and, as the why, the instruction it was given.
 */

interface Parsed {
  command: 'list' | 'log' | 'act';
  request?: InterventionRequest;
  error?: string;
}

export function parseArgs(argv: readonly string[]): Parsed {
  const [first, ...rest] = argv;
  if (!first || first === 'list' || first === '--help' || first === '-h') return { command: 'list' };
  if (first === 'log') return { command: 'log' };
  if (!isOpsAction(first)) return { command: 'act', error: `Bilinmeyen müdahale: ${first}. Liste için: ops:act list` };

  let target: string | undefined;
  let reason: string | undefined;
  let actor = 'operator';
  for (let i = 0; i < rest.length; i += 1) {
    const arg = rest[i] ?? '';
    if (arg === '--why') reason = rest[++i];
    else if (arg === '--as') actor = rest[++i] ?? '';
    else if (target === undefined) target = arg;
    else return { command: 'act', error: `Beklenmeyen bağımsız değişken: ${arg}` };
  }

  if (!isOpsActor(actor)) return { command: 'act', error: `--as operator | claude | telegram olmalı, "${actor}" değil.` };
  if (!reason || reason.trim().length < 5) {
    return { command: 'act', error: 'Her müdahale bir sebep ister: --why "<talimat>" (en az 5 karakter).' };
  }
  const needsTarget = OPS_ACTION_HELP_TR[first].target !== '-';
  if (needsTarget && !target) {
    return { command: 'act', error: `${first} bir hedef ister: ${OPS_ACTION_HELP_TR[first].target}` };
  }

  return { command: 'act', request: { action: first, target: target ?? '-', reason, actor } };
}

async function main(): Promise<number> {
  const parsed = parseArgs(process.argv.slice(2));

  if (parsed.command === 'list') {
    console.log('Müdahaleler (hepsi ops_interventions tablosuna yazılır):\n');
    for (const action of OPS_ACTIONS) {
      const help = OPS_ACTION_HELP_TR[action];
      console.log(`  ${action} ${help.target === '-' ? '' : help.target}`);
      console.log(`      ${help.doesTr}\n`);
    }
    console.log('  Kullanım: ops:act -- <müdahale> <hedef> --why "<talimat>" [--as operator|claude]');
    return 0;
  }

  if (parsed.error || (parsed.command === 'act' && !parsed.request)) {
    console.error(parsed.error ?? 'Geçersiz komut.');
    return 2;
  }

  const url = process.env['DATABASE_URL'];
  if (!url) {
    console.error('DATABASE_URL ayarlı değil.');
    return 1;
  }
  // One connection: the pooler allows fifteen, and the worker and the API hold most of them.
  const { owner, close } = createDatabase({ ownerUrl: url, max: 1 });

  try {
    if (parsed.command === 'log') {
      const rows = await recentInterventions(owner, 20);
      if (rows.length === 0) console.log('Henüz müdahale yok.');
      for (const r of rows) {
        const when = new Date(r.happenedAt).toLocaleString('tr-TR', { timeZone: 'Europe/Istanbul' });
        console.log(`${when}  ${r.actor.padEnd(8)} ${r.outcome.padEnd(7)} ${r.action} ${r.target}`);
        console.log(`    sebep: ${r.reason}`);
        if (r.messageTr) console.log(`    sonuç: ${r.messageTr}`);
      }
      return 0;
    }

    const result = await intervene(owner, parsed.request as InterventionRequest);
    const mark = result.outcome === 'done' ? 'yapıldı' : result.outcome === 'refused' ? 'reddedildi' : 'BAŞARISIZ';
    console.log(`[${mark}] ${result.messageTr}`);
    return result.outcome === 'failed' ? 1 : 0;
  } finally {
    await close();
  }
}

if (process.argv[1]?.endsWith('ops-act.js')) {
  main()
    .then((code) => process.exit(code))
    .catch((error: unknown) => {
      console.error(error instanceof Error ? error.name : 'hata');
      process.exit(1);
    });
}
