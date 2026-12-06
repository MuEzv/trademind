import Decimal from 'decimal.js';
import { nyClock } from '../core/time';
import type { OptionTrade } from '../engine/pairing';
import type { Quadrant, TradeVerdict, Verdict } from '../engine/verdict';
import { chartSymbolFor } from '../market/proxy';
import { tr } from '../i18n';

/*
 * The replay chart uses three separate colour channels so they never collide:
 *   1. Candles      – neutral grey (hollow = up, filled = down)
 *   2. Order marks  – entries: bright green ▲ bullish / bright pink-red ▼ bearish;
 *                     exits: white ● (grey ● when the option expired)
 *   3. Trade lines  – verdict: blue = direction right, orange = wrong, purple = flat;
 *                     solid = made money, dashed = lost money
 */
export const BULL = '#00e676';
export const BEAR = '#ff4d6d';
export const EXIT_COLOR = '#f5f5f5';
export const EXPIRED_COLOR = '#8a8f98';
export const CANDLE_UP = '#7d8796';
export const CANDLE_DOWN = '#4b5361';
export const VERDICT_COLOR = { RIGHT: '#4da3ff', WRONG: '#ff9f1c', FLAT: '#a78bfa' } as const;
/** 4. Overlays – thin reference lines: VWAP yellow, EMA 9 light grey, EMA 21 dotted grey */
export const VWAP_COLOR = '#f2c94c';
export const EMA_FAST_COLOR = '#d7dbe2';
export const EMA_SLOW_COLOR = '#9aa1ad';

