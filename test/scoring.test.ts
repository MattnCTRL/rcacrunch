import assert from 'node:assert/strict';
import { test } from 'node:test';
import { allocateContribution, classify, evidenceWeights, scoreNode } from '../src/engine/scoring.ts';
import type { CauseNode, Evidence, Investigation } from '../src/engine/types.ts';

function node(id: string, parentId: string | null, over: Partial<CauseNode> = {}): CauseNode {
  return {
    id, parentId, depth: parentId ? 1 : 0, statement: id, mechanism: '', category: '', status: 'scored',
    classification: 'unassessed', role: 'cause', prior: 0.2, predictions: [], queries: [], researchSummary: '', gaps: [],
    links: [], criteria: {}, share: 0.5, verdict: '', terminal: 'no', terminalReason: '', nextWhy: '', challenge: null,
    credence: parentId ? 0 : 1, credenceCap: '', support: 0, contra: 0, contribution: parentId ? 0 : 1, globalWeight: parentId ? 0 : 1,
    confidence: 'speculative', stopReason: '', children: [], unexplained: 0, source: 'generated', ...over,
  };
}
const ev = (id: string, url: string, reliability: number): Evidence => ({
  id, claim: id, excerpt: '', sourceTitle: '', url, publisher: '', publishedAt: '', kind: 'reporting', reliability, addedBy: 'research',
});
const all = (score: number) =>
  Object.fromEntries(['temporal', 'mechanism', 'evidence', 'specificity', 'magnitude', 'counterfactual', 'alternatives'].map((c) => [c, { score, why: '' }]));

test('a cause with perfect scores but no evidence stays speculative', () => {
  const n = node('H1', 'H0', { criteria: all(4) });
  scoreNode(n, {});
  assert.ok(n.credence <= 0.35, `credence ${n.credence}`);
  assert.equal(n.criteria.evidence!.score, 1, 'evidence score is capped by the ledger');
  assert.match(n.credenceCap, /no direct evidence/);
});

test('strong independent evidence lets a well-scored cause reach high credence', () => {
  const evidence = { E1: ev('E1', 'https://a.com/x', 5), E2: ev('E2', 'https://b.com/x', 5), E3: ev('E3', 'https://c.com/x', 4) };
  const n = node('H1', 'H0', {
    criteria: all(4),
    links: Object.keys(evidence).map((evidenceId) => ({ evidenceId, stance: 'supports' as const, strength: 3, note: '' })),
  });
  scoreNode(n, evidence);
  assert.ok(n.credence > 0.85, `credence ${n.credence}`);
  assert.equal(n.confidence, 'high');
});

test('repeat items from one publisher are discounted', () => {
  const same = { E1: ev('E1', 'https://a.com/1', 5), E2: ev('E2', 'https://a.com/2', 5), E3: ev('E3', 'https://a.com/3', 5) };
  const diff = { E1: ev('E1', 'https://a.com/1', 5), E2: ev('E2', 'https://b.com/2', 5), E3: ev('E3', 'https://c.com/3', 5) };
  const links = ['E1', 'E2', 'E3'].map((evidenceId) => ({ evidenceId, stance: 'supports' as const, strength: 3, note: '' }));
  const a = evidenceWeights(node('H1', 'H0', { links }), same).support;
  const b = evidenceWeights(node('H1', 'H0', { links }), diff).support;
  assert.equal(a, 1.75);
  assert.equal(b, 3);
});

test('a cause dated after the effect is ruled out whatever else it scores', () => {
  const evidence = { E1: ev('E1', 'https://a.com/x', 5), E2: ev('E2', 'https://b.com/x', 5) };
  const n = node('H1', 'H0', {
    criteria: { ...all(4), temporal: { score: 0, why: '' } },
    links: Object.keys(evidence).map((evidenceId) => ({ evidenceId, stance: 'supports' as const, strength: 3, note: '' })),
  });
  scoreNode(n, evidence);
  assert.ok(n.credence <= 0.03);
});

test('neutral scores leave the prior where it was', () => {
  const evidence = { E1: ev('E1', 'https://a.com/x', 5), E2: ev('E2', 'https://b.com/x', 5) };
  const n = node('H1', 'H0', { prior: 0.3, criteria: all(2), links: Object.keys(evidence).map((evidenceId) => ({ evidenceId, stance: 'supports' as const, strength: 3, note: '' })) });
  scoreNode(n, evidence);
  assert.equal(n.credence, 0.3);
});

test('contributions never exceed the whole and the remainder is reported as unexplained', () => {
  const root = node('H0', null, { children: ['H1', 'H2'] });
  const nodes = { H0: root, H1: node('H1', 'H0', { credence: 0.9, share: 0.8 }), H2: node('H2', 'H0', { credence: 0.8, share: 0.7 }) };
  allocateContribution(root, nodes);
  assert.ok(Math.abs(nodes.H1.contribution + nodes.H2.contribution - 1) < 0.01);
  assert.equal(root.unexplained, 0);
  nodes.H1.credence = 0.5; nodes.H1.share = 0.4; nodes.H2.credence = 0.5; nodes.H2.share = 0.2;
  allocateContribution(root, nodes);
  assert.equal(nodes.H1.contribution, 0.2);
  assert.equal(root.unexplained, 0.7);
});

test('classification follows credence, expansion and the stop rule', () => {
  const crit = all(3) as CauseNode['criteria'];
  const nodes: Record<string, CauseNode> = {
    H0: node('H0', null, { children: ['H1', 'H2', 'H3', 'H4'], status: 'expanded' }),
    H1: node('H1', 'H0', { criteria: crit, credence: 0.7, status: 'expanded', children: ['H5'] }),
    H2: node('H2', 'H0', { criteria: crit, credence: 0.1 }),
    H3: node('H3', 'H0', { criteria: crit, credence: 0.5, terminal: 'exogenous', terminalReason: 'outside' }),
    H4: node('H4', 'H0', { criteria: crit, credence: 0.5 }),
    H5: node('H5', 'H1', { criteria: crit, credence: 0.2, depth: 2 }),
  };
  const inv = { nodes, rootId: 'H0' } as unknown as Investigation;
  classify(inv);
  assert.equal(nodes.H1!.classification, 'root', 'expanded with no surviving child is the deepest supported cause');
  assert.equal(nodes.H2!.classification, 'ruled_out');
  assert.equal(nodes.H3!.classification, 'root');
  assert.equal(nodes.H4!.classification, 'frontier');
  assert.equal(nodes.H5!.classification, 'unlikely');
});
