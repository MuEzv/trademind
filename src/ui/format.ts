import Decimal from 'decimal.js';
import { nyClock } from '../core/time';
import type { OptionTrade } from '../engine/pairing';
import type { Quadrant, TradeVerdict, Verdict } from '../engine/verdict';
import { chartSymbolFor } from '../market/proxy';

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
  return t.bias === 'BULLISH' ? '看涨' : '看跌';
}

export function actionLabel(t: OptionTrade): string {
  const verb = t.direction === 'LONG' ? '买入' : '卖出开仓';
  return `${verb} ${t.contract.optionType === 'CALL' ? 'Call' : 'Put'}`;
}

export function holdMinutes(t: OptionTrade): number | null {
  return t.closedAt === null ? null : Math.max(0, Math.round((t.closedAt - t.openedAt) / 60_000));
}

export function duration(mins: number | null): string {
  if (mins === null) return '—';
  if (mins < 60) return `${mins} 分钟`;
  return `${Math.floor(mins / 60)} 小时 ${mins % 60} 分`;
}

export const VERDICT_LABEL: Record<Verdict, string> = {
  RIGHT: '方向对',
  WRONG: '方向错',
  FLAT: '横盘',
  NO_DATA: '无行情',
};

export const QUADRANT_INFO: Record<Quadrant, { label: string; icon: string; color: string; hint: string }> = {
  RIGHT_WIN: { label: '方向对 · 赚钱', icon: '✅', color: VERDICT_COLOR.RIGHT, hint: '判断和执行都对。' },
  RIGHT_LOSS: {
    label: '方向对 · 亏钱',
    icon: '⚠️',
    color: VERDICT_COLOR.RIGHT,
    hint: '方向看对了还亏，常见原因：时间价值损耗、合约太虚、隐含波动率下降、进场太晚或止盈太早。',
  },
  WRONG_WIN: { label: '方向错 · 赚钱', icon: '🍀', color: VERDICT_COLOR.WRONG, hint: '方向错了却赚钱，多半是运气或及时止损后的反弹，不可复制。' },
  WRONG_LOSS: { label: '方向错 · 亏钱', icon: '❌', color: VERDICT_COLOR.WRONG, hint: '方向判断错误。看看这些交易有没有共同点。' },
  FLAT_WIN: { label: '横盘 · 赚钱', icon: '➖', color: VERDICT_COLOR.FLAT, hint: '标的几乎没动，盈亏来自期权价格波动。' },
  FLAT_LOSS: { label: '横盘 · 亏钱', icon: '➖', color: VERDICT_COLOR.FLAT, hint: '标的几乎没动，亏损多来自时间价值和买卖价差。' },
};

/** One-sentence plain-language description of a trade. */
export function describeTrade(t: OptionTrade, v: TradeVerdict | undefined, spxSpyRatio: number): string {
  const cs = chartSymbolFor(t.contract.underlying, spxSpyRatio);
  const qty = t.quantity;
  const kind = t.contract.optionType === 'CALL' ? 'Call' : 'Put';
  const action = t.direction === 'LONG' ? `买了 ${qty} 张 ${t.contract.strike} ${kind}` : `卖出开仓 ${qty} 张 ${t.contract.strike} ${kind}`;
  let s = `${nyClock(t.openedAt)} 你${biasLabel(t)} ${t.contract.underlying}，${action}，均价 ${price(t.avgEntry)}。`;
  if (t.closedAt === null) return s + '目前仍未平仓。';

  const mins = holdMinutes(t);
  if (v && v.movePct !== null) {
    const proxy = cs.isProxy ? `（近似 ${t.contract.underlying}）` : '';
    s += `持有 ${duration(mins)}，${cs.symbol}${proxy} ${v.movePct >= 0 ? '涨' : '跌'}了 ${Math.abs(v.movePct).toFixed(2)}%，`;
  } else {
    s += `持有 ${duration(mins)}，`;
  }
  if (t.status === 'EXPIRED') {
    const how = t.settlement
      ? `按到期现金结算，估算 ${t.contract.underlying} 收盘约 ${t.settlement}，每张结算 ${price(t.avgExit)}`
      : '按作废（价值 0）计算';
    s += `持有到到期，${how}，${Number(t.pnl) >= 0 ? '赚' : '亏'}了 ${money(Math.abs(Number(t.pnl))).replace('+', '')}。`;
  } else {
    s += `你以 ${price(t.avgExit)} 平仓，${Number(t.pnl) >= 0 ? '赚' : '亏'}了 ${money(Math.abs(Number(t.pnl))).replace('+', '')}。`;
  }
  if (v?.quadrant) s += ` ${QUADRANT_INFO[v.quadrant].label}。`;
  if (v?.afterExitMovePct !== null && v?.afterExitMovePct !== undefined && t.status !== 'EXPIRED') {
    const sameWay = (t.bias === 'BULLISH' ? 1 : -1) * v.afterExitMovePct;
    if (sameWay > 0.1) s += ` 平仓后 30 分钟标的继续往你判断的方向走了 ${Math.abs(v.afterExitMovePct).toFixed(2)}%，可能平早了。`;
    else if (sameWay < -0.1) s += ` 平仓后标的反向走了 ${Math.abs(v.afterExitMovePct).toFixed(2)}%，跑得及时。`;
  }
  return s;
}

/** Exit column text: average exit, or the expiration outcome. */
export function exitLabel(t: OptionTrade): string {
  if (t.status !== 'EXPIRED') return price(t.avgExit);
  return t.settlement ? `${price(t.avgExit)}（到期结算）` : '0（到期）';
}

/** Badge text for a trade held to expiration. */
export function expiryBadge(t: OptionTrade): string {
  return t.settlement ? `到期现金结算（估算 ${t.contract.underlying}≈${t.settlement}）` : '到期作废（推断）';
}
