// The report as a finished document: one self-contained HTML page laid out for Letter paper.
// The app previews it, prints it and saves it as PDF; nothing in it depends on the interface.

import { CRITERION_LABEL } from './scoring.ts';
import { CRITERIA, type ActionItem, type CauseNode, type Evidence, type Investigation } from './types.ts';

const esc = (s: unknown) =>
  String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

const usd = (x: number) => (x >= 100 ? `$${Math.round(x)}` : `$${x.toFixed(2)}`);
const pc = (x: number) => `${Math.round(x * 100)}%`;
const bare = (s: string) => s.trim().replace(/[.:;,\s]+$/, '');
const cap = (s: string) => (s ? s[0]!.toUpperCase() + s.slice(1) : s);
const judged = (n: CauseNode) => Object.keys(n.criteria).length > 0;
const operative = (n: CauseNode) => n.classification === 'root' || n.classification === 'intermediate' || n.classification === 'frontier';
const isNoise = (n: CauseNode) => n.role === 'noise' && n.classification === 'root';

const LABEL: Record<string, string> = {
  effect: 'Effect',
  root: 'Root cause',
  intermediate: 'Cause',
  frontier: 'Not traced further',
  unlikely: 'Unlikely',
  ruled_out: 'Ruled out',
  unassessed: 'Not investigated',
};
const label = (n: CauseNode) => (isNoise(n) ? 'Normal variation' : LABEL[n.classification]!);
const tone = (n: CauseNode) => (isNoise(n) ? 'muted' : n.classification);

const DOMAIN: Record<string, string> = {
  markets: 'Financial markets',
  business: 'Business performance',
  operations: 'Operations and process',
  software: 'Software incident',
  decision: 'Decision review',
  general: 'General',
};

function longDate(iso: string): string {
  const d = new Date(iso.length === 10 ? `${iso}T12:00:00` : iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' });
}

// The RCA Crunch mark: a cause tree with the root picked out, as on the app icon.
const MARK = `<svg class="mark" viewBox="0 0 32 32" aria-hidden="true">
<rect width="32" height="32" rx="7.5" fill="#211f33"/>
<g fill="none" stroke-width="1.6" stroke-linecap="round">
<path d="M8 16 L16 9.5 M16 22.5 L24 27" stroke="#fff" stroke-opacity=".38"/>
<path d="M8 16 L16 22.5 L24 18" stroke="#fff"/>
</g>
<circle cx="16" cy="9.5" r="2.3" fill="#9d9cab"/><circle cx="24" cy="27" r="2.1" fill="#9d9cab"/>
<circle cx="8" cy="16" r="2.7" fill="#fff"/><circle cx="16" cy="22.5" r="2.5" fill="#fff"/>
<circle cx="24" cy="18" r="3" fill="#ff6b42"/>
</svg>`;
const LOCKUP = `<span class="lockup">${MARK}<span class="wordmark">RCA Crunch</span><span class="by">by Nublear</span></span>`;

/** Joins list rows, holding the last three together so a single row is never left alone on a page. */
function joinRows(rows: string[]): string {
  if (rows.length < 4) return rows.join('');
  return `${rows.slice(0, -3).join('')}<div class="keep">${rows.slice(-3).join('')}</div>`;
}

// ---------- minimal Markdown ----------

function inline(s: string): string {
  return esc(s)
    .replace(/\[([^\]]+)\]\((https?:[^)\s]+)\)/g, '<a href="$2">$1</a>')
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/(^|[^*])\*([^*\s][^*]*)\*/g, '$1<em>$2</em>')
    .replace(/`([^`]+)`/g, '<code>$1</code>');
}

function markdown(src: string): string {
  const out: string[] = [];
  let list: 'ul' | 'ol' | null = null;
  let para: string[] = [];
  const flush = () => {
    if (para.length) out.push(`<p>${inline(para.join(' '))}</p>`);
    para = [];
  };
  const close = () => {
    if (list) out.push(`</${list}>`);
    list = null;
  };
  for (const raw of src.split('\n')) {
    const line = raw.trimEnd();
    const bullet = /^\s*[-*]\s+(.*)$/.exec(line);
    const numbered = /^\s*\d+[.)]\s+(.*)$/.exec(line);
    const heading = /^#{1,6}\s+(.*)$/.exec(line);
    if (bullet || numbered) {
      flush();
      const kind = bullet ? 'ul' : 'ol';
      if (list !== kind) {
        close();
        out.push(`<${kind}>`);
        list = kind;
      }
      out.push(`<li>${inline((bullet ?? numbered)![1]!)}</li>`);
    } else if (heading) {
      flush();
      close();
      out.push(`<h4>${inline(heading[1]!)}</h4>`);
    } else if (!line.trim()) {
      flush();
      close();
    } else {
      close();
      para.push(line.trim());
    }
  }
  flush();
  close();
  return out.join('\n');
}

// ---------- pieces ----------

const meter = (value: number, kind: string) => `<span class="meter ${kind}"><i style="width:${Math.round(value * 100)}%"></i></span>`;

const dots = (n: number) => `<span class="dots" title="Reliability ${n} of 5">${'●'.repeat(n)}<span>${'●'.repeat(Math.max(0, 5 - n))}</span></span>`;

function source(e: Evidence): string {
  const name = esc(e.publisher || e.sourceTitle || 'Source');
  const link = e.url ? `<a href="${esc(e.url)}">${name}</a>` : name;
  return `${link}${e.publishedAt ? `, ${esc(e.publishedAt)}` : ''}`;
}

/**
 * A numbered section. Pass the body as a list of blocks to keep the heading on the same page as
 * the first of them: a heading must never be the last thing on a page.
 */
function section(title: string, body: string | string[], opts: { kicker?: string; breakBefore?: boolean } = {}): string {
  const blocks = (Array.isArray(body) ? body : [body]).filter((b) => b.trim());
  if (!blocks.length) return '';
  const head = `<header class="sec"><div>${opts.kicker ? `<span class="kicker">${esc(opts.kicker)}</span>` : ''}<h2>${esc(title)}</h2></div></header>`;
  const [first, ...rest] = blocks;
  return `<section class="${opts.breakBefore ? 'break' : ''}">
