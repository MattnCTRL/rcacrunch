import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { busy, judged, labelOf, operative, pct, toneOf, type CauseNode, type Investigation } from './lib.tsx';
import { useLocal } from './shell.tsx';

const W = 264;
const H = 108;
const HE = 156; // the effect card is taller
const COL = 84;
const ROW = 14;
const PAD = 44;

interface Placed {
  node: CauseNode;
  x: number;
  y: number;
  hidden: number;
  kids: string[];
}

/** Tidy tree, effect on the left, each column one "why" deeper. Leaves take rows; parents centre on their children. */
function layout(inv: Investigation, showAll: Set<string>, survivingOnly: boolean) {
  const placed = new Map<string, Placed>();
  const extras: { x: number; y: number; text: string }[] = [];
  let cursor = 0;
  const visit = (id: string, depth: number): number => {
    const node = inv.nodes[id]!;
    const all = node.children.map((c) => inv.nodes[c]!).filter(Boolean);
    const shown = all
      .filter((k) => (showAll.has(id) || judged(k) || busy(k)) && (!survivingOnly || operative(k) || busy(k)))
      .sort((a, b) => Number(busy(a)) - Number(busy(b)) || b.credence - a.credence);
    const hidden = all.filter((k) => !judged(k) && !busy(k)).length;
    const x = depth * (W + COL);
    let y: number;
    if (!shown.length) {
      y = cursor;
      cursor += H + ROW;
    } else {
      const ys = shown.map((k) => visit(k.id, depth + 1));
      if (node.unexplained >= 0.05 && shown.some(judged)) {
        extras.push({ x: x + W + COL, y: cursor, text: `${pct(node.unexplained)} of this is not explained by any cause investigated` });
        cursor += 30 + ROW;
      }
      y = (ys[0]! + ys.at(-1)!) / 2;
    }
    placed.set(id, { node, x, y, hidden, kids: shown.map((k) => k.id) });
    return y;
  };
  if (inv.nodes[inv.rootId]) visit(inv.rootId, 0);
  const depth = Math.max(0, ...[...placed.values()].map((p) => p.node.depth));
  return { placed, extras, width: (depth + 1) * (W + COL) - COL, height: Math.max(cursor - ROW, HE) };
}

