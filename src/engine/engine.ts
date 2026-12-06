// The orchestrator. One investigation runs as:
//   intake -> measure (connectors) -> frame the problem -> trace causes best-first -> synthesise.
// Tracing expands one node at a time: generate candidate causes, research the best in parallel,
// judge them against each other, red-team the leaders, score, then pick the most consequential
// surviving cause anywhere in the graph and ask "why" of it. It stops when every surviving branch
// has reached a root, the depth limit, or the budget.

import { randomUUID } from 'node:crypto';
import { marketSnapshot } from './connectors/markets.ts';
import { call, models } from './llm.ts';
import { getSettings } from './settings.ts';
import { actionPriority, allocateContribution, causalChains, clamp, classify, scoreNode, THRESHOLD } from './scoring.ts';
import * as S from './stages.ts';
import type { Store } from './store.ts';
import {
  CRITERIA,
  PROFILES,
  type CauseNode,
  type DomainId,
  type EngineEvent,
  type Evidence,
  type Investigation,
  type InvestigationInput,
  type LogEntry,
  type Stance,
} from './types.ts';

type Listener = (e: EngineEvent) => void;

const PARALLEL_EXPANSIONS = 3;
const now = () => new Date().toISOString();

function blankNode(id: string, parent: CauseNode | null, statement: string): CauseNode {
  return {
    id,
    parentId: parent?.id ?? null,
    depth: parent ? parent.depth + 1 : 0,
    statement,
    mechanism: '',
    category: '',
    status: 'proposed',
    classification: parent ? 'unassessed' : 'effect',
    role: 'cause',
    prior: 0.2,
    predictions: [],
    queries: [],
    researchSummary: '',
    gaps: [],
    links: [],
    criteria: {},
    share: 0,
    verdict: '',
    terminal: 'no',
    terminalReason: '',
    nextWhy: '',
    challenge: null,
    credence: parent ? 0 : 1,
    credenceCap: '',
    support: 0,
    contra: 0,
    contribution: parent ? 0 : 1,
    globalWeight: parent ? 0 : 1,
    confidence: 'speculative',
    stopReason: '',
    children: [],
    unexplained: 0,
    source: 'generated',
  };
}

export class Engine {
  private listeners = new Map<string, Set<Listener>>();
  private live = new Map<string, { inv: Investigation; abort: AbortController; timer: NodeJS.Timeout | null }>();

  constructor(private store: Store) {}

  // ---------- public API ----------

  create(input: InvestigationInput): Investigation {
    const inv: Investigation = {
      id: randomUUID().slice(0, 8),
      createdAt: now(),
      updatedAt: now(),
      status: 'queued',
      stage: 'intake',
      error: '',
      input,
      frame: null,
      rootId: 'H0',
      nodes: {},
      evidence: {},
      synthesis: null,
      log: [],
      stats: { calls: 0, failedCalls: 0, costUsd: 0, webCalls: 0, startedAt: now(), finishedAt: '', expansions: 0 },
    };
    this.store.save(inv);
    this.start(inv, (signal) => this.runAll(inv, signal));
    return inv;
  }

  get(id: string): Investigation | undefined {
    return this.live.get(id)?.inv ?? this.store.get(id);
  }

  /** True while any investigation is in progress. */
  busy(): boolean {
    return this.live.size > 0;
  }

  isRunning(id: string): boolean {
    return this.live.has(id);
  }

  subscribe(id: string, fn: Listener): () => void {
    if (!this.listeners.has(id)) this.listeners.set(id, new Set());
    this.listeners.get(id)!.add(fn);
    return () => this.listeners.get(id)?.delete(fn);
  }

  rename(id: string, title: string): boolean {
    const inv = this.get(id);
    if (!inv?.frame) return false;
    inv.frame.title = title.slice(0, 120);
    this.flush(inv);
    return true;
  }

  cancel(id: string): boolean {
    const l = this.live.get(id);
    if (!l) return false;
    l.abort.abort();
    return true;
  }

