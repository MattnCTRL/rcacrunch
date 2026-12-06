// Markdown report of an investigation: the same findings the app shows, in a form that can be
// sent to someone or filed.

import { CRITERION_LABEL } from './scoring.ts';
import { CRITERIA, type CauseNode, type Investigation } from './types.ts';

const pc = (x: number) => `${Math.round(x * 100)}%`;
const LABEL: Record<string, string> = {
  root: 'Root cause',
  intermediate: 'Intermediate cause',
  frontier: 'Deepest point reached',
  unlikely: 'Unlikely',
  ruled_out: 'Ruled out',
  unassessed: 'Not investigated',
  effect: 'Effect',
};

export function toMarkdown(inv: Investigation): string {
  const f = inv.frame;
  const s = inv.synthesis;
  const out: string[] = [];
  out.push(`# ${f?.title || 'Root cause analysis'}`, '');
  out.push(`> **The question.** ${inv.input.statement}`, '');
  if (s) out.push(`**Bottom line.** ${s.headline}`, '');
  const scored = Object.values(inv.nodes).filter((n) => n.parentId !== null && Object.keys(n.criteria).length);
  const facts = [
    inv.input.asOf,
    `${inv.input.profile} investigation`,
    `${scored.length} causes researched`,
    `${Object.keys(inv.evidence).length} evidence items`,
    ...(inv.stats.costUsd > 0 ? [`report cost $${inv.stats.costUsd.toFixed(2)}`] : []),
    ...(inv.status === 'complete' ? [] : [inv.status]),
  ];
  out.push(`*${facts.join(' · ')}*`, '');
  if (f && f.premise.status !== 'confirmed') out.push(`**Premise ${f.premise.status}.** ${f.premise.note}`, '');
  if (s) out.push(`## Summary`, '', s.answer, '');
  if (s?.chains.length) {
    out.push(`## How the causes connect`, '');
    s.chains.forEach((c, i) => {
      out.push(`### Chain ${i + 1} (through a cause carrying ${pc(inv.nodes[c.path[1] ?? c.leafId]?.globalWeight ?? c.weight)} of the effect)`, '');
      c.path.forEach((id, d) => {
        const n = inv.nodes[id]!;
        out.push(`${'  '.repeat(d)}- ${d === 0 ? '**Effect**' : `**Why ${d}**`}: ${n.statement}${d > 0 ? ` *(${pc(n.credence)} probable; ${pc(n.contribution)} of the step above)*` : ''}`);
      });
      out.push('', c.narrative, '');
    });
  }
  if (s?.rootCauses.length) {
    out.push(`## Root causes`, '');
    for (const r of s.rootCauses) {
      const n = inv.nodes[r.nodeId]!;
      out.push(`- **${n.statement}** (${pc(n.credence)} probable; ${pc(n.globalWeight)} of the effect). ${r.whyRoot}`);
    }
    out.push('');
  }
  if (s?.ruledOut.length) {
    out.push(`## Ruled out or unlikely`, '');
    for (const r of s.ruledOut) out.push(`- **${inv.nodes[r.nodeId]!.statement}** ${r.why}`);
    out.push('');
  }
  if (s?.actions.length) {
    out.push(`## What to do`, '', `| Priority | Action | Type | Strength | Impact | Effort |`, `|---|---|---|---|---|---|`);
    for (const a of s.actions) out.push(`| ${a.priority.toFixed(1)} | ${a.action} | ${a.type} | ${a.strength} | ${a.impact} | ${a.effort} |`);
    out.push('');
  }
  if (s?.monitors.length) out.push(`## What to watch`, '', ...s.monitors.map((m) => `- **${m.indicator}**: ${m.why}`), '');
  if (s?.uncertainties.length) out.push(`## What limits confidence`, '', ...s.uncertainties.map((u) => `- ${u}`), '');
  if (s?.wouldChangeMind.length) out.push(`## What would change this conclusion`, '', ...s.wouldChangeMind.map((u) => `- ${u}`), '');

  if (f) {
    out.push(`## Appendix A: Problem baseline`, '');
    out.push(`- **Effect:** ${f.effect}`);
    out.push(`- **Premise:** ${f.premise.status}. ${f.premise.note}`);
    out.push(`- **Significance:** ${f.significance.verdict.replace(/_/g, ' ')}. ${f.significance.note}`);
    out.push(`- **Boundary:** ${f.boundary}`, '');
    if (f.isIsNot.length) {
      out.push(`| | Is | Is not |`, `|---|---|---|`);
      for (const r of f.isIsNot) out.push(`| ${r.dimension} | ${r.is} | ${r.isNot} |`);
      out.push('');
    }
    if (f.components.length) {
      out.push(`**Decomposition**`, '');
      for (const c of f.components) out.push(`- ${c.name}${c.share >= 0 ? ` (${pc(c.share)})` : ''}: ${c.note}`);
      out.push('');
    }
  }
  out.push(`## Appendix B: Every candidate cause, scored`, '');
  const walk = (id: string) => {
    const n = inv.nodes[id]!;
    if (n.parentId !== null) out.push(...nodeBlock(inv, n), '');
    [...n.children].sort((a, b) => inv.nodes[b]!.credence - inv.nodes[a]!.credence).forEach(walk);
  };
  if (inv.nodes[inv.rootId]) walk(inv.rootId);

  const ev = Object.values(inv.evidence);
  if (ev.length) {
    out.push(`## Appendix C: Evidence`, '');
    for (const e of ev) out.push(`- **${e.id}** ${e.claim} (${e.publisher || e.sourceTitle}${e.publishedAt ? `, ${e.publishedAt}` : ''}; reliability ${e.reliability}/5)${e.url ? ` <${e.url}>` : ''}`);
    out.push('');
  }
  out.push(`---`, `Produced by RCA Crunch, built by Nublear (nublear.com). ${inv.stats.calls} model calls, ${inv.stats.expansions} levels traced, ${ev.length} evidence items${inv.stats.costUsd > 0 ? `, model cost $${inv.stats.costUsd.toFixed(2)} at standard API rates` : ''}.`);
  return out.join('\n');
}

