/**
 * AStudio（讯飞 AstronStudio 桌面端）provider 的产品配置 —— **唯一真相源**。
 *
 * ## 协议速览（2026-10-15 首测；推理基址 2026-11-07 迁移后复测，详见 `docs/agent-notes/providers-astudio.md`）
 *
 * | 用途 | 方法 | 地址 | 认证 |
 * |---|---|---|---|
 * | 对话 | POST | `https://astronstudio-api-volces-prod.xf-yun.com/model-gateway/v1/responses` | `Authorization: Bearer <modelBearerToken>` |
 * | 模型目录 | GET | `https://astronstudio-api-volces-prod.xf-yun.com/api/v1/model-manager/models` | 同上 |
 * | 活体凭据（权威源） | GET | `https://agent.xfyun.cn/xingchen-studio/bot/models/configs` | `Cookie` 四字段串 |
 *
 * 三条与其余 provider 不同的**结构性事实**（都不是从代码推出来的，必须实测才知道）：
 *
 * 1. **推理是 Responses 协议，不是 Chat Completions**：同一基址下
 *    `/chat/completions` 恒 **404** `API endpoint not found`（2026-11-07 只验了
 *    这一条就误判「整个前缀下线」，2026-11-16 实测 `/responses` 全通 —— 详见
 *    {@link ASTUDIO_MAAS_BASE_URL} 的对照表）。目录在同一个域的
 *    `/api/v1/model-manager` 前缀下。
 *    ⚠️ 目录基址**没有** `/v1/models`（新推理基址的 `/v1/models` 是 405 `method not allowed`）——
 *    按「OpenAI 兼容网关必有 `/v1/models`」的直觉去拼会一路 404/405。
 * 2. **推理端点的 `model` 只认裸 slug**：本地回环网关（`127.0.0.1:4605/v1/models`）
 *    把每个模型下发**两份**（`builtin/<base64url(裸 slug)>` 为 `visibility:list`、
 *    裸 slug 为 `hide` 别名），那是 acode 内核的**内部路由标识**；而上游推理端点
 *    只认裸 slug —— 实测发 `builtin/eG9wZHN2NGZsYXNoMDczMWlu` 回
 *    **HTTP 502** `{"error":{"code":"model_not_found","message":"no category route found"}}`，
 *    发 `xopdsv4flash0731in` 正常 200。⇒ 本 provider 不复刻 `builtin/` 前缀。
 * 3. **失败有两种信封形态**（都要判，见 `astudio.ts`）：
 *    目录/账号面是 `{code, message, data}`（**HTTP 仍是 200**，`code !== 0` 即失败）；
 *    推理面是 OpenAI 裸体，失败时 `{"error":{code,message,type}}` 配非 2xx。
 *
 * ## 客户端形态（决定了本 provider 的「登录」与众不同）
 *
 * AStudio 是 Electron 桌面端（AUMID `cn.xfyun.acode`，产品版本 3.6.4），登录方式是
 * **微信扫码**，会话以**明文**落在 `<安装数据目录>\userdata\astron-session.json`。
 * 授权页与回调都在**客户端自己**手里（我们无从走完），所以 `astudio-oauth.ts` 做的是
 * **导入本机既有会话**，而不是再造一套 PKCE —— 造了也没有能走完它的授权端点。
 */
import { homedir } from 'node:os';
import { join } from 'node:path';
// ── 端点路径 ────────────────────────────────────────────────────────────
/**
 * 推理端点路径（接在 {@link ASTUDIO_MAAS_BASE_URL} 之后）。
 *
 * ⚠️⚠️ 本家用的是 **OpenAI Responses 协议**（`/responses`），**不是**
 * Chat Completions。同一基址下的 `/chat/completions` 恒 404，见基址注释。
 */
