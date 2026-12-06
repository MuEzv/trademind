import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { ALL_ACCOUNTS, DEFAULT_ACCOUNT_ID, filterAfterDelete, filterByAccount, knownAccount, resolveAccountFilter } from '../src/core/account';
import { nyDateTime } from '../src/core/time';
import { parseWebullCsv } from '../src/parsers/webull';
import { buildTrades } from '../src/engine/pairing';
import { summarize, summarizeByAccount, UNKNOWN_ACCOUNT } from '../src/engine/stats';

const sample = readFileSync(new URL('./fixtures/webull_sample.csv', import.meta.url), 'utf8');
const asOf = nyDateTime('2026-12-31', 20, 0);

describe('resolveAccountFilter', () => {
  const ids = [DEFAULT_ACCOUNT_ID, 'a-1'];

  it('keeps a filter that names an existing account', () => {
    expect(resolveAccountFilter('a-1', ids)).toBe('a-1');
    expect(resolveAccountFilter(DEFAULT_ACCOUNT_ID, ids)).toBe(DEFAULT_ACCOUNT_ID);
    expect(resolveAccountFilter(ALL_ACCOUNTS, ids)).toBe(ALL_ACCOUNTS);
  });

  it('falls back to all when the account is gone', () => {
    expect(resolveAccountFilter('a-deleted', ids)).toBe(ALL_ACCOUNTS);
  });

  it('is always all with a single account, so single-account users never see a filtered view', () => {
    expect(resolveAccountFilter(DEFAULT_ACCOUNT_ID, [DEFAULT_ACCOUNT_ID])).toBe(ALL_ACCOUNTS);
    expect(resolveAccountFilter('a-1', [DEFAULT_ACCOUNT_ID])).toBe(ALL_ACCOUNTS);
    expect(resolveAccountFilter('a-1', [])).toBe(ALL_ACCOUNTS);
  });
});

describe('filterAfterDelete', () => {
  it('resets to all when the deleted account was the filter', () => {
    expect(filterAfterDelete('a-1', 'a-1', [DEFAULT_ACCOUNT_ID, 'a-2'])).toBe(ALL_ACCOUNTS);
  });

  it('resets to all when only one account is left, so a stale filter cannot return later', () => {
    // default + B, filter = default, delete B: a later account C must not bring "default" back.
    const after = filterAfterDelete(DEFAULT_ACCOUNT_ID, 'a-b', [DEFAULT_ACCOUNT_ID]);
    expect(after).toBe(ALL_ACCOUNTS);
    expect(resolveAccountFilter(after, [DEFAULT_ACCOUNT_ID, 'a-c'])).toBe(ALL_ACCOUNTS);
  });

  it('keeps a filter on another account while several remain', () => {
    expect(filterAfterDelete(DEFAULT_ACCOUNT_ID, 'a-b', [DEFAULT_ACCOUNT_ID, 'a-c'])).toBe(DEFAULT_ACCOUNT_ID);
    expect(filterAfterDelete(ALL_ACCOUNTS, 'a-b', [DEFAULT_ACCOUNT_ID, 'a-c'])).toBe(ALL_ACCOUNTS);
  });
});

describe('knownAccount', () => {
  it('keeps an existing account and falls back to default otherwise', () => {
    expect(knownAccount('a-1', [DEFAULT_ACCOUNT_ID, 'a-1'])).toBe('a-1');
    expect(knownAccount('a-gone', [DEFAULT_ACCOUNT_ID, 'a-1'])).toBe(DEFAULT_ACCOUNT_ID);
    expect(knownAccount(undefined, [DEFAULT_ACCOUNT_ID])).toBe(DEFAULT_ACCOUNT_ID);
  });
});

describe('per-account filtering and stats', () => {
  // The same synthetic file in two accounts: the trades pair separately per account.
  const fills = [...parseWebullCsv(sample, 'b1').fills, ...parseWebullCsv(sample, 'b2', 'a-1').fills];
  const trades = buildTrades(fills, { asOf });
  const items = trades.map((trade) => ({ trade, verdict: null }));

  it('filterByAccount returns everything for all, and only that account otherwise', () => {
    expect(filterByAccount(trades, ALL_ACCOUNTS)).toBe(trades);
    const def = filterByAccount(trades, DEFAULT_ACCOUNT_ID);
    const b = filterByAccount(trades, 'a-1');
    expect(def.length).toBeGreaterThan(0);
    expect(def.length).toBe(b.length);
    expect(def.length + b.length).toBe(trades.length);
    expect(b.every((t) => t.accountId === 'a-1')).toBe(true);
  });

  it('filterByAccount treats fills without accountId as the default account', () => {
    const legacy = [{ id: 'x' }, { id: 'y', accountId: 'a-1' }];
    expect(filterByAccount(legacy, DEFAULT_ACCOUNT_ID).map((f) => f.id)).toEqual(['x']);
  });

  it('summarizeByAccount gives every listed account a row, in order, matching summarize of its trades', () => {
    const rows = summarizeByAccount(items, ['a-1', DEFAULT_ACCOUNT_ID, 'a-empty']);
    expect(rows.map((r) => r.accountId)).toEqual(['a-1', DEFAULT_ACCOUNT_ID, 'a-empty']);
    const one = summarize(items.filter((e) => e.trade.accountId === 'a-1'));
    expect(rows[0]).toEqual({ accountId: 'a-1', count: one.count, pnl: one.totalPnl, winRate: one.winRate });
    expect(rows[0]).toEqual({ ...rows[1], accountId: 'a-1' });
    expect(rows[2]).toEqual({ accountId: 'a-empty', count: 0, pnl: 0, winRate: null });
    // The split adds up to the combined summary.
    const all = summarize(items);
    expect(rows.reduce((n, r) => n + r.count, 0)).toBe(all.count);
    expect(rows.reduce((n, r) => n + r.pnl, 0)).toBeCloseTo(all.totalPnl, 2);
  });

  it('summarizeByAccount puts trades of accounts without a record into one unknown row', () => {
    const rows = summarizeByAccount(items, [DEFAULT_ACCOUNT_ID]);
    expect(rows.map((r) => r.accountId)).toEqual([DEFAULT_ACCOUNT_ID, UNKNOWN_ACCOUNT]);
    const orphan = summarize(items.filter((e) => e.trade.accountId === 'a-1'));
    expect(rows[1]).toEqual({ accountId: UNKNOWN_ACCOUNT, count: orphan.count, pnl: orphan.totalPnl, winRate: orphan.winRate });
    const all = summarize(items);
    expect(rows[0].count + rows[1].count).toBe(all.count);
    expect(rows[0].pnl + rows[1].pnl).toBeCloseTo(all.totalPnl, 2);
  });

  it('summarizeByAccount has no unknown row when every trade has an account', () => {
    const rows = summarizeByAccount(items, [DEFAULT_ACCOUNT_ID, 'a-1']);
    expect(rows.some((r) => r.accountId === UNKNOWN_ACCOUNT)).toBe(false);
  });
});
