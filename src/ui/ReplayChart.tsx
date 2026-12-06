import { useEffect, useRef, useState } from 'react';
import {
  CandlestickSeries,
  ColorType,
  LineSeries,
  LineStyle,
  createChart,
  createSeriesMarkers,
  type IChartApi,
  type ISeriesApi,
  type LogicalRange,
  type SeriesMarker,
  type Time,
  type UTCTimestamp,
} from 'lightweight-charts';
import { nyMinuteOfDay, nyOffsetMinutes } from '../core/time';
import type { OptionTrade } from '../engine/pairing';
import type { TradeVerdict } from '../engine/verdict';
import { aggregateBars, priceAtFromBars, type Bar } from '../market/bars';
import { ema, sampleAtBars, sessionVwap, type LinePoint } from '../market/indicators';
import {
  BEAR,
  BULL,
  CANDLE_DOWN,
  CANDLE_UP,
  EXIT_COLOR,
  EMA_FAST_COLOR,
  EMA_SLOW_COLOR,
  EXPIRED_COLOR,
  VERDICT_COLOR,
  VWAP_COLOR,
  contractShort,
  expiryLegLabel,
  money,
} from './format';
import { tr, useLang } from '../i18n';

interface Props {
  bars: Bar[];
  interval: 1 | 5;
  showExtended: boolean;
  trades: OptionTrade[];
  verdicts: Map<string, TradeVerdict>;
  selectedId: string | null;
  onSelect: (id: string) => void;
  /** Bars come from a proxy ETF scaled to the underlying's points, so strike lines are approximate */
  approx: boolean;
  showVwap: boolean;
  showEma: boolean;
}

/** Lightweight Charts renders UTC; shift so the axis shows New York time. */
const toChart = (sec: number) => (sec + nyOffsetMinutes(sec * 1000) * 60) as UTCTimestamp;

interface Base {
  chart: IChartApi;
  candles: ISeriesApi<'Candlestick'>;
  shown: Bar[];
  compact: boolean;
  /** Snap an instant (ms) to the start (s) of the displayed bar that contains it. */
  snap: (ms: number) => number;
  /** Last time the user zoomed or panned; taps right after a gesture are ignored. */
  lastGesture: { at: number };
  /** Call before moving the view from code, so it isn't mistaken for a user gesture. */
  markProgrammatic: () => void;
  /** Set once chart.remove() has run; later cleanups must not touch the chart. */
  disposed: { current: boolean };
}

