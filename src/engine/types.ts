// Data model for an investigation. Shared by the engine, the server and the web UI.

export type Profile = 'quick' | 'standard' | 'deep';
export type DomainId = 'markets' | 'operations' | 'software' | 'business' | 'decision' | 'general';

export interface InvestigationInput {
  statement: string;
  context?: string;
  domain: DomainId | 'auto';
  profile: Profile;
  /** ISO date (YYYY-MM-DD) the question is asked on. "Today" in the statement resolves against it. */
  asOf: string;
}

export type InvestigationStatus = 'queued' | 'running' | 'complete' | 'failed' | 'cancelled' | 'interrupted';

export type Stage = 'intake' | 'framing' | 'tracing' | 'synthesis' | 'done';

// ---------- Evidence ----------

export type EvidenceKind = 'data' | 'primary' | 'reporting' | 'analysis' | 'opinion' | 'connector' | 'user';

export interface Evidence {
  id: string;
  /** One checkable factual claim. */
  claim: string;
  excerpt: string;
  sourceTitle: string;
  url: string;
  publisher: string;
  publishedAt: string;
  kind: EvidenceKind;
  /** 1 (rumour, anonymous) to 5 (primary data, filings, direct measurement). */
  reliability: number;
  addedBy: 'connector' | 'framing' | 'research' | 'challenge' | 'user';
}

export type Stance = 'supports' | 'contradicts' | 'context';

export interface EvidenceLink {
  evidenceId: string;
  stance: Stance;
  /** 1 (circumstantial) to 3 (direct, specific to this cause and this event). */
  strength: number;
  note: string;
}

// ---------- Frame (problem baseline) ----------

export interface Frame {
  title: string;
  /** The effect to be explained, stated precisely and corrected against the facts. */
  effect: string;
  domain: DomainId;
  premise: { status: 'confirmed' | 'corrected' | 'unverified' | 'refuted'; note: string };
  /** Kepner-Tregoe IS / IS-NOT: what the problem is and, as tellingly, what it is not. */
  isIsNot: { dimension: 'what' | 'where' | 'when' | 'extent'; is: string; isNot: string }[];
  significance: { verdict: 'anomalous' | 'notable' | 'within_normal_range' | 'unknown'; note: string };
  /** Decomposition of the effect into parts that can be explained separately. share is 0..1 or -1 if unknown. */
  components: { name: string; share: number; note: string }[];
  timeline: { when: string; event: string }[];
  /** Where the system of interest ends: what would count as a root cause here. */
  boundary: string;
  openQuestions: string[];
}

// ---------- Causal graph ----------

export const CRITERIA = [
  'temporal',
  'mechanism',
  'evidence',
  'specificity',
  'magnitude',
  'counterfactual',
  'alternatives',
] as const;
export type CriterionId = (typeof CRITERIA)[number];

export interface CriterionScore {
  /** 0 fails the test, 2 unknown or neutral, 4 passes strongly. */
  score: number;
  why: string;
}

export type NodeStatus =
  | 'proposed' // generated, not yet researched
  | 'researching'
  | 'judging'
  | 'scored'
  | 'expanding' // its own causes are being investigated
  | 'expanded'
  | 'not_investigated'; // generated but outside the research budget

export type Classification =
  | 'effect' // the problem itself (root of the graph)
  | 'root' // operative cause where asking "why" again stops being informative
  | 'intermediate' // operative cause with investigated causes of its own
  | 'frontier' // operative cause whose own causes were not investigated (budget or depth)
  | 'unlikely'
  | 'ruled_out'
  | 'unassessed';

export type Role = 'trigger' | 'cause' | 'contributing' | 'condition' | 'noise';
export type Terminal = 'no' | 'actionable_root' | 'structural' | 'exogenous';

export interface Prediction {
  /** "If this cause operated, we should also observe ..." */
  claim: string;
  outcome: 'confirmed' | 'refuted' | 'inconclusive' | 'unchecked';
  note: string;
}

export interface Challenge {
  verdict: 'upheld' | 'weakened' | 'refuted';
  objections: { type: string; text: string }[];
  revisions: { criterion: CriterionId; from: number; to: number; why: string }[];
}

export interface CauseNode {
  id: string;
  parentId: string | null;
  depth: number;
  statement: string;
  mechanism: string;
  category: string;
  status: NodeStatus;
  classification: Classification;
  role: Role;
  /** Prior probability from hypothesis generation, before research. */
  prior: number;
  predictions: Prediction[];
  queries: string[];
  researchSummary: string;
  gaps: string[];
  links: EvidenceLink[];
  criteria: Partial<Record<CriterionId, CriterionScore>>;
  /** Share of the parent effect this cause would account for if it operated (0..1), per the judge. */
  share: number;
  verdict: string;
  terminal: Terminal;
  terminalReason: string;
  nextWhy: string;
  challenge: Challenge | null;
  // Computed by scoring.ts, never by a model:
  credence: number; // probability the cause is real and operated
  credenceCap: string; // why the credence was capped, if it was
  support: number; // weighted supporting evidence
  contra: number; // weighted contradicting evidence
  contribution: number; // credence x share, normalised among siblings
  globalWeight: number; // product of contribution down the path from the effect
  confidence: 'high' | 'moderate' | 'low' | 'speculative';
  stopReason: string;
  children: string[];
  /** Residual share of this node's effect that its investigated causes do not explain. */
  unexplained: number;
  source: 'generated' | 'challenge' | 'user';
}

