// Command line: npm run rca -- "Tesla stock went down 2.5% today, why was that" [--profile quick|standard|deep] [--domain auto|markets|...] [--asof YYYY-MM-DD]
import { writeFileSync, mkdirSync } from 'node:fs';
import { BANNER } from './banner.ts';
import { Engine } from './engine/engine.ts';
import { toMarkdown } from './engine/report.ts';
import { SqliteStore } from './engine/store.ts';
import type { DomainId, Profile } from './engine/types.ts';

const args = process.argv.slice(2);
const flag = (name: string, fallback: string) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? (args.splice(i, 2)[1] ?? fallback) : fallback;
};
const profile = flag('profile', 'standard') as Profile;
const domain = flag('domain', 'auto') as DomainId | 'auto';
const asOf = flag('asof', new Intl.DateTimeFormat('en-CA').format(new Date()));
const statement = args.join(' ').trim();
if (!statement) {
  console.error('Usage: npm run rca -- "<problem statement>" [--profile quick|standard|deep] [--domain auto] [--asof YYYY-MM-DD]');
  process.exit(1);
}

console.log(BANNER);
const engine = new Engine(new SqliteStore());
const inv = engine.create({ statement, domain, profile, asOf });
console.log(`Investigation ${inv.id} (${profile})`);
engine.subscribe(inv.id, (e) => {
  if (e.type === 'log') console.log(`${e.entry.t.slice(11, 19)} ${e.entry.level === 'info' ? ' ' : '!'} ${e.entry.msg}`);
  if (e.type === 'state' && !engine.isRunning(inv.id)) {
    const final = e.investigation;
    mkdirSync('data/reports', { recursive: true });
    const path = `data/reports/${final.id}.md`;
    writeFileSync(path, toMarkdown(final));
    console.log(`\n${final.status.toUpperCase()}${final.error ? `: ${final.error}` : ''}`);
    console.log(`${final.stats.calls} calls, ${final.stats.expansions} levels traced, ${Object.keys(final.evidence).length} evidence items. Report: ${path}`);
    process.exit(final.status === 'complete' ? 0 : 1);
  }
});
process.on('SIGINT', () => engine.cancel(inv.id));
