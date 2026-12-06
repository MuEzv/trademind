import type { ReactNode } from 'react';
import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import type { OptionFill } from '../core/types';
import { db, DEFAULT_SETTINGS, loadSettings, saveSettings, type Settings, type TradeNote } from '../db/db';
import { listAccounts, saveNote, type AccountInfo } from '../db/repo';
import { filterByAccount, resolveAccountFilter } from '../core/account';
import { setLang, useLang, useT } from '../i18n';
import { buildTrades, expirationTime, isCashSettled, settlementKey, type OptionTrade } from '../engine/pairing';
import { ensureSettlements, loadSettlements, type SettlementNeed } from '../market/settlement';
import { evaluateCached } from '../market/evaluate';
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
  /** Trader's notes and tags, by trade id */
  notes: Map<string, TradeNote>;
  saveNote: (tradeId: string, note: string, tags: string[]) => Promise<void>;
  /** All accounts, default first (always at least the default account) */
  accounts: AccountInfo[];
  reloadAccounts: () => Promise<void>;
  /** Account filter in effect: 'all' or an existing account id (see resolveAccountFilter) */
  accountFilter: string;
  setAccountFilter: (filter: string) => Promise<void>;
  /** Trades of the filtered account(s). Settlements and verdicts still cover all trades. */
  visibleTrades: OptionTrade[];
}

const Ctx = createContext<AppState | null>(null);
export const useApp = () => useContext(Ctx)!;

