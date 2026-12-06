import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { db } from '../src/db/db';
import type { Bar } from '../src/market/bars';
import { occ } from '../src/market/optionBars';
import { fetchSpxSpyRatio, getSpxSpyRatio, ratioFromParity, type ParityMinute } from '../src/market/spxRatio';

/** A minute where every strike implies `spx` exactly. */
function minute(spx: number, spyClose: number, strikes = [6990, 6995, 7000, 7005, 7010]): ParityMinute {
  return {
    spyClose,
    quotes: strikes.map((k) => ({ strike: k, call: Math.max(spx - k, 0) + 2, put: Math.max(k - spx, 0) + 2 })),
  };
}

const many = (n: number, f: (i: number) => ParityMinute) => Array.from({ length: n }, (_, i) => f(i));

describe('ratioFromParity', () => {
  it('takes the median of strike + call − put across strikes', () => {
    const m: ParityMinute = {
      spyClose: 700,
      quotes: [
        { strike: 7000, call: 12, put: 2 }, // 7010
        { strike: 7005, call: 9, put: 4 }, // 7010
        { strike: 7010, call: 5, put: 6 }, // 7009
        { strike: 7015, call: 3, put: 8 }, // 7010
      ],
    };
    // median of 7009, 7010, 7010, 7010 = 7010 → ratio 10.0142857…
    expect(ratioFromParity(many(30, () => m))?.ratio).toBeCloseTo(7010 / 700, 10);
  });

  it('takes the median across minutes', () => {
    const mins = [...many(20, () => minute(7014, 700)), ...many(11, () => minute(7021, 700)), minute(7200, 700)];
    const r = ratioFromParity(mins);
    expect(r?.minutes).toBe(32);
    expect(r?.ratio).toBeCloseTo(7014 / 700, 10);
  });

  it('ignores minutes with fewer than three strikes', () => {
    const mins = [...many(30, () => minute(7014, 700)), ...many(40, () => minute(7300, 700, [7000, 7005]))];
    expect(ratioFromParity(mins)).toEqual({ ratio: expect.closeTo(7014 / 700, 10), minutes: 30 });
  });

  it('returns null with fewer than 30 usable minutes', () => {
    expect(ratioFromParity(many(29, () => minute(7014, 700)))).toBeNull();
    expect(ratioFromParity([])).toBeNull();
  });

  it('is not moved by one stale strike', () => {
    const m = minute(7014, 700);
    m.quotes[4] = { strike: 7010, call: 0.05, put: 30 }; // 6980.05, far off
    expect(ratioFromParity(many(30, () => m))?.ratio).toBeCloseTo(7014 / 700, 10);
  });
});

describe('getSpxSpyRatio', () => {
  beforeEach(() => db.ratios.clear());

  it('uses a cached estimate for a finished day', async () => {
    await db.ratios.put({ key: 'SPX|2026-08-28', ratio: 10.0231, minutes: 390, fetchedAt: 0, complete: true });
    expect(await getSpxSpyRatio('2026-08-28', 10)).toEqual({ ratio: 10.0231, estimated: true });
  });

  it('falls back when the day could not be estimated', async () => {
    await db.ratios.put({ key: 'SPX|2026-08-28', ratio: null, minutes: 0, fetchedAt: 0, complete: true });
    expect(await getSpxSpyRatio('2026-08-28', 10.01)).toEqual({ ratio: 10.01, estimated: false });
  });

  it('falls back without caching when the data cannot be fetched', async () => {
    // No dev proxy in tests: the request fails like a network error.
    expect(await getSpxSpyRatio('2026-08-27', 10)).toEqual({ ratio: 10, estimated: false });
    expect(await db.ratios.get('SPX|2026-08-27')).toBeUndefined();
  });
});

describe('fetchSpxSpyRatio', () => {
  afterEach(() => vi.unstubAllGlobals());

  const DATE = '2026-08-28';
  const OPEN = Date.parse('2026-08-28T13:30:00Z') / 1000; // 09:30 EDT
  /** 60 regular-session SPY minutes at 700, plus a pre-market bar that must be ignored. */
  const spy: Bar[] = [
    { time: OPEN - 3600, open: 1, high: 1, low: 1, close: 1, volume: 1 },
    ...Array.from({ length: 60 }, (_, i) => ({ time: OPEN + i * 60, open: 700, high: 700, low: 700, close: 700, volume: 100 })),
  ];

  /** Stub option bars implying SPX 7014 for the given minute offsets, one response page. */
  function stubOptions(minutes: number[], shiftSec = 0) {
    const bars: Record<string, { t: string; c: number }[]> = {};
    for (const k of [6995, 7000, 7005, 7010]) {
      const at = (i: number) => new Date((OPEN + i * 60 + shiftSec) * 1000).toISOString();
      bars[occ('SPXW', DATE, 'C', k)] = minutes.map((i) => ({ t: at(i), c: Math.max(7014 - k, 0) + 2 }));
      bars[occ('SPXW', DATE, 'P', k)] = minutes.map((i) => ({ t: at(i), c: Math.max(k - 7014, 0) + 2 }));
    }
    const fetch = vi.fn(async (_url: string) => new Response(JSON.stringify({ bars, next_page_token: null })));
    vi.stubGlobal('fetch', fetch);
    return fetch;
  }

  const range = (from: number, to: number) => Array.from({ length: to - from }, (_, i) => from + i);

  it('aligns option bars with SPY bars by bar time and skips SPY fetching when bars are given', async () => {
    const fetch = stubOptions(range(0, 40));
    const r = await fetchSpxSpyRatio(DATE, spy);
    expect(r?.minutes).toBe(40);
    expect(r?.ratio).toBeCloseTo(7014 / 700, 10);
    expect(fetch).toHaveBeenCalledTimes(1); // options only
    // Centre strike from SPY 700 → 7000; the grid spans ±100.
    const symbols = new URL(fetch.mock.calls[0][0], 'http://x').searchParams.get('symbols')!.split(',');
    expect(symbols).toContain(occ('SPXW', DATE, 'C', 6900));
    expect(symbols).toContain(occ('SPXW', DATE, 'P', 7100));
    expect(symbols).toHaveLength(82);
  });

  it('ignores option bars whose time does not match a SPY bar', async () => {
    stubOptions(range(0, 60), 30);
    expect(await fetchSpxSpyRatio(DATE, spy)).toBeNull();
  });

  it('returns null with fewer than 30 aligned minutes', async () => {
    stubOptions(range(0, 29));
    expect(await fetchSpxSpyRatio(DATE, spy)).toBeNull();
  });

  it('keeps an earlier same-day estimate when the refetch fails', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('offline'); }));
    // An incomplete row (fetched while that day was still trading) is refetched; the fetch fails.
    await db.ratios.put({ key: 'SPX|2026-08-26', ratio: 10.02, minutes: 100, fetchedAt: 0, complete: false });
    expect(await getSpxSpyRatio('2026-08-26', 10)).toEqual({ ratio: 10.02, estimated: true });
  });
});