${Array.isArray(body) ? `<div class="keep">${head}${first}</div>${rest.join('\n')}` : `${head}${first}`}
</section>`;
}

/** The causal tree as a nested outline: every cause that held up, each level one "why" deeper. */
function tree(inv: Investigation): string {
  const row = (n: CauseNode): string => {
    const kids = n.children
      .map((id) => inv.nodes[id]!)
      .filter((k) => k && judged(k) && operative(k))
      .sort((a, b) => b.globalWeight - a.globalWeight);
    const head =
      n.parentId === null
        ? `<div class="tnode effect"><div class="tmain"><span class="pill effect">Effect</span><p>${esc(n.statement)}</p></div></div>`
        : `<div class="tnode ${tone(n)}">
<div class="tmain"><span class="pill ${tone(n)}">${esc(label(n))}</span><span class="why">Why ${n.depth}</span><span class="nid">${esc(n.id)}</span><p>${esc(n.statement)}</p></div>
<div class="tnum"><b>${pc(n.credence)}</b><small>probable</small>${meter(n.credence, tone(n))}<small>${pc(n.globalWeight)} of the effect</small></div>
</div>`;
    const rest = n.unexplained >= 0.05 && kids.length ? `<div class="tgap">${pc(n.unexplained)} of this is not explained by any cause investigated.</div>` : '';
    return `${head}${kids.length ? `<div class="tkids">${kids.map(row).join('')}${rest}</div>` : ''}`;
  };
  const root = inv.nodes[inv.rootId];
  return root ? `<div class="tree">${row(root)}</div>` : '';
}

function strongestEvidence(inv: Investigation, n: CauseNode, stance: 'supports' | 'contradicts', limit: number): string {
  const items = n.links
    .filter((l) => l.stance === stance && inv.evidence[l.evidenceId])
    .map((l) => ({ l, e: inv.evidence[l.evidenceId]! }))
    .sort((a, b) => b.e.reliability * b.l.strength - a.e.reliability * a.l.strength)
    .slice(0, limit);
  return items.map(({ e }) => `<li>${esc(e.claim)} <span class="src">${source(e)} · ${esc(e.id)}</span></li>`).join('');
}

function rootCard(inv: Investigation, n: CauseNode, why: string, index: number): string {
  const support = strongestEvidence(inv, n, 'supports', 3);
  const against = strongestEvidence(inv, n, 'contradicts', 1);
  const red = n.challenge ? `<div class="fact"><span>Red team</span><b>${cap(n.challenge.verdict)}</b></div>` : '';
  return `<article class="card">
<div class="cardtop">
<div class="cardhead"><span class="num">${index}</span><h3>${esc(n.statement)}</h3></div>
<div class="facts">
<div class="fact"><span>Probability</span><b>${pc(n.credence)}</b></div>
<div class="fact"><span>Confidence</span><b>${cap(n.confidence)}</b></div>
<div class="fact"><span>Share of the effect</span><b>${pc(n.globalWeight)}</b></div>
<div class="fact"><span>Depth</span><b>Why ${n.depth}</b></div>
${red}
</div>
</div>
${n.mechanism ? `<p><span class="lead">How it works.</span> ${esc(n.mechanism)}</p>` : ''}
${why ? `<p><span class="lead">Why the tracing stops here.</span> ${esc(why)}</p>` : ''}
${support ? `<h5>Strongest evidence for</h5><ul class="ev">${support}</ul>` : ''}
${against ? `<h5>Strongest evidence against</h5><ul class="ev">${against}</ul>` : ''}
${n.credenceCap ? `<p class="note">Probability capped: ${esc(n.credenceCap)}.</p>` : ''}
</article>`;
}

function actionBlock(inv: Investigation, a: ActionItem, index: number): string {
  const addresses = a.addresses.filter((id) => inv.nodes[id]).join(', ');
  return `<article class="action">