  /** Ask "why" of one more node on a finished investigation, then rewrite the findings. */
  expandNode(id: string, nodeId: string): Investigation | undefined {
    if (this.live.has(id)) return undefined;
    const inv = this.store.get(id);
    const node = inv?.nodes[nodeId];
    if (!inv || !node || !inv.frame || node.children.length > 0) return undefined;
    inv.error = '';
    this.start(inv, async (signal) => {
      inv.stage = 'tracing';
      node.terminal = 'no';
      node.status = 'expanding';
      this.log(inv, 'info', `Tracing further on request: ${node.statement}`, node.id);
      await this.expand(inv, node, signal);
      this.finalise(inv);
      await this.synthesise(inv, signal);
    });
    return inv;
  }

  // ---------- run plumbing ----------

  private start(inv: Investigation, work: (signal: AbortSignal) => Promise<void>): void {
    const abort = new AbortController();
    this.live.set(inv.id, { inv, abort, timer: null });
    inv.status = 'running';
    this.flush(inv);
    work(abort.signal)
      .then(() => {
        inv.status = 'complete';
        inv.stage = 'done';
      })
      .catch((e) => {
        const msg = e instanceof Error ? e.message : String(e);
        if (abort.signal.aborted) {
          inv.status = 'cancelled';
          inv.error = 'Cancelled. Findings up to that point are kept.';
        } else {
          inv.status = 'failed';
          inv.error = msg;
          this.log(inv, 'error', msg);
        }
        for (const n of Object.values(inv.nodes)) {
          if (n.status === 'researching' || n.status === 'judging') n.status = 'not_investigated';
          if (n.status === 'expanding') n.status = n.children.length ? 'expanded' : 'scored';
        }
        classify(inv);
      })
      .finally(() => {
        inv.stats.finishedAt = now();
        const l = this.live.get(inv.id);
        if (l?.timer) clearTimeout(l.timer);
        this.live.delete(inv.id);
        this.flush(inv);
      });
  }

  /** Save and broadcast now. */
  private flush(inv: Investigation): void {
    this.store.save(inv);
    this.listeners.get(inv.id)?.forEach((fn) => fn({ type: 'state', investigation: inv }));
  }

  /** Save and broadcast soon; coalesces bursts of updates. */
  private touch(inv: Investigation): void {
    const l = this.live.get(inv.id);
    if (!l || l.timer) return;
    l.timer = setTimeout(() => {
      l.timer = null;
      this.flush(inv);
    }, 600);
  }

  private log(inv: Investigation, level: LogEntry['level'], msg: string, nodeId?: string): void {
    const entry: LogEntry = { t: now(), level, msg, nodeId };
    inv.log.push(entry);
    if (inv.log.length > 400) inv.log.splice(0, inv.log.length - 400);
    this.listeners.get(inv.id)?.forEach((fn) => fn({ type: 'log', entry }));
    this.touch(inv);
  }

  private async ask<T>(inv: Investigation, o: Parameters<typeof call>[0]): Promise<T> {
    inv.stats.calls++;
    if (o.web) inv.stats.webCalls++;
    try {
      const r = await call<T>(o);
      inv.stats.costUsd = Math.round((inv.stats.costUsd + r.costUsd) * 10000) / 10000;
      return r.data;
    } catch (e) {
      inv.stats.failedCalls++;
      throw e;
    }
  }

  private addEvidence(inv: Investigation, e: Omit<Evidence, 'id'>): Evidence {
    const dup = Object.values(inv.evidence).find((x) => x.url === e.url && x.claim === e.claim);
    if (dup) return dup;
    const id = `E${Object.keys(inv.evidence).length + 1}`;
    const item: Evidence = {
      ...e,
      id,
      claim: String(e.claim || '').trim(),
      excerpt: String(e.excerpt || ''),
      url: String(e.url || ''),
      reliability: clamp(Math.round(Number(e.reliability) || 2), 1, 5),
    };
    inv.evidence[id] = item;
    return item;
  }

  private addNode(inv: Investigation, parent: CauseNode, statement: string): CauseNode {
    const id = `H${Object.keys(inv.nodes).length}`;
    const n = blankNode(id, parent, statement);
    inv.nodes[id] = n;
    parent.children.push(id);
    return n;
  }

  // ---------- the pipeline ----------

