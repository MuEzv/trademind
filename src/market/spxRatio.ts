import { db, type RatioCache } from '../db/db';
import { nyDateTime, nyMinuteOfDay } from '../core/time';
import type { Bar } from './bars';
import { getMinuteBars } from './candles';
import { fetchOptionBars, occ } from './optionBars';
import type { ParityQuote } from './settlement';

/**
 * The free data plan has no SPX index candles, so the SPX chart is SPY scaled
 * by SPX ÷ SPY. That ratio drifts (dividends, fees) and is ~10.02, not 10: a
 * fixed 10 puts SPXW strike lines 15–20 points off. We estimate the day's ratio
 * from 0DTE SPXW options: put-call parity gives SPX ≈ K + C − P each minute,
 * and dividing by the same minute's SPY close gives the ratio.
 */

export interface ParityMinute {
  spyClose: number;
  quotes: ParityQuote[];
}

/** A minute needs at least this many strikes with both a call and a put. */
const MIN_STRIKES = 3;
/** Need at least this many usable minutes for a day's estimate. */
const MIN_MINUTES = 30;

function median(xs: number[]): number {
  const s = [...xs].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

/**
 * Median over minutes of (median over strikes of K + C − P) ÷ SPY close.
 * Medians at both levels keep a stale strike or a bad minute from moving it.
 */
export function ratioFromParity(minutes: ParityMinute[]): { ratio: number; minutes: number } | null {
  const ratios: number[] = [];
  for (const m of minutes) {
    if (m.quotes.length < MIN_STRIKES || !(m.spyClose > 0)) continue;
    ratios.push(median(m.quotes.map((q) => q.strike + q.call - q.put)) / m.spyClose);
  }
  if (ratios.length < MIN_MINUTES) return null;
  return { ratio: median(ratios), minutes: ratios.length };
}

const STEP = 5;
/** Strikes sampled on each side of the money, in points. */
const SPAN = 100;
/** Alpaca's free plan cannot query the most recent 15 minutes. */
const RECENT_LIMIT_MS = 16 * 60_000;

/**
 * Estimate one day's SPX ÷ SPY ratio from 0DTE SPXW option bars (regular session).
 * Pass the day's SPY minute bars if already loaded, to skip fetching them again.
 */
export async function fetchSpxSpyRatio(date: string, spyBars?: Bar[]): Promise<{ ratio: number; minutes: number } | null> {
  const spy = (spyBars ?? (await getMinuteBars('SPY', date))).filter((b) => {
    const m = nyMinuteOfDay(b.time * 1000);
    return m >= 570 && m < 960;
  });
  if (spy.length < MIN_MINUTES) return null;

  const centre = Math.round((median(spy.map((b) => b.close)) * 10) / STEP) * STEP;
  const strikes: number[] = [];
  for (let k = centre - SPAN; k <= centre + SPAN; k += STEP) strikes.push(k);

  const start = nyDateTime(date, 9, 30);
  const end = Math.min(nyDateTime(date, 16, 0), Date.now() - RECENT_LIMIT_MS);
  if (end <= start) return null;
  const bars = await fetchOptionBars(
    strikes.flatMap((k) => [occ('SPXW', date, 'C', k), occ('SPXW', date, 'P', k)]),
    start,
    end,
  );

  // Close per symbol per minute (epoch seconds), so calls, puts and SPY line up by bar time.
  const closeAt = new Map<string, Map<number, number>>();
  for (const [sym, list] of bars) closeAt.set(sym, new Map(list.map((b) => [Math.floor(Date.parse(b.t) / 1000), b.c])));

  const minutes: ParityMinute[] = spy.map((b) => {
    const quotes: ParityQuote[] = [];
    for (const k of strikes) {
      const call = closeAt.get(occ('SPXW', date, 'C', k))?.get(b.time);
      const put = closeAt.get(occ('SPXW', date, 'P', k))?.get(b.time);
      if (call !== undefined && put !== undefined) quotes.push({ strike: k, call, put });
    }
    return { spyClose: b.close, quotes };
  });
  return ratioFromParity(minutes);
}

/**
 * The day's SPX ÷ SPY ratio: the cached or freshly estimated value, else the
 * fallback from Settings. Never throws, so a missing key or a network error
 * only costs accuracy, not the chart.
 */
export async function getSpxSpyRatio(
  date: string,
  fallback: number,
  spyBars?: Bar[],
): Promise<{ ratio: number; estimated: boolean }> {
  const key = `SPX|${date}`;
  let cached: RatioCache | undefined;
  try {
    cached = await db.ratios.get(key);
    let row = cached;
    if (!row?.complete) {
      const est = await fetchSpxSpyRatio(date, spyBars);
      // Same rule as candles: a day's data is final a little after 20:00 ET. Past days are
      // cached for good even when the estimate failed, so they are not fetched again.
      const complete = Date.now() > nyDateTime(date, 20, 0) + 20 * 60_000;
      row = { key, ratio: est?.ratio ?? null, minutes: est?.minutes ?? 0, fetchedAt: Date.now(), complete };
      await db.ratios.put(row);
    }
    return row.ratio !== null ? { ratio: row.ratio, estimated: true } : { ratio: fallback, estimated: false };
  } catch (e) {
    // Today's refetch failed: an earlier estimate from today is still better than the fallback.
    if (cached?.ratio != null) return { ratio: cached.ratio, estimated: true };
    console.warn('SPX/SPY ratio estimate failed; using the fallback ratio:', e);
    return { ratio: fallback, estimated: false };
  }
}
