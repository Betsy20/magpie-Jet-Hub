/**
 * QuWork 上游协议、凭据解析与模型目录。
 *
 * ## 两条凭据、两个域（与 QuWork 桌面端一致）
 *
 * | 用途 | 字段 | 认证 |
 * |---|---|---|
 * | 模型推理（`llm.quwork.cn`） | `llm_token`（`sk-…`） | `Authorization: Bearer` |
 * | 积分查询（`llm.rrzu.com`） | `access_token`（JWT） | `Authorization: Bearer` |
 *
 * `llm_token` 只在网页登录响应里下发一次（之后没有换发端点），故它是长期材料；
 * `access_token` 约 2 小时过期，可在 `/api/user/refresh` 换新。
 *
 * @module src/qurwork.ts
 */
import { type QurworkModelEntry, type QurworkProduct } from './qurwork-product.js';
/** 落盘在 DSH credentials store 中的 QuWork 账号凭据。 */
export interface QurworkCredential {
    /** 模型令牌（`sk-…`），推理请求的 Bearer。 */
    readonly llm_token: string;
    /** 账号访问令牌（JWT），只用于积分查询；可经 refresh 换新。 */
    readonly access_token?: string;
    /** access_token 的过期时刻（毫秒）。 */
    readonly access_expires_at?: number;
    readonly user_id?: string;
    readonly username?: string;
    readonly nickname?: string;
    readonly phone?: string;
}
/** 带 HTTP 状态码的上游错误。 */
export declare class QurworkUpstreamError extends Error {
    readonly status: number;
    constructor(message: string, status: number);
}
/** 网页登录后从 `localStorage['quwork-chat-auth']` 读出的会话。 */
export interface QurworkChatSession {
    readonly accessToken?: string;
    readonly expiresAt?: number;
    readonly llmToken?: string;
    readonly user?: Record<string, unknown>;
}
/** 解析 localStorage 里的 `quwork-chat-auth`；结构不合法返回 `undefined`。 */
export declare function parseQurworkChatSession(raw: unknown): QurworkChatSession | undefined;
/**
 * 会话 → 可持久化凭据；缺 `llmToken`（未激活账号）返回 `undefined`。
 *
 * ⚠️ **空白串必须与「缺失」同判**：`llm_token` 是推理请求的 Bearer，
 * 写进去一个空串等于把账号标成「已登录但永远 401」——`QurworkAuth` 的
 * 「未下发模型令牌」文案也会因此被绕过（真实缺陷：网页会话里该字段为 `''`）。
 */
export declare function buildQurworkCredential(session: QurworkChatSession): QurworkCredential | undefined;
/** 解析已落盘的凭据 JSON；形状不合法返回 `undefined`。 */
export declare function parseQurworkCredential(raw: string | undefined | null): QurworkCredential | undefined;
/** 账号身份（判重与池内对账用）；`llm_token` 每次登录都可能变，不能当身份。 */
export declare function qurworkIdentityOf(credential: Pick<QurworkCredential, 'user_id' | 'phone' | 'llm_token'>): string;
/** 手机号打码（账号卡片展示用）。 */
export declare function maskQurworkPhone(phone: string): string;
/** 账号卡片昵称：平台昵称 → 用户名 → 打码手机号 → 短哈希。 */
export declare function qurworkDisplayName(credential: Pick<QurworkCredential, 'nickname' | 'username' | 'phone' | 'llm_token'>): string;
/**
 * 模型请求头（标准 Bearer，无厂商签名/自定义头）。
 *
 * ⚠️ 第二个参数是 **Accept**，不是 Content-Type：
 * 请求体永远是 JSON，`Content-Type` 必须恒为 `application/json`；
 * 只有 `Accept` 才用来声明「我要接收 SSE 事件流」。
 * 旧实现把 `'text/event-stream'` 写进了 `Content-Type`，上游按事件流
 * 解析不了 JSON，`model` 字段被读成空串，对话全链路 400
 * `Model name not specified`（2026-12-09 实测）。
 */
