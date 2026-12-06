import { describe, expect, it } from 'vitest';
import { chartSymbolFor, groupByChartTab, scaleBars } from '../src/market/proxy';
import type { Bar } from '../src/market/bars';

const trade = (id: string, underlying: string) => ({ id, contract: { underlying } });

describe('groupByChartTab', () => {
  it('splits SPXW and SPY options into separate tabs, most trades first', () => {
    const tabs = groupByChartTab([trade('a', 'SPY'), trade('b', 'SPX'), trade('c', 'SPX'), trade('d', 'SPY'), trade('e', 'SPX')]);
    expect(tabs.map(([tab, list]) => [tab, list.map((t) => t.id)])).toEqual([
      ['SPX', ['b', 'c', 'e']],
      ['SPY', ['a', 'd']],
    ]);
  });

  it('keeps a stock its own tab and both SPX and SPY on SPY candles', () => {
    const tabs = groupByChartTab([trade('a', 'TSLA'), trade('b', 'SPX')]);
    expect(tabs.map(([t]) => t).sort()).toEqual(['SPX', 'TSLA']);
    expect(chartSymbolFor('SPX').symbol).toBe('SPY');
    expect(chartSymbolFor('SPY')).toEqual({ symbol: 'SPY', ratio: 1, isProxy: false });
  });

  it('only SPX takes the custom ratio', () => {
    expect(chartSymbolFor('SPX', 10.02).ratio).toBe(10.02);
    expect(chartSymbolFor('XSP', 10.02).ratio).toBe(1);
    expect(chartSymbolFor('NDX', 10.02).ratio).toBe(41);
  });
});

describe('scaleBars', () => {
  const bars: Bar[] = [{ time: 1, open: 600, high: 601, low: 599.5, close: 600.5, volume: 1234 }];

  it('multiplies open, high, low and close, not volume or time', () => {
    expect(scaleBars(bars, 10)).toEqual([{ time: 1, open: 6000, high: 6010, low: 5995, close: 6005, volume: 1234 }]);
    expect(bars[0].open).toBe(600); // input untouched
  });

  it('returns the same bars for ratio 1', () => {
    expect(scaleBars(bars, 1)).toBe(bars);
  });
});
