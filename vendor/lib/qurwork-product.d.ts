/**
 * QuWork（`quwork.cn`）产品常量与模型兜底表。
 *
 * ## 协议事实（2026-12-08 实测）
 *
 * - 模型网关：`https://llm.quwork.cn/v1`，标准 OpenAI Chat Completions
 *   （`GET /v1/models` 与 `POST /v1/chat/completions` 均 200）。
 * - 鉴权：`Authorization: Bearer sk-…`（账号登录后下发的 `llm_token`）。
 * - 账号接口：`https://llm.rrzu.com`（网页登录、`/api/user/self` 积分）。
 * - 网页登录页：`https://quwork.cn/chat/login`（手机号验证码 / 微信扫码 + 阿里云滑块）。
 *   登录成功后 `localStorage['quwork-chat-auth'].session.llmToken` 即模型令牌。
 *
 * @module src/qurwork-product.ts
 */
/** QuWork 渠道 provider id（`provider-registry.ts` 要求纯小写字母）。 */
export type QurworkProviderId = 'qurwork';
/** QuWork 渠道产品配置（纯数据）。 */
export interface QurworkProduct {
    readonly id: QurworkProviderId;
    readonly displayName: string;
    /** OpenAI 兼容模型网关。 */
    readonly apiBase: string;
    /** 账号/积分 API Origin（与模型网关不同域）。 */
    readonly accountBase: string;
    /** 网页登录页（独立可见浏览器窗口打开）。 */
    readonly loginUrl: string;
    /** 默认凭据 ref 名。 */
    readonly defaultCredentialRef: string;
    /** 账号池 ref 前缀。 */
    readonly refPrefix: string;
    /** 首个 token 的等待上限（毫秒）。 */
    readonly chatHeaderTimeoutMs: number;
    /** 流式分块之间的等待上限（毫秒）。 */
    readonly chunkTimeoutMs: number;
}
/** QuWork 产品常量（唯一真相源）。 */
export declare const QURWORK: QurworkProduct;
/** QuWork 模型条目（远端与兜底共用）。 */
export interface QurworkModelEntry {
    readonly id: string;
    readonly name: string;
    readonly contextWindow?: number;
    readonly maxTokens?: number;
    readonly supportsImage?: boolean;
    /** 可选思考档位（只有确实支持切换的模型才声明）。 */
    readonly efforts?: readonly string[];
}
/**
 * 官方远程模型配置的**取数地**（公开静态 CDN，无需凭据）。
 *
 * ⚠️ 这是本表**唯一**的权威来源，别改成「凭记忆填」——`contextWindow` 是自动压缩
 * 阈值的分母：编大了会让压缩在 99 万 token 才触发，编小了会在还剩一半上下文时
 * 就强行压缩（本仓库有过 `128000` 事故，见 `model-catalog-parity.spec.ts` 第 7 节）。
 *
 * 取数方式（只读）：
 * `curl -sS https://img1.rrzuji.cn/qurvis-package/latest/qurvis-desktop-model-config.json`
 * （桌面端 `config/app.config.js` 的 `remoteConfig.modelConfigUrl.prod` 就是这个地址；
 * 测试环境是 `qurvis-package-test/lastest/…-dev.json`，注意上游把 `latest` 拼成了 `lastest`）。
 */
export declare const QURWORK_MODEL_CONFIG_URL = "https://img1.rrzuji.cn/qurvis-package/latest/qurvis-desktop-model-config.json";
/**
 * 本表对齐的官方配置版本（v11 / `updatedAt: 2026-12-11T00:00:00Z`）。
 *
 * ⚠️ **远端 `/v1/models` 不下发任何上下文字段**（实测只有 `id` / `ability_tags`），
 * 所以「窗口 / 输出上限 / 是否支持识图」在这里是**唯一来源**：远端目录里出现、
 * 而本表没有的模型，`contextWindow` 必然缺失 ⇒ DSH 的 `compaction-basic` 在模型
 * 切换预检时直接抛 `no context capacity`（**切换失败**，不是降级）。
 * ⇒ 上游上新模型时必须同步本表，见 `.spec` 的「兜底表每条都必须声明正整数窗口」。
 */
export declare const QURWORK_MODEL_CONFIG_VERSION = 11;
/**
 * 已知模型兜底表（= 官方 `qurvis-desktop-model-config` v11 的 qurwork 投影）。
 *
 * **未知模型不得虚构窗口/输出上限**（本仓库硬约定，见上面 `QURWORK_MODEL_CONFIG_URL`
 * 的注释）。v11 里 `kimi-k2.7-code` / `glm-5.3` / `MiniMax-M2.5` / `kimi-k2.6` 标了
 * `enabled: false`、`glm-5.2` 已从官方配置移除 —— 本表**刻意保留**它们：本表只服务
 * 「远端目录不可用时的兜底」，删掉只会让离线用户少几个可选项，而远端目录（正常态）
 * 永远优先，不会因此放出已下线的模型。
 */
export declare const QURWORK_FALLBACK_MODELS: readonly QurworkModelEntry[];
/** 按 id 查兜底模型元数据（大小写不敏感）。 */
export declare function qurworkFallbackModelOf(id: string): QurworkModelEntry | undefined;
//# sourceMappingURL=qurwork-product.d.ts.map