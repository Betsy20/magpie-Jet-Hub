/**
 * LobsterAI（有道龙虾）LLM 适配器。
 *
 * 骨架取自 `src/buddy-adapter.ts`（本插件已验证的实现），但**协议差异全部重写**：
 * LobsterAI 与腾讯系只在「OpenAI 兼容 + SSE」这一层相同，其余没有一处能照抄。
 *
 * ## 与 `BuddyAdapter` 的关键差异（逐条对应计划文档 §3.5-C）
 *
 * | 项 | 处理 |
 * |---|---|
 * | URL | `${product.apiBase}/api/proxy/v1/chat/completions` |
 * | 请求头 | 只设 `Authorization` / `Content-Type` / `Accept` / `User-Agent` / `X-LobsterAI-Client-*`；**不设**腾讯系归属头 |
 * | `stream` | **恒为 `true`** —— 上游只支持 SSE，`stream:false` 返回 500 |
 * | `tool_choice` | **不适用**：DSH 的 `GenerateOptions` 无该字段，且 body 由本适配器自建，天然不会出现（Go 桥接层要归一化是因为它转发客户端的原始 body） |
 * | `prompt_cache_key` | **不发** —— 那是腾讯后端的前缀缓存机制，此处未实测支持 |
 * | 思考等级 | **不照抄** buddy 的 deepseek 补档逻辑（那是针对腾讯后端实测的）；仅透传 |
 * | 图片 | **不支持**，`inputModalities` 恒为 `['text']` |
 *
 * 可以原样复用的是 `src/sse.ts` 的三个工具函数（`readWithIdleTimeout` /
 * `resolveToolPairing` / `normalizeToolArguments` / `isTruncatedArguments`）——
 * 它们处理的是 **OpenAI 协议层的通用陷阱**，与具体厂商无关。
 */
import type { Context } from '@deepseek-ai/cordis';
import type { CredentialRef } from '@deepseek-ai/dsh-credentials';
import { LlmAdapter } from '@deepseek-ai/dsh-llm';
import type { GenerateOptions, LlmModelInfo, LlmProviderInfo, LlmResolvedModelInfo, StreamChunk } from '@deepseek-ai/dsh-llm';
import { AccountPool } from './account-pool.js';
import { type LobsteraiCredential } from './lobsterai.js';
import { type LobsteraiProduct } from './lobsterai-product.js';
import { type ImageRequestTarget } from './image-budget.js';
/** 本适配器注册的 provider 路由名（历史常量，等价于 `LOBSTERAI.id`）。 */
export declare const PROVIDER = "lobsterai";
/**
 * 远端 `thinkingConfig.options[]` 中的一档。
 *
 * **两个字段语义不同，不可混用**：
 * - `level`：**产品侧档位名**（`off`/`minimal`/`low`/`medium`/`high`/`xhigh`/`max`），
 *   用于 UI 展示与 `defaultLevel` 引用；
 * - `openclawLevel`：**发给服务端的 wire 值**（`off`/`minimal`/`low`/`medium`/`high`/`xhigh`
 *   —— **没有 `max`**），即 `reasoning_effort` 的取值。
 *
 * 实测（2026-09-17，真实凭据）：远端把 `level: 'max'` 映射到
 * `openclawLevel: 'xhigh'`。直接发 `reasoning_effort: 'max'` 与不带参数无差异
 * （走服务端默认），发 `'xhigh'` 才真正触发最高档 —— 因此必须用 `openclawLevel`。
 */
