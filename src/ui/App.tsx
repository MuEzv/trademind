import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import type { OptionFill } from '../core/types';
import { db, DEFAULT_SETTINGS, loadSettings, saveSettings, type Settings } from '../db/db';
import { buildTrades, type OptionTrade } from '../engine/pairing';
import type { TradeVerdict } from '../engine/verdict';
import { ImportPage } from './ImportPage';
import { ReplayPage } from './ReplayPage';
import { SummaryPage } from './SummaryPage';
import { SettingsPage } from './SettingsPage';

type Page = 'import' | 'replay' | 'summary' | 'settings';

interface AppState {
  fills: OptionFill[];
  trades: OptionTrade[];
  settings: Settings;
  verdicts: Map<string, TradeVerdict>;
  loading: boolean;
  reload: () => Promise<void>;
  updateSettings: (s: Settings) => Promise<void>;
  mergeVerdicts: (m: Map<string, TradeVerdict>) => void;
  openReplay: (date: string, tradeId?: string) => void;
  replayTarget: { date: string; tradeId?: string } | null;
}

const Ctx = createContext<AppState | null>(null);
export const useApp = () => useContext(Ctx)!;

export function App() {
  const [page, setPage] = useState<Page>('replay');
  const [fills, setFills] = useState<OptionFill[]>([]);
  const [settings, setSettings] = useState<Settings>(DEFAULT_SETTINGS);
  const [verdicts, setVerdicts] = useState<Map<string, TradeVerdict>>(new Map());
  const [loading, setLoading] = useState(true);
  const [replayTarget, setReplayTarget] = useState<AppState['replayTarget']>(null);

  const reload = useCallback(async () => {
    const [f, s] = await Promise.all([db.fills.toArray(), loadSettings()]);
    setFills(f);
    setSettings(s);
    setVerdicts(new Map());
    setLoading(false);
  }, []);

  useEffect(() => {
    reload();
    navigator.storage?.persist?.();
  }, [reload]);

  useEffect(() => {
    if (!loading && fills.length === 0) setPage('import');
  }, [loading, fills.length]);

  const trades = useMemo(
    () => buildTrades(fills, { feePerContract: settings.feePerContract }),
    [fills, settings.feePerContract],
  );

  const value: AppState = {
    fills,
    trades,
    settings,
    verdicts,
    loading,
    reload,
    replayTarget,
    updateSettings: async (s) => {
      await saveSettings(s);
      const verdictInputsChanged =
        s.thresholdPct !== settings.thresholdPct ||
        s.afterExitMinutes !== settings.afterExitMinutes ||
        s.spxSpyRatio !== settings.spxSpyRatio ||
        s.feePerContract !== settings.feePerContract;
      setSettings(s);
      if (verdictInputsChanged) setVerdicts(new Map());
    },
    mergeVerdicts: (m) =>
      setVerdicts((prev) => {
        const next = new Map(prev);
        m.forEach((v, k) => next.set(k, v));
        return next;
      }),
    openReplay: (date, tradeId) => {
      setReplayTarget({ date, tradeId });
      setPage('replay');
    },
  };

  const tabs: [Page, string][] = [
    ['import', '导入'],
    ['replay', '日内复盘'],
    ['summary', '汇总'],
    ['settings', '设置'],
  ];

  return (
    <Ctx.Provider value={value}>
      <header className="topbar">
        <div className="brand">TradeMind <span>期权日内复盘</span></div>
        <nav>
          {tabs.map(([p, label]) => (
            <button key={p} className={page === p ? 'active' : ''} onClick={() => setPage(p)}>
              {label}
            </button>
          ))}
        </nav>
      </header>
      <main>
        {loading ? (
          <p className="muted">加载中…</p>
        ) : page === 'import' ? (
          <ImportPage />
        ) : page === 'replay' ? (
          <ReplayPage />
        ) : page === 'summary' ? (
          <SummaryPage />
        ) : (
          <SettingsPage />
        )}
      </main>
      <footer className="footer">
        数据只保存在本机浏览器 · 仅供复盘，不构成投资建议 · 图表由{' '}
        <a href="https://www.tradingview.com/" target="_blank" rel="noreferrer">TradingView Lightweight Charts™</a> 提供
      </footer>
    </Ctx.Provider>
  );
}
