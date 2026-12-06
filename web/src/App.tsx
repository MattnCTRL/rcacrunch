import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { CausalMap } from './CausalMap.tsx';
import { Inspector } from './Inspector.tsx';
import { api, copyText, isNative, judged, saveFile, STAGES, timeAgo, type Investigation, type InvestigationSummary } from './lib.tsx';
import { applyTheme, dragRegion, elapsed, Menu, MenuButton, native, Palette, Resizer, toast, Toasts, useLocal, type Command, type MenuItem, type Theme } from './shell.tsx';
import { Onboarding, SettingsPanel, useSetup } from './Setup.tsx';
import { Activity, EvidenceView, Findings, Matrix, ReportView } from './views.tsx';

type Tab = 'findings' | 'map' | 'matrix' | 'evidence' | 'activity' | 'report';
type Depth = 'quick' | 'standard' | 'deep';
const TABS: { id: Tab; label: string }[] = [
  { id: 'findings', label: 'Findings' },
  { id: 'map', label: 'Causal map' },
  { id: 'matrix', label: 'Matrix' },
  { id: 'evidence', label: 'Evidence' },
  { id: 'activity', label: 'Activity' },
  { id: 'report', label: 'Report' },
];

const EXAMPLES: { tag: string; text: string }[] = [
  { tag: 'Markets', text: 'Tesla stock went down 2.5% today, why was that' },
  { tag: 'Business', text: 'Our trial-to-paid conversion dropped from 18% to 11% over the last two quarters. Why?' },
  { tag: 'Operations', text: 'Order fulfilment errors at the warehouse doubled in October compared with the summer average.' },
  { tag: 'Software', text: 'Checkout API latency tripled for 40 minutes after the Tuesday afternoon deploy.' },
  { tag: 'Decision', text: 'We chose to build our own billing system instead of buying one, and it shipped nine months late. Why did we get that decision wrong?' },
];

const DEPTHS: { id: Depth; name: string; note: string }[] = [
  { id: 'quick', name: 'Quick', note: 'Up to 3 levels deep. About 10 to 15 minutes.' },
  { id: 'standard', name: 'Standard', note: 'Up to 4 levels, red-teamed. About 25 to 40 minutes.' },
  { id: 'deep', name: 'Deep', note: 'Up to 5 levels, every level red-teamed. An hour or more.' },
];

const fileName = (title: string, ext: string) => `${(title || 'rca-report').replace(/[^\w -]+/g, '').trim().replace(/\s+/g, '-')}.${ext}`;
const reportUrl = (id: string, print = false) => `/api/investigations/${id}/report.html${print ? '?print=1' : ''}`;

