import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { nyClock, nyDate } from '../core/time';
import type { OptionTrade } from '../engine/pairing';
import { judgeTrade, type TradeVerdict } from '../engine/verdict';
import { priceAtFromBars, type Bar } from '../market/bars';
import { getMinuteBars } from '../market/candles';
import { chartSymbolFor } from '../market/proxy';
import { useApp } from './App';
import {
  BEAR,
  BULL,
  EXIT_COLOR,
  EXPIRED_COLOR,
  QUADRANT_INFO,
  VERDICT_COLOR,
  VERDICT_LABEL,
  actionLabel,
  biasLabel,
  contractLong,
  describeTrade,
  duration,
  exitLabel,
  expiryBadge,
  holdMinutes,
  money,
  pct,
  pnlClass,
  price,
} from './format';
import { ReplayChart } from './ReplayChart';
import { NoteEditor } from './NoteEditor';
import { Term } from './Term';

export function ReplayPage() {
  const { trades, settings, verdicts, mergeVerdicts, replayTarget, notes } = useApp();

  const days = useMemo(() => {
    const m = new Map<string, { pnl: number; count: number }>();
    for (const t of trades) {
      const d = nyDate(t.openedAt);
      const cur = m.get(d) ?? { pnl: 0, count: 0 };
      cur.pnl += Number(t.pnl ?? 0);
      cur.count++;
      m.set(d, cur);
    }
    return [...m.entries()].sort((a, b) => b[0].localeCompare(a[0]));
  }, [trades]);

  const [date, setDate] = useState<string | null>(replayTarget?.date ?? null);
  const [selectedId, setSelectedId] = useState<string | null>(replayTarget?.tradeId ?? null);
  // Phones default to 5-minute bars: a full session of 1-minute bars is too dense on a narrow screen.
  const [interval, setInterval] = useState<1 | 5>(() =>
    window.matchMedia('(max-width: 720px)').matches ? 5 : settings.defaultInterval,
  );
  const [extended, setExtended] = useState(settings.showExtendedHours);
  const [symbol, setSymbol] = useState<string | null>(null);
  const [bars, setBars] = useState<Bar[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (replayTarget) {
      setDate(replayTarget.date);
      setSelectedId(replayTarget.tradeId ?? null);
    }
  }, [replayTarget]);

  useEffect(() => {
    if (!date && days.length) setDate(days[0][0]);
  }, [date, days]);

  const dayTrades = useMemo(() => trades.filter((t) => date && nyDate(t.openedAt) === date), [trades, date]);

  const symbols = useMemo(() => {
    const m = new Map<string, OptionTrade[]>();
    for (const t of dayTrades) {
      const s = chartSymbolFor(t.contract.underlying, settings.spxSpyRatio).symbol;
      m.set(s, [...(m.get(s) ?? []), t]);
    }
    return [...m.entries()].sort((a, b) => b[1].length - a[1].length);
  }, [dayTrades, settings.spxSpyRatio]);

  useEffect(() => {
    const sel = dayTrades.find((t) => t.id === selectedId);
    const preferred = sel ? chartSymbolFor(sel.contract.underlying, settings.spxSpyRatio).symbol : null;
    setSymbol((cur) => preferred ?? (symbols.some(([s]) => s === cur) ? cur : symbols[0]?.[0] ?? null));
  }, [symbols, dayTrades, selectedId, settings.spxSpyRatio]);

  const shownTrades = useMemo(() => symbols.find(([s]) => s === symbol)?.[1] ?? [], [symbols, symbol]);

  useEffect(() => {
    if (!symbol || !date) return;
    let cancelled = false;
    setBars(null);
    setError(null);
    getMinuteBars(symbol, date)
      .then((b) => {
        if (cancelled) return;
        setBars(b);
        const m = new Map<string, TradeVerdict>();
        for (const t of shownTrades) {
          m.set(t.id, judgeTrade(t, (time) => priceAtFromBars(b, time), {
            thresholdPct: settings.thresholdPct,
            afterExitMinutes: settings.afterExitMinutes,
          }));
        }
        mergeVerdicts(m);
      })
      .catch((e: Error) => !cancelled && setError(e.message));
    return () => {
      cancelled = true;
    };
    // mergeVerdicts identity changes every render; verdict inputs are listed explicitly
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [symbol, date, shownTrades, settings.thresholdPct, settings.afterExitMinutes]);

  const onSelect = useCallback((id: string) => setSelectedId(id), []);
  const listRef = useRef<HTMLDivElement>(null);

  // When a trade is picked on the chart, bring its row into view in the list.
  useEffect(() => {
    if (!selectedId) return;
    // The table (desktop) and the cards (phone) both carry the id; scroll whichever is visible.
    const rows = listRef.current?.querySelectorAll<HTMLElement>(`[data-trade-id="${CSS.escape(selectedId)}"]`) ?? [];
    [...rows].find((r) => r.offsetParent !== null)?.scrollIntoView({ block: 'nearest' });
  }, [selectedId]);
  const selected = shownTrades.find((t) => t.id === selectedId) ?? null;
  const cs = symbol ? chartSymbolFor(shownTrades[0]?.contract.underlying ?? symbol, settings.spxSpyRatio) : null;

  if (trades.length === 0) return <p className="muted page">还没有交易记录，先去“导入”页导入 Webull CSV。</p>;

  return (
    <div className="replay">
      <aside className="days">
        <div className="days-title">交易日（{days.length}）</div>
        {days.map(([d, info]) => (
          <button key={d} className={`day ${d === date ? 'active' : ''}`} onClick={() => { setDate(d); setSelectedId(null); }}>
            <span className="day-date">{d}</span>
            <span className="day-date-short">{d.slice(5)}</span>
            <span className={pnlClass(info.pnl)}>{money(info.pnl)}</span>
            <span className="muted small">{info.count} 笔</span>
          </button>
        ))}
      </aside>

      <section className="replay-main">
        {/* Pinned: toolbar, legend and chart stay visible while the list below scrolls */}
        <div className="replay-top">
        <div className="toolbar">
          <div className="tabs">
            {symbols.map(([s, list]) => (
              <button key={s} className={s === symbol ? 'active' : ''} onClick={() => { setSymbol(s); setSelectedId(null); }}>
                {s} <span className="muted small">{list.length}</span>
              </button>
            ))}
          </div>
          <div className="tabs">
            {[1, 5].map((i) => (
              <button key={i} className={interval === i ? 'active' : ''} onClick={() => setInterval(i as 1 | 5)}>
                {i} 分钟
              </button>
            ))}
            <label className="check">
              <input type="checkbox" checked={extended} onChange={(e) => setExtended(e.target.checked)} /> 盘前盘后
            </label>
          </div>
        </div>
        {cs?.isProxy && (
          <p className="note">
            <Term k="SPY近似">此图以 {cs.symbol} 近似 {shownTrades[0]?.contract.underlying}</Term>，行权价线按 ÷{cs.ratio} 换算，仅供参考。
          </p>
        )}
        <div className="legend small legend-compact">
          <span style={{ color: BULL }}>▲ 看涨</span>
          <span style={{ color: BEAR }}>▼ 看跌</span>
          <span style={{ color: EXIT_COLOR }}>● 平仓</span>
          <span style={{ color: VERDICT_COLOR.RIGHT }}>━ 对</span>
          <span style={{ color: VERDICT_COLOR.WRONG }}>━ 错</span>
          <span style={{ color: VERDICT_COLOR.FLAT }}>━ 横盘</span>
          <span>虚线 = 亏</span>
        </div>
        <div className="legend small legend-full">
          <span className="legend-group">订单：</span>
          <span style={{ color: BULL }}>▲ 看涨开仓（买 <Term k="Call" /> / 卖 <Term k="Put" />）</span>
          <span style={{ color: BEAR }}>▼ 看跌开仓（买 Put / 卖 Call）</span>
          <span style={{ color: EXIT_COLOR }}>● 平仓</span>
          <span style={{ color: EXPIRED_COLOR }}>● 到期</span>
        </div>
        <div className="legend small legend-full">
          <span className="legend-group">连线（<Term k="方向判定">判定</Term>）：</span>
          <span style={{ color: VERDICT_COLOR.RIGHT }}>━ 方向对</span>
          <span style={{ color: VERDICT_COLOR.WRONG }}>━ 方向错</span>
          <span style={{ color: VERDICT_COLOR.FLAT }}>━ 横盘</span>
          <span>实线 = 赚钱 · 虚线 = 亏钱</span>
        </div>

        {error ? (
          <div className="alert">{error}</div>
        ) : bars === null ? (
          <div className="chart placeholder">加载行情中…</div>
        ) : bars.length === 0 ? (
          <div className="chart placeholder">这一天没有 {symbol} 的行情数据</div>
        ) : (
          <ReplayChart
            bars={bars}
            interval={interval}
            showExtended={extended}
            trades={shownTrades}
            verdicts={verdicts}
            selectedId={selectedId}
            onSelect={onSelect}
            strikeRatio={cs?.ratio ?? 1}
          />
        )}
        </div>

        <div className="replay-bottom" ref={listRef}>
        {selected && (
          <div className="detail card">
            <div className="detail-head">
              <strong style={{ color: selected.bias === 'BULLISH' ? BULL : BEAR }}>{biasLabel(selected)}</strong>
              <span>{contractLong(selected)}</span>
              {verdicts.get(selected.id)?.quadrant && (
                <span className="badge" style={{ background: QUADRANT_INFO[verdicts.get(selected.id)!.quadrant!].color }}>
                  {QUADRANT_INFO[verdicts.get(selected.id)!.quadrant!].icon} {QUADRANT_INFO[verdicts.get(selected.id)!.quadrant!].label}
                </span>
              )}
              {selected.status === 'EXPIRED' && <span className="badge gray">{expiryBadge(selected)}</span>}
            </div>
            <p className="sentence">{describeTrade(selected, verdicts.get(selected.id), settings.spxSpyRatio)}</p>
            {verdicts.get(selected.id)?.quadrant && (
              <p className="muted small">{QUADRANT_INFO[verdicts.get(selected.id)!.quadrant!].hint}</p>
            )}
            <div className="legs small">
              {selected.entries.map((l, i) => (
                <span key={`e${i}`}>开 {nyClock(l.time)} ×{l.quantity} @{price(l.price)}</span>
              ))}
              {selected.exits.map((l, i) => (
                <span key={`x${i}`}>{l.synthetic ? '到期' : '平'} {nyClock(l.time)} ×{l.quantity} @{price(l.price)}</span>
              ))}
            </div>
            <NoteEditor tradeId={selected.id} />
          </div>
        )}

        {/* Phone: one card per trade; the selected card expands with its recap */}
        <div className="trade-cards">
          <div className="trade-cards-head muted small">
            <span>{shownTrades.length} 笔交易 · 点卡片在图上定位</span>
          </div>
          {shownTrades.map((t) => {
            const v = verdicts.get(t.id);
            const isSel = t.id === selectedId;
            const lineColor = v && v.verdict !== 'NO_DATA' ? VERDICT_COLOR[v.verdict] : EXPIRED_COLOR;
            const win = Number(t.pnl ?? 0) > 0;
            const n = notes.get(t.id);
            return (
              <div key={t.id} data-trade-id={t.id} className={`trade-card ${isSel ? 'selected' : ''}`}>
              <button
                type="button"
                className="tc-hit"
                aria-expanded={isSel}
                onClick={() => setSelectedId(isSel ? null : t.id)}
              >
                <div className="tc-row">
                  <span className="tc-main">
                    <span className="muted">{nyClock(t.openedAt)}</span>
                    <strong style={{ color: t.bias === 'BULLISH' ? BULL : BEAR }}>{t.bias === 'BULLISH' ? '▲ 看涨' : '▼ 看跌'}</strong>
                    <span>{t.contract.strike} {t.contract.optionType === 'CALL' ? 'Call' : 'Put'}</span>
                  </span>
                  <strong className={pnlClass(t.pnl)}>{money(t.pnl)}</strong>
                </div>
                <div className="tc-row muted small">
                  <span>
                    ×{t.quantity} · {price(t.avgEntry)} → {exitLabel(t)} · {duration(holdMinutes(t))}
                  </span>
                  <span className="tc-verdict">
                    <span className="tc-line" style={{ borderTopColor: lineColor, borderTopStyle: win ? 'solid' : 'dashed' }} />
                    {v?.quadrant ? QUADRANT_INFO[v.quadrant].label : v ? VERDICT_LABEL[v.verdict] : '—'}
                  </span>
                </div>
                {n && !isSel && <NoteSummary tags={n.tags} note={n.note} />}
                {isSel && (
                  <>
                    <p className="tc-recap">{describeTrade(t, v, settings.spxSpyRatio)}</p>
                    {v?.quadrant && <p className="muted small tc-hint">{QUADRANT_INFO[v.quadrant].hint}</p>}
                    <div className="legs small">
                      {t.entries.map((l, i) => (
                        <span key={`e${i}`}>开 {nyClock(l.time)} ×{l.quantity} @{price(l.price)}</span>
                      ))}
                      {t.exits.map((l, i) => (
                        <span key={`x${i}`}>{l.synthetic ? '到期' : '平'} {nyClock(l.time)} ×{l.quantity} @{price(l.price)}</span>
                      ))}
                    </div>
                  </>
                )}
              </button>
              {isSel && <NoteEditor tradeId={t.id} />}
              </div>
            );
          })}
        </div>

        <table className="table trades">
          <thead>
            <tr>
              <th>开仓</th>
              <th><Term k="方向判定">方向</Term></th>
              <th>操作</th>
              <th>合约</th>
              <th>张数</th>
              <th>开 / 平均价</th>
              <th>持有</th>
              <th>盈亏</th>
              <th>标的变动</th>
              <th>判定</th>
              <th>标签</th>
            </tr>
          </thead>
          <tbody>
            {shownTrades.map((t) => {
              const v = verdicts.get(t.id);
              return (
                <tr
                  key={t.id}
                  data-trade-id={t.id}
                  className={t.id === selectedId ? 'selected' : ''}
                  onClick={() => setSelectedId(t.id)}
                >
                  <td>{nyClock(t.openedAt)}</td>
                  <td style={{ color: t.bias === 'BULLISH' ? BULL : BEAR }}>{t.bias === 'BULLISH' ? '▲ 看涨' : '▼ 看跌'}</td>
                  <td>{actionLabel(t)}</td>
                  <td>{contractLong(t)}</td>
                  <td>{t.quantity}</td>
                  <td>
                    {price(t.avgEntry)} → {exitLabel(t)}
                  </td>
                  <td>{duration(holdMinutes(t))}</td>
                  <td className={pnlClass(t.pnl)}>{money(t.pnl)}</td>
                  <td>{pct(v?.movePct ?? null)}</td>
                  <td>
                    {v?.quadrant ? (
                      <span title={QUADRANT_INFO[v.quadrant].label}>
                        {QUADRANT_INFO[v.quadrant].icon} {QUADRANT_INFO[v.quadrant].label}
                      </span>
                    ) : (
                      <span className="muted">{v ? VERDICT_LABEL[v.verdict] : '—'}</span>
                    )}
                  </td>
                  <td className="tags-cell" title={notes.get(t.id)?.note || undefined}>
                    {notes.get(t.id) ? <NoteSummary tags={notes.get(t.id)!.tags} note={notes.get(t.id)!.note} /> : null}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        </div>
      </section>
    </div>
  );
}

/** Compact tags + note line shown on a trade's row or card. */
function NoteSummary({ tags, note }: { tags: string[]; note: string }) {
  return (
    <span className="note-summary small">
      {tags.map((t) => (
        <span key={t} className="tag-chip on static">{t}</span>
      ))}
      {note && <span className="muted note-text">{note}</span>}
    </span>
  );
}
