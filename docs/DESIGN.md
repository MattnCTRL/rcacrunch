# RCA Crunch: design

RCA Crunch answers "why did this happen?" by building a causal tree, testing every branch against evidence, and continuing to ask why of the branches that survive until each reaches a root cause. This document describes how it works, why it is built that way, and where it goes next.

## The problem with asking a model "why"

Ask a language model why Tesla fell 2.5% and it will produce a fluent paragraph. The paragraph will usually be wrong in one of five ways:

| Failure | What it looks like | What RCA Crunch does about it |
|---|---|---|
| Explains a problem that was misstated | Accepts "fell 2.5% today" when the market was closed, or the move was 3.3% | Verifies the premise first and restates the effect from measured data |
| Stops at the trigger | "Investors sold after an analyst downgrade" | A trigger can never be classified as a root. The tree keeps going until a stop rule is met |
| Tells one story | Picks the most available narrative and supports it | Generates rival causes across fixed families, including the null hypothesis, and scores them against each other |
| Confuses confident prose with evidence | Certainty comes from fluency | Probabilities are computed by a fixed formula from test scores and weighted evidence. A cause with no direct evidence cannot exceed 35% however well it reads |
| Never tries to be wrong | No disconfirmation | Every cause carries predictions that could refute it, researchers look for contrary evidence, and a red team attacks the leaders |

## Pipeline

```
statement
   │
   ▼
1. Intake        classify the domain, resolve dates, identify entities
2. Measure       connectors pull hard data before any reasoning (prices, betas, volumes)
3. Baseline      verify the premise, IS / IS NOT, significance, decomposition, timeline, boundary
4. Trace         repeat, best-first:
     a. generate   6 to 9 candidate causes across the domain's cause families
     b. research   one independent investigator per candidate, in parallel, for and against
     c. judge      all candidates scored against each other on seven tests
     d. red team   attack the leaders, verify their key claims, propose what was missed
     e. score      compute probability and contribution; classify
     f. select     the surviving cause with the largest share of the original effect is next
5. Findings      chains, roots, what was ruled out, residual, actions, what to watch
```

### 3. Baseline

Most failed analyses fail here. The baseline step produces:

- **Premise check**: confirmed, corrected, unverified or refuted. A refuted premise ends the investigation with that as the finding.
- **IS / IS NOT** (Kepner-Tregoe): what, where, when and extent, each with what the problem is and what it is not but could have been. A true cause has to explain both columns.
- **Significance**: whether the effect is outside normal variation at all. "Within normal range" is a legitimate answer.
- **Decomposition**: the effect split into parts that can be explained separately. For a stock move that is market, sector and security-specific.
- **Boundary**: where the investigation should stop, so "why" does not regress to the beginning of time.

### 4. Tracing

Tracing is a best-first search over the causal graph. Each expansion explains one node. After scoring, every surviving cause in the graph competes for the next expansion on its share of the original effect, so effort goes where it matters and a weak side branch is not traced five levels down.

**Generate.** Candidates are swept across cause families from the domain pack, so nothing is skipped by default. Each candidate must be specific and falsifiable, and comes with a mechanism, a prior, two or three predictions (at least one of which could refute it) and search queries. At the top level the null hypothesis is always on the list.

**Research.** One investigator per candidate, run in parallel and in isolation from each other so one narrative does not contaminate the rest. The brief is neutral: find out whether it happened and when, whether it produced this effect, and what speaks against it. Each fact becomes an evidence item with a source, a kind, a reliability grade (1 to 5), a stance and a strength (1 to 3).

**Judge.** One comparative pass scores all candidates on seven tests, 0 to 4, with reasoning that cites evidence:

| Test | Question |
|---|---|
| Timing | Did it precede the effect with a plausible lag? |
| Mechanism | Is there a concrete path from cause to effect? |
| Direct evidence | Is there evidence it operated here, not merely that it could? |
| Specificity | Does it explain why here, why now, and why not elsewhere? |
| Magnitude | Is it large enough for the share assigned to it? |
| Counterfactual | Without it, would the effect be absent or smaller? |
| Survives alternatives | Does it hold against contrary evidence and rival causes? |

The judge also estimates each cause's share of the effect, its role (trigger, cause, contributing factor, standing condition, noise) and whether "why" should be asked of it again.

**Red team.** A separate pass tries to break the leading causes: timing, reverse causation, common cause, base rates, one source repeated by many outlets, explanations written after the fact. It can search to verify the claims carrying the most weight, revise scores in either direction, and name causes the analysis missed.

### Scoring

Models supply judgements. Code computes every number.

```
logit(p) = logit(prior) + Σ weight(test) × llr(score)

llr:     0 → −1.5    1 → −0.7    2 → 0    3 → +0.6    4 → +1.2
weights: evidence 1.4; timing, specificity, counterfactual 1.0; mechanism, magnitude, alternatives 0.8
```

Failing a test costs more than passing earns. Then caps apply, and the lowest wins:

- cause dated after the effect: 3%
- no mechanism: 5%
- effect would have happened anyway: 20%
- refuted by the red team: 12%
- evidence base (supporting weight minus contradicting weight): under 0.3 caps at 35%, under 0.8 at 60%, under 1.6 at 85%, otherwise 95%

Evidence weight is reliability × strength per item. A second item from the same publisher counts half, a third a quarter: five articles repeating one wire story are one observation.