<span class="num">${index}</span>
<div>
<h3>${esc(a.action)}</h3>
${a.rationale ? `<p>${esc(a.rationale)}</p>` : ''}
<div class="chips">
<span><i>Type</i>${cap(a.type)}</span><span><i>Strength</i>${cap(a.strength)}</span><span><i>Impact</i>${cap(a.impact)}</span><span><i>Effort</i>${cap(a.effort)}</span>${addresses ? `<span><i>Addresses</i>${esc(addresses)}</span>` : ''}
</div>
</div>
</article>`;
}

function baseline(inv: Investigation): string {
  const f = inv.frame;
  if (!f) return '';
  const rows = f.isIsNot.map((r) => `<div class="row"><b>${cap(r.dimension)}</b><div>${esc(r.is)}</div><div>${esc(r.isNot)}</div></div>`).join('');
  const parts = f.components.map((c) => `<li><strong>${esc(bare(c.name))}${c.share >= 0 ? ` (${pc(c.share)})` : ''}.</strong> ${esc(c.note)}</li>`).join('');
  const times = joinRows(f.timeline.map((t) => `<div class="row"><b>${esc(t.when)}</b><div>${esc(t.event)}</div></div>`));
  return `<dl class="defs">
<dt>Effect to explain</dt><dd>${esc(f.effect)}</dd>
<dt>Significance</dt><dd><strong>${cap(f.significance.verdict.replace(/_/g, ' '))}.</strong> ${esc(f.significance.note)}</dd>
<dt>Boundary</dt><dd>${esc(f.boundary)}</dd>
</dl>
${rows ? `<h5>What the problem is, and is not</h5><div class="rows isnot"><div class="row head"><b></b><div>Is</div><div>Is not</div></div>${rows}</div>` : ''}
${parts ? `<h5>Decomposition</h5><ul>${parts}</ul>` : ''}
${times ? `<h5>Timeline</h5><div class="rows timeline">${times}</div>` : ''}`;
}

function matrix(inv: Investigation): string {
  const rows: CauseNode[] = [];
  const walk = (id: string) => {
    const n = inv.nodes[id]!;
    if (n.parentId !== null && judged(n)) rows.push(n);
    [...n.children].sort((a, b) => inv.nodes[b]!.credence - inv.nodes[a]!.credence).forEach(walk);
  };
  if (inv.nodes[inv.rootId]) walk(inv.rootId);
  if (!rows.length) return '';
  const short: Record<string, string> = { temporal: 'Time', mechanism: 'Mech', evidence: 'Evid', specificity: 'Spec', magnitude: 'Size', counterfactual: 'But-for', alternatives: 'Rivals' };
  const body = rows
    .map(
      (n) => `<div class="row ${operative(n) ? '' : 'out'}">
<span class="id">${esc(n.id)}</span>
<div class="stmt" style="padding-left:${(n.depth - 1) * 9}pt">${esc(n.statement)} <span class="res">${esc(label(n))}</span></div>
${CRITERIA.map((c) => `<span class="sc s${n.criteria[c]?.score ?? 2}">${n.criteria[c]?.score ?? '·'}</span>`).join('')}
<span class="n">${pc(n.prior)}</span><span class="n"><b>${pc(n.credence)}</b></span><span class="n">${operative(n) ? pc(n.globalWeight) : '·'}</span>
</div>`,
    );
  return `<p class="lede">Every researched cause is graded 0 to 4 on the same seven tests: ${CRITERIA.map((c) => CRITERION_LABEL[c].toLowerCase()).join(', ')}. The probability is computed from those grades and the weight of the cited evidence by a fixed formula. No model sets it directly, and a cause with no direct evidence cannot score above 35%.</p>
