/** One OHLCV bar; time is the bar start in epoch seconds (UTC). */
export interface Bar {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

/** Merge 1-minute bars into N-minute bars aligned to the hour. */
export function aggregateBars(bars: Bar[], minutes: number): Bar[] {
  if (minutes <= 1) return bars;
  const size = minutes * 60;
  const out: Bar[] = [];
  for (const b of bars) {
    const start = Math.floor(b.time / size) * size;
    const last = out[out.length - 1];
    if (last && last.time === start) {
      last.high = Math.max(last.high, b.high);
      last.low = Math.min(last.low, b.low);
      last.close = b.close;
      last.volume += b.volume;
    } else {
      out.push({ ...b, time: start });
    }
  }
  return out;
}

/**
 * Close of the 1-minute bar containing `timeMs` (or the latest bar before it,
 * if it is at most `maxGapMin` minutes old). Null when no bar qualifies.
 */
export function priceAtFromBars(bars: Bar[], timeMs: number, maxGapMin = 10): number | null {
  const t = Math.floor(timeMs / 1000);
  let lo = 0;
  let hi = bars.length - 1;
  let idx = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (bars[mid].time <= t) {
      idx = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  if (idx < 0) return null;
  if (t - bars[idx].time > maxGapMin * 60) return null;
  return bars[idx].close;
}
