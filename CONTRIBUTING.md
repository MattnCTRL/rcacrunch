# Contributing

Thanks for taking a look. RCA Crunch is small on purpose: a few thousand lines of TypeScript, a
React interface and a Swift shell. You can read all of it in an afternoon.

## Get it running

```sh
git clone https://github.com/MattnCTRL/rcacrunch.git
cd rcacrunch
npm run setup        # installs, builds the interface, checks this machine
```

`npm run setup` ends with the same report as `npm run doctor`. If anything is marked `FIX`, the
line underneath says what to do. The two things most people need:

```sh
npm install -g @anthropic-ai/claude-code    # the Claude Code CLI
claude auth login                           # sign in once
```

Then pick how you want to work:

```sh
npm run app          # build the Mac app and install it in /Applications
npm start            # or run it in a browser at http://127.0.0.1:4477
npm run rca -- "Why did checkout latency triple after Tuesday's deploy?" --profile quick
```

For interface work, run the engine and the dev server side by side:

```sh
npm run server       # API on :4477
npm run dev:web      # interface on :4478 with hot reload
```

## Before you open a pull request

```sh
npm run typecheck
npm test
```

Both run in CI. Tests cover the scoring model, which is the part that must not drift: a
probability in a report has to mean the same thing next month as it does today. If you change
`src/engine/scoring.ts`, add or update a test that shows the behaviour you intended.

An investigation costs real model usage, so there is no end-to-end test in CI. If your change
touches the pipeline, run one quick investigation and say in the pull request what you ran and
what came out.

## Where things are

| You want to | Start in |
|---|---|
| Teach it a new field | `src/engine/domains.ts` |
| Give it measured data to start from | `src/engine/connectors/` |
| Change what a stage asks the model | `src/engine/stages.ts` |
| Change how causes are scored or classified | `src/engine/scoring.ts` |
| Use a different model provider | `src/engine/llm.ts` |
| Store investigations somewhere else | `src/engine/store.ts` |
| Add a setting | `src/engine/settings.ts`, then `web/src/Setup.tsx` |
| Change the report | `src/engine/report-html.ts` and `src/engine/report.ts` |
| Add an API route | `src/server.ts` |

[docs/EXTENDING.md](docs/EXTENDING.md) walks through each of these.
[docs/DESIGN.md](docs/DESIGN.md) explains why the pipeline is shaped the way it is.

## Style

- TypeScript is strict. No `any` in new code unless a comment says why.
- Comments explain why, not what. A comment that restates the next line gets deleted.
- Model output is never trusted for arithmetic. Anything that is a number in the report is
  computed in `scoring.ts` from graded inputs.
- User-facing text is plain. Say what happened and what to do about it.

## Reporting a problem

Open an issue with what you asked, the depth you ran it at, and what you expected. For a wrong
or weak finding, the most useful attachment is the investigation itself:

```sh
npm run rca -- list
npm run rca -- export <id> --format json
```

Check the export for anything you would rather not share before attaching it.
