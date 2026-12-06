import { useEffect, useMemo, useRef, useState } from 'react';
import { CRITERION_LABEL } from '../../src/engine/scoring.ts';
import { CRITERIA } from '../../src/engine/types.ts';
import { host, judged, labelOf, Markdown, pct, toneOf, type CauseNode, type Investigation } from './lib.tsx';

type Pick = (id: string) => void;

const SHORT: Record<string, string> = { temporal: 'Time', mechanism: 'Mech', evidence: 'Evid', specificity: 'Spec', magnitude: 'Size', counterfactual: 'But-for', alternatives: 'Rivals' };

const COMPONENT_COLORS = ['var(--effect)', 'var(--cause)', 'var(--root)', 'var(--open)', 'var(--text-3)'];

// ---------------------------------------------------------------- Findings

function Outline({ container, stamp }: { container: React.RefObject<HTMLDivElement | null>; stamp: string }) {
  const [items, setItems] = useState<{ text: string; el: HTMLElement }[]>([]);
  const [active, setActive] = useState(0);
  useEffect(() => {
    const root = container.current;
    const pane = root?.closest('.pane');
    if (!root || !pane) return;
    const heads = [...root.querySelectorAll<HTMLElement>('h1, h2')];
    setItems(heads.map((el, i) => ({ text: i === 0 ? 'Finding' : (el.textContent ?? ''), el })));
    const spy = () => {
      const top = pane.getBoundingClientRect().top + 90;
      let at = 0;
      heads.forEach((h, i) => {
        if (h.getBoundingClientRect().top <= top) at = i;
      });
      setActive(at);
    };
    spy();
    pane.addEventListener('scroll', spy, { passive: true });
    return () => pane.removeEventListener('scroll', spy);
  }, [container, stamp]);
  if (items.length < 3) return null;
  return (
    <nav className="outline">
      <div className="kv">On this page</div>
      {items.map((it, i) => (
        <a key={i} className={i === active ? 'on' : ''} onClick={() => it.el.scrollIntoView({ behavior: 'smooth', block: 'start' })}>
          {it.text}
        </a>
      ))}
    </nav>
  );
}