  private async runAll(inv: Investigation, signal: AbortSignal): Promise<void> {
    const cfg = PROFILES[inv.input.profile];

    // 1. Intake
    inv.stage = 'intake';
    this.log(inv, 'info', 'Reading the problem statement.');
    const intake = await this.ask<{ domain: DomainId; eventDate: string; tickers: string[]; benchmarks: string[] }>(inv, {
      label: 'intake',
      system: S.intake.system,
      prompt: S.intake.prompt(inv),
      schema: S.intake.schema,
      effort: 'low',
      model: models().reason,
      signal,
      timeoutMs: 180_000,
    });
    const domain: DomainId = inv.input.domain === 'auto' ? intake.domain : inv.input.domain;

    // 2. Measure
    let measured = '';
    if (domain === 'markets' && intake.tickers.length) {
      for (const t of intake.tickers.slice(0, 2)) {
        try {
          const snap = await marketSnapshot(t, intake.eventDate || inv.input.asOf, intake.benchmarks);
          if (snap) {
            measured += `${snap.summary}\n`;
            snap.evidence.forEach((e) => this.addEvidence(inv, e));
            this.log(inv, 'info', `Measured ${snap.symbol} for the ${snap.sessionDate} session against the market and its benchmarks.`);
          } else this.log(inv, 'warn', `No price data available for ${t}.`);
        } catch (e) {
          this.log(inv, 'warn', `Price data for ${t} could not be fetched: ${e instanceof Error ? e.message : e}`);
        }
      }
    }

    // 3. Frame
    inv.stage = 'framing';
    this.log(inv, 'info', 'Establishing the baseline: verifying the premise and the facts.');
    const fr = await this.ask<any>(inv, {
      label: 'frame',
      system: S.frame.system,
      prompt: S.frame.prompt(inv, domain, measured),
      schema: S.frame.schema,
      web: true,
      effort: cfg.effortReason === 'xhigh' ? 'high' : cfg.effortReason,
      model: models().reason,
      signal,
      timeoutMs: 720_000,
    });
    inv.frame = {
      title: fr.title,
      effect: fr.effect,
      domain,
      premise: fr.premise,
      isIsNot: fr.isIsNot ?? [],
      significance: fr.significance,
      components: (fr.components ?? []).map((c: any) => ({ ...c, share: Number(c.share) })),
      timeline: fr.timeline ?? [],
      boundary: fr.boundary,
      openQuestions: fr.openQuestions ?? [],
    };
    for (const e of fr.evidence ?? []) this.addEvidence(inv, { ...e, addedBy: 'framing' });
    const root = blankNode('H0', null, inv.frame.effect);
    inv.nodes.H0 = root;
    this.log(inv, 'info', `Premise ${inv.frame.premise.status}. Effect: ${inv.frame.effect}`);
    this.flush(inv);

    if (inv.frame.premise.status === 'refuted') {
      inv.synthesis = {
        headline: 'The event described did not happen as stated, so there is no cause to find.',
        answer: inv.frame.premise.note,
        chains: [],
        rootCauses: [],
        ruledOut: [],
        uncertainties: inv.frame.openQuestions,
        wouldChangeMind: [],
        actions: [],
        monitors: [],
      };
      return;
    }

    // 4. Trace, best-first
    inv.stage = 'tracing';
    root.status = 'expanding';
    await this.expand(inv, root, signal, true);

    const inflight = new Set<Promise<void>>();
    for (;;) {
      if (signal.aborted) throw new Error('cancelled');
      while (inv.stats.expansions < cfg.maxExpansions && inflight.size < PARALLEL_EXPANSIONS) {
        if (this.overBudget(inv)) break;
        const next = this.pickNext(inv);
        if (!next) break;
        next.status = 'expanding';
        this.log(inv, 'info', `Asking why (level ${next.depth + 1}): ${next.nextWhy || next.statement}`, next.id);
        const p: Promise<void> = this.expand(inv, next, signal).finally(() => inflight.delete(p));
        inflight.add(p);
      }
      if (inflight.size === 0) break;
      await Promise.race(inflight);
    }
    this.finalise(inv);

    // 5. Synthesise
    await this.synthesise(inv, signal);
  }

  /** The most consequential surviving cause not yet traced, or undefined when tracing is done. */
  private pickNext(inv: Investigation): CauseNode | undefined {
    const cfg = PROFILES[inv.input.profile];
    return Object.values(inv.nodes)
      .filter((n) => {
        if (n.parentId === null || n.status !== 'scored' || n.terminal !== 'no') return false;
        if (n.credence < THRESHOLD.operative || n.depth >= cfg.maxDepth || n.globalWeight < THRESHOLD.drillWeight) return false;
        const parent = inv.nodes[n.parentId]!;
        const drilled = parent.children.filter((c) => ['expanding', 'expanded'].includes(inv.nodes[c]!.status)).length;
        return drilled < cfg.drillPerNode;
      })
      .sort((a, b) => b.globalWeight - a.globalWeight)[0];
  }

