/**
 * Gemini 链路的**代理感知 fetcher**（Gitee issue IKLTZ2）。
 *
 * ## 缺陷背景
 *
 * Gemini（Cloud Code Assist）是本插件里**少数必须过墙**的渠道：令牌端点
 * （`oauth2.googleapis.com/token`）、userinfo、Cloud Code 的 `loadCodeAssist` /
 * `retrieveQuotaSummary` 与推理端点（`cloudcode-pa.googleapis.com`）全部在墙外。
 * 而本插件此前全链路用**裸 `fetch`**（Node 内置 undici），插件内**没有任何代理入口**：
 *
 * - undici **不读** Windows WinINET 系统代理（浏览器读，所以浏览器能打开授权页）；
 * - undici **不读** `HTTP(S)_PROXY`，除非额外开启 `NODE_USE_ENV_PROXY`（Node 22.21+/24+）。
 *
 * ⇒ 症状与 `gemini-oauth.ts` 文件头第 1 条注释（「浏览器显示授权成功，但面板里账号
 * 一直不出现」）**逐字同形**，极易被误判成 `client_secret` / `redirect_uri` 问题。
 *
 * ## 为什么复用 `opencode-proxy.ts` 的 `proxyFetch` 而不是自己写
 *
 * 缺陷 IKK4BY 已实测：外部 undici 的 Dispatcher 塞进**内置** fetch 的
 * `RequestInit.dispatcher` 会在 Node 22/24 上**恒抛** `UND_ERR_INVALID_ARG`
 * （两个 undici 版本的 handler 契约不同源）。故凡要传 dispatcher 的请求
 * **必须**走 `proxyFetch`（它内部用**同源**的 undici fetch）。这与 opencode
 * 是同一份实现，故直接复用，**不**写第二份。
 *
 * ## 作用域：**仅 Gemini**，不动全局 dispatcher
 *
 * opencode2dsh 的 R1 教训：两个插件抢全局槽位会互相短路整个路由层。
 * 宿主 DSH 启动器（`@deepseek-ai/dsh-http-proxy`）已在第一个插件加载前装过全局
 * dispatcher，用户导出 `HTTPS_PROXY` 时**裸 fetch 本来就被代理覆盖** —— 本模块
 * 补的是**宿主管不到的那一格**：只有环境变量、没有插件内出口时的 per-账号配置。
 */
import { normalizeProxy } from './opencode.js';
export { normalizeProxy };
/**
 * 按**账号 id** 取该账号的代理串（读账号池字段；未配置时为空串 = 继承渠道默认）。
 */
export type GeminiProxyLookup = (accountId: string) => string;
/**
 * 按账号取 fetcher 的工厂（各调用点在**用到那一刻**解析，不预先缓存）。
 */
export type GeminiFetcherResolver = (accountId: string) => typeof fetch;
/**
 * 造「按账号取 fetcher」的解析器。
 * 统一委托给 {@link getChannelFetcher}('gemini', accountId)，遵循：
 *   账号级（支持 `'direct'` 强制直连） > 渠道级（`channels.gemini.proxy` / `C2A_PROXY_GEMINI`） > 全局默认。
 */
export declare function createGeminiFetcherResolver(lookup: GeminiProxyLookup): GeminiFetcherResolver;
/** 解析器只需池子的「按账号读代理」这一个方法（结构化类型，便于单测注入）。 */
export interface GeminiProxyPoolLike {
    geminiProxyFor(accountId: string): string;
}
/** 由 `apply()` 在池子就绪后注入（未注入 / 传 `undefined` 时仍走渠道级 / 全局配置）。 */
export declare function setGeminiProxyPool(pool: GeminiProxyPoolLike | undefined): void;
/**
 * 进程内共用的 Gemini fetcher 解析器（认证 / 续期 / 配额 / 项目 / 推理共用同一入口）。
 */
export declare const geminiFetchForAccount: GeminiFetcherResolver;
/**
 * 登录专用的 Gemini fetcher 解析器。
 * 严格遵循三层优先级：账号级 → 渠道级（`channels.gemini.proxy` / `C2A_PROXY_GEMINI`）→ 全局默认，
 * **不再借用池内其它已登录账号的代理**。
 */
export declare const geminiLoginFetchForAccount: GeminiFetcherResolver;
export declare const GEMINI_LOGIN_NETWORK_FALLBACK: string;
/** `true` = 这是个**没有可用错误码**的网络层失败（用于挑兜底文案）。 */
export declare function isBareFetchFailure(error: unknown): boolean;
export declare function geminiNetworkHint(error: unknown, aborted: boolean): string | undefined;
//# sourceMappingURL=gemini-proxy.d.ts.map