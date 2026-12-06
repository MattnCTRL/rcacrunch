// Command line. `npm run rca -- help` lists the commands.
//
//   npm run rca -- "Tesla stock went down 2.5% today, why was that" --profile quick
//   npm run rca -- list
//   npm run rca -- export 9a52a8b0 --format html --out report.html
//   npm run rca -- doctor

import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { BANNER } from './banner.ts';
import { Engine } from './engine/engine.ts';
import { toHtml } from './engine/report-html.ts';
import { toMarkdown } from './engine/report.ts';
import { apiKeyInfo, DATA_DIR, DEFAULTS, getSettings, pinned, saveSettings, type Settings } from './engine/settings.ts';
import { SqliteStore } from './engine/store.ts';
import { systemReport, testModel } from './engine/system.ts';
import type { DomainId, Profile } from './engine/types.ts';

const USAGE = `Usage: npm run rca -- <command>

  "<problem statement>"        Run an investigation and write its report
      --profile quick|standard|deep   depth (default: from settings)
      --domain auto|markets|business|operations|software|decision|general
      --asof YYYY-MM-DD               the date "today" refers to

  list                         Investigations in the local database
  show <id>                    The finding and root causes of one
  export <id>                  Write a report
      --format md|html|json           (default: md)
      --out <file>                    (default: data/reports/<id>.<format>)
  delete <id>                  Remove an investigation

  doctor [--test]              Check this machine can run investigations;
                               --test also makes one small model call
  config                       Show settings
  config set <key> <value>     Change one, for example: config set budgetUsd 20
`;

const args = process.argv.slice(2);
const flag = (name: string, fallback = ''): string => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? (args.splice(i, 2)[1] ?? fallback) : fallback;
};
const has = (name: string): boolean => {
  const i = args.indexOf(`--${name}`);
  if (i >= 0) args.splice(i, 1);
  return i >= 0;
};
const fail = (msg: string): never => {
  console.error(msg);
  process.exit(1);
};

const store = new SqliteStore();
const command = args[0] ?? 'help';

/** Accepts a full id or an unambiguous start of one. */
function find(prefix: string | undefined) {
  if (!prefix) return fail('Give an investigation id. `list` shows them.');
  const matches = store.list().filter((i) => i.id.startsWith(prefix));
  if (matches.length !== 1) return fail(matches.length ? `"${prefix}" matches ${matches.length} investigations.` : `No investigation "${prefix}".`);
  return store.get(matches[0]!.id)!;
}

async function doctor(): Promise<void> {
  const report = await systemReport();
  for (const c of report.checks) {
    console.log(`${c.ok ? '  ok ' : ' FIX '} ${c.label.padEnd(18)} ${c.detail}`);
    if (!c.ok && c.fix) console.log(`       ${c.fix}${c.command ? `\n       $ ${c.command}` : ''}`);
  }
  if (has('test') && report.ready) {
    process.stdout.write('\nMaking one small model call… ');
    const t = await testModel();
    console.log(t.ok ? `ok (${(t.ms / 1000).toFixed(1)}s)` : `failed: ${t.error}`);
    if (!t.ok) process.exit(1);
  }
  console.log(report.ready ? '\nReady.' : '\nNot ready yet. Fix the items above and run this again.');
  process.exit(report.ready ? 0 : 1);
}

function config(): void {
  if (args[1] === 'set') {
    const [key, value] = [args[2], args[3]];
    if (!key || value === undefined || !(key in DEFAULTS)) fail(`Unknown setting. One of: ${Object.keys(DEFAULTS).join(', ')}`);
    const k = key as keyof Settings;
    const parsed = typeof DEFAULTS[k] === 'number' ? Number(value) : typeof DEFAULTS[k] === 'boolean' ? value === 'true' : value;
    saveSettings({ [k]: parsed });
  }
  const settings = getSettings();
  const locked = pinned();
  for (const [k, v] of Object.entries(settings)) console.log(`${k.padEnd(16)} ${String(v) || '(default)'}${k in locked ? '   (set by the environment)' : ''}`);
  const key = apiKeyInfo();
  console.log(`${'apiKey'.padEnd(16)} ${key.present ? `${key.hint} (${key.source})` : 'none'}`);
  console.log(`\nStored in ${join(DATA_DIR, 'settings.json')}`);
}

