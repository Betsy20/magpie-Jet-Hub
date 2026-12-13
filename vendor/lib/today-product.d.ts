/**
 * Today（国内版 `todayai.cn` + 国际版 `today.ai`）站点常量与模型元数据。
 *
 * ## 为什么是两个独立的 provider id
 *
 * - 国内版（`today`，`todayai.cn`）与国际版（`todayintl`，`today.ai`）账号体系、
 *   Cookie 与模型套餐配额相互独立、互不通用；
 * - 模型目录在宿主按 provider id 各自缓存一份，合并成单 id 会导致两站账号目录串台；
 * - `provider-registry.ts` 要求 id 必须为纯小写字母（`^[a-z]+$`），故国际版命名为
 *   `todayintl`（与 `minimaxintl` / `autoclawintl` / `agnescodeintl` 同约定）。
 *
 * @module src/today-product.ts
 */
/** Today 站点 provider id。 */
export type TodayProviderId = 'today' | 'todayintl';
/** Today 上游区域。 */
export type TodayRealm = 'cn' | 'global';
/** Today 站点产品配置（纯数据）。 */
export interface TodayProduct {
    readonly id: TodayProviderId;
    readonly realm: TodayRealm;
    readonly displayName: string;
    readonly appBase: string;
    readonly apiBase: string;
    readonly authBase: string;
    /**
     * 凭据引用默认前缀/名称。
     * ⚠️ 两站必须不同名且与 `jet-hub-store.ts` 的 `REF_PREFIX_TO_PROVIDER` 对应。
     */
    readonly defaultCredentialRef: string;
    readonly refPrefix: string;
    /** 是否支持邮箱 OTP 验证码登录（国内版 todayai.cn 上游已停用）。 */
    readonly supportsEmailOtp: boolean;
    /** 轮询等待回复的总超时（毫秒）。 */
    readonly fetchTimeoutMs: number;
    /** 初始轮询间隔（毫秒）。 */
    readonly initialPollIntervalMs: number;
    /** 轮询间隔上限（毫秒）。 */
    readonly maxPollIntervalMs: number;
}
/** Today 国内版（`todayai.cn`）。 */
export declare const TODAY: TodayProduct;
/** Today 国际版（`today.ai`）。 */
export declare const TODAY_INTL: TodayProduct;
/** 两站产品常量（唯一真相源）。 */
export declare const TODAY_PRODUCTS: readonly TodayProduct[];
/** 上游模型条目。 */
export interface TodayModelEntry {
    readonly optionId: string;
    readonly id: string;
    readonly name: string;
    readonly contextWindow?: number;
    readonly maxTokens?: number;
}
/**
 * 已知模型兜底表。
 *
 * 上游真实可用清单由 `GET /v1/pricing/status` 的 `modelOptions.options[]` 实时下发
 * （随账号套餐变化）。这里仅作无缓存/探测失败时的保守兜底与显示名参考；
 * 未知模型 id 仍可按 `model.<id>` 约定透传给上游判定。
 */
export declare const TODAY_KNOWN_MODELS: readonly TodayModelEntry[];
/** 按 id 或 optionId 解析模型，未收录时按 `model.<bare>` 动态构造。 */
export declare function resolveTodayModelEntry(modelId: string): TodayModelEntry | undefined;
/** 按 provider id 取对应的 TodayProduct。 */
export declare function todayProductOf(provider: string): TodayProduct;
//# sourceMappingURL=today-product.d.ts.map