export interface LobsteraiThinkingOption {
    /** 产品侧档位名（`defaultLevel` 引用的是这个值）。 */
    level: string;
    /** 发给服务端的 `reasoning_effort` 取值。 */
    openclawLevel: string;
}
/** 远端 `thinkingConfig`：可选档位与默认档位。 */
export interface LobsteraiThinkingConfig {
    options: readonly LobsteraiThinkingOption[];
    /** 默认档位（产品侧 `level` 值，需再经 `options` 映射成 wire 值）。 */
    defaultLevel: string;
}
/**
 * LobsterAI 远端模型条目。
 *
 * 除 `id`/`name` 外，还承载远端下发的**模型参数**（2026-09-17 实测）：
 * `contextWindow`（多数为 1000000）、`supportsImage`、`supportsThinking`、
 * `thinkingConfig`、`requestCapabilities`、`maxTokens`、`description`。
 * 这些是 `listModels` / `resolveModel` 的权威依据，优先于产品兜底表的估值。
 *
 * **可选字段缺失一律留 `undefined`，绝不填 0/false 之类的「假值」**：
 * 「远端说该模型不支持图片」与「远端没说」是两回事，前者可以据此拒绝图片
 * 输入，后者只能保守按不支持处理 —— 填 false 会让将来新增的视觉模型被
 * 静默误判。
 *
 * `runtimeProfile` / `supportsToolCalling` / `agenticReady`
 * 等字段**当前不消费**：它们是 IDE 内置 agent 内核（OpenClaw）的编排概念，
 * 本插件只做 OpenAI 兼容转发，没有对应语义。
 *
 * `costMultiplier` **消费**（2026-09-19 起）：它是计费倍率，展示在模型选择器里。
 */
