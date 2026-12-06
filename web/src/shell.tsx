// App-shell pieces shared across views: persisted settings, the bridge to the Mac app,
// toasts, context menus, the command palette and pane resizers.

import { useCallback, useEffect, useMemo, useRef, useState, type MouseEvent as ReactMouseEvent, type ReactNode } from 'react';

// ---------- persisted state ----------

export function useLocal<T>(key: string, initial: T): [T, (v: T | ((prev: T) => T)) => void] {
  const [value, setValue] = useState<T>(() => {
    try {
      const raw = localStorage.getItem(`rca.${key}`);
      return raw === null ? initial : (JSON.parse(raw) as T);
    } catch {
      return initial;
    }
  });
  const set = useCallback(
    (v: T | ((prev: T) => T)) =>
      setValue((prev) => {
        const next = typeof v === 'function' ? (v as (p: T) => T)(prev) : v;
        try {
          localStorage.setItem(`rca.${key}`, JSON.stringify(next));
        } catch {
          /* storage unavailable: keep it in memory */
        }
        return next;
      }),
    [key],
  );
  return [value, set];
}

// ---------- bridge to the Mac app ----------

/** Send a message to the native shell. Returns false in a plain browser. */
export function native(name: string, body: unknown = {}): boolean {
  const h = window.webkit?.messageHandlers?.[name];
  if (!h) return false;
  h.postMessage(body);
  return true;
}

const INTERACTIVE = 'button, a, input, select, textarea, [data-nodrag], .seg, .side-item';

/** Handlers that make an element behave like a window title bar inside the Mac app. */
export const dragRegion = {
  onMouseDown: (e: ReactMouseEvent) => {
    if (e.button !== 0 || (e.target as HTMLElement).closest(INTERACTIVE)) return;
    if (e.detail === 2) native('zoomWindow');
    else native('drag');
  },
};

// ---------- toasts ----------

type ToastFn = (msg: string) => void;
let pushToast: ToastFn = () => {};
export const toast: ToastFn = (msg) => pushToast(msg);

export function Toasts() {
  const [items, setItems] = useState<{ id: number; msg: string }[]>([]);
  useEffect(() => {
    let n = 0;
    pushToast = (msg) => {
      const id = ++n;
      setItems((list) => [...list, { id, msg }]);
      setTimeout(() => setItems((list) => list.filter((t) => t.id !== id)), 2600);
    };
  }, []);
  return (
    <div className="toasts">
      {items.map((t) => (
        <div key={t.id} className="toast">
          {t.msg}
        </div>
      ))}
    </div>
  );
}

// ---------- menus ----------

export interface MenuItem {
  label: string;
  onSelect?: () => void;
  danger?: boolean;
  separator?: boolean;
  hint?: string;
  disabled?: boolean;
}

export function Menu({ x, y, items, onClose }: { x: number; y: number; items: MenuItem[]; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ x, y });
  useEffect(() => {
    const r = ref.current?.getBoundingClientRect();
    if (r) setPos({ x: Math.min(x, window.innerWidth - r.width - 8), y: Math.min(y, window.innerHeight - r.height - 8) });
    const outside = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) onClose();
    };
    const key = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    document.addEventListener('mousedown', outside, true);
    window.addEventListener('keydown', key);
    return () => {
      document.removeEventListener('mousedown', outside, true);
      window.removeEventListener('keydown', key);
    };
  }, [x, y, onClose]);
  return (
    <div ref={ref} className="menu" style={{ left: pos.x, top: pos.y }}>
      {items.map((it, i) =>
        it.separator ? (
          <div key={i} className="menu-sep" />
        ) : (
          <button
            key={i}
            className={`menu-item ${it.danger ? 'danger' : ''}`}
            disabled={it.disabled}
            onClick={() => {
              onClose();
              it.onSelect?.();
            }}
          >
            <span>{it.label}</span>
            {it.hint && <kbd>{it.hint}</kbd>}
          </button>
        ),
      )}
    </div>
  );
}

