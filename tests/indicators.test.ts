import { describe, expect, it } from 'vitest';
import { wallTimeToUtc } from '../src/core/time';
import type { Bar } from '../src/market/bars';
import { ema, sampleAtBars, sessionVwap } from '../src/market/indicators';

/** A 1-minute bar at New York wall time hh:mm on 2026-12-04, flat at `price`. */
function bar(hhmm: string, price: number, volume = 100): Bar {
  const [h, m] = hhmm.split(':').map(Number);
  const time = Math.floor(wallTimeToUtc(2026, 12, 4, h, m, 0, 'EST') / 1000);
  return { time, open: price, high: price, low: price, close: price, volume };
}

describe('sessionVwap', () => {
  it('ignores pre-market and starts at 09:30', () => {
    const v = sessionVwap([bar('09:00', 50, 1000), bar('09:30', 100), bar('09:31', 110)]);
    expect(v).toHaveLength(2);
    expect(v[0].value).toBe(100);
  });

  it('is the volume-weighted average of typical prices', () => {
    const v = sessionVwap([bar('09:30', 100, 100), bar('09:31', 110, 300)]);
    expect(v[1].value).toBeCloseTo((100 * 100 + 110 * 300) / 400);
  });

  it('stops at the close and skips zero-volume bars in the average', () => {
    const v = sessionVwap([bar('09:30', 100, 100), bar('09:31', 200, 0), bar('16:00', 300, 100)]);
    expect(v.map((p) => p.value)).toEqual([100, 100]);
  });
});

describe('sampleAtBars', () => {
  it('takes the value at the end of each displayed bar', () => {
    const minute = ['09:30', '09:31', '09:32', '09:33', '09:34', '09:35'].map((t, i) => bar(t, 100 + i));
    const line = minute.map((b) => ({ time: b.time, value: b.close }));
    const shown = [minute[0], minute[5]]; // two 5-minute bars starting 09:30 and 09:35
    expect(sampleAtBars(line, shown, 5).map((p) => p.value)).toEqual([104, 105]);
  });
});

describe('ema', () => {
  it('starts after `period` bars, seeded with the simple average', () => {
    const bars = [1, 2, 3, 4].map((p, i) => bar(`09:3${i}`, p));
    const e = ema(bars, 3);
    expect(e).toHaveLength(2);
    expect(e[0].value).toBe(2);
    expect(e[1].value).toBeCloseTo(4 * 0.5 + 2 * 0.5);
  });

  it('returns nothing when there are fewer bars than the period', () => {
    expect(ema([bar('09:30', 1)], 9)).toEqual([]);
  });
});