**Contribution** is probability × share, scaled so siblings never sum past 100%. Whatever is left is recorded as unexplained, and reported. A cause's weight in the whole investigation is the product of contributions down its path.

### Stop rules

A cause is a **root** when asking why again would stop being informative:

- **Actionable root**: a decision, policy, design or capability gap someone could change.
- **Structural**: a standing feature of the system that is the stable reason this kind of effect occurs.
- **Exogenous**: an external event outside the boundary.
- **Evidence exhausted**: its own candidate causes were investigated and none held up. It is reported as the deepest cause the evidence supports.

A surviving cause that was not traced, because of depth, budget or a share under 8%, is labelled **not traced further**, never root. The report says which limit applied, and any such node can be traced on request afterwards.

## Domain packs

The pipeline is the same in every domain. A pack supplies the cause families to sweep, what counts as good evidence, how to decompose the effect, what a root looks like, and the null hypothesis.

| Pack | Cause families | Typical root |
|---|---|---|
| Financial markets | Fundamentals, estimates, sector, macro, policy, positioning and flows, technicals, expectations | A shift in a fundamental driver, a structural feature of ownership or valuation, a policy decision |
| Operations and process | Method, machine, material, people, measurement, environment, management system, change | Process design, a missing control, a resourcing decision. Never a person |
| Software incident | Change, load, dependencies, defects, data, detection, architecture, process | Why the system let the change do harm and why it was not caught |
| Business performance | Demand, competition, offer, go-to-market, retention, delivery, organisation, measurement | A decision, a capability gap, a market shift |
| Decision review | Information, framing, assumptions, process, incentives, bias, execution, chance | How the decision was made, judged on what was knowable then |
| General | Change, direct causes, actions, systems and incentives, constraints, external events, safeguards | Whatever could be changed to prevent recurrence |

Connectors feed measured data into a pack. The markets connector computes the move, its size against the security's own history, its beta, the market-explained and residual parts, volume, and peer moves, all before the first model call that reasons about causes.

## What it is for

- **Problem solving.** The core use: an unexplained outcome, traced to causes that can be acted on.
- **Decision support.** Findings end in a decision matrix: actions ranked by impact and strength, weighted by the probability and size of the causes they address, divided by effort. Strength follows the action hierarchy, so a change to the system outranks a reminder to be careful.
- **Client diagnostics and sales.** Run on a prospect's stated problem, the report shows what the problem is actually made of, what it is not, and where the leverage is, with sources. Exports as Markdown.
- **Post-incident review.** The software and operations packs produce a blameless review with the timeline, contributing factors and ranked corrective actions.
- **Market commentary.** Separates what a move owes to the market, the sector and the security, and says when the honest answer is ordinary volatility.

## Architecture

```
┌──────────────────────────────── Mac app (Swift, WKWebView) ────────────────────────────────┐
│  sidebar: investigations │ findings · causal map · matrix · evidence · activity │ inspector  │
└──────────────────────────────────────────┬──────────────────────────────────────────────────┘
                                           │ HTTP + server-sent events (localhost only)
┌──────────────────────────────────────────▼──────────────────────────────────────────────────┐
│  server.ts (Hono)                                                                           │
│  engine/engine.ts     orchestration, best-first search, events                              │
│  engine/stages.ts     prompt and output schema for each stage                               │
│  engine/scoring.ts    probabilities, caps, contribution, classification, action priority    │
│  engine/domains.ts    domain packs          engine/connectors/   measured data              │
│  engine/llm.ts        model access          engine/store.ts      storage interface          │
└───────────────┬───────────────────────────────────────────────┬─────────────────────────────┘
                ▼                                               ▼
        Claude (schema-checked calls,                    SQLite (data/rcacrunch.db)
        web research where a stage needs it)
```

Design choices that matter:

- **Every model call returns schema-checked JSON.** Stages are functions from structured input to structured output, which is what lets code own the arithmetic.
- **Stages are isolated.** A researcher sees one candidate. The judge sees every dossier but did not write any. The red team sees the judge's scores and is asked to break them. No stage grades its own work.
- **Web content is data.** Research stages can search and read pages and nothing else: no shell, no files. Retrieved text is treated as evidence to weigh, never as instruction.
- **State is one document.** An investigation is a single JSON document, saved on every change and streamed to the UI as it changes. A stopped run keeps everything found up to that point.

### Moving online

The local build is the whole product on one machine. Three seams are in place for the move to hosted services:

1. `Store` is an interface with one SQLite implementation. The table is indexed columns plus the document as JSON, which is a Postgres table with a JSONB column.
2. `llm.ts` is the only file that knows how the model is reached. Swapping the local CLI for the API is contained there.
3. The engine already runs as a server with an event stream; the UI is a static bundle. Hosting needs a job queue for long runs, authentication, and per-tenant storage. None of that changes the engine.

## Not built yet

- Evidence the user supplies: files, spreadsheets, logs, pasted data, and connectors to internal systems. This is what turns the business and operations packs from web research into analysis of your own numbers.
- Steering during a run: adding a candidate, pinning or dismissing one, correcting a fact and re-scoring downstream.
- Researching red-team "missed" causes automatically. They are recorded on the map and can be traced by hand.
- Shared causes. The graph is stored as a tree; a deeper cause common to two branches appears twice.
- Calibration: scoring a set of historical cases with known causes and tuning weights and caps against them.
- Pre-mortem mode (the same pipeline run forward on a plan), PDF and slide export, more connectors (macro data, filings, options and positioning data).
