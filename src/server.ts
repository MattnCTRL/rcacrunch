// Local HTTP server: the API the app talks to, a live event stream per investigation, and the
// built web UI. Binds to localhost only.

import { existsSync, readFileSync } from 'node:fs';
import { extname, join, resolve } from 'node:path';
import { serve } from '@hono/node-server';
import { Hono } from 'hono';
import { streamSSE } from 'hono/streaming';
import { BANNER } from './banner.ts';
import { Engine } from './engine/engine.ts';
import { models } from './engine/llm.ts';
import { toHtml } from './engine/report-html.ts';
import { toMarkdown } from './engine/report.ts';
import { apiKeyInfo, DEFAULTS, getSettings, pinned, removeApiKey, saveApiKey, saveSettings } from './engine/settings.ts';
import { DB_PATH, SqliteStore } from './engine/store.ts';
import { systemReport, testModel } from './engine/system.ts';
import { PROFILES, type DomainId, type Profile } from './engine/types.ts';

const PORT = Number(process.env.RCA_PORT || 4477);
const WEB = resolve('dist/web');
const store = new SqliteStore();
const recovered = store.recover();
const engine = new Engine(store);
const app = new Hono();

const DOMAIN_IDS = ['auto', 'markets', 'operations', 'software', 'business', 'decision', 'general'];

const VERSION = JSON.parse(readFileSync(resolve('package.json'), 'utf8')).version as string;

// Only this app's own pages may change anything. A page from elsewhere that posts to
// localhost carries its own Origin and is turned away.
app.use('/api/*', async (c, next) => {
  const origin = c.req.header('origin');
  if (origin && c.req.method !== 'GET') {
    const host = new URL(origin).hostname;
    if (host !== '127.0.0.1' && host !== 'localhost') return c.json({ error: 'Requests from other sites are not accepted.' }, 403);
  }
  await next();
});

app.get('/api/health', (c) => c.json({ ok: true, version: VERSION, models: models(), db: DB_PATH }));

// ---------- setup and settings ----------

app.get('/api/system', async (c) => c.json({ version: VERSION, ...(await systemReport()) }));

app.post('/api/system/test', async (c) => c.json(await testModel()));

const settingsView = () => ({ settings: getSettings(), defaults: DEFAULTS, pinned: Object.keys(pinned()), apiKey: apiKeyInfo() });

app.get('/api/settings', (c) => c.json(settingsView()));

app.put('/api/settings', async (c) => {
  saveSettings(await c.req.json().catch(() => ({})));
  return c.json(settingsView());
});

app.put('/api/settings/api-key', async (c) => {
  const body = await c.req.json().catch(() => ({}));
  const key = String(body.key || '').trim();
  if (key.length < 20 || /\s/.test(key)) return c.json({ error: 'That does not look like an API key.' }, 400);
  saveApiKey(key);
  return c.json(settingsView());
});

app.delete('/api/settings/api-key', (c) => {
  removeApiKey();
  return c.json(settingsView());
});

/** Every investigation in full, for backup or for moving to another machine. */
app.get('/api/export.json', (c) => {
  const all = store.list().map((i) => store.get(i.id));
  return c.body(JSON.stringify({ app: 'RCA Crunch', version: VERSION, exportedAt: new Date().toISOString(), investigations: all }, null, 2), 200, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Disposition': `attachment; filename="rca-crunch-export-${new Date().toISOString().slice(0, 10)}.json"`,
  });
});

// ---------- investigations ----------

app.get('/api/investigations', (c) => c.json(store.list()));

app.post('/api/investigations', async (c) => {
  const body = await c.req.json().catch(() => ({}));
  const statement = String(body.statement || '').trim();
  if (statement.length < 8) return c.json({ error: 'Describe the problem in a sentence or more.' }, 400);
  const defaults = getSettings();
  const profile: Profile = body.profile in PROFILES ? body.profile : defaults.defaultProfile;
  const domain = (DOMAIN_IDS.includes(body.domain) ? body.domain : defaults.defaultDomain) as DomainId | 'auto';
  const asOf = /^\d{4}-\d{2}-\d{2}$/.test(body.asOf) ? body.asOf : new Intl.DateTimeFormat('en-CA').format(new Date());
  const inv = engine.create({ statement, context: String(body.context || '').trim() || undefined, domain, profile, asOf });
  return c.json({ id: inv.id });
});