export function App() {
  const [list, setList] = useState<InvestigationSummary[]>([]);
  const [id, setId] = useState<string>(() => location.hash.slice(1) || localStorage.getItem('rca.lastOpen') || '');
  const [inv, setInv] = useState<Investigation | null>(null);
  const [tab, setTab] = useState<Tab>('map');
  const [sel, setSel] = useState('');
  const [query, setQuery] = useState('');
  const [palette, setPalette] = useState(false);
  const [menu, setMenu] = useState<{ x: number; y: number; items: MenuItem[] } | null>(null);
  const [renaming, setRenaming] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [welcome, setWelcome] = useState(false);
  const [draftKey, setDraftKey] = useState(0);
  const setup = useSetup();
  const closeMenu = useCallback(() => setMenu(null), []);
  const [, tick] = useState(0);

  const [theme, setTheme] = useLocal<Theme>('theme', 'auto');
  const [sidebarOpen, setSidebarOpen] = useLocal('sidebarOpen', true);
  const [sidebarW, setSidebarW] = useLocal('sidebarW', 250);
  const [inspectorW, setInspectorW] = useLocal('inspectorW', 380);
  const [inspectorOpen, setInspectorOpen] = useLocal('inspectorOpen', true);

  const autoTab = useRef('');
  const history = useRef<{ stack: string[]; at: number }>({ stack: [id], at: 0 });
  const seen = useRef(new Map<string, string>());
  const searchRef = useRef<HTMLInputElement>(null);

  const refresh = useCallback(() => api<InvestigationSummary[]>('/investigations').then(setList).catch(() => {}), []);

  const current = useRef(id);
  const show = useCallback((next: string) => {
    // Selecting what is already open must not clear it: nothing would load it again.
    if (next === current.current) return;
    current.current = next;
    setId(next);
    setSel('');
    setInv(null);
    setRenaming(false);
    window.history.replaceState(null, '', next ? `#${next}` : location.pathname);
    localStorage.setItem('rca.lastOpen', next);
  }, []);

  const open = useCallback(
    (next: string) => {
      const h = history.current;
      if (h.stack[h.at] !== next) {
        h.stack = [...h.stack.slice(0, h.at + 1), next];
        h.at = h.stack.length - 1;
      }
      show(next);
    },
    [show],
  );

  const step = useCallback(
    (delta: number) => {
      const h = history.current;
      const at = h.at + delta;
      if (at < 0 || at >= h.stack.length) return;
      h.at = at;
      show(h.stack[at]!);
    },
    [show],
  );

  useEffect(() => applyTheme(theme), [theme]);

  // The first-run setup shows until it has been completed or skipped once.
  const firstRun = setup.view ? !setup.view.settings.onboarded : false;
  useEffect(() => {
    if (firstRun) setWelcome(true);
  }, [firstRun]);

  useEffect(() => {
    document.body.classList.toggle('native', isNative());
    refresh();
    const t = setInterval(refresh, 4000);
    return () => clearInterval(t);
  }, [refresh]);

  // Notice investigations finishing, wherever the user is looking.
  useEffect(() => {
    for (const i of list) {
      const before = seen.current.get(i.id);
      if (before === 'running' && i.status !== 'running') {
        const title = i.title || i.statement;
        const msg = i.status === 'complete' ? `Finished: ${title}` : `Stopped (${i.status}): ${title}`;
        toast(msg);
        native('notify', { title: i.status === 'complete' ? 'Investigation finished' : 'Investigation stopped', body: i.headline || title, id: i.id });
      }
      seen.current.set(i.id, i.status);
    }
    native('badge', { count: list.filter((i) => i.status === 'running').length });
  }, [list]);

  // Live stream of the open investigation.
  useEffect(() => {
    if (!id) return;
    const es = new EventSource(`/api/investigations/${id}/events`);
    es.addEventListener('state', (e) => setInv(JSON.parse((e as MessageEvent).data)));
    // A remembered investigation may have been deleted since.
    api(`/investigations/${id}`).catch(() => show(''));
    return () => es.close();
  }, [id, show]);

  // Land on the map while it runs and on the findings once they exist.
  useEffect(() => {
    if (!inv) return;
    const key = `${inv.id}:${inv.synthesis ? 'done' : 'run'}`;
    if (autoTab.current === key) return;
    autoTab.current = key;
    setTab(inv.synthesis ? 'findings' : 'map');
  }, [inv]);

  const running = inv?.status === 'running' || inv?.status === 'queued';
  useEffect(() => {
    if (!running) return;
    const t = setInterval(() => tick((n) => n + 1), 1000);
    return () => clearInterval(t);
  }, [running]);

  const counts = useMemo(
    () => (inv ? { causes: Object.values(inv.nodes).filter(judged).length, evidence: Object.keys(inv.evidence).length } : { causes: 0, evidence: 0 }),
    [inv],
  );

  // ---------- actions ----------

  const exportMarkdown = useCallback(async (target: { id: string; title: string }) => {
    const text = await fetch(`/api/investigations/${target.id}/report.md`).then((r) => r.text());
    saveFile(fileName(target.title, 'md'), text);
  }, []);

  // In the Mac app the report is rendered to a paginated PDF natively; in a browser the
  // report opens in its own tab with the print dialog, where "Save as PDF" does the same.
  const exportPdf = useCallback((target: { id: string; title: string }) => {
    if (!native('exportPdf', { id: target.id, name: fileName(target.title, 'pdf') })) window.open(reportUrl(target.id, true), '_blank');
  }, []);

  const printReport = useCallback((target: string) => {
    if (!native('printReport', { id: target })) window.open(reportUrl(target, true), '_blank');
  }, []);

  const remove = useCallback(
    async (target: string) => {
      if (!confirm('Delete this investigation? This cannot be undone.')) return;
      await api(`/investigations/${target}`, { method: 'DELETE' });
      if (target === id) open('');
      refresh();
    },
    [id, open, refresh],
  );

  const runAgain = useCallback(
    async (source: string, profile: Depth) => {
      const src = await api<Investigation>(`/investigations/${source}`);
      const { id: next } = await api<{ id: string }>('/investigations', {
        method: 'POST',
        body: JSON.stringify({ statement: src.input.statement, context: src.input.context, domain: src.input.domain, profile }),
      });
      toast(`Started a ${profile} investigation`);
      refresh();
      open(next);
    },
    [open, refresh],
  );

  const rename = useCallback(
    async (target: string, title: string) => {
      const clean = title.trim();
      if (!clean) return;
      await api(`/investigations/${target}`, { method: 'PATCH', body: JSON.stringify({ title: clean }) }).catch((e) => toast(e.message));
      refresh();
    },
    [refresh],
  );

  const copySummary = useCallback(() => {
    if (!inv?.synthesis) return;
    copyText(`${inv.synthesis.headline}\n\n${inv.synthesis.answer}`);
    toast('Summary copied');
  }, [inv]);

  const itemMenu = useCallback(
    (i: { id: string; title: string; status: string }): MenuItem[] => [
      { label: 'Rename…', onSelect: () => (i.id === id ? setRenaming(true) : (open(i.id), setTimeout(() => setRenaming(true), 300))) },
      { label: 'Export as PDF…', onSelect: () => exportPdf(i) },
      { label: 'Export as Markdown…', onSelect: () => exportMarkdown(i) },
      { separator: true, label: '' },
      ...DEPTHS.map((d) => ({ label: `Run again: ${d.name}`, onSelect: () => runAgain(i.id, d.id) })),
      { separator: true, label: '' },
      ...(i.status === 'running' ? [{ label: 'Stop', onSelect: () => void api(`/investigations/${i.id}/cancel`, { method: 'POST' }) }] : []),
      { label: 'Delete…', danger: true, onSelect: () => remove(i.id) },
    ],
    [id, open, exportPdf, exportMarkdown, runAgain, remove],
  );

  // ---------- commands (menu bar, shortcuts, palette) ----------

  const command = useCallback(
    (name: string, arg?: string) => {
      if (name === 'new') open('');
      else if (name === 'tab' && arg && id) setTab(TABS[Number(arg) - 1]?.id ?? 'findings');
      else if (name === 'palette') setPalette((p) => !p);
      else if (name === 'search') {
        setSidebarOpen(true);
        setTimeout(() => searchRef.current?.focus(), 30);
      } else if (name === 'sidebar') setSidebarOpen((v) => !v);
      else if (name === 'inspector') setInspectorOpen((v) => !v);
      else if (name === 'back') step(-1);
      else if (name === 'forward') step(1);
      else if (name === 'export' && inv) exportPdf({ id: inv.id, title: inv.frame?.title ?? '' });
      else if (name === 'exportMd' && inv) exportMarkdown({ id: inv.id, title: inv.frame?.title ?? '' });
      else if (name === 'print' && inv) printReport(inv.id);
      else if (name === 'open' && arg) open(arg);
      else if (name === 'settings') setSettingsOpen(true);
    },
    [id, inv, open, step, exportPdf, exportMarkdown, printReport, setSidebarOpen, setInspectorOpen],
  );

  useEffect(() => {
    window.rcaCommand = command;
    window.rcaToast = toast;
    window.rcaNew = () => command('new');
    const key = (e: KeyboardEvent) => {
      const mod = e.metaKey || e.ctrlKey;
      if (mod && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        command('palette');
      } else if (mod && e.key === ',') {
        e.preventDefault();
        setSettingsOpen(true);
      } else if (e.key === 'Escape' && !palette && sel && !(e.target as HTMLElement).closest('input, textarea')) setSel('');
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [command, palette, sel]);

  const commands = useMemo<Command[]>(() => {
    const c: Command[] = [{ id: 'new', group: 'Actions', label: 'New investigation', hint: '⌘N', run: () => command('new') }];
    if (inv) {
      TABS.forEach((t, i) => c.push({ id: `tab${i}`, group: 'Go to', label: t.label, hint: `⌘${i + 1}`, run: () => setTab(t.id) }));
      c.push({ id: 'export', group: 'Actions', label: 'Export report as PDF', hint: '⌘E', run: () => command('export') });
      c.push({ id: 'exportMd', group: 'Actions', label: 'Export report as Markdown', hint: '⇧⌘E', run: () => command('exportMd') });
      c.push({ id: 'print', group: 'Actions', label: 'Print report', hint: '⌘P', run: () => command('print') });
      if (inv.synthesis) c.push({ id: 'copy', group: 'Actions', label: 'Copy summary', run: copySummary });
      DEPTHS.forEach((d) => c.push({ id: `again-${d.id}`, group: 'Actions', label: `Run this again: ${d.name}`, run: () => runAgain(inv.id, d.id) }));
    }
    c.push({ id: 'settings', group: 'Actions', label: 'Settings…', hint: '⌘,', run: () => setSettingsOpen(true) });
    c.push({ id: 'sidebar', group: 'View', label: sidebarOpen ? 'Hide sidebar' : 'Show sidebar', hint: '⌃⌘S', run: () => command('sidebar') });
    c.push({ id: 'inspector', group: 'View', label: inspectorOpen ? 'Hide inspector' : 'Show inspector', hint: '⌥⌘I', run: () => command('inspector') });
    (['auto', 'light', 'dark'] as Theme[]).forEach((t) =>
      c.push({ id: `theme-${t}`, group: 'Appearance', label: t === 'auto' ? 'Match the system' : t === 'light' ? 'Light' : 'Dark', run: () => setTheme(t) }),
    );
    list.forEach((i) => c.push({ id: `inv-${i.id}`, group: 'Investigations', label: i.title || i.statement, hint: i.status === 'running' ? 'running' : '', run: () => open(i.id) }));
    return c;
  }, [inv, list, sidebarOpen, inspectorOpen, command, copySummary, runAgain, open, setTheme]);

  // ---------- sidebar ----------

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return q ? list.filter((i) => `${i.title} ${i.statement} ${i.headline} ${i.domain}`.toLowerCase().includes(q)) : list;
  }, [list, query]);

  const groups = useMemo(() => {
    const today = new Date().toDateString();
    const week = Date.now() - 7 * 86400_000;
    const isToday = (i: InvestigationSummary) => new Date(i.createdAt).toDateString() === today;
    return [
      { name: 'Today', items: filtered.filter(isToday) },
      { name: 'Previous 7 days', items: filtered.filter((i) => !isToday(i) && new Date(i.createdAt).getTime() >= week) },
      { name: 'Earlier', items: filtered.filter((i) => new Date(i.createdAt).getTime() < week) },
    ].filter((g) => g.items.length);
  }, [filtered]);

  const moveSelection = (delta: number) => {
    const at = filtered.findIndex((i) => i.id === id);
    const next = filtered[Math.min(filtered.length - 1, Math.max(0, at + delta))];
    if (next && next.id !== id) open(next.id);
  };

  const selected = inv && sel ? inv.nodes[sel] : undefined;
  const showInspector = Boolean(selected) && inspectorOpen && (tab === 'map' || tab === 'matrix' || tab === 'findings');

  return (
    <div className="window" style={{ gridTemplateColumns: sidebarOpen ? `${sidebarW}px minmax(0, 1fr)` : '0 minmax(0, 1fr)' }}>
      <aside className={`sidebar ${sidebarOpen ? '' : 'closed'}`}>
        <div className="sidebar-head" {...dragRegion}>
          <div className="brand">
            <span className="brand-mark">R</span> RCA Crunch
          </div>
          <button className="btn icon" title="New investigation (⌘N)" onClick={() => open('')}>
            ＋
          </button>
        </div>
        <div className="side-search">
          <input
            ref={searchRef}
            type="search"
            placeholder="Search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                setQuery('');
                e.currentTarget.blur();
              }
              if (e.key === 'ArrowDown') moveSelection(1);
              if (e.key === 'ArrowUp') moveSelection(-1);
            }}
          />
        </div>
        <div
          className="side-list"
          tabIndex={0}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown') {
              e.preventDefault();
              moveSelection(1);
            }
            if (e.key === 'ArrowUp') {
              e.preventDefault();
              moveSelection(-1);
            }
          }}
        >
          {groups.map((g) => (
            <div key={g.name}>
              <div className="side-group">{g.name}</div>
              {g.items.map((i) => (
                <div
                  key={i.id}
                  className={`side-item ${i.id === id ? 'active' : ''}`}
                  onClick={() => open(i.id)}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    setMenu({ x: e.clientX, y: e.clientY, items: itemMenu(i) });
                  }}
                >
                  <span className={`dot ${i.status}`} />
                  <div>
                    <div className="side-title">{i.title || i.statement}</div>
                    <div className="side-sub">
                      {i.status === 'running' ? `${STAGES.find((s) => s.id === i.stage)?.label ?? 'Working'}…` : i.status === 'complete' ? timeAgo(i.createdAt) : i.status} · {i.profile}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          ))}
          {!list.length && <div className="side-group">No investigations yet</div>}
          {list.length > 0 && !filtered.length && <div className="side-group">Nothing matches “{query}”</div>}
        </div>
        <div className="side-foot">
          <div>
            Runs on this Mac · local database
            <br />
            Built by{' '}
            <a href="https://nublear.com" target="_blank" rel="noreferrer">
              Nublear
            </a>
          </div>
          <div className="side-tools">
            <MenuButton
              className="btn icon"
              title="Appearance"
              label="◐"
              items={(['auto', 'light', 'dark'] as Theme[]).map((t) => ({
                label: `${theme === t ? '✓ ' : '   '}${t === 'auto' ? 'Match the system' : t === 'light' ? 'Light' : 'Dark'}`,
                onSelect: () => setTheme(t),
              }))}
            />
            <button className="btn icon" title="Settings (⌘,)" onClick={() => setSettingsOpen(true)}>
              ⚙
            </button>
          </div>
        </div>
        {sidebarOpen && <Resizer edge="left" width={sidebarW} min={200} max={420} onChange={setSidebarW} />}
      </aside>

      <main className="main">
        {!id ? (
          <>
            <div className="toolbar bare" {...dragRegion}>
              {!sidebarOpen && (
                <button className="btn icon" title="Show sidebar (⌃⌘S)" onClick={() => setSidebarOpen(true)}>
                  ☰
                </button>
              )}
            </div>
            {setup.system && !setup.system.ready && (
              <div className="banner">
                <span>Claude is not connected yet, so investigations cannot start.</span>
                <button className="btn" onClick={() => setSettingsOpen(true)}>
                  Open Settings
                </button>
              </div>
            )}
            <Composer
              key={draftKey}
              onStarted={(newId) => {
                refresh();
                open(newId);
              }}
            />
          </>
        ) : !inv ? (
          <>
            <div className="toolbar bare" {...dragRegion} />
            <div className="empty">Loading…</div>
          </>
        ) : (
          <>
            <div className="toolbar" {...dragRegion}>
              {!sidebarOpen && (
                <button className="btn icon" title="Show sidebar (⌃⌘S)" onClick={() => setSidebarOpen(true)}>
                  ☰
                </button>
              )}
              {renaming ? (
                <input
                  className="rename"
                  autoFocus
                  defaultValue={inv.frame?.title || ''}
                  onFocus={(e) => e.currentTarget.select()}
                  onBlur={(e) => {
                    setRenaming(false);
                    if (e.currentTarget.value.trim() !== (inv.frame?.title || '')) rename(inv.id, e.currentTarget.value);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') e.currentTarget.blur();
                    if (e.key === 'Escape') setRenaming(false);
                  }}
                />
              ) : (
                <div className="toolbar-title" data-nodrag title={inv.frame ? 'Double-click to rename' : undefined} onDoubleClick={() => inv.frame && setRenaming(true)}>
                  {inv.frame?.title || inv.input.statement}
                </div>
              )}
              <div className="spacer" />
              <div className="seg">
                {TABS.map((t, i) => {
                  const n = t.id === 'map' ? counts.causes : t.id === 'evidence' ? counts.evidence : 0;
                  return (
                    <button key={t.id} className={tab === t.id ? 'on' : ''} title={`⌘${i + 1}`} onClick={() => setTab(t.id)}>
                      {t.label}
                      {n > 0 && <span className="count">{n}</span>}
                    </button>
                  );
                })}
              </div>
              <div className="spacer" />
              {running ? (
                <>
                  <span className="elapsed">
                    {elapsed(inv.stats.startedAt)}
                    {inv.stats.costUsd > 0 && ` · $${inv.stats.costUsd.toFixed(2)}`}
                  </span>
                  <button className="btn danger" onClick={() => api(`/investigations/${inv.id}/cancel`, { method: 'POST' })}>
                    Stop
                  </button>
                </>
              ) : (
                <>
                  {inv.stats.finishedAt && (
                    <span className="elapsed" title="How long this investigation took, and what its model calls cost at standard API rates">
                      {elapsed(inv.stats.startedAt, inv.stats.finishedAt)}
                      {inv.stats.costUsd > 0 && ` · $${inv.stats.costUsd.toFixed(2)}`}
                    </span>
                  )}
                  <MenuButton
                    label="Run again ▾"
                    title="Run this question again at another depth"
                    items={DEPTHS.map((d) => ({ label: `${d.name}${d.id === inv.input.profile ? ' (same depth)' : ''}`, onSelect: () => runAgain(inv.id, d.id) }))}
                  />
                  <MenuButton
                    label="•••"
                    className="btn icon"
                    title="More"
                    items={[
                      { label: 'Export as PDF…', hint: '⌘E', onSelect: () => command('export'), disabled: !inv.frame },
                      { label: 'Export as Markdown…', hint: '⇧⌘E', onSelect: () => command('exportMd'), disabled: !inv.frame },
                      { label: 'Print report…', hint: '⌘P', onSelect: () => command('print'), disabled: !inv.frame },
                      { label: 'Copy summary', onSelect: copySummary, disabled: !inv.synthesis },
                      { label: 'Rename…', onSelect: () => setRenaming(true), disabled: !inv.frame },
                      { separator: true, label: '' },
                      { label: 'Delete…', danger: true, onSelect: () => remove(inv.id) },
                    ]}
                  />
                </>
              )}
            </div>

            {running && (
              <div className="strip">
                <div className="steps">
                  {STAGES.map((s, i) => {
                    const cur = STAGES.findIndex((x) => x.id === inv.stage);
                    return (
                      <span key={s.id} className={`step ${i < cur ? 'done' : i === cur ? 'now' : ''}`}>
                        {i < cur ? '✓ ' : ''}
                        {s.label}
                      </span>
                    );
                  })}
                </div>
                <div className="strip-msg" title={inv.log.at(-1)?.msg}>
                  {inv.log.at(-1)?.msg}
                </div>
                <div className="strip-stats">
                  {inv.stats.expansions} levels · {counts.evidence} evidence · {inv.stats.calls} calls
                </div>
              </div>
            )}
            {!running && inv.error && (
              <div className="banner">
                <span>{inv.status === 'failed' ? `This investigation failed: ${inv.error}` : inv.error}</span>
                <button className="btn" onClick={() => runAgain(inv.id, inv.input.profile)}>
                  Run again
                </button>
              </div>
            )}

            <div className="content">
              <div className="pane">
                {tab === 'findings' && <Findings inv={inv} onSelect={setSel} wide={!showInspector} />}
                {tab === 'map' && <CausalMap inv={inv} selected={sel} onSelect={setSel} />}
                {tab === 'matrix' && <Matrix inv={inv} selected={sel} onSelect={setSel} />}
                {tab === 'evidence' && (
                  <EvidenceView
                    inv={inv}
                    onSelect={(n) => {
                      setSel(n);
                      setInspectorOpen(true);
                      setTab('map');
                    }}
                  />
                )}
                {tab === 'activity' && <Activity inv={inv} />}
                {tab === 'report' && <ReportView inv={inv} onPdf={() => command('export')} onPrint={() => command('print')} onMarkdown={() => command('exportMd')} />}
              </div>
              {showInspector && selected && (
                <div className="inspector-wrap" style={{ width: inspectorW }}>
                  <Resizer edge="right" width={inspectorW} min={300} max={620} onChange={setInspectorW} />
                  <Inspector inv={inv} node={selected} running={Boolean(running)} onClose={() => setSel('')} onSelect={setSel} />
                </div>
              )}
            </div>
          </>
        )}
      </main>

      {welcome && (
        <Onboarding
          setup={setup}
          onDone={(example) => {
            if (example) localStorage.setItem('rca.draft', JSON.stringify(example));
            setWelcome(false);
            open('');
            setDraftKey((k) => k + 1);
          }}
        />
      )}
      {settingsOpen && !welcome && (
        <SettingsPanel
          setup={setup}
          theme={theme}
          onTheme={setTheme}
          count={list.length}
          onClose={() => setSettingsOpen(false)}
          onRerunSetup={() => {
            setSettingsOpen(false);
            setWelcome(true);
          }}
        />
      )}
      {menu && <Menu {...menu} onClose={closeMenu} />}
      {palette && <Palette commands={commands} onClose={() => setPalette(false)} />}
      <Toasts />
    </div>
  );
}

