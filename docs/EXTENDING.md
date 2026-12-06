# Extending RCA Crunch

The engine has five seams. Each is one file, and each can be replaced without touching the others.

```
question
   │
   ▼
intake ──► connectors ──► framing ──► tracing ──► findings
              │                          │
        measured data            generate · research · judge · red team
                                         │
                                    scoring.ts          (numbers, never the model)
   llm.ts  (how a model is reached)      store.ts  (where investigations live)
```

## 1. Add a domain pack

A pack tells the pipeline which families of cause to sweep, what good evidence looks like, and
where "why" stops being worth asking. Add an entry to `DOMAINS` in `src/engine/domains.ts`:

```ts
clinical: {
  id: 'clinical',
  label: 'Clinical operations',
  lenses: [
    'Staffing and handover (ratios, agency cover, shift patterns)',
    'Process and protocol (changes, deviations, workarounds)',
    'Equipment and supply (faults, stock-outs, substitutions)',
  ],
  evidence: 'Incident logs, audit data and rota records outrank recollection.',
  decomposition: 'Split by ward, shift and patient group before explaining the total.',
  roots: 'A root is a standing condition someone could change: a policy, a staffing model, a design.',
  nullHypothesis: 'The rate is within its normal month-to-month variation.',
},
```

Then add the id to `DomainId` in `src/engine/types.ts`, to `DOMAIN_IDS` in `src/server.ts` and
`src/engine/settings.ts`, and to the two domain lists in `web/src/App.tsx` and
`web/src/Setup.tsx`. The typechecker will point at anything you missed.

## 2. Add a connector

A connector measures something before any reasoning starts, so the baseline rests on data
rather than on what the question claims. `src/engine/connectors/markets.ts` is the model to
copy: it fetches daily prices, works out the size of the move against the security's own
history and against the market, and returns a summary plus evidence items.

A connector returns:

```ts
interface Snapshot {
  summary: string;                    // one paragraph the framing stage reads
  evidence: Omit<Evidence, 'id'>[];   // each with kind: 'connector' and reliability 5
}
```

Call it from the framing step in `src/engine/engine.ts`, next to the existing
`marketSnapshot` call, guarded by whatever in the intake tells you it applies. Return
`undefined` when there is no data: the investigation carries on without it.

If the connector needs a credential, read it from an environment variable, document it in
`.env.example`, and add a check to `src/engine/system.ts` so `npm run doctor` and the Settings
window can say whether it is connected.

## 3. Use a different model provider

`src/engine/llm.ts` is the only file that knows how a model is reached. Everything else calls:

```ts
call<T>({ label, system, prompt, schema, web?, effort?, model?, timeoutMs?, signal? })
  → Promise<{ data: T; costUsd: number; durationMs: number }>
```

To put the engine behind another provider, keep that signature and replace the body. Three
things the rest of the engine relies on:

- `data` matches `schema`. Validate or repair before returning.
- When `web` is true the model can search and read the web. Research stages produce nothing
  useful without it.
- `costUsd` is the cost of that call. It feeds the cost shown on every report and the
  per-run cost limit.

## 4. Store investigations elsewhere

The engine sees only the `Store` interface in `src/engine/store.ts`: `save`, `get`, `list`,
`remove`, `recover`. An investigation is one JSON document with a handful of indexed columns
beside it, so the SQLite table maps directly onto a Postgres table with a JSONB column.
Implement the interface and pass your store to `new Engine(store)` in `src/server.ts` and
`src/cli.ts`.

## 5. Add a setting

1. Add the field to `Settings` in `src/engine/types.ts` and a default in `DEFAULTS` in
   `src/engine/settings.ts`.
2. Validate it in `clean()` in the same file. Anything not validated there is dropped.
3. If an environment variable should be able to pin it, add it to `pinned()`.
4. Read it where it is used with `getSettings()`. Settings are read on every call, so a change
   applies without a restart.
5. Add a control in the right section of `SettingsPanel` in `web/src/Setup.tsx`.

`npm run rca -- config` lists every setting and `config set <key> <value>` changes one, so a
new setting works from the command line as soon as step 2 is done.

## The local API

The server binds to `127.0.0.1` only and refuses changes from pages on other origins.

| Method and path | What it does |
|---|---|
| `GET /api/health` | Version, models in use, database path |
| `GET /api/system` | The readiness report shown in setup and Settings |
| `POST /api/system/test` | One small model call, to prove the connection |
| `GET /api/settings` · `PUT /api/settings` | Read or change settings |
| `PUT /api/settings/api-key` · `DELETE` | Save or remove the API key |
| `GET /api/investigations` | Summaries, newest first |
| `POST /api/investigations` | Start one: `{ statement, context?, profile?, domain?, asOf? }` |
| `GET /api/investigations/:id` | The full document |
| `GET /api/investigations/:id/events` | Server-sent events: `state` and `log` |
| `PATCH /api/investigations/:id` | Rename: `{ title }` |
| `POST /api/investigations/:id/cancel` | Stop a running one |
| `POST /api/investigations/:id/nodes/:nodeId/expand` | Trace one cause a level further |
| `GET /api/investigations/:id/report.html` · `report.md` | The report |
| `DELETE /api/investigations/:id` | Remove it |
| `GET /api/export.json` | Every investigation, for backup |
