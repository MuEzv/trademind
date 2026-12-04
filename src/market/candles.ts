import { db } from '../db/db';
import { nyDateTime } from '../core/time';
import type { Bar } from './bars';
import { fetchAlpacaMinuteBars } from './alpaca';

/**
 * 1-minute bars for a symbol on a New York date, cached in IndexedDB.
 * Past trading days are cached permanently; the current day is refetched.
 */
export async function getMinuteBars(symbol: string, date: string): Promise<Bar[]> {
  const key = `${symbol}|${date}`;
  const cached = await db.candles.get(key);
  if (cached?.complete) return cached.bars;

  const bars = await fetchAlpacaMinuteBars(symbol, date);
  const complete = Date.now() > nyDateTime(date, 20, 0) + 20 * 60_000;
  await db.candles.put({ key, symbol, date, bars, fetchedAt: Date.now(), complete });
  return bars;
}