  /** True once a run has spent its cost limit. Tracing stops there and the findings are written from what exists. */
  private overBudget(inv: Investigation): boolean {
    const limit = getSettings().budgetUsd;
    if (!limit || inv.stats.costUsd < limit) return false;
    if (!inv.budgetStop) {
      inv.budgetStop = true;
      this.log(inv, 'warn', `Reached the cost limit of $${limit.toFixed(2)} for a run. No further causes will be traced.`);
    }
    return true;
  }

  /** Record why each surviving but untraced cause was left where it is. */
  private finalise(inv: Investigation): void {
    const cfg = PROFILES[inv.input.profile];
    for (const n of Object.values(inv.nodes)) {
      if (n.parentId === null || n.status !== 'scored' || n.terminal !== 'no' || n.credence < THRESHOLD.operative) continue;
      n.stopReason =
        n.depth >= cfg.maxDepth
          ? `Reached the depth limit of ${cfg.maxDepth} levels for a ${inv.input.profile} investigation. A deeper cause likely exists.`
          : n.globalWeight < THRESHOLD.drillWeight
            ? `Accounts for only ${Math.round(n.globalWeight * 100)}% of the effect, too little to justify tracing further.`
            : inv.budgetStop
              ? `Not traced further: the run reached its cost limit. A deeper cause likely exists.`
              : `Not traced further within the ${inv.input.profile} budget. A deeper cause likely exists.`;
    }
    classify(inv);
  }

