/**
 * Index options have no free stock-feed candles, so their charts use a
 * tracking ETF. Direction calls only use % moves, so the proxy is fine for the
 * verdict; strike lines are divided by an approximate ratio.
 */
const PROXIES: Record<string, { symbol: string; ratio: number }> = {
  SPX: { symbol: 'SPY', ratio: 10 },
  XSP: { symbol: 'SPY', ratio: 1 },
  NDX: { symbol: 'QQQ', ratio: 41 },
  RUT: { symbol: 'IWM', ratio: 10 },
};

export interface ChartSymbol {
  symbol: string;
  /** Divide an option strike by this to place it on the chart */
  ratio: number;
  isProxy: boolean;
}

export function chartSymbolFor(underlying: string, spxSpyRatio = 10): ChartSymbol {
  const p = PROXIES[underlying];
  if (!p) return { symbol: underlying, ratio: 1, isProxy: false };
  return { symbol: p.symbol, ratio: underlying === 'SPX' ? spxSpyRatio : p.ratio, isProxy: true };
}
