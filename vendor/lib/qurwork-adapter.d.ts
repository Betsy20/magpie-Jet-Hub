/**
 * QuWork LLM 适配器（标准 OpenAI Chat Completions）。
 *
 * ## 复用面
 *
 * | 复用点 | 来源 |
 * |---|---|
 * | 消息序列化（含 0.1.7 形状归一化、工具配对、图片 parts） | `openai-compat.ts` 的 `serializeMessages` |
 * | 图片引用收集 | `openai-compat.ts` 的 `collectImages` |
 * | SSE 消费（思考字段、工具增量、截断判定） | `openai-compat.ts` 的 `consumeOpenAiSse` |
 * | 请求体与工具包装 | `qiniu-messages.ts`（QuWork 与七牛云逐字节同形） |
 * | 幂等注册 / Token 记账 / 目录骨架 | `llm-register-compat.ts` / `token-ledger.ts` / `model-catalog.ts` |
 *
 * ## 轮换的「类别 → 动作」表
 *
 * | 类别 | 换号？ | 写限流标记？ | 抛什么 |
 * |---|---|---|---|
 * | `auth`（401/403） | 换 | **不写** | 全试完抛原文（`AUTH`） |
 * | `rate_limit`（429） | 换 | 写（优先 `retry-after`） | 全试完 `QUOTA_EXCEEDED` |
 * | `quota`（402） | 换 | 写（到次日 UTC+8 零点） | 同上 |
 * | `invalid_request`（400/422） | **不换** | 不写 | `BAD_REQUEST` |
 * | `context_window`（400 且报文是上下文超限） | **不换** | 不写 | `CONTEXT_WINDOW_EXCEEDED` |
 * | `server`（5xx） | 换 | 不写 | 全试完抛原文 |
 * | `transport` | 换 | 不写 | 全试完抛原文 |
 *
 * ⚠️ **认证类绝不写限流标记**：否则网关抖动一次就会把整池账号标记掉
 * （AGENTS.md §5.1 记录的 2026-10-06 事故形态）。
 *
 * @module src/qurwork-adapter.ts
 */
import { LlmAdapter } from '@deepseek-ai/dsh-llm';
import type { GenerateOptions, LlmModelInfo, LlmProviderInfo, LlmResolvedModelInfo, StreamChunk } from '@deepseek-ai/dsh-llm';
import type { Context } from '@deepseek-ai/cordis';
import type { AccountPool } from './account-pool.js';
import { type QurworkModelEntry, type QurworkProduct } from './qurwork-product.js';
import { type QurworkCredential } from './qurwork.js';
/** 清空目录缓存（单测隔离用）。 */
export declare function clearQurworkCatalogCache(): void;
/** 远端目录拉取（注入以便单测离线）。 */
export type QurworkCatalogFetcher = (llmToken: string, signal?: AbortSignal) => Promise<Response>;
/** 一个可发起请求的槽（账号）。 */
export interface QurworkSlot {
    readonly id: string;
    readonly credential: QurworkCredential;
}
export interface QurworkAdapterOptions {
    credentialRef?: unknown;
    /** 取当前可用槽序列；`modelId` 用于过滤处于限流窗口的账号。 */
    slots: (modelId?: string) => Promise<readonly QurworkSlot[]>;
    accountPool?: AccountPool;
    markLimited?: (slotId: string, modelId: string, resetAtMs: number) => Promise<void>;
    warn?: (message: string) => void;
    readImage?: (ref: unknown) => Promise<{
        data: Uint8Array;
        mediaType: string;
    } | undefined>;
    fetchRemoteCatalog?: QurworkCatalogFetcher;
    product?: QurworkProduct;
}
/** 拉远端目录并回退兜底表（永不抛）。 */
export declare function loadQurworkCatalog(fetchCatalog: QurworkCatalogFetcher | undefined, llmToken: string, ttlMs?: number, signal?: AbortSignal): Promise<readonly QurworkModelEntry[]>;
/** 错误语义分类。 */
export type QurworkErrorKind = 'auth' | 'rate_limit' | 'quota' | 'invalid_request' | 'context_window' | 'server' | 'transport';
export interface QurworkErrorInfo {
    readonly kind: QurworkErrorKind;
    readonly detail: string;
    readonly retryAfterMs?: number;
}
/** 从响应报文/状态码做语义分类。 */
export declare function classifyQurworkResponse(status: number, text?: string, retryAfterMs?: number): QurworkErrorInfo;
/** 从抛出物还原语义分类（优先读 `failure`）。 */
export declare function classifyQurworkFailure(error: unknown): QurworkErrorInfo;
/** 该槽该模型的受限时长。 */
export declare function qurworkRetryAfterMs(kind: QurworkErrorKind, retryAfterMs: number | undefined, attempt: number, nowMs?: number): number;
export declare class QurworkAdapter extends LlmAdapter {
    private readonly options;
    private readonly product;
    private lastCatalog?;
    private readonly skeletonCatalog;
    constructor(options: QurworkAdapterOptions);
    private loadCatalogEntries;
    private syncCatalogEntries;
    private toCatalogEntry;
    providerInfo(provider: string): LlmProviderInfo;
    /** 同步全量目录（模型黑名单 UI 用）。 */
    listAllModels(): readonly {
        id: string;
        name: string;
    }[];
    private snapshotCatalog;
    private warmCatalog;
    private catalog;
    listModels(_provider: string): Promise<readonly LlmModelInfo[]>;
    resolveModel(provider: string, model: string, _signal?: AbortSignal): Promise<LlmResolvedModelInfo>;
    prepareCall(provider: string, model: string, signal?: AbortSignal): Promise<{
        model: LlmResolvedModelInfo;
        stream: (options: GenerateOptions) => AsyncIterable<StreamChunk>;
    }>;
    private resolveImageUrls;
    stream(options: GenerateOptions): AsyncIterable<StreamChunk>;
    protected streamVia(slot: QurworkSlot, options: GenerateOptions): AsyncIterable<StreamChunk>;
}
/** 在 `ctx.llm` 上注册 qurwork 路由。 */
export declare function registerQurworkLlm(ctx: Context, options: QurworkAdapterOptions): QurworkAdapter;
//# sourceMappingURL=qurwork-adapter.d.ts.map