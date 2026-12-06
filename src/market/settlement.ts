import { db } from '../db/db';
import { nyDateTime, nyMinuteOfDay } from '../core/time';
import { alpacaGetJson } from './alpaca';
import type { Bar } from './bars';
import { getMinuteBars } from './candles';

/**
 * Index options (SPXW etc.) are cash-settled at the official close, which the
 * free data plan does not provide. We estimate it from put-call parity on the
 * last minute of option trading: for a same-day expiry, call − put ≈ S − K.
 */

export interface ParityQuote {
  strike: number;
  call: number;
  put: number;
}

/** Need at least this many strikes for an estimate. */
const MIN_SAMPLES = 3;

/** Median of K + C − P over the given strikes, or null if there are too few. */
export function impliedCloseFromParity(quotes: ParityQuote[]): { price: number; samples: number } | null {
  if (quotes.length < MIN_SAMPLES) return null;
  const est = quotes.map((q) => q.strike + q.call - q.put).sort((a, b) => a - b);
  const mid = Math.floor(est.length / 2);
  const median = est.length % 2 ? est[mid] : (est[mid - 1] + est[mid]) / 2;
  return { price: Math.round(median * 100) / 100, samples: est.length };
}

const STRIKE_STEP: Record<string, number> = { SPX: 5, XSP: 1, NDX: 10, RUT: 5 };
/** Strikes on each side of the centre to sample. */
const SPAN = 20;
/** Option symbols per bars request (Alpaca allows up to 100). */
const BATCH = 100;

function occ(root: string, date: string, cp: 'C' | 'P', strike: number): string {
  return `${root}${date.slice(2).replace(/-/g, '')}${cp}${String(Math.round(strike * 1000)).padStart(8, '0')}`;
}

interface OptionBar {
  t: string;
  c: number;
}

/**
 * Estimate one day's settlement for an index from its option prices in the
 * final two minutes before 16:00 ET. `strikes` are strikes traded that day,
 * used to centre the sample around the money.
 */
export async function fetchSettlementEstimate(
  underlying: string,
  root: string,
  date: string,
  strikes: number[],
): Promise<{ price: number; samples: number } | null> {
  const step = STRIKE_STEP[underlying] ?? 5;
  const sorted = [...strikes].sort((a, b) => a - b);
  const centre = Math.round(sorted[Math.floor(sorted.length / 2)] / step) * step;
  const grid: number[] = [];
  for (let i = -SPAN; i <= SPAN; i++) grid.push(centre + i * step);

  const symbols = grid.flatMap((k) => [occ(root, date, 'C', k), occ(root, date, 'P', k)]);
  const closeAt = nyDateTime(date, 16, 0);
  const lastBars = new Map<string, OptionBar>();
  for (let i = 0; i < symbols.length; i += BATCH) {
    let pageToken: string | null = null;
    do {
      const params = new URLSearchParams({
        symbols: symbols.slice(i, i + BATCH).join(','),
        timeframe: '1Min',
        start: new Date(nyDateTime(date, 15, 50)).toISOString(),
        end: new Date(closeAt).toISOString(),
        limit: '10000',
      });
      if (pageToken) params.set('page_token', pageToken);
      const json = await alpacaGetJson<{ bars: Record<string, OptionBar[]> | null; next_page_token: string | null }>(
        '/v1beta1/options/bars',
        params,
      );
      for (const [sym, bars] of Object.entries(json.bars ?? {})) {
        const last = bars[bars.length - 1];
        if (last) lastBars.set(sym, last);
      }
      pageToken = json.next_page_token;
    } while (pageToken);
  }

  // Only use strikes whose call and put both traded in the last two minutes.
  const fresh = (b?: OptionBar) => b !== undefined && Date.parse(b.t) >= closeAt - 2 * 60_000;
  const quotes: ParityQuote[] = [];
  for (const k of grid) {
    const c = lastBars.get(occ(root, date, 'C', k));
    const p = lastBars.get(occ(root, date, 'P', k));
    if (fresh(c) && fresh(p)) quotes.push({ strike: k, call: c!.c, put: p!.c });
  }
  return impliedCloseFromParity(quotes);
}

/**
 * Regular-session close from one day's 1-minute bars: the close of the last bar
 * before 16:00 ET. Null unless that bar is within the final five minutes.
 */
export function regularClose(bars: Bar[]): number | null {
  let last: Bar | null = null;
  for (const b of bars) if (nyMinuteOfDay(b.time * 1000) < 960) last = b;
  if (!last || nyMinuteOfDay(last.time * 1000) < 955) return null;
  return last.close;
}

/** Cached settlement estimates keyed `${underlying}|${date}`. */
export async function loadSettlements(): Promise<Record<string, number>> {
  const rows = await db.settlements.toArray();
  const out: Record<string, number> = {};
  for (const r of rows) if (r.price !== null) out[r.key] = r.price;
  return out;
}

export interface SettlementNeed {
  /** `cash`: estimate an index settlement; `close`: an equity / ETF regular-session close */
  kind: 'cash' | 'close';
  key: string;
  underlying: string;
  root: string;
  date: string;
  strikes: number[];
}

/**
 * Estimate and cache every needed settlement not yet cached. Past days never
 * change, so a failed estimate (no data) is cached too and not retried.
 */
export async function ensureSettlements(needs: SettlementNeed[]): Promise<boolean> {
  let changed = false;
  for (const n of needs) {
    if (await db.settlements.get(n.key)) continue;
    const est =
      n.kind === 'cash'
        ? await fetchSettlementEstimate(n.underlying, n.root, n.date, n.strikes)
        : closeEstimate(regularClose(await getMinuteBars(n.underlying, n.date)));
    await db.settlements.put({ key: n.key, price: est?.price ?? null, samples: est?.samples ?? 0, fetchedAt: Date.now() });
    changed = true;
  }
  return changed;
}

function closeEstimate(close: number | null): { price: number; samples: number } | null {
  return close === null ? null : { price: close, samples: 1 };
}
