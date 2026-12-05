import { useMemo, useRef, useState } from 'react';
import { nyDate } from '../core/time';
import type { Quadrant } from '../engine/verdict';
import { summarize, summarizeByTag, type AccuracyBucket } from '../engine/stats';
import { evaluateAll } from '../market/evaluate';
import { useApp } from './App';
import { Stat } from './ImportPage';
import { BEAR, BULL, QUADRANT_INFO, contractLong, money, pnlClass, ratio, biasLabel } from './format';
import { nyClock } from '../core/time';
import { Term } from './Term';

type Range = 'all' | '7' | '30' | string; // string = YYYY-MM

export function SummaryPage() {
  const { trades, verdicts, mergeVerdicts, settings, openReplay, notes } = useApp();
  const [range, setRange] = useState<Range>('all');
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [quadrant, setQuadrant] = useState<Quadrant | null>(null);
  const stopRef = useRef(false);

  const months = useMemo(
    () => [...new Set(trades.map((t) => nyDate(t.openedAt).slice(0, 7)))].sort().reverse(),
    [trades],
  );

  const inRange = useMemo(() => {
    if (range === 'all') return trades;
    if (range === '7' || range === '30') {
      const cutoff = Date.now() - Number(range) * 86_400_000;
      return trades.filter((t) => t.openedAt >= cutoff);
    }
    return trades.filter((t) => nyDate(t.openedAt).startsWith(range));
  }, [trades, range]);

  const evaluated = useMemo(() => inRange.map((trade) => ({ trade, verdict: verdicts.get(trade.id) ?? null })), [inRange, verdicts]);
  const s = useMemo(() => summarize(evaluated), [evaluated]);
  const byTag = useMemo(() => summarizeByTag(evaluated, (id) => notes.get(id)?.tags ?? []), [evaluated, notes]);
  const anyTagged = byTag.some((r) => r.tag !== '未标记');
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
        <h1>汇总</h1>
        <select value={range} onChange={(e) => setRange(e.target.value)}>
          <option value="all">全部</option>
          <option value="7">最近 7 天</option>
          <option value="30">最近 30 天</option>
          {months.map((m) => (
            <option key={m} value={m}>
              {m}
            </option>
          ))}
        </select>
      </div>

      {missing > 0 && (
        <div className="card notice">
          {progress ? (
            <>
              正在拉取行情并判定方向… {progress.done}/{progress.total} 天
              <button className="link" onClick={() => (stopRef.current = true)}>停止</button>
            </>
          ) : (
            <>
              有 {missing} 笔交易还没有方向判定（需要拉取当天行情，已拉过的会缓存）。
              <button className="primary" onClick={runEvaluation}>拉取行情并判定</button>
            </>
          )}
          {error && <div className="alert">{error}</div>}
        </div>
      )}

      <div className="stats-row">
        <Stat label="交易笔数" value={s.count} />
        <Stat label="总盈亏" value={money(s.totalPnl)} />
        <Stat label="胜率" value={ratio(s.winRate)} />
        <Stat label="平均盈利" value={money(s.avgWin)} />
        <Stat label="平均亏损" value={money(s.avgLoss)} />
      </div>

      <div className="grid2">
        <section className="card">
          <h2><Term k="方向判定">方向准确率</Term></h2>
          <BiasRow label="▲ 看涨" color={BULL} b={s.bias.BULLISH} />
          <BiasRow label="▼ 看跌" color={BEAR} b={s.bias.BEARISH} />
          <p className="muted small">准确率 = 方向对 ÷（方向对 + 方向错），横盘和无行情不计入。</p>
        </section>

        <section className="card">
          <h2>四格分类</h2>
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
                <div className="quad-num">{s.quadrants[q].count} 笔</div>
                <div className={pnlClass(s.quadrants[q].pnl)}>{money(s.quadrants[q].pnl)}</div>
              </button>
            ))}
          </div>
        </section>
      </div>

      {quadrant && (
        <section className="card">
          <h2>{QUADRANT_INFO[quadrant].icon} {QUADRANT_INFO[quadrant].label}（{quadrantTrades.length}）</h2>
          <p className="muted small">{QUADRANT_INFO[quadrant].hint} 点击一行跳到当天复盘图。</p>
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
          <h2>按标的</h2>
          <AccuracyTable rows={s.byUnderlying.map((r) => ({ key: r.underlying, ...r }))} />
        </section>
        <section className="card">
          <h2>按开仓时间段</h2>
          <AccuracyTable rows={s.byTimeBucket.filter((r) => r.count > 0).map((r) => ({ key: r.bucket, ...r }))} />
        </section>
      </div>

      <section className="card">
        <h2>按情绪标签</h2>
        {anyTagged ? (
          <>
            <p className="muted small">一笔交易可以有多个标签，会分别计入每个标签。</p>
            <div className="table-scroll">
              <table className="table">
                <thead>
                  <tr>
                    <th />
                    <th>笔数</th>
                    <th>胜率</th>
                    <th>方向准确率</th>
                    <th>盈亏</th>
                    <th>平均每笔</th>
                  </tr>
                </thead>
                <tbody>
                  {byTag.map((r) => (
                    <tr key={r.tag}>
                      <td>{r.tag}</td>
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
          <p className="muted small">还没有给交易打标签。在“日内复盘”里点开一笔交易，选“计划内 / 冲动 / 追涨 / 报复性交易 / 犹豫”，这里就会按标签对比盈亏和胜率。</p>
        )}
      </section>

      <section className="card">
        <h2>盈亏日历</h2>
        <Calendar days={s.byDay} onPick={(d) => openReplay(d)} />
      </section>
    </div>
  );
}

function BiasRow({ label, color, b }: { label: string; color: string; b: AccuracyBucket }) {
  const acc = b.accuracy ?? 0;
  return (
    <div className="bias-row">
      <span style={{ color, width: 70 }}>{label}</span>
      <div className="bar">
        <div style={{ width: `${acc * 100}%`, background: color }} />
      </div>
      <span className="bias-num">{ratio(b.accuracy)}</span>
      <span className="muted small">
        对 {b.right} · 错 {b.wrong} · 横盘 {b.flat} · 共 {b.count} 笔 · <span className={pnlClass(b.pnl)}>{money(b.pnl)}</span>
      </span>
    </div>
  );
}

function AccuracyTable({ rows }: { rows: ({ key: string } & AccuracyBucket)[] }) {
  return (
    <div className="table-scroll">
    <table className="table">
      <thead>
        <tr>
          <th />
          <th>笔数</th>
          <th>方向对 / 错</th>
          <th>准确率</th>
          <th>盈亏</th>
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

function Calendar({ days, onPick }: { days: { date: string; pnl: number; count: number }[]; onPick: (d: string) => void }) {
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
              {['日', '一', '二', '三', '四', '五', '六'].map((w) => (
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
                    onClick={() => onPick(date)}
                    title={info ? `${date}：${money(info.pnl)}，${info.count} 笔` : date}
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
