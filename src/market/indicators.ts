import { nyMinuteOfDay } from '../core/time';
import type { Bar } from './bars';

export interface LinePoint {
  time: number;
  value: number;
}

const OPEN_MIN = 570; // 09:30 ET
const CLOSE_MIN = 960; // 16:00 ET

/**
 * Session VWAP from 1-minute bars: cumulative (typical price × volume) ÷ volume,
 * starting at 09:30 ET and covering regular hours only. Bars are one trading day.
 * One point per regular-session bar, at that bar's start time.
 */
export function sessionVwap(bars: Bar[]): LinePoint[] {
  const out: LinePoint[] = [];
  let pv = 0;
  let vol = 0;
  for (const b of bars) {
    const m = nyMinuteOfDay(b.time * 1000);
    if (m < OPEN_MIN || m >= CLOSE_MIN) continue;
    if (b.volume > 0) {
      pv += ((b.high + b.low + b.close) / 3) * b.volume;
      vol += b.volume;
    }
    if (vol > 0) out.push({ time: b.time, value: pv / vol });
  }
  return out;
}

/**
 * Re-sample a 1-minute line onto displayed bars of `minutes` length: each displayed
 * bar gets the line's value at the end of that bar (its last 1-minute point).
 */
export function sampleAtBars(line: LinePoint[], shown: Bar[], minutes: number): LinePoint[] {
  if (minutes <= 1) {
    const times = new Set(shown.map((b) => b.time));
    return line.filter((p) => times.has(p.time));
  }
  const out: LinePoint[] = [];
  let j = 0;
  for (const b of shown) {
    const end = b.time + minutes * 60;
    let last: LinePoint | null = null;
    while (j < line.length && line[j].time < end) {
      if (line[j].time >= b.time) last = line[j];
      j++;
    }
    if (last) out.push({ time: b.time, value: last.value });
  }
  return out;
}

/** Exponential moving average of bar closes; starts once `period` bars exist (seeded with their simple average). */
export function ema(bars: Bar[], period: number): LinePoint[] {
  if (bars.length < period) return [];
  const k = 2 / (period + 1);
  let value = bars.slice(0, period).reduce((s, b) => s + b.close, 0) / period;
  const out: LinePoint[] = [{ time: bars[period - 1].time, value }];
  for (let i = period; i < bars.length; i++) {
    value = bars[i].close * k + value * (1 - k);
    out.push({ time: bars[i].time, value });
  }
  return out;
}