export function money(n: number | string | null | undefined): string {
  if (n === null || n === undefined) return '—';
  const v = typeof n === 'string' ? Number(n) : n;
  const sign = v < 0 ? '-' : v > 0 ? '+' : '';
  return `${sign}$${Math.abs(v).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export function pct(n: number | null | undefined, digits = 2): string {
  if (n === null || n === undefined) return '—';
  return `${n > 0 ? '+' : ''}${n.toFixed(digits)}%`;
}

export function ratio(n: number | null | undefined): string {
  return n === null || n === undefined ? '—' : `${Math.round(n * 100)}%`;
}

export function price(p: string | null): string {
  return p === null ? '—' : new Decimal(p).toDecimalPlaces(2).toFixed(2);
}

export function pnlClass(n: number | string | null): string {
  if (n === null) return '';
  const v = Number(n);
  return v > 0 ? 'pos' : v < 0 ? 'neg' : '';
}

export function contractShort(t: OptionTrade): string {
  return `${t.contract.optionType === 'CALL' ? 'C' : 'P'}${t.contract.strike}`;
}

export function contractLong(t: OptionTrade): string {
  return `${t.contract.root} ${t.contract.expiration.slice(5)} ${t.contract.strike} ${t.contract.optionType === 'CALL' ? 'Call' : 'Put'}`;
}

export function biasLabel(t: OptionTrade): string {
  return t.bias === 'BULLISH' ? tr().common.bullish : tr().common.bearish;
}

export function biasArrow(t: OptionTrade): string {
  return t.bias === 'BULLISH' ? tr().common.bullArrow : tr().common.bearArrow;
}

export function actionLabel(t: OptionTrade): string {
  const verb = t.direction === 'LONG' ? tr().trade.buy : tr().trade.sellOpen;
  return `${verb} ${t.contract.optionType === 'CALL' ? 'Call' : 'Put'}`;
}

export function holdMinutes(t: OptionTrade): number | null {
  return t.closedAt === null ? null : Math.max(0, Math.round((t.closedAt - t.openedAt) / 60_000));
}

export function duration(mins: number | null): string {
  if (mins === null) return '—';
  if (mins < 60) return tr().common.minutes(mins);
  return tr().common.hoursMinutes(Math.floor(mins / 60), mins % 60);
}

/** Display label for an emotion tag or time bucket id (ids are stored in Chinese). */
export const tagLabel = (id: string) => tr().tag[id] ?? id;
export const timeBucketLabel = (id: string) => (tr().timeBucket as Record<string, string>)[id] ?? id;

/** Labels read the current language on every access, so these work like plain lookup tables. */
export const VERDICT_LABEL = {} as Record<Verdict, string>;
for (const v of ['RIGHT', 'WRONG', 'FLAT', 'NO_DATA'] as Verdict[]) {
  Object.defineProperty(VERDICT_LABEL, v, { get: () => tr().verdict[v], enumerable: true });
}

const QUADRANT_STYLE: Record<Quadrant, { icon: string; color: string }> = {
  RIGHT_WIN: { icon: '✅', color: VERDICT_COLOR.RIGHT },
  RIGHT_LOSS: { icon: '⚠️', color: VERDICT_COLOR.RIGHT },
  WRONG_WIN: { icon: '🍀', color: VERDICT_COLOR.WRONG },
  WRONG_LOSS: { icon: '❌', color: VERDICT_COLOR.WRONG },
  FLAT_WIN: { icon: '➖', color: VERDICT_COLOR.FLAT },
  FLAT_LOSS: { icon: '➖', color: VERDICT_COLOR.FLAT },
};

export const QUADRANT_INFO = Object.fromEntries(
  (Object.keys(QUADRANT_STYLE) as Quadrant[]).map((q) => [
    q,
    {
      ...QUADRANT_STYLE[q],
      get label() {
        return tr().quadrant[q].label;
      },
      get hint() {
        return tr().quadrant[q].hint;
      },
    },
  ]),
) as Record<Quadrant, { label: string; icon: string; color: string; hint: string }>;

/** One-sentence plain-language description of a trade. */
export function describeTrade(t: OptionTrade, v: TradeVerdict | undefined, spxSpyRatio: number, afterExitMinutes = 30): string {
  const m = tr().recap;
  const cs = chartSymbolFor(t.contract.underlying, spxSpyRatio);
  const kind = t.contract.optionType === 'CALL' ? 'Call' : 'Put';
  const action = t.direction === 'LONG' ? m.bought(t.quantity, t.contract.strike, kind) : m.soldOpen(t.quantity, t.contract.strike, kind);
  let s = m.open(nyClock(t.openedAt), biasLabel(t), t.contract.underlying, action, price(t.avgEntry));
  if (t.closedAt === null) return s + m.stillOpen;

  const dur = duration(holdMinutes(t));
  if (v && v.movePct !== null) {
    const proxy = cs.isProxy ? m.proxy(t.contract.underlying) : '';
    s += m.moved(dur, cs.symbol, proxy, v.movePct >= 0, Math.abs(v.movePct).toFixed(2));
  } else {
    s += m.held(dur);
  }
  const win = Number(t.pnl) >= 0;
  const amt = money(Math.abs(Number(t.pnl))).replace('+', '');
  if (t.status === 'EXPIRED') {
    s += m.expiredResult(expiryHow(t), win, amt);
    if (t.flags.includes('NEAR_STRIKE')) s += m.nearStrike;
  } else {
    s += m.closedResult(price(t.avgExit), win, amt);
  }
  if (v?.quadrant) s += m.quadrant(QUADRANT_INFO[v.quadrant].label);
  if (v?.afterExitMovePct !== null && v?.afterExitMovePct !== undefined && t.status !== 'EXPIRED') {
    const sameWay = (t.bias === 'BULLISH' ? 1 : -1) * v.afterExitMovePct;
    const p = Math.abs(v.afterExitMovePct).toFixed(2);
    if (sameWay > 0.1) s += m.tooEarly(afterExitMinutes, p);
    else if (sameWay < -0.1) s += m.goodExit(p);
  }
  return s;
}

/** Recap clause for how a position held to expiration was valued. */
function expiryHow(t: OptionTrade): string {
  const m = tr().recap;
  const u = t.contract.underlying;
  const s = t.settlement;
  if (s === undefined) return m.worthlessHow;
  const p = price(t.avgExit);
  const shares = (t.exits.at(-1)?.quantity ?? 0) * t.contract.multiplier;
  if (t.flags.includes('EXERCISED')) return m.exercisedHow(u, s, p, shares);
  if (t.flags.includes('ASSIGNED')) return m.assignedHow(u, s, p, shares, t.contract.optionType === 'CALL');
  if (t.flags.includes('EXPIRED_OTM')) return m.otmHow(u, s);
  return m.settledHow(u, s, p);
}

/** Exit column text: average exit, or the expiration outcome. */
export function exitLabel(t: OptionTrade): string {
  const m = tr().trade;
  if (t.status !== 'EXPIRED') return price(t.avgExit);
  if (t.flags.includes('EXERCISED')) return m.exitExercised(price(t.avgExit));
  if (t.flags.includes('ASSIGNED')) return m.exitAssigned(price(t.avgExit));
  if (t.flags.includes('EXPIRED_CASH_SETTLED')) return m.exitSettled(price(t.avgExit));
  return m.exitExpired;
}

/** Badge text for a trade held to expiration. */
export function expiryBadge(t: OptionTrade): string {
  const m = tr().trade;
  const u = t.contract.underlying;
  const s = t.settlement;
  if (s === undefined) return m.badgeExpired;
  if (t.flags.includes('EXERCISED')) return m.badgeExercised(u, s);
  if (t.flags.includes('ASSIGNED')) return m.badgeAssigned(u, s);
  if (t.flags.includes('EXPIRED_OTM')) return m.badgeOtm(u, s);
  return m.badgeSettled(u, s);
}

/** Word for the synthetic expiration leg: expired, exercised or assigned. */
export function expiryLegLabel(t: OptionTrade): string {
  const m = tr().trade;
  if (t.flags.includes('EXERCISED')) return m.exercised;
  if (t.flags.includes('ASSIGNED')) return m.assigned;
  return m.expired;
}
