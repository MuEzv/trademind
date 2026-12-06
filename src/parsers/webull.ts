import Papa from 'papaparse';
import Decimal from 'decimal.js';
import type { OptionFill, ParseIssue, ParseResult, Side } from '../core/types';
import { toNyIso, wallTimeToUtc } from '../core/time';
import { DEFAULT_ACCOUNT_ID, fillId } from '../core/account';
import { parseOccSymbol } from './occ';
import { tr } from '../i18n';

export const WEBULL_PARSER_VERSION = 1;

/** Column aliases: Chinese-UI export first, English-UI export second. */
const COLUMNS = {
  symbol: ['代码', 'Symbol'],
  side: ['方向', 'Side'],
  status: ['状态', 'Status'],
  filled: ['已成交', 'Filled'],
  total: ['总数量', 'Total Qty'],
  avgPrice: ['成交均价', 'Avg Price'],
  filledTime: ['成交时间', 'Filled Time'],
} as const;

type ColumnKey = keyof typeof COLUMNS;

function indexColumns(header: string[]): Record<ColumnKey, number> | null {
  const norm = header.map((h) => h.trim());
  const out = {} as Record<ColumnKey, number>;
  for (const key of Object.keys(COLUMNS) as ColumnKey[]) {
    const idx = norm.findIndex((h) => (COLUMNS[key] as readonly string[]).includes(h));
    if (idx < 0) return null;
    out[key] = idx;
  }
  return out;
}

/** True when the header looks like a Webull order-history export. */
export function isWebullExport(text: string): boolean {
  const firstLine = stripBom(text).split(/\r?\n/, 1)[0] ?? '';
  const header = Papa.parse<string[]>(firstLine).data[0] ?? [];
  return indexColumns(header) !== null;
}

function stripBom(text: string): string {
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}

function parseSide(raw: string): Side | null {
  const s = raw.trim().toLowerCase();
  if (s === '买入' || s === 'buy') return 'BUY';
  if (s === '卖出' || s === 'sell' || s === 'sell short' || s === '卖空') return 'SELL';
  return null;
}

const TIME_RE = /^(\d{4})[/-](\d{1,2})[/-](\d{1,2})\s+(\d{1,2}):(\d{2})(?::(\d{2}))?\s*([A-Za-z]{2,4})?$/;

export function parseWebullTime(raw: string): number | null {
  const m = raw.trim().match(TIME_RE);
  if (!m) return null;
  const [, y, mo, d, h, mi, s, tz] = m;
  return wallTimeToUtc(+y, +mo, +d, +h, +mi, +(s ?? 0), tz);
}

function parseDecimal(raw: string): Decimal | null {
  const cleaned = raw.trim().replace(/^@/, '').replace(/,/g, '');
  if (!cleaned || !/^-?\d+(\.\d+)?$/.test(cleaned)) return null;
  return new Decimal(cleaned);
}

/**
 * Parse a Webull options order-history CSV. Webull exports one row per order
 * (partial fills merged into 已成交 / 成交均价), so each order with a filled
 * quantity > 0 becomes one OptionFill. The export has no account column, so the caller
 * says which account the file belongs to; the fingerprint stays account-free so the same
 * file imported into two accounts can be detected.
 */
export function parseWebullCsv(text: string, batchId: string, accountId: string = DEFAULT_ACCOUNT_ID): ParseResult {
  const parsed = Papa.parse<string[]>(stripBom(text), { skipEmptyLines: 'greedy' });
  const [header = [], ...rows] = parsed.data;
  const result: ParseResult = {
    broker: 'WEBULL',
    rowCount: rows.length,
    fills: [],
    skipped: [],
    errors: [],
    rawRows: [],
    header,
  };
  const col = indexColumns(header);
  if (!col) {
    result.errors.push({ row: 0, reason: tr().parse.noHeader });
    return result;
  }

  const occurrences = new Map<string, number>();
  rows.forEach((cells, i) => {
    const row = i + 1;
    result.rawRows.push({ row, cells });
    const issue = (list: ParseIssue[], reason: string) => list.push({ row, reason });

    const filled = Number((cells[col.filled] ?? '').trim() || '0');
    if (!Number.isFinite(filled)) return issue(result.errors, tr().parse.badFilled);
    if (filled <= 0) return issue(result.skipped, tr().parse.unfilled((cells[col.status] ?? '').trim()));
    if (!Number.isInteger(filled)) return issue(result.errors, tr().parse.fractional);

    const contract = parseOccSymbol(cells[col.symbol] ?? '');
    if (!contract) return issue(result.skipped, tr().parse.notOption);

    const side = parseSide(cells[col.side] ?? '');
    if (!side) return issue(result.errors, tr().parse.badSide(cells[col.side] ?? ''));

    const price = parseDecimal(cells[col.avgPrice] ?? '');
    if (!price || price.isNegative()) return issue(result.errors, tr().parse.badPrice);

    const time = parseWebullTime(cells[col.filledTime] ?? '');
    if (time === null) return issue(result.errors, tr().parse.badTime);

    const fingerprint = [contract.symbol, side, filled, price.toString(), time].join('|');
    const occurrence = (occurrences.get(fingerprint) ?? 0) + 1;
    occurrences.set(fingerprint, occurrence);

    const fill: OptionFill = {
      id: fillId(accountId, fingerprint, occurrence),
      batchId,
      accountId,
      sourceRow: row,
      contract,
      side,
      quantity: filled,
      price: price.toString(),
      executedAt: toNyIso(time),
      time,
      fingerprint,
      occurrence,
    };
    result.fills.push(fill);
  });
  return result;
}
