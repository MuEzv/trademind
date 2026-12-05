import Decimal from 'decimal.js';
import type { Bias, Direction, OptionContract, OptionFill } from '../core/types';
import { nyDateTime } from '../core/time';

export interface TradeLeg {
  fillId: string;
  quantity: number;
  price: string;
  time: number;
  /** True for the synthetic zero-price close created at expiration */
  synthetic?: boolean;
}

export type TradeStatus = 'OPEN' | 'CLOSED' | 'EXPIRED';
export type TradeFlag = 'EXPIRED_ASSUMED_WORTHLESS' | 'EXPIRED_CASH_SETTLED' | 'SPLIT_FILL';

export interface OptionTrade {
  id: string;
  contract: OptionContract;
  direction: Direction;
  bias: Bias;
  status: TradeStatus;
  openedAt: number;
  closedAt: number | null;
  entries: TradeLeg[];
  exits: TradeLeg[];
  /** Total contracts opened over the life of the trade */
  quantity: number;
  avgEntry: string;
  avgExit: string | null;
  /** Gross P&L in dollars, null while the trade is still open */
  grossPnl: string | null;
  fees: string;
  /** Net P&L (gross − fees), null while open */
  pnl: string | null;
  /** Underlying settlement price used for a cash-settled expiration (estimated) */
  settlement?: string;
  flags: TradeFlag[];
}

export interface PairingOptions {
  /** Fee charged per contract per side, in dollars (decimal string). */
  feePerContract?: string;
  /** Positions whose expiration close is before this instant are treated as expired. */
  asOf?: number;
  /**
   * Settlement prices of cash-settled underlyings, keyed `${underlying}|${YYYY-MM-DD}`.
   * Positions in those options held to expiration settle at intrinsic value
   * instead of being assumed worthless.
   */
  settlements?: Record<string, number>;
}

/** Index options are cash-settled at expiration; equity / ETF options are exercised instead. */
const CASH_SETTLED = new Set(['SPX', 'XSP', 'NDX', 'RUT']);

export function isCashSettled(contract: OptionContract): boolean {
  return CASH_SETTLED.has(contract.underlying);
}

export function settlementKey(contract: OptionContract): string {
  return `${contract.underlying}|${contract.expiration}`;
}

/** Intrinsic value per share at the given underlying price. */
export function intrinsicValue(contract: OptionContract, underlyingPrice: number): Decimal {
  const strike = new Decimal(contract.strike);
  const s = new Decimal(underlyingPrice);
  const v = contract.optionType === 'CALL' ? s.minus(strike) : strike.minus(s);
  return Decimal.max(v, 0);
}

export function biasOf(direction: Direction, optionType: OptionContract['optionType']): Bias {
  const bullish = (direction === 'LONG') === (optionType === 'CALL');
  return bullish ? 'BULLISH' : 'BEARISH';
}

/** Expiration instant: 16:00 New York on the expiration date. */
export function expirationTime(contract: OptionContract): number {
  return nyDateTime(contract.expiration, 16, 0);
}

function weightedAvg(legs: TradeLeg[]): Decimal {
  const qty = legs.reduce((s, l) => s + l.quantity, 0);
  if (qty === 0) return new Decimal(0);
  const total = legs.reduce((s, l) => s.plus(new Decimal(l.price).times(l.quantity)), new Decimal(0));
  return total.div(qty);
}

function notional(legs: TradeLeg[]): Decimal {
  return legs.reduce((s, l) => s.plus(new Decimal(l.price).times(l.quantity)), new Decimal(0));
}

interface Draft {
  contract: OptionContract;
  direction: Direction;
  entries: TradeLeg[];
  exits: TradeLeg[];
  flags: Set<TradeFlag>;
  settlement?: number;
}