  /** Investigate the causes of one node: generate, research, judge, red-team, score. */
  private async expand(inv: Investigation, parent: CauseNode, signal: AbortSignal, isRoot = false): Promise<void> {
    const cfg = PROFILES[inv.input.profile];
    inv.stats.expansions++;
    try {
      // Generate
      const gen = await this.ask<{ hypotheses: any[] }>(inv, {
        label: `generate ${parent.id}`,
        system: S.generate.system,
        prompt: S.generate.prompt(inv, parent, cfg.researchPerNode + 1),
        schema: S.generate.schema,
        effort: cfg.effortReason === 'xhigh' ? 'high' : cfg.effortReason,
        model: models().reason,
        signal,
        timeoutMs: 480_000,
      });
      const created = (gen.hypotheses ?? []).slice(0, 10).map((h) => {
        const n = this.addNode(inv, parent, String(h.statement));
        n.mechanism = String(h.mechanism || '');
        n.category = String(h.category || '');
        n.prior = clamp(Number(h.prior) || 0.1, 0.02, 0.9);
        n.predictions = (h.predictions ?? []).slice(0, 4).map((c: string) => ({ claim: String(c), outcome: 'unchecked' as const, note: '' }));
        n.queries = (h.queries ?? []).slice(0, 4).map(String);
        return n;
      });
      if (!created.length) throw new Error('no candidate causes were generated');
      const chosen = [...created].sort((a, b) => b.prior - a.prior).slice(0, cfg.researchPerNode);
      for (const n of created) n.status = chosen.includes(n) ? 'researching' : 'not_investigated';
      this.log(inv, 'info', `${created.length} candidate causes; researching the ${chosen.length} most likely.`, parent.id);
      this.flush(inv);

      // Research, in parallel
      await Promise.all(
        chosen.map(async (n) => {
          try {
            const r = await this.ask<any>(inv, {
              label: `research ${n.id}`,
              system: S.research.system,
              prompt: S.research.prompt(inv, parent, n),
              schema: S.research.schema,
              web: true,
              effort: cfg.effortResearch,
              model: models().research,
              signal,
              timeoutMs: 900_000,
            });
            n.researchSummary = String(r.summary || '');
            n.gaps = (r.gaps ?? []).map(String);
            for (const e of r.evidence ?? []) this.link(inv, n, e, 'research');
            for (const x of r.established ?? []) {
              const item = inv.evidence[String(x.id).trim().replace(/[^A-Za-z0-9]/g, '')];
              if (item && !n.links.some((l) => l.evidenceId === item.id))
                n.links.push({ evidenceId: item.id, stance: x.stance, strength: clamp(Math.round(Number(x.strength) || 1), 1, 3), note: String(x.note || '') });
            }
            for (const c of r.predictionChecks ?? []) {
              const p = n.predictions[Math.round(Number(c.index))];
              if (p) {
                p.outcome = c.outcome;
                p.note = String(c.note || '');
              }
            }
            this.log(inv, 'info', `Researched: ${n.statement} (${n.links.length} evidence items)`, n.id);
          } catch (e) {
            if (signal.aborted) throw e;
            n.researchSummary = 'Research on this candidate failed, so it is scored on the baseline facts alone.';
            this.log(inv, 'warn', `Research failed for ${n.id}: ${e instanceof Error ? e.message : e}`, n.id);
          }
          n.status = 'judging';
          this.touch(inv);
        }),
      );

      // Judge
      const j = await this.ask<{ judgements: any[] }>(inv, {
        label: `judge ${parent.id}`,
        system: S.judge.system,
        prompt: S.judge.prompt(inv, parent, chosen),
        schema: S.judge.schema,
        effort: cfg.effortReason,
        model: models().reason,
        signal,
        timeoutMs: 600_000,
      });
      for (const n of chosen) {
        const g = (j.judgements ?? []).find((x) => String(x.id).trim().replace(/[^A-Za-z0-9]/g, '') === n.id);
        if (!g) {
          n.status = 'not_investigated';
          this.log(inv, 'warn', `The judge returned no scores for ${n.id}.`, n.id);
          continue;
        }
        for (const c of CRITERIA) n.criteria[c] = { score: clamp(Math.round(Number(g[c]?.score ?? 2)), 0, 4), why: String(g[c]?.why || '') };
        n.share = clamp(Number(g.share) || 0, 0, 1);
        n.role = g.role;
        // Noise has no deeper cause. Otherwise a first-level cause is proximate by construction:
        // only an outside event may end the tracing there.
        n.terminal = g.role === 'noise' ? 'structural' : n.depth === 1 && g.terminal !== 'exogenous' ? 'no' : g.terminal;
        n.terminalReason = String(g.terminalReason || '');
        n.nextWhy = String(g.nextWhy || '');
        n.verdict = String(g.verdict || '');
        n.status = 'scored';
        scoreNode(n, inv.evidence);
      }
      allocateContribution(parent, inv.nodes);
      classify(inv);
      this.flush(inv);

      // Red team the leaders
      const leaders = chosen
        .filter((n) => n.status === 'scored' && n.credence >= 0.3)
        .sort((a, b) => b.credence * b.share - a.credence * a.share)
        .slice(0, 3);
      if (parent.depth <= cfg.challengeDepth && leaders.length) {
        this.log(inv, 'info', `Red team is attacking the ${leaders.length} leading ${leaders.length === 1 ? 'cause' : 'causes'}.`, parent.id);
        try {
          const ch = await this.ask<any>(inv, {
            label: `challenge ${parent.id}`,
            system: S.challenge.system,
            prompt: S.challenge.prompt(inv, parent, leaders),
            schema: S.challenge.schema,
            web: true,
            effort: cfg.effortReason === 'xhigh' ? 'high' : cfg.effortReason,
            model: models().reason,
            signal,
            timeoutMs: 900_000,
          });
          for (const e of ch.evidence ?? []) {
            const target = leaders.find((n) => n.id === String(e.hypothesisId).trim());
            if (target) this.link(inv, target, e, 'challenge');
          }
          for (const r of ch.reviews ?? []) {
            const n = leaders.find((x) => x.id === String(r.id).trim());
            if (!n) continue;
            const revisions = (r.revisions ?? [])
              .filter((v: any) => CRITERIA.includes(v.criterion) && n.criteria[v.criterion as keyof typeof n.criteria])
              .map((v: any) => {
                const c = n.criteria[v.criterion as (typeof CRITERIA)[number]]!;
                const to = clamp(Math.round(Number(v.score)), 0, 4);
                const rev = { criterion: v.criterion, from: c.score, to, why: String(v.why || '') };
                c.score = to;
                c.why = `${c.why} [Red team: ${rev.why}]`;
                return rev;
              })
              .filter((v: any) => v.from !== v.to);
            n.challenge = { verdict: r.verdict, objections: (r.objections ?? []).map((o: any) => ({ type: String(o.type), text: String(o.text) })), revisions };
            scoreNode(n, inv.evidence);
            this.log(inv, n.challenge.verdict === 'upheld' ? 'info' : 'warn', `Red team ${n.challenge.verdict}: ${n.statement} (now ${Math.round(n.credence * 100)}%)`, n.id);
          }
          for (const m of (ch.missed ?? []).slice(0, 3)) {
            const n = this.addNode(inv, parent, String(m.statement));
            n.mechanism = String(m.mechanism || '');
            n.category = 'Raised by red team';
            n.verdict = String(m.why || '');
            n.status = 'not_investigated';
            n.source = 'challenge';
          }
          allocateContribution(parent, inv.nodes);
        } catch (e) {
          if (signal.aborted) throw e;
          this.log(inv, 'warn', `Red team step failed: ${e instanceof Error ? e.message : e}`, parent.id);
        }
      }

      parent.status = 'expanded';
      classify(inv);
      const held = chosen.filter((n) => n.credence >= THRESHOLD.operative).length;
      this.log(inv, 'info', `Level ${parent.depth + 1} scored: ${held} of ${chosen.length} candidates hold up; ${Math.round(parent.unexplained * 100)}% unexplained.`, parent.id);
      this.flush(inv);
    } catch (e) {
      if (signal.aborted || isRoot) throw e;
      // A failed deep expansion should not sink the whole investigation.
      parent.status = 'scored';
      parent.stopReason = `Tracing further failed (${e instanceof Error ? e.message : e}).`;
      for (const c of parent.children) {
        const k = inv.nodes[c]!;
        if (k.status === 'researching' || k.status === 'judging' || k.status === 'proposed') k.status = 'not_investigated';
      }
      this.log(inv, 'error', parent.stopReason, parent.id);
      classify(inv);
      this.flush(inv);
    }
  }

