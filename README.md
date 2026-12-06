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

Requirements: macOS, Node 22 or later, and the [Claude Code](https://claude.com/claude-code) CLI signed in (`claude`). The engine calls Claude through the CLI.

```sh
npm install

# Mac app
./mac/build.sh --install      # builds and copies RCA Crunch.app to /Applications

# or in a browser
npm start                     # http://127.0.0.1:4477

# or from the terminal
npm run rca -- "Tesla stock went down 2.5% today, why was that" --profile quick
```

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

### Configuration

| Variable | Default | Purpose |
|---|---|---|
| `RCA_PORT` | `4477` | Local server port |
| `RCA_DB` | `data/rcacrunch.db` | Database file |
| `RCA_MODEL` | `claude-opus-5-5` | Model for every stage |
| `RCA_MODEL_REASON`, `RCA_MODEL_RESEARCH` | | Override the model for reasoning or research stages |
| `RCA_CONCURRENCY` | `5` | Model calls in flight at once |

## How it works

[docs/DESIGN.md](docs/DESIGN.md) covers the pipeline, the scoring model, the stop rules and the architecture.

```
src/engine/engine.ts       orchestration: best-first search over the causal graph
src/engine/stages.ts       the prompt and output schema for each stage
src/engine/scoring.ts      probabilities, caps, contribution, classification
src/engine/domains.ts      domain packs
src/engine/connectors/     measured data (market prices)
src/engine/store.ts        storage
src/server.ts              local API and event stream
web/                       interface (React)
mac/                       macOS app shell (Swift)
```

## Development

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
