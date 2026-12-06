// First-run setup and the Settings window. Both read the same two things from the engine:
// the system report (can this machine run an investigation?) and the saved settings.

import { useCallback, useEffect, useState, type ReactNode } from 'react';
import type { Check, Settings, SystemReport } from '../../src/engine/types.ts';
import { api, copyText, isNative, saveFile } from './lib.tsx';
import { dragRegion, native, toast, type Theme } from './shell.tsx';

export type System = SystemReport & { version: string };
export interface SettingsView {
  settings: Settings;
  defaults: Settings;
  pinned: string[];
  apiKey: { present: boolean; source: 'saved' | 'environment' | 'none'; hint: string };
}
interface TestResult {
  ok: boolean;
  ms: number;
  costUsd: number;
  error?: string;
}

const REPO = 'https://github.com/MattnCTRL/rcacrunch';
const MODELS = ['claude-opus-5-5', 'claude-fable-5-2', 'claude-sonnet-5-5', 'claude-haiku-5-5'];
const DEPTHS: { id: Settings['defaultProfile']; name: string; note: string }[] = [
  { id: 'quick', name: 'Quick', note: 'Up to 3 levels deep. About 10 to 15 minutes.' },
  { id: 'standard', name: 'Standard', note: 'Up to 4 levels, red-teamed. About 25 to 40 minutes.' },
  { id: 'deep', name: 'Deep', note: 'Up to 5 levels, every level red-teamed. An hour or more.' },
];
const DOMAINS: [Settings['defaultDomain'], string][] = [
  ['auto', 'Detect the domain'],
  ['markets', 'Financial markets'],
  ['business', 'Business performance'],
  ['operations', 'Operations and process'],
  ['software', 'Software incident'],
  ['decision', 'Decision review'],
  ['general', 'General'],
];

/** Loads the system report and settings, and exposes the calls that change them. */
export function useSetup() {
  const [system, setSystem] = useState<System | null>(null);
  const [view, setView] = useState<SettingsView | null>(null);
  const [checking, setChecking] = useState(false);

  const check = useCallback(async () => {
    setChecking(true);
    try {
      setSystem(await api<System>('/system'));
    } finally {
      setChecking(false);
    }
  }, []);

  const save = useCallback(
    async (patch: Partial<Settings>) => {
      const next = await api<SettingsView>('/settings', { method: 'PUT', body: JSON.stringify(patch) });
      setView(next);
      if (patch.defaultProfile) localStorage.setItem('rca.depth', JSON.stringify(patch.defaultProfile));
      if ('billing' in patch || 'claudePath' in patch) void check();
      return next;
    },
    [check],
  );

  const setKey = useCallback(
    async (key: string | null) => {
      const next = await api<SettingsView>('/settings/api-key', key === null ? { method: 'DELETE' } : { method: 'PUT', body: JSON.stringify({ key }) });
      setView(next);
      void check();
    },
    [check],
  );

  useEffect(() => {
    api<SettingsView>('/settings').then(setView).catch(() => {});
    void check();
  }, [check]);

  return { system, view, checking, check, save, setKey };
}
export type Setup = ReturnType<typeof useSetup>;

// ---------- shared pieces ----------