export interface LobsteraiRemoteModel {
    id: string;
    name: string;
    /** 上下文窗口（远端权威值；缺失时由兜底表补位）。 */
    contextWindow?: number;
    /**
     * 计费倍率（`data.costMultiplier`）。
     *
     * ⚠️ 与 buddy 系的 `credits` **形态完全不同**：本处是**裸数字**（实测 `0.05`），
     * 而 buddy 是字符串 `"x0.05"`。不要共用解析函数。
     */
    costMultiplier?: number;
    /**
     * 限免活动**已声明**（`data.limitedFree`，不论此刻开不开）。
     *
     * ⚠️ 与 {@link limitedFreeActive} **不是同义词**（官方客户端 asar @32509033 /
     * @32483752 分得很清）：本字段只决定「这条模型有活动」，客户端拿它配起止算
     * 「下一次刷新时刻」；徽标画不画看的是 `limitedFreeActive`。
     */
    limitedFree?: boolean;
    /** 限免**此刻生效**（`data.limitedFreeActive`，取目录那一刻的快照）。 */
    limitedFreeActive?: boolean;
    /**
     * 限免起点（`data.limitedFreeStartAt` → epoch 毫秒）。
     *
     * ⚠️ 上游是**字符串**（客户端直接 `Date.parse` 它，@32483752）；本层折成毫秒，
     * 下游不再二次解析。实测 2026-11-17 是 `null`（21/21 无活动），真实格式
     * **尚未取证** ⇒ 只接受 `Date.parse` 能吃的字符串，数字/对象一律按「没给」。
     */
    limitedFreeStartMs?: number;
    /** 限免终点（`data.limitedFreeEndAt` → epoch 毫秒；同上，格式未取证）。 */
    limitedFreeEndMs?: number;
    /**
     * 上游**下发了**起止，但至少有一个读不懂（非空字符串以外的一切、或 `Date.parse`
     * 出 NaN）。
     *
     * ⚠️ 必须与「没有起止」分开记：前者是「上游说了有窗口，我们不知道是几点」，
     * 后者是「上游只说此刻免费」。合并的后果是**只解析到起点、终点读丢时窗口变成
     * 无上界** —— 活动结束后徽标永远挂着，正是 issue #101 的红线方向
     * （PR #104 的 fail-closed 判据也是为这一格立的）。
     */
    limitedFreeWindowUnreadable?: true;
    /**
     * **当前账号能否用这个模型**（`data.accessible`）。
     *
     * ⚠️ 这是**账号级**的事实，不是目录级：实测同一份目录里
     * `qwen4-max` 对未订阅账号是 `false`，而官方客户端（已订阅账号）照常显示它、
     * 也不画任何标记（用户截图 2026-11-17 佐证）⇒ **不得**据它把模型从目录里
     * 隐藏（那会让「订阅后能多用什么」变成不可见，恰恰是促订阅的反面）。
     */
    accessible?: boolean;
    /**
     * 订阅专属标记（`data.subscriptionPriority`）。
     *
     * 与 {@link accessible} 同批下发，实测两者在 `subscriptionPriority:true` 的
     * 条目上同时为 `accessible:false`（`qwen4-max` / `kimi-k3.1-pro-highspeed`）。
     * 单独用它**不足以**判定不可用（订阅账号拿到的可能是 `accessible:true`
     * + `subscriptionPriority:true`），故只用于给 `accessible:false` 挑原因文案。
     */
    subscriptionPriority?: boolean;
    /**
     * 不可用的原因原文（`data.restrictionHint`，如「该模型仅限有效订阅用户使用」）。
     *
     * ⚠️ 这是**整句营销文案**，直接塞进展示名会撑爆模型选择器 ⇒ 展示名只取
     * 短标签（见 {@link restrictionLabelFor}），整句进 `description`。
     */
    restrictionHint?: string;
    /** 是否接受图片输入。 */
    supportsImage?: boolean;
    /** 是否支持思考（无 `thinkingConfig` 时无可选档位，仅作展示参考）。 */
    supportsThinking?: boolean;
    /** 可选思考档位与默认档位。 */
    thinkingConfig?: LobsteraiThinkingConfig;
    /** 该模型声明的请求能力（如 `lobsterai-options-v1`）。 */
    requestCapabilities?: readonly string[];
    /** 单次输出上限。 */
    maxTokens?: number;
    /** 远端提供的模型描述（用于模型选择器）。 */
    description?: string;
}
/**
 * 解析 `thinkingConfig`；结构不符时返回 `undefined`（丢弃而非解析出半截数据）。
 *
 * 严格性对齐 IDE 的 `parseModelThinkingConfig`（`modelThinking.js`）：
 * - `options` 必须是非空数组，每项都要有合法的 `level` 与 `openclawLevel`；
 * - 两者的「是否 off」必须一致（避免 `off` 配一个非 off 的 wire 值）；
 * - 不允许重复档位；
 * - `defaultLevel` 必须存在且落在 `options` 里 —— 否则 DSH 会拿一个
 *   不存在的档位去请求，比不声明更糟。
 *
 * 只有 `off` 一档时视为无档位可选（等价于不支持配置思考），返回 `undefined`。
 */
export declare function parseLobsteraiThinkingConfig(value: unknown): LobsteraiThinkingConfig | undefined;
/**
 * 从响应中提取模型数组，兼容上游**两种**形状。
 *
 * 这两种形状在真实服务端上都出现过，必须都认：
 *
 * - **单层**（2026-09-17 实测的真实形态）：
 *   `{code:0, message:'success', data:[{modelId,...}]}` —— `data` 直接是数组；
 * - **双层**（`internal/upstream/client.go:254-278` 记录的形态）：
 *   `{code:0, msg:'OK', data:{data:[{modelId,...}]}}` —— 数组嵌在 `data.data`。
 *
 * **刻意不复用 {@link parseLobsteraiEnvelope}**：那个信封要求 `data` 必须是
 * 对象（用于把「凭据失效返回 `data:null`」判成失败，见其注释），而本端点的
 * 真实 `data` 恰恰是**数组**。复用它会让信封恒定返回 `ok:false`，进而使整个
 * 模型列表恒为空数组，适配器再静默回退到静态兜底表 ——
 * 症状就是「远端已上线的新模型在面板里看不到」，且不报任何错。
 *
 * `code !== 0` 或结构不符时返回空数组，由调用方回退兜底目录。
 */
