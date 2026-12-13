/**
 * Accio 的协议常量、凭据结构与纯函数。
 *
 * ## 协议总览（全部 2026-10-12 实测，详见 `docs/agent-notes/providers-accio.md`）
 *
 * ```
 * POST {gateway}/api/adk/llm/generateContent?sg_k={md5(requestId)}
 *   headers: Content-Type / Accept: text/event-stream / utdid / version / appKey:'OneChat'
 *   body   : Gemini 风格信封（键 snake_case）+ token（★ 必须在 body，放 Authorization 头恒 402）
 * ```
 *
 * ⚠️ **不需要 SecurityGuard 签名**（实测：不带 `pctb-x-*` 同样 200）。
 * 参考实现把它当必需，故背上了 `security_guard.node` 与一串阿里 DLL —— 本实现不需要。
 */
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { ACCIO } from './accio-product.js';
/**
 * 秒→毫秒归一化。**所有**写入 `expires_at` 的地方都必须经过它。
 *
 * @param raw 上游 `expiresAt`（**秒**）或已是毫秒的值。
 * ⚠️ `> 1e12` 视为已是毫秒（防御性：容忍上游某天改单位）。
 */
export function accioExpiresAtMs(raw) {
    const n = typeof raw === 'number' ? raw : Number(raw);
    if (!Number.isFinite(n) || n <= 0)
        return undefined;
    return n > 1e12 ? Math.round(n) : Math.round(n * 1000);
}
/** 凭据的过期时刻（毫秒）；读不到返回 `undefined`（**不伪装成 0**）。 */
export function accioCredentialExpiresAtMs(credential) {
    return accioExpiresAtMs(credential?.expires_at);
}
/** 是否已过期。读不到过期时间时视为**未过期**（让适配器按需续期兜底）。 */
export function isAccioExpired(credential) {
    const at = accioCredentialExpiresAtMs(credential);
    if (at === undefined)
        return false;
    return at <= Date.now();
}
/** 是否可续期 —— ⚠️ 只要求 `refresh_token` 非空（不读池里的 `refreshable`）。 */
export function isAccioRefreshable(credential) {
    return typeof credential?.refresh_token === 'string' && credential.refresh_token !== '';
}
/** 一次请求的 id（也用于 `sg_k` 与 `message_id` 的派生）。 */
export function accioRequestId() {
    return `req-${Date.now()}-${randomUUID().slice(0, 8)}`;
}
/** `sg_k` = md5(requestId) 的 hex。 */
export function accioSgK(requestId) {
    return createHash('md5').update(requestId, 'utf8').digest('hex');
}
/**
 * `message_id` —— ⚠️ **必填**，缺它上游回 400（与其它字段无关）。
 *
 * 掺入随机量：同一 `requestId` 连续两次不能相同（上游可能按它去重）。
 */
export function accioMessageId(requestId) {
    return createHash('md5').update(`${requestId}:${randomBytes(16).toString('hex')}`, 'utf8').digest('hex');
}
/**
 * camelCase → snake_case（递归），与官方客户端的 `Vn()` 同口径。
 *
 * ⚠️ `undefined` 的键**整个丢掉**：保留会让 JSON 里出现 `null`，
 * 而上游对 `system_instruction: null` 之类的处理与「键不存在」不同。
 */
