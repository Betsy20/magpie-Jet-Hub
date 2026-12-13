/**
 * QuWork 网页版登录：起一个**独立 profile、可见**的浏览器窗口，等用户在
 * `https://quwork.cn/chat/login` 完成手机号/微信登录，再从页面 localStorage
 * 读回会话。
 *
 * ## 为什么读 localStorage 就够
 *
 * QuWork Chat 把登录响应归一化后写在 `localStorage['quwork-chat-auth']`：
 *
 * ```json
 * { "version": 2, "session": { "accessToken": "…", "expiresAt": 0,
 *   "llmToken": "sk-…", "user": { "id": 1, "phone": "…" } } }
 * ```
 *
 * `llmToken` 正是模型网关的 Bearer，**只在登录响应里下发一次**（没有换发端点）
 * ⇒ 浏览器登录是拿到它的唯一自动化途径，不需要抓网络响应。
 *
 * ## 复用 `ChromiumSession` 的 CDP 通道
 *
 * 与 `magicrew-browser-login.ts` / `baizhi-browser-login.ts` 同款：
 * `Target.getTargets` → `Target.attachToTarget { flatten: true }` →
 * `Runtime.evaluate`（**必须带 sessionId**）。⚠️ 每轮都要重新 attach：
 * 登录成功后页面会从 `/chat/login` 导航到 `/chat/`，旧 sessionId 会失效。
 *
 * @module src/qurwork-browser-login.ts
 */
import { type QurworkProduct } from './qurwork-product.js';
import { type QurworkChatSession } from './qurwork.js';
/** 等待用户完成登录的上限（毫秒），与 magicrew / monkeycode 同档。 */
export declare const QURWORK_BROWSER_LOGIN_TIMEOUT_MS = 240000;
/** 轮询间隔（毫秒）。 */
export declare const QURWORK_BROWSER_LOGIN_POLL_MS = 500;
/** 页面 localStorage 的会话键。 */
export declare const QURWORK_CHAT_AUTH_STORAGE_KEY = "quwork-chat-auth";
/** 在页面里读取会话原文的表达式（解析留在 Node 侧，便于单测）。 */
export declare const QURWORK_SESSION_EXPRESSION: string;
/** 一个已起好浏览器的网页登录会话。 */
export interface QurworkBrowserLogin {
    /** 收掉浏览器（**幂等**，必须在 `finally` 里调）。 */
    close(): void;
    /**
     * 等用户登完并读到会话；**绝不抛错** —— 用户没登完 / 关窗 / 超时都返回
     * `undefined`，由调用方给可读文案。
     */
    waitForLogin(timeoutMs?: number): Promise<QurworkChatSession | undefined>;
}
/** 浏览器会话的最小依赖面（便于单测注入假会话）。 */
export interface QurworkLoginSession {
    cdp: {
        send: (method: string, params?: unknown, timeoutMs?: number, sessionId?: string) => Promise<unknown>;
    } | undefined;
    readonly exited: boolean;
    start(): Promise<void>;
    dispose(): void;
    readonly userDataDir: string | undefined;
}
/** 起浏览器用的选项。 */
export interface QurworkLoginSessionOptions {
    executablePath: string;
    hideWindow: boolean;
    windowSize: string;
    profilePrefix: string;
    initialUrl: string;
    label: string;
    notFoundHint: string;
    readyTimeoutMs?: number;
    log?: (message: string) => void;
}
/** `createChromiumQurworkLogin` 的依赖（生产缺省全接线；单测逐个注入）。 */
export interface QurworkBrowserLoginDeps {
    product?: QurworkProduct;
    resolveBrowser?: () => string | undefined;
    platform?: NodeJS.Platform;
    executablePath?: string;
    readyTimeoutMs?: number;
    timeoutMs?: number;
    pollIntervalMs?: number;
    readSession?: (session: QurworkLoginSession) => Promise<QurworkChatSession | undefined>;
    sleep?: (ms: number) => Promise<void>;
    now?: () => number;
    log?: (message: string) => void;
    sessionFactory?: (options: QurworkLoginSessionOptions) => Promise<QurworkLoginSession>;
}
/**
 * 通过 CDP 读一次 `localStorage['quwork-chat-auth']`。
 *
 * ⚠️ 任何一步失败都返回 `undefined`（不抛）：这条路径每 500ms 走一次，
 * 「页面还在加载 / 用户还没登」都是正常未完成态。
 */
export declare function readQurworkSessionViaCdp(session: Pick<QurworkLoginSession, 'cdp'>, onError?: (error: unknown) => void): Promise<QurworkChatSession | undefined>;
/**
 * 起浏览器并打开 QuWork 登录页（独立 profile、可见窗口）。
 */
export declare function createChromiumQurworkLogin(deps?: QurworkBrowserLoginDeps): Promise<QurworkBrowserLogin>;
/** 起一次网页登录（便捷包装）；调用方必须在 `finally` 里 `close()`。 */
export declare function startQurworkBrowserLogin(options?: {
    product?: QurworkProduct;
    timeoutMs?: number;
    log?: (message: string) => void;
}): Promise<QurworkBrowserLogin>;
//# sourceMappingURL=qurwork-browser-login.d.ts.map