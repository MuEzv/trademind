# 决策记录（ADR）

每篇记录一个决定：背景、决定、放弃的方案、后果。决定被推翻时不删旧文，把状态改成"已被 ADR-xxxx 取代"，再写一篇新的。

| 编号 | 标题 | 日期 | 状态 |
|---|---|---|---|
| [0001](0001-scope-webull-options-intraday.md) | 范围：只做 Webull、期权、日内复盘 | 2026-12-04 | 已采纳 |
| [0002](0002-local-first-no-backend.md) | 纯前端、用户数据只存在本地 | 2026-12-04 | 已采纳 |
| [0003](0003-alpaca-market-data-spy-proxy.md) | 行情用 Alpaca 免费档，SPX 用 SPY 近似 | 2026-12-04 | 已采纳 |
| [0004](0004-no-trading-no-advice.md) | 永不下单、不给买卖建议 | 2026-12-04 | 已采纳 |
| [0005](0005-build-discipline-buy-signals.md) | 信号 / 成交流类工具买现成的，自己只做复盘和纪律 | 2026-12-04 | 已采纳 |
| [0006](0006-pause-volume-profile.md) | 暂停"0DTE 成交量分布"功能 | 2026-12-04 | 已采纳 |
| [0007](0007-expiry-cash-settlement-estimate.md) | 指数期权到期按估算结算价现金结算 | 2026-12-04 | 已采纳 |
| [0008](0008-webull-auto-sync-deferred.md) | Webull 自动同步：写进计划，暂不开发 | 2026-12-05 | 已采纳 |
| [0009](0009-multi-account-data-model.md) | 多账户：账户维度与成交 id 方案 | 2026-12-05 | 已采纳 |

新决定复制 [TEMPLATE.md](TEMPLATE.md)，编号顺延，并在上表加一行。