function investigate(): void {
  const settings = getSettings();
  const profile = flag('profile', settings.defaultProfile) as Profile;
  const domain = flag('domain', settings.defaultDomain) as DomainId | 'auto';
  const asOf = flag('asof', new Intl.DateTimeFormat('en-CA').format(new Date()));
  const statement = (command === 'run' ? args.slice(1) : args).join(' ').trim();
  if (statement.length < 8) fail(USAGE);

  console.log(BANNER);
  const engine = new Engine(store);
  const inv = engine.create({ statement, domain, profile, asOf });
  console.log(`Investigation ${inv.id} (${profile})`);
  engine.subscribe(inv.id, (e) => {
    if (e.type === 'log') console.log(`${e.entry.t.slice(11, 19)} ${e.entry.level === 'info' ? ' ' : '!'} ${e.entry.msg}`);
    if (e.type === 'state' && !engine.isRunning(inv.id)) {
      const final = e.investigation;
      mkdirSync(join(DATA_DIR, 'reports'), { recursive: true });
      const path = join(DATA_DIR, 'reports', `${final.id}.md`);
      writeFileSync(path, toMarkdown(final));
      console.log(`\n${final.status.toUpperCase()}${final.error ? `: ${final.error}` : ''}`);
      console.log(
        `${final.stats.calls} calls, ${final.stats.expansions} levels traced, ${Object.keys(final.evidence).length} evidence items, $${final.stats.costUsd.toFixed(2)}. Report: ${path}`,
      );
      process.exit(final.status === 'complete' ? 0 : 1);
    }
  });
  process.on('SIGINT', () => engine.cancel(inv.id));
}

switch (command) {
  case 'help':
  case '--help':
  case '-h':
    console.log(USAGE);
    break;
  case 'list': {
    const rows = store.list();
    for (const i of rows) console.log(`${i.id}  ${i.createdAt.slice(0, 10)}  ${i.status.padEnd(11)} ${i.profile.padEnd(8)} ${i.title || i.statement}`);
    if (!rows.length) console.log('No investigations yet.');
    break;
  }
  case 'show': {
    const inv = find(args[1]);
    console.log(`${inv.frame?.title || inv.input.statement}\n${inv.status} · ${inv.input.profile} · $${inv.stats.costUsd.toFixed(2)}\n`);
    console.log(inv.synthesis?.headline ?? '(no findings yet)');
    for (const r of inv.synthesis?.rootCauses ?? []) {
      const n = inv.nodes[r.nodeId];
      if (n) console.log(`\n- ${n.statement}\n  ${Math.round(n.credence * 100)}% probable, ${Math.round(n.globalWeight * 100)}% of the effect`);
    }
    break;
  }
  case 'export': {
    const format = flag('format', 'md');
    const out = flag('out');
    const inv = find(args[1]);
    const text = format === 'html' ? toHtml(inv) : format === 'json' ? JSON.stringify(inv, null, 2) : format === 'md' ? toMarkdown(inv) : fail('Format is one of: md, html, json');
    mkdirSync(join(DATA_DIR, 'reports'), { recursive: true });
    const path = out || join(DATA_DIR, 'reports', `${inv.id}.${format}`);
    writeFileSync(path, text);
    console.log(path);
    break;
  }
  case 'delete': {
    const inv = find(args[1]);
    store.remove(inv.id);
    console.log(`Deleted ${inv.id}`);
    break;
  }
  case 'doctor':
    await doctor();
    break;
  case 'config':
    config();
    break;
  default:
    investigate();
}
