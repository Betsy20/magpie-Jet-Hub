/**
 * Today（`today` / `todayintl`）LLM 适配器。
 *
 * 将 DSH 的 `GenerateOptions` 转成 Today 私有轮询协议，并按 `StreamChunk` 流式输出。
 *
 * @module src/today-adapter.ts
 */
import type { Context } from '@deepseek-ai/cordis';
import { LlmAdapter, type GenerateOptions, type LlmModelInfo, type LlmProviderInfo, type LlmResolvedModelInfo, type StreamChunk } from '@deepseek-ai/dsh-llm';
import type { AccountPool } from './account-pool.js';
import { type CatalogEntry } from './model-catalog.js';
import { type TodayProduct } from './today-product.js';
import { type TodayCredential } from './today.js';
/** 导出供单测显式清理多轮会话 `threadId` 缓存。 */
export declare function clearTodayThreadCache(): void;
/** 单槽（账号 id + 解析后的 Today 凭据）。 */
export interface TodaySlot {
    readonly accountId: string;
    readonly credential: TodayCredential;
}
/**
 * 生产接线与单测共享的 Today 选号过滤器：
 * 跳过已停用账号、跳过仍在 `modelId` 冷却期内的账号、并校验 Cookie 凭据与站点 `realm`。
 */
export declare function selectUsableTodaySlots(entries: readonly {
    id: string;
    enabled: boolean;
    credentialRef: string;
    modelRateLimits?: Record<string, number>;
}[], resolveRaw: (refName: string) => Promise<string | undefined>, product: TodayProduct, modelId?: string, nowMs?: number): Promise<readonly TodaySlot[]>;
export interface TodayAdapterOptions {
    product?: TodayProduct;
    slots: (modelId?: string) => Promise<readonly TodaySlot[]>;
    accountPool?: AccountPool;
    markLimited?: (accountId: string, modelId: string, resetAtMs: number) => Promise<void>;
    warn?: (message: string) => void;
    fetchImpl?: typeof fetch;
    /** 按账号解析隔离代理/直连 fetcher（优先级：fetchImpl > fetchFor(accountId) > global fetch）。 */
    readonly fetchFor?: (accountId: string) => typeof fetch;
}
/**
 * 将 DSH 会话消息与可选工具定义拼装成 Today 单轮文本提示词。
 *
 * Today 上游 `/v1/messages` 无 system role 与原生 tool role，需按分段标签线性拼接；
 * 当请求携带 `tools` 时，将工具 schema 通过 DSML system 提示注入给模型。
 */
export declare function buildTodayPrompt(options: Pick<GenerateOptions, 'messages' | 'system' | 'tools'>): string;
/** Today LLM 适配器。 */
export declare class TodayAdapter extends LlmAdapter {
    private readonly options;
    private readonly product;
    private readonly skeletonCatalog;
    private lastCatalog;
    private warming?;
    private lastWarmAt;
    private lastCatalogFailAt;
    constructor(options: TodayAdapterOptions);
    providerInfo(provider: string): LlmProviderInfo;
    listModels(provider: string): Promise<readonly LlmModelInfo[]>;
    listAllModels(): readonly {
        id: string;
        name: string;
        isFree?: boolean;
    }[];
    resolveModel(provider: string, model: string): Promise<LlmResolvedModelInfo>;
    prepareCall(provider: string, model: string): Promise<{
        model: LlmResolvedModelInfo;
        stream: (options: GenerateOptions) => AsyncIterable<StreamChunk>;
    }>;
    refreshCatalog(): Promise<readonly CatalogEntry[]>;
    private loadCatalogEntries;
    private syncCatalogEntries;
    private warmCatalog;
    private fetcherForAccount;
    private catalog;
    stream(options: GenerateOptions): AsyncIterable<StreamChunk>;
    private toLlmError;
    private streamVia;
}
/** 在 `ctx.llm` 上注册 Today 路由（幂等）。 */
export declare function registerTodayLlm(ctx: Context, options: TodayAdapterOptions): TodayAdapter;
//# sourceMappingURL=today-adapter.d.ts.map