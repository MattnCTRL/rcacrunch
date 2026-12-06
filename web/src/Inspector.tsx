import { CRITERION_LABEL, CRITERION_QUESTION } from '../../src/engine/scoring.ts';
import { CRITERIA } from '../../src/engine/types.ts';
import { api, host, judged, labelOf, likelihood, pct, toneOf, type CauseNode, type Investigation } from './lib.tsx';

const ROLE: Record<string, string> = {
  trigger: 'Trigger: the immediate event that set it off',
  cause: 'A main driver',
  contributing: 'Contributing factor',
  condition: 'Standing condition that had to be present',
  noise: 'Ordinary variation',
};

export function Inspector({
  inv,
  node: n,
  running,
  onClose,
  onSelect,
}: {
  inv: Investigation;
  node: CauseNode;
  running: boolean;
  onClose: () => void;
  onSelect: (id: string) => void;
}) {
  const parent = n.parentId ? inv.nodes[n.parentId] : undefined;
  const isEffect = n.parentId === null;
  const links = (stance: string) => n.links.filter((l) => l.stance === stance && inv.evidence[l.evidenceId]);
  const canTrace = !running && !isEffect && judged(n) && n.children.length === 0 && n.credence >= 0.15 && Boolean(inv.frame);

  return (
    <aside className="inspector">
      <div className="insp-head">
        <span className={`pill ${toneOf(n)}`}>
          {labelOf(n)}
          {!isEffect && ` · level ${n.depth}`}
        </span>
        <button className="btn icon" onClick={onClose}>
          ✕
        </button>
      </div>
      <h3>{n.statement}</h3>
      {parent && (
        <p>
          Proposed as a cause of:{' '}
          <a onClick={() => onSelect(parent.id)} style={{ cursor: 'pointer' }}>
            {parent.statement}
          </a>
        </p>
      )}
      {n.mechanism && (
        <p>
          <b>How it would work:</b> {n.mechanism}
        </p>
      )}

      {isEffect && inv.frame && (
        <>
          <h4>Baseline</h4>
          <p>
            <b>Premise {inv.frame.premise.status}.</b> {inv.frame.premise.note}
          </p>
          <p>
            <b>Significance: {inv.frame.significance.verdict.replace(/_/g, ' ')}.</b> {inv.frame.significance.note}
          </p>
          {n.children.length > 0 && n.unexplained >= 0.05 && <div className="note">{pct(n.unexplained)} of the effect is not explained by any cause investigated.</div>}
        </>
      )}

      {!isEffect && judged(n) && (
        <>
          <div className="big-num">
            <b>{pct(n.credence)}</b>
            <span>
              {likelihood(n.credence)} that this operated · {n.confidence} confidence
            </span>
          </div>
          <div className="stats">
            <div className="stat">
              <b>{pct(n.prior)}</b>
              <span>before research</span>
            </div>
            <div className="stat">
              <b>{pct(n.contribution)}</b>
              <span>of its parent</span>
            </div>
            <div className="stat">
              <b>{pct(n.globalWeight)}</b>
              <span>of the effect</span>
            </div>
          </div>
          {n.credenceCap && <div className="note">Probability capped because {n.credenceCap}.</div>}
          {n.verdict && (
            <p style={{ color: 'var(--text)' }}>
              <b>Verdict:</b> {n.verdict}
            </p>
          )}
          <p>{ROLE[n.role]}</p>

          {(n.stopReason || n.nextWhy) && (
            <>
              <h4>{n.classification === 'root' ? 'Why the tracing stops here' : n.classification === 'intermediate' ? 'Next question' : 'Where this stands'}</h4>
              {n.stopReason && <p>{n.stopReason}</p>}
              {n.nextWhy && n.classification !== 'root' && (
                <p>
                  <b>Next why:</b> {n.nextWhy}
                </p>
              )}
            </>
          )}
          {canTrace && (
            <button
              className="btn primary"
              style={{ marginTop: 10 }}
              onClick={() => api(`/investigations/${inv.id}/nodes/${n.id}/expand`, { method: 'POST' }).catch((e) => alert(e.message))}
            >
              Trace this further
            </button>
          )}

          <h4>The seven tests</h4>
          {CRITERIA.map((c) => {
            const s = n.criteria[c];
            if (!s) return null;
            return (
              <div className="crit" key={c}>
                <div className="crit-head">
                  <span>{CRITERION_LABEL[c]}</span>
                  <span>{s.score}/4</span>
                </div>
                <div className="crit-q">{CRITERION_QUESTION[c]}</div>
                <div className={`ticks s${s.score}`}>
                  <i />
                  <i />
                  <i />
                  <i />
                </div>
                <div className="crit-why">{s.why}</div>
              </div>
            );
          })}

          {n.challenge && (
            <>
              <h4>Red team</h4>
              <span className={`pill ${n.challenge.verdict === 'upheld' ? 'good' : n.challenge.verdict === 'refuted' ? 'bad' : 'warn'}`}>{n.challenge.verdict}</span>
              {n.challenge.objections.map((o, i) => (
                <p key={i}>
                  <b>{o.type}:</b> {o.text}
                </p>
              ))}
              {n.challenge.revisions.map((r, i) => (
                <p key={i}>
                  {CRITERION_LABEL[r.criterion]} revised {r.from} → {r.to}. {r.why}
                </p>
              ))}
            </>
          )}
        </>
      )}

      {!isEffect && !judged(n) && (
        <div className="note info">
          {n.status === 'researching' || n.status === 'judging'
            ? 'Under investigation now.'
            : n.source === 'challenge'
              ? `Raised by the red team as a cause the analysis had not considered, and not yet researched. ${n.verdict}`
              : `Proposed with a ${pct(n.prior)} prior and not researched: the budget went to more likely candidates.`}
        </div>
      )}

      {n.predictions.length > 0 && (
        <>
          <h4>Predictions tested</h4>
          {n.predictions.map((p, i) => (
            <div className={`ev ${p.outcome === 'confirmed' ? 'supports' : p.outcome === 'refuted' ? 'contradicts' : ''}`} key={i}>
              {p.claim}
              <div className="ev-meta">{p.outcome}</div>
              {p.note && <div className="ev-note">{p.note}</div>}
            </div>
          ))}
        </>
      )}

      {n.researchSummary && (
        <>
          <h4>What research found</h4>
          <p>{n.researchSummary}</p>
        </>
      )}

      {(['supports', 'contradicts', 'context'] as const).map((stance) => {
        const ls = links(stance);
        if (!ls.length) return null;
        return (
          <div key={stance}>
            <h4>
              {stance === 'supports' ? 'Evidence for' : stance === 'contradicts' ? 'Evidence against' : 'Context'} ({ls.length})
            </h4>
            {ls.map((l) => {
              const e = inv.evidence[l.evidenceId]!;
              return (
                <div className={`ev ${stance}`} key={l.evidenceId}>
                  {e.claim}
                  {l.note && <div className="ev-note">{l.note}</div>}
                  <div className="ev-meta">
                    {e.id} · {e.kind} · reliability {e.reliability}/5 · strength {l.strength}/3
                    {e.publishedAt && ` · ${e.publishedAt}`}
                    {e.url && (
                      <>
                        {' · '}
                        <a href={e.url} target="_blank" rel="noreferrer">
                          {host(e.url) || e.publisher}
                        </a>
                      </>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        );
      })}

      {n.gaps.length > 0 && (
        <>
          <h4>What would settle it</h4>
          {n.gaps.map((g, i) => (
            <p key={i}>{g}</p>
          ))}
        </>
      )}
    </aside>
  );
}