export function App() {
  const t = useT();
  const [page, setPage] = useState<Page>('replay');
  const [fills, setFills] = useState<OptionFill[]>([]);
  const [settings, setSettings] = useState<Settings>(DEFAULT_SETTINGS);
  const [verdicts, setVerdicts] = useState<Map<string, TradeVerdict>>(new Map());
  const [loading, setLoading] = useState(true);
  const [replayTarget, setReplayTarget] = useState<AppState['replayTarget']>(null);
  /** Estimated index settlement prices for cash-settled expirations */
  const [settlements, setSettlements] = useState<Record<string, number>>({});
  const [notes, setNotes] = useState<Map<string, TradeNote>>(new Map());
  const [accounts, setAccounts] = useState<AccountInfo[]>([]);

  const reloadAccounts = useCallback(async () => {
    setAccounts(await listAccounts());
  }, []);

  const reload = useCallback(async () => {
    const [f, s, st, n, a] = await Promise.all([
      db.fills.toArray(),
      loadSettings(),
      loadSettlements(),
      db.notes.toArray(),
      listAccounts(),
    ]);
    setAccounts(a);
    setNotes(new Map(n.map((row) => [row.tradeId, row])));
    setFills(f);
    setSettings(s);
    setSettlements(st);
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
    () => buildTrades(fills, { feePerContract: settings.feePerContract, settlements }),
    [fills, settings.feePerContract, settlements],
  );

  // Filtering is presentation only: pairing, settlements and verdicts always cover every account.
  const accountFilter = useMemo(
    () => resolveAccountFilter(settings.accountFilter, accounts.map((a) => a.id)),
    [settings.accountFilter, accounts],
  );
  const visibleTrades = useMemo(() => filterByAccount(trades, accountFilter), [trades, accountFilter]);

  // Positions held to expiration are valued from the underlying: index options at
  // an estimated cash settlement, equity / ETF options at the regular-session close
  // (exercised / assigned when in the money). Fetch missing prices in the background;
  // until then they count as worthless.
  useEffect(() => {
    const needs = new Map<string, SettlementNeed>();
    for (const t of trades) {
      if (t.status !== 'EXPIRED') continue;
      const key = settlementKey(t.contract);
      if (key in settlements) continue;
      const kind = isCashSettled(t.contract) ? 'cash' : 'close';
      // The free data feed lags by 15 minutes; wait until the close is available.
      if (kind === 'close' && Date.now() < expirationTime(t.contract) + 20 * 60_000) continue;
      const n = needs.get(key) ?? { kind, key, underlying: t.contract.underlying, root: t.contract.root, date: t.contract.expiration, strikes: [] };
      n.strikes.push(Number(t.contract.strike));
      needs.set(key, n);
    }
    if (needs.size === 0) return;
    let cancelled = false;
    ensureSettlements([...needs.values()])
      .then(async (changed) => {
        if (!changed || cancelled) return;
        setSettlements(await loadSettlements());
        setVerdicts(new Map());
      })
      .catch((e) => console.warn('Settlement estimate failed; treating as worthless:', e));
    return () => {
      cancelled = true;
    };
  }, [trades, settlements]);

  // Verdicts live only in memory, so they are empty after every start and whenever
  // a setting that affects them changes. Restore them from candles already cached
  // on this device (no network); only days never fetched still need the button.
  useEffect(() => {
    if (loading) return;
    const todo = trades.filter((t) => t.closedAt !== null && !verdicts.has(t.id));
    if (todo.length === 0) return;
    let cancelled = false;
    evaluateCached(todo, settings)
      .then((m) => {
        if (cancelled || m.size === 0) return;
        setVerdicts((prev) => {
          const next = new Map(prev);
          m.forEach((v, k) => next.has(k) || next.set(k, v));
          return next;
        });
      })
      .catch((e) => console.warn('Could not judge trades from cached candles:', e));
    return () => {
      cancelled = true;
    };
  }, [loading, trades, verdicts, settings]);

  const updateSettings = async (s: Settings) => {
    await saveSettings(s);
    const verdictInputsChanged =
      s.thresholdPct !== settings.thresholdPct ||
      s.afterExitMinutes !== settings.afterExitMinutes ||
      s.spxSpyRatio !== settings.spxSpyRatio ||
      s.feePerContract !== settings.feePerContract;
    setSettings(s);
    if (verdictInputsChanged) setVerdicts(new Map());
  };

  const value: AppState = {
    fills,
    trades,
    accounts,
    reloadAccounts,
    accountFilter,
    setAccountFilter: (filter) => updateSettings({ ...settings, accountFilter: filter }),
    visibleTrades,
    settings,
    verdicts,
    loading,
    reload,
    replayTarget,
    notes,
    saveNote: async (tradeId, note, tags) => {
      const row = await saveNote(tradeId, note, tags);
      setNotes((prev) => {
        const next = new Map(prev);
        if (row) next.set(tradeId, row);
        else next.delete(tradeId);
        return next;
      });
    },
    updateSettings,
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

  const tabs: Page[] = ['import', 'replay', 'summary', 'settings'];

  return (
    <Ctx.Provider value={value}>
      <header className="topbar">
        <div className="brand">TradeMind <span>{t.brandSub}</span></div>
        {/* Top tabs on desktop; fixed bottom tab bar on phones (see styles.css) */}
        <nav className="tabbar">
          {tabs.map((p) => (
            <button
              key={p}
              className={page === p ? 'active' : ''}
              aria-current={page === p ? 'page' : undefined}
              onClick={() => setPage(p)}
            >
              <TabIcon page={p} />
              <span className="tab-label">{t.tabs[p][0]}</span>
              <span className="tab-label-short">{t.tabs[p][1]}</span>
            </button>
          ))}
        </nav>
        <LangSwitch />
      </header>
      <main>
        {loading ? (
          <p className="muted">{t.loading}</p>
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
        {t.footer.before}{' '}
        <a href="https://www.tradingview.com/" target="_blank" rel="noreferrer">TradingView Lightweight Charts™</a> {t.footer.after}
      </footer>
    </Ctx.Provider>
  );
}

function TabIcon({ page }: { page: Page }) {
  const paths: Record<Page, ReactNode> = {
    import: <path d="M12 3v12M7 10l5 5 5-5M4 19h16" />,
    replay: (
      <>
        <path d="M4 18l5-6 4 3 7-9" />
        <path d="M4 21h16" />
      </>
    ),
    summary: (
      <>
        <rect x="4" y="12" width="4" height="8" />
        <rect x="10" y="7" width="4" height="13" />
        <rect x="16" y="4" width="4" height="16" />
      </>
    ),
    settings: (
      <>
        <circle cx="12" cy="12" r="3" />
        <path d="M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M4.9 19.1L7 17M17 7l2.1-2.1" />
      </>
    ),
  };
  return (
    <svg className="tab-icon" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
      {paths[page]}
    </svg>
  );
}

/** 中文 / EN segmented switch. The choice is kept in localStorage on this device. */
export function LangSwitch() {
  const lang = useLang();
  const t = useT();
  return (
    <div className="lang-switch" role="group" aria-label={t.lang.label}>
      {(['zh', 'en'] as const).map((l) => (
        <button key={l} type="button" lang={l === 'zh' ? 'zh-CN' : 'en'} aria-pressed={lang === l} className={lang === l ? 'active' : ''} onClick={() => setLang(l)}>
          {t.lang[l]}
        </button>
      ))}
    </div>
  );
}