function CheckRow({ check }: { check: Check }) {
  return (
    <div className={`check ${check.ok ? 'ok' : 'todo'}`}>
      <span className="check-mark">{check.ok ? '✓' : '!'}</span>
      <div>
        <div className="check-head">
          <b>{check.label}</b>
          <span>{check.detail}</span>
        </div>
        {!check.ok && check.fix && <div className="check-fix">{check.fix}</div>}
        {!check.ok && check.command && (
          <div className="check-cmd">
            <code>{check.command}</code>
            <button
              className="btn"
              onClick={() => {
                copyText(check.command!);
                toast('Copied. Paste it into Terminal.');
              }}
            >
              Copy
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

/** Which account pays for model calls, the API key when that is the choice, and a live test. */
function Connection({ setup }: { setup: Setup }) {
  const { system, view, checking, check, save, setKey } = setup;
  const [key, setKeyText] = useState('');
  const [error, setError] = useState('');
  const [test, setTest] = useState<TestResult | 'running' | null>(null);
  if (!system || !view) return <div className="hint">Checking this machine…</div>;
  const billing = view.settings.billing;
  const locked = view.pinned.includes('billing');

  const runTest = async () => {
    setTest('running');
    setTest(await api<TestResult>('/system/test', { method: 'POST' }).catch((e) => ({ ok: false, ms: 0, costUsd: 0, error: String(e.message || e) })));
  };

  return (
    <>
      <div className="choice">
        <button className={billing === 'subscription' ? 'on' : ''} disabled={locked} onClick={() => save({ billing: 'subscription' })}>
          <b>Claude subscription</b>
          <span>Uses the account signed in to Claude Code on this Mac. Nothing extra to pay for.</span>
        </button>
        <button className={billing === 'api_key' ? 'on' : ''} disabled={locked} onClick={() => save({ billing: 'api_key' })}>
          <b>Anthropic API key</b>
          <span>Bills your Anthropic Console account for each run at standard API rates.</span>
        </button>
      </div>

      {billing === 'api_key' && (
        <div className="keybox">
          {view.apiKey.present ? (
            <div className="row">
              <span>
                Key ending <b>{view.apiKey.hint.slice(1)}</b>, from {view.apiKey.source === 'saved' ? 'this app' : 'the ANTHROPIC_API_KEY environment variable'}.
              </span>
              {view.apiKey.source === 'saved' && (
                <button className="btn danger" onClick={() => setKey(null)}>
                  Remove
                </button>
              )}
            </div>
          ) : (
            <>
              <div className="row">
                <input
                  type="password"
                  placeholder="Paste your API key"
                  autoComplete="off"
                  spellCheck={false}
                  value={key}
                  onChange={(e) => setKeyText(e.target.value)}
                />
                <button
                  className="btn primary"
                  disabled={key.trim().length < 20}
                  onClick={() =>
                    setKey(key)
                      .then(() => (setKeyText(''), setError('')))
                      .catch((e) => setError(e.message))
                  }
                >
                  Save key
                </button>
              </div>
              <div className="hint">
                Create one at{' '}
                <a href="https://console.anthropic.com/settings/keys" target="_blank" rel="noreferrer">
                  console.anthropic.com
                </a>
                . It is stored in a file only your user can read, beside the database, and is never shown again.
              </div>
              {error && <div className="error">{error}</div>}
            </>
          )}
        </div>
      )}

      <div className="checks">
        {system.checks
          .filter((c) => c.id !== 'interface' || !c.ok)
          .map((c) => (
            <CheckRow key={c.id} check={c} />
          ))}
      </div>

      <div className="row">
        <button className="btn" disabled={checking} onClick={check}>
          {checking ? 'Checking…' : 'Check again'}
        </button>
        <button className="btn" disabled={!system.ready || test === 'running'} onClick={runTest}>
          {test === 'running' ? 'Testing…' : 'Test the connection'}
        </button>
        {test && test !== 'running' && (
          <span className={test.ok ? 'good' : 'error inline'}>{test.ok ? `Working. The model answered in ${(test.ms / 1000).toFixed(1)}s.` : `Failed: ${test.error}`}</span>
        )}
      </div>
    </>
  );
}

function DepthPicker({ value, onChange }: { value: Settings['defaultProfile']; onChange: (v: Settings['defaultProfile']) => void }) {
  return (
    <div className="depth">
      {DEPTHS.map((d) => (
        <button key={d.id} className={value === d.id ? 'on' : ''} onClick={() => onChange(d.id)}>
          <b>{d.name}</b>
          <span>{d.note}</span>
        </button>
      ))}
    </div>
  );
}

function BudgetField({ setup }: { setup: Setup }) {
  const s = setup.view!.settings;
  const locked = setup.view!.pinned.includes('budgetUsd');
  return (
    <label className="inline-field">
      <span>$</span>
      <input
        type="number"
        min={0}
        step={1}
        disabled={locked}
        defaultValue={s.budgetUsd || ''}
        placeholder="No limit"
        onBlur={(e) => setup.save({ budgetUsd: Number(e.currentTarget.value) || 0 })}
      />
      <span className="hint">per investigation. Tracing stops there and the findings are written from what was found.</span>
    </label>
  );
}

// ---------- first run ----------

const STEPS = ['Welcome', 'Connect', 'Preferences', 'Ready'];

export function Onboarding({ setup, onDone }: { setup: Setup; onDone: (example?: string) => void }) {
  const [step, setStep] = useState(0);
  const { system, view } = setup;

  const finish = async (example?: string) => {
    await setup.save({ onboarded: true });
    onDone(example);
  };

  return (
    <div className="setup">
      <div className="setup-drag" {...dragRegion} />
      <div className="setup-card">
        <div className="setup-steps">
          {STEPS.map((s, i) => (
            <span key={s} className={i === step ? 'now' : i < step ? 'done' : ''}>
              {s}
            </span>
          ))}
        </div>

        {step === 0 && (
          <>
            <div className="setup-mark">R</div>
            <h1>Welcome to RCA Crunch</h1>
            <p className="lede">
              Describe something that happened. RCA Crunch checks the premise, lists what could have caused it, researches and scores each cause against evidence, and
              keeps asking why until it reaches the root.
            </p>
            <ul className="setup-points">
              <li>
                <b>Everything stays on this Mac.</b> Investigations are kept in a local database. Only the model calls and their web research leave the machine.
              </li>
              <li>
                <b>It runs on your own Claude account.</b> The next step connects it. There is no RCA Crunch account to create.
              </li>
              <li>
                <b>You see the working.</b> Every cause is scored on the same seven tests, and the evidence behind each score is cited.
              </li>
            </ul>
            <div className="setup-foot">
              <span className="hint">
                Built by{' '}
                <a href="https://nublear.com" target="_blank" rel="noreferrer">
                  Nublear
                </a>
              </span>
              <button className="btn primary big" onClick={() => setStep(1)}>
                Get started
              </button>
            </div>
          </>
        )}

        {step === 1 && (
          <>
            <h1>Connect Claude</h1>
            <p className="lede">Choose how model calls are paid for. You can change this later in Settings.</p>
            <Connection setup={setup} />
            <div className="setup-foot">
              <button className="btn" onClick={() => setStep(0)}>
                Back
              </button>
              <div className="spacer" />
              {system && !system.ready && (
                <button className="btn" onClick={() => setStep(2)}>
                  Skip for now
                </button>
              )}
              <button className="btn primary big" disabled={!system?.ready} onClick={() => setStep(2)}>
                Continue
              </button>
            </div>
          </>
        )}

        {step === 2 && view && (
          <>
            <h1>How deep should it go?</h1>
            <p className="lede">This is the depth a new investigation starts with. You can pick another each time.</p>
            <DepthPicker value={view.settings.defaultProfile} onChange={(v) => setup.save({ defaultProfile: v })} />
            <h3>Cost limit</h3>
            <BudgetField setup={setup} />
            <p className="hint">
              Each report shows what its model calls cost at standard API rates. On a Claude subscription that figure is for reference: the run draws on your plan's
              usage, not on a bill.
            </p>
            <div className="setup-foot">
              <button className="btn" onClick={() => setStep(1)}>
                Back
              </button>
              <div className="spacer" />
              <button className="btn primary big" onClick={() => setStep(3)}>
                Continue
              </button>
            </div>
          </>
        )}

        {step === 3 && (
          <>
            <h1>{system?.ready ? 'You are ready' : 'Almost there'}</h1>
            <p className="lede">
              {system?.ready
                ? 'Start with your own question, or try one of these to see how an investigation unfolds.'
                : 'Claude is not connected yet, so investigations will not start. You can finish that in Settings (⌘,) at any time.'}
            </p>
            <div className="setup-examples">
              {[
                'Tesla stock went down 2.5% today, why was that',
                'Our trial-to-paid conversion dropped from 18% to 11% over the last two quarters. Why?',
                'Checkout API latency tripled for 40 minutes after the Tuesday afternoon deploy.',
              ].map((ex) => (
                <button key={ex} className="example" onClick={() => finish(ex)}>
                  {ex}
                </button>
              ))}
            </div>
            <div className="setup-foot">
              <button className="btn" onClick={() => setStep(2)}>
                Back
              </button>
              <div className="spacer" />
              <button className="btn primary big" onClick={() => finish()}>
                Open RCA Crunch
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

// ---------- settings ----------

type Section = 'account' | 'model' | 'defaults' | 'data' | 'about';
const SECTIONS: { id: Section; label: string }[] = [
  { id: 'account', label: 'Account' },
  { id: 'model', label: 'Model' },
  { id: 'defaults', label: 'Defaults' },
  { id: 'data', label: 'Data' },
  { id: 'about', label: 'About' },
];

function Field({ label, note, children }: { label: string; note?: ReactNode; children: ReactNode }) {
  return (
    <div className="set-field">
      <label>{label}</label>
      <div>
        {children}
        {note && <div className="hint">{note}</div>}
      </div>
    </div>
  );
}

export function SettingsPanel({
  setup,
  theme,
  onTheme,
  count,
  onClose,
  onRerunSetup,
}: {
  setup: Setup;
  theme: Theme;
  onTheme: (t: Theme) => void;
  count: number;
  onClose: () => void;
  onRerunSetup: () => void;
}) {
  const [section, setSection] = useState<Section>('account');
  const { system, view, save } = setup;

  useEffect(() => {
    const key = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [onClose]);

  const s = view?.settings;
  const locked = (k: keyof Settings) => Boolean(view?.pinned.includes(k));
  const lockNote = (k: keyof Settings, note: string) => (locked(k) ? 'Set by an environment variable, so it cannot be changed here.' : note);

  const exportAll = async () => {
    const text = await fetch('/api/export.json').then((r) => r.text());
    saveFile(`rca-crunch-export-${new Date().toISOString().slice(0, 10)}.json`, text);
  };

  return (
    <div className="scrim" onMouseDown={onClose}>
      <div className="settings" onMouseDown={(e) => e.stopPropagation()}>
        <nav>
          <h2>Settings</h2>
          {SECTIONS.map((x) => (
            <button key={x.id} className={section === x.id ? 'on' : ''} onClick={() => setSection(x.id)}>
              {x.label}
              {x.id === 'account' && system && !system.ready && <span className="dot failed" />}
            </button>
          ))}
        </nav>
        <section>
          <button className="btn icon settings-close" title="Close (Esc)" onClick={onClose}>
            ✕
          </button>

          {section === 'account' && (
            <>
              <h3>Account</h3>
              <p className="lede">How RCA Crunch reaches Claude, and which account pays for it.</p>
              <Connection setup={setup} />
            </>
          )}

          {section === 'model' && s && (
            <>
              <h3>Model</h3>
              <p className="lede">Changes apply to the next model call, including in an investigation that is already running.</p>
              <datalist id="rca-models">
                {MODELS.map((m) => (
                  <option key={m} value={m} />
                ))}
              </datalist>
              <Field label="Reasoning" note={lockNote('model', 'Frames the problem, proposes causes, judges evidence and writes the findings.')}>
                <input list="rca-models" disabled={locked('model')} defaultValue={s.model} onBlur={(e) => e.currentTarget.value.trim() && save({ model: e.currentTarget.value })} />
              </Field>
              <Field label="Research" note={lockNote('researchModel', 'Searches and reads the web for each cause. Leave empty to use the reasoning model.')}>
                <input
                  list="rca-models"
                  disabled={locked('researchModel')}
                  defaultValue={s.researchModel}
                  placeholder={s.model}
                  onBlur={(e) => save({ researchModel: e.currentTarget.value })}
                />
              </Field>
              <Field label="Parallel calls" note={lockNote('concurrency', 'Model calls in flight at once. Lower it if you hit usage limits.')}>
                <input type="number" min={1} max={12} disabled={locked('concurrency')} defaultValue={s.concurrency} onBlur={(e) => save({ concurrency: Number(e.currentTarget.value) || 5 })} />
              </Field>
              <Field label="Claude Code path" note={lockNote('claudePath', 'Only needed when the claude command is not on the PATH the app was built with.')}>
                <input disabled={locked('claudePath')} defaultValue={s.claudePath} placeholder="Found automatically" spellCheck={false} onBlur={(e) => save({ claudePath: e.currentTarget.value })} />
              </Field>
            </>
          )}

          {section === 'defaults' && s && (
            <>
              <h3>Defaults</h3>
              <p className="lede">What a new investigation starts with.</p>
              <DepthPicker value={s.defaultProfile} onChange={(v) => save({ defaultProfile: v })} />
              <Field label="Domain" note="The domain pack shapes which causes are considered and what counts as a root.">
                <select className="btn" value={s.defaultDomain} onChange={(e) => save({ defaultDomain: e.target.value as Settings['defaultDomain'] })}>
                  {DOMAINS.map(([id, label]) => (
                    <option key={id} value={id}>
                      {label}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Cost limit">
                <BudgetField setup={setup} />
              </Field>
              <Field label="Appearance">
                <div className="seg">
                  {(['auto', 'light', 'dark'] as Theme[]).map((t) => (
                    <button key={t} className={theme === t ? 'on' : ''} onClick={() => onTheme(t)}>
                      {t === 'auto' ? 'Match the system' : t === 'light' ? 'Light' : 'Dark'}
                    </button>
                  ))}
                </div>
              </Field>
            </>
          )}

          {section === 'data' && system && (
            <>
              <h3>Data</h3>
              <p className="lede">Everything RCA Crunch keeps is in one folder on this Mac.</p>
              <Field label="Folder" note={`${count} investigation${count === 1 ? '' : 's'}, your settings, and the API key file if you saved one.`}>
                <div className="row">
                  <code className="path">{system.dataDir}</code>
                  {isNative() && (
                    <button className="btn" onClick={() => native('reveal', { path: system.dataDir })}>
                      Show in Finder
                    </button>
                  )}
                </div>
              </Field>
              <Field label="Backup" note="One JSON file holding every investigation in full: causes, scores, evidence and findings.">
                <button className="btn" onClick={exportAll}>
                  Export all investigations…
                </button>
              </Field>
              <Field label="Privacy" note="No analytics, no account, no sync. The model provider sees the questions you ask and the pages it researches for them.">
                <span>Nothing is sent anywhere except the model calls.</span>
              </Field>
            </>
          )}

          {section === 'about' && system && (
            <>
              <h3>RCA Crunch</h3>
              <p className="lede">Version {system.version}. Evidence-scored, multi-layer root cause analysis.</p>
              <Field label="Made by">
                <a href="https://nublear.com" target="_blank" rel="noreferrer">
                  Nublear
                </a>
              </Field>
              <Field label="Source" note="MIT licensed. Issues and pull requests are welcome.">
                <a href={REPO} target="_blank" rel="noreferrer">
                  github.com/MattnCTRL/rcacrunch
                </a>
              </Field>
              <Field label="Setup">
                <button className="btn" onClick={onRerunSetup}>
                  Run the first-time setup again
                </button>
              </Field>
            </>
          )}
        </section>
      </div>
    </div>
  );
}