app.get('/api/investigations/:id', (c) => {
  const inv = engine.get(c.req.param('id'));
  return inv ? c.json(inv) : c.json({ error: 'not found' }, 404);
});

app.patch('/api/investigations/:id', async (c) => {
  const body = await c.req.json().catch(() => ({}));
  const title = String(body.title || '').trim();
  if (!title) return c.json({ error: 'A title is required.' }, 400);
  return engine.rename(c.req.param('id'), title) ? c.json({ ok: true }) : c.json({ error: 'This investigation cannot be renamed yet.' }, 409);
});

app.delete('/api/investigations/:id', (c) => {
  const id = c.req.param('id');
  engine.cancel(id);
  store.remove(id);
  return c.json({ ok: true });
});

app.post('/api/investigations/:id/cancel', (c) => c.json({ ok: engine.cancel(c.req.param('id')) }));

app.post('/api/investigations/:id/nodes/:nodeId/expand', (c) => {
  const inv = engine.expandNode(c.req.param('id'), c.req.param('nodeId'));
  return inv ? c.json({ ok: true }) : c.json({ error: 'That cause cannot be traced further right now.' }, 409);
});

app.get('/api/investigations/:id/report.html', (c) => {
  const inv = engine.get(c.req.param('id'));
  if (!inv) return c.json({ error: 'Not found' }, 404);
  return c.html(toHtml(inv, { print: c.req.query('print') === '1' }));
});

app.get('/api/investigations/:id/report.md', (c) => {
  const inv = engine.get(c.req.param('id'));
  if (!inv) return c.text('not found', 404);
  const name = (inv.frame?.title || 'rca-report').replace(/[^\w -]+/g, '').trim().replace(/\s+/g, '-');
  return c.body(toMarkdown(inv), 200, {
    'Content-Type': 'text/markdown; charset=utf-8',
    'Content-Disposition': `attachment; filename="${name}.md"`,
  });
});

app.get('/api/investigations/:id/events', (c) => {
  const id = c.req.param('id');
  return streamSSE(c, async (stream) => {
    const inv = engine.get(id);
    if (!inv) return;
    await stream.writeSSE({ event: 'state', data: JSON.stringify(inv) });
    let open = true;
    const queue: { event: string; data: string }[] = [];
    let wake: (() => void) | null = null;
    const off = engine.subscribe(id, (e) => {
      queue.push(e.type === 'state' ? { event: 'state', data: JSON.stringify(e.investigation) } : { event: 'log', data: JSON.stringify(e.entry) });
      wake?.();
    });
    stream.onAbort(() => {
      open = false;
      off();
      wake?.();
    });
    while (open) {
      while (queue.length) await stream.writeSSE(queue.shift()!);
      await new Promise<void>((res) => {
        wake = res;
        setTimeout(res, 15_000);
      });
      wake = null;
      if (open && !queue.length) await stream.writeSSE({ event: 'ping', data: '1' });
    }
  });
});

// Static web UI
const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.json': 'application/json',
  '.woff2': 'font/woff2',
};
app.get('*', (c) => {
  const path = c.req.path === '/' ? '/index.html' : c.req.path;
  const file = join(WEB, path);
  const target = file.startsWith(WEB) && existsSync(file) ? file : join(WEB, 'index.html');
  if (!existsSync(target)) return c.text('The web UI has not been built. Run: npm run build:web', 503);
  return c.body(readFileSync(target), 200, { 'Content-Type': MIME[extname(target)] || 'application/octet-stream' });
});

serve({ fetch: app.fetch, port: PORT, hostname: '127.0.0.1' }, () => {
  console.log(BANNER);
  console.log(`RCA Crunch listening on http://127.0.0.1:${PORT}  (database: ${DB_PATH})`);
  if (recovered) console.log(`${recovered} investigation(s) were interrupted by the last shutdown.`);
});

// When the Mac app starts the engine it passes its own process id. If the app goes away without
// stopping the engine (a crash, a force quit), the engine exits once nothing is running, so a
// later launch never talks to a stale copy.
const owner = Number(process.env.RCA_OWNER_PID);
if (owner > 0) {
  setInterval(() => {
    try {
      process.kill(owner, 0);
    } catch {
      if (!engine.busy()) process.exit(0);
    }
  }, 3000).unref();
}
