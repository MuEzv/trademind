import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { nyClock, nyDate } from '../core/time';
import type { OptionTrade } from '../engine/pairing';
import { judgeTrade, type TradeVerdict } from '../engine/verdict';
import { priceAtFromBars, type Bar } from '../market/bars';
import { getMinuteBars } from '../market/candles';
import { chartSymbolFor, groupByChartTab, scaleBars } from '../market/proxy';
import { getSpxSpyRatio } from '../market/spxRatio';
import { useApp } from './App';
import {
  BEAR,
  BULL,
  EXIT_COLOR,
  EMA_FAST_COLOR,
  EMA_SLOW_COLOR,
  EXPIRED_COLOR,
  QUADRANT_INFO,
  VWAP_COLOR,
  VERDICT_COLOR,
  VERDICT_LABEL,
  actionLabel,
  biasArrow,
  biasLabel,
  tagLabel,
  contractLong,
  describeTrade,
  duration,
  exitLabel,
  expiryBadge,
  expiryLegLabel,
  holdMinutes,
  money,
  pct,
  pnlClass,
  price,
} from './format';
import { ReplayChart } from './ReplayChart';
import { NoteEditor } from './NoteEditor';
import { AccountPicker, useAccountLabel } from './AccountPicker';
import { ALL_ACCOUNTS } from '../core/account';
import { Term } from './Term';
import { useT } from '../i18n';