// ---------- Synthesis ----------

export interface ActionItem {
  action: string;
  addresses: string[]; // node ids
  type: 'corrective' | 'preventive' | 'detective' | 'monitor' | 'decision';
  /** Action hierarchy: strong changes the system, weak relies on people remembering. */
  strength: 'strong' | 'moderate' | 'weak';
  impact: 'high' | 'medium' | 'low';
  effort: 'high' | 'medium' | 'low';
  rationale: string;
  /** Computed: impact x strength x confidence in the addressed causes / effort. */
  priority: number;
}

export interface Synthesis {
  headline: string;
  answer: string; // markdown
  chains: { leafId: string; path: string[]; narrative: string; weight: number }[];
  rootCauses: { nodeId: string; whyRoot: string }[];
  ruledOut: { nodeId: string; why: string }[];
  uncertainties: string[];
  wouldChangeMind: string[];
  actions: ActionItem[];
  monitors: { indicator: string; why: string }[];
}

// ---------- Investigation ----------

export interface LogEntry {
  t: string;
  level: 'info' | 'warn' | 'error';
  msg: string;
  nodeId?: string;
}

export interface Stats {
  calls: number;
  failedCalls: number;
  costUsd: number;
  webCalls: number;
  startedAt: string;
  finishedAt: string;
  expansions: number;
}

export interface Investigation {
  id: string;
  createdAt: string;
  updatedAt: string;
  status: InvestigationStatus;
  stage: Stage;
  error: string;
  input: InvestigationInput;
  frame: Frame | null;
  rootId: string;
  nodes: Record<string, CauseNode>;
  evidence: Record<string, Evidence>;
  synthesis: Synthesis | null;
  log: LogEntry[];
  stats: Stats;
  /** Set when tracing stopped because the run reached its cost limit. */
  budgetStop?: boolean;
}

export interface InvestigationSummary {
  id: string;
  createdAt: string;
  status: InvestigationStatus;
  stage: Stage;
  statement: string;
  title: string;
  headline: string;
  profile: Profile;
  domain: string;
}

export type EngineEvent = { type: 'state'; investigation: Investigation } | { type: 'log'; entry: LogEntry };

export interface ProfileConfig {
  maxDepth: number;
  /** Hypotheses researched per expansion. */
  researchPerNode: number;
  /** Total expansions (nodes whose causes get investigated), including the effect itself. */
  maxExpansions: number;
  /** Operative causes drilled per expansion, at most. */
  drillPerNode: number;
  /** Depth up to which the red team runs (inclusive of that parent depth). */
  challengeDepth: number;
  effortReason: 'low' | 'medium' | 'high' | 'xhigh';
  effortResearch: 'low' | 'medium' | 'high';
}

export const PROFILES: Record<Profile, ProfileConfig> = {
  quick: { maxDepth: 3, researchPerNode: 3, maxExpansions: 4, drillPerNode: 2, challengeDepth: 0, effortReason: 'medium', effortResearch: 'low' },
  standard: { maxDepth: 4, researchPerNode: 4, maxExpansions: 8, drillPerNode: 2, challengeDepth: 1, effortReason: 'high', effortResearch: 'medium' },
  deep: { maxDepth: 5, researchPerNode: 5, maxExpansions: 14, drillPerNode: 3, challengeDepth: 3, effortReason: 'high', effortResearch: 'medium' },
};

// ---------- settings and setup ----------

export interface Settings {
  /** How model calls are paid for: the signed-in Claude subscription, or an Anthropic API key. */
  billing: 'subscription' | 'api_key';
  /** Model for reasoning stages. */
  model: string;
  /** Model for web research stages. Empty means the same as `model`. */
  researchModel: string;
  defaultProfile: Profile;
  defaultDomain: DomainId | 'auto';
  /** Model calls in flight at once. */
  concurrency: number;
  /** Stop tracing once a run has cost this much, in US dollars. 0 means no limit. */
  budgetUsd: number;
  /** Full path to the claude executable. Empty means find it on PATH. */
  claudePath: string;
  /** Set once the first-run setup has been completed or skipped. */
  onboarded: boolean;
}

export interface Check {
  id: 'node' | 'claude' | 'account' | 'data' | 'interface';
  label: string;
  ok: boolean;
  detail: string;
  /** What to do about it, when it is not ok. */
  fix?: string;
  /** A shell command that fixes it, offered for copying. */
  command?: string;
}

export interface SystemReport {
  /** True when an investigation can be started. */
  ready: boolean;
  checks: Check[];
  account: { signedIn: boolean; method: string; plan: string; email: string };
  dataDir: string;
  database: string;
}