export declare function qurworkHeaders(llmToken: string, accept?: 'application/json' | 'text/event-stream'): Record<string, string>;
/** `POST /v1/chat/completions` URL。 */
export declare function qurworkChatUrl(product?: QurworkProduct): string;
/** `GET /v1/models` URL。 */
export declare function qurworkModelsUrl(product?: QurworkProduct): string;
/** `GET /api/user/self` URL。 */
export declare function qurworkSelfUrl(product?: QurworkProduct): string;
/** `GET /api/user/refresh` URL。 */
export declare function qurworkRefreshUrl(product?: QurworkProduct): string;
/** 远端 `/v1/models` 的原始条目（只列本仓读到的字段）。 */
interface RawQurworkModel {
    id?: unknown;
    name?: unknown;
    ability_tags?: unknown;
    context_length?: unknown;
    context_window?: unknown;
    max_tokens?: unknown;
    modalities?: {
        input?: unknown;
    };
}
/**
 * 判断一条远端模型是否**对话可用**。
 *
 * 规则（宁可少列，也不把出图/视频/向量模型混进模型选择器）：
 * - `ability_tags` 含 `image` / `video` / `audio` / `embedding` ⇒ 排除；
 *   ⚠️ `视觉` 是**输入**能力，不排除。
 * - id 命中非对话关键词 ⇒ 排除。
 */
export declare function isQurworkChatModel(record: RawQurworkModel): boolean;
/**
 * 解析 `GET /v1/models` 的响应体。
 *
 * ⚠️ 网关**不下发** `context_length` / `max_tokens`（2026-12-08 实测只有 `id` /
 * `ability_tags` / `name`），故窗口与输出上限一律从兜底表按 id 查；查不到就**留空**，
 * 绝不编造数字（`contextWindow` 是自动压缩阈值的输入，编大了会让压缩在 99 万 token
 * 才触发）。
 *
 * ⚠️⚠️ **「留空」在宿主侧是硬失败，不是降级**（GitHub issue #240）：DSH 的
 * `compaction-basic` 在模型切换预检里 `if (info.context === undefined) throw
 * TargetPressureConfigError('… no context capacity …')` ⇒ 远端目录里出现、而
 * 兜底表没收录的模型**一选就切不过去**。所以：
 * - 远端若**真的**下发了 `context_length` / `context_window`（另一套网关版本可能有），
 *   一律**优先采用远端值**（下面的 `remoteContext`），避免本地表过期压过权威值；
 * - 远端没下发时，唯一把握来源是 `QURWORK_FALLBACK_MODELS`（= 官方
 *   `qurvis-desktop-model-config` 的投影，见 `qurwork-product.ts` 的版本常量）。
 *   **上游上新模型必须同步那张表**，否则同类失败必然复发。
 */
export declare function parseQurworkModels(body: unknown): QurworkModelEntry[];
/** 兜底目录（远端失败时用）。 */
export declare function qurworkFallbackCatalog(): QurworkModelEntry[];
/**
 * 拉取并解析远端模型目录；失败抛 `QurworkUpstreamError`，由调用方回落兜底表。
 */
export declare function fetchQurworkModels(llmToken: string, options?: {
    fetcher?: typeof fetch;
    signal?: AbortSignal;
    product?: QurworkProduct;
}): Promise<QurworkModelEntry[]>;
/** 解析 `/api/user/self` 的 `data`（积分/身份）。 */
export interface QurworkSelfInfo {
    readonly userId?: string;
    readonly nickname?: string;
    readonly phone?: string;
    readonly activated?: boolean;
    readonly totalPoints?: number;
    readonly limitedPoints?: number;
    readonly permanentPoints?: number;
    readonly subscription?: {
        readonly planName?: string;
        readonly totalPoints?: number;
        readonly usedPoints?: number;
        readonly remainingPoints?: number;
        readonly expiresAt?: string;
    };
}
/** 解析 `GET /api/user/self` 响应体里的 `data`。 */
export declare function parseQurworkSelf(body: unknown): QurworkSelfInfo | undefined;
export {};
//# sourceMappingURL=qurwork.d.ts.map