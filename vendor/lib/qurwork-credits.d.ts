/**
 * QuWork 积分余额（`GET /api/user/self`，`llm.rrzu.com` 域）。
 *
 * ## 口径
 *
 * 上游 `data.points_entitlement`：
 *
 * ```json
 * { "total_points": "107.58", "limited_points": "0.00",
 *   "permanent_points": "107.58", "active_subscription": null }
 * ```
 *
 * - `permanent_points`：长期积分（不会过期）
 * - `limited_points`：限时积分（上游**不给**到期时刻 ⇒ `expiryUnknown`）
 * - `active_subscription`：订阅积分池（带 `remaining_points` / `expires_at`）
 *
 * ⚠️ 三者都只有「当前值」、没有初始总额 ⇒ `totalKnown: false`，
 * 面板不得显示成 `98/98`（本仓库 2026-11-05 的同型报障）。
 *
 * ## access_token 过期怎么办
 *
 * 401 时用旧 access_token 打 `/api/user/refresh` 换新（`{token, expire}`），
 * 更新凭据后重试一次；成功后经 `call.persistCredential` 落盘。**这不影响模型
 * 推理**：`llm_token` 是另一份长期材料，即使积分查不到，对话照常可用。
 *
 * @module src/qurwork-credits.ts
 */
import type { CreditBalance } from './credits.js';
import type { ProviderBalanceDetail, ProviderCallContext } from './provider-runtime.js';
import { type QurworkProduct } from './qurwork-product.js';
import { parseQurworkSelf } from './qurwork.js';
/**
 * 积分查询请求超时（毫秒），与 `credits.ts` 的签到请求**同口径**（30s）。
 *
 * ⚠️ 两个请求（`/api/user/self` 与 `/api/user/refresh`）都必须带它：原先只有
 * `await fetcher(...)` + `response.text()`，上游静默时会被 undici 默认的 ~300s
 * 连接超时拖住；而 `refreshAccessToken` 在第一次超时之后再打一次 ⇒ 极端情况下
 * 一次积分查询可拖 5–10 分钟，面板一直转圈。
 */
export declare const QURWORK_REQUEST_TIMEOUT_MS = 30000;
/** 可注入依赖（单测禁用真实网络）。 */
export interface QurworkCreditsDeps {
    readonly fetcher?: typeof fetch;
    readonly product?: QurworkProduct;
    /** 请求超时（毫秒）；缺省 {@link QURWORK_REQUEST_TIMEOUT_MS}（单测注入小值）。 */
    readonly requestTimeoutMs?: number;
}
/** 组装 `CreditBalance`（导出便于单测）。 */
export declare function buildQurworkBalance(self: ReturnType<typeof parseQurworkSelf>): CreditBalance | null;
/**
 * 查询 QuWork 积分（带失败原因）。
 *
 * `credential` 是凭据 JSON 或已解析对象；`call.accountId` / `call.accountPool`
 * 用于把刷新后的 access_token 写回**同一个账号**的 ref。
 */
export declare function fetchQurworkBalanceDetailed(credential: unknown, call: ProviderCallContext, deps?: QurworkCreditsDeps): Promise<ProviderBalanceDetail>;
//# sourceMappingURL=qurwork-credits.d.ts.map