import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fetchOptionBars, occ, type OptionBar } from '../src/market/optionBars';
import { fetchSettlementEstimate } from '../src/market/settlement';

/** Stub fetch with Alpaca option-bar pages, chained by next_page_token. Returns the requested URLs. */
function stubPages(pages: Record<string, OptionBar[]>[]): URL[] {
  const urls: URL[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string) => {
      const url = new URL(input, 'http://localhost');
      urls.push(url);
      const i = Number(url.searchParams.get('page_token') ?? 0);
      const next = i + 1 < pages.length ? String(i + 1) : null;
      return new Response(JSON.stringify({ bars: pages[i], next_page_token: next }));
    }),
  );
  return urls;
}

afterEach(() => vi.unstubAllGlobals());

const C7000 = occ('SPXW', '2026-08-28', 'C', 7000);
const P7000 = occ('SPXW', '2026-08-28', 'P', 7000);

describe('fetchOptionBars', () => {
  it('builds OCC symbols', () => {
    expect(C7000).toBe('SPXW260828C07000000');
  });

  it('merges a symbol split across pages in ascending order', async () => {
    const urls = stubPages([
      { [C7000]: [{ t: '2026-08-28T13:30:00Z', c: 5 }, { t: '2026-08-28T13:31:00Z', c: 6 }] },
      { [C7000]: [{ t: '2026-08-28T13:32:00Z', c: 7 }], [P7000]: [{ t: '2026-08-28T13:30:00Z', c: 4 }] },
    ]);
    const bars = await fetchOptionBars([C7000, P7000], 0, 1);
    expect(bars.get(C7000)?.map((b) => b.c)).toEqual([5, 6, 7]);
    expect(bars.get(P7000)?.map((b) => b.c)).toEqual([4]);
    expect(urls).toHaveLength(2);
    expect(urls[1].searchParams.get('page_token')).toBe('1');
  });
});

describe('fetchSettlementEstimate', () => {
  it('uses the last bar near 16:00 ET even when it is on the second page', async () => {
    const quote = (t: string, spx: number) =>
      Object.fromEntries(
        [6995, 7000, 7005].flatMap((k) => [
          [occ('SPXW', '2026-08-28', 'C', k), [{ t, c: Math.max(spx - k, 0) + 1 }]],
          [occ('SPXW', '2026-08-28', 'P', k), [{ t, c: Math.max(k - spx, 0) + 1 }]],
        ]),
      );
    // 15:55 ET on page 1 (stale, implies 7100); 15:59 ET on page 2 (implies 7002).
    stubPages([quote('2026-08-28T19:55:00Z', 7100), quote('2026-08-28T19:59:00Z', 7002)]);
    expect(await fetchSettlementEstimate('SPX', 'SPXW', '2026-08-28', [7000])).toEqual({ price: 7002, samples: 3 });
  });
});
