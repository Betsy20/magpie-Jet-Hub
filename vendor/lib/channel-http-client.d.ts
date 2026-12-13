/**
 * 全仓统一的按「渠道 + 可选账号」隔离的 HTTP Client 工厂。
 *
 * ## 核心不变量
 *
 * 1. **每个 `(channel, accountId)` 持有完全独立的底层传输池实例**：
 *    即使两个渠道或两个账号配置了同一个代理 URL、或同为直连，它们在连接池映射表中
 *    也各自拥有独立条目，绝不互相干扰、不共用连接池。
 * 2. **绝不触碰全局默认传输层**：绝不调用 `setGlobalDispatcher()`，绝不读取
 *    `HTTP_PROXY` / `HTTPS_PROXY` / `ALL_PROXY` / `NODE_USE_ENV_PROXY`。
 * 3. **优雅关闭与排空等待**：账号级代理变更/淘汰时对旧池调用 `close()` 放行在途流
 *    与长连接 SSE；宿主卸载或临时探测场景额外传 `graceMs` 作为有界兜底 `destroy()`。
 * 4. **精准区分传输故障与上游 HTTP 4xx/5xx**：仅连接/握手/代理 407 阶段失败会标记为代理或直连传输失败
 *    （携带 `[channel=<channel>]` 与脱敏代理地址），收到上游 HTTP 4xx/5xx 原样交回渠道协议层处理。
 * 5. **敏感信息零泄漏**：异常消息均经 {@link maskProxyPassword} 处理，绝不打印账密/Cookie/Token。
 */
import { type EffectiveProxyResolution, type LoadedNetworkConfig } from './network-config.js';
import { type IsolatedDispatcherOptions } from './opencode-proxy.js';
import type { NormalizedProxy } from './opencode.js';
export type AccountProxyLookup = (accountId: string) => string;
export interface IsolatedPoolHandle {
    close?: () => Promise<void> | void;
    destroy?: () => Promise<void> | void;
}
export interface ChannelFetchOptions {
    readonly config?: LoadedNetworkConfig;
    readonly poolAccountProxy?: string;
    readonly lookupAccountProxy?: AccountProxyLookup;
    /** 测试用：即便 globalThis.fetch 被替换，也强制使用隔离连接池走真实网络层。 */
    readonly forceIsolatedPool?: boolean;
    /** 测试或专用传输层用：自定义隔离池构造器（默认委托 `opencode-proxy` 的 `buildProxyDispatcher`）。 */
    readonly poolFactory?: (proxy: NormalizedProxy | undefined, opts?: IsolatedDispatcherOptions) => IsolatedPoolHandle;
}
export declare class ChannelTransportError extends Error {
    readonly channel: string;
    readonly kind: 'proxy_connect' | 'proxy_auth' | 'direct_connect';
    readonly proxyLabel?: string;
    constructor(kind: 'proxy_connect' | 'proxy_auth' | 'direct_connect', channel: string, message: string, options?: {
        cause?: unknown;
        proxyLabel?: string;
    });
}
/** 按渠道注册账号池的代理读取函数（在 `apply()` 中由插件接线调用）。 */
export declare function registerChannelAccountProxyLookup(channel: string, lookup: AccountProxyLookup | undefined): void;
export declare function clearChannelAccountProxyLookups(): void;
/** 替换运行配置并同步摘除已失效的池；不等在途响应排空，也不触碰路由不变的池。 */
export declare function activateChannelNetworkConfig(config: LoadedNetworkConfig, options?: {
    clearAccountOverrides?: boolean;
}): void;
/**
 * 优雅淘汰指定 `(channel, accountId)` 之前缓存的隔离连接池。
 * 账号级代理变更或删号时调用：从活跃表摘除并调用 `close()`（可选传 `graceMs` 兜底 `destroy()`）。
 */
export declare function evictAccountTransports(channel: string, accountId?: string, graceMs?: number): Promise<void[]>;
/** 清空并优雅关闭全仓全部渠道/账号的独立连接池（插件卸载 / 进程关闭时调用）。 */
export declare function closeAllChannelTransports(graceMs?: number): Promise<void>;
/** 返回当前活跃隔离连接池数量（按渠道可选过滤，测试/诊断用）。 */
export declare function activeChannelPoolCount(channel?: string): number;
/** 计算给定 `(channel, accountId, targetUrl)` 的有效路由决策（可供诊断端点复用）。 */
export declare function resolveChannelRoute(channel: string, accountId?: string, targetUrl?: string | URL, options?: ChannelFetchOptions): EffectiveProxyResolution;
/** 为一次性探测构建独立路径，既不查真实缓存，也不向其中写入临时传输。 */
export declare function createTemporaryChannelFetcher(channel: string, config: LoadedNetworkConfig, effective: EffectiveProxyResolution): {
    fetcher: typeof fetch;
    close: () => Promise<void>;
};
/**
 * 获取 `(channel, accountId)` 专属的独立传输池实例。
 * 同一 `(channel, accountId)` 路由变更时自动优雅淘汰旧池，同时允许代理池与 `noProxy` 直连旁路池共存并受 LRU 上限约束。
 */
export declare function getChannelTransport(channel: string, accountId?: string, targetUrl?: string | URL, options?: ChannelFetchOptions): {
    transport: IsolatedPoolHandle;
    effective: EffectiveProxyResolution;
};
/**
 * 判断全局 `fetch` 是否仅在测试环境中被单测替身（如 `vi.stubGlobal('fetch', ...)`）替换。
 *
 * ## 谁有资格走这条全局 `fetch` 旁路
 * - **仅限单测运行时**（`VITEST === 'true' | '1'` 或 `NODE_ENV === 'test'`）下被显式替换或 mock 的 `globalThis.fetch`；
 * - **生产环境恒返回 `false`**：即便宿主其他插件、框架补丁或 `undici.install()` 在运行期包装/替换了全局 `fetch`，
 *   也不允许绕过本模块的隔离直连传输层，从而守住国内渠道免疫环境代理及按 `(channel, accountId)` 隔离连接池的不变量。
 */
export declare function isGlobalFetchStubbed(): boolean;
/**
 * 统一出网执行器：根据 `(channel, accountId)` 路由选择代理或直连，使用隔离连接池发请求。
 */
export declare function channelFetch(channel: string, accountId: string, input: string | URL, init?: RequestInit, options?: ChannelFetchOptions): Promise<Response>;
/**
 * 统一入口：为指定 `(channel, accountId)` 创建符合 `typeof fetch` 签名的绑定客户端。
 */
export declare function getChannelFetcher(channel: string, accountId?: string, options?: ChannelFetchOptions): typeof fetch;
//# sourceMappingURL=channel-http-client.d.ts.map