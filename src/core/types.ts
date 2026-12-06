export type OptionType = 'CALL' | 'PUT';
export type Side = 'BUY' | 'SELL';
export type Direction = 'LONG' | 'SHORT';
export type Bias = 'BULLISH' | 'BEARISH';

export interface OptionContract {
  /** Raw OCC-style symbol as exported, e.g. SPXW261204C07305000 */
  symbol: string;
  /** Option root, e.g. SPXW */
  root: string;
  /** Underlying the option settles on, e.g. SPX for SPXW */
  underlying: string;
  /** YYYY-MM-DD */
  expiration: string;
  optionType: OptionType;
  /** Decimal string, e.g. "7305" */
  strike: string;
  multiplier: number;
}

export interface OptionFill {
  /** Stable id used for de-duplication, built only by fillId() in core/account.ts */
  id: string;
  batchId: string;
  /** Owning account. Always set after the v6 migration; optional for old backups and tests. */
  accountId?: string;
  sourceRow: number;
  contract: OptionContract;
  side: Side;
  quantity: number;
  /** Decimal string, per-share option price */
  price: string;
  /** ISO-8601 with offset */
  executedAt: string;
  /** Epoch milliseconds of executedAt */
  time: number;
  fingerprint: string;
  occurrence: number;
}

export interface ParseIssue {
  row: number;
  reason: string;
}

export interface ParseResult {
  broker: 'WEBULL';
  rowCount: number;
  fills: OptionFill[];
  skipped: ParseIssue[];
  errors: ParseIssue[];
  /** Raw cells by source row (1-based data rows), kept locally for re-parsing */
  rawRows: { row: number; cells: string[] }[];
  header: string[];
}
