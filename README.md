```
 _  _ _   _ ___ _    ___   _   ___
| \| | | | | _ ) |  | __| /_\ | _ \
| .' | |_| | _ \ |__| _| / _ \|   /
|_|\_|\___/|___/____|___/_/ \_\_|_\
```

# RCA Crunch

Root cause analysis that keeps asking why. Built by [Nublear](https://nublear.com).

Give it a problem: a stock that fell, a metric that slipped, an incident, a decision that went wrong. RCA Crunch checks that the problem is real, lists what could have caused it, researches and scores each candidate against the evidence, and then asks why again of the causes that hold up. It stops when each branch reaches something you could act on, an outside event, or the limit of what the evidence supports.

It does not stop at "more people sold than bought."

![The causal map of an investigation, with one root cause open in the inspector](docs/images/causal-map.png)

## What you get

- **A verified baseline.** The premise is checked before anything is explained. If the numbers in the question are off, the investigation says so and works from the corrected ones.
- **A causal map.** Effect on the left, each column one "why" deeper. Every candidate cause is shown, including the ones that were ruled out and why.
- **Scores you can audit.** Each cause is graded on seven tests: timing, mechanism, direct evidence, specificity, magnitude, counterfactual, and whether it survives the alternatives. Probabilities are computed from those grades and the weight of the cited evidence by a fixed formula. A cause with no direct evidence cannot score above 35%, however plausible it sounds.
- **A red team.** The leading causes are attacked by a separate pass that verifies their key claims and looks for what was missed.
- **An honest remainder.** The share of the effect that no investigated cause explains is reported, not hidden.
- **A decision matrix.** Actions ranked by impact and strength, weighted by how probable and how large the causes they address are.
- **An evidence ledger.** Every fact, with its source and a reliability grade.

![The findings of the same investigation](docs/images/findings.png)

## Domains

Financial markets, business performance, operations and process, software incidents, decision reviews, and a general pack. The method is the same throughout; each pack supplies the families of cause to consider, what counts as good evidence, and what a root cause looks like in that field. For market questions a connector measures the move first: its size against the security's own history, how much the broad market explains, and what is left.

## Running it

You need macOS, Node 22 or later, and the [Claude Code](https://claude.com/claude-code) CLI. The engine reaches Claude through the CLI, on your own account.

```sh
git clone https://github.com/MattnCTRL/rcacrunch.git
cd rcacrunch
npm run setup                 # installs, builds the interface, checks this machine
npm run app                   # builds RCA Crunch.app and puts it in /Applications
```

Open RCA Crunch. The first launch walks through connecting Claude, choosing a default depth and setting a cost limit, and ends on your first question.

Prefer a browser or a terminal:

```sh
npm start                     # http://127.0.0.1:4477
npm run rca -- "Tesla stock went down 2.5% today, why was that" --profile quick
```

### Connecting an account

RCA Crunch has no account of its own. Model calls are paid for in one of two ways, chosen during setup and changeable in Settings (⌘,):

- **Claude subscription.** Sign in once with `claude auth login`. Runs draw on your plan's usage.
- **Anthropic API key.** Paste a key in Settings. Runs are billed to your Console account at standard API rates. The key is kept in a file only your user can read, beside the database, and is never sent back to the interface.

`npm run doctor` reports whether the machine is ready and what to fix if it is not. Add `--test` to make one small model call and prove the whole path.

Three depths:

| Depth | Levels | Typical time |
|---|---|---|
| Quick | up to 3 | 10 to 15 minutes |
| Standard | up to 4, top levels red-teamed | 25 to 40 minutes |
| Deep | up to 5, every level red-teamed | an hour or more |

### The Mac app

The window drags from anywhere along the top, remembers its size, text size and pane widths, and posts a notification when an investigation finishes while you are elsewhere. The Dock icon counts investigations in progress.

| Keys | Action |
|---|---|
| ⌘N | New investigation |
| ⌘, | Settings: account, model, defaults, data |
| ⌘1 to ⌘6 | Findings, causal map, matrix, evidence, activity, report |
| ⌘K | Command palette: jump to any investigation or action |
| ⌘F | Search investigations |
| ⌃⌘S, ⌥⌘I | Show or hide the sidebar, the inspector |
| ⌘[ and ⌘] | Back and forward |
| ⌘E, ⇧⌘E | Export the report as PDF, as Markdown |
| ⌘P | Print the report |
| ⌘+, ⌘−, ⌘0 | Text size |

On the causal map, drag to pan, pinch or ⌘-scroll to zoom, and use the arrow keys to walk the tree. Right-click an investigation in the sidebar to rename it, export it, or run it again at another depth.

### The report

Every investigation produces a finished document: the question and the bottom line on page one with the key numbers and what the run cost, then the summary, the causal tree, each root cause with its strongest evidence for and against, what was ruled out, what to do, what to watch, and the limits of the conclusion. The problem baseline, the full scoring matrix and the evidence register follow as appendices. The Report tab previews it; ⌘E saves it as a paginated PDF.

To produce the PDF from a script, without opening the app:

```sh
"/Applications/RCA Crunch.app/Contents/MacOS/RCACrunch" --export-pdf <investigation-id> report.pdf
```

Investigations are stored in a local SQLite database at `data/rcacrunch.db`. Nothing leaves the machine except the model calls and the web research they perform.

### The command line

```sh
npm run rca -- list                              # investigations in the local database
npm run rca -- show 9a52                         # the finding and root causes of one
npm run rca -- export 9a52 --format html         # md, html or json
npm run rca -- config                            # every setting and where it comes from
npm run rca -- config set budgetUsd 20           # stop a run once it has cost $20
npm run doctor                                   # is this machine ready?
```

### Configuration

Settings live in `data/settings.json` and are edited in the app or with `config set`. An environment variable wins over a saved setting and shows as locked in Settings. [.env.example](.env.example) lists them all.

| Setting | Variable | Default | Purpose |
|---|---|---|---|
| `model` | `RCA_MODEL`, `RCA_MODEL_REASON` | `claude-opus-5-5` | Model for reasoning stages |
| `researchModel` | `RCA_MODEL_RESEARCH` | same as `model` | Model for web research |
| `billing` | `RCA_BILLING` | `subscription` | `subscription` or `api_key` |
| `budgetUsd` | `RCA_BUDGET_USD` | `0` (none) | Stop tracing once a run has cost this much |
| `concurrency` | `RCA_CONCURRENCY` | `5` | Model calls in flight at once |
| `defaultProfile` | | `standard` | Depth a new investigation starts with |
| `defaultDomain` | | `auto` | Domain pack a new investigation starts with |
| `claudePath` | `RCA_CLAUDE_BIN` | found on `PATH` | Where the `claude` executable is |
| | `RCA_PORT` | `4477` | Local server port |
| | `RCA_DB` | `data/rcacrunch.db` | Database file; settings and reports live beside it |

## How it works

[docs/DESIGN.md](docs/DESIGN.md) covers the pipeline, the scoring model, the stop rules and the architecture.

```
src/engine/engine.ts       orchestration: best-first search over the causal graph
src/engine/stages.ts       the prompt and output schema for each stage
src/engine/scoring.ts      probabilities, caps, contribution, classification
src/engine/domains.ts      domain packs
src/engine/connectors/     measured data (market prices)
src/engine/store.ts        storage
src/engine/llm.ts          the one place that knows how a model is reached
src/engine/settings.ts     saved settings and the API key file
src/engine/system.ts       the readiness report behind setup, Settings and doctor
src/server.ts              local API and event stream
web/                       interface (React)
mac/                       macOS app shell (Swift)
```

## Building on it

RCA Crunch is meant to be extended. Each of these is one file:

- **A new field.** Add a domain pack: the families of cause to sweep, what good evidence looks like, what a root is.
- **Your own data.** Add a connector that measures the problem before reasoning starts, the way the markets connector measures a price move.
- **Another model provider.** Replace the body of `call` in `src/engine/llm.ts`.
- **Hosted storage.** Implement the five-method `Store` interface.

[docs/EXTENDING.md](docs/EXTENDING.md) has a worked example of each and the local API reference. [CONTRIBUTING.md](CONTRIBUTING.md) covers setup, checks and style.

```sh
npm test            # scoring tests
npm run typecheck
npm run server      # API on :4477
npm run dev:web     # interface on :4478 with hot reload
```

## Limits

RCA Crunch reasons from public information and whatever context you give it. It cannot see data it has no access to, and for many business and operations questions the decisive evidence is internal. When it cannot get to the bottom of something it says where it stopped and why. Its output on markets is analysis, not investment advice.

## Licence

MIT. Copyright (c) 2026 Nublear.
