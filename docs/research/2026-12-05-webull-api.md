# Webull API 与自动同步方案（2026-12-05）

## 个人 OpenAPI（只适合自己用）

- 申请：webull.com → 头像 → Developer Console → API Keys → 申请 API 服务；需要已开户；审核约 1–2 个工作日。模拟环境几分钟内自动通过。
- App Key / App Secret **只显示一次**。注册时的权限只有"行情"和"交易"，**没有只读**。
- 2FA（默认开启）：调用 `POST /auth/tokens/create` 后，5 分钟内在 Webull App 的 OpenAPI 通知里点"授权"；令牌之后可以一直用，连续 15 天不调用失效。
- 历史订单：`GET /trading/orders/historical-orders/list`（主机 api.webull.com），参数 `account_id`、`start_time`、`end_time`、`pagination_key`；不传时间默认查最近 7 天；最早到 2018-05-21。包含期权（`legs` 数组：合约、方向、Call/Put、行权价、到期日、数量），字段有 `filled_quantity`、`filled_price`、`filled_time_at`、`status`、`order_id`。文档说明"可能因处理延迟不是实时的"。
- 限速：历史订单、订单详情各 2 次 / 2 秒。
- 签名：请求头带 app key、时间戳、nonce、签名等；文档对签名算法写法不一致（HMAC-SHA1 / SHA256），实现时以 SDK 为准。

## 给其他用户用（上线后）

| 方案 | 要点 |
|---|---|
| Webull Connect API | 官方 OAuth 2.0，面向第三方平台（文档以 TradingView、SnapTrade 为例）；用户在 Webull 登录页授权；接口路径与 Trading API 相同，只换主机名；通过业务团队申请（connect.api@webull-us.com），对个人开发者的标准未公开 |
| SnapTrade | 券商聚合 API，2025-12 与 Webull 合作，底层是 Webull OAuth；平台费约 $100/月起；成交记录每日同步一次；期权覆盖需实测；可免费试用 |
| 参照 | TradeZella 的 Webull Auto Sync：弹出 Webull 登录 + 2FA 授权（即 OAuth） |

两种方案都需要后端保存密钥和用户令牌。

## 来源

- https://developer.webull.com/apis/docs/about-open-api
- https://developer.webull.com/apis/docs/authentication/token
- https://developer.webull.com/apis/llms.txt
- https://developer.webull.com/apis/docs/connect-api/about-connect-api
- https://developer.webull.com/apis/docs/connect-api/authentication
- https://snaptrade.com/brokerage-integrations/webull-api
- https://help.tradezella.com/en/articles/11705103-webull-how-to-sync-your-webull-account-with-tradezella
