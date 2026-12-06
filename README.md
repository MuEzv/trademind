# TradeMind · Options Day-Trade Replay

**English** | [简体中文](README.zh-CN.md)

TradeMind plots your Webull options orders on the underlying's minute chart: where each bullish or bearish bet was opened and closed. At a glance you can see which calls on direction were wrong, and which ones were right but still lost money.

> Current stage: **P1 core (personal use)**. Webull only, options only, intraday replay only. All data stays in your browser.

## Three questions it answers

1. Was I right about the direction on this trade?
2. If I was right, why did I still lose? (timing, contract choice, exiting too early)
3. Overall, am I better at calling up moves or down moves? On which underlyings and at what times of day am I most often wrong?

## Features

### Import
- Drop in the options order CSV exported from Webull, preview it, then confirm. Verified with exports from the Chinese-language app; English column headers are supported but have not yet been tested with a real English export.
- Only orders that actually filled are imported; cancelled, failed and non-option rows are skipped and counted.
- Re-importing the same file, or files with overlapping date ranges, never creates duplicates.
- Each import batch can be deleted.

### Intraday replay chart
- The left panel lists every trading day with its P&L; the right panel shows the underlying's 1-minute or 5-minute candles, with optional pre- and post-market hours.
- The chart stays pinned at the top while the trade list below scrolls independently.
- The chart uses separate colour channels so nothing clashes:

| Element | Meaning | Colour |
|---|---|---|
| Candles | Underlying price | Grey (hollow = up, filled = down) |
| ▲ / ▼ | Entry: bullish (buy call, sell put) / bearish (buy put, sell call) | Bright green / pink-red |
| ● | Exit / expired worthless | White / grey |
| Line | Direction verdict: right / wrong / flat | Blue / orange / purple; solid = profit, dashed = loss |

- Click a trade (on the chart or in the list) to see its strike line, every scale-in and scale-out, and a one-sentence recap, for example:

  > At 10:32 you were bullish on SPX and bought 2 × 7305 Call at an average of 1.35. You held for 18 min while SPY (standing in for SPX) rose 0.30%; you closed at 1.80, making $90.00. Right · Profit.
- Tag a trade (planned, impulsive, chasing, revenge, hesitant) and add a one-line note; the Summary page compares P&L and win rate by tag.
- Optional VWAP and EMA 9 / 21 reference lines on the chart (toolbar toggles, off by default). Keyboard: ← → change trade, ↑ ↓ change day; on the phone, swipe the list.

### Summary
- Win rate, average win and loss, and bullish vs bearish direction accuracy.
- Four-way classification: direction right / wrong / flat × profit / loss. Click a box to list its trades and jump back to the replay chart.
- Breakdowns by underlying and by time of entry (first 30 minutes, morning, midday, afternoon, last 30 minutes).
- A P&L calendar; click a day to open its replay chart. Daily P&L can count by **open date** (default) or by **close date**, which matches the Webull app day by day: each close counts on the day it happened, and a position closed in parts over several days is split at average cost.

> The interface is available in English and Chinese. It follows your browser's language at first; switch with the 中文 / EN button in the header or under Settings. The choice is saved on that device.

## Quick start

Requires Node.js 20 or later.

```bash
git clone https://github.com/MuEzv/trademind.git
cd trademind
npm install
npm run dev
```

Open <http://localhost:5180>.

**On your phone**: run `npm run dev:lan` instead, then open `http://<your computer's LAN IP>:5180` on a phone on the same Wi-Fi. The layout switches to a phone version below 720px wide (bottom tab bar, swipeable day chips, pinned chart, trade cards). Data is stored per browser, so the phone starts empty: import the CSV there too. `dev:lan` makes the dev server reachable by every device on your network, so use it only on a network you trust.

1. **Import**: drop your Webull CSV on the 导入 (Import) page.
2. **Add a market-data key**: on 设置 → 行情 API key (Settings → Market data API key), enter your Alpaca Key ID and Secret Key and click 验证并保存 (Verify and save).
3. **Replay**: open 日内复盘 (Intraday replay) and pick a day, or click 拉取行情并判定 (Fetch data and judge) on the 汇总 (Summary) page to judge every trading day at once. Fetched days are cached on the device, so after that the Summary is complete as soon as the app opens; the button is only needed for new days.

### Exporting from Webull

Export your options orders from the order-history page in the Webull app. The file is UTF-8 encoded. Excel on a Chinese-language Windows system may show garbled characters when you double-click it, but importing still works. To view it in Excel, use Data → From Text/CSV and choose `65001: Unicode (UTF-8)` as the file origin.

### Getting a free Alpaca market-data key