<div class="rows matrix"><div class="row head"><span></span><div>Candidate cause</div>${CRITERIA.map((c) => `<span class="sc">${short[c]}</span>`).join('')}<span class="n">Prior</span><span class="n">Prob.</span><span class="n">Share</span></div>${joinRows(body)}</div>
<p class="note">Share is the part of the whole effect the cause accounts for. The result is printed after each cause.</p>`;
}

function evidence(inv: Investigation): string {
  const bears = new Map<string, string[]>();
  for (const n of Object.values(inv.nodes))
    for (const l of n.links) {
      if (l.stance === 'context') continue;
      const list = bears.get(l.evidenceId) ?? [];
      list.push(`<span class="${l.stance}">${l.stance === 'supports' ? '+' : '−'}${esc(n.id)}</span>`);
      bears.set(l.evidenceId, list);
    }
  const items = Object.values(inv.evidence).filter((e) => bears.has(e.id));
  if (!items.length) return '';
  const total = Object.keys(inv.evidence).length;
  const cells = items
    .map(
      (e) => `<div class="evi"><div class="evh"><b>${esc(e.id)}</b>${dots(e.reliability)}<span class="bears">${bears.get(e.id)!.join(' ')}</span></div>${esc(e.claim)}<div class="src">${source(e)} · ${esc(e.kind === 'connector' ? 'measured' : e.kind)}</div></div>`,
    );
  // Laid out in pairs so that no entry is ever cut by a page edge.
  const pairs: string[] = [];
  for (let i = 0; i < cells.length; i += 2) pairs.push(`<div class="evrow">${cells[i]}${cells[i + 1] ?? '<div></div>'}</div>`);
  const rows = joinRows(pairs);
  return `<p class="lede">The ${items.length} items that count for or against a cause, of ${total} collected. Dots show reliability, from 1 (rumour, unattributed) to 5 (primary data and filings). After them, + marks a cause the item supports and − one it contradicts.</p>
<div class="evlist">${rows}</div>`;
}

// ---------- the document ----------

export function toHtml(inv: Investigation, opts: { print?: boolean } = {}): string {
  const f = inv.frame;
  const s = inv.synthesis;
  const nodes = Object.values(inv.nodes);
  const scored = nodes.filter((n) => n.parentId !== null && judged(n));
  const root = inv.nodes[inv.rootId];
  const title = f?.title || 'Root cause analysis';
  const sources = new Set(Object.values(inv.evidence).map((e) => e.publisher || e.url).filter(Boolean));

  const stats = [
    { n: String(Math.max(0, ...scored.map((n) => n.depth))), l: 'levels of why' },
    { n: String(scored.length), l: 'causes researched' },
    { n: String(scored.filter((n) => !operative(n)).length), l: 'ruled out or unlikely' },
    { n: String(Object.keys(inv.evidence).length), l: `evidence items, ${sources.size} sources` },
    ...(root && scored.length ? [{ n: pc(root.unexplained), l: 'of the effect unexplained' }] : []),
    ...(inv.stats.costUsd > 0 ? [{ n: usd(inv.stats.costUsd), l: `report cost, ${inv.stats.calls} model calls` }] : []),
  ];

  const premise = f
    ? `<div class="premise ${f.premise.status}">
<div class="tag">Premise ${esc(f.premise.status)}</div>
<div>${f.premise.note ? `<p>${esc(f.premise.note)}</p>` : ''}<p class="effect"><span class="lead">What is being explained.</span> ${esc(f.effect)}</p></div>
</div>`
    : '';

  const incomplete =
    inv.status === 'complete'
      ? ''
      : `<p class="note">This investigation is ${esc(inv.status)}${inv.error ? `: ${esc(inv.error)}` : ''}. The report covers what was established before it stopped.</p>`;

  const chains = (s?.chains ?? [])
    .filter((c) => c.narrative)
    .map((c, i) => {
      const leaf = inv.nodes[c.leafId];
      return `<div class="chain"><span class="num">${i + 1}</span><div><h3>${leaf ? esc(leaf.statement) : `Chain ${i + 1}`}</h3><p>${inline(c.narrative)}</p></div></div>`;
    })
    .join('');

  const roots = (s?.rootCauses ?? [])
    .filter((r) => inv.nodes[r.nodeId])
    .map((r, i) => rootCard(inv, inv.nodes[r.nodeId]!, r.whyRoot, i + 1));

  const ruledOut = (s?.ruledOut ?? [])
    .filter((r) => inv.nodes[r.nodeId])
    .map((r) => {
      const n = inv.nodes[r.nodeId]!;
      return `<div class="row"><span class="id">${esc(n.id)}</span><div><strong>${esc(n.statement)}</strong><div class="because">${esc(r.why)}</div></div><span class="n"><b>${judged(n) ? pc(n.credence) : '·'}</b></span><span class="res">${esc(label(n))}</span></div>`;
    });

  const actions = [...(s?.actions ?? [])].sort((a, b) => b.priority - a.priority).map((a, i) => actionBlock(inv, a, i + 1));
  if (actions.length) actions[0] = `<p class="lede">Ranked by impact and strength, weighted by how probable and how large the causes they address are.</p>${actions[0]}`;
  const monitors = (s?.monitors ?? []).map((m) => `<li><strong>${esc(bare(m.indicator))}.</strong> ${esc(m.why)}</li>`).join('');
  const limits =
    s && (s.uncertainties.length || s.wouldChangeMind.length)
      ? `<div class="cols">
