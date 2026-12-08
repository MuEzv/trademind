# 架构

> 最后更新：2026-12-05（多账户）

## 总览

```text
用户浏览器（全部用户数据都在这里）
├── React 页面：导入 / 日内复盘 / 汇总 / 设置（中英双语）
├── 解析与计算（纯前端）：Webull CSV → 成交 → 交易配对 → 方向判定 → 汇总
├── IndexedDB（Dexie）：账户、成交、导入批次、笔记、设置、Alpaca key、行情缓存、结算价缓存
└── 行情请求 ──▶ 本机 Vite 开发服务器 /alpaca 代理（只为绕开 CORS）──▶ Alpaca 行情 API
```

- **没有自己的后端。** 用户的交易数据从不离开浏览器。
- 网络上只出现行情请求（标的 + 日期），不含任何成交数据。

## 模块

| 目录 | 职责 | 依赖规则 |
|---|---|---|
| `src/core/` | 基础类型（`OptionContract`、`OptionFill`）、纽约时区工具、账户工具（`account.ts`：成交 id 生成、账户筛选） | 不依赖其他模块 |
| `src/parsers/` | Webull CSV 解析、OCC 合约代码解析 | 只依赖 core |
| `src/engine/` | 交易配对、到期处理（作废 / 行权 / 现金结算）、方向判定、汇总统计 | **纯函数**，不依赖 UI 和存储，测试最多的地方 |
| `src/market/` | Alpaca 行情（K 线；期权 K 线统一走 `optionBars.ts`）、缓存、结算价估算（`settlement.ts`）、当日 SPX/SPY 比例估算（`spxRatio.ts`）、指标（VWAP / EMA）、指数→ETF 近似与分标签（`proxy.ts`） | 通过 `/alpaca` 代理访问网络 |
| `src/db/` | Dexie 表结构（带版本迁移）、导入 / 备份 / 清空 | |
| `src/i18n/` | 所有界面文字，`zh` / `en` 两套 | |
| `src/ui/` | React 页面和图表（TradingView Lightweight Charts） | |

## 数据流

1. **导入：** 选择账户 → CSV → `parseWebullCsv(text, batchId, accountId)` → 成交（`OptionFill`，带 `accountId`；在同一账户内按 id 去重，跨账户按指纹提示重复）→ 写入 `fills`。
2. **配对：** `buildTrades(fills, { feePerContract, settlements })`，按"账户 + 合约"分组，每个仓位从 0 到回到 0 算一笔交易；持有到到期的按规则结算。
3. **结算价：** App 发现有现金结算的指数期权到期，就在后台用期权 K 线按平价公式估算收盘价，存进 `settlements`，再重新配对。
4. **判定：** 按天拉标的 1 分钟 K 线（缓存进 `candles`），比较开平仓时的标的价格，得出方向对 / 错 / 横盘。
5. **展示：** 账户筛选（`Settings.accountFilter`，全部 / 单个账户）只作用于展示；结算价和判定对全部交易计算。复盘图按标的分标签（SPX 和 SPY 分开）。指数标签用 ETF K 线乘以比例显示成指数点位（SPX 用当日估算比例），行权价线画在真实行权价上；交易列表、汇总页。

## IndexedDB 表

| 表 | 版本 | 内容 | 进入 JSON 备份？ |
|---|---|---|---|
| `batches` | 1 | 导入批次 | 是 |
| `rawRows` | 1 | 原始 CSV 行（用于重新解析） | 否 |
| `fills` | 1 | 成交 | 是 |
| `candles` | 1 | 标的 1 分钟 K 线缓存 | 否（可重新拉取） |
| `settings` | 1 | 设置 | 是 |
| `secrets` | 2 | Alpaca key | **否**（故意排除） |
| `settlements` | 3 | 指数到期结算价估算 | 否（可重新估算） |
| `notes` | 4 | 交易笔记、情绪标签和期权 flow 标签（同存在 `tags` 里） | 是 |
| `ratios` | 5 | 每天的 SPX/SPY 比例估算（键为 SPX + 日期） | 否（可重新估算） |
| `accounts` | 6 | 账户（id 随机、永不改；名字可改）。默认账户 `default` 是虚拟的，改名后才写入记录。v6 同时给 `fills`、`batches` 加 `accountId` 索引并把旧数据标为 `default`，主键不变 | 是 |

JSON 备份当前为 version 3（带 `accounts`）；version 1、2 仍可导入，缺账户的数据归入默认账户。

**成交 id：** 默认账户为 `fingerprint#occurrence`（和多账户之前一致），其他账户为 `<accountId>~fingerprint#occurrence`，统一由 `core/account.ts` 的 `fillId()` 生成（ADR-0009）。

改表结构时新增 `this.version(n)`，不修改旧版本，并保证已有数据能迁移。

## 外部服务

| 服务 | 用途 | 限制 |
|---|---|---|
| Alpaca Market Data（免费档） | 股票 / ETF 1 分钟 K 线（SIP 历史）、期权 K 线和快照（indicative） | 最近 15 分钟的 SIP 数据查不到；期权逐笔延迟约 15 分钟；**只允许个人使用，不能再分发** |

## 已知限制

- SPX 没有免费 K 线（Alpaca 免费档实测为空），用 SPY × 当日比例近似（比例由 0DTE SPXW 期权平价公式估算，当天内波动约 1 个 SPX 点）；估算失败时用设置里的固定比例，标注"近似"。
- 结算价是估算值，界面标注"估算"。
- Webull 导出没有账户列，导入时由用户选择账户；同一文件导进两个账户只提示、不拦截。
- 行情缓存是每个浏览器各存一份；服务器端共享缓存要等购买允许再分发的商用行情（见 ADR-0003）。
