// Settings and credentials. Both live beside the database so one folder holds everything a
// user owns. Settings are plain JSON; the API key, if one is used, sits in its own file that
// only the owner can read and is never sent back to the interface.
//
// Environment variables win over saved settings, so a deployment can pin values without
// touching the file.

import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { DB_PATH } from './store.ts';
import type { Profile, Settings } from './types.ts';

export type { Settings };

export const DEFAULTS: Settings = {
  billing: 'subscription',
  model: 'claude-opus-5-5',
  researchModel: '',
  defaultProfile: 'standard',
  defaultDomain: 'auto',
  concurrency: 5,
  budgetUsd: 0,
  claudePath: '',
  onboarded: false,
};

export const DATA_DIR = dirname(DB_PATH);
const SETTINGS_FILE = join(DATA_DIR, 'settings.json');
const KEY_FILE = join(DATA_DIR, 'credentials.json');

const PROFILE_IDS = ['quick', 'standard', 'deep'];
const DOMAIN_IDS = ['auto', 'markets', 'operations', 'software', 'business', 'decision', 'general'];

/** Keeps only known fields with sane values, so a hand-edited file cannot break a run. */
function clean(raw: Record<string, unknown>): Partial<Settings> {
  const out: Partial<Settings> = {};
  const text = (v: unknown, max = 200) => (typeof v === 'string' ? v.trim().slice(0, max) : undefined);
  if (raw.billing === 'subscription' || raw.billing === 'api_key') out.billing = raw.billing;
  const model = text(raw.model);
  if (model) out.model = model;
  const research = text(raw.researchModel);
  if (research !== undefined) out.researchModel = research;
  if (PROFILE_IDS.includes(raw.defaultProfile as string)) out.defaultProfile = raw.defaultProfile as Profile;
  if (DOMAIN_IDS.includes(raw.defaultDomain as string)) out.defaultDomain = raw.defaultDomain as Settings['defaultDomain'];
  const concurrency = Number(raw.concurrency);
  if (Number.isFinite(concurrency) && raw.concurrency !== undefined) out.concurrency = Math.min(12, Math.max(1, Math.round(concurrency)));
  const budget = Number(raw.budgetUsd);
  if (Number.isFinite(budget) && raw.budgetUsd !== undefined) out.budgetUsd = Math.min(10_000, Math.max(0, Math.round(budget * 100) / 100));
  const path = text(raw.claudePath, 500);
  if (path !== undefined) out.claudePath = path;
  if (typeof raw.onboarded === 'boolean') out.onboarded = raw.onboarded;
  return out;
}

function saved(): Partial<Settings> {
  try {
    return clean(JSON.parse(readFileSync(SETTINGS_FILE, 'utf8')));
  } catch {
    return {};
  }
}

/** Values pinned by the environment. The interface shows these as locked. */
export function pinned(): Partial<Settings> {
  const env = process.env;
  const out: Partial<Settings> = {};
  if (env.RCA_MODEL_REASON || env.RCA_MODEL) out.model = (env.RCA_MODEL_REASON || env.RCA_MODEL)!;
  if (env.RCA_MODEL_RESEARCH || env.RCA_MODEL) out.researchModel = (env.RCA_MODEL_RESEARCH || env.RCA_MODEL)!;
  if (env.RCA_CONCURRENCY) out.concurrency = Number(env.RCA_CONCURRENCY) || DEFAULTS.concurrency;
  if (env.RCA_BUDGET_USD) out.budgetUsd = Number(env.RCA_BUDGET_USD) || 0;
  if (env.RCA_CLAUDE_BIN) out.claudePath = env.RCA_CLAUDE_BIN;
  if (env.RCA_BILLING === 'subscription' || env.RCA_BILLING === 'api_key') out.billing = env.RCA_BILLING;
  return out;
}

export function getSettings(): Settings {
  return { ...DEFAULTS, ...saved(), ...pinned() };
}

export function saveSettings(patch: Record<string, unknown>): Settings {
  const next = { ...DEFAULTS, ...saved(), ...clean(patch) };
  mkdirSync(DATA_DIR, { recursive: true });
  writeFileSync(SETTINGS_FILE, `${JSON.stringify(next, null, 2)}\n`);
  return getSettings();
}

// ---------- API key ----------

/** The key to bill against, from the saved file or the environment. Never logged or returned to the interface. */
export function apiKey(): string {
  try {
    const key = JSON.parse(readFileSync(KEY_FILE, 'utf8')).anthropicApiKey;
    if (typeof key === 'string' && key) return key;
  } catch {
    /* no saved key */
  }
  return process.env.ANTHROPIC_API_KEY || '';
}

export function saveApiKey(key: string): void {
  mkdirSync(DATA_DIR, { recursive: true });
  writeFileSync(KEY_FILE, `${JSON.stringify({ anthropicApiKey: key.trim() })}\n`, { mode: 0o600 });
  chmodSync(KEY_FILE, 0o600);
}

export function removeApiKey(): void {
  if (existsSync(KEY_FILE)) rmSync(KEY_FILE);
}

/** What the interface may know about the key: whether there is one, where it came from, and its last four characters. */
export function apiKeyInfo(): { present: boolean; source: 'saved' | 'environment' | 'none'; hint: string } {
  const key = apiKey();
  if (!key) return { present: false, source: 'none', hint: '' };
  return { present: true, source: existsSync(KEY_FILE) ? 'saved' : 'environment', hint: `…${key.slice(-4)}` };
}
