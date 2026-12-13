/**
 * 全渠道出网代理与 HTTP 连接池配置解析（三层优先级 + noProxy + 格式 fail-fast）。
 *
 * ## 设计硬性约束
 *
 * 1. **严禁读取全局进程代理**：绝不读取 `HTTP_PROXY` / `HTTPS_PROXY` / `ALL_PROXY` /
 *    `NO_PROXY` / `NODE_USE_ENV_PROXY`（大小写均不读），避免污染国内直连渠道。
 * 2. **三层优先级（严格无借用兜底）**：账号级 > 渠道级 > 全局默认（默认直连）。
 *    彻底移除「借用同类已登录账号」的隐式回落。
 * 3. **三态代理语义**：
 *    - `""` / 缺省（未设置）：继承下一级（账号级 → 渠道级 → 全局默认 → 直连）；
 *    - `"direct"`（不区分大小写）：强制直连，立即阻断向下继承；
 *    - 代理 URL（`http://` / `https://` / `socks5://` / `socks5h://`，可选 `user:pass@`）：走该代理。
 * 4. **启动期只做格式校验与 fail-fast，绝不做网络可达性探测**：
 *    避免本地 Clash / mihomo 晚于本服务启动时触发容器健康检查失败或无限重启。
 * 5. **诚实边界**：仅 {@link PROXY_SUPPORTED_CHANNELS} 内的 9 个海外渠道支持代理配置；
 *    国内渠道（`codearts`、`qodercn`、`monkeycode`、`minimax`、`doubao` 等）保持严格直连，
 *    配置了代理会打印明确 WARN 告警并忽略，也不继承全局默认代理。
 * 6. **脱敏边界**：所有日志、摘要和校验报错都经过 {@link maskProxyPassword} 脱敏。
 */
