/**
 * Today（`todayai.cn` / `today.ai`）上游协议、Cookie 清洗与 JWT 会话交换。
 *
 * 移植自 `cpa-today-plugin`（`internal/today/cookie.go` & `internal/today/client.go`）：
 *
 * 1. 认证链：
 *    浏览器 session cookie (`__Secure-better-auth.session_token`)
 *      -> POST `{appBase}/api/token` `{ audience: apiBase, expiresIn: 3600 }` -> `{ token, expiresIn }`
 *      -> `Authorization: Bearer <JWT>` 请求 `{apiBase}/v1/*`
 * 2. 对话链（非 OpenAI 协议、无 SSE，需轮询）：
 *    - `PUT /v1/pricing/model-option` `{ optionId }` 切换模型
 *    - `POST /v1/messages` `{ content, messageType: "text", clientMessageId, channel: "main" }` -> `{ threadId, messageId }`
 *    - `GET /v1/conversations/messages?isMainChat=true&limit=3` 轮询直到匹配 `threadId`、
 *      `role === 'assistant'` 且 `state === 'completed' || isFinal === true`
 * 3. 额度与模型清单：
 *    - `GET /v1/pricing/status` -> `data.status.{ plan, usage, modelOptions }`
 *    - `GET /v1/users/me` -> `{ id, email, plan }`
 *
 * @module src/today.ts
 */
import { type TodayModelEntry, type TodayProduct, type TodayRealm } from './today-product.js';
/** Better Auth 在 HTTPS 下使用的主会话 Cookie 名。 */
export declare const TODAY_SESSION_COOKIE_NAME = "__Secure-better-auth.session_token";
/** 落盘在 DSH credentials store 中的 Today 账号凭据。 */
export interface TodayCredential {
    /** 规范化后的完整 Cookie 请求头串。 */
    readonly cookie_raw: string;
    /** 站点域（`cn` = todayai.cn，`global` = today.ai）。 */
    readonly realm: TodayRealm;
    readonly user_id?: string;
    readonly email?: string;
    readonly plan?: string;
    readonly nickname?: string;
}
/** 带有 HTTP 状态码的上游调用错误。 */
export declare class TodayUpstreamError extends Error {
    readonly status: number;
    readonly retryAfterMs?: number;
    constructor(message: string, status: number, retryAfterMs?: number);
}
/** `normalizeTodayCookieInput` 返回结果。 */
export interface NormalizedTodayCookie {
    readonly header: string;
    readonly realmHint?: TodayRealm;
}
/** 注册需要随 `clearTodayRuntimeCaches` 一并清理的附属缓存回调。 */
export declare function registerTodayCacheCleaner(fn: () => void): void;
/** 仅供单测清空运行时缓存。 */
export declare function clearTodayRuntimeCaches(): void;
/** 计算凭据稳定指纹，用作 JWT / 模型选择缓存键与去重依据。 */
export declare function todayCredentialFingerprint(cookieRaw: string): string;
/** 按凭据身份或指纹生成简短账号标识后缀。 */
export declare function todayAccountSuffix(credential: Pick<TodayCredential, 'user_id' | 'cookie_raw'>): string;
/** 解析凭据 JSON 字符串；若非合法 TodayCredential 返回 `undefined`。 */
export declare function parseTodayCredential(raw: string | undefined | null, expectedRealm?: TodayRealm): TodayCredential | undefined;
/** 清洗用户粘贴的 Cookie 文本并提取站点域名提示（`cn` / `global`）。 */
export declare function normalizeTodayCookieInput(raw: string): NormalizedTodayCookie;
/** 从响应头 Set-Cookie 提取 Better Auth 会话 Cookie。 */
export declare function extractTodayCookiesFromHeaders(headers: Headers): string;
/** 对 401/403 拒绝结果给出明确的中文排障提示。 */
export declare function diagnoseTodayCookieFailure(cookieHeader: string): string;
/** 用 session cookie 向 `{appBase}/api/token` 换出 API JWT（带缓存）。 */
export declare function exchangeTodayJwt(credential: TodayCredential, product: TodayProduct, options?: {
    fetcher?: typeof fetch;
    signal?: AbortSignal;
    forceRefresh?: boolean;
}): Promise<string>;
/** 拉取当前用户信息 `/v1/users/me`。 */
export declare function fetchTodayMe(credential: TodayCredential, product: TodayProduct, options?: {
    fetcher?: typeof fetch;
    signal?: AbortSignal;
}): Promise<{
    id?: string;
    email?: string;
    plan?: string;
}>;
/** 拉取 `/v1/pricing/status` 中的 `data.status`。 */
export declare function fetchTodayPricingStatus(credential: TodayCredential, product: TodayProduct, options?: {
    fetcher?: typeof fetch;
    signal?: AbortSignal;
}): Promise<Record<string, unknown>>;
/** 从 `/v1/pricing/status` 提取当前可用模型目录。 */
export declare function parseTodayModelsFromPricingStatus(status: Record<string, unknown>): TodayModelEntry[];
/** 确保上游选中了目标模型选项（10 分钟内相同选择做内存缓存跳过）。 */
export declare function ensureTodayModelOption(credential: TodayCredential, product: TodayProduct, optionId: string, options?: {
    fetcher?: typeof fetch;
    signal?: AbortSignal;
}): Promise<void>;
/** `sendTodayMessage` 发送结果锚点（供轮询锁消息与多轮延续使用）。 */
export interface TodaySentMessage {
    readonly threadId: string;
    readonly messageId?: string;
    readonly clientMessageId: string;
}
/** 发送一轮用户消息，返回会话与消息锚点。 */
export declare function sendTodayMessage(credential: TodayCredential, product: TodayProduct, text: string, options?: {
    fetcher?: typeof fetch;
    signal?: AbortSignal;
    threadId?: string;
}): Promise<TodaySentMessage>;
/** `pollTodayReply` 返回结果。 */
export interface TodayPollResult {
    readonly text: string;
    readonly messageId?: string;
    readonly rewritten: boolean;
}
/** 轮询 `GET /v1/conversations/messages` 直到助手回复完成，按消息 ID 与游标安全推进。 */
export declare function pollTodayReply(credential: TodayCredential, product: TodayProduct, threadId: string, options?: {
    fetcher?: typeof fetch;
    signal?: AbortSignal;
    timeoutMs?: number;
    initialIntervalMs?: number;
    maxIntervalMs?: number;
    userMessageId?: string;
    clientMessageId?: string;
    excludeAssistantIds?: ReadonlySet<string>;
    onDelta?: (delta: string) => void;
}): Promise<TodayPollResult>;
/** 国际版发送邮箱 OTP 验证码。 */
export declare function sendTodayEmailOtp(email: string, product: TodayProduct, fetcher?: typeof fetch): Promise<void>;
/** 国际版使用邮箱 OTP 验证码换取 Cookie。 */
export declare function verifyTodayEmailOtp(email: string, otp: string, product: TodayProduct, fetcher?: typeof fetch): Promise<string>;
/** 按目标产品校验 Cookie 有效性与跨站误填检测。 */
export declare function authenticateTodayCookie(rawCookie: string, product: TodayProduct, fetcher?: typeof fetch): Promise<TodayCredential>;
//# sourceMappingURL=today.d.ts.map