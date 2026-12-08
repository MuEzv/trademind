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
  byDay: DayRow[];
}

/** Which day a trade's P&L counts on: the day it opened, or the day(s) it closed (Webull's way). */
export type DayBy = 'open' | 'close';

export interface DayRow {
  date: string;
  pnl: number;
  /** Trades opened (by open date) or closed (by close date) that day */
  count: number;
  /** Day to open in the replay: the open date of the earliest-opened trade in the row */
  replayDate: string;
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

/**
 * Realized P&L of each closing fill, using average cost: a partial close realizes
 * its share of the position's cost so far. Fees are spread over the closing fills
 * by quantity. The amounts add up exactly to the trade's P&L. Empty while open.
 */
export function realizedByExit(t: OptionTrade): { time: number; pnl: Decimal }[] {
  if (t.pnl === null) return [];
  const sign = t.direction === 'LONG' ? 1 : -1;
  const legs = [
    ...t.entries.map((l) => ({ ...l, entry: true })),
    ...t.exits.map((l) => ({ ...l, entry: false })),
  ].sort((a, b) => a.time - b.time || Number(b.entry) - Number(a.entry));

  let qty = 0;
  let cost = new Decimal(0);
  const out: { time: number; pnl: Decimal; quantity: number }[] = [];
  for (const l of legs) {
    const px = new Decimal(l.price);
    if (l.entry) {
      qty += l.quantity;
      cost = cost.plus(px.times(l.quantity));
      continue;
    }
    const basis = qty ? cost.times(l.quantity).div(qty) : new Decimal(0);
    out.push({ time: l.time, quantity: l.quantity, pnl: px.times(l.quantity).minus(basis).times(sign * t.contract.multiplier) });
    cost = cost.minus(basis);
    qty -= l.quantity;
  }

  const fees = new Decimal(t.fees);
  const exitQty = out.reduce((n, l) => n + l.quantity, 0);
  let assigned = new Decimal(0);
  return out.map((l, i) => {
    // The last fill takes the remainder, so rounding never changes the trade total.
    const pnl =
      i === out.length - 1
        ? new Decimal(t.pnl!).minus(assigned)
        : l.pnl.minus(fees.times(l.quantity).div(exitQty)).toDecimalPlaces(2);
    assigned = assigned.plus(pnl);
    return { time: l.time, pnl };
  });
}

/**
 * Summarise closed / expired trades. Open trades are ignored. `dayBy` only
 * changes the daily rows: by close date, each closing fill's realized P&L goes
 * on the day it closed, which is how the Webull app reports daily P&L.
 */
export function summarize(items: EvaluatedTrade[], dayBy: DayBy = 'open'): Summary {
  const closed = items.filter((e) => e.trade.pnl !== null);
  let total = new Decimal(0);
  let winSum = new Decimal(0);
  let lossSum = new Decimal(0);
  let wins = 0;
  const bias: Record<Bias, AccuracyBucket> = { BULLISH: emptyBucket(), BEARISH: emptyBucket() };
  const quadrants = Object.fromEntries(QUADRANTS.map((q) => [q, { count: 0, pnl: 0 }])) as Summary['quadrants'];
  const byUnderlying = new Map<string, AccuracyBucket>();
  const byTime = new Map<TimeBucket, AccuracyBucket>(TIME_BUCKETS.map((b) => [b, emptyBucket()]));
  const byDay = new Map<string, { pnl: Decimal; count: number; firstOpen: number }>();
  const addDay = (day: string, pnl: Decimal, t: OptionTrade, newTrade: boolean) => {
    const d = byDay.get(day) ?? { pnl: new Decimal(0), count: 0, firstOpen: t.openedAt };
    d.pnl = d.pnl.plus(pnl);
    if (newTrade) d.count++;
    d.firstOpen = Math.min(d.firstOpen, t.openedAt);
    byDay.set(day, d);
  };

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
    if (dayBy === 'open') {
      addDay(nyDate(e.trade.openedAt), pnlDec, e.trade, true);
    } else {
      const seen = new Set<string>();
      for (const leg of realizedByExit(e.trade)) {
        const day = nyDate(leg.time);
        addDay(day, leg.pnl, e.trade, !seen.has(day));
        seen.add(day);
      }
    }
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
      .map(([date, d]) => ({ date, pnl: d.pnl.toNumber(), count: d.count, replayDate: nyDate(d.firstOpen) }))
      .sort((a, b) => a.date.localeCompare(b.date)),
  };
}