import { type NormalizedProxy } from './opencode.js';
/** 本期已接入统一 HTTP Client 与三级代理支持的海外渠道白名单（精确 9 个海外渠道）。 */
export declare const PROXY_SUPPORTED_CHANNELS: readonly ["gemini", "opencode", "minimaxintl", "qoder", "monkeycodeintl", "workbuddy", "agnescodeintl", "todayintl", "magicrewintl"];
export type SupportedProxyChannel = typeof PROXY_SUPPORTED_CHANNELS[number];
/** 强制直连哨兵值（阻断向渠道级/全局默认级继承）。 */
export declare const DIRECT_PROXY_SENTINEL = "direct";
/** 面板显式覆盖为继承上级配置（用于覆盖 YAML / C2A_* 基线，使之跟随全局默认）。 */
export declare const INHERIT_PROXY_SENTINEL = "inherit";
/** 始终内置的本地回环直连保护名单（不可被移除，避免 OAuth 回调 / 本机网关误走代理）。 */
export declare const BUILTIN_NO_PROXY: readonly string[];
export declare const DEFAULT_HTTP_CONNECT_TIMEOUT_MS = 15000;
export declare const DEFAULT_HTTP_TLS_TIMEOUT_MS = 15000;
export declare const DEFAULT_HTTP_KEEPALIVE_TIMEOUT_MS = 30000;
export declare const DEFAULT_HTTP_MAX_CONNECTIONS = 32;
export declare const ACCOUNT_PROXY_CLOSE_GRACE_MS = 30000;
/** 三态配置项：`undefined` = 未配置（继承），`'direct'` = 强制直连，其余为归一代理。 */
export type TriStateProxySetting = {
    readonly state: 'inherit';
} | {
    readonly state: 'direct';
} | {
    readonly state: 'proxy';
    readonly proxy: NormalizedProxy;
};
export type ProxySettingOrigin = 'panel' | 'network.yaml' | 'environment' | 'builtin';
/** 只承载可安全回传给面板的固定输入校验文案。 */
export declare class NetworkPanelInputError extends Error {
}
/** 只保存面板覆盖；缺键等价于继承同级的文件/环境配置。 */
export interface NetworkPanelSettings {
    readonly global?: string;
    readonly channels?: Readonly<Partial<Record<SupportedProxyChannel, string>>>;
    readonly noProxy?: readonly string[];
}
export interface HttpPoolSettings {
    readonly connectTimeoutMs: number;
    readonly tlsHandshakeTimeoutMs: number;
    readonly keepAliveTimeoutMs: number;
    readonly maxConnections: number;
}
export interface ChannelNetworkConfig {
    readonly proxy: TriStateProxySetting;
    readonly proxyOrigin?: ProxySettingOrigin;
    readonly connectTimeoutMs?: number;
    readonly tlsHandshakeTimeoutMs?: number;
    readonly keepAliveTimeoutMs?: number;
    readonly maxConnections?: number;
    /** YAML 中精确账号键 → 三态代理配置。 */
    readonly accounts: ReadonlyMap<string, TriStateProxySetting>;
    /** 环境变量中按精确账号 ID（大小写敏感）匹配的覆盖表。 */
    readonly envAccounts?: ReadonlyMap<string, TriStateProxySetting>;
    /** 环境变量中按归一化 ID（仅允许 `[A-Za-z0-9._-]`）匹配的覆盖表。 */
    readonly normalizedEnvAccounts: ReadonlyMap<string, TriStateProxySetting>;
}
export interface NoProxyRule {
    readonly raw: string;
    readonly kind: 'wildcard' | 'host_or_suffix' | 'cidr_v4' | 'cidr_v6';
    readonly host?: string;
    readonly port?: string;
    readonly cidrNetwork?: number;
    readonly cidrV6Network?: bigint;
    readonly cidrMaskBits?: number;
}
export interface LoadedNetworkConfig {
    readonly configPath?: string;
    readonly configFileLoaded: boolean;
    readonly defaults: {
        readonly proxy: TriStateProxySetting;
        readonly proxyOrigin?: ProxySettingOrigin;
        readonly noProxy: readonly string[];
        readonly noProxyRules: readonly NoProxyRule[];
        readonly http: HttpPoolSettings;
    };
    readonly channels: ReadonlyMap<SupportedProxyChannel, ChannelNetworkConfig>;
    readonly warnings: readonly string[];
}
export type ProxyResolutionSource = 'account' | 'channel' | 'default' | 'no_proxy' | 'none';
export type EffectiveProxyResolution = {
    readonly mode: 'direct';
    readonly source: ProxyResolutionSource;
    readonly forcedDirect: boolean;
    readonly bypassedProxyLabel?: string;
} | {
    readonly mode: 'proxy';
    readonly source: 'account' | 'channel' | 'default';
    readonly proxy: NormalizedProxy;
};
export interface NetworkLoggerLike {
    info?(message: string): void;
    warn?(message: string): void;
}
/** 判别该渠道是否在支持三级代理的白名单中。 */
export declare function isProxySupportedChannel(channel: string): channel is SupportedProxyChannel;
/**
 * 校验并解析单个三态代理值。
 * - `undefined` / 空串 → `inherit`
 * - `'direct'`（忽略大小写） → `direct`
 * - 合法 `http://` / `https://` / `socks5://` / `socks5h://`（或裸 `host:port`） → `proxy`
 * - 非法输入抛出脱敏后的明确错误（fail-fast）。
 */
export declare function parseTriStateProxy(raw: unknown, contextLabel: string): TriStateProxySetting;
/** 解析与校验单条 `noProxy` 规则。 */
export declare function parseNoProxyRule(rawEntry: string): NoProxyRule;
/** 面板接口从不回显原始输入；同一解析器也负责清洗手工编辑过的状态文档。 */
export declare function parsePanelProxy(raw: unknown): string | undefined;
/** 只接收规则，不接收 URL、凭据或任意文案。低层旧配置不因这项面板校验改变路由。 */
export declare function normalizePanelNoProxyRule(raw: unknown): string | undefined;
export declare function parsePanelChannelSetting(raw: unknown): string | undefined;
export declare function sanitizeNetworkPanelSettings(raw: unknown, options?: {
    onDrop?: (field: string) => void;
}): NetworkPanelSettings | undefined;
/** 文件/环境基线不变；面板覆盖同级配置，显式 inherit 时清掉低层渠道与账号基线。 */
export declare function mergeNetworkPanelSettings(base: LoadedNetworkConfig, panel?: NetworkPanelSettings): LoadedNetworkConfig;
/** 检查目标 URL 是否命中任意一条 `noProxy` 规则。 */
export declare function shouldBypassProxy(targetUrl: string | URL | undefined, rules: readonly NoProxyRule[]): boolean;
/** 解析本模块所需的受限 YAML 子集（并兼容 JSON）。 */
export declare function parseNetworkYaml(text: string): Record<string, unknown>;
/**
 * 归一化账号 ID 用于环境变量匹配（`C2A_PROXY_GEMINI_ACCOUNT_<KEY>`）。
 * 环境变量名只能包含字母、数字、下划线，故仅对 `[A-Za-z0-9._-]` 组成的账号 ID 做 `.`/`-` → `_` 映射；
 * 若账号 ID 含空格、斜杠、冒号等其它标点，则返回空串（只允许 exact env / YAML / 面板精确匹配），
 * 防止一条环境变量误命中 `A B` / `a/b` / `a:b` 等不同账号。
 */
