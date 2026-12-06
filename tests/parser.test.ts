import { readFileSync, existsSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseOccSymbol } from '../src/parsers/occ';
import { isWebullExport, parseWebullCsv, parseWebullTime } from '../src/parsers/webull';

const sample = readFileSync(new URL('./fixtures/webull_sample.csv', import.meta.url), 'utf8');

describe('parseOccSymbol', () => {
  it('parses an SPXW call', () => {
    expect(parseOccSymbol('SPXW261204C07305000')).toEqual({
      symbol: 'SPXW261204C07305000',
      root: 'SPXW',
      underlying: 'SPX',
      expiration: '2026-12-04',
      optionType: 'CALL',
      strike: '7305',
      multiplier: 100,
    });
  });

  it('parses fractional strikes and equity roots', () => {
    const c = parseOccSymbol('SPY260715P00600500');
    expect(c?.underlying).toBe('SPY');
    expect(c?.optionType).toBe('PUT');
    expect(c?.strike).toBe('600.5');
  });

  it('rejects non-option symbols', () => {
    expect(parseOccSymbol('QQQ')).toBeNull();
  });
});

describe('parseWebullTime', () => {
  it('honours EST and EDT', () => {
    expect(new Date(parseWebullTime('2026/12/04 15:59:33 EST')!).toISOString()).toBe('2026-12-04T20:59:33.000Z');
    expect(new Date(parseWebullTime('2026/07/15 09:45:01 EDT')!).toISOString()).toBe('2026-07-15T13:45:01.000Z');
  });

  it('falls back to New York time when no zone is given', () => {
    expect(new Date(parseWebullTime('2026/07/15 09:45:01')!).toISOString()).toBe('2026-07-15T13:45:01.000Z');
    expect(new Date(parseWebullTime('2026/12/04 09:45:01')!).toISOString()).toBe('2026-12-04T14:45:01.000Z');
  });
});

describe('parseWebullCsv', () => {
  const r = parseWebullCsv(sample, 'b1');

  it('detects the export', () => {
    expect(isWebullExport(sample)).toBe(true);
    expect(isWebullExport('a,b,c\n1,2,3')).toBe(false);
  });

  it('keeps only filled option orders', () => {
    expect(r.rowCount).toBe(7);
    expect(r.fills).toHaveLength(4);
    expect(r.skipped.map((s) => s.row)).toEqual([2, 6, 7]);
    expect(r.skipped[2].reason).toBe('非期权合约');
    expect(r.errors).toHaveLength(0);
  });

  it('uses the average fill price and strips @', () => {
    const f = r.fills.find((x) => x.sourceRow === 4)!;
    expect(f.price).toBe('1.3');
    expect(f.side).toBe('BUY');
    expect(f.executedAt).toBe('2026-12-04T10:32:01-05:00');
  });

  it('gives identical orders in one file distinct ids', () => {
    const dup = sample + 'SPY260715P00600000,SPY260715P00600000,买入,全部成交,1,1,2.05,2.05,DAY,2026/07/15 09:45:00 EDT,2026/07/15 09:45:01 EDT\n';
    const ids = parseWebullCsv(dup, 'b2').fills.map((f) => f.id);
    expect(new Set(ids).size).toBe(ids.length);
    // re-importing the original file yields the same ids (dedup across imports)
    expect(parseWebullCsv(sample, 'b3').fills.map((f) => f.id)).toEqual(r.fills.map((f) => f.id));
  });

  it('keeps the pre-account id form for the default account', () => {
    for (const f of r.fills) {
      expect(f.id).toBe(`${f.fingerprint}#${f.occurrence}`);
      expect(f.accountId).toBe('default');
    }
    expect(parseWebullCsv(sample, 'b5', 'default').fills.map((f) => f.id)).toEqual(r.fills.map((f) => f.id));
  });

  it('prefixes ids for other accounts and keeps the fingerprint', () => {
    const b = parseWebullCsv(sample, 'b6', 'a-x');
    expect(b.fills).toHaveLength(r.fills.length);
    b.fills.forEach((f, i) => {
      expect(f.accountId).toBe('a-x');
      expect(f.id).toBe(`a-x~${r.fills[i].id}`);
      expect(f.fingerprint).toBe(r.fills[i].fingerprint);
      expect(f.occurrence).toBe(r.fills[i].occurrence);
    });
    // the same row in two accounts never shares an id
    const other = new Set(parseWebullCsv(sample, 'b7', 'a-y').fills.map((f) => f.id));
    expect(b.fills.filter((f) => other.has(f.id))).toEqual([]);
  });

  it('reports a missing header', () => {
    expect(parseWebullCsv('a,b\n1,2', 'b4').errors[0].row).toBe(0);
  });
});

// Optional check against the user's real export (kept out of git).
const realPath = new URL('./fixtures/private/webull_options.csv', import.meta.url);
describe.runIf(existsSync(realPath))('real Webull export', () => {
  it('parses without errors', () => {
    const real = parseWebullCsv(readFileSync(realPath, 'utf8'), 'real');
    expect(real.errors).toEqual([]);
    expect(real.fills.length).toBeGreaterThan(0);
  });
});
