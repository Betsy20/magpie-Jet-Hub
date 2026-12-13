/**
 * 出口 IP 诊断 RPC 端点（`network.probeExit`）。
 *
 * 用途：不修改全局代理、不消耗业务账号 token 的前提下，验证指定渠道（及可选账号）
 * 当前实际采用的出网路径（直连 vs 代理）和观测到的外网出口 IP。
 *
 * 安全边界：探测目标 URL 已硬编码为 {@link HARDCODED_PROBE_EXIT_URL}，
 * 禁止调用方通过请求载荷或环境变量传入自定义 URL（从根源消除 SSRF 面）。
 */
import type { Context } from '@deepseek-ai/cordis';
import { closeAllChannelTransports } from './channel-http-client.js';
import { type EffectiveProxyResolution } from './network-config.js';
export declare const HARDCODED_PROBE_EXIT_URL = "https://api.ipify.org?format=json";
export interface NetworkProbePoolLike {
    geminiProxyFor?(accountId: string): string;
    opencodeProxyFor?(accountId: string): string;
    qoderProxyFor?(accountId: string): string;
    minimaxIntlProxyFor?(accountId: string): string;
}
export interface RpcNetworkProbeExitRequest {
    channel: string;
    accountId?: string;
}
export interface RpcNetworkProbeExitResponse {
    channel: string;
    accountId: string;
    effectiveMode: 'proxy' | 'direct';
    source: 'account' | 'channel' | 'global' | 'no_proxy' | 'none' | 'domestic_direct';
    proxyLabel: string;
    exitIp: string;
    status: number;
    latencyMs: number;
}
export interface NetworkProbeDeps {
    readonly fetcher?: typeof fetch;
    /** 仅限仓内单测注入本地回显服务地址；生产 RPC 路径不得透传外部 URL。 */
    readonly unitTestProbeUrl?: string;
}
export declare function probeTarget(deps: NetworkProbeDeps): URL;
/** 两种探测使用同一固定目标、禁止重定向，并只在结果中返回 IP、状态与安全标签。 */
export declare function runNetworkExitProbe(channel: string, accountId: string, target: URL, effective: EffectiveProxyResolution | undefined, fetcher: typeof fetch): Promise<unknown>;
/** 处理 `network.probeExit` RPC 请求（不认识的方法返回 undefined 让路）。 */
export declare function handleNetworkProbeRpc(_ctx: Context, pool: NetworkProbePoolLike, method: string, payload: unknown, deps?: NetworkProbeDeps): Promise<unknown>;
export { closeAllChannelTransports };
//# sourceMappingURL=network-probe-rpc.d.ts.map