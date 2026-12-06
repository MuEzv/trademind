# 辅助炒股工具与数据可行性（2026-12-04）

## 结论

- GEX、期权成交流、对冲压力这类功能，现成产品更成熟；自己做需要付费的实时 OPRA 数据，加上建模，划不来（ADR-0005）。
- "看成交量预判走向"需要实时、带主动方向的成交数据，免费数据做不到（ADR-0006）。
- 研究结论不一致：有论文发现 0DTE 带方向的 Delta 成交流在 1 分钟尺度上和 ES 走势相关；也有论文发现做市商对冲机制对预测日内波动帮助不大。没有找到单独用净权利金（net premium）做信号的有效证据。
- 研究显示散户整体在 0DTE 上净亏损（Münster 大学 2023 年研究等）。

## 现有产品（价格均为当日查询，以官网为准；多数评测来自厂商或竞品）

| 产品 | 做什么 | 价格 |
|---|---|---|
| SpotGamma | HIRO（实时对冲压力，可只看 0DTE）、TRACE（GEX 热力图）、Options Calculator | Essential $99/月（年付 $74/月）；**Alpha $299/月才有 HIRO / TRACE**；没有完整平台的试用 |
| Unusual Whales | 期权大单流、0DTE、GEX | 约 $50/月起；免费账户延迟 15 分钟，只能看 JPM、INTC、IWM、XSP |
| Cheddar Flow | 期权大单流 | 约 $85–99/月（各来源不一致） |
| Market Chameleon | 研究工具，有免费档 | 付费约 $99/月起 |
| TradeZella / Tradervue / Edgewonk | 交易日志 | 约 $19–99/月 |

## Alpaca 免费档实测（paper key）

| 项目 | 结果 |
|---|---|
| SPXW 合约 | 有；合约列表要用 `underlying_symbols=SPX` 查 |
| 0DTE 期权链快照 | `/v1beta1/options/snapshots/SPXW?expiration_date=`，带每个合约的当日成交量 |
| 逐笔成交 | `/v1beta1/options/trades`，求和与当日成交量一致 |
| 希腊值 | SPXW 没有；SPY 有 |
| 期权历史报价 | 没有（404），所以判断不了主动买卖方向 |
| OPRA 实时 | 403，需签协议并付费 |
| 免费档延迟 | 期权逐笔约 15 分钟（文档） |

## 来源

- SpotGamma：https://spotgamma.com/membership/ 、https://spotgamma.com/hiro-user-guide
- Unusual Whales：https://unusualwhales.com/lp/unusual-whales-pricing
- Alpaca：https://docs.alpaca.markets/us/v1.1/docs/real-time-option-data
- Princeton 论文：https://theses-dissertations.princeton.edu/entities/publication/61115cd1-cb09-4a8b-9230-ff488fc2a386 、https://theses-dissertations.princeton.edu/entities/publication/4a62bed4-0ad0-4c2d-87d4-72114ea4ff60
- 0DTE 散户亏损：https://neudata.co/literature-reviews/zero-day-to-expiry-options-a-losing-bet-for-retail-traders