/** Emotion / intent tags a trader can put on a trade (plan §4, P2). */
export const EMOTION_TAGS = ['计划内', '冲动', '追涨', '报复性交易', '犹豫'] as const;
export const UNTAGGED = '未标记';

/**
 * Whether the trade went with or against the options flow the trader was watching
 * (any service: net premium, HIRO, …). Self-reported, at most one per trade; stored in
 * the same `tags` list as the emotion tags, so no schema change. Lets the summary show
 * whether watching flow actually helps this trader.
 */
export const FLOW_TAGS = ['顺flow', '逆flow', '没看flow'] as const;
export type TagGroup = 'emotion' | 'flow';

export const isFlowTag = (tag: string) => (FLOW_TAGS as readonly string[]).includes(tag);

/** Tags with the flow tag replaced by `flow` (null clears it); other tags keep their order. */
export function withFlowTag(tags: string[], flow: string | null): string[] {
  const rest = tags.filter((t) => !isFlowTag(t));
  return flow ? [...rest, flow] : rest;
}

export interface TagRow extends AccuracyBucket {
  tag: string;
  wins: number;
  /** wins / count, null when empty */
  winRate: number | null;
}

/**
 * P&L, win rate and direction accuracy per tag of one group (emotion tags, or flow tags).
 * A trade with several tags of the group counts under each; trades with none go under
 * 未标记. Tags with no trades are left out.
 */
export function summarizeByTag(
  items: EvaluatedTrade[],
  tagsOf: (tradeId: string) => string[],
  group: TagGroup = 'emotion',
): TagRow[] {
  const known: readonly string[] = group === 'flow' ? FLOW_TAGS : EMOTION_TAGS;
  const inGroup = (t: string) => (group === 'flow' ? isFlowTag(t) : !isFlowTag(t));
  const rows = new Map<string, TagRow>();
  const row = (tag: string) => {
    if (!rows.has(tag)) rows.set(tag, { tag, wins: 0, winRate: null, ...emptyBucket() });
    return rows.get(tag)!;
  };
  for (const e of items) {
    if (e.trade.pnl === null) continue;
    const pnl = Number(e.trade.pnl);
    const tags = tagsOf(e.trade.id).filter(inGroup);
    for (const tag of tags.length ? tags : [UNTAGGED]) {
      const r = row(tag);
      add(r, e, pnl);
      if (isWin(e.trade)) r.wins++;
    }
  }
  const order = (t: string) => {
    const i = known.indexOf(t);
    return t === UNTAGGED ? 1000 : i === -1 ? 500 : i;
  };
  return [...rows.values()]
    .map((r) => {
      closeBucket(r);
      r.winRate = r.count ? r.wins / r.count : null;
      return r;
    })
    .sort((a, b) => order(a.tag) - order(b.tag) || a.tag.localeCompare(b.tag));
}

/** Row id for trades whose account has no record (e.g. fills restored without their account). */
export const UNKNOWN_ACCOUNT = '__unknown__';

export interface AccountRow {
  /** An account id, or UNKNOWN_ACCOUNT */
  accountId: string;
  /** Closed / expired trades */
  count: number;
  pnl: number;
  winRate: number | null;
}

/**
 * Trades, P&L and win rate per account, in the order of `accountIds` (every listed account
 * gets a row, possibly empty). Trades of accounts not listed go into one trailing
 * UNKNOWN_ACCOUNT row, present only when there are such trades, so the rows always add up
 * to the total. Each row is summarize() of its trades, so the numbers match what the
 * summary shows when the filter is set to that account.
 */
export function summarizeByAccount(items: EvaluatedTrade[], accountIds: string[]): AccountRow[] {
  const groups = new Map<string, EvaluatedTrade[]>(accountIds.map((id) => [id, []]));
  const unknown: EvaluatedTrade[] = [];
  for (const e of items) (groups.get(e.trade.accountId) ?? unknown).push(e);
  const row = (accountId: string, list: EvaluatedTrade[]): AccountRow => {
    const s = summarize(list);
    return { accountId, count: s.count, pnl: s.totalPnl, winRate: s.winRate };
  };
  const rows = accountIds.map((id) => row(id, groups.get(id)!));
  if (unknown.length) rows.push(row(UNKNOWN_ACCOUNT, unknown));
  return rows;
}
