// Deterministic scoring. Models supply judgements (criterion scores, evidence stances, shares);
// every number shown as a probability or a contribution is computed here, so it can be audited
// and so a persuasive narrative cannot outrun the evidence behind it.

import { CRITERIA, type CauseNode, type CriterionId, type Evidence, type Investigation } from './types.ts';

export const CRITERION_WEIGHT: Record<CriterionId, number> = {
  temporal: 1.0,
  mechanism: 0.8,
  evidence: 1.4,
  specificity: 1.0,
  magnitude: 0.8,
  counterfactual: 1.0,
  alternatives: 0.8,
};

export const CRITERION_LABEL: Record<CriterionId, string> = {
  temporal: 'Timing',
  mechanism: 'Mechanism',
  evidence: 'Direct evidence',
  specificity: 'Specificity',
  magnitude: 'Magnitude',
  counterfactual: 'Counterfactual',
  alternatives: 'Survives alternatives',
};

export const CRITERION_QUESTION: Record<CriterionId, string> = {
  temporal: 'Did the cause come before the effect, with a plausible lag?',
  mechanism: 'Is there a concrete, known path from cause to effect?',
  evidence: 'Is there direct evidence that it operated in this case?',
  specificity: 'Does it explain why here, why now, and why not elsewhere?',
  magnitude: 'Is it big enough to produce an effect this size?',
  counterfactual: 'Without it, would the effect have been absent or smaller?',
  alternatives: 'Does it hold up against rival explanations and contrary evidence?',
};

/** Log-likelihood contribution for a criterion score of 0..4. 2 is neutral. Failing costs more than passing earns. */
const LLR = [-1.5, -0.7, 0, 0.6, 1.2] as const;

export const THRESHOLD = { ruledOut: 0.15, operative: 0.35, drillWeight: 0.08 };

const logit = (p: number) => Math.log(p / (1 - p));
const sigmoid = (x: number) => 1 / (1 + Math.exp(-x));
export const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));

function host(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return url || 'unknown';
  }
}

/**
 * Weighted evidence for and against a node. Each item counts reliability x strength; repeat items
 * from one publisher are discounted (1, 0.5, 0.25...) because five articles citing one wire story
 * are one observation, not five.
 */
export function evidenceWeights(node: CauseNode, evidence: Record<string, Evidence>): { support: number; contra: number } {
  const tally = (stance: 'supports' | 'contradicts') => {
    const seen = new Map<string, number>();
    const items = node.links
      .filter((l) => l.stance === stance)
      .map((l) => ({ l, e: evidence[l.evidenceId] }))
      .filter((x): x is { l: (typeof node.links)[number]; e: Evidence } => Boolean(x.e))
      .map(({ l, e }) => ({ w: (clamp(e.reliability, 1, 5) / 5) * (clamp(l.strength, 1, 3) / 3), h: host(e.url) || e.publisher }))
      .sort((a, b) => b.w - a.w);
    let total = 0;
    for (const it of items) {
      const n = seen.get(it.h) ?? 0;
      total += it.w * Math.pow(0.5, n);
      seen.set(it.h, n + 1);
    }
    return total;
  };
  return { support: tally('supports'), contra: tally('contradicts') };
}

/** The highest "direct evidence" score the ledger can justify, whatever the judge said. */
export function evidenceCeiling(net: number): number {
  if (net < 0.3) return 1;
  if (net < 0.8) return 2;
  if (net < 1.6) return 3;
  return 4;
}

/** Compute credence, caps and confidence for one judged node. Mutates the node. */
export function scoreNode(node: CauseNode, evidence: Record<string, Evidence>): void {
  const { support, contra } = evidenceWeights(node, evidence);
  node.support = support;
  node.contra = contra;
  const net = support - contra;

  const ev = node.criteria.evidence;
  if (ev) {
    const ceiling = evidenceCeiling(net);
    if (ev.score > ceiling) {
      ev.why = `${ev.why} [Capped from ${ev.score} to ${ceiling}: the cited evidence does not carry a higher score.]`;
      ev.score = ceiling;
    }
  }

  let x = logit(clamp(node.prior, 0.02, 0.9));
  for (const c of CRITERIA) {
    const s = node.criteria[c];
    if (!s) continue;
    x += CRITERION_WEIGHT[c] * LLR[clamp(Math.round(s.score), 0, 4) as 0 | 1 | 2 | 3 | 4];
  }
  let p = sigmoid(x);

  // Caps. A cause cannot be more certain than its weakest necessary test or its evidence base.
  const caps: [number, string][] = [];
  const sc = (c: CriterionId) => node.criteria[c]?.score ?? 2;
  if (sc('temporal') === 0) caps.push([0.03, 'it did not precede the effect']);
  if (sc('mechanism') === 0) caps.push([0.05, 'no mechanism connects it to the effect']);
  if (sc('counterfactual') === 0) caps.push([0.2, 'the effect would have happened without it']);
  if (node.challenge?.verdict === 'refuted') caps.push([0.12, 'the red team refuted it']);
  if (net < 0.3) caps.push([0.35, contra >= 0.3 ? 'the evidence against it nearly matches the evidence for it' : 'almost no direct evidence supports it']);
  else if (net < 0.8) caps.push([0.6, 'the supporting evidence is thin']);
  else if (net < 1.6) caps.push([0.85, 'the supporting evidence is moderate']);
  else caps.push([0.95, '']);
  caps.sort((a, b) => a[0] - b[0]);
  const [cap, why] = caps[0]!;
  node.credenceCap = p > cap ? why : '';
  p = Math.min(p, cap);
  node.credence = Math.round(p * 1000) / 1000;

  node.confidence =
    p >= 0.8 && net >= 1.6 ? 'high' : p >= 0.6 && net >= 0.8 ? 'moderate' : p >= THRESHOLD.operative ? 'low' : 'speculative';
}

