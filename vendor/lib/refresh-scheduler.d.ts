import type { FiberState } from '@deepseek-ai/cordis';
export declare const FIBER_STATE_FAILED: FiberState;
export declare const FIBER_STATE_DISPOSED: FiberState;
export declare const FIBER_STATE_UNLOADING: FiberState;
/**
 * 该 fiber 状态是否**确定不可再用**（`true` = 已失活）。
 *
 * 只认 FAILED / DISPOSED / UNLOADING 三态：`PENDING` / `LOADING` 只是「还没起来」，
 * 此时 `ctx.credentials` 仍在，把它当失活会让**启动首轮**（issue !IKIRTT 的主修法）
 * 永远不跑。
 */
export declare function isInactiveFiberState(state: FiberState): boolean;
/** 续期调度器的依赖（全部可注入，便于用假定时器做行为测试）。 */
export interface RefreshSchedulerOptions {
    /**
     * 一轮续期（通常是 `index.ts` 里遍历 `wiredRefreshTargets()` 的那个函数）。
     *
     * ⚠️ 它**不得抛错**才算合规（调用方内部逐 provider try）；若它抛了，
     * 本类只记一条 warn 并继续下一轮 —— 一次异常绝不能让调度器停摆。
     *
     * ⚠️ 它应当**在每个条目之前**调用 {@link MultiAccountRefreshScheduler.shouldContinue}
     * 并在 `false` 时立刻 `break`：否则 `stop()` 只能让「下一轮」不来，
     * **在飞的这一轮**会继续把剩余 provider 全部做完（§4.6 的「在飞那一轮」）。
     */
    refresh: () => Promise<void>;
    /** 续期周期（毫秒）。 */
    intervalMs: number;
    /**
     * 「池里现在有没有账号」。
     *
     * 只用于**可观测性**与「空池时多记一条日志」，**不参与是否武装的决策**
     * —— 这正是 issue IKJOZB 的修法要点（武装与池内容解耦）。
     */
    isPoolEmpty: () => Promise<boolean>;
    /**
     * 判断当前插件 context 是否已失活（`false` = 仍可用）。
     *
     * ⚠️ 宿主 fiber 重启时，旧实例的 `ctx.effect` 未必能在下一轮 30 分钟定时器
     * 触发前完成回收；若继续调用 refresh，会从旧 context 读取 `ctx.credentials`
     * 并每 30 分钟重复报 `cannot get required service "credentials" in inactive
     * context`。这里是**防御性停表**，不是替代 `ctx.effect` 的正确回收路径。
     *
     * ⚠️ 只允许回传「已确定失活」的布尔；探测异常按可用处理（见
     * {@link MultiAccountRefreshScheduler.contextInactive}），不能因为一次探测
     * 抖动就让正常续期停摆。缺省 = 不探测（保持直接 `apply(ctx)` / root fiber
     * 的既有路径）。
     */
    isContextInactive?: () => boolean;
    /**
     * 首轮延迟（毫秒，默认 0 = 立即跑）。
     *
     * ⚠️ 为什么需要（issue #20）：宿主启动时插件与其它插件并发初始化，**立即**
     * 对全部账号发续期请求会和启动路径抢网络/凭据存储；冷启动日志里常见
     * 一串 `fetch failed`，随后 30 分钟后才重试。给一个短延迟（生产 15s）
     * 让启动先完成，再跑首轮。
     *
     * ⚠️ 默认必须是 0：既有行为（issue !IKIRTT「重启后立刻修正过期」）依赖
     * 首轮立即跑；只有生产接线显式传非 0。
     */
    initialDelayMs?: number;
    /** 日志出口；缺省时静默（单测友好）。 */
    warn?: (message: string) => void;
    info?: (message: string) => void;
}
/**
 * 静默续期调度器：**无条件**武装定时器，并在账号入库时补一次武装。
 *
 * 生命周期与插件一致：`start()` 一次、`stop()` 一次（由 `ctx.effect` 回收）。
 */
