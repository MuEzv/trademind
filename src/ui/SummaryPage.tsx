import { useCallback, useMemo, useRef, useState } from 'react';
import { nyDate } from '../core/time';
import type { Quadrant } from '../engine/verdict';
import type { OptionTrade } from '../engine/pairing';
import { summarize, summarizeByAccount, summarizeByTag, UNKNOWN_ACCOUNT, type AccuracyBucket, type DayRow, type TagRow } from '../engine/stats';
import { evaluateAll } from '../market/evaluate';
import { useApp } from './App';
import { Stat } from './ImportPage';
import { BEAR, BULL, QUADRANT_INFO, tagLabel, timeBucketLabel, contractLong, money, pnlClass, ratio, biasLabel } from './format';
import { nyClock } from '../core/time';
import { Term } from './Term';
import { useT } from '../i18n';
import { UNTAGGED } from '../engine/stats';
import { ALL_ACCOUNTS } from '../core/account';
import { AccountPicker, useAccountLabel } from './AccountPicker';

type Range = 'all' | '7' | '30' | string; // string = YYYY-MM

export function SummaryPage() {
  const { visibleTrades: trades, verdicts, mergeVerdicts, settings, updateSettings, openReplay, notes, accounts, accountFilter, setAccountFilter } =
    useApp();
  const accountLabel = useAccountLabel();
  const dayBy = settings.dayBy;
  // The time a trade counts at for ranges and months: when it opened, or when it was last closed.
  const when = useCallback((t: OptionTrade) => (dayBy === 'close' ? (t.closedAt ?? t.openedAt) : t.openedAt), [dayBy]);
  const tx = useT();
  const m = tx.summary;
  const [pickedRange, setRange] = useState<Range>('all');
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [quadrant, setQuadrant] = useState<Quadrant | null>(null);
  const stopRef = useRef(false);

  const months = useMemo(
    () => [...new Set(trades.map((t) => nyDate(when(t)).slice(0, 7)))].sort().reverse(),
    [trades, when],
  );

  // A month picked under another account filter may have no trades here: fall back to all.
  const range = pickedRange.length === 7 && !months.includes(pickedRange) ? 'all' : pickedRange;

  const inRange = useMemo(() => {
    if (range === 'all') return trades;
    if (range === '7' || range === '30') {
      const cutoff = Date.now() - Number(range) * 86_400_000;
      return trades.filter((t) => when(t) >= cutoff);
    }
    return trades.filter((t) => nyDate(when(t)).startsWith(range));
  }, [trades, range, when]);

  const evaluated = useMemo(() => inRange.map((trade) => ({ trade, verdict: verdicts.get(trade.id) ?? null })), [inRange, verdicts]);
  const s = useMemo(() => summarize(evaluated, dayBy), [evaluated, dayBy]);
  const byTag = useMemo(() => summarizeByTag(evaluated, (id) => notes.get(id)?.tags ?? []), [evaluated, notes]);
  const byFlow = useMemo(() => summarizeByTag(evaluated, (id) => notes.get(id)?.tags ?? [], 'flow'), [evaluated, notes]);
  // Per-account split, only in the "all accounts" view with several accounts.
  const byAccount = useMemo(
    () =>
      accounts.length > 1 && accountFilter === ALL_ACCOUNTS
        ? summarizeByAccount(evaluated, accounts.map((a) => a.id))
        : [],
    [evaluated, accounts, accountFilter],
  );
  const judgedCount = evaluated.filter((e) => e.trade.pnl !== null && e.verdict).length;
  const missing = s.count - judgedCount;

  async function runEvaluation() {
    setError(null);
    stopRef.current = false;
    const todo = inRange.filter((t) => t.closedAt !== null && !verdicts.has(t.id));
    try {
      const result = await evaluateAll(todo, settings, (done, total) => setProgress({ done, total }), () => stopRef.current);
      mergeVerdicts(result);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setProgress(null);
    }
  }

  const quadrantTrades = quadrant ? evaluated.filter((e) => e.verdict?.quadrant === quadrant) : [];

  return (
    <div className="page">
      <div className="page-head">
        <h1>{m.title}</h1>
        <div className="head-controls">
          <AccountPicker />
          <div className="seg-switch" role="group" aria-label={m.dayBy} title={dayBy === 'close' ? m.dayByCloseNote : m.dayByOpenNote}>
            {(['open', 'close'] as const).map((d) => (
              <button
                key={d}
                type="button"
                className={dayBy === d ? 'active' : ''}
                aria-pressed={dayBy === d}
                onClick={() => updateSettings({ ...settings, dayBy: d })}
              >
                {d === 'open' ? m.dayByOpen : m.dayByClose}
              </button>
            ))}
          </div>
          <select value={range} onChange={(e) => setRange(e.target.value)}>
            <option value="all">{m.rangeAll}</option>
            <option value="7">{m.range7}</option>
            <option value="30">{m.range30}</option>
            {months.map((m) => (
              <option key={m} value={m}>
                {m}
              </option>
            ))}
          </select>
        </div>
      </div>
      <p className="muted small day-by-note">{dayBy === 'close' ? m.dayByCloseNote : m.dayByOpenNote}</p>

      {missing > 0 && (
        <div className="card notice">
          {progress ? (
            <>
              {m.evaluating(progress.done, progress.total)}
              <button className="link" onClick={() => (stopRef.current = true)}>{m.stop}</button>
            </>
          ) : (
            <>
              {m.missing(missing)}
              <button className="primary" onClick={runEvaluation}>{m.evaluate}</button>
            </>
          )}
          {error && <div className="alert">{error}</div>}
        </div>
      )}

      <div className="stats-row">
        <Stat label={m.statCount} value={s.count} />
        <Stat label={m.statPnl} value={money(s.totalPnl)} />
        <Stat label={m.statWinRate} value={ratio(s.winRate)} />
        <Stat label={m.statAvgWin} value={money(s.avgWin)} />
        <Stat label={m.statAvgLoss} value={money(s.avgLoss)} />
      </div>

      {byAccount.length > 0 && (
        <section className="card">
          <h2>{tx.accounts.byAccount}</h2>
          <p className="muted small">{tx.accounts.byAccountNote}</p>
          <div className="table-scroll">
            <table className="table">
              <thead>
                <tr>
                  <th>{tx.accounts.colAccount}</th>
                  <th>{m.colCount}</th>
                  <th>{m.colWinRate}</th>
                  <th>{m.colPnl}</th>
                </tr>
              </thead>
              <tbody>
                {byAccount.map((r) => (
                  <tr
                    key={r.accountId}
                    className={r.accountId === UNKNOWN_ACCOUNT ? 'no-click' : undefined}
                    onClick={() => r.accountId !== UNKNOWN_ACCOUNT && setAccountFilter(r.accountId)}
                  >
                    <td>{accountLabel(r.accountId)}</td>
                    <td>{r.count}</td>
                    <td>{ratio(r.winRate)}</td>
                    <td className={pnlClass(r.pnl)}>{money(r.pnl)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      <div className="grid2">
        <section className="card">
          <h2><Term k="方向判定">{m.accuracy}</Term></h2>
          <BiasRow label={tx.common.bullArrow} color={BULL} b={s.bias.BULLISH} />
          <BiasRow label={tx.common.bearArrow} color={BEAR} b={s.bias.BEARISH} />
          <p className="muted small">{m.accuracyNote}</p>
        </section>

        <section className="card">
          <h2>{m.quadrants}</h2>
          <div className="quadrants">
            {(['RIGHT_WIN', 'RIGHT_LOSS', 'WRONG_WIN', 'WRONG_LOSS', 'FLAT_WIN', 'FLAT_LOSS'] as Quadrant[]).map((q) => (
              <button
                key={q}
                className={`quad ${quadrant === q ? 'active' : ''}`}
                style={{ borderColor: QUADRANT_INFO[q].color }}
                onClick={() => setQuadrant(quadrant === q ? null : q)}
                title={QUADRANT_INFO[q].hint}
              >
                <div>{QUADRANT_INFO[q].icon} {QUADRANT_INFO[q].label}</div>
                <div className="quad-num">{tx.common.trades(s.quadrants[q].count)}</div>
                <div className={pnlClass(s.quadrants[q].pnl)}>{money(s.quadrants[q].pnl)}</div>
              </button>
            ))}
          </div>
        </section>
      </div>

      {quadrant && (
        <section className="card">
          <h2>{QUADRANT_INFO[quadrant].icon} {m.quadrantList(QUADRANT_INFO[quadrant].label, quadrantTrades.length)}</h2>
          <p className="muted small">{m.quadrantHint(QUADRANT_INFO[quadrant].hint)}</p>
          <div className="table-scroll">
          <table className="table">
            <tbody>
              {quadrantTrades.slice(0, 200).map(({ trade, verdict }) => (
                <tr key={trade.id} onClick={() => openReplay(nyDate(trade.openedAt), trade.id)}>
                  <td>{nyDate(trade.openedAt)} {nyClock(trade.openedAt)}</td>
                  <td style={{ color: trade.bias === 'BULLISH' ? BULL : BEAR }}>{biasLabel(trade)}</td>
                  <td>{contractLong(trade)}</td>
                  <td className={pnlClass(trade.pnl)}>{money(trade.pnl)}</td>
                  <td>{verdict?.movePct?.toFixed(2)}%</td>
                </tr>
              ))}
            </tbody>
          </table>
          </div>
        </section>
      )}

      <div className="grid2">
        <section className="card">
          <h2>{m.byUnderlying}</h2>
          <AccuracyTable rows={s.byUnderlying.map((r) => ({ key: r.underlying, ...r }))} />
        </section>
        <section className="card">
          <h2>{m.byTime}</h2>
          <AccuracyTable rows={s.byTimeBucket.filter((r) => r.count > 0).map((r) => ({ ...r, key: timeBucketLabel(r.bucket) }))} />
        </section>
      </div>

      <TagTable title={m.byTag} note={m.byTagNote} empty={m.byTagEmpty} rows={byTag} />
      <TagTable title={m.byFlow} note={m.byFlowNote} empty={m.byFlowEmpty} rows={byFlow} />

      <section className="card">
        <h2>{m.calendar}</h2>
        <Calendar days={s.byDay} onPick={(d) => openReplay(d)} />
      </section>
    </div>
  );
}

function BiasRow({ label, color, b }: { label: string; color: string; b: AccuracyBucket }) {
  const m = useT().summary;
  const acc = b.accuracy ?? 0;
  return (
    <div className="bias-row">
      <span style={{ color, width: 70 }}>{label}</span>
      <div className="bar">
        <div style={{ width: `${acc * 100}%`, background: color }} />
      </div>
      <span className="bias-num">{ratio(b.accuracy)}</span>
      <span className="muted small">
        {m.biasDetail(b.right, b.wrong, b.flat, b.count)}<span className={pnlClass(b.pnl)}>{money(b.pnl)}</span>
      </span>
    </div>
  );
}

function AccuracyTable({ rows }: { rows: ({ key: string } & AccuracyBucket)[] }) {
  const m = useT().summary;
  return (
    <div className="table-scroll">
    <table className="table">
      <thead>
        <tr>
          <th />
          <th>{m.colCount}</th>
          <th>{m.colRightWrong}</th>
          <th>{m.colAccuracy}</th>
          <th>{m.colPnl}</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => (
          <tr key={r.key}>
            <td>{r.key}</td>
            <td>{r.count}</td>
            <td>
              {r.right} / {r.wrong}
            </td>
            <td>{ratio(r.accuracy)}</td>
            <td className={pnlClass(r.pnl)}>{money(r.pnl)}</td>
          </tr>
        ))}
      </tbody>
    </table>
    </div>
  );
}

function Calendar({ days, onPick }: { days: DayRow[]; onPick: (d: string) => void }) {
  const ms = useT().summary;
  const byDate = new Map(days.map((d) => [d.date, d]));
  const months = [...new Set(days.map((d) => d.date.slice(0, 7)))].sort().reverse();
  const maxAbs = Math.max(1, ...days.map((d) => Math.abs(d.pnl)));
  return (
    <div className="calendar">
      {months.map((m) => {
        const [y, mo] = m.split('-').map(Number);
        const first = new Date(Date.UTC(y, mo - 1, 1)).getUTCDay();
        const len = new Date(Date.UTC(y, mo, 0)).getUTCDate();
        const cells = [...Array(first).fill(null), ...Array.from({ length: len }, (_, i) => i + 1)];
        return (
          <div key={m} className="month">
            <div className="month-title">{m}</div>
            <div className="month-grid">
              {ms.weekdays.map((w) => (
                <div key={w} className="dow">{w}</div>
              ))}
              {cells.map((d, i) => {
                if (d === null) return <div key={`b${i}`} />;
                const date = `${m}-${String(d).padStart(2, '0')}`;
                const info = byDate.get(date);
                const alpha = info ? 0.25 + 0.75 * Math.min(1, Math.abs(info.pnl) / maxAbs) : 0;
                const bg = info ? (info.pnl >= 0 ? `rgba(38,166,154,${alpha})` : `rgba(239,83,80,${alpha})`) : undefined;
                return (
                  <button
                    key={date}
                    className={`cal-day ${info ? 'has' : ''}`}
                    style={{ background: bg }}
                    disabled={!info}
                    onClick={() => info && onPick(info.replayDate)}
                    title={info ? ms.dayTitle(date, money(info.pnl), info.count) : date}
                  >
                    <span>{d}</span>
                    {info && <span className="cal-pnl">{Math.round(info.pnl)}</span>}
                  </button>
                );
              })}
            </div>
          </div>
        );
      })}
    </div>
  );
}

/** P&L, win rate and direction accuracy per tag of one group; a hint instead while nothing is tagged. */
function TagTable({ title, note, empty, rows }: { title: string; note: string; empty: string; rows: TagRow[] }) {
  const m = useT().summary;
  const anyTagged = rows.some((r) => r.tag !== UNTAGGED);
  return (
    <section className="card">
      <h2>{title}</h2>
      {anyTagged ? (
        <>
          <p className="muted small">{note}</p>
          <div className="table-scroll">
            <table className="table">
              <thead>
                <tr>
                  <th />
                  <th>{m.colCount}</th>
                  <th>{m.colWinRate}</th>
                  <th>{m.colDirAccuracy}</th>
                  <th>{m.colPnl}</th>
                  <th>{m.colAvg}</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.tag}>
                    <td>{tagLabel(r.tag)}</td>
                    <td>{r.count}</td>
                    <td>{ratio(r.winRate)}</td>
                    <td>{ratio(r.accuracy)}</td>
                    <td className={pnlClass(r.pnl)}>{money(r.pnl)}</td>
                    <td className={pnlClass(r.pnl)}>{money(r.count ? r.pnl / r.count : null)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      ) : (
        <p className="muted small">{empty}</p>
      )}
    </section>
  );
}