function nodeBlock(inv: Investigation, n: CauseNode): string[] {
  const head = `${'#'.repeat(Math.min(6, 2 + n.depth))} ${n.id} · ${LABEL[n.classification]} · level ${n.depth}`;
  const lines = [head, '', `**${n.statement}**`, ''];
  if (n.mechanism) lines.push(`Mechanism: ${n.mechanism}`, '');
  if (!Object.keys(n.criteria).length) return [...lines, `Not investigated${n.verdict ? `: ${n.verdict}` : '.'}`];
  lines.push(
    `Probability ${pc(n.credence)} (prior ${pc(n.prior)}), ${n.confidence} confidence. Explains ${pc(n.contribution)} of its parent and ${pc(n.globalWeight)} of the original effect. Role: ${n.role}.${n.credenceCap ? ` Capped because ${n.credenceCap}.` : ''}`,
    '',
    n.verdict,
    '',
    `| Test | Score | Reasoning |`,
    `|---|---|---|`,
    ...CRITERIA.map((c) => `| ${CRITERION_LABEL[c]} | ${n.criteria[c]?.score ?? '-'}/4 | ${(n.criteria[c]?.why ?? '').replace(/\|/g, '/')} |`),
    '',
  );
  const ev = n.links.map((l) => `- ${l.stance} (${l.evidenceId}): ${inv.evidence[l.evidenceId]?.claim ?? ''}`);
  if (ev.length) lines.push(`Evidence:`, ...ev, '');
  if (n.challenge) lines.push(`Red team: ${n.challenge.verdict}. ${n.challenge.objections.map((o) => `${o.type}: ${o.text}`).join(' ')}`, '');
  if (n.stopReason) lines.push(`Why it stops here: ${n.stopReason}`);
  return lines;
}