export function accioToSnake(value) {
    if (Array.isArray(value))
        return value.map((v) => accioToSnake(v));
    if (value !== null && typeof value === 'object') {
        const out = {};
        for (const [k, v] of Object.entries(value)) {
            if (v === undefined)
                continue;
            out[k.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`)] = accioToSnake(v);
        }
        return out;
    }
    return value;
}
/**
 * 构造请求体（已 snake_case 化）。
 *
 * ⚠️ 四处硬约束（逐条实测 / 逐字逆向）：
 * 1. `empid` / `tenant` / `iai_tag` **必须空串**（真实值会被拒）；
 * 2. `message_id` **必填**；
 * 3. `token` 必须在 **body**（放 `Authorization` 头恒流内 402）；
 * 4. ⚠️⚠️ **`system_instruction` 是「字符串」，不是 `{parts:[{text}]}` 对象**。
 *    本函数初版照 Gemini 的 `systemInstruction.parts` 形态产出**对象**，
 *    实测**恒回 `HTTP 200` + 流内 `400`**（Task 6 真机验证）。
 *    **权威证据**（官方 proto，`gateway-worker.js`）：
 *    `systemInstruction: gt(e.systemInstruction) ? globalThis.String(e.systemInstruction) : …`
 *    —— 两处都用 `String()` 归一；诊断路径的判据同样是
 *    `typeof t.system_instruction === 'string'`。
 *    ⇒ Accio 与 Gemini 在这一格上**不同形**，别照搬 Gemini。
 */
export function buildAccioBody(options) {
    const camel = {
        model: options.model,
        empid: '',
        tenant: '',
        iaiTag: '',
        requestId: options.requestId,
        userRequestId: options.requestId,
        contents: options.contents,
        // ⚠️ 字符串原样传（不要包成 { parts: [...] }），空串时不产出该键
        systemInstruction: options.systemInstruction === undefined || options.systemInstruction === ''
            ? undefined
            : options.systemInstruction,
        // ⚠️⚠️ **tools 的 JSON Schema 必须保持「字符串化」**（`toAccioTools` 里
        //    `JSON.stringify(fn.parameters)` ⇒ `parameters_json`），**不得**改成包装形态
        //    `{ function_declarations: [{ name, parameters: {…对象…} }] }`。
        //
        //    理由：下面的 `accioToSnake` 会**递归下钻对象与数组**，而**不下钻字符串**。
        //    参数名（`filePath` / `oldString` …）是**数据**，不是协议字段：
        //    · 保持字符串 ⇒ 它们逐字节原样送到上游，不在改写路径上，安全；
        //    · 改成对象   ⇒ 递归 snake 化会把 `filePath` **静默改写成** `file_path`，
        //      与调用方按原 schema 消费的那份定义**失配**，且没有任何报错。
        //    （本仓库首条红线「同一份语义两套判据」的变体：这里是 schema 被当协议字段改写。）
        //
        //    ⚠️ 实测依据见 `docs/agent-notes/providers-accio.md` §4.1.2：
        //    真机探针用的就是扁平字符串形态，上游回了正确的 `function_call` 帧。
        tools: options.tools !== undefined && options.tools.length > 0 ? options.tools : undefined,
        temperature: options.temperature,
        maxOutputTokens: options.maxOutputTokens,
        stopSequences: [],
        properties: {
            utdid: options.utdid,
            version: ACCIO.appVersion,
            appKey: ACCIO.appKey,
            normalizedResponse: 'true',
        },
        token: options.accessToken,
        messageId: accioMessageId(options.requestId),
        incremental: true,
    };
    const body = accioToSnake(camel);
    // ⚠️ properties 子树**不参与** camel→snake 转换：实测成功的形状里
    //    `appKey` 是驼峰、而 `normalized_response` 是 snake（两种键形混用）。
    //    参考实现与官方客户端都只往里补 `normalized_response`，不转换它。
    //    走通用递归转换会把它改成 `app_key` —— 那是**未实测**的形状。
    body.properties = {
        utdid: options.utdid,
        version: ACCIO.appVersion,
        appKey: ACCIO.appKey,
        normalized_response: 'true',
    };
    return body;
}
/** 请求头。⚠️ **不带** SecurityGuard 的 `pctb-x-*`（实测不必需）。 */
export function accioHeaders(options) {
    const headers = {
        'Content-Type': 'application/json',
        Accept: 'text/event-stream',
        /**
         * ★★★ **User-Agent 必须伪装成官方客户端**（GitHub issue #223：反代检测）。
         *
         * ## 为什么这条是真缺陷
         *
         * 我们此前**不发** `User-Agent` ⇒ Node 的 `fetch` 会带上默认值（`node`）。
         * 而官方客户端是 `OneChat` 桌面/应用端 —— 一个请求自称 `node`、其余头却全是
         * `appKey: OneChat` / `version` / `utdid`，这本身就是**最显眼的反代特征**
         * （报障者：登录后「很快」就被判反代并封号）。
         *
         * ## 为什么用 `OneChat/${appVersion}`
         *
         * 不是随手编的：这两个值**本来就是官方客户端的标识**（`ACCIO.appKey = 'OneChat'`、
         * `appVersion = '0.34.4'`，从官方 SDK 的 `~/.accio` 数据与请求头对齐得来），
         * 用它们拼 UA 比 `node` 更接近真实，也不引入**未实测**的新头。
         *
         * ⚠️ 但这仍是**推断**（我们没抓到官方 UA 原文）：若上游校验 UA 与 TLS 指纹/其它头
         * 的一致性，单改 UA 可能不足，也可能需要更精确的串。如实告知用户，不承诺治本。
         */
        'User-Agent': `OneChat/${ACCIO.appVersion}`,
        utdid: options.utdid,
        version: ACCIO.appVersion,
        appKey: ACCIO.appKey,
    };
    if (typeof options.sgcookie === 'string' && options.sgcookie !== '') {
        headers.sgcookie = options.sgcookie;
    }
    /**
     * ⚠️⚠️ **团队身份必须逐请求注入**（issue #177）。
     *
     * 判据用 `trim() !== ''` 而不是 `!== undefined`：上游对**空串头值**的处理未实测，
     * 而官方客户端自己会删掉空值 ⇒ 我们也不发（保守且与其一致）。
     */
    if (typeof options.teamId === 'string' && options.teamId.trim() !== '') {
        headers['x-team-id'] = options.teamId.trim();
    }
    if (typeof options.routeRegion === 'string' && options.routeRegion.trim() !== '') {
        headers['x-accio-route-region'] = options.routeRegion.trim();
    }
    /**
     * ★★★ **`x-package-region`**（issue #177 作者实测，2026-11-27）。
     *
     * ## 这是**另一条独立缺陷**，而且**确实有效**
     *
     * 实测结论（作者原话）：
     * > 「企业账号目录有 GPT 吗？**取决于 `x-package-region: GLOBAL` 头**，与团队身份无关；
     * >  带上后 **30 个可见模型含 9 个 GPT**。」
     *
     * 与 `x-team-id` 的区别很重要：`x-team-id` 对**团队额度无效**（空间是服务端会话状态，
     * 见下方 `x-team-id` 注释的更正），但 `x-package-region` 对**模型可见性有效**。
     *
     * ⚠️ **只对 `global` 区域加**：作者是在**国际站**实测的，`cn` 未实测 ⇒
     *   不给国内站发未验证的头（本仓「未实测的组合是单向下注」的既有纪律）。
     *   若将来确认 `cn` 也需要，再放开这一格。
     */
    if (options.region === 'global') {
        headers['x-package-region'] = 'GLOBAL';
    }
    else if (options.region === 'cn') {
        /**
         * ★★★ **`cn` 也要发 `CN`**（2026-11-27 从官方 `app.asar` 静态取证）。
         *
         * 我第一版只对 `global` 发、`cn` 不发 —— **那是错的**。官方实现（`app.asar` 内）：
         *
         * ```js
         * function aa(e){ let t=e?.trim().toLowerCase()
         *   return t==='cn'||t?.endsWith(':cn') ? 'CN'
         *        : t==='global'||t?.endsWith(':global') ? 'GLOBAL' : 'unknown' }
         * ```
         *
         * 且 `getPackageRegionState()` 在**每个出站请求上都会调用**；
         * 值的最终来源是磁盘 `appInstall.jsonl`，白名单正是 **`CN` | `GLOBAL`**；
         * `unresolved`（盘上无值）才**不下发**该头
         * （`app.asar` 内 `AppTracker` 的「packageRegion 解析降级」事件描述逐字如此）。
         *
         * ⇒ 只要知道区域，官方**两个站都发**。跟着发才对齐。
         */
        headers['x-package-region'] = 'CN';
    }
    return headers;
}
//# sourceMappingURL=accio.js.map