export declare function readLobsteraiModelArray(body: unknown): readonly unknown[];
/**
 * 解析 `GET /api/models/available` 的响应。
 *
 * 取 `modelId`/`modelName` 与模型参数（见 {@link LobsteraiRemoteModel}）。
 * `provider`/`apiFormat`/`runtimeProfile` 等字段不取：前者是上游内部字段，
 * 后者是 IDE 内置 agent 内核的编排概念，对 OpenAI 兼容转发没有意义。
 *
 * 形状兼容性见 {@link readLobsteraiModelArray}。
 */
export declare function parseLobsteraiModels(body: unknown): LobsteraiRemoteModel[];
/**
 * 构造模型列表请求的 query 串（keyfrom 身份载荷）。
 *
 * 注意**不含 `refreshToken`** —— `client.go:229-241` 只用了 `KeyfromBody()`
 * 的字段（firstKeyfrom/latestKeyfrom/version/uuid/userId）。
 * 把 refreshToken 放进 query 既是信息泄露（会进服务端访问日志），
 * 也不是该端点的预期输入。
 */
export declare function buildLobsteraiModelsQuery(credential: LobsteraiCredential, clientVersion: string): string;
/** `LobsteraiAdapter` 的构造选项。 */
export interface LobsteraiAdapterOptions {
    credentialRef: CredentialRef;
    /** 从凭据存储解析凭据。 */
    resolveCredential: (modelId?: string, sessionId?: string) => Promise<LobsteraiCredential | undefined>;
    /** 静默续期凭据。 */
    refresh: () => Promise<void>;
    /** 动态拉取远端模型列表；失败时回退到 `product.fallbackModels`。 */
    fetchRemoteModels?: () => Promise<LobsteraiRemoteModel[]>;
    /** 解析当前客户端版本号（chat 与模型列表都要带）。 */
    resolveClientVersion?: () => Promise<string>;
    fetchImpl?: typeof fetch;
    /** 多账号池（用于限流时切换账号）。 */
    accountPool?: AccountPool;
    /**
     * 读取图片附件的原始字节（内联为 data URL 用）。
     *
     * 由调用方桥接 `ctx.attachments.readImage(ref)`；未提供时收到图片会报
     * `UNSUPPORTED_CONTENT`（而不是静默丢弃）。
     */
    readImage?: (attachment: unknown) => Promise<{
        data: Uint8Array;
        mediaType: string;
    } | undefined>;
    /**
     * 读取图片附件的**请求版本**（按像素预算与字节目标缩放后的字节）。
     *
     * ⚠️ 与 {@link readImage} 的错误契约**相反**：不可用时必须返回 `undefined`
     * 而不是抛错。判据与回退都在共享的 `projectRequestImage` 里。
     *
     * 背景（issue !IKITT9）：LobsterAI 撞的是**请求体体积**（实测 12 张原图能过、
     * 13 张 ≈50 MiB 回 `SERVER code=500`），不是腾讯那道图片 token 预算。
     */
    readImageRequest?: (attachment: unknown, target: ImageRequestTarget) => Promise<{
        data: Uint8Array;
        mediaType: string;
    } | undefined>;
    /** 产品配置；默认 {@link LOBSTERAI}。 */
    product?: LobsteraiProduct;
    /**
     * 时钟（注入以便单测推进目录 TTL；缺省 `Date.now`）。
     *
     * 三个消费点（**同一个钟**，别只改一处）：① 目录新鲜度
     * （`ensureRemoteModels` 的 `isCatalogFreshFor`）；② 限免徽标的「此刻」
     * （`toCatalogEntry` 每条目读一次）；③ `nextPromotionEdgeAt` 的起算时刻。
     *
     * ⚠️ **不用于超时/退避计时** —— 那些仍走真实时钟（与 buddy 不同：它的
     * `catalogGate` 也吃这个时钟，冷却与「距上次尝试 ≥10 秒」都算它）。
     * ⚠️ ②③ 必须同源：两处各读真实时钟，单测里会给出两个「现在」。
     */
    now?: () => number;
    /**
     * 远端目录**落地后**的通知回调（issue IKJVTF）。
     *
     * 由 `registerLobsteraiLlm` 注入为 `broadcastCatalogChanged(ctx)`。适配器本身
     * 拿不到 `ctx`，故必须由接线层桥接（与 `readImage` 等回调同一模式）。
     *
     * ⚠️ 必要性：客户端 `ModelCatalogDirectory` 在 `status === 'ready'` 时**短路
     * 返回缓存**，只在宿主事件上 `refresh()`。没有本回调时，冷启动首拉失败
     * 缓存的**兜底表**会永久留在对话框里，远端目录真的落地也不重读。
     */
    onCatalogLoaded?: () => void;
}
/**
 * 将 harness 对话消息序列化为 OpenAI chat-completions 传输格式。
 *
 * 与 buddy 适配器的差异：这里**不强制** assistant 携带 `reasoning_content`
 * （那是腾讯后端对推理模型的要求，未在 LobsterAI 上实测），
 * 但仍保留其中的**通用协议要求**：
 * - 孤儿工具调用清理（见 `resolveToolPairing` 的说明，后端会 400）；
 * - 正文为空且有 `tool_calls` 时 `content` 必须为 `null`（OpenAI 规范）。
 *
 * 图片：`imageUrls` 为 `undefined` 表示整个请求没有图片；非 undefined
 * （**含空 Map**）时把 user 消息升级为多模态 parts。空 Map 不能降级为
 * undefined —— 那会让「图片存在但字节读取失败」的 `[image unavailable]`
 * 占位符也被跳过，图片静默消失。
 */
