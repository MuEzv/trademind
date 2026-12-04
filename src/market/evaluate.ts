import type { Settings } from '../db/db';
import { nyDate } from '../core/time';
import type { OptionTrade } from '../engine/pairing';
import { judgeTrade, type TradeVerdict } from '../engine/verdict';
import { priceAtFromBars } from './bars';
import { getMinuteBars } from './candles';
import { chartSymbolFor } from './proxy';

export function dayKey(trade: OptionTrade, settings: Settings): string {
  return `${chartSymbolFor(trade.contract.underlying, settings.spxSpyRatio).symbol}|${nyDate(trade.openedAt)}`;
}

/** Judge one day's trades for one chart symbol. */
export async function evaluateDay(trades: OptionTrade[], symbol: string, date: string, settings: Settings) {
  const bars = await getMinuteBars(symbol, date);
  const out = new Map<string, TradeVerdict>();
  for (const t of trades) {
    out.set(
      t.id,
      judgeTrade(t, (time) => priceAtFromBars(bars, time), {
        thresholdPct: settings.thresholdPct,
        afterExitMinutes: settings.afterExitMinutes,
      }),
    );
  }
  return out;
}

/** Judge every closed trade, fetching (cached) bars one day at a time. */
export async function evaluateAll(
  trades: OptionTrade[],
  settings: Settings,
  onProgress: (done: number, total: number) => void,
  shouldStop: () => boolean = () => false,
): Promise<Map<string, TradeVerdict>> {
  const groups = new Map<string, OptionTrade[]>();
  for (const t of trades) {
    if (t.closedAt === null) continue;
    const k = dayKey(t, settings);
    groups.set(k, [...(groups.get(k) ?? []), t]);
  }
  const result = new Map<string, TradeVerdict>();
  let done = 0;
  for (const [k, group] of groups) {
    if (shouldStop()) break;
    const [symbol, date] = k.split('|');
    const day = await evaluateDay(group, symbol, date, settings);
    day.forEach((v, id) => result.set(id, v));
    onProgress(++done, groups.size);
  }
  return result;
}