export declare class MultiAccountRefreshScheduler {
    private readonly options;
    /** 当前定时器；`undefined` 表示未武装。 */
    private timer;
    /** 首轮延迟定时器（`initialDelayMs > 0` 时存在）。 */
    private startupTimer;
    /**
     * 一轮是否正在跑。
     *
     * ⚠️ 必须防重入：`refreshAllCredentials()` 会真的发网络请求（可达数十秒），
     * 而 `notifyAccountAdded()` 可能在此期间被一次登录触发。没有这道闸门时，
     * 一轮还没跑完就叠上第二轮，同一批账号会被并发续期两次 —— 而各家续期都会
     * **轮换 refresh_token**，并发续期存在「后写的把先写的新 token 覆盖成已失效
     * 的旧 token」的风险。宁可晚一轮，也不并发。
     */
    private running;
    /**
     * 已在飞的那一轮**是否被叫停**（`true` = 不许再开始下一个条目）。
     *
     * ## 为什么只 `clearInterval` 不够（§4.6 的「在飞那一轮」）
     *
     * `stop()` 原先只清两个定时器。而一轮 `refreshAllCredentials()` 要**逐个 provider**
     * 串行发网络请求（真实可达数十秒），`stop()` 极可能落在**这一轮还卡在
     * 某一个 provider 的 `refreshAll()` 上**的时候。
     *
     * 真 fiber 探针实测（`fiber.dispose()` 卡在首轮的 `codearts.refreshAll` 上，
     * 放行后继续跑）：`["codearts:end","buddy","buddy","trae"]` —— **四个条目
     * 全部在卸载之后**才被调用，每一个都在拿**已失活**的 ctx 去读
     * `ctx.credentials` ⇒ 真机上就是一串 `inactive context`（≤12 条/轮）。
     *
     * ⇒ 定时器只是「下一次不再来」；**在飞的那一轮**必须能在**条目之间**被叫停。
     *
     * ## 语义（两条，缺一不可）
     *
     * 1. `stop()` 置位（**幂等**，多次调用安全）；
     * 2. {@link onTick} 的 `finally` **复位** —— 否则一次 `stop()` 会把它之后的
     *    **所有**轮都停掉（「一次 stop 永久停」）。⚠️ **只在 `finally` 复位**，
     *    `start()` 刻意**不**复位：复位点必须挂在「一轮真的跑完了」这个事实上，
     *    否则会掩盖「这一轮被叫停过」这条信息，也让「重新 start 后第一轮是否
     *    完整」变成无法区分的一格（变异 M2 就是靠这一格红的）。
     */
    private stopped;
    constructor(options: RefreshSchedulerOptions);
    /**
     * 读取 context 失活探测。
     *
     * ⚠️ 探测函数抛错按「仍可用」处理：一次探测异常不能成为正常续期停摆的理由；
     * 若 context 真的已失活，下一轮 `refresh()` 会照常暴露原始错误，方便归因。
     */
    private contextInactive;
    /**
     * 武装调度器：**立即跑一轮**，然后每 `intervalMs` 一轮。
     *
     * ⚠️「立即先跑一轮」是 issue !IKIRTT 的主缺陷修法，必须保留：短寿命 provider
     * （cline 1 小时、codearts 约 2 小时、raccoon 3 小时）的凭据在宿主关闭期间
     * 早就到期了，只挂 `setInterval` 会让它们重启后**最长 30 分钟**一直显示
     * 「已过期」、积分行一直 401。
     *
     * 重复 `start()` 是安全的（幂等），但**不会**因此跑出两个定时器。
     */
    start(): Promise<void>;
    /**
     * 停表。可再次 `start()` 重新武装；**幂等**（重复调用安全）。
     *
     * ⚠️ 除了清定时器，还必须置 {@link stopped}：一轮若正卡在某个 provider 的
     * `refreshAll()` 上，`clearInterval` 对它没有任何作用 —— 详见该字段的说明。
     */
    stop(): void;
    /**
     * 本轮**是否还允许继续**（`false` = 已 `stop()`，请立刻收手）。
     *
     * 给 `refresh()` 实现用：它通常是一个 `for` 循环（`wiredRefreshTargets()`），
     * 必须在**每个条目之前**查一次 —— 只查一次（循环外）等价于没查：`stop()` 落在
     * 「第一个 provider 还在飞」的时候，后面 12 个照样会被叫起来。
     *
     * ⚠️ 返回 `true`（继续）是**默认**：没有 `stop()` 时一轮必须跑完 —— 这条既有
     * 语义**不得**被本次修复改变（正常路径用例与全量用例都依赖它）。
     */
    shouldContinue(): boolean;
    /** 是否已武装（供接线断言与日志使用）。 */
    isArmed(): boolean;
    /**
     * 账号入库通知（登录成功、导入、恢复备份等）。
     *
     * ⚠️ 这是 issue IKJOZB 点名缺失的那条「重新武装的路径」：冷启动空池时
     * 定时器其实已经武装了（见 {@link start}），所以这里通常**什么都不做**；
     * 它的价值在于「定时器因任何原因不在跑」时把调度救回来 —— 例如启动阶段的
     * 存储异常、或未来有人改动了 `stop()` 的时机。
     *
     * ⚠️ 已武装时**必须直接返回**：重复武装会叠加出多个 interval，让所有账号的
     * 续期频率随登录次数翻倍。
     */
    notifyAccountAdded(): void;
    /**
     * 一轮：判空 → 续期 → 记录。
     *
     * ⚠️ **空池时绝不 `stop()` / `clearInterval`**：那是 issue IKJOZB 的原始形态
     * （把「暂时没有账号」当成「不需要调度」）。空池只影响日志措辞。
     *
     * 参数只为可读性存在（首轮与后续轮同一实现，避免两处漂移）。
     */
    private onTick;
    /**
     * 探测空池；**异常一律当「非空」**。
     *
     * ⚠️ 不能把异常当空池：那会让一次存储抖动走进「空池等待」的日志措辞里，
     * 掩盖真正的问题。也不能据此停止续期 —— `refreshAll` 内部自己会读池，
     * 读不到时逐账号失败并各自留日志，比在这里静默跳过更可诊断。
     */
    private probeEmpty;
}
//# sourceMappingURL=refresh-scheduler.d.ts.map