export declare function serializeMessages(messages: readonly {
    role: string;
    content: unknown;
}[], imageUrls?: ReadonlyMap<string, string>): Array<Record<string, unknown>>;
/** LobsterAI 模型适配器。使用 Bearer access_token 鉴权，仅支持 SSE。 */
export declare class LobsteraiAdapter extends LlmAdapter {
    private readonly options;
    private readonly product;
    private readonly fetchImpl;
    /** 动态模型缓存（首次 listModels 成功后填充）。 */
    private remoteModels;
    /**
     * ⚠️ 上次**成功**读到远端目录的时刻（0 = 从未成功过）。
     *
     * ⚠️ 与 `remoteModels` **并存**、不是替代：`remoteModels` 存「有哪些模型」，
     *    本字段存「何时读到的」。只有 `remoteModels` 时目录**永不刷新**（原行为）。
     */
    private catalogAt;
    /**
     * 目录加载闸门：并发去重 + 失败/空结果冷却。
     * 依据见 `src/remote-catalog-gate.ts`（首屏「加载模型巨长」的实测归因）。
     */
    private readonly catalogGate;
    /**
     * ⚠️ **2026-10-08 Task 7c：三个方法收敛到共享骨架** `createModelCatalog`。
     * 原先 `listModels` / `resolveModel` / `listAllModels` 各写一遍骨架，
     * 现在只剩 `toCatalogEntry`（本家私有形状 + wire/展示名分离的档位）。
     */
    private readonly catalog;
    /** 远端下发的模型元数据（id → 条目），listModels/resolveModel 共用。 */
    private remoteMeta;
    /** 产品级兜底模型索引（`product.fallbackModels` 的 id → 条目）。 */
    private readonly fallbackIndex;
    /**
     * 限免活动候选表（id → 未决候选）。
     *
     * ⚠️ 存的是**未决候选**而不是「此刻的徽标」：徽标必须在 `toCatalogEntry`
     * **现算**（issue #101 的装配时刻判据），否则宿主缓存一次目录读取之后，
     * 活动结束的徽标会挂到进程退出为止。见 docs/agent-notes/promo-badge-issue-101.md。
     */
    private promotionIndex;
    constructor(options: LobsteraiAdapterOptions);
    /**
     * 描述本适配器拥有的 provider 路由。
     *
     * 对入参做防御性归一化：DSH 会强制校验 `info.id === provider`，而模型设置页
     * 会用该 id 计算 `deriveKeyRef(provider)`（内部调 `provider.toUpperCase()`）。
     * 一旦 provider 不是字符串（上游传入 undefined），直接回退到本产品的 id，
     * 避免 `undefined.toUpperCase is not a function` 在客户端炸开。
     */
    providerInfo(provider: string): LlmProviderInfo;
    /**
     * 懒加载远端模型目录（**每 20 分钟**重新拉一次，用户 2026-10-18 的要求）。
     *
     * `listModels` 与 `resolveModel` 共用：`resolveModel` 可能先于 `listModels`
     * 被调用（如直接从历史会话进入），此时同样需要触发一次拉取。
     */
    private ensureRemoteModels;
    /**
     * 模型接受的输入模态。
     *
     * 远端 `supportsImage` 是权威来源（实测 26 个模型里 19 个为 true）。
     * 远端未声明时**保守报 text**：宁可少报能力（用户改用文本描述），
     * 也不要报一个服务端不认的模态（请求会以 400 失败）。
     */
    private inputModalitiesFor;
    /**
     * 模型的上下文窗口：远端权威值优先，兜底表估值次之。
     *
     * 兜底表统一写 131072，而实测远端多数模型返回 1000000 —— 采信估值会让
     * DSH 在远未用满窗口时就触发上下文压缩。
     */
    private contextWindowFor;
    /**
     * 模型可选的思考档位。
     *
     * ## `id` 与 `name` 的来源**不同**（这是本方法最容易搞错的地方）
     *
     * - **`id` = `openclawLevel`（wire 值）**：DSH 会把选中的 id 原样写进请求体的
     *   `reasoning_effort`，故必须是服务端认的取值。⚠️ wire 侧**没有 `max`** ——
     *   实测直接发 `reasoning_effort: 'max'` 与不带参数**无差异**（走服务端默认），
     *   发 `'xhigh'` 才真正触发最高档。
     * - **`name` = `level`（产品侧档位名）**：纯展示。远端把 `level: 'max'` 映射到
     *   `openclawLevel: 'xhigh'`，用户在产品侧看到的就是 **Max**。
     *
     * ⚠️ **历史缺陷**（用户报障 / Issue #IKHCZF）：早期用 `openclawLevel` 同时查
     * 展示名表，于是最强档显示成 **XHigh**，与产品侧命名 **Max** 不一致 ——
     * 用户按 IDE 里的「Max」找，界面上却只有「XHigh」。
     * 根因是把「wire 值」与「展示名」当成同一个概念。
     *
     * 无 `thinkingConfig` 的模型不声明 `reasoning`，UI 显示「当前模型未提供推理等级」，
     * 而不是给一个发了也没用的档位。
     */
    private reasoningFor;
    /**
     * 静态兜底模型目录。
     *
     * **不做 buddy 那样的「以兜底表为准」裁剪**（`reconcileWithFallback`）：
     * LobsterAI 的远端接口是**权威的**（产品兜底表本身就是从它实测抄来的），
     * 远端可用时应完全采信，兜底只在远端整体失败时顶替。
     *
     * ⚠️ 兜底表**不含 `costMultiplier`**：它是编译期快照，而价格会变；
     * 远端整体失败时拿不到权威倍率，此时**不显示**倍率（不猜）。
     */
    private staticFallbackModels;
    /**
     * 完整模型目录（**不应用用户黑名单**），含最终展示名（倍率）。
     *
     * 设置页必须渲染被关闭的模型（否则用户无法重新打开），而 `listModels` 会按
     * 黑名单过滤掉它们 —— RPC 层只能凭裸 id 补回，展示名与倍率随之丢失
     * （用户报障：「关闭的就没有显示倍率」）。详见 `model.list` 端点的注释。
     *
     * ⚠️ **2026-10-08 Task 7c**：骨架（含上面这条理由）已上移到共享实现
     * `src/model-catalog.ts`，此处只剩委托。
     */
    /**
     * ★ **后台目录刷新器入口**（`src/index.ts` 的 `refreshOf` 调 `adapter.refresh?.()`）。
     *
     * ⚠️⚠️ 必须由适配器**显式转发** `catalog.refresh`：`ModelCatalog`（`model-catalog.ts`）
     *    上的这个成员**不会**自动变成适配器的成员 —— `pruned()` 的 Proxy 只透传
     *    **适配器自己的**成员（`dead-model-store.ts:748-749`）。
     *    漏转发 ⇒ 刷新器「已武装」却对这家**空转**，且**零日志**（`refreshOf` 返回
     *    `undefined` 时静默跳过 —— `index.ts` 的装配注释写着这件事）。
     *    ⚠️ 与 `options.refresh`（HTTP 401 后的**凭据**重取）**不是同一件事**，
     *    两者同名纯属巧合，**不得合并**。
     */
    refresh(): Promise<void>;
    listAllModels(): readonly {
        id: string;
        name: string;
    }[];
    /**
     * 把本家条目转成共享骨架的中间结构。
     *
     * ⚠️ 本家三处**真实差异**：
     * 1. `contextWindow` 远端权威值优先、兜底表估值次之（见 `contextWindowFor`）；
     * 2. `maxTokens` **仅当远端声明时**才带（不编造默认值）；
     * 3. `reasoning` 的 `id` 用 **wire 值 `openclawLevel`**、`name` 用**产品侧
     *    `level`** —— 两者来源不同，是本家最容易搞错的地方（见 `reasoningFor`）。
     */
    private toCatalogEntry;
    /**
     * 候选表里下一个会改变徽标的时刻（epoch 毫秒），没有则 undefined。
     *
     * 供全局活动边界播报器排程（`src/index.ts` 的 `edgeSources`）。限免的起止是
     * **绝对时刻**（上游给 ISO 字符串），客户端的做法正是「算最近边界 + `setTimeout`
     * 重拉一次」（asar @32483752）。没有这条，活动一结束徽标最多再挂一个后台刷新
     * 周期（20 分钟）—— 那是 issue #101 点名的「活动过期而用户仍按优惠期选择」。
     *
     * ⚠️ 时钟与 `toCatalogEntry` **同源**（同一个 `options.now`），否则单测里会出现
     * 两个「现在」。⚠️ **零网络**：只读内存里的候选表。
     */
    nextPromotionEdgeAt(nowMs?: number): number | undefined;
    private loadCatalogEntries;
    /**
     * 同步视图（`listAllModels` 用）。
     *
     * ⚠️ **不能** `await ensureRemoteModels()`（同步契约）—— 读 `remoteModels`
     * 缓存，未落地时回退静态兜底表（这正是原实现的语义）。
     */
    private syncCatalogEntries;
    listModels(_provider: string): Promise<readonly LlmModelInfo[]>;
    /**
     * 解析模型元信息。
     *
     * ⚠️ 原实现里的三处判据（context / maxTokens / reasoning）现已收敛到
     * `toCatalogEntry`；骨架的 `resolveModel` 只做回填与「不声明未知」。
     */
    resolveModel(provider: string, model: string, signal?: AbortSignal): Promise<LlmResolvedModelInfo>;
    /**
     * 兼容 0.1.1-rc.2：新版 `LlmRuntime.prepareCall()` 会调用
     * `registration.adapter.prepareCall(...)`，而本仓库链接的 dsh-llm 副本
     * 基类尚未提供该方法，缺少时会在每轮请求开始时抛
     * `registration.adapter.prepareCall is not a function`。
     * 与 `BuddyAdapter` 同款 shim。
     */
    prepareCall(provider: string, model: string, signal?: AbortSignal): Promise<{
        model: LlmResolvedModelInfo;
        stream: (options: GenerateOptions) => AsyncIterable<StreamChunk>;
    }>;
    /** 解析客户端版本号（未注入时用兜底值）。 */
    private clientVersion;
    stream(options: GenerateOptions): AsyncIterable<StreamChunk>;
    /** 发起一次 chat 请求；网络失败映射为可重试的 TRANSPORT 错误。 */
    private send;
    /**
     * 消费 SSE 响应并产出 `StreamChunk`。
     *
     * 上游返回标准 OpenAI SSE。移植了 Go 侧 `Aggregate` 的三处兼容处理：
     * 1. **容忍 `data:` 后无空格**（`sse.go:37-39` 注释写明「龙虾上游实测无空格」）——
     *    这里靠 `line.slice(5).trim()` 天然兼容两种形态；
     * 2. `reasoning_content` 单独成块（`sse.go:74-76`）；
     * 3. `tool_calls` 按 `index` 合并（首片带 id/name，后续只带 arguments 片段）。
     *
     * 额外保留 buddy 适配器里两条实测得出的防坑规则（与厂商无关，属协议层）：
     * - **`function.name` 只允许非空覆盖**：后续分片带空串 `""`，
     *   直接覆盖会清空已解析出的工具名 → `unknown tool ""`；
     * - **`finish_reason` 映射顺序**：`length` / 中途断流 / 参数残缺一律归为
     *   `max-tokens`，否则 harness 会执行残缺 JSON 参数并污染会话历史。
     */
    private consumeSse;
}
/**
 * 远端条目的「不可用」短标签（`undefined` = 当前账号可用）。
 *
 * 判据来源只有 `accessible === false` 这一格 —— **不解析 `restrictionHint` 的中文
 * 文案**（那是营销文案，改一个字判据就失效）。原因文案的挑选才用
 * `subscriptionPriority`：这样「订阅专享」与「其它不可用」不会混成一句话，
 * 也不会对已订阅账号误报「需订阅」（那种账号拿到的是 `accessible:true`）。
 *
 * ⚠️ `subscriptionPriority === true ⇒ '需订阅'` 是**共现观察，不是独立取证**
 * （PR #113 对抗审计 P1-1）：实测样本只有 21 条，其中 2 条受限模型恰好同时
 * `subscriptionPriority:true`，而官方 asar 里没有这条映射。若上游该字段的真实
 * 语义是「优先展示」而不是「订阅专享」，这句标签就整体错。当前保留，理由：
 * ①只在 `accessible === false` 时才用到它（不会误标可用模型）；②`'不可用'`
 * 兜底仍在。取证方式是把**已订阅**账号的同一份目录拿来对比这两个字段。
 */
export declare function restrictionLabelFor(model: LobsteraiRemoteModel): string | undefined;
/**
 * 在 `ctx.llm` 上注册 LobsterAI provider 路由与适配器。
 *
 * 路由名与展示名由产品配置驱动，得到 `lobsterai`。
 *
 * ⚠️ 刻意**不**向 DSH 声明可配置 provider（`registerConfigurableProviders`）——
 * 详见 `llm-register-compat.ts` 模块头。
 */
export declare function registerLobsteraiLlm(ctx: Context, options: LobsteraiAdapterOptions): LobsteraiAdapter;
/** 构造远端模型列表请求的完整 URL（供 auth 服务与测试复用）。 */
export declare function buildLobsteraiModelsUrl(product: LobsteraiProduct, credential: LobsteraiCredential, clientVersion: string): string;
/** 模型列表请求超时（与其它控制面请求一致）。 */
export declare const LOBSTERAI_MODELS_TIMEOUT_MS = 30000;
//# sourceMappingURL=lobsterai-adapter.d.ts.map