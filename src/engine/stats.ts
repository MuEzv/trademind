import Decimal from 'decimal.js';
import type { Bias } from '../core/types';
import { nyDate, nyMinuteOfDay } from '../core/time';
import type { OptionTrade } from './pairing';
import { isWin, type Quadrant, type TradeVerdict } from './verdict';

export interface EvaluatedTrade {
  trade: OptionTrade;
  verdict: TradeVerdict | null;
}

export interface AccuracyBucket {
  count: number;
  right: number;
  wrong: number;
  flat: number;
  noData: number;
  /** right / (right + wrong), null if no judged trades */
  accuracy: number | null;
  pnl: number;
}

export interface Summary {
  count: number;
  totalPnl: number;
  wins: number;
  losses: number;
  winRate: number | null;
  avgWin: number | null;
  avgLoss: number | null;
  bias: Record<Bias, AccuracyBucket>;
  quadrants: Record<Quadrant, { count: number; pnl: number }>;
  byUnderlying: ({ underlying: string } & AccuracyBucket)[];
  byTimeBucket: ({ bucket: TimeBucket } & AccuracyBucket)[];
  byDay: { date: string; pnl: number; count: number }[];
}

export const TIME_BUCKETS = ['开盘30分钟', '上午', '午盘', '下午', '收盘前30分钟', '盘前盘后'] as const;
export type TimeBucket = (typeof TIME_BUCKETS)[number];

export function timeBucket(time: number): TimeBucket {
  const m = nyMinuteOfDay(time);
  if (m < 570 || m >= 960) return '盘前盘后';
  if (m < 600) return '开盘30分钟';
  if (m < 720) return '上午';
  if (m < 840) return '午盘';
  if (m < 930) return '下午';
  return '收盘前30分钟';
}

const QUADRANTS: Quadrant[] = ['RIGHT_WIN', 'RIGHT_LOSS', 'WRONG_WIN', 'WRONG_LOSS', 'FLAT_WIN', 'FLAT_LOSS'];

function emptyBucket(): AccuracyBucket {
  return { count: 0, right: 0, wrong: 0, flat: 0, noData: 0, accuracy: null, pnl: 0 };
}

function add(bucket: AccuracyBucket, e: EvaluatedTrade, pnl: number) {
  bucket.count++;
  bucket.pnl += pnl;
  const v = e.verdict?.verdict ?? 'NO_DATA';
  if (v === 'RIGHT') bucket.right++;
  else if (v === 'WRONG') bucket.wrong++;
  else if (v === 'FLAT') bucket.flat++;
  else bucket.noData++;
}

function closeBucket(b: AccuracyBucket) {
  const judged = b.right + b.wrong;
  b.accuracy = judged ? b.right / judged : null;
  b.pnl = Math.round(b.pnl * 100) / 100;
}

/** Summarise closed / expired trades. Open trades are ignored. */
export function summarize(items: EvaluatedTrade[]): Summary {
  const closed = items.filter((e) => e.trade.pnl !== null);
  let total = new Decimal(0);
  let winSum = new Decimal(0);
  let lossSum = new Decimal(0);
  let wins = 0;
  const bias: Record<Bias, AccuracyBucket> = { BULLISH: emptyBucket(), BEARISH: emptyBucket() };
  const quadrants = Object.fromEntries(QUADRANTS.map((q) => [q, { count: 0, pnl: 0 }])) as Summary['quadrants'];
  const byUnderlying = new Map<string, AccuracyBucket>();
  const byTime = new Map<TimeBucket, AccuracyBucket>(TIME_BUCKETS.map((b) => [b, emptyBucket()]));
  const byDay = new Map<string, { pnl: Decimal; count: number }>();

  for (const e of closed) {
    const pnlDec = new Decimal(e.trade.pnl!);
    const pnl = pnlDec.toNumber();
    total = total.plus(pnlDec);
    if (isWin(e.trade)) {
      wins++;
      winSum = winSum.plus(pnlDec);
    } else {
      lossSum = lossSum.plus(pnlDec);
    }
    add(bias[e.trade.bias], e, pnl);
    const q = e.verdict?.quadrant;
    if (q) {
      quadrants[q].count++;
      quadrants[q].pnl += pnl;
    }
    const u = e.trade.contract.underlying;
    if (!byUnderlying.has(u)) byUnderlying.set(u, emptyBucket());
    add(byUnderlying.get(u)!, e, pnl);
    add(byTime.get(timeBucket(e.trade.openedAt))!, e, pnl);
    const day = nyDate(e.trade.openedAt);
    const d = byDay.get(day) ?? { pnl: new Decimal(0), count: 0 };
    d.pnl = d.pnl.plus(pnlDec);
    d.count++;
    byDay.set(day, d);
  }

  const losses = closed.length - wins;
  Object.values(bias).forEach(closeBucket);
  byUnderlying.forEach(closeBucket);
  byTime.forEach(closeBucket);
  for (const q of QUADRANTS) quadrants[q].pnl = Math.round(quadrants[q].pnl * 100) / 100;

  return {
    count: closed.length,
    totalPnl: total.toNumber(),
    wins,
    losses,
    winRate: closed.length ? wins / closed.length : null,
    avgWin: wins ? winSum.div(wins).toNumber() : null,
    avgLoss: losses ? lossSum.div(losses).toNumber() : null,
    bias,
    quadrants,
    byUnderlying: [...byUnderlying.entries()]
      .map(([underlying, b]) => ({ underlying, ...b }))
      .sort((a, b) => b.count - a.count),
    byTimeBucket: TIME_BUCKETS.map((bucket) => ({ bucket, ...byTime.get(bucket)! })),
    byDay: [...byDay.entries()]
      .map(([date, d]) => ({ date, pnl: d.pnl.toNumber(), count: d.count }))
      .sort((a, b) => a.date.localeCompare(b.date)),
  };
}
