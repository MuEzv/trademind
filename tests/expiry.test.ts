import { afterAll, describe, expect, it } from 'vitest';
import { nyDateTime, wallTimeToUtc } from '../src/core/time';
import type { OptionFill } from '../src/core/types';
import { setLang } from '../src/i18n';
import { buildTrades } from '../src/engine/pairing';
import { regularClose } from '../src/market/settlement';
import type { Bar } from '../src/market/bars';
import { parseOccSymbol } from '../src/parsers/occ';
import { describeTrade, exitLabel, expiryBadge, expiryLegLabel } from '../src/ui/format';

function bar(h: number, m: number, close: number): Bar {
  const time = Math.floor(wallTimeToUtc(2026, 12, 4, h, m, 0, 'EST') / 1000);
  return { time, open: close, high: close, low: close, close, volume: 100 };
}

function fill(symbol: string, side: 'BUY' | 'SELL', quantity: number, price: string): OptionFill {
  const time = nyDateTime('2026-12-04', 15, 0);
  return {
    id: `${symbol}|${side}`,
    batchId: 't',
    sourceRow: 1,
    contract: parseOccSymbol(symbol)!,
    side,
    quantity,
    price,
    executedAt: '',
    time,
    fingerprint: '',
    occurrence: 1,
  };
}

const asOf = nyDateTime('2026-12-04', 20, 0);
const settlements = { 'SPY|2026-12-04': 603 };

describe('regularClose', () => {
  it('takes the last bar before 16:00 and ignores after-hours bars', () => {
    expect(regularClose([bar(15, 58, 600), bar(15, 59, 601), bar(16, 0, 650), bar(17, 30, 660)])).toBe(601);
  });

  it('returns null when the session ends too early (data not complete yet)', () => {
    expect(regularClose([bar(10, 0, 600), bar(15, 30, 601)])).toBeNull();
    expect(regularClose([])).toBeNull();
  });
});

describe('expiration wording', () => {
  afterAll(() => setLang('zh'));

  it('describes an exercised long call in both languages', () => {
    const [t] = buildTrades([fill('SPY261204C00600000', 'BUY', 2, '1')], { asOf, settlements });
    setLang('en');
    expect(exitLabel(t)).toBe('3.00 (exercised)');
    expect(expiryBadge(t)).toBe('Exercised into shares (SPY close≈603)');
    expect(expiryLegLabel(t)).toBe('Exercised');
    expect(describeTrade(t, undefined, 10)).toContain('auto-exercised into 200 shares of SPY');
    setLang('zh');
    expect(expiryBadge(t)).toContain('到期行权');
    expect(describeTrade(t, undefined, 10)).toContain('自动行权成 200 股 SPY');
  });

  it('describes an assigned short put as buying shares', () => {
    const [t] = buildTrades([fill('SPY261204P00610000', 'SELL', 1, '2')], { asOf, settlements });
    setLang('en');
    expect(expiryLegLabel(t)).toBe('Assigned');
    expect(describeTrade(t, undefined, 10)).toContain('must buy 100 shares of SPY');
  });

  it('warns when the close is near the strike', () => {
    const [t] = buildTrades([fill('SPY261204C00603000', 'BUY', 1, '0.5')], { asOf, settlements });
    setLang('en');
    expect(expiryBadge(t)).toBe('Expired out of the money (SPY close≈603)');
    expect(describeTrade(t, undefined, 10)).toContain('check Webull');
  });
});
