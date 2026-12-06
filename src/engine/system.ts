// A report on whether this machine can run an investigation: the runtime, the Claude CLI and
// its sign-in, the chosen way of paying for model calls, and the local data. The interface
// shows it during setup and in Settings; `npm run doctor` prints it.

import { execFile } from 'node:child_process';
import { accessSync, constants, existsSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import { call } from './llm.ts';
import { apiKeyInfo, DATA_DIR, getSettings } from './settings.ts';
import { DB_PATH } from './store.ts';
import type { Check, SystemReport } from './types.ts';

export type { Check, SystemReport };

function run(file: string, args: string[], timeoutMs = 8000): Promise<{ ok: boolean; out: string }> {
  return new Promise((done) => {
    execFile(file, args, { timeout: timeoutMs, env: process.env }, (err, stdout, stderr) => done({ ok: !err, out: String(stdout || stderr || '').trim() }));
  });
}

export async function systemReport(): Promise<SystemReport> {
  const settings = getSettings();
  const bin = settings.claudePath || 'claude';
  const checks: Check[] = [];

  const major = Number(process.versions.node.split('.')[0]);
  checks.push({
    id: 'node',
    label: 'Node.js',
    ok: major >= 22,
    detail: `Version ${process.versions.node}`,
    ...(major >= 22 ? {} : { fix: 'RCA Crunch needs Node.js 22 or newer for its built-in database.', command: 'brew install node' }),
  });

  const version = await run(bin, ['--version']);
  checks.push({
    id: 'claude',
    label: 'Claude Code',
    ok: version.ok,
    detail: version.ok ? version.out.split('\n')[0]! : settings.claudePath ? `Nothing runs at ${settings.claudePath}` : 'Not found on this machine',
    ...(version.ok ? {} : { fix: 'Install the Claude Code command line tool. RCA Crunch uses it to reach the model and to research the web.', command: 'npm install -g @anthropic-ai/claude-code' }),
  });

  const account = { signedIn: false, method: '', plan: '', email: '' };
  if (version.ok) {
    const status = await run(bin, ['auth', 'status', '--json']);
    try {
      const s = JSON.parse(status.out);
      account.signedIn = Boolean(s.loggedIn);
      account.method = String(s.authMethod || '');
      account.plan = String(s.subscriptionType || '');
      account.email = String(s.email || '');
    } catch {
      /* an older CLI without a status command: leave it as not signed in */
    }
  }

  if (settings.billing === 'api_key') {
    const key = apiKeyInfo();
    checks.push({
      id: 'account',
      label: 'Anthropic API key',
      ok: key.present,
      detail: key.present ? `Key ending ${key.hint.slice(1)}, from ${key.source === 'saved' ? 'Settings' : 'the environment'}` : 'No key saved',
      ...(key.present ? {} : { fix: 'Paste an API key from console.anthropic.com in Settings, or switch billing to your Claude subscription.' }),
    });
  } else {
    checks.push({
      id: 'account',
      label: 'Claude account',
      ok: account.signedIn,
      detail: account.signedIn ? [account.email, account.plan && `${account.plan} plan`].filter(Boolean).join(' · ') || 'Signed in' : 'Not signed in',
      ...(account.signedIn ? {} : { fix: 'Sign in to Claude from a terminal. A browser window opens to finish it.', command: `${bin} auth login` }),
    });
  }

  let writable = true;
  try {
    accessSync(DATA_DIR, constants.W_OK);
  } catch {
    writable = false;
  }
  const size = existsSync(DB_PATH) ? statSync(DB_PATH).size : 0;
  checks.push({
    id: 'data',
    label: 'Local database',
    ok: writable,
    detail: writable ? `${DB_PATH}${size ? ` · ${(size / 1_048_576).toFixed(1)} MB` : ''}` : `Cannot write to ${DATA_DIR}`,
    ...(writable ? {} : { fix: 'Give your user write access to the data folder, or set RCA_DB to a file you can write.' }),
  });

  const built = existsSync(resolve('dist/web/index.html'));
  checks.push({
    id: 'interface',
    label: 'Interface',
    ok: built,
    detail: built ? 'Built' : 'Not built yet',
    ...(built ? {} : { fix: 'Build the interface once before starting the server.', command: 'npm run build:web' }),
  });

  const ready = checks.filter((c) => c.id !== 'interface').every((c) => c.ok);
  return { ready, checks, account, dataDir: DATA_DIR, database: DB_PATH };
}

/** One small model call, to prove the whole path works end to end. */
export async function testModel(): Promise<{ ok: boolean; ms: number; costUsd: number; error?: string }> {
  const t0 = Date.now();
  try {
    const r = await call<{ reply: string }>({
      label: 'connection test',
      system: 'You are checking that a connection works.',
      prompt: 'Reply with the single word: ready',
      schema: { type: 'object', properties: { reply: { type: 'string' } }, required: ['reply'] },
      effort: 'low',
      timeoutMs: 90_000,
    });
    return { ok: true, ms: Date.now() - t0, costUsd: r.costUsd };
  } catch (e) {
    return { ok: false, ms: Date.now() - t0, costUsd: 0, error: e instanceof Error ? e.message : String(e) };
  }
}
