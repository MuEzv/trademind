import Dexie, { type Table } from 'dexie';
import type { OptionFill } from '../core/types';
import type { Bar } from '../market/bars';

export interface ImportBatch {
  id: string;
  broker: 'WEBULL';
  fileName: string;
  parserVersion: number;
  rowCount: number;
  fillCount: number;
  newFillCount: number;
  duplicateCount: number;
  skippedCount: number;
  errorCount: number;
  firstTime: number | null;
  lastTime: number | null;
  createdAt: number;
}

export interface RawRow {
  id?: number;
  batchId: string;
  row: number;
  cells: string[];
}

export interface CandleCache {
  /** `${symbol}|${YYYY-MM-DD}` */
  key: string;
  symbol: string;
  date: string;
  bars: Bar[];
  fetchedAt: number;
  /** True once the trading day is over, so the cache never needs refreshing */
  complete: boolean;
}

export interface SettlementCache {
  /** `${underlying}|${YYYY-MM-DD}` */
  key: string;
  /** Estimated settlement price, or null when it could not be estimated */
  price: number | null;
  /** Strikes used in the estimate */
  samples: number;
  fetchedAt: number;
}

export interface RatioCache {
  /** `SPX|${YYYY-MM-DD}` */
  key: string;
  /** Estimated SPX ÷ SPY for the day, or null when it could not be estimated */
  ratio: number | null;
  /** Minutes the estimate is the median of */
  minutes: number;
  fetchedAt: number;
  /** True once the trading day is over, so the cache never needs refreshing */
  complete: boolean;
}

/** The trader's own note on one trade (P2). Keyed by the trade id from pairing. */
export interface TradeNote {
  tradeId: string;
  note: string;
  tags: string[];
  updatedAt: number;
}

export interface Settings {
  thresholdPct: number;
  afterExitMinutes: number;
  feePerContract: string;
  defaultInterval: 1 | 5;
  showExtendedHours: boolean;
  /** SPX ÷ SPY, used to draw SPXW strikes on the SPY proxy chart */
  spxSpyRatio: number;
  /** Replay chart overlays (reference only) */
  showVwap: boolean;
  showEma: boolean;
  /** Summary page: count daily P&L by open date, or by close date like the Webull app */
  dayBy: 'open' | 'close';
}

export const DEFAULT_SETTINGS: Settings = {
  thresholdPct: 0.1,
  afterExitMinutes: 30,
  feePerContract: '0',
  defaultInterval: 1,
  showExtendedHours: false,
  spxSpyRatio: 10,
  showVwap: false,
  showEma: false,
  dayBy: 'open',
};

class TradeMindDb extends Dexie {
  batches!: Table<ImportBatch, string>;
  rawRows!: Table<RawRow, number>;
  fills!: Table<OptionFill, string>;
  candles!: Table<CandleCache, string>;
  settings!: Table<{ key: string; value: Settings }, string>;
  /** API credentials. Kept out of JSON backups on purpose. */
  secrets!: Table<{ key: string; value: string }, string>;
  /** Estimated index settlement prices for cash-settled expirations. Derived data. */
  settlements!: Table<SettlementCache, string>;
  /** Trader's notes and emotion tags, one row per trade. Included in backups. */
  notes!: Table<TradeNote, string>;
  /** Daily SPX ÷ SPY ratios estimated from SPXW options. Derived data, kept out of backups. */
  ratios!: Table<RatioCache, string>;

  constructor() {
    super('trademind');
    this.version(1).stores({
      batches: 'id, createdAt',
      rawRows: '++id, batchId',
      fills: 'id, batchId, time',
      candles: 'key, symbol, date',
      settings: 'key',
    });
    this.version(2).stores({ secrets: 'key' });
    this.version(3).stores({ settlements: 'key' });
    this.version(4).stores({ notes: 'tradeId, updatedAt' });
    this.version(5).stores({ ratios: 'key' });
  }
}

export const db = new TradeMindDb();

export async function loadSettings(): Promise<Settings> {
  const row = await db.settings.get('settings');
  return { ...DEFAULT_SETTINGS, ...row?.value };
}

export async function saveSettings(value: Settings): Promise<void> {
  await db.settings.put({ key: 'settings', value });
}