export const ASTUDIO_CHAT_PATH = '/responses';
export const ASTUDIO_CATALOG_PATH = '/api/v1/model-manager/models';
export const ASTUDIO_API_KEY_CONFIG_PATH = '/bot/models/configs';
/**
 * 推理网关基址（**OpenAI Responses**，与会话 JWT 配套）。
 *
 * ## ⚠️⚠️ 2026-11-16 真机实测订正：上一版「整段下线」的结论是过宽的推断
 *
 * 旧注释（2026-11-07）写「`…/model-gateway/v1` 下任何路径（含
 * `/chat/completions`）都回 404 ⇒ 整段下线」，据此把基址改成了 MaaS
 * `maas-api.cn-huabei-1.xf-yun.com/v1`。**那条推断只验了一个路径**，实测结论是：
 *
 * | 路径（同一基址） | 凭据 | 结果 |
 * |---|---|---|
 * | `POST /model-gateway/v1/responses` | 会话 JWT | **200**（7 个目录模型全通，含 tools） |
 * | `POST /model-gateway/v1/chat/completions` | 会话 JWT | **404** `API endpoint not found` |
 * | `POST maas-api…/v1/chat/completions` | 会话 JWT | **401** `HMAC signature cannot be verified: apikey not found` |
 * | `POST maas-api…/v1/chat/completions` | `api_key`（configs 拉到的） | **403** `11200 no valid authorization: … lacks an active order` |
 *
 * ⇒ 真实形态是「**前缀活着，只是只提供 `/responses`**」，而 MaaS 那条腿只认
 * `api_key`、且本机账号在那套账本里**没有生效订单**（403 `11200`）。
 * 客户端 3.6.4 的 `maasBaseUrl` 仍指本值，调的也是 `/responses`。
 *
 * ⚠️ 两个账本不要混：积分/签到走 `agent.xfyun.cn/xingchen-studio`（Cookie），
 * 推理走本基址（**会话 JWT**）。「面板有积分」**不等于**「MaaS 有订单权限」。
 */
export const ASTUDIO_MAAS_BASE_URL = 'https://astronstudio-api-volces-prod.xf-yun.com/model-gateway/v1';
/** 凭据文件路径的环境变量覆盖（单测/非默认安装位置用）。 */
export const ASTUDIO_SESSION_FILE_ENV = 'DSH_ASTUDIO_SESSION_FILE';
/**
 * 会话失效的业务码（语义：需要**人工重新登录**，静默重试无意义）。
 *
 * ⚠️ 只登记**实测见过**的三个：`1002` / `1005` / `80000`。其余非 0 码一律走
 * 「可重试」，不要在这里顺手加码 —— 加错会把一次瞬时故障固化成「账号已死」
 * （本仓库 codearts 有过同型的「单向门」事故）。
 *
 * ⚠️ `80000` 是**实测的账号后端会话失效形态**：HTTP **恒 200** +
 * `{code:80000, desc:"登录异常，请重新登录"}`（fact 402/403，两个额度端点与
 * `bot/models/configs` 都是这个形状）。它原先**不在**本集合里，后果链是
 * `parseAstudioEnvelope.sessionDead=false` → `extractAstudioApiKey.terminal=false`
 * → `refreshOnce` 的终态判定**只剩**「服务端中文文案命中正则」这一条兜底：
 * 文案一改，一次真失效就从「终态、停调度」退化成「可重试、每 30 分钟白撞一次」。
 * 客户端自己的 `isAuthoritativeModelCredentialFailure` 集合只含 {401,403,1002,1005}
 * 同样不含 80000 ⇒ 这是**客户端的真实缺陷**，我们这边必须按码值判，不能跟着漏。
 *
 * ⚠️ 与「换凭据触发条件」区分开：客户端侧实测**只有上游 HTTP 401** 才会重取
 * `modelBearerToken`（见 `astudio-auth.ts` 模块头），流内 `code` 不参与凭据轮换。
 * 本集合回答的是另一个问题：「重取之后仍然失败 ⇒ 是不是该报『请重新登录』」。
 */
