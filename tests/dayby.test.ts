import { describe, expect, it } from 'vitest';
import { nyDateTime } from '../src/core/time';
import type { OptionFill, Side } from '../src/core/types';
import { buildTrades } from '../src/engine/pairing';
import { realizedByExit, summarize } from '../src/engine/stats';
import { parseOccSymbol } from '../src/parsers/occ';

let row = 0;
function fill(symbol: string, side: Side, quantity: number, price: string, date: string, hhmm: string): OptionFill {
  const [h, m] = hhmm.split(':').map(Number);
  row--;
  return {
    id: `${symbol}|${side}|${date}|${hhmm}`,
    batchId: 't',
    sourceRow: row,
    contract: parseOccSymbol(symbol)!,
    side,
    quantity,
    price,
    executedAt: '',
    time: nyDateTime(date, h, m),
    fingerprint: '',
    occurrence: 1,
  };
}

const SPY = 'SPY261218C00600000';
const asOf = nyDateTime('2026-12-20', 12, 0);
const evaluated = (fills: OptionFill[], fee = '0') =>
  buildTrades(fills, { asOf, feePerContract: fee }).map((trade) => ({ trade, verdict: null }));

describe('realizedByExit', () => {
  it('splits a multi-day trade by closing fill at average cost', () => {
    const [{ trade }] = evaluated([
      fill(SPY, 'BUY', 1, '1.00', '2026-12-01', '10:00'),
      fill(SPY, 'BUY', 1, '2.00', '2026-12-01', '11:00'),
      fill(SPY, 'SELL', 1, '2.50', '2026-12-01', '15:00'),
      fill(SPY, 'SELL', 1, '1.00', '2026-12-02', '10:00'),
    ]);
    const legs = realizedByExit(trade);
    expect(legs.map((l) => l.pnl.toString())).toEqual(['100', '-50']);
    expect(legs.reduce((s, l) => s + l.pnl.toNumber(), 0)).toBe(Number(trade.pnl));
  });

  it('spreads fees over the closing fills and still sums to the trade P&L', () => {
    const [{ trade }] = evaluated(
      [
        fill(SPY, 'BUY', 3, '1.00', '2026-12-01', '10:00'),
        fill(SPY, 'SELL', 1, '1.10', '2026-12-01', '11:00'),
        fill(SPY, 'SELL', 2, '1.20', '2026-12-02', '11:00'),
      ],
      '0.65',
    );
    const legs = realizedByExit(trade);
    expect(legs.reduce((s, l) => s.plus(l.pnl), legs[0].pnl.minus(legs[0].pnl)).toString()).toBe(trade.pnl);
    expect(legs[0].pnl.toString()).toBe('8.7'); // 10 − 3.90 fees × 1/3
  });
});

describe('summarize by close date', () => {
  const fills = [
    // Opened 12-01, closed half that day and half on 12-02.
    fill(SPY, 'BUY', 2, '1.00', '2026-12-01', '10:00'),
    fill(SPY, 'SELL', 1, '1.50', '2026-12-01', '15:00'),
    fill(SPY, 'SELL', 1, '0.50', '2026-12-02', '10:00'),
    // Same-day trade on 12-02.
    fill('SPY261218P00590000', 'BUY', 1, '2.00', '2026-12-02', '11:00'),
    fill('SPY261218P00590000', 'SELL', 1, '2.30', '2026-12-02', '11:30'),
  ];

  it('groups by open date by default', () => {
    const s = summarize(evaluated(fills));
    expect(s.byDay).toEqual([
      { date: '2026-12-01', pnl: 0, count: 1, replayDate: '2026-12-01' },
      { date: '2026-12-02', pnl: 30, count: 1, replayDate: '2026-12-02' },
    ]);
  });

  it('puts each closing fill on the day it closed', () => {
    const s = summarize(evaluated(fills), 'close');
    expect(s.byDay).toEqual([
      { date: '2026-12-01', pnl: 50, count: 1, replayDate: '2026-12-01' },
      { date: '2026-12-02', pnl: -20, count: 2, replayDate: '2026-12-01' },
    ]);
    expect(s.totalPnl).toBe(30);
  });

  it('puts an expired position on its expiration date', () => {
    const s = summarize(evaluated([fill(SPY, 'BUY', 1, '0.40', '2026-12-16', '15:00')]), 'close');
    expect(s.byDay).toEqual([{ date: '2026-12-18', pnl: -40, count: 1, replayDate: '2026-12-16' }]);
  });
});
