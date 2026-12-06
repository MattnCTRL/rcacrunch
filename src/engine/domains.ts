// Domain packs. The reasoning pipeline is the same everywhere; a pack tells it which families of
// cause to consider, what counts as good evidence, and where "why" stops being worth asking.

import type { DomainId } from './types.ts';

export interface DomainPack {
  id: DomainId;
  label: string;
  /** Families of cause to sweep, so generation is not left to whatever comes to mind first. */
  lenses: string[];
  evidence: string;
  /** How to break the effect into parts before explaining it. */
  decomposition: string;
  /** What a root cause looks like here, and what is merely a trigger. */
  roots: string;
  nullHypothesis: string;
}

export const DOMAINS: Record<DomainId, DomainPack> = {
  markets: {
    id: 'markets',
    label: 'Financial markets',
    lenses: [
      'Company news and fundamentals (results, guidance, deliveries, margins, product, legal, regulatory)',
      'Analyst and estimate changes (rating, target, consensus revisions)',
      'Sector and peer moves (competitor news, read-across, sector rotation)',
      'Macro and rates (yields, inflation data, central bank, currency, commodities)',
      'Policy and geopolitics (tariffs, subsidies, regulation, elections)',
      'Positioning and flows (options expiry, gamma, short interest, index rebalancing, fund flows, insider or large-holder sales)',
      'Technical and sentiment (key levels, momentum unwinds, retail sentiment, key-person behaviour)',
      'Valuation and expectations (what was priced in, the gap between expectation and outcome)',
    ],
    evidence:
      'Prefer price, volume and options data, company filings and releases, and dated wire reporting. Treat end-of-day "stock fell because" headlines as hypotheses, not evidence: they are written after the move to explain it. A cause must be dated before the move it explains, and intraday timing against the news is strong evidence either way.',
    decomposition:
      'Split the move into the part explained by the broad market (beta), the part shared with the sector or close peers, and the part specific to the security. Explain each part separately. If the move is within the normal daily range, say so: part of the answer may be ordinary volatility.',
    roots:
      'A headline, a downgrade, or an order imbalance is a trigger, never a root. Keep asking why the news mattered: what expectation was embedded in the price, why it was there, and what changed in the underlying business, policy or positioning. A valuation level or a market expectation is not a root either: ask what built it and why it was fragile. Roots are things like a specific shift in a fundamental driver, a business or capital-allocation decision, a structural feature of how the security is owned, or an exogenous policy decision. When the broad market explains the move, the investigation must also explain why the market moved.',
    nullHypothesis: 'The part of the move left after the market and the sector are accounted for is ordinary noise for this security and has no cause of its own.',
  },
  operations: {
    id: 'operations',
    label: 'Operations and process',
    lenses: [
      'Method (procedure, standard work, sequence, handoffs)',
      'Machine (equipment, tooling, maintenance, calibration)',
      'Material (inputs, suppliers, specifications, variation)',
      'People (staffing, training, workload, fatigue, incentives)',
      'Measurement (gauges, data quality, definitions, targets)',
      'Environment (conditions, layout, demand mix, seasonality)',
      'Management system (planning, priorities, controls, change management, feedback loops)',
      'What changed (anything new or different before the problem began)',
    ],
    evidence:
      'Prefer records made at the time: logs, measurements, control charts, change records, maintenance and shift records. Compare where the problem is against where it is not. Recollection after the fact is weak and subject to hindsight.',
    decomposition: 'Break the problem down by where, when, which product or line, and which step, and find where it concentrates (Pareto).',
    roots:
      'Do not stop at a person or an error. Human error is a symptom: ask what made the error likely and what failed to catch it. Roots are in the design of the process, the controls that should have caught it, and the management decisions that set priorities and resources.',
    nullHypothesis: 'The result is within the normal variation of the process and no special cause is present.',
  },
  software: {
    id: 'software',
    label: 'Software and systems incident',
    lenses: [
      'Change (deploys, configuration, feature flags, dependency or infrastructure changes)',
      'Load and capacity (traffic, data growth, resource limits, contention)',
      'Dependencies (upstream services, third parties, network, DNS, certificates)',
      'Code defects (logic, concurrency, error handling, edge cases)',
      'Data (bad input, migration, corruption, schema drift)',
      'Detection and response (monitoring gaps, alerting, runbooks, escalation)',
      'Design and architecture (single points of failure, coupling, missing safeguards)',
      'Process and organisation (review, testing, ownership, incentives, time pressure)',
    ],
    evidence:
      'Prefer timestamps: deploy logs, metrics, traces, error logs, change records. The timeline is the backbone. Reproduction is the strongest evidence there is.',
    decomposition: 'Separate what triggered the incident, what let it spread, what delayed detection, and what delayed recovery.',
    roots:
      'The triggering change is not the root. Ask why the system allowed that change to cause harm, why it was not caught before release, and why detection or recovery took as long as it did. Stay blameless: the root is in the system, not the engineer.',
    nullHypothesis: 'The behaviour is within normal operating variation and is not an incident.',
  },
  business: {
    id: 'business',
    label: 'Business performance',
    lenses: [
      'Demand (market size, customer need, seasonality, macro conditions)',
      'Competition (new entrants, pricing, product moves, substitutes)',
      'Product and offer (quality, fit, pricing, packaging, positioning)',
      'Go-to-market (lead volume and quality, conversion by stage, channel mix, sales capacity and execution)',
      'Customer retention (churn, onboarding, support, value realised)',
      'Operations and delivery (capacity, fulfilment, cost, reliability)',
      'People and organisation (turnover, structure, incentives, leadership decisions)',
      'Measurement (definition changes, attribution, data errors, one-offs)',
    ],
    evidence:
      'Prefer the numbers, segmented: by period, product, channel, region, cohort and funnel stage. Where the metric held up is as informative as where it fell. Opinions from inside the organisation are hypotheses until the data agrees.',
    decomposition:
      'Decompose the metric arithmetically (for revenue: volume x price x mix; for a funnel: traffic x each stage conversion) and find which term moved.',
    roots:
      'A metric moving is a symptom. Trace it to a decision, a capability gap, a market shift or a structural feature of the business that someone could act on. Stop where the next "why" is outside the organisation\'s reach and name it as an external condition.',
    nullHypothesis: 'The change is within normal period-to-period variation, or is a measurement artefact.',
  },
  decision: {
    id: 'decision',
    label: 'Decision review',
    lenses: [
      'Information (what was known, what was knowable, what was missed or wrong)',
      'Framing (how the question was posed, which options were never considered)',
      'Assumptions (stated and unstated, which ones failed)',
      'Process (who decided, how, with what challenge and what time pressure)',
      'Incentives and interests (who benefited from which answer)',
      'Bias (anchoring, confirmation, sunk cost, overconfidence, groupthink)',
      'Execution (was the decision carried out as intended)',
      'Chance (was the outcome within the range a good decision could produce)',
    ],
    evidence:
      'Prefer what was written down before the outcome was known: memos, forecasts, messages, minutes. Judge the decision by what was knowable then, not by how it turned out.',
    decomposition: 'Separate the quality of the decision from the quality of the outcome, and the decision itself from its execution.',
    roots:
      'A bad outcome does not prove a bad decision. Roots are in how the decision was made: missing information that was obtainable, an untested assumption, a process that suppressed dissent, or incentives that pointed the wrong way.',
    nullHypothesis: 'The decision was sound on what was knowable and the outcome was bad luck.',
  },
  general: {
    id: 'general',
    label: 'General',
    lenses: [
      'What changed shortly before the effect',
      'Direct physical or mechanical causes',
      'Human actions and decisions',
      'Systems, rules and incentives that shaped those actions',
      'Resources and constraints',
      'External conditions and events',
      'Missing or failed safeguards',
      'Measurement and perception (is the effect real and as described)',
    ],
    evidence: 'Prefer primary records and data made at the time over later accounts. Weigh each source by how directly it could know what it claims.',
    decomposition: 'Break the effect into parts by what, where, when and how much, and look for where it concentrates.',
    roots:
      'Keep asking why until the answer is something that could be changed to prevent recurrence, or an external event outside the system. Do not stop at the first cause that feels satisfying, or at a person.',
    nullHypothesis: 'The effect is within normal variation and has no special cause.',
  },
};