export function ReplayPage() {
  const { trades: allTrades, visibleTrades: trades, settings, verdicts, mergeVerdicts, replayTarget, notes, updateSettings, accounts, accountFilter } =
    useApp();
  const tx = useT();
  const r = tx.replay;
  const accountLabel = useAccountLabel();
  /** "All accounts" view with several accounts: tag each trade with its account */
  const showAccount = accounts.length > 1 && accountFilter === ALL_ACCOUNTS;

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
  /** Chart tab: the underlying (SPX and SPY options get separate tabs) */
  const [tab, setTab] = useState<string | null>(null);
  /** Bars as drawn: proxy candles already scaled to the underlying's points */
  const [bars, setBars] = useState<Bar[] | null>(null);
  /** pending: SPX is drawn with the fallback while the day's ratio is still being estimated */
  const [scale, setScale] = useState<{ ratio: number; estimated: boolean; pending?: boolean } | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (replayTarget) {
      setDate(replayTarget.date);
      setSelectedId(replayTarget.tradeId ?? null);
    }
  }, [replayTarget]);

  // Pick the newest day when none is open yet. When the account filter changes and the open day
  // has none of its trades, move to the newest day too. Explicit jumps (Summary calendar by close
  // date, after an import) may land on a day without openings; those are left alone.
  const prevFilter = useRef(accountFilter);
  useEffect(() => {
    const filterChanged = prevFilter.current !== accountFilter;
    prevFilter.current = accountFilter;
    if (!days.length) return;
    if (!date) {
      setDate(days[0][0]);
    } else if (filterChanged && !days.some(([d]) => d === date)) {
      setDate(days[0][0]);
      setSelectedId(null);
    }
  }, [date, days, accountFilter]);

  const dayTrades = useMemo(() => trades.filter((t) => date && nyDate(t.openedAt) === date), [trades, date]);

  const tabs = useMemo(() => groupByChartTab<OptionTrade>(dayTrades), [dayTrades]);

  useEffect(() => {
    const sel = dayTrades.find((t) => t.id === selectedId);
    const preferred = sel ? sel.contract.underlying : null;
    setTab((cur) => preferred ?? (tabs.some(([s]) => s === cur) ? cur : tabs[0]?.[0] ?? null));
  }, [tabs, dayTrades, selectedId]);

  const shownTrades = useMemo(() => tabs.find(([s]) => s === tab)?.[1] ?? [], [tabs, tab]);

  useEffect(() => {
    if (!tab || !date) return;
    let cancelled = false;
    setBars(null);
    setScale(null);
    setError(null);
    const cs = chartSymbolFor(tab, settings.spxSpyRatio);
    (async () => {
      const raw = await getMinuteBars(cs.symbol, date);
      if (cancelled) return;
      // Verdicts only use % moves, so they come from the unscaled proxy bars, as in evaluate.ts.
      const m = new Map<string, TradeVerdict>();
      for (const t of shownTrades) {
        m.set(t.id, judgeTrade(t, (time) => priceAtFromBars(raw, time), {
          thresholdPct: settings.thresholdPct,
          afterExitMinutes: settings.afterExitMinutes,
        }));
      }
      mergeVerdicts(m);
      // Draw at once with the fixed / fallback ratio. Only SPX then gets a daily estimate,
      // which can take a few requests, so it replaces the fallback when it arrives.
      setScale({ ratio: cs.ratio, estimated: false, pending: tab === 'SPX' });
      setBars(scaleBars(raw, cs.ratio));
      if (tab !== 'SPX') return;
      const k = await getSpxSpyRatio(date, settings.spxSpyRatio, raw);
      if (cancelled) return;
      if (!k.estimated) {
        setScale({ ratio: cs.ratio, estimated: false }); // estimate failed: keep the fallback
        return;
      }
      setScale(k);
      setBars(scaleBars(raw, k.ratio));
    })().catch((e: Error) => !cancelled && setError(e.message));
    return () => {
      cancelled = true;
    };
    // mergeVerdicts identity changes every render; verdict inputs are listed explicitly
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab, date, shownTrades, settings.thresholdPct, settings.afterExitMinutes, settings.spxSpyRatio]);

  const onSelect = useCallback((id: string) => setSelectedId(id), []);
  const listRef = useRef<HTMLDivElement>(null);

  // When a trade is picked on the chart, bring its row into view in the list.
  useEffect(() => {
    if (!selectedId) return;
    // The table (desktop) and the cards (phone) both carry the id; scroll whichever is visible.
    const rows = listRef.current?.querySelectorAll<HTMLElement>(`[data-trade-id="${CSS.escape(selectedId)}"]`) ?? [];
    [...rows].find((r) => r.offsetParent !== null)?.scrollIntoView({ block: 'nearest' });
  }, [selectedId]);
  /** Move to the neighbouring day in the list (days are newest first: -1 = newer, +1 = older). */
  const stepDay = useCallback(
    (delta: -1 | 1) => {
      const i = days.findIndex(([d]) => d === date);
      const next = days[i + delta];
      if (i === -1 || !next) return;
      setDate(next[0]);
      setSelectedId(null);
    },
    [days, date],
  );

  // Keyboard (desktop): ← → previous / next trade, ↑ ↓ newer / older day, Esc clears the selection.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
      const el = e.target as HTMLElement | null;
      if (el && (el.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName))) return;
      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        if (shownTrades.length === 0) return;
        const i = shownTrades.findIndex((t) => t.id === selectedId);
        const next =
          i === -1
            ? e.key === 'ArrowRight' ? 0 : shownTrades.length - 1
            : Math.min(shownTrades.length - 1, Math.max(0, i + (e.key === 'ArrowRight' ? 1 : -1)));
        setSelectedId(shownTrades[next].id);
      } else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
        stepDay(e.key === 'ArrowUp' ? -1 : 1);
      } else if (e.key === 'Escape') {
        setSelectedId(null);
      } else {
        return;
      }
      e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [shownTrades, selectedId, stepDay]);

  // Keep the active day visible in the day list / chip strip when it changes.
  const daysRef = useRef<HTMLElement>(null);
  useEffect(() => {
    if (!date) return;
    daysRef.current
      ?.querySelector<HTMLElement>(`[data-date="${date}"]`)
      ?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [date]);

  // Phone: a horizontal swipe on the trade list changes day (left = older, right = newer).
  // The chart is left alone so its own pan and zoom keep working.
  const swipe = useRef<{ x: number; y: number; t: number } | null>(null);
  const onTouchStart = (e: React.TouchEvent) => {
    const el = e.target as HTMLElement;
    if (e.touches.length !== 1 || el.closest('input, textarea, .table-scroll, .note-tags')) {
      swipe.current = null;
      return;
    }
    swipe.current = { x: e.touches[0].clientX, y: e.touches[0].clientY, t: Date.now() };
  };
  const onTouchEnd = (e: React.TouchEvent) => {
    const start = swipe.current;
    swipe.current = null;
    if (!start) return;
    const dx = e.changedTouches[0].clientX - start.x;
    const dy = e.changedTouches[0].clientY - start.y;
    if (Math.abs(dx) > 70 && Math.abs(dy) < 45 && Date.now() - start.t < 700) stepDay(dx < 0 ? 1 : -1);
  };

  const selected = shownTrades.find((t) => t.id === selectedId) ?? null;
  const cs = tab ? chartSymbolFor(tab, settings.spxSpyRatio) : null;

  if (allTrades.length === 0) return <p className="muted page">{r.empty}</p>;
  // The filtered account has no trades: keep the picker reachable so the user can switch back.
  if (trades.length === 0)
    return (
      <div className="page">
        <div className="head-controls">
          <AccountPicker />
        </div>
        <p className="muted">{tx.accounts.emptyAccount}</p>
      </div>
    );

  return (
    <div className="replay">
      <aside className="days" ref={daysRef}>
        <div className="days-title">{r.days(days.length)}</div>
        {days.map(([d, info]) => (
          <button key={d} data-date={d} className={`day ${d === date ? 'active' : ''}`} onClick={() => { setDate(d); setSelectedId(null); }}>
            <span className="day-date">{d}</span>
            <span className="day-date-short">{d.slice(5)}</span>
            <span className={pnlClass(info.pnl)}>{money(info.pnl)}</span>
            <span className="muted small">{tx.common.trades(info.count)}</span>
          </button>
        ))}
      </aside>

      <section className="replay-main">
        {/* Pinned: toolbar, legend and chart stay visible while the list below scrolls */}
        <div className="replay-top">
        <div className="toolbar">
          <div className="tabs">
            {tabs.map(([s, list]) => (
              <button key={s} className={s === tab ? 'active' : ''} onClick={() => { setTab(s); setSelectedId(null); }}>
                {s} <span className="muted small">{list.length}</span>
              </button>
            ))}
          </div>
          <div className="tabs">
            <AccountPicker />
            {[1, 5].map((i) => (
              <button key={i} className={interval === i ? 'active' : ''} onClick={() => setInterval(i as 1 | 5)}>
                {r.interval(i)}
              </button>
            ))}
            <label className="check">
              <input type="checkbox" checked={extended} onChange={(e) => setExtended(e.target.checked)} /> {r.extended}
            </label>
            {/* Reference overlays; the choice is remembered in settings */}
            <button
              type="button"
              className={`overlay-toggle ${settings.showVwap ? 'active' : ''}`}
              aria-pressed={settings.showVwap}
              title={tx.glossary.VWAP[1]}
              onClick={() => updateSettings({ ...settings, showVwap: !settings.showVwap })}
            >
              VWAP
            </button>
            <button
              type="button"
              className={`overlay-toggle ${settings.showEma ? 'active' : ''}`}
              aria-pressed={settings.showEma}
              title={tx.glossary.EMA[1]}
              onClick={() => updateSettings({ ...settings, showEma: !settings.showEma })}
            >
              EMA
            </button>
          </div>
        </div>
        {tab && cs?.isProxy && (
          <p className="note">
            <Term k="SPY近似">{r.proxyNote(tab)}</Term>
            {scale &&
              (tab !== 'SPX'
                ? r.proxyScaleFixed(cs.symbol, String(scale.ratio), tab)
                : scale.estimated
                  ? r.proxyScaleEstimated(cs.symbol, scale.ratio.toFixed(4), tab)
                  : scale.pending
                    ? r.proxyScalePending(cs.symbol, String(scale.ratio), tab)
                    : r.proxyScaleFallback(cs.symbol, String(scale.ratio), tab))}
          </p>
        )}
        <div className="legend small legend-compact">
          <span style={{ color: BULL }}>{tx.common.bullArrow}</span>
          <span style={{ color: BEAR }}>{tx.common.bearArrow}</span>
          <span style={{ color: EXIT_COLOR }}>{r.legendShort.exit}</span>
          <span style={{ color: VERDICT_COLOR.RIGHT }}>{r.legendShort.right}</span>
          <span style={{ color: VERDICT_COLOR.WRONG }}>{r.legendShort.wrong}</span>
          <span style={{ color: VERDICT_COLOR.FLAT }}>{r.legendShort.flat}</span>
          <span>{r.legendShort.dashed}</span>
          {settings.showVwap && <span style={{ color: VWAP_COLOR }}>━ VWAP</span>}
          {settings.showEma && <span style={{ color: EMA_FAST_COLOR }}>━ EMA9</span>}
          {settings.showEma && <span style={{ color: EMA_SLOW_COLOR }}>┄ EMA21</span>}
        </div>
        <div className="legend small legend-full">
          <span className="legend-group">{r.legendOrders}</span>
          <span style={{ color: BULL }}>
            {r.legendBullOpen[0]}<Term k="Call" />{r.legendBullOpen[1]}<Term k="Put" />{r.legendBullOpen[2]}
          </span>
          <span style={{ color: BEAR }}>{r.legendBearOpen}</span>
          <span style={{ color: EXIT_COLOR }}>{r.legendExit}</span>
          <span style={{ color: EXPIRED_COLOR }}>{r.legendExpired}</span>
        </div>
        <div className="legend small legend-full">
          <span className="legend-group">
            {r.legendLines[0]}<Term k="方向判定">{r.legendLines[1]}</Term>{r.legendLines[2]}
          </span>
          <span style={{ color: VERDICT_COLOR.RIGHT }}>{r.legendRight}</span>
          <span style={{ color: VERDICT_COLOR.WRONG }}>{r.legendWrong}</span>
          <span style={{ color: VERDICT_COLOR.FLAT }}>{r.legendFlat}</span>
          <span>{r.legendStyle}</span>
        </div>
        {(settings.showVwap || settings.showEma) && (
          <div className="legend small legend-full">
            <span className="legend-group">{r.legendOverlays}</span>
            {settings.showVwap && <span style={{ color: VWAP_COLOR }}>━ <Term k="VWAP" /></span>}
            {settings.showEma && <span style={{ color: EMA_FAST_COLOR }}>━ <Term k="EMA">EMA 9</Term></span>}
            {settings.showEma && <span style={{ color: EMA_SLOW_COLOR }}>┄ <Term k="EMA">EMA 21</Term></span>}
          </div>
        )}

        {error ? (
          <div className="alert">{error}</div>
        ) : bars === null ? (
          <div className="chart placeholder">{r.loadingBars}</div>
        ) : bars.length === 0 ? (
          <div className="chart placeholder">{r.noBars(cs?.symbol ?? '')}</div>
        ) : (
          <ReplayChart
            bars={bars}
            interval={interval}
            showExtended={extended}
            trades={shownTrades}
            verdicts={verdicts}
            selectedId={selectedId}
            onSelect={onSelect}
            approx={cs?.isProxy ?? false}
            showVwap={settings.showVwap}
            showEma={settings.showEma}
          />
        )}
        </div>

        <div className="replay-bottom" ref={listRef} onTouchStart={onTouchStart} onTouchEnd={onTouchEnd}>
        <p className="key-hint muted small desktop-only">{r.keyHint}</p>
        {selected && (
          <div className="detail card">
            <div className="detail-head">
              <strong style={{ color: selected.bias === 'BULLISH' ? BULL : BEAR }}>{biasLabel(selected)}</strong>
              <span>{contractLong(selected)}</span>
              {showAccount && <span className="account-tag">{accountLabel(selected.accountId)}</span>}
              {verdicts.get(selected.id)?.quadrant && (
                <span className="badge" style={{ background: QUADRANT_INFO[verdicts.get(selected.id)!.quadrant!].color }}>
                  {QUADRANT_INFO[verdicts.get(selected.id)!.quadrant!].icon} {QUADRANT_INFO[verdicts.get(selected.id)!.quadrant!].label}
                </span>
              )}
              {selected.status === 'EXPIRED' && <span className="badge gray">{expiryBadge(selected)}</span>}
            </div>
            <p className="sentence">{describeTrade(selected, verdicts.get(selected.id), settings.spxSpyRatio, settings.afterExitMinutes)}</p>
            {verdicts.get(selected.id)?.quadrant && (
              <p className="muted small">{QUADRANT_INFO[verdicts.get(selected.id)!.quadrant!].hint}</p>
            )}
            <div className="legs small">
              {selected.entries.map((l, i) => (
                <span key={`e${i}`}>{tx.trade.open} {nyClock(l.time)} ×{l.quantity} @{price(l.price)}</span>
              ))}
              {selected.exits.map((l, i) => (
                <span key={`x${i}`}>{l.synthetic ? expiryLegLabel(selected) : tx.trade.close} {nyClock(l.time)} ×{l.quantity} @{price(l.price)}</span>
              ))}
            </div>
            <NoteEditor tradeId={selected.id} />
          </div>
        )}

        {/* Phone: one card per trade; the selected card expands with its recap */}
        <div className="trade-cards">
          <div className="trade-cards-head muted small">
            <span>{r.cardsHead(shownTrades.length)}</span>
            <span>{r.swipeHint}</span>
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
                    <strong style={{ color: t.bias === 'BULLISH' ? BULL : BEAR }}>{biasArrow(t)}</strong>
                    <span>{t.contract.strike} {t.contract.optionType === 'CALL' ? 'Call' : 'Put'}</span>
                    {showAccount && <span className="account-tag">{accountLabel(t.accountId)}</span>}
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
                    <p className="tc-recap">{describeTrade(t, v, settings.spxSpyRatio, settings.afterExitMinutes)}</p>
                    {v?.quadrant && <p className="muted small tc-hint">{QUADRANT_INFO[v.quadrant].hint}</p>}
                    <div className="legs small">
                      {t.entries.map((l, i) => (
                        <span key={`e${i}`}>{tx.trade.open} {nyClock(l.time)} ×{l.quantity} @{price(l.price)}</span>
                      ))}
                      {t.exits.map((l, i) => (
                        <span key={`x${i}`}>{l.synthetic ? expiryLegLabel(t) : tx.trade.close} {nyClock(l.time)} ×{l.quantity} @{price(l.price)}</span>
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
              <th>{r.col.open}</th>
              <th><Term k="方向判定">{r.col.bias}</Term></th>
              <th>{r.col.action}</th>
              <th>{r.col.contract}</th>
              <th>{r.col.qty}</th>
              <th>{r.col.prices}</th>
              <th>{r.col.hold}</th>
              <th>{r.col.pnl}</th>
              <th>{r.col.move}</th>
              <th>{r.col.verdict}</th>
              <th>{r.col.tags}</th>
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
                  <td style={{ color: t.bias === 'BULLISH' ? BULL : BEAR }}>{biasArrow(t)}</td>
                  <td>{actionLabel(t)}</td>
                  <td>
                    {contractLong(t)}
                    {showAccount && <span className="account-tag">{accountLabel(t.accountId)}</span>}
                  </td>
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
        <span key={t} className="tag-chip on static">{tagLabel(t)}</span>
      ))}
      {note && <span className="muted note-text">{note}</span>}
    </span>
  );
}
