import type { Bar } from './bars';

/**
 * Index options have no free stock-feed candles, so their charts use a
 * tracking ETF. Direction calls only use % moves, so the proxy is fine for the
 * verdict; the replay chart multiplies the ETF's prices by an approximate ratio
 * to show index points.
 */
const PROXIES: Record<string, { symbol: string; ratio: number }> = {
  SPX: { symbol: 'SPY', ratio: 10 },
  XSP: { symbol: 'SPY', ratio: 1 },
  NDX: { symbol: 'QQQ', ratio: 41 },
  RUT: { symbol: 'IWM', ratio: 10 },
};

export interface ChartSymbol {
  /** Symbol whose candles are fetched */
  symbol: string;
  /** Multiply the candles' prices by this to get the underlying's points */
  ratio: number;
  isProxy: boolean;
}

export function chartSymbolFor(underlying: string, spxSpyRatio = 10): ChartSymbol {
  const p = PROXIES[underlying];
  if (!p) return { symbol: underlying, ratio: 1, isProxy: false };
  return { symbol: p.symbol, ratio: underlying === 'SPX' ? spxSpyRatio : p.ratio, isProxy: true };
}

/**
 * Group trades into replay chart tabs, most trades first. A tab is the option's
 * underlying, so SPXW and SPY options get separate tabs even though both are
 * drawn from SPY candles: each tab then has a single price scale for its strikes.
 */
export function groupByChartTab<T extends { contract: { underlying: string } }>(trades: T[]): [string, T[]][] {
  const m = new Map<string, T[]>();
  for (const t of trades) m.set(t.contract.underlying, [...(m.get(t.contract.underlying) ?? []), t]);
  return [...m.entries()].sort((a, b) => b[1].length - a[1].length);
}

/** Proxy candles in the underlying's points: prices × ratio, volume unchanged. */
export function scaleBars(bars: Bar[], ratio: number): Bar[] {
  if (ratio === 1) return bars;
  return bars.map((b) => ({ ...b, open: b.open * ratio, high: b.high * ratio, low: b.low * ratio, close: b.close * ratio }));
}
