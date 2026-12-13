/**
 * Today（`today` / `todayintl`）认证服务：凭据保管与池内元数据对账。
 *
 * Better Auth 的会话 Cookie 没有 OAuth `refresh_token` / 上游 refresh 端点，
 * 因此 `refreshable` 恒为 `false`；`refresh()` 与 `refreshAccountCredential()` 仅校验
 * 凭据存在性并完成 `AccountPool` 元数据对账（短寿命 API JWT 在请求期内存按需换取）。
 *
 * @module src/today-auth.ts
 */
import { Service, type Context } from '@deepseek-ai/cordis';
import { AccountPool } from './account-pool.js';
import { type TodayProduct } from './today-product.js';
/** 面板只读登录状态。 */
export interface TodayLoginStatus {
    configured: boolean;
    source?: string;
    expiresAt?: number;
    refreshable: boolean;
    refreshError?: string;
}
declare module '@deepseek-ai/cordis' {
    interface Context {
        /** Today（国内版）认证服务实例。 */
        todayAuth: TodayAuth;
        /** Today（国际版）认证服务实例。 */
        todayintlAuth: TodayAuth;
    }
}
export interface TodayAuthOptions {
    product?: TodayProduct;
    serviceName?: string;
}
/** Today 认证服务。 */
export declare class TodayAuth extends Service {
    readonly product: TodayProduct;
    readonly credentialRefName: string;
    constructor(ctx: Context, options?: TodayAuthOptions);
    logout(): Promise<void>;
    stop(): void;
    status(pool?: AccountPool): Promise<TodayLoginStatus>;
    refresh(): Promise<void>;
    refreshAccountCredential(refName: string, pool?: AccountPool, accountId?: string): Promise<void>;
    refreshAll(pool?: AccountPool): Promise<void>;
    checkExpired(pool?: AccountPool): Promise<boolean>;
    private readCredential;
}
//# sourceMappingURL=today-auth.d.ts.map