function Composer({ onStarted }: { onStarted: (id: string) => void }) {
  const [statement, setStatement] = useLocal('draft', '');
  const [context, setContext] = useLocal('draftContext', '');
  const [profile, setProfile] = useLocal<Depth>('depth', 'standard');
  const [domain, setDomain] = useState('auto');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const ready = statement.trim().length >= 8;

  const start = async () => {
    if (!ready || busy) return;
    setBusy(true);
    setError('');
    try {
      const { id } = await api<{ id: string }>('/investigations', { method: 'POST', body: JSON.stringify({ statement, context, profile, domain }) });
      setStatement('');
      setContext('');
      onStarted(id);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setBusy(false);
    }
  };

  return (
    <div className="composer-wrap">
      <div className="composer">
        <h1>What happened?</h1>
        <p className="lede">
          Describe the problem or the outcome. RCA Crunch checks the premise, lists the possible causes, researches and scores each one, then keeps asking why of the
          ones that hold up until it reaches the root.
        </p>
        <div className="field">
          <textarea
            autoFocus
            rows={3}
            placeholder="For example: Tesla stock went down 2.5% today, why was that"
            value={statement}
            onChange={(e) => setStatement(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) start();
            }}
          />
          <textarea
            className="ctx"
            rows={2}
            placeholder="Optional: anything you already know. Figures, dates, what you have ruled out, what changed recently."
            value={context}
            onChange={(e) => setContext(e.target.value)}
          />
        </div>
        <div className="depth">
          {DEPTHS.map((d) => (
            <button key={d.id} className={profile === d.id ? 'on' : ''} onClick={() => setProfile(d.id)}>
              <b>{d.name}</b>
              <span>{d.note}</span>
            </button>
          ))}
        </div>
        <div className="options">
          <select className="btn" value={domain} onChange={(e) => setDomain(e.target.value)}>
            <option value="auto">Detect the domain</option>
            <option value="markets">Financial markets</option>
            <option value="business">Business performance</option>
            <option value="operations">Operations and process</option>
            <option value="software">Software incident</option>
            <option value="decision">Decision review</option>
            <option value="general">General</option>
          </select>
          <div className="spacer" />
          <span className="hint">⌘↩ to start</span>
          <button className="btn primary big" disabled={busy || !ready} onClick={start}>
            {busy ? 'Starting…' : 'Find the root cause'}
          </button>
        </div>
        {error && <div className="error">{error}</div>}
        <div className="examples">
          <h3>Examples</h3>
          {EXAMPLES.map((ex) => (
            <button key={ex.text} className="example" onClick={() => setStatement(ex.text)}>
              <small>{ex.tag}</small>
              {ex.text}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