export function Findings({ inv, onSelect, wide }: { inv: Investigation; onSelect: Pick; wide: boolean }) {
  const f = inv.frame;
  const s = inv.synthesis;
  const body = useRef<HTMLDivElement>(null);
  if (!f)
    return (
      <div className="empty">
        <div>
          <div className="working" style={{ justifyContent: 'center', marginBottom: 8 }}>
            <span className="spin" /> Establishing the baseline
          </div>
          The findings appear here once the investigation has traced the causes.
        </div>
      </div>
    );
  const shares = f.components.filter((c) => c.share > 0);
  const total = shares.reduce((a, c) => a + c.share, 0) || 1;

  return (
    <div className="findings-wrap">
    <div className="findings" ref={body}>
      <div className="question">
        {inv.input.statement} · {inv.input.asOf}
      </div>
      {s ? (
        <>
          <h1>{s.headline}</h1>
          <Markdown text={s.answer} />
        </>
      ) : (
        <>
          <h1>{f.effect}</h1>
          <p className="md" style={{ color: 'var(--text-2)', marginTop: 10 }}>
            {inv.status === 'running' ? 'Still tracing causes. The baseline below is established; the answer will appear here.' : 'This investigation stopped before findings were written.'}
          </p>
        </>
      )}

      {s && s.chains.length > 0 && (
        <>
          <h2>How the chain runs</h2>
          {s.chains.map((c) => (
            <div className="card chain" key={c.leafId}>
              <div className="kv">Runs through a cause carrying {pct(inv.nodes[c.path[1] ?? c.leafId]?.globalWeight ?? c.weight)} of the effect</div>
              <div className="ladder">
                {c.path.map((id, d) => {
                  const n = inv.nodes[id]!;
                  const last = d === c.path.length - 1;
                  return (
                    <div className={`rung ${last ? 'last' : ''}`} key={id}>
                      <span className="rung-label">{d === 0 ? 'EFFECT' : last ? (n.classification === 'root' ? 'ROOT' : `WHY ${d}`) : `WHY ${d}`}</span>
                      <span className="rung-text" onClick={() => onSelect(id)}>
                        {n.statement}
                      </span>
                      <span className="rung-num">{d > 0 ? `${pct(n.credence)} probable · ${pct(n.contribution)} of the step above` : ''}</span>
                    </div>
                  );
                })}
              </div>
              {c.narrative && <div className="item-sub">{c.narrative}</div>}
            </div>
          ))}
        </>
      )}

      {s && s.rootCauses.length > 0 && (
        <>
          <h2>Root causes</h2>
          <div className="list">
            {s.rootCauses.map((r) => {
              const n = inv.nodes[r.nodeId]!;
              return (
                <div className="card item" key={r.nodeId}>
                  <div>
                    <a onClick={() => onSelect(n.id)} style={{ cursor: 'pointer', color: 'inherit', fontWeight: 600 }}>
                      {n.statement}
                    </a>
                    <div className="item-sub">{r.whyRoot}</div>
                  </div>
                  <div style={{ textAlign: 'right' }}>
                    <span className={`pill ${toneOf(n)}`}>{labelOf(n)}</span>
                    <div className="rung-num" style={{ marginTop: 4 }}>
                      {pct(n.credence)} probable
                      <br />
                      {pct(n.globalWeight)} of effect
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </>
      )}

      <h2>Problem baseline</h2>
      <div className="grid2">
        <div className="card">
          <div className="kv">Premise</div>
          <span className={`pill ${f.premise.status === 'confirmed' ? 'good' : f.premise.status === 'refuted' ? 'bad' : 'warn'}`}>{f.premise.status}</span>
          <div className="item-sub">{f.premise.note}</div>
        </div>
        <div className="card">
          <div className="kv">Is it unusual?</div>
          <span className={`pill ${f.significance.verdict === 'anomalous' ? 'bad' : f.significance.verdict === 'notable' ? 'warn' : ''}`}>
            {f.significance.verdict.replace(/_/g, ' ')}
          </span>
          <div className="item-sub">{f.significance.note}</div>
        </div>
      </div>
      {f.components.length > 0 && (
        <div className="card" style={{ marginTop: 12 }}>
          <div className="kv">What the effect is made of</div>
          {shares.length > 0 && (
            <div className="decomp">
              {shares.map((c, i) => (
                <div key={c.name} style={{ width: `${(c.share / total) * 100}%`, background: COMPONENT_COLORS[i % COMPONENT_COLORS.length] }} title={c.name}>
                  {c.share / total > 0.08 ? pct(c.share) : ''}
                </div>
              ))}
            </div>
          )}
          {f.components.map((c) => (
            <div className="item-sub" key={c.name}>
              <b style={{ color: 'var(--text)' }}>
                {c.name}
                {c.share >= 0 ? ` (${pct(c.share)})` : ''}:
              </b>{' '}
              {c.note}
            </div>
          ))}
        </div>
      )}
      {f.isIsNot.length > 0 && (
        <div className="card" style={{ marginTop: 12, padding: '6px 8px' }}>
          <table>
            <thead>
              <tr>
                <th />
                <th>Is</th>
                <th>Is not</th>
              </tr>
            </thead>
            <tbody>
              {f.isIsNot.map((r, i) => (
                <tr key={i}>
                  <td style={{ fontWeight: 600, textTransform: 'capitalize' }}>{r.dimension}</td>
                  <td>{r.is}</td>
                  <td>{r.isNot}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {s && s.ruledOut.length > 0 && (
        <>
          <h2>Ruled out or unlikely</h2>
          <ul className="bullets">
            {s.ruledOut.map((r) => (
              <li key={r.nodeId}>
                <a onClick={() => onSelect(r.nodeId)} style={{ cursor: 'pointer', color: 'inherit', fontWeight: 600 }}>
                  {inv.nodes[r.nodeId]!.statement}
                </a>{' '}
                <span style={{ color: 'var(--text-2)' }}>{r.why}</span>
              </li>
            ))}
          </ul>
        </>
      )}

      {s && s.actions.length > 0 && (
        <>
          <h2>What to do</h2>
          <ActionsTable inv={inv} onSelect={onSelect} />
        </>
      )}

      {s && s.monitors.length > 0 && (
        <>
          <h2>What to watch</h2>
          <ul className="bullets">
            {s.monitors.map((m, i) => (
              <li key={i}>
                <b>{m.indicator}.</b> <span style={{ color: 'var(--text-2)' }}>{m.why}</span>
              </li>
            ))}
          </ul>
        </>
      )}

      {s && (s.uncertainties.length > 0 || s.wouldChangeMind.length > 0) && (
        <div className="grid2" style={{ marginTop: 30 }}>
          <div>
            <h2 style={{ marginTop: 0 }}>What limits confidence</h2>
            <ul className="bullets">
              {s.uncertainties.map((u, i) => (
                <li key={i}>{u}</li>
              ))}
            </ul>
          </div>
          <div>
            <h2 style={{ marginTop: 0 }}>What would change this</h2>
            <ul className="bullets">
              {s.wouldChangeMind.map((u, i) => (
                <li key={i}>{u}</li>
              ))}
            </ul>
          </div>
        </div>
      )}
    </div>
    {wide && <Outline container={body} stamp={`${inv.id}:${inv.updatedAt}`} />}
    </div>
  );
}

function ActionsTable({ inv, onSelect }: { inv: Investigation; onSelect: Pick }) {
  const tone = (v: string) => (v === 'high' || v === 'strong' ? 'good' : v === 'low' || v === 'weak' ? '' : 'warn');
  return (
    <table>
      <thead>
        <tr>
          <th className="num">Priority</th>
          <th>Action</th>
          <th>Type</th>
          <th>Strength</th>
          <th>Impact</th>
          <th>Effort</th>
          <th>Addresses</th>
        </tr>
      </thead>
      <tbody>
        {inv.synthesis!.actions.map((a, i) => (
          <tr key={i}>
            <td className="num">
              <b>{a.priority.toFixed(1)}</b>
            </td>
            <td>
              <b>{a.action}</b>
              <div className="item-sub">{a.rationale}</div>
            </td>
            <td>{a.type}</td>
            <td>
              <span className={`pill ${tone(a.strength)}`}>{a.strength}</span>
            </td>
            <td>
              <span className={`pill ${tone(a.impact)}`}>{a.impact}</span>
            </td>
            <td>
              <span className={`pill ${a.effort === 'low' ? 'good' : a.effort === 'high' ? 'bad' : 'warn'}`}>{a.effort}</span>
            </td>
            <td>
              {a.addresses.map((id) => (
                <a key={id} onClick={() => onSelect(id)} style={{ cursor: 'pointer', marginRight: 6 }}>
                  {id}
                </a>
              ))}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

// ---------------------------------------------------------------- Matrix

export function Matrix({ inv, selected, onSelect }: { inv: Investigation; selected: string; onSelect: Pick }) {
  const [sort, setSort] = useState<'tree' | 'credence' | 'globalWeight' | 'prior'>('tree');
  const [survivors, setSurvivors] = useState(false);
  let rows: CauseNode[] = [];
  const walk = (id: string) => {
    const n = inv.nodes[id];
    if (!n) return;
    if (n.parentId !== null && judged(n)) rows.push(n);
    [...n.children].sort((a, b) => (inv.nodes[b]?.credence ?? 0) - (inv.nodes[a]?.credence ?? 0)).forEach(walk);
  };
  walk(inv.rootId);
  if (!rows.length) return <div className="empty">The scoring matrix fills in as candidate causes are judged.</div>;
  if (survivors) rows = rows.filter((n) => n.credence >= 0.35);
  if (sort !== 'tree') rows = [...rows].sort((a, b) => b[sort] - a[sort]);
  const head = (key: typeof sort, label: string) => (
    <th className="num sortable" onClick={() => setSort(sort === key ? 'tree' : key)} title="Click to sort; click again for tree order">
      {label}
      {sort === key ? ' ↓' : ''}
    </th>
  );
  return (
    <div className="tablewrap">
      <h2 style={{ marginTop: 0 }}>Scoring matrix</h2>
      <div className="sub">
        Every researched cause against the same seven tests, 0 to 4. The probability is computed from these scores and the weight of the cited evidence by a fixed
        formula; no model sets it directly. Select a row for the reasoning.
      </div>
      <div className="filters">
        <div className="seg small">
          <button className={!survivors ? 'on' : ''} onClick={() => setSurvivors(false)}>
            All causes
          </button>
          <button className={survivors ? 'on' : ''} onClick={() => setSurvivors(true)}>
            Surviving only
          </button>
        </div>
        {sort !== 'tree' && (
          <button className="btn" onClick={() => setSort('tree')}>
            Back to tree order
          </button>
        )}
      </div>
      <table>
        <thead>
          <tr>
            <th>Candidate cause</th>
            {CRITERIA.map((c) => (
              <th key={c} title={CRITERION_LABEL[c]}>
                {SHORT[c]}
              </th>
            ))}
            {head('prior', 'Prior')}
            {head('credence', 'Probability')}
            {head('globalWeight', 'Of effect')}
            <th>Result</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((n) => (
            <tr key={n.id} className={`click ${selected === n.id ? 'sel' : ''}`} onClick={() => onSelect(n.id === selected ? '' : n.id)}>
              <td className="cause" style={{ paddingLeft: sort === 'tree' ? 8 + (n.depth - 1) * 18 : 8 }}>
                <span className="indent">{sort === 'tree' ? (n.depth > 1 ? '↳ ' : '') : `L${n.depth} `}</span>
                {n.statement}
              </td>
              {CRITERIA.map((c) => (
                <td key={c}>
                  <div className={`cell s${n.criteria[c]?.score ?? 2}`}>{n.criteria[c]?.score ?? '·'}</div>
                </td>
              ))}
              <td className="num">{pct(n.prior)}</td>
              <td className="num">
                <b>{pct(n.credence)}</b>
              </td>
              <td className="num">{n.credence >= 0.35 ? pct(n.globalWeight) : '·'}</td>
              <td>
                <span className={`pill ${toneOf(n)}`}>{labelOf(n)}</span>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {inv.synthesis && inv.synthesis.actions.length > 0 && (
        <>
          <h2>Decision matrix</h2>
          <div className="sub">
            Actions ranked by impact and strength, weighted by how probable and how large the causes they address are, divided by effort. Strong actions change the
            system; weak ones rely on people remembering.
          </div>
          <ActionsTable inv={inv} onSelect={onSelect} />
        </>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- Evidence

export function EvidenceView({ inv, onSelect }: { inv: Investigation; onSelect: Pick }) {
  const [q, setQ] = useState('');
  const [kind, setKind] = useState('all');
  const [minRel, setMinRel] = useState(1);
  const all = Object.values(inv.evidence);
  const items = useMemo(() => {
    const words = q.toLowerCase().split(/\s+/).filter(Boolean);
    return all.filter(
      (e) =>
        (kind === 'all' || e.kind === kind) &&
        e.reliability >= minRel &&
        words.every((w) => `${e.id} ${e.claim} ${e.publisher} ${e.url} ${e.excerpt}`.toLowerCase().includes(w)),
    );
  }, [all, q, kind, minRel]);
  if (!all.length) return <div className="empty">Evidence appears here as it is collected.</div>;
  const uses = new Map<string, { id: string; stance: string }[]>();
  for (const n of Object.values(inv.nodes)) for (const l of n.links) uses.set(l.evidenceId, [...(uses.get(l.evidenceId) ?? []), { id: n.id, stance: l.stance }]);
  return (
    <div className="tablewrap">
      <h2 style={{ marginTop: 0 }}>Evidence ledger</h2>
      <div className="sub">
        Every fact the investigation relied on, with its source. Reliability runs from 1 (rumour, unattributed) to 5 (primary data and filings). Repeat items from one
        publisher count for less.
      </div>
      <div className="filters">
        <input type="search" placeholder="Search evidence" value={q} onChange={(e) => setQ(e.target.value)} />
        <select className="btn" value={kind} onChange={(e) => setKind(e.target.value)}>
          <option value="all">All kinds</option>
          {['data', 'primary', 'reporting', 'analysis', 'opinion', 'connector'].map((k) => (
            <option key={k} value={k}>
              {k === 'connector' ? 'measured' : k}
            </option>
          ))}
        </select>
        <select className="btn" value={minRel} onChange={(e) => setMinRel(Number(e.target.value))}>
          <option value={1}>Any reliability</option>
          <option value={3}>Reliability 3 and up</option>
          <option value={4}>Reliability 4 and up</option>
          <option value={5}>Reliability 5 only</option>
        </select>
        <span className="hint">
          {items.length} of {all.length}
        </span>
      </div>
      <table>
        <thead>
          <tr>
            <th>#</th>
            <th>Claim</th>
            <th>Source</th>
            <th>Kind</th>
            <th>Reliability</th>
            <th>Bears on</th>
          </tr>
        </thead>
        <tbody>
          {items.map((e) => (
            <tr key={e.id}>
              <td className="indent">{e.id}</td>
              <td style={{ maxWidth: 520 }}>
                {e.claim}
                {e.excerpt && <div className="ev-note">“{e.excerpt}”</div>}
              </td>
              <td>
                {e.url ? (
                  <a href={e.url} target="_blank" rel="noreferrer">
                    {host(e.url) || e.publisher}
                  </a>
                ) : (
                  e.publisher
                )}
                <div className="ev-meta">{e.publishedAt}</div>
              </td>
              <td>{e.kind === 'connector' ? 'measured' : e.kind}</td>
              <td className="rel">
                {'●'.repeat(e.reliability)}
                <span>{'●'.repeat(5 - e.reliability)}</span>
              </td>
              <td>
                {(uses.get(e.id) ?? []).map((u) => (
                  <a
                    key={u.id}
                    onClick={() => onSelect(u.id)}
                    style={{ cursor: 'pointer', marginRight: 6, color: u.stance === 'supports' ? 'var(--good)' : u.stance === 'contradicts' ? 'var(--bad)' : 'var(--text-3)' }}
                    title={u.stance}
                  >
                    {u.stance === 'supports' ? '+' : u.stance === 'contradicts' ? '−' : ''}
                    {u.id}
                  </a>
                ))}
                {!uses.has(e.id) && <span className="indent">baseline</span>}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

// ---------------------------------------------------------------- Activity

export function Activity({ inv }: { inv: Investigation }) {
  return (
    <div className="log">
      {inv.log.map((l, i) => (
        <div key={i} className={l.level}>
          <span className="t">{new Date(l.t).toLocaleTimeString([], { hour12: false })}</span>
          <span>{l.msg}</span>
        </div>
      ))}
      <div style={{ marginTop: 14, color: 'var(--text-3)' }}>
        <span />
        <span>
          {inv.stats.calls} model calls ({inv.stats.webCalls} with web research, {inv.stats.failedCalls} failed) · {inv.stats.expansions} levels traced ·{' '}
          {Object.keys(inv.evidence).length} evidence items
        </span>
      </div>
    </div>
  );
}

/** The finished report, exactly as it prints and exports. */
export function ReportView({ inv, onPdf, onPrint, onMarkdown }: { inv: Investigation; onPdf: () => void; onPrint: () => void; onMarkdown: () => void }) {
  if (!inv.frame) return <div className="empty">The report is written once the baseline is established.</div>;
  // Reload the preview when the investigation reaches a new state, not on every progress tick.
  const stamp = `${inv.id}:${inv.status}:${inv.synthesis ? 'final' : inv.stats.expansions}:${inv.frame.title}`;
  return (
    <div className="report">
      <div className="report-bar">
        <span>{inv.synthesis ? 'This is the document that prints and exports.' : 'Preview of the report so far. It fills in as the investigation runs.'}</span>
        <div className="spacer" />
        <button className="btn" onClick={onMarkdown}>
          Markdown
        </button>
        <button className="btn" onClick={onPrint}>
          Print
        </button>
        <button className="btn primary" onClick={onPdf}>
          Save as PDF
        </button>
      </div>
      <iframe key={stamp} title="Report" src={`/api/investigations/${inv.id}/report.html`} />
    </div>
  );
}
