import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { nyDateTime } from '../src/core/time';
import type { OptionFill, Side } from '../src/core/types';
import { db, DEFAULT_SETTINGS } from '../src/db/db';
import { buildTrades } from '../src/engine/pairing';
import type { Bar } from '../src/market/bars';
import { evaluateCached } from '../src/market/evaluate';
import { parseOccSymbol } from '../src/parsers/occ';

function fill(side: Side, price: string, date: string, hhmm: string): OptionFill {
  const [h, m] = hhmm.split(':').map(Number);
  return {
    id: `${side}|${date}|${hhmm}`,
    batchId: 't',
    sourceRow: 1,
    contract: parseOccSymbol('SPY261218C00600000')!,
    side,
    quantity: 1,
    price,
    executedAt: '',
    time: nyDateTime(date, h, m),
    fingerprint: '',
    occurrence: 1,
  };
}

/** A rising 1-minute session from 09:30 to 16:00. */
function session(date: string): Bar[] {
  const bars: Bar[] = [];
  for (let i = 0; i < 390; i++) {
    const time = Math.floor((nyDateTime(date, 9, 30) + i * 60_000) / 1000);
    const p = 600 + i * 0.05;
    bars.push({ time, open: p, high: p, low: p, close: p, volume: 100 });
  }
  return bars;
}

const trades = buildTrades(
  [
    fill('BUY', '1', '2026-12-01', '10:00'),
    fill('SELL', '2', '2026-12-01', '11:00'),
    fill('BUY', '1', '2026-12-02', '10:00'),
    fill('SELL', '2', '2026-12-02', '11:00'),
    fill('BUY', '1', '2026-12-03', '10:00'),
    fill('SELL', '2', '2026-12-03', '11:00'),
  ],
  { asOf: nyDateTime('2026-12-20', 12, 0) },
);

describe('evaluateCached', () => {
  beforeEach(async () => {
    await db.candles.clear();
    const put = (date: string, complete: boolean) =>
      db.candles.put({ key: `SPY|${date}`, symbol: 'SPY', date, bars: session(date), fetchedAt: 0, complete });
    await put('2026-12-01', true);
    await put('2026-12-02', false); // still being fetched during that day: not trusted
  });

  it('judges trades whose day is fully cached, without fetching', async () => {
    const m = await evaluateCached(trades, DEFAULT_SETTINGS);
    expect([...m.keys()]).toEqual([trades[0].id]);
    expect(m.get(trades[0].id)?.verdict).toBe('RIGHT');
  });

  it('returns nothing when no day is cached', async () => {
    await db.candles.clear();
    expect((await evaluateCached(trades, DEFAULT_SETTINGS)).size).toBe(0);
  });
});
