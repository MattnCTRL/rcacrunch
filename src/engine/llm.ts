// Model access. Every call is a `claude -p` child process on the Claude subscription: no API key
// is read, and the key variables are stripped from the child so a stray one cannot switch billing.
// The child gets no settings, no MCP servers, no slash commands and no session file, so a run
// leaves nothing behind and cannot be captured by hooks on this machine.

import { spawn } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export interface CallOptions {
  label: string;
  system: string;
  prompt: string;
  schema: object;
  web?: boolean;
  effort?: 'low' | 'medium' | 'high' | 'xhigh';
  model?: string;
  timeoutMs?: number;
  signal?: AbortSignal;
}

export interface CallResult<T> {
  data: T;
  costUsd: number;
  durationMs: number;
}

export class LlmError extends Error {}

const STRIP = [
  'ANTHROPIC_API_KEY',
  'ANTHROPIC_AUTH_TOKEN',
  'ANTHROPIC_BASE_URL',
  'CLAUDE_CODE_USE_BEDROCK',
  'CLAUDE_CODE_USE_VERTEX',
  'CLAUDECODE',
  'CLAUDE_CODE_ENTRYPOINT',
  'CLAUDE_CODE_SSE_PORT',
];

export const MODEL_REASON = process.env.RCA_MODEL_REASON || process.env.RCA_MODEL || 'claude-opus-5-5';
export const MODEL_RESEARCH = process.env.RCA_MODEL_RESEARCH || process.env.RCA_MODEL || 'claude-opus-5-5';
const CLAUDE_BIN = process.env.RCA_CLAUDE_BIN || 'claude';
const CONCURRENCY = Number(process.env.RCA_CONCURRENCY || 5);

// An empty working directory, so the child finds no project files or instructions to pick up.
const workdir = mkdtempSync(join(tmpdir(), 'rcacrunch-'));

let active = 0;
const waiting: (() => void)[] = [];
async function acquire(): Promise<void> {
  if (active < CONCURRENCY) {
    active++;
    return;
  }
  await new Promise<void>((res) => waiting.push(res));
  active++;
}
function release(): void {
  active--;
  waiting.shift()?.();
}

function runOnce(o: CallOptions): Promise<{ envelope: any; stderr: string }> {
  return new Promise((resolve, reject) => {
    const tools = o.web ? 'WebSearch,WebFetch' : '';
    const args = [
      '-p',
      '--model', o.model || MODEL_REASON,
      '--effort', o.effort || 'medium',
      '--tools', tools,
      '--strict-mcp-config',
      '--disable-slash-commands',
      '--setting-sources', '',
      '--no-session-persistence',
      '--system-prompt', o.system,
      '--json-schema', JSON.stringify(o.schema),
      '--output-format', 'json',
    ];
    if (o.web) args.push('--allowedTools', tools);
    const env = { ...process.env };
    for (const k of STRIP) delete env[k];

    const child = spawn(CLAUDE_BIN, args, { cwd: workdir, env, stdio: ['pipe', 'pipe', 'pipe'] });
    let out = '';
    let err = '';
    let done = false;
    const finish = (fn: () => void) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      o.signal?.removeEventListener('abort', onAbort);
      fn();
    };
    const onAbort = () => {
      child.kill('SIGTERM');
      finish(() => reject(new LlmError('cancelled')));
    };
    const timer = setTimeout(() => {
      child.kill('SIGTERM');
      finish(() => reject(new LlmError(`timed out after ${Math.round((o.timeoutMs || 0) / 1000)}s`)));
    }, o.timeoutMs || 600_000);
    if (o.signal?.aborted) return onAbort();
    o.signal?.addEventListener('abort', onAbort);

    child.stdout.on('data', (d) => (out += d));
    child.stderr.on('data', (d) => (err += d));
    child.on('error', (e) => finish(() => reject(new LlmError(`could not start ${CLAUDE_BIN}: ${e.message}`))));
    child.on('close', (code) =>
      finish(() => {
        try {
          resolve({ envelope: JSON.parse(out), stderr: err });
        } catch {
          reject(new LlmError(`exit ${code}, unreadable output: ${(err || out).slice(0, 300)}`));
        }
      }),
    );
    // The prompt goes on stdin, never argv: it carries the user's problem statement.
    child.stdin.end(o.prompt);
  });
}

function extract(envelope: any): unknown {
  if (envelope?.structured_output && typeof envelope.structured_output === 'object') return envelope.structured_output;
  if (typeof envelope?.result === 'string') {
    const m = envelope.result.match(/\{[\s\S]*\}/);
    if (m) {
      try {
        return JSON.parse(m[0]);
      } catch {
        /* fall through */
      }
    }
  }
  return undefined;
}

/** One schema-checked call. Retries twice on failure, waiting longer when the subscription is rate limited. */
export async function call<T>(o: CallOptions): Promise<CallResult<T>> {
  await acquire();
  try {
    let last = '';
    for (let attempt = 0; attempt < 3; attempt++) {
      if (o.signal?.aborted) throw new LlmError('cancelled');
      const t0 = Date.now();
      try {
        const { envelope } = await runOnce(o);
        const data = extract(envelope);
        if (envelope?.is_error || data === undefined) {
          last = String(envelope?.result || envelope?.subtype || 'no structured output').slice(0, 300);
          const limited = /rate.?limit|overloaded|usage limit|429|529/i.test(last);
          await sleep(limited ? 30_000 * (attempt + 1) : 2_000, o.signal);
          continue;
        }
        return { data: data as T, costUsd: Number(envelope.total_cost_usd) || 0, durationMs: Date.now() - t0 };
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        if (msg === 'cancelled') throw e;
        last = msg;
        await sleep(2_000, o.signal);
      }
    }
    throw new LlmError(`${o.label}: ${last}`);
  } finally {
    release();
  }
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((res) => {
    const t = setTimeout(res, ms);
    signal?.addEventListener('abort', () => {
      clearTimeout(t);
      res();
    });
  });
}
