/**
 * QuWork 认证服务：浏览器登录、凭据保管与账号池对账。
 *
 * ## 为什么 `refreshable` 恒为 false
 *
 * QuWork 的模型凭据 `llm_token` **没有换发端点**（只在登录响应里下发一次）；
 * `access_token` 虽然可以 `/api/user/refresh` 换新，但它只影响积分查询，
 * 不是模型推理材料。把 `refreshable` 写 true 会让续期调度每 30 分钟打一次
 * 与模型无关的请求，也会在卡片上错误地暗示「令牌会自动续期」。
 *
 * ⇒ 与 qiniu 同型：`refresh()` / `refreshAll()` 只做有效性对账，不假装续期。
 *
 * @module src/qurwork-auth.ts
 */
import { Service, type Context } from '@deepseek-ai/cordis';
import { AccountPool } from './account-pool.js';
import { type QurworkProduct } from './qurwork-product.js';
import { fetchQurworkModels, type QurworkCredential } from './qurwork.js';
import { type QurworkBrowserLogin } from './qurwork-browser-login.js';
/** 面板只读登录状态。 */
export interface QurworkLoginStatus {
    configured: boolean;
    source?: string;
    expiresAt?: number;
    refreshable: boolean;
    refreshError?: string;
}
declare module '@deepseek-ai/cordis' {
    interface Context {
        /** QuWork 认证服务实例。 */
        qurworkAuth: QurworkAuth;
    }
}
export interface QurworkAuthOptions {
    product?: QurworkProduct;
    serviceName?: string;
    /** 单测注入：完全不起浏览器。 */
    browserLoginFactory?: (options: {
        timeoutMs?: number;
        log?: (message: string) => void;
    }) => Promise<QurworkBrowserLogin>;
    /** 单测注入：不起真实网络。 */
    fetcher?: typeof fetch;
}
/** QuWork 认证服务。 */
export declare class QurworkAuth extends Service {
    readonly product: QurworkProduct;
    readonly credentialRefName: string;
    private active;
    private readonly browserLoginFactory;
    private readonly fetcher;
    constructor(ctx: Context, options?: QurworkAuthOptions);
    /**
     * 网页登录：开可见浏览器等用户登完，读回 `quwork-chat-auth` 会话。
     *
     * 返回 `undefined` = 用户没登完（超时/关窗），**不是异常**；真失败
     * （浏览器起不来）会抛带可读文案的错误。
     */
    loginViaBrowser(options?: {
        timeoutMs?: number;
    }): Promise<QurworkCredential | undefined>;
    /** 面板状态：只看池里有没有该 provider 的凭据。 */
    status(pool?: AccountPool): Promise<QurworkLoginStatus>;
    /** 单凭据路径的「续期」：只做有效性对账，不发网络请求。 */
    refresh(): Promise<void>;
    /** 按 ref 对账指定账号（账号卡片「刷新」按钮）。 */
    refreshAccountCredential(refName: string, pool?: AccountPool, accountId?: string): Promise<void>;
    /** 批量对账（启动首轮 + 每 30 分钟）；不看 `enabled`、不按 `refreshable` 过滤。 */
    refreshAll(pool?: AccountPool): Promise<void>;
    /** 凭据是否不可用（供门控与面板用）。 */
    checkExpired(pool?: AccountPool): Promise<boolean>;
    /** 插件卸载钩子：让在途的浏览器登录循环尽快退出。 */
    stop(): void;
    /** 注销：只停后台等待，不删账号池里的凭据（没有服务端注销端点）。 */
    logout(): Promise<void>;
    /** 读一个 ref 下的凭据（不可用/非 JSON 时返回 undefined）。 */
    private readCredential;
    /**
     * 拉取模型目录（优先账号池中的可用账号，回退默认 ref）。
     * 失败返回空数组，由适配器回退内置兜底表。
     */
    fetchModels(pool?: AccountPool): Promise<Awaited<ReturnType<typeof fetchQurworkModels>>>;
}
//# sourceMappingURL=qurwork-auth.d.ts.map