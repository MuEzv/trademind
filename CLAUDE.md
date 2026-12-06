# TradeMind — project rules for Claude and subagents

Options day-trade **replay** tool: import Webull option orders (CSV), pair them into trades,
and mark each call/put entry and exit on the underlying's 1-minute chart. Solo project.
Every agent (planner, coder, tester, reviewer, debugger, documenter) reads this first.

## Hard rules (never break)

1. **Plan before code.** Any non-trivial change starts as a written plan that the user
   approves. No coding on an unapproved plan. Small fixes the user asked for directly are fine.
2. **No trading code, ever.** Never add order placement, modification or cancellation calls,
   for any broker. Broker access, if ever added, is read-only (order history only).
3. **User trade data stays on the user's device.** Fills, trades, notes and settings live in
   the browser's IndexedDB. Never send them to any server, log, analytics or third party.
   Only market data (symbol + date requests) may go over the network.
4. **Secrets never enter the bundle or git.** Alpaca keys come from the Settings page
   (IndexedDB `secrets`, excluded from JSON backups) or `.env` / `.env.local` read by the Vite
   dev proxy. Any future broker key with trading permission must stay server-side only.
5. **Real broker exports are private.** `tests/fixtures/private/` and `*.csv` are gitignored;
   never commit, print or quote real trade rows. Only synthetic fixtures
   (`tests/fixtures/webull_sample.csv`) are committed.
6. **No investment advice.** The UI shows facts about past trades, never buy/sell signals.
7. **Don't touch other sessions' uncommitted work.** Check `git status` first; stage only the
   files your task changed.

## Where things are

- **Start with `docs/README.md`.** Project docs (Chinese) live in `docs/`:
  - `docs/architecture.md`: structure, data flow, IndexedDB tables, external services
  - `docs/decisions/`: ADRs, one per decision; read the index before proposing anything that
    touches scope, architecture, data model or security
  - `docs/devlog/YYYY-MM.md`: what was done, how it was verified, what was left open
  - `docs/plans/README.md`: index and status of every plan
  - `docs/research/`: dated research notes with sources
- Product plan (source of truth for scope and phases): `E:\Project\project\TradeMind_Plan_v1.3.md`
  - §1.4 non-goals, §2 roadmap, §6 calculation rules, §12 later phases
  - §12.4 Webull auto-sync: planned, **not** to be built yet
- New plans go in `E:\Project\project\` as `TradeMind_<topic>_计划_vX.Y.md` (Chinese, user-facing)
  and get a row in `docs/plans/README.md`.

## Keeping the docs current (part of every task)

- **planner:** new plan → add it to `docs/plans/README.md`; a decision the plan depends on →
  draft an ADR from `docs/decisions/TEMPLATE.md` with status 提议中.
- **user approves** → ADR status 已采纳.
- **after merge to main** (main session or documenter): add a devlog entry (what, verification,
  open issues, commits); update `docs/architecture.md` if structure, tables or services changed;
  update the plan's status.
- **research done** → a dated note in `docs/research/` with source links.
- Never put real trade rows in docs; aggregate numbers only.

```text
src/core/      types.ts (OptionContract, OptionFill), time.ts (America/New_York helpers),
               account.ts (fill ids, account filter helpers)
src/parsers/   webull.ts (CSV → OptionFill), occ.ts (OCC symbol parsing)
src/engine/    pure functions, no UI/DB imports: pairing.ts (fills → trades, expiry,
               cash settlement), verdict.ts (direction right/wrong), stats.ts (summary)
src/market/    Alpaca access via the /alpaca proxy: alpaca.ts, candles.ts (bar cache),
               settlement.ts (index settlement estimate), spxRatio.ts (day's SPX/SPY ratio),
               optionBars.ts, evaluate.ts, indicators.ts, proxy.ts
src/db/        db.ts (Dexie schema, versioned), repo.ts (import / backup / clear)
src/i18n/      messages.ts holds every UI string in both zh and en
src/ui/        React pages: Import, Replay (+ReplayChart), Summary, Settings, AccountPicker
tests/         Vitest; real-data tests run only when tests/fixtures/private/ exists
```

## Architecture facts

- Pure front end (Vite + React + TS). No backend of our own. The Vite dev server proxies
  `/alpaca/*` to `data.alpaca.markets` only to avoid CORS.
- Storage: IndexedDB via Dexie. **Schema changes add a new `this.version(n)`; never edit an
  existing version.** Migrations must keep existing user data.
- Market data cache is per browser (`candles`, `settlements` tables). A shared server cache is
  blocked on licensing: Alpaca free data may not be redistributed (plan §7.2).
- Money and prices: `decimal.js`, stored as decimal strings. Times: epoch ms plus NY-time
  helpers in `core/time.ts`; never use the machine's local time zone.
- Index options (SPX/SPXW, XSP, NDX, RUT) are charted on an ETF proxy (`market/proxy.ts`),
  one replay tab per underlying. Proxied tabs show the ETF bars multiplied by a ratio (SPX: the
  day's ratio estimated from 0DTE SPXW put-call parity, `market/spxRatio.ts`, fallback
  Settings.spxSpyRatio; others fixed), so strike lines sit at the raw strike, marked "(≈)".
  Direction verdicts always use the unscaled ETF bars (% moves).

## Domain rules worth knowing

- Webull CSV is order-level (`已成交` / `成交均价`), no fees, no open/close flag, no account
  column. Only rows with filled quantity > 0 are imported.
- Every fill and batch has an `accountId` (Webull exports carry none; the user picks it on import).
  Fill id = `fingerprint#occurrence` for the default account and `<accountId>~fingerprint#occurrence`
  for others, where fingerprint = `symbol|side|qty|price|time`. Build ids only with
  `fillId()` in `core/account.ts` (ADR-0009). Dedupe on re-import is per account.
- A trade = position leaves zero → returns to zero, per account + contract; a flipping fill is split.
- The account filter (`Settings.accountFilter`) is display-only; settlements and verdicts run on all trades.
- Held to expiration: index options cash-settle at intrinsic value from an **estimated**
  settlement; equity options are detected as exercise / assignment; otherwise worthless.
  Estimates are always labelled as estimates in the UI.

## Working conventions

- Commands (run in `E:\Project\trademind`): `npm test`, `npm run typecheck`, `npm run dev`
  (port 5180; launch config `trademind` lives in `E:\Project\project\.claude\launch.json`).
- Engine and parser changes need Vitest tests (happy path + edge cases). UI changes are
  verified in the browser preview.
- Every user-visible string goes through `src/i18n/messages.ts` with both `zh` and `en`.
- Match the existing style: small pure functions, comments explain *why*, no new dependencies
  without a reason stated in the plan.
- Git: work on a branch, commit only when the user asks, end commit messages with the
  co-author line given in the session. Repo: `MuEzv/trademind` (private), default branch `main`.

## Team workflow

```text
explorer (map code) → planner (plan doc + draft ADR) → user approves
  → coder (implement) → tester (tests) → reviewer (diff review) → user approves commit
  → documenter (devlog, architecture, README / README.zh-CN)
debugger whenever something breaks
```

The main session orchestrates; subagents don't call each other. Hand each one the plan file
path and the exact step it owns.