export const ASTUDIO_SESSION_DEAD_CODES = Object.freeze(new Set([1002, 1005, 80000]));
/**
 * 兜底模型表 —— **2026-10-15 实测上游目录里的全部 6 个模型**。
 *
 * ⚠️ 任务描述要求的 `glm5.3flash` **在本账号目录里不存在**（对全量 JSON 搜
 * `glm5.3` / `5.3flash` 零命中，`flash` 只命中 `DeepSeek-V4-Flash`）。最接近的
 * GLM 同族是 `GLM-5.2`（slug `xopglm52`）⇒ 端到端验证以它交付，并写明差异。
 * 这里**不编造**一个 `glm5.3flash` 条目：目录里放一个上游不认的 slug，症状是
 * 用户选中后 502 `model_not_found`，比「列表里没有它」糟糕得多。
 */
const ASTUDIO_FALLBACK_MODELS = Object.freeze([
    {
        id: 'xopglm52',
        name: 'GLM-5.2',
        contextWindow: 1_000_000,
        maxTokens: 128_000,
        efforts: ['none', 'high', 'max'],
        defaultEffort: 'high',
        supportsImage: false,
    },
    {
        id: 'astronclaw-auto',
        name: 'Auto',
        contextWindow: 1_000_000,
        maxTokens: 384_000,
        efforts: ['none', 'high'],
        defaultEffort: 'high',
        supportsImage: false,
    },
    {
        id: 'xopdsv4flash0731in',
        name: 'DeepSeek-V4-Flash',
        contextWindow: 1_000_000,
        maxTokens: 384_000,
        efforts: ['none', 'high', 'max'],
        defaultEffort: 'high',
        supportsImage: false,
    },
    {
        id: 'xopdeepseekv4pro0813',
        name: 'DeepSeek-V4-Pro',
        contextWindow: 1_000_000,
        maxTokens: 384_000,
        efforts: ['none', 'high', 'max'],
        defaultEffort: 'high',
        supportsImage: false,
    },
    {
        id: 'spark-x2.5',
        name: 'Spark-X2.5',
        contextWindow: 262_144,
        maxTokens: 256_000,
        efforts: ['none', 'high'],
        defaultEffort: 'high',
        supportsImage: false,
    },
    {
        id: 'spark-x2.6-preview',
        name: 'Spark-X2.6-Preview',
        contextWindow: 262_144,
        maxTokens: 256_000,
        efforts: ['none', 'high'],
        defaultEffort: 'high',
        supportsImage: false,
    },
]);
/**
 * 桌面端明文凭据文件的**默认路径**（按当前用户推导）。
 *
 * ⚠️⚠️ **必须是推导值，不得写字面量绝对路径**（2026-10-18 审计 P1）。
 *
 * 原实现硬编码了开发机的
 * `E:\Users\<某人>\AppData\Local\Programs\AStudio Data\userdata\astron-session.json`，
 * 后果链是**静默且误导**的：
 * - 客户端的默认登录档就是「⚡ 一键导入本机桌面端凭据」（`jet-hub.js` 的
 *   `useState('local')`、`new-account.js` 的 `astudioLoginMethod ?? 'local'`）
 *   ⇒ 除该开发机外**所有**用户点这个按钮都必然失败；
 * - 而失败文案写「请先启动 AStudio 客户端并登录」（`astudio-auth.ts`）——
 *   用户的客户端**本来就登录着**，照做**永远不会成功**，因为代码查的是别人机器上
 *   的路径 ⇒ 文案把用户引向一个不存在的动作，且不提示唯一的自救手段
 *   （`DSH_ASTUDIO_SESSION_FILE`）。
 *
 * 同型先例（照抄其口径）：`src/chromium-session.ts` 用 `env.LOCALAPPDATA` 拼
 * Chrome 安装路径；`src/zcode.ts` 同法登记 `%LOCALAPPDATA%\Programs\ZCode\…`。
 *
 * ⚠️ 非 Windows 或 `LOCALAPPDATA` 缺失时回落到 `<homedir>/AppData/Local`：
 * AStudio 是 Windows Electron 桌面端（AUMID `cn.xfyun.acode`），该回落只为了让
 * 单测 / CI 拿到一个**可预期**的路径，不代表本家支持别的平台。
 */