function finalize(d: Draft, status: TradeStatus, feePerContract: Decimal): OptionTrade {
  const mult = d.contract.multiplier;
  const quantity = d.entries.reduce((s, l) => s + l.quantity, 0);
  const realContracts = quantity + d.exits.filter((l) => !l.synthetic).reduce((s, l) => s + l.quantity, 0);
  const fees = feePerContract.times(realContracts);
  let gross: Decimal | null = null;
  if (status !== 'OPEN') {
    const diff = notional(d.exits).minus(notional(d.entries));
    gross = (d.direction === 'LONG' ? diff : diff.negated()).times(mult);
  }
  const first = d.entries[0];
  return {
    id: `${d.contract.symbol}@${first.time}#${first.fillId}`,
    contract: d.contract,
    direction: d.direction,
    bias: biasOf(d.direction, d.contract.optionType),
    status,
    openedAt: first.time,
    closedAt: status === 'OPEN' ? null : d.exits[d.exits.length - 1].time,
    entries: d.entries,
    exits: d.exits,
    quantity,
    avgEntry: weightedAvg(d.entries).toString(),
    avgExit: d.exits.length ? weightedAvg(d.exits).toString() : null,
    grossPnl: gross?.toString() ?? null,
    fees: fees.toString(),
    pnl: gross ? gross.minus(fees).toString() : null,
    ...(d.settlement !== undefined ? { settlement: String(d.settlement) } : {}),
    flags: [...d.flags],
  };
}

/**
 * Group fills into round-trip trades per contract: a trade starts when the
 * position leaves zero and ends when it returns to zero. A fill that flips the
 * position is split into a close and a new opening leg.
 */
export function buildTrades(fills: OptionFill[], opts: PairingOptions = {}): OptionTrade[] {
  const fee = new Decimal(opts.feePerContract ?? '0');
  const asOf = opts.asOf ?? Date.now();
  const sorted = [...fills].sort((a, b) => a.time - b.time || b.sourceRow - a.sourceRow);

  const byContract = new Map<string, OptionFill[]>();
  for (const f of sorted) {
    const list = byContract.get(f.contract.symbol) ?? [];
    list.push(f);
    byContract.set(f.contract.symbol, list);
  }

  const trades: OptionTrade[] = [];
  for (const list of byContract.values()) {
    let position = 0;
    let draft: Draft | null = null;

    for (const f of list) {
      const sign = f.side === 'BUY' ? 1 : -1;
      let remaining = f.quantity;
      const leg = (qty: number): TradeLeg => ({ fillId: f.id, quantity: qty, price: f.price, time: f.time });

      if (draft && position !== 0 && Math.sign(position) !== sign) {
        const closeQty = Math.min(remaining, Math.abs(position));
        draft.exits.push(leg(closeQty));
        position += sign * closeQty;
        remaining -= closeQty;
        if (position === 0) {
          if (remaining > 0) draft.flags.add('SPLIT_FILL');
          trades.push(finalize(draft, 'CLOSED', fee));
          draft = null;
        }
      }
      if (remaining > 0) {
        if (!draft) {
          draft = {
            contract: f.contract,
            direction: sign > 0 ? 'LONG' : 'SHORT',
            entries: [],
            exits: [],
            flags: new Set(remaining < f.quantity ? ['SPLIT_FILL'] : []),
          };
        }
        draft.entries.push(leg(remaining));
        position += sign * remaining;
      }
    }

    if (draft) {
      const expiry = expirationTime(draft.contract);
      if (expiry <= asOf) {
        const settle = isCashSettled(draft.contract) ? opts.settlements?.[settlementKey(draft.contract)] : undefined;
        draft.exits.push({
          fillId: 'EXPIRATION',
          quantity: Math.abs(position),
          price: settle === undefined ? '0' : intrinsicValue(draft.contract, settle).toString(),
          time: expiry,
          synthetic: true,
        });
        if (settle === undefined) {
          draft.flags.add('EXPIRED_ASSUMED_WORTHLESS');
        } else {
          draft.flags.add('EXPIRED_CASH_SETTLED');
          draft.settlement = settle;
        }
        trades.push(finalize(draft, 'EXPIRED', fee));
      } else {
        trades.push(finalize(draft, 'OPEN', fee));
      }
    }
  }
  return trades.sort((a, b) => a.openedAt - b.openedAt);
}
