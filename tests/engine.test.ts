import { readFileSync, existsSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { OptionFill, Side } from '../src/core/types';
import { parseOccSymbol } from '../src/parsers/occ';
import { parseWebullCsv } from '../src/parsers/webull';
import { buildTrades } from '../src/engine/pairing';
import { judgeTrade } from '../src/engine/verdict';
import { summarize, timeBucket } from '../src/engine/stats';
import { nyDateTime } from '../src/core/time';
import { accountOfTradeId, fillId } from '../src/core/account';

let row = 0;
function fill(symbol: string, side: Side, quantity: number, price: string, hhmm: string, date = '2026-12-04'): OptionFill {
  const [h, m] = hhmm.split(':').map(Number);
  const time = nyDateTime(date, h, m);
  const contract = parseOccSymbol(symbol)!;
  row--;
  return {
    id: `${symbol}|${side}|${quantity}|${price}|${time}#1`,
    batchId: 't',
    sourceRow: row,
    contract,
    side,
    quantity,
    price,
    executedAt: '',
    time,
    fingerprint: '',
    occurrence: 1,
  };
}

/** The same fill, moved into another account (id built the way the parser does). */
function inAccount(f: OptionFill, accountId: string): OptionFill {
  return { ...f, accountId, id: fillId(accountId, f.id.replace(/#1$/, ''), 1) };
}

const CALL = 'SPXW261204C07305000';
const PUT = 'SPXW261204P07300000';
const LATER = 'SPY261218C00600000';
const asOf = nyDateTime('2026-12-04', 20, 0);

describe('buildTrades', () => {
  it('pairs a simple long call round trip', () => {
    const [t] = buildTrades([fill(CALL, 'BUY', 2, '1.35', '10:32'), fill(CALL, 'SELL', 2, '1.80', '10:50')], { asOf });
    expect(t.status).toBe('CLOSED');
    expect(t.direction).toBe('LONG');
    expect(t.bias).toBe('BULLISH');
    expect(t.pnl).toBe('90');
    expect(t.quantity).toBe(2);
  });

  it('handles scaling in and scaling out as one trade', () => {
    const trades = buildTrades(
      [
        fill(CALL, 'BUY', 1, '1.30', '10:32'),
        fill(CALL, 'BUY', 1, '1.40', '10:35'),
        fill(CALL, 'SELL', 1, '1.50', '10:40'),
        fill(CALL, 'SELL', 1, '1.90', '10:50'),
      ],
      { asOf },
    );
    expect(trades).toHaveLength(1);
    expect(trades[0].avgEntry).toBe('1.35');
    expect(trades[0].avgExit).toBe('1.7');
    expect(trades[0].pnl).toBe('70');
  });

  it('starts a new trade after the position returns to zero', () => {
    const trades = buildTrades(
      [
        fill(PUT, 'BUY', 1, '2', '10:00'),
        fill(PUT, 'SELL', 1, '1.5', '10:10'),
        fill(PUT, 'BUY', 1, '1.2', '11:00'),
        fill(PUT, 'SELL', 1, '2.2', '11:30'),
      ],
      { asOf },
    );
    expect(trades.map((t) => t.pnl)).toEqual(['-50', '100']);
    expect(trades.every((t) => t.bias === 'BEARISH')).toBe(true);
  });

  it('treats selling first as a short (sell call = bearish)', () => {
    const [t] = buildTrades([fill(CALL, 'SELL', 1, '3', '10:00'), fill(CALL, 'BUY', 1, '1', '10:30')], { asOf });
    expect(t.direction).toBe('SHORT');
    expect(t.bias).toBe('BEARISH');
    expect(t.pnl).toBe('200');
  });

  it('splits a fill that flips the position', () => {
    const trades = buildTrades([fill(CALL, 'BUY', 1, '1', '10:00'), fill(CALL, 'SELL', 3, '2', '10:30'), fill(CALL, 'BUY', 2, '1.5', '11:00')], { asOf });
    expect(trades).toHaveLength(2);
    expect(trades[0].pnl).toBe('100');
    expect(trades[1].direction).toBe('SHORT');
    expect(trades[1].quantity).toBe(2);
    expect(trades[1].pnl).toBe('100');
    expect(trades[1].flags).toContain('SPLIT_FILL');
  });

  it('expires 0DTE positions left open at the close as worthless', () => {
    const [t] = buildTrades([fill(CALL, 'BUY', 1, '0.8', '15:40')], { asOf });
    expect(t.status).toBe('EXPIRED');
    expect(t.pnl).toBe('-80');
    expect(t.closedAt).toBe(nyDateTime('2026-12-04', 16, 0));
    expect(t.flags).toContain('EXPIRED_ASSUMED_WORTHLESS');
  });

  it('cash-settles an in-the-money index option at its intrinsic value', () => {
    const settlements = { 'SPX|2026-12-04': 7296.4 };
    const [t] = buildTrades([fill(PUT, 'BUY', 2, '1.5', '15:50')], { asOf, settlements });
    expect(t.status).toBe('EXPIRED');
    expect(t.exits[0].price).toBe('3.6');
    expect(t.pnl).toBe('420');
    expect(t.settlement).toBe('7296.4');
    expect(t.flags).toContain('EXPIRED_CASH_SETTLED');
    expect(t.flags).not.toContain('EXPIRED_ASSUMED_WORTHLESS');
  });

  it('settles an out-of-the-money index option at zero when the settlement is known', () => {
    const [t] = buildTrades([fill(CALL, 'BUY', 1, '0.8', '15:40')], { asOf, settlements: { 'SPX|2026-12-04': 7296.4 } });
    expect(t.exits[0].price).toBe('0');
    expect(t.pnl).toBe('-80');
    expect(t.flags).toContain('EXPIRED_CASH_SETTLED');
  });

  it('marks an in-the-money long equity option as exercised at intrinsic value', () => {
    const spy = 'SPY261204P00700000';
    const [t] = buildTrades([fill(spy, 'BUY', 1, '0.5', '15:40')], { asOf, settlements: { 'SPY|2026-12-04': 690 } });
    expect(t.exits[0].price).toBe('10');
    expect(t.pnl).toBe('950');
    expect(t.settlement).toBe('690');
    expect(t.flags).toContain('EXERCISED');
    expect(t.flags).not.toContain('EXPIRED_ASSUMED_WORTHLESS');
  });

  it('marks an in-the-money short equity option as assigned', () => {
    const spy = 'SPY261204C00600000';
    const [t] = buildTrades([fill(spy, 'SELL', 2, '1.2', '15:00')], { asOf, settlements: { 'SPY|2026-12-04': 601.5 } });
    expect(t.exits[0].price).toBe('1.5');
    expect(t.pnl).toBe('-60');
    expect(t.flags).toContain('ASSIGNED');
  });

  it('expires an out-of-the-money equity option at zero, flagging a close near the strike', () => {
    const spy = 'SPY261204C00600000';
    const [t] = buildTrades([fill(spy, 'BUY', 1, '0.3', '15:00')], { asOf, settlements: { 'SPY|2026-12-04': 599.995 } });
    expect(t.exits[0].price).toBe('0');
    expect(t.flags).toEqual(expect.arrayContaining(['EXPIRED_OTM', 'NEAR_STRIKE']));
    const [far] = buildTrades([fill(spy, 'BUY', 1, '0.3', '15:00')], { asOf, settlements: { 'SPY|2026-12-04': 590 } });
    expect(far.flags).toContain('EXPIRED_OTM');
    expect(far.flags).not.toContain('NEAR_STRIKE');
  });

  it('does not auto-exercise an equity option less than a cent in the money', () => {
    const spy = 'SPY261204C00600000';
    const [t] = buildTrades([fill(spy, 'BUY', 1, '0.3', '15:00')], { asOf, settlements: { 'SPY|2026-12-04': 600.005 } });
    expect(t.exits[0].price).toBe('0');
    expect(t.flags).toContain('EXPIRED_OTM');
  });

  it('keeps unexpired positions open', () => {
    const [t] = buildTrades([fill(LATER, 'BUY', 1, '2', '10:00')], { asOf });
    expect(t.status).toBe('OPEN');
    expect(t.pnl).toBeNull();
  });

  it('subtracts per-contract fees on real fills only', () => {
    const [closed] = buildTrades([fill(CALL, 'BUY', 2, '1', '10:00'), fill(CALL, 'SELL', 2, '1.5', '10:30')], { asOf, feePerContract: '0.65' });
    expect(closed.fees).toBe('2.6');
    expect(closed.pnl).toBe('97.4');
    const [expired] = buildTrades([fill(CALL, 'BUY', 1, '1', '15:00')], { asOf, feePerContract: '0.65' });
    expect(expired.fees).toBe('0.65');
  });

  it('never pairs fills of different accounts', () => {
    const trades = buildTrades([inAccount(fill(CALL, 'BUY', 1, '1', '10:00'), 'a-a'), inAccount(fill(CALL, 'SELL', 1, '2', '10:30'), 'a-b')], { asOf });
    expect(trades).toHaveLength(2);
    expect(trades.map((t) => [t.accountId, t.direction, t.status])).toEqual([
      ['a-a', 'LONG', 'EXPIRED'],
      ['a-b', 'SHORT', 'EXPIRED'],
    ]);
    const open = buildTrades([inAccount(fill(LATER, 'BUY', 1, '2', '10:00'), 'a-a'), inAccount(fill(LATER, 'SELL', 1, '3', '10:30'), 'a-b')], { asOf });
    expect(open.map((t) => t.status)).toEqual(['OPEN', 'OPEN']);
  });

  it('still pairs within one account', () => {
    const [t, ...rest] = buildTrades([inAccount(fill(CALL, 'BUY', 1, '1', '10:00'), 'a-a'), inAccount(fill(CALL, 'SELL', 1, '2', '10:30'), 'a-a')], { asOf });
    expect(rest).toEqual([]);
    expect(t.accountId).toBe('a-a');
    expect(t.status).toBe('CLOSED');
    expect(t.pnl).toBe('100');
  });

  it('treats fills without an account as default and keeps the old trade id', () => {
    const buy = fill(CALL, 'BUY', 1, '1', '10:00');
    const [t] = buildTrades([buy, fill(CALL, 'SELL', 1, '2', '10:30')], { asOf });
    expect(t.accountId).toBe('default');
    expect(t.id).toBe(`${CALL}@${buy.time}#${buy.id}`);
    // the same fill tagged with the default account explicitly gives the same trade
    const [same] = buildTrades([{ ...buy, accountId: 'default' }, fill(CALL, 'SELL', 1, '2', '10:30')], { asOf });
    expect(same.id).toBe(t.id);
  });

  it('can tell the account from a trade id', () => {
    const sample = readFileSync(new URL('./fixtures/webull_sample.csv', import.meta.url), 'utf8');
    for (const acc of ['default', 'a-1b2c3d4e']) {
      const trades = buildTrades(parseWebullCsv(sample, 'b', acc).fills, { asOf });
      expect(trades.length).toBeGreaterThan(0);
      for (const t of trades) expect(accountOfTradeId(t.id)).toBe(acc);
    }
  });
});

describe('judgeTrade', () => {
  const [win] = buildTrades([fill(CALL, 'BUY', 1, '1', '10:00'), fill(CALL, 'SELL', 1, '1.5', '10:30')], { asOf });
  const [loss] = buildTrades([fill(PUT, 'BUY', 1, '2', '10:00'), fill(PUT, 'SELL', 1, '1.5', '10:30')], { asOf });
  const prices = (open: number, close: number, after: number | null = null) => (t: number) =>
    t === win.openedAt ? open : t === win.closedAt ? close : after;

  it('marks a bullish trade right when the underlying rises past the threshold', () => {
    const v = judgeTrade(win, prices(600, 601, 602));
    expect(v.verdict).toBe('RIGHT');
    expect(v.quadrant).toBe('RIGHT_WIN');
    expect(v.movePct).toBeCloseTo(0.1667, 3);
    expect(v.afterExitMovePct).toBeCloseTo(0.1664, 3);
  });

  it('marks a bearish trade wrong when the underlying rises', () => {
    expect(judgeTrade(loss, prices(600, 601)).quadrant).toBe('WRONG_LOSS');
  });

  it('flags right direction but losing money', () => {
    expect(judgeTrade(loss, prices(600, 599)).quadrant).toBe('RIGHT_LOSS');
  });

  it('treats tiny moves as flat', () => {
    expect(judgeTrade(win, prices(600, 600.3)).verdict).toBe('FLAT');
  });

  it('returns NO_DATA without prices', () => {
    expect(judgeTrade(win, () => null).verdict).toBe('NO_DATA');
  });
});

describe('summarize', () => {
  it('aggregates accuracy, quadrants and days', () => {
    const trades = buildTrades(
      [
        fill(CALL, 'BUY', 1, '1', '09:40'),
        fill(CALL, 'SELL', 1, '1.5', '09:50'),
        fill(PUT, 'BUY', 1, '2', '13:00'),
        fill(PUT, 'SELL', 1, '1', '13:10'),
      ],
      { asOf },
    );
    const s = summarize([
      { trade: trades[0], verdict: judgeTrade(trades[0], (t) => (t === trades[0].openedAt ? 600 : 601)) },
      { trade: trades[1], verdict: judgeTrade(trades[1], (t) => (t === trades[1].openedAt ? 600 : 601)) },
    ]);
    expect(s.count).toBe(2);
    expect(s.totalPnl).toBe(-50);
    expect(s.winRate).toBe(0.5);
    expect(s.bias.BULLISH.accuracy).toBe(1);
    expect(s.bias.BEARISH.accuracy).toBe(0);
    expect(s.quadrants.RIGHT_WIN.count).toBe(1);
    expect(s.quadrants.WRONG_LOSS.pnl).toBe(-100);
    expect(s.byDay).toEqual([{ date: '2026-12-04', pnl: -50, count: 2, replayDate: '2026-12-04' }]);
    expect(timeBucket(trades[0].openedAt)).toBe('开盘30分钟');
    expect(timeBucket(trades[1].openedAt)).toBe('午盘');
  });
});

const realPath = new URL('./fixtures/private/webull_options.csv', import.meta.url);
describe.runIf(existsSync(realPath))('real Webull export', () => {
  it('pairs every fill and never goes short unexpectedly', () => {
    const { fills } = parseWebullCsv(readFileSync(realPath, 'utf8'), 'real');
    const trades = buildTrades(fills, { asOf });
    const legs = trades.reduce((s, t) => s + t.entries.length + t.exits.filter((l) => !l.synthetic).length, 0);
    expect(legs).toBeGreaterThanOrEqual(fills.length);
    const s = summarize(trades.map((trade) => ({ trade, verdict: null })));
    console.log(
      `real data: ${fills.length} fills → ${trades.length} trades; ` +
        `${trades.filter((t) => t.status === 'EXPIRED').length} expired, ` +
        `${trades.filter((t) => t.direction === 'SHORT').length} short, ` +
        `${trades.filter((t) => t.status === 'OPEN').length} open; days=${s.byDay.length}`,
    );
  });
});