<div><h5>What limits confidence</h5><ul>${s.uncertainties.map((u) => `<li>${esc(u)}</li>`).join('')}</ul></div>
<div><h5>What would change this conclusion</h5><ul>${s.wouldChangeMind.map((u) => `<li>${esc(u)}</li>`).join('')}</ul></div>
</div>`
      : '';

  const elapsed =
    inv.stats.startedAt && inv.stats.finishedAt ? Math.max(1, Math.round((new Date(inv.stats.finishedAt).getTime() - new Date(inv.stats.startedAt).getTime()) / 60000)) : 0;

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<style>${CSS}</style>
</head>
<body>
<main class="sheet">

<div class="masthead">${LOCKUP}<span class="doc">Root cause analysis report</span></div>

<h1>${esc(title)}</h1>
<div class="meta">
<span>${esc(longDate(inv.input.asOf))}</span>
<span>${cap(inv.input.profile)} investigation</span>
${f ? `<span>${esc(DOMAIN[f.domain] ?? f.domain)}</span>` : ''}
<span>Ref ${esc(inv.id)}</span>
</div>

<div class="question">
<div class="tag">The question</div>
<blockquote>${esc(inv.input.statement)}</blockquote>
${inv.input.context ? `<p class="context"><span class="lead">Context given.</span> ${esc(inv.input.context)}</p>` : ''}
</div>

${
  s
    ? `<div class="bottomline">
<div class="tag">Bottom line</div>
<p>${esc(s.headline)}</p>
</div>`
    : ''
}

<div class="stats">${stats.map((x) => `<div><b>${esc(x.n)}</b><span>${esc(x.l)}</span></div>`).join('')}</div>

${premise}
${incomplete}


${s ? section('Summary', `<div class="prose">${markdown(s.answer)}</div>`, { kicker: '1' }) : ''}
${section('How the causes connect', `<p class="lede">Read left to right and down: each indented level answers "why?" for the one above it. Only causes that held up under research are shown; the rest are in section 4.</p>${tree(inv)}${chains ? `<h5>The chains in words</h5>${chains}` : ''}`, { kicker: '2', breakBefore: true })}
${section('Root causes', roots, { kicker: '3' })}
${section('Ruled out or unlikely', ruledOut.length ? `<div class="rows ruled"><div class="row head"><span></span><div>Candidate cause and why it fails</div><span class="n">Prob.</span><span class="res">Result</span></div>${joinRows(ruledOut)}</div>` : '', { kicker: '4' })}
${section('What to do', actions, { kicker: '5' })}
${section('What to watch', monitors ? `<ul class="watch">${monitors}</ul>` : '', { kicker: '6' })}
${section('Confidence and limits', limits, { kicker: '7' })}

${section('Problem baseline', baseline(inv), { kicker: 'Appendix A', breakBefore: true })}
${section('Scoring matrix', matrix(inv), { kicker: 'Appendix B' })}
${section('Evidence', evidence(inv), { kicker: 'Appendix C' })}

<footer>
<p><strong>Method.</strong> RCA Crunch verifies the premise, proposes candidate causes, researches each one, grades it against the alternatives, attacks the leaders with a separate red-team pass, and then asks why again of the causes that hold up. This investigation made ${inv.stats.calls} model calls${elapsed ? ` over ${elapsed} minutes` : ''}${inv.stats.costUsd > 0 ? `, at a model cost of ${usd(inv.stats.costUsd)} priced at standard API rates` : ''}. It reasons from public information and the context supplied; it is analysis, not advice.</p>
<div class="credit">${LOCKUP}<a href="https://nublear.com">nublear.com</a></div>
</footer>

</main>
${opts.print ? '<script>addEventListener("load", () => setTimeout(() => print(), 250));</script>' : ''}
</body>
</html>`;
}

