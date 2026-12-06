import { alpacaGetJson } from './alpaca';

/** One option minute bar as Alpaca returns it (only the fields we use). */
export interface OptionBar {
  t: string;
  c: number;
}

/** Option symbols per bars request (Alpaca allows up to 100). */
const BATCH = 100;

/** OCC option symbol, e.g. SPXW260828C07300000. `date` is the expiration (YYYY-MM-DD). */
export function occ(root: string, date: string, cp: 'C' | 'P', strike: number): string {
  return `${root}${date.slice(2).replace(/-/g, '')}${cp}${String(Math.round(strike * 1000)).padStart(8, '0')}`;
}

/**
 * 1-minute bars for many option symbols between two instants, keyed by symbol
 * (ascending time). Requests are batched and paged; a symbol's bars can span pages.
 */
export async function fetchOptionBars(symbols: string[], startMs: number, endMs: number): Promise<Map<string, OptionBar[]>> {
  const out = new Map<string, OptionBar[]>();
  for (let i = 0; i < symbols.length; i += BATCH) {
    let pageToken: string | null = null;
    do {
      const params = new URLSearchParams({
        symbols: symbols.slice(i, i + BATCH).join(','),
        timeframe: '1Min',
        start: new Date(startMs).toISOString(),
        end: new Date(endMs).toISOString(),
        limit: '10000',
      });
      if (pageToken) params.set('page_token', pageToken);
      const json = await alpacaGetJson<{ bars: Record<string, OptionBar[]> | null; next_page_token: string | null }>(
        '/v1beta1/options/bars',
        params,
      );
      for (const [sym, bars] of Object.entries(json.bars ?? {})) out.set(sym, [...(out.get(sym) ?? []), ...bars]);
      pageToken = json.next_page_token;
    } while (pageToken);
  }
  return out;
}