  private link(inv: Investigation, n: CauseNode, e: any, addedBy: Evidence['addedBy']): void {
    if (!e?.claim) return;
    const item = this.addEvidence(inv, { ...e, addedBy });
    const stance: Stance = ['supports', 'contradicts', 'context'].includes(e.stance) ? e.stance : 'context';
    if (n.links.some((l) => l.evidenceId === item.id)) return;
    n.links.push({ evidenceId: item.id, stance, strength: clamp(Math.round(Number(e.strength) || 1), 1, 3), note: String(e.note || '') });
  }

  private async synthesise(inv: Investigation, signal: AbortSignal): Promise<void> {
    inv.stage = 'synthesis';
    this.log(inv, 'info', 'Writing the findings.');
    const chains = causalChains(inv);
    const s = await this.ask<any>(inv, {
      label: 'synthesis',
      system: S.synthesize.system,
      prompt: S.synthesize.prompt(inv, chains),
      schema: S.synthesize.schema,
      effort: PROFILES[inv.input.profile].effortReason,
      model: models().reason,
      signal,
      timeoutMs: 600_000,
    });
    const has = (id: string) => Boolean(inv.nodes[String(id).trim()]);
    inv.synthesis = {
      headline: String(s.headline || ''),
      answer: String(s.answer || ''),
      chains: chains.map((c) => ({ ...c, narrative: String((s.chains ?? []).find((x: any) => String(x.leafId).trim() === c.leafId)?.narrative || '') })),
      rootCauses: (s.rootCauses ?? []).filter((r: any) => has(r.nodeId)).map((r: any) => ({ nodeId: String(r.nodeId).trim(), whyRoot: String(r.whyRoot) })),
      ruledOut: (s.ruledOut ?? []).filter((r: any) => has(r.nodeId)).map((r: any) => ({ nodeId: String(r.nodeId).trim(), why: String(r.why) })),
      uncertainties: (s.uncertainties ?? []).map(String),
      wouldChangeMind: (s.wouldChangeMind ?? []).map(String),
      actions: (s.actions ?? [])
        .map((a: any) => {
          const addresses = (a.addresses ?? []).map((x: any) => String(x).trim()).filter(has);
          return { ...a, addresses, priority: actionPriority({ ...a, addresses }, inv.nodes) };
        })
        .sort((a: any, b: any) => b.priority - a.priority),
      monitors: s.monitors ?? [],
    };
    this.log(inv, 'info', `Done. ${inv.synthesis.headline}`);
  }
}
