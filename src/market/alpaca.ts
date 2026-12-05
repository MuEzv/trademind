import type { Bar } from './bars';
import { nyDateTime } from '../core/time';
import { getAlpacaCredentials, type AlpacaCredentials } from './credentials';
import { tr } from '../i18n';

export class MarketDataError extends Error {
  constructor(
    public kind: 'AUTH' | 'RATE_LIMIT' | 'HTTP' | 'NETWORK',
    message: string,
  ) {
    super(message);
  }
}

interface AlpacaBar {
  t: string;
  o: number;
  h: number;
  l: number;
  c: number;
  v: number;
}

/** Alpaca's free plan cannot query the most recent 15 minutes of SIP data. */
const RECENT_LIMIT_MS = 16 * 60_000;

/**
 * GET a JSON resource from Alpaca's market data API through the local /alpaca
 * dev proxy. Keys entered in Settings are sent as headers; without them the
 * proxy falls back to ALPACA_KEY_ID / ALPACA_SECRET_KEY from the env file.
 */
export async function alpacaGetJson<T>(path: string, params: URLSearchParams, credentials?: AlpacaCredentials | null): Promise<T> {
  const creds = credentials === undefined ? await getAlpacaCredentials() : credentials;
  const headers: HeadersInit = creds
    ? { 'APCA-API-KEY-ID': creds.keyId, 'APCA-API-SECRET-KEY': creds.secretKey }
    : {};
  let res: Response;
  try {
    res = await fetch(`/alpaca${path}?${params}`, { headers });
  } catch (e) {
    throw new MarketDataError('NETWORK', tr().errors.network((e as Error).message));
  }
  if (res.status === 401 || res.status === 403) {
    throw new MarketDataError('AUTH', tr().errors.auth);
  }
  if (res.status === 429) throw new MarketDataError('RATE_LIMIT', tr().errors.rateLimit);
  if (!res.ok) throw new MarketDataError('HTTP', tr().errors.http(res.status));
  return (await res.json()) as T;
}

/**
 * Fetch 1-minute SIP bars for one New York trading day (04:00–20:00 ET)
 * through the local /alpaca dev proxy, which adds the API keys.
 */
export async function fetchAlpacaMinuteBars(
  symbol: string,
  date: string,
  credentials?: AlpacaCredentials | null,
): Promise<Bar[]> {
  const start = nyDateTime(date, 4, 0);
  const end = Math.min(nyDateTime(date, 20, 0), Date.now() - RECENT_LIMIT_MS);
  if (end <= start) return [];

  const bars: Bar[] = [];
  let pageToken: string | null = null;
  do {
    const params = new URLSearchParams({
      timeframe: '1Min',
      start: new Date(start).toISOString(),
      end: new Date(end).toISOString(),
      feed: 'sip',
      adjustment: 'raw',
      limit: '10000',
      sort: 'asc',
    });
    if (pageToken) params.set('page_token', pageToken);

    const json = await alpacaGetJson<{ bars: AlpacaBar[] | null; next_page_token: string | null }>(
      `/v2/stocks/${encodeURIComponent(symbol)}/bars`,
      params,
      credentials,
    );
    for (const b of json.bars ?? []) {
      bars.push({ time: Math.floor(Date.parse(b.t) / 1000), open: b.o, high: b.h, low: b.l, close: b.c, volume: b.v });
    }
    pageToken = json.next_page_token;
  } while (pageToken);
  return bars;
}