export function defaultAstudioSessionFilePath(env = process.env) {
    const localAppData = (env['LOCALAPPDATA'] ?? '').trim();
    const base = localAppData.length > 0 ? localAppData : join(homedir(), 'AppData', 'Local');
    return join(base, 'Programs', 'AStudio Data', 'userdata', 'astron-session.json');
}
export const ASTUDIO = {
    id: 'astudio',
    // ⚠️ 与客户端 `PROVIDERS` 里的 label 逐字一致（rail 宽度算式依赖它）。
    displayName: 'AStudio',
    maasBaseUrl: ASTUDIO_MAAS_BASE_URL,
    chatPath: ASTUDIO_CHAT_PATH,
    catalogBaseUrl: 'https://astronstudio-api-volces-prod.xf-yun.com',
    catalogPath: ASTUDIO_CATALOG_PATH,
    authBaseUrl: 'https://agent.xfyun.cn/xingchen-studio',
    apiKeyConfigPath: ASTUDIO_API_KEY_CONFIG_PATH,
    defaultCredentialRef: 'ASTUDIO_ACCESS_TOKEN',
    clientType: '21',
    /**
     * ⚠️⚠️ **2026-11-28 由 `3.6.4` 抬到 `3.7.1`**（GitHub #190）。
     *
     * ## 证据（官方安装器自己的遥测，不是猜的）
     *
     * 报障者本机残留：
     * `C:\AStudio\telemetry-install\v1\production\install\0\terminal.json`
     * 事件 `APP_INSTALL_SUCCESS`：
     *
     * | 字段 | 值 |
     * |---|---|
     * | `target_version` | **3.7.1** |
     * | `app_version` | **3.7.1** |
     * | `actual_version` | **3.7.1.255** |
     * | `acode_runtime_version` | `1.0.7-rc.21` |
     * | `source` / `install_type` | `manual_installer` / `fresh` |
     * | `occurredAt` | `2026-11-26T06:29:04Z` |
     *
     * ⇒ **官方客户端当前版本是 `3.7.1`**（完整 `3.7.1.255`），而本仓还是 `3.6.4`
     * —— 落后一个次版本。上方那张表已经证明**这个串会决定服务端下发什么**
     * （`3.5.2` ⇒ 7 条、`3.6.4` ⇒ 8 条），所以它不是「随手改的美化值」。
     *
     * ## 为什么怀疑它就是 `API_KEY_DISABLED` 的成因
     *
     * 上游对旧凭据的回应是
     * `{"code":"API_KEY_DISABLED","message":"Please upgrade to the latest version of AStudio."}`
     * —— **字面要求「升级到最新版」**。本仓此前把这个码兜成 `auth` 并劝用户「重新登录」，
     * 而报障者实测重登**反而更糟**（旧凭据成功 10 次、重登后 135 次 0 成功）。
     *
     * ⚠️ **但这不是已证实的因果**：我本地没有该校验凭据，无法端到端复现
     * 「3.6.4 ⇒ API_KEY_DISABLED / 3.7.1 ⇒ 200」。这一格**只按证据前进了一格**
     * （把版本串对齐官方），真验要等报障者用新版本重试。
     */
    studioVersion: '3.7.1',
    requestTimeoutMs: 30_000,
    chatHeaderTimeoutMs: 60_000,
    // ⚠️ **必须 ≥300s**：长上下文模型的两次 SSE 字节之间实测可静默 >45s，
    // 而官方内核自己用的就是 `stream_idle_timeout_ms=300000`。120s 会把一次
    // 正常但慢的长思考**掐成** `TIMEOUT`（且 harness 会重试 ⇒ 双倍计费）。
    chunkTimeoutMs: 300_000,
    fallbackModels: ASTUDIO_FALLBACK_MODELS,
};
//# sourceMappingURL=astudio-product.js.map