/** A button that opens a menu beneath itself. */
export function MenuButton({ label, title, items, className = 'btn' }: { label: ReactNode; title?: string; items: MenuItem[]; className?: string }) {
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  // A press on the button while its menu is open closes it; the click that follows must not reopen it.
  const wasOpen = useRef(false);
  const close = useCallback(() => setAt(null), []);
  return (
    <>
      <button
        className={className}
        title={title}
        onMouseDown={() => {
          wasOpen.current = at !== null;
        }}
        onClick={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          setAt(wasOpen.current ? null : { x: r.left, y: r.bottom + 4 });
        }}
      >
        {label}
      </button>
      {at && <Menu x={at.x} y={at.y} items={items} onClose={close} />}
    </>
  );
}

// ---------- command palette ----------

export interface Command {
  id: string;
  label: string;
  group: string;
  hint?: string;
  run: () => void;
}

export function Palette({ commands, onClose }: { commands: Command[]; onClose: () => void }) {
  const [q, setQ] = useState('');
  const [idx, setIdx] = useState(0);
  const matches = useMemo(() => {
    const words = q.toLowerCase().split(/\s+/).filter(Boolean);
    return commands.filter((c) => words.every((w) => `${c.group} ${c.label}`.toLowerCase().includes(w))).slice(0, 40);
  }, [q, commands]);
  useEffect(() => setIdx(0), [q]);
  const listRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    listRef.current?.querySelector('.on')?.scrollIntoView({ block: 'nearest' });
  }, [idx]);

  return (
    <div className="scrim" onMouseDown={onClose}>
      <div className="palette" onMouseDown={(e) => e.stopPropagation()}>
        <input
          autoFocus
          placeholder="Search investigations and commands"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Escape') onClose();
            if (e.key === 'ArrowDown') {
              e.preventDefault();
              setIdx((i) => Math.min(matches.length - 1, i + 1));
            }
            if (e.key === 'ArrowUp') {
              e.preventDefault();
              setIdx((i) => Math.max(0, i - 1));
            }
            if (e.key === 'Enter' && matches[idx]) {
              onClose();
              matches[idx]!.run();
            }
          }}
        />
        <div className="palette-list" ref={listRef}>
          {matches.map((c, i) => (
            <div key={c.id}>
              {(i === 0 || matches[i - 1]!.group !== c.group) && <div className="palette-group">{c.group}</div>}
              <button
                className={`palette-item ${i === idx ? 'on' : ''}`}
                onMouseEnter={() => setIdx(i)}
                onClick={() => {
                  onClose();
                  c.run();
                }}
              >
                <span>{c.label}</span>
                {c.hint && <kbd>{c.hint}</kbd>}
              </button>
            </div>
          ))}
          {!matches.length && <div className="palette-group">Nothing matches</div>}
        </div>
      </div>
    </div>
  );
}

// ---------- pane resizer ----------

/** A draggable divider. `edge` says which side of the divider the resized pane is on. */
export function Resizer({ edge, width, min, max, onChange }: { edge: 'left' | 'right'; width: number; min: number; max: number; onChange: (w: number) => void }) {
  const start = (e: ReactMouseEvent) => {
    e.preventDefault();
    const x0 = e.clientX;
    const move = (ev: MouseEvent) => {
      const delta = ev.clientX - x0;
      onChange(Math.round(Math.min(max, Math.max(min, edge === 'left' ? width + delta : width - delta))));
    };
    const up = () => {
      window.removeEventListener('mousemove', move);
      window.removeEventListener('mouseup', up);
      document.body.classList.remove('resizing');
    };
    document.body.classList.add('resizing');
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', up);
  };
  return <div className={`resizer ${edge}`} onMouseDown={start} />;
}

// ---------- appearance ----------

export type Theme = 'auto' | 'light' | 'dark';

export function applyTheme(theme: Theme) {
  if (theme === 'auto') delete document.documentElement.dataset.theme;
  else document.documentElement.dataset.theme = theme;
}

export function elapsed(fromIso: string, toIso?: string): string {
  const s = Math.max(0, Math.round(((toIso ? new Date(toIso).getTime() : Date.now()) - new Date(fromIso).getTime()) / 1000));
  const m = Math.floor(s / 60);
  return m >= 60 ? `${Math.floor(m / 60)}h ${m % 60}m` : m > 0 ? `${m}m ${String(s % 60).padStart(2, '0')}s` : `${s}s`;
}
