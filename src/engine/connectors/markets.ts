// Market data connector. For a question about a listed security it measures the move before any
// model reasons about it: how big it was against the security's own history, how much the broad
// market and its benchmarks explain, and what is left over. That residual is what a root cause
// analysis of a price move actually has to explain.

import type { Evidence } from '../types.ts';

interface Bar {
  date: string;
  close: number;
  volume: number;
}

async function daily(symbol: string): Promise<Bar[]> {
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?range=1y&interval=1d`;
  const res = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0' }, signal: AbortSignal.timeout(15_000) });
  if (!res.ok) throw new Error(`${symbol}: HTTP ${res.status}`);
  const j: any = await res.json();
  const r = j?.chart?.result?.[0];
  const ts: number[] = r?.timestamp ?? [];
  const q = r?.indicators?.quote?.[0] ?? {};
  const tz = r?.meta?.exchangeTimezoneName || 'America/New_York';
  const fmt = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' });
  const bars: Bar[] = [];
  ts.forEach((t, i) => {
    const close = q.close?.[i];
    if (typeof close === 'number') bars.push({ date: fmt.format(new Date(t * 1000)), close, volume: q.volume?.[i] ?? 0 });
  });
  return bars;
}

const mean = (a: number[]) => a.reduce((x, y) => x + y, 0) / (a.length || 1);
const std = (a: number[]) => {
  const m = mean(a);
  return Math.sqrt(mean(a.map((x) => (x - m) ** 2)));
};
const pct = (x: number) => `${x >= 0 ? '+' : ''}${(x * 100).toFixed(2)}%`;

function returns(bars: Bar[]): Map<string, number> {
  const m = new Map<string, number>();
  for (let i = 1; i < bars.length; i++) m.set(bars[i]!.date, bars[i]!.close / bars[i - 1]!.close - 1);
  return m;
}

export interface MarketSnapshot {
  symbol: string;
  sessionDate: string;
  summary: string;
  evidence: Omit<Evidence, 'id'>[];
}

/**
 * Measure a security's move on the last session on or before eventDate, against the market
 * (SPY) and any other benchmarks (sector fund, peers). Returns undefined if no data is available.
 */
export async function marketSnapshot(symbol: string, eventDate: string, benchmarks: string[]): Promise<MarketSnapshot | undefined> {
  const sym = symbol.toUpperCase();
  const others = [...new Set(['SPY', ...benchmarks.map((b) => b.toUpperCase())])].filter((b) => b !== sym).slice(0, 6);
  const [main, ...rest] = await Promise.allSettled([daily(sym), ...others.map(daily)]);
  if (main.status !== 'fulfilled' || main.value.length < 40) return undefined;
  const bars = main.value;

  const idx = bars.findLastIndex((b) => b.date <= eventDate);
  if (idx < 30) return undefined;
  const day = bars[idx]!;
  const prev = bars[idx - 1]!;
  const ret = day.close / prev.close - 1;

  const rets = returns(bars);
  const hist = bars.slice(Math.max(1, idx - 60), idx).map((b) => rets.get(b.date)!).filter((x) => x !== undefined);
  const sigma = std(hist);
  const z = sigma ? ret / sigma : 0;
  const bigger = hist.filter((r) => Math.abs(r) >= Math.abs(ret)).length;
  const avgVol = mean(bars.slice(Math.max(0, idx - 20), idx).map((b) => b.volume));
  const volRatio = avgVol ? day.volume / avgVol : 0;
  const five = idx >= 5 ? day.close / bars[idx - 5]!.close - 1 : 0;
  const twenty = idx >= 20 ? day.close / bars[idx - 20]!.close - 1 : 0;

  const lines: string[] = [];
  const evidence: Omit<Evidence, 'id'>[] = [];
  const src = (s: string) => `https://finance.yahoo.com/quote/${s}/history/`;
  const add = (claim: string, s = sym) =>
    evidence.push({
      claim,
      excerpt: '',
      sourceTitle: `${s} daily price history`,
      url: src(s),
      publisher: 'Yahoo Finance (computed by RCA Crunch)',
      publishedAt: day.date,
      kind: 'connector',
      reliability: 5,
      addedBy: 'connector',
    });

  const c1 = `${sym} closed at ${day.close.toFixed(2)} on ${day.date}, ${pct(ret)} from the prior close of ${prev.close.toFixed(2)}.`;
  const c2 = `${sym}'s daily moves over the prior ${hist.length} sessions had a standard deviation of ${(sigma * 100).toFixed(2)}%, so this move is ${z.toFixed(2)} standard deviations; ${bigger} of those ${hist.length} sessions had a move at least this large.`;
  const c3 = `${sym} volume on ${day.date} was ${volRatio.toFixed(2)}x its 20-session average. The stock was ${pct(five)} over the prior 5 sessions and ${pct(twenty)} over 20.`;
  lines.push(c1, c2, c3);
  add(c1);
  add(c2);
  add(c3);

  // Beta against SPY over up to 120 sessions before the event, then the part of the move the market explains.
  let residual = ret;
  rest.forEach((r, i) => {
    const name = others[i]!;
    if (r.status !== 'fulfilled') return;
    const br = returns(r.value);
    const bRet = br.get(day.date);
    if (bRet === undefined) return;
    const pairs = bars
      .slice(Math.max(1, idx - 120), idx)
      .map((b) => [rets.get(b.date), br.get(b.date)] as const)
      .filter((p): p is readonly [number, number] => p[0] !== undefined && p[1] !== undefined);
    const mx = mean(pairs.map((p) => p[1]));
    const my = mean(pairs.map((p) => p[0]));
    const cov = mean(pairs.map((p) => (p[1] - mx) * (p[0] - my)));
    const varx = mean(pairs.map((p) => (p[1] - mx) ** 2));
    const beta = varx ? cov / varx : 0;
    if (name === 'SPY') {
      const expected = beta * bRet;
      residual = ret - expected;
      const resid = pairs.map((p) => p[0] - beta * p[1]);
      const rz = std(resid) ? residual / std(resid) : 0;
      const share = ret !== 0 ? expected / ret : 0;
      const c = `The S&P 500 (SPY) moved ${pct(bRet)} on ${day.date}. With ${sym}'s beta of ${beta.toFixed(2)} to SPY, the market accounts for about ${pct(expected)} of the move (${(share * 100).toFixed(0)}% of it); the remaining ${pct(residual)} is specific to ${sym} or its sector, which is ${rz.toFixed(2)} standard deviations of its usual market-adjusted move.`;
      lines.push(c);
      add(c, 'SPY');
    } else {
      const c = `${name} moved ${pct(bRet)} on ${day.date} (${sym}'s beta to it: ${beta.toFixed(2)}).`;
      lines.push(c);
      add(c, name);
    }
  });

  return { symbol: sym, sessionDate: day.date, summary: lines.join('\n'), evidence };
}
