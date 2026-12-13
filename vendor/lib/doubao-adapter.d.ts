/**
 * 豆包（Doubao，字节跳动）模型适配器。
 *
 * ## 为什么有这个文件
 *
 * 上游把豆包登记成**纯签到渠道**（`provider-registry.ts` 的 `channel: false`），
 * 没有任何适配器 ⇒ 模型选择器里选不到豆包、也发不出消息。
 * 本适配器复用已有扫码登录会话，接入额度、模型目录与对话。
 *
 * ## 协议要点（详见 src/doubao-upstream.ts）
 *
 * - **目录**：POST /alice/slot/action_bar_v3/brief_list，`{bot_id, language_code}`；
 *   响应是一棵嵌套树，模型散在 `model_item_key` 节点里，按 key 去重。
 * - **对话**：POST /chat/completion，响应不是标准 SSE，
 *   是三行帧 `id:` / `event:` / `data:` + 空行；正文在 STREAM_CHUNK 的
 *   `patch_op[].patch_value` 及通知里，另有 `CHUNK_DELTA`；`10040` 下面的 `10000` 是思考文本。
 * - **路由**：`mode_id=1` + `agent_mode=2` = 普通对话；
 *   `mode_id=3` + `agent_mode=1` = 工作任务（会员付费额度）。
 *
 * ## 能力边界（不编造）
 *
 * 本适配器只声明 **文本输入**：没有实测豆包网页端的多模态上传路径，
 * 故 `inputModalities: ['text']`（明确否定），不谎报图片能力。
 * 工具调用同理：本适配器不向模型声明 tools，避免让模型「以为能调用」而实际不能。
 * 这两条是保守方向（少报能力），与仓库其它家的纪律一致。
 *
 * @module src/doubao-adapter.ts
 */
import { LlmAdapter } from '@deepseek-ai/dsh-llm';
import type { GenerateOptions, LlmModelInfo, LlmProviderInfo, LlmResolvedModelInfo, StreamChunk } from '@deepseek-ai/dsh-llm';
import type { Context } from '@deepseek-ai/cordis';
import type { CredentialRef } from '@deepseek-ai/dsh-credentials';
import type { AccountPool } from './account-pool.js';
import { type DoubaoCredential } from './doubao.js';
import { type DoubaoRemoteModel } from './doubao-upstream.js';
/** provider id（必须是纯小写字母，registry 的要求）。 */
export declare const DOUBAO_PROVIDER = "doubao";
/** 展示名。 */
export declare const DOUBAO_DISPLAY_NAME = "\u8C46\u5305\uFF08Doubao\uFF09";
/**
 * 兜底目录：2026-11-22 真机从 brief_list 抓到的 14 条。
 *
 * ⚠️ **只在远端读取失败时使用**，且这是快照（上游加模型后不会自动更新）。
 * 值来自实测响应，不是猜的。
 */
/**
 * **豆包渠道的保守上下文窗口兜底**（GitHub issue #200）。
 *
 * ⚠️ **这不是实测值**，是「宁可偏小也不要不可用」的假设：
 * DSH 的压缩预检要求 `context.contextWindow` 是**正整数**，缺失就抛
 * `no context capacity`（模型切换直接失败）。
 *
 * 取值 128K 的理由：豆包网页端主流模型实测窗口在 128K~256K 量级，
 * 取 128K 是**下界** —— 容量算小了最坏结果是稍早触发压缩，算大了才会真的超限。
 *
 * ⚠️ 上游下发 `model_extra_params.total_window_size` 时**一律以远端为准**，
 * 这个常量只在读不到时生效。
 */
export declare const DOUBAO_CONTEXT_WINDOW_FALLBACK = 128000;
export declare const DOUBAO_FALLBACK_MODELS: readonly DoubaoRemoteModel[];
/** 一个可用账号。 */
export interface DoubaoSlot {
    readonly accountId: string;
    readonly credential: DoubaoCredential;
}
/** 适配器构造选项。 */
export interface DoubaoAdapterOptions {
    readonly credentialRef: CredentialRef;
    readonly slots: () => Promise<readonly DoubaoSlot[]>;
    readonly accountPool?: AccountPool;
    readonly onCatalogLoaded?: () => void;
    readonly warn?: (message: string) => void;
    /** 仅单测注入。 */
    readonly fetchImpl?: typeof fetch;
}
/** 解析一个字节流为 ByteDance 三行帧的事件序列。 */
export interface DoubaoFrame {
    readonly event: string;
    readonly data: string;
}
/**
 * 逐帧解析 `id:` / `event:` / `data:` + 空行的变体流。
 *
 * ⚠️ 这是**纯函数**：把整段响应文本切帧，单测可以直接喂抓包样本。
 * 真机上 `data:` 可能是多行 JSON（prettified），这里按「一个事件块内所有
 * `data:` 行拼起来」处理，与浏览器 EventSource 的行为一致。
 */
export declare function parseDoubaoFrames(raw: string): readonly DoubaoFrame[];
/** Extract answer data from one standalone patch frame. */
export declare function doubaoTextDeltaOf(data: string): string;
/**
 * 从一帧里抽业务错误码（流内错误也在 200 的响应里）。
 */
/**
 * 会话失效/被删的上游业务码（2026-11-29，issue #194 实测）。
 *
 * 接入会话复用后这一格**必然发生**：会话过期、用户在网页端删掉它、或换设备。
 */