export declare function normalizeEnvAccountKey(accountId: string): string;
export interface LoadNetworkConfigOptions {
    home?: string;
    env?: Record<string, string | undefined>;
    logger?: NetworkLoggerLike;
}
/**
 * 启动期一次性读取与校验 `network.yaml` + `C2A_*` 环境变量（不读全局 HTTP(S)_PROXY）。
 * - 未找到默认 `network.yaml` 且无任何新 env → 全空直连配置，完全向后兼容；
 * - 显式指定 `C2A_NETWORK_CONFIG` 但文件不存在 → fail-fast 抛错；
 * - 未支持的冷门渠道配置 → 记 WARN 告警并忽略；
 * - 任意格式非法 → 立即抛出带脱敏信息的 Error，不做任何网络连接尝试。
 */
export declare function loadNetworkConfig(options?: LoadNetworkConfigOptions): LoadedNetworkConfig;
/** 取某渠道的有效连接池/超时设置（渠道覆盖优先于全局默认）。 */
export declare function httpSettingsForChannel(config: LoadedNetworkConfig, channel: string): HttpPoolSettings;
/**
 * 严格按三层优先级解析有效代理：
 * 1. **账号级**（`poolAccountProxy` > `C2A_PROXY_<CH>_ACCOUNT_<ID>` > YAML `accounts[id]`）
 * 2. **渠道级**（`C2A_PROXY_<CH>` > YAML `channels[ch].proxy`）
 * 3. **全局默认级**（`C2A_PROXY_DEFAULT` > YAML `defaults.proxy`）
 *
 * 任一层出现 `'direct'` 即强制直连，终止向下继承；走代理前若目标 URL 命中 `noProxy` 则切为直连。
 */
export declare function resolveEffectiveProxy(config: LoadedNetworkConfig, channel: string, accountId?: string, options?: {
    readonly poolAccountProxy?: string;
    readonly targetUrl?: string | URL;
}): EffectiveProxyResolution;
/** 格式化脱敏代理状态文案（供启动摘要日志使用）。 */
export declare function describeTriStateSetting(setting: TriStateProxySetting): string;
/** 生成脱敏后的启动期代理配置摘要（绝不含任何口令、cookie、token）。 */
export declare function summarizeNetworkConfig(config: LoadedNetworkConfig): string;
/**
 * 启动期显式加载并校验网络配置，同时输出脱敏摘要日志。
 * 不做任何代理网络连接探测（fail-fast 仅针对配置格式与静态合法性）。
 */
export declare function initNetworkConfig(options?: LoadNetworkConfigOptions): LoadedNetworkConfig;
/** 取当前激活的网络配置（未显式 init 时按当前 env 惰性加载一次并缓存）。 */
export declare function getActiveNetworkConfig(): LoadedNetworkConfig;
/** 测试或显式重置配置用。 */
export declare function setActiveNetworkConfig(config: LoadedNetworkConfig | undefined): void;
/** 取启动加载的文件/环境基线。草稿和清除覆盖都从这里重算，不修改基线。 */
export declare function getBaseNetworkConfig(): LoadedNetworkConfig;
export declare function publishActiveNetworkConfig(config: LoadedNetworkConfig): void;
//# sourceMappingURL=network-config.d.ts.map