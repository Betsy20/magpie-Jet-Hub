/**
 * Today（`today` / `todayintl`）专用 RPC 方法处理函数。
 *
 * 对不认识的方法返回 `undefined`，让主 switch 继续分派。
 *
 * @module src/today-rpc.ts
 */
import type { Context } from '@deepseek-ai/cordis';
import type { TodayProduct } from './today-product.js';
import type { ProviderAccountEntry } from './types.js';
import { type TodayCredential } from './today.js';
export interface TodayPoolLike {
    listAccountsByProvider(provider: string): Array<{
        id: string;
        enabled: boolean;
        credentialRef: string;
        nickname?: string;
    }>;
    addAccount(entry: ProviderAccountEntry): Promise<void>;
    updateAccount(accountId: string, patch: Partial<ProviderAccountEntry>): Promise<void>;
    removeAccount(accountId: string): Promise<void>;
}
export interface RpcTodayAddAccountRequest {
    cookie: string;
    nickname?: string;
}
export interface RpcTodaySetCookieRequest {
    accountId: string;
    cookie: string;
}
export interface RpcTodaySendOtpRequest {
    email: string;
}
export interface RpcTodayVerifyOtpRequest {
    email: string;
    otp: string;
    nickname?: string;
}
export interface RpcTodayAccountResponse {
    accountId: string;
    existed: boolean;
    nickname: string;
}
export declare function todaySlotNamesOf(product: TodayProduct, credential: Pick<TodayCredential, 'user_id' | 'cookie_raw'>): {
    id: string;
    refName: string;
};
/** 处理 `today.*` / `todayintl.*` 专用 RPC 方法。 */
export declare function handleTodayRpc(ctx: Context, pool: TodayPoolLike, method: string, payload: unknown, product: TodayProduct, fetcher?: typeof fetch, options?: {
    readonly fetchFor?: (accountId: string) => typeof fetch;
}): Promise<unknown>;
//# sourceMappingURL=today-rpc.d.ts.map