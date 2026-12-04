import Decimal from 'decimal.js';
import type { OptionTrade } from './pairing';

export type Verdict = 'RIGHT' | 'WRONG' | 'FLAT' | 'NO_DATA';
export type Quadrant =
  | 'RIGHT_WIN'
  | 'RIGHT_LOSS'
  | 'WRONG_WIN'
  | 'WRONG_LOSS'
  | 'FLAT_WIN'
  | 'FLAT_LOSS';

export interface TradeVerdict {
  verdict: Verdict;
  quadrant: Quadrant | null;
  underlyingAtOpen: number | null;
  underlyingAtClose: number | null;
  /** Underlying % change from open to close (signed, not direction-adjusted) */
  movePct: number | null;
  /** Underlying % change in the window after the close (signed) */
  afterExitMovePct: number | null;
}

export interface VerdictOptions {
  /** Minimum underlying move in % to count as a directional call. Default 0.1 */
  thresholdPct?: number;
  /** Minutes after the close to look at. Default 30 */
  afterExitMinutes?: number;
}

/** Look up the underlying price at an instant; null if unknown. */
export type PriceAt = (time: number) => number | null;

export function isWin(trade: OptionTrade): boolean {
  return trade.pnl !== null && new Decimal(trade.pnl).greaterThan(0);
}

export function judgeTrade(trade: OptionTrade, priceAt: PriceAt, opts: VerdictOptions = {}): TradeVerdict {
  const threshold = opts.thresholdPct ?? 0.1;
  const afterMin = opts.afterExitMinutes ?? 30;
  const empty: TradeVerdict = {
    verdict: 'NO_DATA',
    quadrant: null,
    underlyingAtOpen: null,
    underlyingAtClose: null,
    movePct: null,
    afterExitMovePct: null,
  };
  if (trade.closedAt === null) return empty;

  const open = priceAt(trade.openedAt);
  const close = priceAt(trade.closedAt);
  if (open === null || close === null || open === 0) {
    return { ...empty, underlyingAtOpen: open, underlyingAtClose: close };
  }

  const movePct = ((close - open) / open) * 100;
  const directional = trade.bias === 'BULLISH' ? movePct : -movePct;
  const verdict: Verdict = directional > threshold ? 'RIGHT' : directional < -threshold ? 'WRONG' : 'FLAT';
  const quadrant = `${verdict}_${isWin(trade) ? 'WIN' : 'LOSS'}` as Quadrant;

  const after = priceAt(trade.closedAt + afterMin * 60_000);
  const afterExitMovePct = after === null ? null : ((after - close) / close) * 100;

  return { verdict, quadrant, underlyingAtOpen: open, underlyingAtClose: close, movePct, afterExitMovePct };
}