1. Sign up at [alpaca.markets](https://alpaca.markets). A Paper Trading account is enough; no funding needed.
2. In the Paper account dashboard, open API Keys and click Generate New Keys.
3. Paste the Key ID and Secret Key into the Settings page.

The free plan includes full-market (SIP) historical minute bars. Its only limit is that the most recent 15 minutes can't be queried, which doesn't matter for after-the-close review.

Alternatively, copy `.env.example` to `.env.local` and put the keys there. The dev server uses them whenever the page doesn't send a key of its own.

## How it calculates

- **Order-level data**: Webull exports orders, with partial fills already merged into one row, so the average fill price and fill time are used. Fees aren't included in the export; you can estimate them per contract in Settings.
- **Trade pairing**: for each contract, a trade starts when the position leaves zero and ends when it returns to zero; scaling in and out stays within the same trade. Selling before buying is treated as a short (sell-to-open).
- **P&L**: long = (closing value − opening value) × 100 − fees; short is the reverse. All maths uses decimal arithmetic (decimal.js).
- **Expiry**: positions still open at 16:00 ET on the expiration date are valued from the underlying (needs the Alpaca key):
  - Index options (SPX, XSP, NDX, RUT) are cash-settled at an estimated settlement price.
  - Stock / ETF options (SPY, QQQ, …) use the regular-session close. In the money by at least $0.01 means a long is **exercised** into shares and a short is **assigned**; P&L counts the intrinsic value, and later moves in the shares are not included. Out of the money expires at 0. A close within 0.1% of the strike gets a "check Webull" warning.
  - Without a price, the position counts as worthless and is flagged "expired (inferred)".
- **Direction verdict**: compares the closing prices of the 1-minute bars at entry and exit. A move in the expected direction beyond the threshold (default 0.1%) is "right", beyond it the other way is "wrong", anything smaller is "flat"; accuracy excludes flat trades. The move in the 30 minutes after exit is also recorded, to hint at "closed too early" or "got out in time".
- **SPY as a stand-in for SPX**: SPXW / SPX options settle on an index, and free feeds have no index candles, so SPY (which tracks SPX almost exactly) is used for the chart and the verdict. Strike lines are converted with SPX ÷ SPY ≈ 10 (adjustable in Settings). NDX and RUT use QQQ and IWM the same way.

These are review statistics derived from your fills. They may differ from your broker's statements or tax cost basis.

## Data and privacy

- Trades, cached market data and settings are stored in your browser's IndexedDB and never uploaded to any server.
- Market-data requests to Alpaca contain only the ticker and the date, and are relayed by the local dev server to avoid browser CORS restrictions.
- Alpaca keys are stored locally in a separate table and are **never included in exported backups**.
- Clearing browser data deletes your records; export a JSON backup regularly from 设置 → 数据 (Settings → Data).
- `.gitignore` excludes every real CSV and `.env.local`; only a synthetic sample file is committed.

## Project structure

```text
src/
├── core/        shared types, US Eastern time handling
├── parsers/     Webull CSV parser, OCC option-symbol parser
├── engine/      trade pairing (FIFO), P&L, expiry, direction verdict, summary stats (pure functions)
├── market/      Alpaca minute bars, local cache, SPY proxy, batch evaluation
├── db/          IndexedDB (Dexie) schema and access
├── i18n/        Chinese and English interface text, language switch
└── ui/          Import, Intraday replay, Summary and Settings pages
tests/
├── fixtures/    synthetic Webull sample CSV (put real exports in private/, which git ignores)
├── parser.test.ts
└── engine.test.ts
```

## Scripts

| Command | What it does |
|---|---|
| `npm run dev` | Start the dev server on port 5180, including the Alpaca proxy |
| `npm test` | Run unit tests |
| `npm run typecheck` | TypeScript type check |
| `npm run build` | Production build |

If you place your own Webull export at `tests/fixtures/private/webull_options.csv`, `npm test` also runs parsing and pairing checks against your real data.

## Tech stack

Vite · React · TypeScript · [Lightweight Charts™](https://www.tradingview.com/lightweight-charts/) (TradingView) · Dexie (IndexedDB) · Papa Parse · decimal.js · Vitest

## Roadmap

- **P2 Polish (personal use)**: trade notes and emotion tags, PDT day-trade counter, exercise / assignment detection, VWAP and moving-average overlays, keyboard shortcuts.
- **P3 Launch**: static hosting, PWA, a hosted market-data proxy, user guides.
- **P4 Pricing / accounts**: free core features plus a one-time Pro purchase.
- **P5 Expansion**: moomoo, stock trades, multi-leg strategies, AI review and more.

## Disclaimer

This tool is for personal trade journaling and review only and is not investment advice. Results may differ from your broker's records; your broker's official statements take precedence.

Charts by TradingView Lightweight Charts™.
