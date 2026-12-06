import type { ReactNode } from 'react';
import type { CauseNode, Classification, Investigation, InvestigationSummary, Stage } from '../../src/engine/types.ts';

export type { CauseNode, Investigation, InvestigationSummary };

declare global {
  interface Window {
    __RCA_NATIVE__?: boolean;
    webkit?: { messageHandlers?: Record<string, { postMessage(msg: unknown): void }> };
    rcaNew?: () => void;
    rcaCommand?: (name: string, arg?: string) => void;
    rcaToast?: (msg: string) => void;
  }
}

export const isNative = () => Boolean(window.__RCA_NATIVE__);

export async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`/api${path}`, { ...init, headers: { 'Content-Type': 'application/json', ...init?.headers } });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error || `Request failed (${res.status})`);
  return body as T;
}

export const pct = (x: number) => `${Math.round(x * 100)}%`;

export const CLASS_LABEL: Record<Classification, string> = {
  effect: 'Effect',
  root: 'Root cause',
  intermediate: 'Cause',
  frontier: 'Not traced further',
  unlikely: 'Unlikely',
  ruled_out: 'Ruled out',
  unassessed: 'Not investigated',
};

/** Display label and colour class for a node. Ordinary variation that "survives" is not a root cause. */
export const labelOf = (n: CauseNode) => (n.role === 'noise' && n.classification === 'root' ? 'Normal variation' : CLASS_LABEL[n.classification]);
export const toneOf = (n: CauseNode) => (n.role === 'noise' && n.classification === 'root' ? 'noise' : n.classification);

export const STAGES: { id: Stage; label: string }[] = [
  { id: 'intake', label: 'Intake' },
  { id: 'framing', label: 'Baseline' },
  { id: 'tracing', label: 'Tracing causes' },
  { id: 'synthesis', label: 'Findings' },
];

export function likelihood(p: number): string {
  if (p >= 0.8) return 'Very likely';
  if (p >= 0.6) return 'Likely';
  if (p >= 0.35) return 'Possible';
  if (p >= 0.15) return 'Unlikely';
  return 'Ruled out';
}

export const judged = (n: CauseNode) => Object.keys(n.criteria).length > 0;
export const busy = (n: CauseNode) => n.status === 'researching' || n.status === 'judging' || n.status === 'proposed';
export const operative = (n: CauseNode) => n.classification === 'root' || n.classification === 'intermediate' || n.classification === 'frontier';

export function timeAgo(iso: string): string {
  const s = (Date.now() - new Date(iso).getTime()) / 1000;
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  return new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

export function host(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return '';
  }
}

// ---- A small Markdown renderer for model-written prose (paragraphs, lists, bold, italics, code). ----
function inline(text: string): ReactNode[] {
  const out: ReactNode[] = [];
  const re = /(\*\*[^*]+\*\*|\*[^*\s][^*]*\*|`[^`]+`)/g;
  let last = 0;
  let m: RegExpExecArray | null;
  let k = 0;
  while ((m = re.exec(text))) {
    if (m.index > last) out.push(text.slice(last, m.index));
    const t = m[0];
    if (t.startsWith('**')) out.push(<strong key={k++}>{t.slice(2, -2)}</strong>);
    else if (t.startsWith('`')) out.push(<code key={k++}>{t.slice(1, -1)}</code>);
    else out.push(<em key={k++}>{t.slice(1, -1)}</em>);
    last = m.index + t.length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

export function Markdown({ text }: { text: string }) {
  // Group consecutive lines into paragraphs, bulleted lists and numbered lists.
  const groups: { kind: 'p' | 'ul' | 'ol' | 'h'; lines: string[] }[] = [];
  for (const raw of text.trim().split('\n')) {
    const line = raw.trim();
    if (!line) {
      groups.push({ kind: 'p', lines: [] });
      continue;
    }
    const kind = /^[-*]\s+/.test(line) ? 'ul' : /^\d+[.)]\s+/.test(line) ? 'ol' : /^#{1,4}\s+/.test(line) ? 'h' : 'p';
    const last = groups.at(-1);
    if (last && last.kind === kind && kind !== 'h' && (kind !== 'p' || last.lines.length)) last.lines.push(line);
    else groups.push({ kind, lines: [line] });
  }
  const strip = (l: string) => l.replace(/^([-*]|\d+[.)]|#{1,4})\s+/, '');
  return (
    <div className="md">
      {groups
        .filter((g) => g.lines.length)
        .map((g, i) =>
          g.kind === 'ul' ? (
            <ul key={i}>
              {g.lines.map((l, j) => (
                <li key={j}>{inline(strip(l))}</li>
              ))}
            </ul>
          ) : g.kind === 'ol' ? (
            <ol key={i}>
              {g.lines.map((l, j) => (
                <li key={j}>{inline(strip(l))}</li>
              ))}
            </ol>
          ) : g.kind === 'h' ? (
            <h4 key={i}>{inline(strip(g.lines[0]!))}</h4>
          ) : (
            <p key={i}>{inline(g.lines.join(' '))}</p>
          ),
        )}
    </div>
  );
}

/** Save text as a file: through the Mac app's save panel when running inside it, else a browser download. */
export function saveFile(name: string, text: string) {
  const native = window.webkit?.messageHandlers?.saveFile;
  if (native) return native.postMessage({ name, text });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type: 'text/markdown' }));
  a.download = name;
  a.click();
  URL.revokeObjectURL(a.href);
}

/** Copy text to the clipboard, through the Mac app when the web clipboard is unavailable. */
export function copyText(text: string) {
  if (window.webkit?.messageHandlers?.copy) return window.webkit.messageHandlers.copy.postMessage({ text });
  navigator.clipboard?.writeText(text).catch(() => {});
}