export function ReplayChart({ bars, interval, showExtended, trades, verdicts, selectedId, onSelect, approx, showVwap, showEma }: Props) {
  const ref = useRef<HTMLDivElement>(null);
  const [base, setBase] = useState<Base | null>(null);
  const lang = useLang(); // chart labels are drawn on canvas: redraw marks when the language changes
  /** View of the chart just torn down, so a rebuild over the same bar times keeps the zoom. */
  const lastView = useRef<{ key: string; range: LogicalRange } | null>(null);

  // 1. The chart and its candles. Rebuilt (and the view reset) only when the data itself changes,
  //    so zooming / panning survives selection and verdict updates.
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
    const compact = el.clientWidth < 600;

    const chart = createChart(el, {
      autoSize: true,
      layout: { background: { type: ColorType.Solid, color: '#14161b' }, textColor: '#c9ccd3', attributionLogo: true, fontSize: compact ? 10 : 12 },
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
    // Same bar times as the chart just removed (e.g. the SPX ratio estimate arrived and only
    // the price scale changed): keep the user's zoom. Anything else starts fitted.
    const viewKey = `${shown[0].time}|${shown.length}|${interval}|${showExtended}`;
    if (lastView.current?.key === viewKey) chart.timeScale().setVisibleLogicalRange(lastView.current.range);
    else chart.timeScale().fitContent();

    const snap = (ms: number): number => {
      const t = Math.floor(ms / 1000);
      let best = shown[0].time;
      for (const b of shown) {
        if (b.time <= t) best = b.time;
        else break;
      }
      return best;
    };

    const lastGesture = { at: 0 };
    let programmatic = false;
    const onRange = () => {
      if (!programmatic) lastGesture.at = Date.now();
    };
    // Ignore the range events caused by our own fitContent / setVisibleRange.
    const markProgrammatic = () => {
      programmatic = true;
      requestAnimationFrame(() => requestAnimationFrame(() => (programmatic = false)));
    };
    markProgrammatic();
    chart.timeScale().subscribeVisibleLogicalRangeChange(onRange);

    const disposed = { current: false };
    setBase({ chart, candles, shown, compact, snap, lastGesture, markProgrammatic, disposed });
    return () => {
      const range = chart.timeScale().getVisibleLogicalRange();
      lastView.current = range ? { key: viewKey, range } : null;
      setBase(null);
      // On unmount React runs this cleanup before effect 2's, so mark the chart gone first.
      disposed.current = true;
      chart.remove();
    };
  }, [bars, interval, showExtended]);

  // 2. Trade marks, lines and the strike line. Updated in place; the visible range is untouched.
  useEffect(() => {
    if (!base || base.disposed.current) return;
    const { chart, candles, compact, snap } = base;
    const dim = (color: string, isSel: boolean) => (compact && selectedId && !isSel ? `${color}55` : color);

    const labelAll = !compact && trades.length <= 20;
    const markers: SeriesMarker<Time>[] = [];
    const lines: ISeriesApi<'Line'>[] = [];
    const openTimes = new Map<number, string>();
    for (const t of trades) {
      const selected = t.id === selectedId;
      const bull = t.bias === 'BULLISH';
      // Phone: unselected trades get only their first entry arrow (the line already shows the exit).
      const sparse = compact && !selected;
      t.entries.forEach((leg, i) => {
        const time = snap(leg.time);
        if (i === 0) openTimes.set(toChart(time), t.id);
        if (sparse && i > 0) return;
        markers.push({
          time: toChart(time),
          position: bull ? 'belowBar' : 'aboveBar',
          shape: bull ? 'arrowUp' : 'arrowDown',
          color: dim(bull ? BULL : BEAR, selected),
          size: compact ? (selected ? 0.8 : 0.4) : selected ? 2 : 1,
          text: i === 0 && (labelAll || selected) ? `${contractShort(t)}×${t.quantity}` : '',
        });
      });
      t.exits.forEach((leg, i) => {
        if (sparse) return;
        const last = i === t.exits.length - 1;
        const pnlText = last && t.pnl !== null ? money(t.pnl).replace('.00', '') : '';
        markers.push({
          time: toChart(snap(leg.time)),
          position: bull ? 'aboveBar' : 'belowBar',
          shape: 'circle',
          color: dim(leg.synthetic ? EXPIRED_COLOR : EXIT_COLOR, selected),
          size: compact ? 0.6 : selected ? 1.5 : 0.8,
          text: selected ? `${leg.synthetic ? `${expiryLegLabel(t)} ` : ''}${pnlText}` : '',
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
            color: dim(v && v !== 'NO_DATA' ? VERDICT_COLOR[v] : EXPIRED_COLOR, selected),
            lineWidth: compact ? (selected ? 3 : 1) : selected ? 4 : 2,
            lineStyle: win ? LineStyle.Solid : LineStyle.Dashed,
            priceLineVisible: false,
            lastValueVisible: false,
            crosshairMarkerVisible: false,
          });
          line.setData([
            { time: toChart(a), value: pa },
            { time: toChart(b), value: pb },
          ]);
          lines.push(line);
        }
      }
    }
    markers.sort((x, y) => (x.time as number) - (y.time as number));
    const markerPlugin = createSeriesMarkers(candles, markers);

    const sel = trades.find((t) => t.id === selectedId);
    const strike = sel
      ? candles.createPriceLine({
          price: Number(sel.contract.strike),
          color: sel.bias === 'BULLISH' ? BULL : BEAR,
          lineStyle: LineStyle.Dashed,
          lineWidth: 1,
          axisLabelVisible: true,
          title: `${tr().trade.chartStrike} ${sel.contract.strike}${approx ? ' (≈)' : ''}`,
        })
      : null;

    const onClick = (param: { time?: Time }) => {
      if (param.time === undefined) return;
      // A pinch or drag on a touch screen can end with a "tap"; don't treat it as picking a trade.
      if (Date.now() - base.lastGesture.at < 500) return;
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
    };
    chart.subscribeClick(onClick);

    return () => {
      if (base.disposed.current) return;
      chart.unsubscribeClick(onClick);
      markerPlugin.detach();
      if (strike) candles.removePriceLine(strike);
      lines.forEach((l) => chart.removeSeries(l));
    };
  }, [base, bars, trades, verdicts, selectedId, onSelect, approx, interval, lang]);

  // 2b. Reference overlays (VWAP, EMA 9/21). Thin, non-interactive, and they never move the view.
  useEffect(() => {
    if (!base || base.disposed.current || (!showVwap && !showEma)) return;
    const { chart, shown } = base;
    const lines: ISeriesApi<'Line'>[] = [];
    const draw = (points: LinePoint[], color: string, width: 1 | 2, style: LineStyle) => {
      if (points.length === 0) return;
      const line = chart.addSeries(LineSeries, {
        color,
        lineWidth: width,
        lineStyle: style,
        priceLineVisible: false,
        lastValueVisible: false,
        crosshairMarkerVisible: false,
      });
      line.setData(points.map((p) => ({ time: toChart(p.time), value: p.value })));
      lines.push(line);
    };
    if (showVwap) draw(sampleAtBars(sessionVwap(bars), shown, interval), VWAP_COLOR, 2, LineStyle.Solid);
    if (showEma) {
      draw(ema(shown, 9), EMA_FAST_COLOR, 1, LineStyle.Solid);
      draw(ema(shown, 21), EMA_SLOW_COLOR, 1, LineStyle.SparseDotted);
    }
    return () => {
      if (base.disposed.current) return;
      lines.forEach((l) => chart.removeSeries(l));
    };
  }, [base, bars, interval, showVwap, showEma]);

  // 3. Phone only: when a trade is picked, zoom to it. Runs on selection change, never on its own.
  useEffect(() => {
    if (!base?.compact || base.disposed.current) return;
    const sel = trades.find((t) => t.id === selectedId);
    if (!sel) return;
    // Keep ~40 bars in view: marker size grows with bar width, so zooming in too far makes them huge.
    const pad = interval * 20 * 60;
    base.markProgrammatic();
    base.chart.timeScale().setVisibleRange({
      from: toChart(base.snap(sel.openedAt) - pad),
      to: toChart(base.snap(sel.closedAt ?? sel.openedAt) + pad),
    });
    // trades is deliberately omitted: a new array with the same selection must not move the view.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [base, selectedId]);

  return <div ref={ref} className="chart" />;
}
