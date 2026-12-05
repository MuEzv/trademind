import { useEffect, useRef } from 'react';
import {
  CandlestickSeries,
  ColorType,
  LineSeries,
  LineStyle,
  createChart,
  createSeriesMarkers,
  type SeriesMarker,
  type Time,
  type UTCTimestamp,
} from 'lightweight-charts';
import { nyMinuteOfDay, nyOffsetMinutes } from '../core/time';
import type { OptionTrade } from '../engine/pairing';
import type { TradeVerdict } from '../engine/verdict';
import { aggregateBars, priceAtFromBars, type Bar } from '../market/bars';
import {
  BEAR,
  BULL,
  CANDLE_DOWN,
  CANDLE_UP,
  EXIT_COLOR,
  EXPIRED_COLOR,
  VERDICT_COLOR,
  contractShort,
  money,
} from './format';

interface Props {
  bars: Bar[];
  interval: 1 | 5;
  showExtended: boolean;
  trades: OptionTrade[];
  verdicts: Map<string, TradeVerdict>;
  selectedId: string | null;
  onSelect: (id: string) => void;
  strikeRatio: number;
}

/** Lightweight Charts renders UTC; shift so the axis shows New York time. */
const toChart = (sec: number) => (sec + nyOffsetMinutes(sec * 1000) * 60) as UTCTimestamp;

export function ReplayChart({ bars, interval, showExtended, trades, verdicts, selectedId, onSelect, strikeRatio }: Props) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const session = showExtended
      ? bars
      : bars.filter((b) => {
          const m = nyMinuteOfDay(b.time * 1000);
          return m >= 570 && m < 960;
        });
    const shown = aggregateBars(session, interval);
    if (shown.length === 0) return;

    const chart = createChart(el, {
      autoSize: true,
      layout: { background: { type: ColorType.Solid, color: '#14161b' }, textColor: '#c9ccd3', attributionLogo: true },
      grid: { vertLines: { color: '#1f232b' }, horzLines: { color: '#1f232b' } },
      timeScale: { timeVisible: true, secondsVisible: false, borderColor: '#2a2f38' },
      rightPriceScale: { borderColor: '#2a2f38' },
      crosshair: { mode: 0 },
    });
    // Neutral grey candles (hollow up, filled down) so coloured trade marks stand out.
    const candles = chart.addSeries(CandlestickSeries, {
      upColor: 'rgba(0,0,0,0)',
      downColor: CANDLE_DOWN,
      borderVisible: true,
      borderUpColor: CANDLE_UP,
      borderDownColor: CANDLE_DOWN,
      wickUpColor: CANDLE_UP,
      wickDownColor: CANDLE_DOWN,
    });
    candles.setData(shown.map((b) => ({ time: toChart(b.time), open: b.open, high: b.high, low: b.low, close: b.close })));

    // Snap an instant to the start of the displayed bar that contains it.
    const snap = (ms: number): number => {
      const t = Math.floor(ms / 1000);
      let best = shown[0].time;
      for (const b of shown) {
        if (b.time <= t) best = b.time;
        else break;
      }
      return best;
    };

    const labelAll = trades.length <= 20;
    const markers: SeriesMarker<Time>[] = [];
    const openTimes = new Map<number, string>();
    for (const t of trades) {
      const selected = t.id === selectedId;
      const bull = t.bias === 'BULLISH';
      t.entries.forEach((leg, i) => {
        const time = snap(leg.time);
        if (i === 0) openTimes.set(toChart(time), t.id);
        markers.push({
          time: toChart(time),
          position: bull ? 'belowBar' : 'aboveBar',
          shape: bull ? 'arrowUp' : 'arrowDown',
          color: bull ? BULL : BEAR,
          size: selected ? 2 : 1,
          text: i === 0 && (labelAll || selected) ? `${contractShort(t)}×${t.quantity}` : '',
        });
      });
      t.exits.forEach((leg, i) => {
        const last = i === t.exits.length - 1;
        const pnlText = last && t.pnl !== null ? money(t.pnl).replace('.00', '') : '';
        markers.push({
          time: toChart(snap(leg.time)),
          position: bull ? 'aboveBar' : 'belowBar',
          shape: 'circle',
          color: leg.synthetic ? EXPIRED_COLOR : EXIT_COLOR,
          size: selected ? 1.5 : 0.8,
          text: selected ? `${leg.synthetic ? '到期 ' : ''}${pnlText}` : '',
        });
      });

      if (t.closedAt !== null) {
        const a = snap(t.openedAt);
        const b = snap(t.closedAt);
        const pa = priceAtFromBars(bars, t.openedAt);
        const pb = priceAtFromBars(bars, t.closedAt);
        if (a < b && pa !== null && pb !== null) {
          const v = verdicts.get(t.id)?.verdict;
          const win = Number(t.pnl ?? 0) > 0;
          const line = chart.addSeries(LineSeries, {
            color: v && v !== 'NO_DATA' ? VERDICT_COLOR[v] : EXPIRED_COLOR,
            lineWidth: selected ? 4 : 2,
            lineStyle: win ? LineStyle.Solid : LineStyle.Dashed,
            priceLineVisible: false,
            lastValueVisible: false,
            crosshairMarkerVisible: false,
          });
          line.setData([
            { time: toChart(a), value: pa },
            { time: toChart(b), value: pb },
          ]);
        }
      }
    }
    markers.sort((x, y) => (x.time as number) - (y.time as number));
    createSeriesMarkers(candles, markers);

    const sel = trades.find((t) => t.id === selectedId);
    if (sel) {
      candles.createPriceLine({
        price: Number(sel.contract.strike) / strikeRatio,
        color: sel.bias === 'BULLISH' ? BULL : BEAR,
        lineStyle: LineStyle.Dashed,
        lineWidth: 1,
        axisLabelVisible: true,
        title: `行权价 ${sel.contract.strike}${strikeRatio !== 1 ? ' (≈)' : ''}`,
      });
    }

    chart.subscribeClick((param) => {
      if (param.time === undefined) return;
      const clicked = param.time as number;
      let bestId: string | null = null;
      let bestGap = interval * 60 * 3;
      openTimes.forEach((id, time) => {
        const gap = Math.abs(time - clicked);
        if (gap <= bestGap) {
          bestGap = gap;
          bestId = id;
        }
      });
      if (bestId) onSelect(bestId);
    });

    chart.timeScale().fitContent();
    return () => chart.remove();
  }, [bars, interval, showExtended, trades, verdicts, selectedId, onSelect, strikeRatio]);

  return <div ref={ref} className="chart" />;
}