/**
 * Contribution among siblings: credence x share, scaled down if the total exceeds 1.
 * Whatever is left is recorded on the parent as unexplained, which is a finding in itself.
 */
export function allocateContribution(parent: CauseNode, nodes: Record<string, CauseNode>): void {
  const kids = parent.children.map((id) => nodes[id]).filter((n): n is CauseNode => Boolean(n));
  const raw = kids.map((k) => (k.status === 'scored' || k.status === 'expanded' || k.status === 'expanding' ? k.credence * clamp(k.share, 0, 1) : 0));
  const total = raw.reduce((a, b) => a + b, 0);
  const scale = total > 1 ? 1 / total : 1;
  kids.forEach((k, i) => {
    k.contribution = Math.round(raw[i]! * scale * 1000) / 1000;
    k.globalWeight = Math.round(parent.globalWeight * k.contribution * 1000) / 1000;
  });
  parent.unexplained = Math.round(Math.max(0, 1 - total * scale) * 1000) / 1000;
}

/** Classify every node from its scores and its position. Run after any change to the graph. */
export function classify(inv: Investigation): void {
  for (const n of Object.values(inv.nodes)) {
    if (n.parentId === null) {
      n.classification = 'effect';
      continue;
    }
    const judged = Object.keys(n.criteria).length > 0;
    if (!judged) {
      n.classification = 'unassessed';
      continue;
    }
    if (n.credence < THRESHOLD.ruledOut) {
      n.classification = 'ruled_out';
      continue;
    }
    if (n.credence < THRESHOLD.operative) {
      n.classification = 'unlikely';
      continue;
    }
    const kids = n.children.map((id) => inv.nodes[id]).filter((k): k is CauseNode => Boolean(k));
    const operativeKids = kids.filter((k) => Object.keys(k.criteria).length > 0 && k.credence >= THRESHOLD.operative);
    if (n.status === 'expanded') {
      if (operativeKids.length > 0) {
        n.classification = 'intermediate';
        n.stopReason = '';
      } else {
        n.classification = 'root';
        n.stopReason = 'Deepest cause the evidence supports: its own candidate causes were investigated and none held up.';
      }
    } else if (n.status === 'expanding') {
      n.classification = 'intermediate';
    } else if (n.terminal !== 'no') {
      n.classification = 'root';
      n.stopReason = n.terminalReason;
    } else {
      n.classification = 'frontier';
      if (!n.stopReason) n.stopReason = 'Not traced further.';
    }
  }
}

/** Operative leaves with the path from the effect down to each, strongest first. */
export function causalChains(inv: Investigation): { leafId: string; path: string[]; weight: number }[] {
  const out: { leafId: string; path: string[]; weight: number }[] = [];
  const walk = (id: string, path: string[]) => {
    const n = inv.nodes[id];
    if (!n) return;
    const here = [...path, id];
    const next = n.children.filter((c) => {
      const k = inv.nodes[c];
      return k && (k.classification === 'intermediate' || k.classification === 'root' || k.classification === 'frontier');
    });
    if (next.length === 0) {
      if (n.parentId !== null) out.push({ leafId: id, path: here, weight: n.globalWeight });
      return;
    }
    for (const c of next) walk(c, here);
  };
  walk(inv.rootId, []);
  return out.sort((a, b) => b.weight - a.weight);
}

const LEVEL = { high: 3, medium: 2, moderate: 2, low: 1, strong: 3, weak: 1 } as const;

/** Decision-matrix priority for an action: impact x strength x confidence in what it addresses / effort. */
export function actionPriority(
  a: { impact: 'high' | 'medium' | 'low'; effort: 'high' | 'medium' | 'low'; strength: 'strong' | 'moderate' | 'weak'; addresses: string[] },
  nodes: Record<string, CauseNode>,
): number {
  const addressed = a.addresses.map((id) => nodes[id]).filter((n): n is CauseNode => Boolean(n));
  const conf = addressed.length ? Math.max(...addressed.map((n) => n.credence)) : 0.5;
  const reach = addressed.length ? Math.min(1, addressed.reduce((s, n) => s + n.globalWeight, 0)) : 0.25;
  const score = (LEVEL[a.impact] * LEVEL[a.strength] * conf * (0.5 + reach)) / LEVEL[a.effort];
  return Math.round(score * 100) / 100;
}
