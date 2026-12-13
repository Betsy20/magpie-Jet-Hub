/**
 * Today（`today` / `todayintl`）积分/套餐余额原语。
 *
 * 从 `GET /v1/pricing/status` 读取 `data.status`：
 * - `plan`: 字符串或 `{ id }`
 * - `usage.progress`: 已用百分比（0..100）
 * - `usage.resetAt`: 重置时刻（ISO 字符串，缺席时置 `expiryUnknown: true`）
 * - `usage.progressText`: 描述文本
 *
 * @module src/today-credits.ts
 */
import type { CreditBalance } from './credits.js';
import type { TodayProduct } from './today-product.js';
import type { ProviderBalanceDetail } from './provider-runtime.js';
/** 解析 `/v1/pricing/status` 中的 `data.status` 为标准 `CreditBalance`。 */
export declare function parseTodayBalanceFromStatus(status: Record<string, unknown>): CreditBalance | null;
/**
 * 查询 Today 账号剩余套餐百分比（带错误原因）。
 */
export declare function fetchTodayBalanceDetailed(product: TodayProduct, credential: unknown, fetcher?: typeof fetch): Promise<ProviderBalanceDetail>;
//# sourceMappingURL=today-credits.d.ts.map