export declare const DOUBAO_CONVERSATION_GONE_CODE = 718013001;
/**
 * ★★ 从 `SSE_ACK` 帧里取 `ack_client_meta.conversation_id`（issue #194）。
 *
 * 帧形状（报障者实测）：
 * ```
 * event: SSE_ACK
 * data: {"ack_client_meta":{"conversation_id":"38000000000000004","section_id":"…"}}
 * ```
 * ⚠️ 只取 `conversation_id` —— 实测 `section_id` / `last_message_index` /
 * `local_conversation_id` 续聊时**都可以不传**。
 *
 * ⚠️ 形状不符一律返 `undefined`（不猜、不抛）：ACK 是**增强信息**，
 * 解析失败不该让整轮对话挂掉 —— 那就退化成「这轮没记住会话」，下一轮再建。
 */
export declare function doubaoAckConversationIdOf(data: string): string | undefined;
export declare function doubaoStreamErrorOf(data: string): {
    code: number;
    message: string;
} | undefined;
/** 构造对话请求体。 */
/**
 * ★★ **会话复用 + 增量发送**（2026-11-29，GitHub issue #194）。
 *
 * ## 为什么需要 `session`
 *
 * 报障原文：`conversation_id` 恒空、`need_create_conversation` 恒 `true`
 * ⇒ **每轮在豆包侧新建会话** ⇒ ① 上下文只能每轮重塞、反复触发压缩；
 * ② 会话列表被灌满。
 *
 * 而 `need_create_conversation` 是**硬开关**（报障者实测）：
 * 传了 `conversation_id` 但这一位仍是 `true` 时，服务端**无视它另建新会话**。
 *
 * ## 为什么同时要裁剪 `messages`
 *
 * **只复用会话、但每轮仍压全量，会让同一份历史进上下文两次** —— 报障者让模型列出
 * 「本次对话里见过的用户消息原文」，复用+全量时同一条被列了**两次**；
 * 复用+只发增量时正常。
 *
 * ⇒ **两条必须一起改**：只加复用 ⇒ 重复；只发增量 ⇒ 丢上下文。
 *
 * ## 裁剪规则
 *
 * - `session === undefined`（首轮 / 过期 / 失效）⇒ **全量** + `need_create_conversation: true`
 * - 命中 ⇒ `messages.slice(sentMessageCount)`；**裁完为空**（条数对不上）⇒ **退回全量**
 *   （宁可重复也不能丢上下文 —— 丢上下文是静默的质量塌陷，重复至少是可见的）
 */
export declare function buildDoubaoChatBody(options: GenerateOptions, remote: DoubaoRemoteModel, session?: {
    readonly conversationId: string;
    readonly sentMessageCount: number;
}): string;
export declare class DoubaoAdapter extends LlmAdapter {
    private readonly options;
    private readonly catalogGate;
    private readonly catalog;
    private remoteModels;
    private remoteModelsLoaded;
    constructor(options: DoubaoAdapterOptions);
    providerInfo(provider: string): LlmProviderInfo;
    /** 远端目录读取（失败时回退到实测快照，不让冷启动目录为空）。 */
    private refreshRemoteModels;
    refresh(): Promise<void>;
    listAllModels(): readonly {
        id: string;
        name: string;
    }[];
    listModels(provider: string): Promise<readonly LlmModelInfo[]>;
    private modelForCall;
    /**
     * ★★ **必须返回 `context.contextWindow`**（2026-11-29，GitHub issue #200）。
     *
     * ## 报障
     *
     * 在 DSH 中切换到豆包渠道的模型时**直接失败**：
     *
     * ```
     * Cannot switch to doubao/<model>: context compaction failed:
     * compaction-basic: no context capacity for doubao/<model>;
     * configure contextWindow on that adapter model
     * ```
     *
     * 失败发生在**发送任何请求之前的压缩预检阶段** ⇒ 豆包渠道的模型
     * **完全无法通过模型切换选用**（不是偶发、不是某个模型）。
     *
     * ## 为什么这里必须给值、而不能像 2026-11-23 那样留 `undefined`
     *
     * 那次修的是「`contextWindow ?? 131_072` 把一个**没有依据的数字**当成实测值」——
     * 方向对（不许虚构）。但如果就此返回 `undefined`，DSH 压缩引擎在容量检查处
     * **直接抛错**，等于把「虚构」换成了「不可用」，**更糟**。
     *
     * ⇒ 正确形态是 issue 里说的：**远端真实值优先，缺失时走保守兜底**。
     *   兜底必须**明确命名 + 注明性质**（{@link DOUBAO_CONTEXT_WINDOW_FALLBACK}），
     *   让读者知道「这是保守假设，不是实测」，而不是又一次把假设伪装成事实。
     */
    private resolvedModel;
    resolveModel(provider: string, model: string, signal?: AbortSignal): Promise<LlmResolvedModelInfo>;
    prepareCall(provider: string, model: string, signal?: AbortSignal): Promise<{
        model: LlmResolvedModelInfo;
        stream: (options: GenerateOptions) => AsyncIterable<StreamChunk>;
    }>;
    stream(options: GenerateOptions): AsyncIterable<StreamChunk>;
    private streamWithModel;
    private toCatalogEntry;
    private loadCatalogEntries;
    private syncCatalogEntries;
}
/** 注册适配器。 */
export declare function registerDoubaoLlm(ctx: Context, options: DoubaoAdapterOptions): DoubaoAdapter;
//# sourceMappingURL=doubao-adapter.d.ts.map