export function CausalMap({ inv, selected, onSelect }: { inv: Investigation; selected: string; onSelect: (id: string) => void }) {
  const [showAll, setShowAll] = useState<Set<string>>(new Set());
  const [survivingOnly, setSurvivingOnly] = useLocal('map.survivingOnly', false);
  const [zoom, setZoom] = useState(1);
  const [panning, setPanning] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const { placed, extras, width, height } = useMemo(() => layout(inv, showAll, survivingOnly), [inv, showAll, survivingOnly]);

  const onPath = useMemo(() => {
    const s = new Set<string>();
    let cur = selected ? inv.nodes[selected] : undefined;
    while (cur) {
      s.add(cur.id);
      cur = cur.parentId ? inv.nodes[cur.parentId] : undefined;
    }
    return s;
  }, [inv, selected]);

  const setZoomAround = useCallback((next: number, cx?: number, cy?: number) => {
    const el = box.current;
    if (!el) return;
    setZoom((z) => {
      const nz = Math.min(1.5, Math.max(0.3, +next.toFixed(3)));
      const px = cx ?? el.clientWidth / 2;
      const py = cy ?? el.clientHeight / 2;
      const k = nz / z;
      // Keep the point under the cursor where it is.
      requestAnimationFrame(() => {
        el.scrollLeft = (el.scrollLeft + px) * k - px;
        el.scrollTop = (el.scrollTop + py) * k - py;
      });
      return nz;
    });
  }, []);

  const fit = useCallback(() => {
    const el = box.current;
    if (!el) return;
    const z = Math.min(1, (el.clientWidth - 20) / (width + PAD * 2), (el.clientHeight - 20) / (height + PAD * 2 + 40));
    setZoom(Math.max(0.3, +z.toFixed(3)));
    requestAnimationFrame(() => el.scrollTo({ left: 0, top: 0 }));
  }, [width, height]);

  // Pinch (which arrives as ctrl+wheel) or cmd+scroll zooms; plain scroll pans.
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const wheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      const r = el.getBoundingClientRect();
      setZoom((z) => {
        const nz = Math.min(1.5, Math.max(0.3, z * Math.exp(-e.deltaY * 0.01)));
        const px = e.clientX - r.left;
        const py = e.clientY - r.top;
        const k = nz / z;
        el.scrollLeft = (el.scrollLeft + px) * k - px;
        el.scrollTop = (el.scrollTop + py) * k - py;
        return nz;
      });
    };
    el.addEventListener('wheel', wheel, { passive: false });
    return () => el.removeEventListener('wheel', wheel);
  }, []);

  // Drag the background to pan.
  const startPan = (e: React.MouseEvent) => {
    if (e.button !== 0 || (e.target as HTMLElement).closest('.node, button, .legend')) return;
    const el = box.current!;
    const x0 = e.clientX;
    const y0 = e.clientY;
    const sl = el.scrollLeft;
    const st = el.scrollTop;
    let moved = false;
    const move = (ev: MouseEvent) => {
      moved = moved || Math.abs(ev.clientX - x0) + Math.abs(ev.clientY - y0) > 3;
      el.scrollLeft = sl - (ev.clientX - x0);
      el.scrollTop = st - (ev.clientY - y0);
    };
    const up = () => {
      window.removeEventListener('mousemove', move);
      window.removeEventListener('mouseup', up);
      setPanning(false);
      if (!moved) onSelect('');
    };
    setPanning(true);
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', up);
  };

  // Bring the selected node into view when the selection changes.
  useLayoutEffect(() => {
    if (!selected) return;
    const el = box.current?.querySelector<HTMLElement>(`[data-node="${selected}"]`);
    const view = box.current;
    if (!el || !view) return;
    const a = el.getBoundingClientRect();
    const b = view.getBoundingClientRect();
    if (a.left < b.left + 8 || a.right > b.right - 8 || a.top < b.top + 44 || a.bottom > b.bottom - 8) el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'smooth' });
  }, [selected]);

  // Arrow keys walk the tree: left to the parent, right to the strongest cause, up and down between siblings.
  const onKey = (e: React.KeyboardEvent) => {
    if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key)) return;
    e.preventDefault();
    const cur = placed.get(selected);
    if (!cur) return onSelect(inv.rootId);
    if (e.key === 'ArrowLeft' && cur.node.parentId) return onSelect(cur.node.parentId);
    if (e.key === 'ArrowRight' && cur.kids[0]) return onSelect(cur.kids[0]);
    const sibs = cur.node.parentId ? (placed.get(cur.node.parentId)?.kids ?? []) : [];
    const at = sibs.indexOf(selected);
    const next = sibs[at + (e.key === 'ArrowDown' ? 1 : -1)];
    if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && next) onSelect(next);
  };

  if (!inv.nodes[inv.rootId])
    return (
      <div className="empty">
        <div>
          <div className="working" style={{ justifyContent: 'center', marginBottom: 8 }}>
            <span className="spin" /> Establishing the baseline
          </div>
          Verifying the premise and pinning down exactly what happened, before any cause is proposed.
        </div>
      </div>
    );

  const depths = [...new Set([...placed.values()].map((p) => p.node.depth))].sort();
  const ruledOut = Object.values(inv.nodes).filter((n) => judged(n) && !operative(n)).length;

  return (
    <div className="map-shell">
      <div className="map-tools">
        <div className="seg small">
          <button onClick={() => setZoomAround(zoom - 0.15)} title="Zoom out">
            −
          </button>
          <button onClick={() => setZoomAround(1)} title="Actual size">
            {Math.round(zoom * 100)}%
          </button>
          <button onClick={() => setZoomAround(zoom + 0.15)} title="Zoom in">
            ＋
          </button>
        </div>
        <button className="btn" onClick={fit} title="Fit the whole map in view">
          Fit
        </button>
        <div className="seg small">
          <button className={!survivingOnly ? 'on' : ''} onClick={() => setSurvivingOnly(false)}>
            All causes
          </button>
          <button className={survivingOnly ? 'on' : ''} onClick={() => setSurvivingOnly(true)} title="Hide causes that were ruled out or found unlikely">
            Surviving only{ruledOut > 0 && <span className="count">−{ruledOut}</span>}
          </button>
        </div>
        <div className="legend">
          <span>
            <i style={{ background: 'var(--root)' }} />
            Root cause
          </span>
          <span>
            <i style={{ background: 'var(--cause)' }} />
            Cause
          </span>
          <span>
            <i style={{ background: 'var(--open)' }} />
            Not traced further
          </span>
          <span>
            <i style={{ background: 'var(--line)' }} />
            Unlikely or ruled out
          </span>
        </div>
      </div>
      <div ref={box} className={`map ${panning ? 'panning' : ''}`} tabIndex={0} onMouseDown={startPan} onKeyDown={onKey}>
        <div className="map-inner" style={{ width, height, zoom, margin: `${PAD + 40}px ${PAD}px ${PAD + 20}px` }}>
          {depths.map((d) => (
            <div key={d} className="col-head" style={{ left: d * (W + COL) }}>
              {d === 0 ? 'Effect' : `Why ${d}`}
            </div>
          ))}
          <svg width={width} height={height} style={{ position: 'absolute', inset: 0, overflow: 'visible', pointerEvents: 'none' }}>
            {[...placed.values()].map((p) => {
              const parent = p.node.parentId ? placed.get(p.node.parentId) : undefined;
              if (!parent) return null;
              const x1 = parent.x + W;
              const y1 = parent.y + H / 2;
              const x2 = p.x;
              const y2 = p.y + H / 2;
              const mid = (x1 + x2) / 2;
              const live = operative(p.node);
              const hot = onPath.has(p.node.id);
              return (
                <path
                  key={p.node.id}
                  d={`M${x1},${y1} C${mid},${y1} ${mid},${y2} ${x2},${y2}`}
                  fill="none"
                  stroke={hot ? 'var(--accent)' : live ? 'var(--text-3)' : 'var(--line)'}
                  strokeWidth={live ? 1.5 + p.node.contribution * 6 : 1}
                  strokeDasharray={judged(p.node) ? undefined : '3 4'}
                  strokeLinecap="round"
                />
              );
            })}
          </svg>
          {[...placed.values()].map(({ node: n, x, y, hidden }) => {
            const tone = toneOf(n) === 'noise' ? 'muted' : n.classification === 'root' ? 'root' : n.classification === 'frontier' ? 'frontier' : operative(n) ? '' : 'muted';
            const isEffect = n.parentId === null;
            return (
              <div key={n.id}>
                <div
                  data-node={n.id}
                  className={`node c-${toneOf(n)} ${selected === n.id ? 'sel' : ''} ${!operative(n) && !isEffect && !busy(n) ? 'dim' : ''}`}
                  style={{ left: x, top: isEffect ? y - (HE - H) / 2 : y, height: isEffect ? HE : H }}
                  title={n.statement}
                  onClick={() => onSelect(n.id === selected ? '' : n.id)}
                >
                  <div className="node-top">
                    <span className={`pill ${toneOf(n)}`}>{labelOf(n)}</span>
                    <span className="node-id">{n.parentId ? n.id : ''}</span>
                  </div>
                  <div className="node-text">{n.statement}</div>
                  {isEffect ? (
                    n.status === 'expanding' && (
                      <div className="node-foot working">
                        <span className="spin" /> Finding causes
                      </div>
                    )
                  ) : busy(n) ? (
                    <div className="node-foot working">
                      <span className="spin" /> {n.status === 'judging' ? 'Scoring against rivals' : 'Researching'}
                    </div>
                  ) : judged(n) ? (
                    <div className="node-foot">
                      <b>{pct(n.credence)}</b>
                      <div className={`bar ${tone}`}>
                        <i style={{ width: pct(n.credence) }} />
                      </div>
                      {n.status === 'expanding' ? (
                        <span className="working">
                          <span className="spin" /> asking why
                        </span>
                      ) : operative(n) ? (
                        <span>{pct(n.globalWeight)} of effect</span>
                      ) : null}
                    </div>
                  ) : (
                    <div className="node-foot">Proposed, not researched</div>
                  )}
                </div>
                {hidden > 0 && (
                  <button
                    className="more"
                    style={{ left: x + 4, top: isEffect ? y + (H + HE) / 2 : y + H - 2 }}
                    onClick={() =>
                      setShowAll((s) => {
                        const next = new Set(s);
                        next.has(n.id) ? next.delete(n.id) : next.add(n.id);
                        return next;
                      })
                    }
                  >
                    {showAll.has(n.id) ? 'Hide candidates that were not researched' : `+ ${hidden} more proposed, not researched`}
                  </button>
                )}
              </div>
            );
          })}
          {extras.map((e, i) => (
            <div key={i} className="unexplained" style={{ left: e.x, top: e.y }}>
              {e.text}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