const CSS = `
@page { size: Letter; margin: 0.75in; }
:root {
  --ink: #15181e; --ink2: #454b58; --ink3: #7b8290; --rule: #dcdfe5; --tint: #f4f5f7;
  --accent: #2a2740; --hot: #ff6b42; --root: #c8442a; --cause: #2a5db0; --open: #a4690f; --good: #1e7a4c; --bad: #b23a2e;
  --serif: "New York", ui-serif, "Iowan Old Style", Georgia, serif;
  --sans: -apple-system, BlinkMacSystemFont, "Helvetica Neue", Helvetica, Arial, sans-serif;
}
* { box-sizing: border-box; }
html { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
body { margin: 0; background: #e6e8ec; color: var(--ink); font: 10pt/1.5 var(--sans); -webkit-font-smoothing: antialiased; }
.sheet { background: #fff; width: 8.5in; max-width: 100%; margin: 24px auto; padding: 0.75in; box-shadow: 0 2px 24px rgba(20, 24, 32, 0.16); }
a { color: inherit; text-decoration: none; border-bottom: 0.5pt solid var(--rule); }
p { margin: 0 0 7pt; }
ul, ol { margin: 0 0 8pt; padding-left: 15pt; }
li { margin-bottom: 3.5pt; }
strong, b { font-weight: 650; }
code { font: 8.5pt ui-monospace, Menlo, monospace; }

.masthead { display: flex; justify-content: space-between; align-items: center; border-bottom: 1.5pt solid var(--ink); padding-bottom: 8pt; margin-bottom: 22pt; }
.masthead .doc { font-size: 7.5pt; letter-spacing: 0.14em; text-transform: uppercase; color: var(--ink3); }
.lockup { display: inline-flex; align-items: center; gap: 7pt; }
.mark { width: 20pt; height: 20pt; flex: none; }
.wordmark { font: 700 12.5pt/1 var(--sans); letter-spacing: -0.015em; color: var(--ink); }
.by { font-size: 8pt; color: var(--ink3); padding-left: 7pt; border-left: 0.5pt solid var(--rule); line-height: 1.5; }
h1 { font: 600 25pt/1.14 var(--serif); letter-spacing: -0.01em; margin: 0 0 10pt; }
.meta { display: flex; flex-wrap: wrap; gap: 4pt 0; font-size: 8.5pt; color: var(--ink2); margin-bottom: 22pt; }
.meta span + span::before { content: "·"; margin: 0 7pt; color: var(--ink3); }

.tag { font-size: 7.5pt; font-weight: 700; letter-spacing: 0.13em; text-transform: uppercase; color: var(--ink3); margin-bottom: 5pt; }
.lead { font-weight: 650; }
.question { background: var(--tint); border-left: 3pt solid var(--hot); padding: 13pt 16pt 12pt; margin-bottom: 12pt; break-inside: avoid; }
.question .tag { color: var(--root); }
.question blockquote { margin: 0; font: italic 400 14.5pt/1.36 var(--serif); color: var(--ink); }
.question .context { margin: 8pt 0 0; font-size: 9pt; color: var(--ink2); }
.premise { display: grid; grid-template-columns: 82pt 1fr; gap: 12pt; padding: 12pt 0 4pt; margin-top: 12pt; border-bottom: 0.5pt solid var(--rule); font-size: 9.5pt; break-inside: avoid; }
.premise .tag { margin: 1pt 0 0; line-height: 1.4; }
.premise.corrected .tag, .premise.refuted .tag { color: var(--open); }
.premise.confirmed .tag { color: var(--good); }
.premise p { color: var(--ink2); }
.premise .effect { color: var(--ink); }
.bottomline { border: 1pt solid var(--ink); border-left-width: 3pt; padding: 13pt 16pt 9pt; margin: 0 0 14pt; break-inside: avoid; }
.bottomline .tag { color: var(--ink); }
.bottomline p { font: 600 13.5pt/1.34 var(--serif); margin-bottom: 5pt; }
.stats { display: flex; border-top: 0.5pt solid var(--rule); border-bottom: 0.5pt solid var(--rule); break-inside: avoid; }
.stats div { flex: 1; padding: 9pt 10pt 8pt 0; }
.stats div + div { border-left: 0.5pt solid var(--rule); padding-left: 10pt; }
.stats b { display: block; font: 600 17pt/1.1 var(--serif); }
.stats span { font-size: 7.5pt; color: var(--ink3); line-height: 1.3; display: block; margin-top: 2pt; }

section { margin-top: 24pt; }
/* The padding is an invisible tail that cannot be split from the heading, pulled back by the
   negative margin, so a heading always has room for what follows it on the same page. */
header.sec { break-inside: avoid; padding-bottom: 96pt; margin-bottom: -85pt; }
header.sec > div { display: flex; align-items: baseline; gap: 9pt; border-bottom: 0.75pt solid var(--ink); padding-bottom: 5pt; }
.keep { break-inside: avoid; }
/* A line that introduces a list stays with the start of that list. */
.prose p:has(+ ul), .prose p:has(+ ol) { break-inside: avoid; padding-bottom: 36pt; margin-bottom: -31pt; }
.keep header.sec { padding-bottom: 0; margin-bottom: 11pt; }
header.sec h2 { font: 600 15pt/1.2 var(--serif); margin: 0; }
.kicker { font-size: 7.5pt; font-weight: 700; letter-spacing: 0.13em; text-transform: uppercase; color: var(--ink3); white-space: nowrap; }
h3 { font: 650 10.5pt/1.36 var(--sans); margin: 0 0 4pt; }
h4 { font: 650 10pt/1.4 var(--sans); margin: 10pt 0 4pt; }
h5 { font-size: 7.5pt; font-weight: 700; letter-spacing: 0.12em; text-transform: uppercase; color: var(--ink3); margin: 13pt 0 -42pt; padding-bottom: 48pt; break-inside: avoid; }
.lede { color: var(--ink2); font-size: 9pt; margin-bottom: 10pt; }
.note { font-size: 8.5pt; color: var(--open); }
p, li { orphans: 2; widows: 2; }
.src { font-size: 7.5pt; color: var(--ink3); white-space: normal; }
.num { flex: none; width: 17pt; height: 17pt; border-radius: 50%; background: var(--ink); color: #fff; font-size: 8.5pt; font-weight: 700; display: inline-flex; align-items: center; justify-content: center; margin-top: 0.5pt; }

.pill { display: inline-block; font-size: 6.8pt; font-weight: 700; letter-spacing: 0.07em; text-transform: uppercase; padding: 1.2pt 5pt; border-radius: 2pt; border: 0.5pt solid currentColor; color: var(--ink3); margin-right: 5pt; vertical-align: 1pt; }
.pill.root { color: var(--root); } .pill.intermediate { color: var(--cause); } .pill.frontier { color: var(--open); } .pill.effect { color: var(--ink); background: var(--ink); color: #fff; border-color: var(--ink); }
.meter { display: block; height: 3pt; background: var(--rule); border-radius: 2pt; overflow: hidden; margin: 3pt 0 2pt; }
.meter i { display: block; height: 100%; background: var(--ink3); }
.meter.root i { background: var(--root); } .meter.intermediate i { background: var(--cause); } .meter.frontier i { background: var(--open); }

.tree { margin-bottom: 4pt; }
.tnode { display: grid; grid-template-columns: 1fr 78pt; gap: 12pt; border: 0.5pt solid var(--rule); border-left: 2.5pt solid var(--ink3); padding: 7pt 10pt 6pt; margin-bottom: 6pt; break-inside: avoid; }
.tnode.effect { grid-template-columns: 1fr; border-left-color: var(--ink); background: var(--tint); }
.tnode.root { border-left-color: var(--root); } .tnode.intermediate { border-left-color: var(--cause); } .tnode.frontier { border-left-color: var(--open); }
.tmain p { margin: 3pt 0 0; font-size: 9.5pt; line-height: 1.42; }
.tnode.effect p { font-weight: 600; }
.why, .nid { font-size: 7pt; color: var(--ink3); letter-spacing: 0.06em; text-transform: uppercase; margin-right: 6pt; }
.tnum { text-align: left; line-height: 1.2; }
.tnum b { font: 600 13pt/1 var(--serif); }
.tnum small { font-size: 7pt; color: var(--ink3); margin-left: 3pt; }
.tnum small:last-child { margin-left: 0; display: block; }
.tkids { margin-left: 13pt; padding-left: 13pt; border-left: 0.75pt solid var(--rule); }
.tgap { font-size: 8pt; color: var(--ink3); font-style: italic; padding: 0 0 7pt 2pt; }
.chain { display: flex; gap: 9pt; margin-bottom: 9pt; break-inside: avoid; }
.chain p { font-size: 9.5pt; color: var(--ink2); margin: 0; }

.card { border: 0.5pt solid var(--rule); border-top: 2pt solid var(--root); padding: 11pt 13pt 6pt; margin-bottom: 11pt; }
.cardtop, .card > p, ul.ev li { break-inside: avoid; }
.cardhead { display: flex; gap: 9pt; margin-bottom: 8pt; }
.cardhead h3 { font-size: 11pt; margin: 0; }
.cardhead .num { background: var(--root); }
.facts { display: flex; gap: 0; border-top: 0.5pt solid var(--rule); border-bottom: 0.5pt solid var(--rule); margin-bottom: 9pt; }
.fact { flex: 1; padding: 5pt 8pt 5pt 0; }
.fact + .fact { border-left: 0.5pt solid var(--rule); padding-left: 8pt; }
.fact span { display: block; font-size: 6.8pt; letter-spacing: 0.08em; text-transform: uppercase; color: var(--ink3); }
.fact b { font-size: 10.5pt; }
.card p { font-size: 9.5pt; }
.card h5 { margin-top: 9pt; }
ul.ev { list-style: none; padding: 0; }
ul.ev li { font-size: 9pt; padding-left: 9pt; border-left: 1.5pt solid var(--rule); margin-bottom: 5pt; }

/* Tabular sections are grids of rows, not tables: a row is never split across two pages. */
.rows { font-size: 9pt; }
.row { display: grid; gap: 0 8pt; padding: 6pt 0; border-bottom: 0.5pt solid var(--rule); break-inside: avoid; align-items: start; }
.row.head { font-size: 7pt; font-weight: 700; letter-spacing: 0.09em; text-transform: uppercase; color: var(--ink3); padding: 4pt 0; border-bottom: 0.75pt solid var(--ink); align-items: end; }
.row .id { font-size: 7.5pt; color: var(--ink3); padding-top: 1.5pt; }
.n { text-align: right; white-space: nowrap; font-variant-numeric: tabular-nums; }
.res { white-space: nowrap; font-size: 8pt; color: var(--ink2); }
.row.head .res, .row.head .n { font-size: 7pt; color: var(--ink3); }
.ruled .row { grid-template-columns: 24pt 1fr 34pt 56pt; }
.ruled .because { color: var(--ink2); margin-top: 2pt; }

.action { display: flex; gap: 10pt; padding: 10pt 0 8pt; border-bottom: 0.5pt solid var(--rule); break-inside: avoid; }
.action h3 { margin-bottom: 3pt; }
.action p { color: var(--ink2); font-size: 9.5pt; margin-bottom: 6pt; }
.chips { display: flex; flex-wrap: wrap; gap: 4pt 14pt; font-size: 8.5pt; font-weight: 600; }
.chips i { font-style: normal; font-weight: 400; color: var(--ink3); margin-right: 4pt; }
ul.watch { list-style: none; padding: 0; }
ul.watch li { padding: 6pt 0; border-bottom: 0.5pt solid var(--rule); margin: 0; break-inside: avoid; }
.cols { display: grid; grid-template-columns: 1fr 1fr; gap: 22pt; }
.cols h5 { margin: 0 0 6pt; padding-bottom: 0; }
.cols { break-inside: avoid; }
.cols li { font-size: 9.5pt; }

dl.defs { display: grid; grid-template-columns: 96pt 1fr; gap: 7pt 12pt; margin: 0 0 6pt; }
dl.defs dt { font-size: 7.5pt; font-weight: 700; letter-spacing: 0.1em; text-transform: uppercase; color: var(--ink3); padding-top: 1.5pt; }
dl.defs dd { margin: 0; }
.isnot .row { grid-template-columns: 58pt 1fr 1fr; gap: 0 12pt; }
.isnot .row b, .timeline .row b { font-size: 7.5pt; letter-spacing: 0.08em; text-transform: uppercase; color: var(--ink3); padding-top: 1.5pt; }
.timeline .row { grid-template-columns: 124pt 1fr; }
.timeline .row b { text-transform: none; letter-spacing: 0; font-size: 8.5pt; color: var(--ink2); }

.matrix { font-size: 8pt; line-height: 1.35; }
.matrix .row { grid-template-columns: 20pt 1fr repeat(7, 19pt) 28pt 30pt 30pt; gap: 0 3pt; padding: 4.5pt 0; }
.matrix .stmt .res { font-size: 6.5pt; font-weight: 700; letter-spacing: 0.07em; text-transform: uppercase; color: var(--ink3); white-space: nowrap; margin-left: 3pt; }
.note { font-size: 8pt; color: var(--ink3); margin-top: 6pt; }
.matrix .sc { text-align: center; font-weight: 700; font-variant-numeric: tabular-nums; color: var(--ink3); border-radius: 2pt; }
.matrix .row.head .sc { font-size: 6pt; letter-spacing: 0.04em; }
.matrix .sc.s0, .matrix .sc.s1 { color: var(--bad); } .matrix .sc.s3, .matrix .sc.s4 { color: var(--good); }
.matrix .sc.s4 { background: #e7f3ec; } .matrix .sc.s0 { background: #f8e6e3; }
.matrix .row.out .stmt { color: var(--ink3); }

.evlist { font-size: 7.8pt; line-height: 1.42; }
.evrow { display: grid; grid-template-columns: 1fr 1fr; gap: 0 20pt; break-inside: avoid; border-top: 0.5pt solid var(--rule); }
.evi { padding: 5pt 0 5pt; min-width: 0; }
.evh { display: flex; align-items: baseline; gap: 6pt; margin-bottom: 1.5pt; }
.evh b { font-size: 7.5pt; }
.evi .src { font-size: 7pt; margin-top: 1pt; }
.dots { color: var(--accent); font-size: 5.5pt; letter-spacing: 1pt; white-space: nowrap; } .dots span { color: var(--rule); }
.bears { font-size: 7pt; font-weight: 650; margin-left: auto; text-align: right; }
.bears .supports { color: var(--good); } .bears .contradicts { color: var(--bad); }
.bears span { margin-left: 3pt; white-space: nowrap; }

footer { margin-top: 26pt; padding-top: 9pt; border-top: 1.5pt solid var(--ink); font-size: 8pt; color: var(--ink2); break-inside: avoid; }
footer .credit { display: flex; justify-content: space-between; align-items: center; margin-top: 12pt; }
footer .credit .mark { width: 14pt; height: 14pt; }
footer .credit .wordmark { font-size: 9.5pt; }
footer .credit a { font-size: 8pt; color: var(--ink3); border: 0; }

@media print {
  body { background: #fff; }
  .sheet { width: auto; margin: 0; padding: 0; box-shadow: none; }
  section.break { break-before: page; margin-top: 0; }
  a { border-bottom: 0; }
}
@media screen and (max-width: 880px) { .sheet { margin: 0; padding: 0.5in; } }
`;
