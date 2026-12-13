/**
 * provider 的**行为能力注册表** —— 「按 provider id 找到它那套能力实现」的唯一入口。
 *
 * ## 它解决什么
 *
 * 重构前，RPC 层用 `switch (provider)` / 一长串 `else if` 分派到各家实现。
 * 实测（设计文档 §1.3）三类形态：
 *
 * | 形态 | 例子 | 分派点数 |
 * |---|---|---|
 * | **纯重复**：各分支做同一件事 | `account.refresh` 13 个 case **逐字同构** | 13 |
 * | **同构骨架 + 参数差异** | `credits.balances`（441 行）/ `credits.claimAll`（267 行） | 14 / 15 |
 * | **真协议差异** | qoder WASM 签名、codearts HMAC、trae 身份头 | 已封装在各家模块内 |
 *
 * 前两类里 RPC 层看到的**全是「选哪个函数」而不是「做什么逻辑」** ——
 * 那正是本注册表要消除的。第三类**不动**：协议实现留在各家模块内。
 *
 * ## ⚠️ 边界（别把这里做成「一套配置驱动所有 provider」）
 *
 * 抽象的是**编排**（选哪个原语、按什么顺序），**不是协议**（原语内部怎么实现）。
 * 故各家的 `*Expiry` / `fetch*Balance` / `claim*` 等原语函数**原样保留**，
 * 本文件只是把它们挂到一张可查的表上。
 *
 * ## ⚠️ 能力域全部可选，「不支持」用 `undefined` 表达
 *
 * RPC 层据此返回**既有的可读错误文案**（例如 cline 的「Cline 不支持每日签到
 * （其后端没有签到接口）」），**不得**退化成泛化的 `unsupported provider`
 * —— 后者会让排查者以为「provider 没注册」，而真相是「该产品无此能力」。
 * 这是本仓库反复记录过的缺陷形态。
 *
 * ## ⚠️ 本表与 `account.refresh` 的分派**无关**（2026-10-08 调序后修正）
 *
 * 初稿计划让 `account.refresh` 经本表分派，但 Task 9 已把 13 个 auth 实例变成
 * `registerJetHubRpc` 的**命名对象形参** `auths`，而 `account.refresh` 的 switch
 * 就在同一个闭包内 ⇒ 那里直接查 `authOf(auths, entry.provider)` 即可
 *（零全局状态、测试零改动，见 `jet-hub-rpc.ts`）。
 *
 * 本表的消费点是**拿不到 `auths` 形参**的跨模块场景（Task 5 的
 * `aggregate-expiry.ts`、Task 8 的 `account-probe.ts`）。
 *
 * ## ⚠️ 依赖方向：本文件**不得** import 上层模块
 *
 * `aggregate-expiry.ts`（Task 5 起的**真实生产消费者**）import 本文件；
 * 反过来本文件**只** import `provider-registry.ts`（纯数据）与 `account-pool.ts`
 * （**仅类型**）⇒ **无环**。这条方向是刻意维持的：
 * `aggregate-expiry.ts` 的模块头记着一条红线 —— 它若依赖聚合适配器就是
 * 「层次颠倒」（`auto-adapter.ts` 也要复用它）。本表是**底座**，故不得反向
 * 依赖任何聚合侧模块；将来要在这里加 import 时先确认这一点。
 */
/**
 * cordis `FiberState` 的**失活态**：`FAILED(3)` / `DISPOSED(4)` / `UNLOADING(5)`。
 *
 * ⚠️ `PENDING(0)` 与 `LOADING(1)` **不算失活**：新 fiber 的 `apply()` 正是在
 * `LOADING` 里跑注册的，把这两个当失活会让「刚注册的条目」当场被自己过滤掉。
 * ⚠️ 用**字面量**而不是 import cordis 的 const enum（与 `src/index.ts` 的
 * `isContextInactive` 同一取舍：const enum 没有运行时导出）。
 */
const INACTIVE_FIBER_STATES = new Set([3, 4, 5]);
/**
 * 该归属 fiber 是否**已经不可用**（销毁 / 卸载中 / 加载失败）。
 *
 * ⚠️ `uid === null` 必须**先判**：cordis 的 `dispose()` 会把 `uid` 置 `null`
 * 而 `state` 的落定是异步的，存在「uid 已清、state 还没到 DISPOSED」的窗口。
 */
function isOwnerGone(owner) {
    if (owner === undefined)
        return false;
    if (owner.uid === null)
        return true;
    return INACTIVE_FIBER_STATES.has(owner.state);
}
/**
 * 该表项是否仍可被任何读者使用 —— **判据只有一条：归属 fiber 是否还活着**。
 *
 * ⚠️ 为什么不再引入「当前 fiber」这一维（第一版设计过，已撤回）：
 *
 * 1. **无法在不改签名的情况下知道调用者**：`wiredRefreshTargets()` /
 *    `registeredRuntimeIds()` 是**零参**函数，而本仓库有一批**源码级**守卫用例
 *    逐字断言那个零参调用形态（`cline-adapter` / `gemini-rpc` / `loomy-wiring` /
 *    `minimax-rpc` / `opencode-wiring` / `qoder-wiring` / `raccoon-wiring` /
 *    `refresh-bootstrap-wiring` 各一条）。实测加一个 `ctx.fiber` 实参后
 *    **这 8 个用例当场变红**（它们断言 `wiredRefreshTargets()` 这个字面形态）。
 * 2. **它也不是必需的**：注册侧的「不同归属 ⇒ 后注册者胜」（见
 *    {@link registerProviderRuntime}）保证了**表里只会留下最新那个 fiber 的条目**，
 *    而 `releaseProviderRuntimes` 又在卸载时按归属回收 ⇒ 不存在「表里同时躺着两个
 *    活 fiber 的条目、需要按调用者二选一」的稳定状态。
 * 3. 真正致命的那一格（**归属 fiber 已失活**）由本函数兜住。
 */
function usableFor(entry) {
    return !isOwnerGone(entry.owner);
}
/**
 * id → runtime。用 Map 而非普通对象：id 来自外部输入，避免原型链污染。
 *
 * ## ⚠️⚠️ 本表是**模块级**的，必须按 fiber 归属隔离（独立对抗审计 P1-a）
 *
 * ### 缺陷（探针 F2 实测）
 *
 * 修前本表只存 `ProviderRuntime`、**不记归属**，且 `clearProviderRuntimes()`
 * 只在单测里被调用（生产的 `fiber.dispose()` 不清表）⇒ 真 fiber
 * `dispose A → 同进程加载 B` 之后：
 *
 * - B 自己是 `ACTIVE(2)`，B 的 auth 实例完好；
 * - 但 `wiredRefreshTargets()` 交出的仍是 **A 注册的那批实例**（先注册者胜 ⇒
 *   B 的注册被「已存在」挡掉）；
 * - 于是 B 的 30 分钟续期轮读 A 的**死 ctx**，每轮稳定报
 *   `cannot get required service "credentials" in inactive context`
 *   （实测：B 三轮后 inactive 行数 3→4，而「B 失活停表行数 = 0」—— 停表逻辑
 *   判的是 **B 自己**的 ctx，完全没有察觉它读的是别人的）。
 * - 真机日志里的同型痕迹是 `provider runtime "buddy" 已注册（插件 fiber 重启
 *   竞态），跳过本次`。
 *
 * ### 修法（路线 1：按**归属**隔离，不是「谁能覆盖谁」的简单倒置）
 *
 * 三处配合，缺一处就有洞：
 *
 * 1. **注册记归属**：每个表项记住注册它的 fiber；
 * 2. **读表过滤**：{@link runtimeOf} / {@link registeredRuntimeIds} /
 *    {@link wiredRefreshTargets} 一律丢掉「失活归属」的条目，且调用者声明了
 *    归属时只看自己那批（判据在 {@link usableFor}）；
 * 3. **卸载按归属回收**：`src/index.ts` 在注册段挂
 *    `ctx.effect(() => () => releaseProviderRuntimes(ctx.fiber))`，只删**自己仍
 *    持有**的条目。
 *
 * ### ⚠️ 为什么「不同归属 ⇒ 后注册者胜」是**路线 1 的必需部分**，不是路线 2
 *
 * 只做过滤会出现一个新的静默失效：fiber 重启竞态里 **B 的 `apply()` 先跑、
 * A 的 `dispose()` 后落定** ⇒ B 的注册被「已存在」挡掉，随后 A 的回收删掉 A 的
 * 条目 ⇒ 表空了，而 B **不会**再注册一次 ⇒ **所有 provider 不再自动续期且日志
 * 零字**（正是本仓库反复记录的那类失效）。故「新 fiber 的注册可以接管旧 fiber
 * 的条目」是必须的。
 *
 * 但它**只在归属不同时**生效：同一个 fiber 内部重入（`apply()` 被调两次）
 * 仍然**保留先注册者并返回 `false`** —— 那条语义是 `llm-register-compat` 的
 * 既有约定（抛错会让整个插件加载失败），**不得**改成抛错。
 */
const runtimes = new Map();
/**
 * 注册一个 provider 的能力实现。
 *
 * ## ⚠️ 重复注册**不抛错**
 *
 * 初稿写的是「重复注册抛错」，那是**错的**（本 Task 起草时实测纠正）：
 * 本仓库已有**实测的 fiber 重启竞态事故**（见 `src/llm-register-compat.ts` 的模块头）——
 * 宿主在启动过程中重启插件 fiber 时，**新 fiber 的同步 `apply()` 与旧 fiber 的
 * 异步 `dispose()` 交错执行**，于是 `apply()` 会在上一轮尚未清理完时再次注册。
 * 那时**抛错会让整个插件加载失败**（`plugin tree failed to load`），
 * 而这恰恰是 `llm-register-compat.ts` 记录过的同型事故。
 *
 * ## 语义（`owner` 决定「保留谁」）
 *
 * | 情形 | 结果 | 理由 |
 * |---|---|---|
 * | 同一归属重复注册（含两次都不带归属） | 保留先注册者、返 `false` | `llm-register-compat` 的既有约定 |
 * | **不同归属**重复注册 | **接管**、返 `true` | 只有**最新**那个 fiber 的实例活着（见 `runtimes` 的注释） |
 *
 * ⚠️ **不同归属时接管不是「静默覆盖」**：被接管的一方是**已/正在卸载的 fiber**，
 * 它注册的实例读的是死 ctx，留着才是错的。且接管后旧 fiber 的
 * `releaseProviderRuntimes` 因归属不匹配而**不会**删掉新条目。
 *
 * ⚠️ 也**不是吞错误**：非重复类的失败（如 descriptor 缺字段）照常抛。
 *
 * @param owner 注册它的 fiber（生产由 `src/index.ts` 传 `ctx.fiber`）。
 *   省略 = 「不声明归属」，供不关心生命周期的单测使用。
 * @returns `true` = 本次真的写入了表（新注册或接管）；`false` = 同一归属已存在、跳过
 */
export function registerProviderRuntime(runtime, owner) {
    const id = runtime.descriptor.id;
    const existing = runtimes.get(id);
    // ⚠️ 归属相同（`undefined === undefined` 也算）⇒ 保留先注册者，不覆盖。
    if (existing !== undefined && existing.owner === owner)
        return false;
    // 不同归属 ⇒ 后注册者胜（理由见 runtimes 的注释）。
    runtimes.set(id, { runtime, owner });
    return true;
}
/**
 * 按 id 取（未注册返回 `undefined`，由调用方决定报错措辞）。
 *
 * ⚠️ **失活归属的条目视为「未注册」**：把它交出去等于把死 ctx 的实例交给
 * `aggregate-expiry` / `account-probe`，症状是同一句
 * `cannot get required service … in inactive context`。
 */
export function runtimeOf(provider) {
    const entry = runtimes.get(provider);
    if (entry === undefined)
        return undefined;
    if (isOwnerGone(entry.owner))
        return undefined;
    return entry.runtime;
}
/**
 * 按归属回收条目（`src/index.ts` 在 `ctx.effect` 里调用，参数就是它自己的 fiber）。
 *
 * ⚠️ **只删 `owner` 完全相等的条目**：fiber 重启竞态里新 fiber 可能已经接管了
 * 这些 id，无条件按 id 删会把**新 fiber 的**条目一起删掉（那正是「后注册者胜 +
 * 旧 dispose 清表」这条路线的经典定时炸弹）。归属比较用**对象引用**。
 *
 * @returns 实际删掉的条数（调用方可用于诊断；不返回值也不影响语义）
 */
export function releaseProviderRuntimes(owner) {
    let removed = 0;
    for (const [id, entry] of [...runtimes]) {
        if (entry.owner !== owner)
            continue;
        runtimes.delete(id);
        removed += 1;
    }
    // ⚠️ 共享余额缓存挂在同一张进程级表上、同样由 `apply()` 注册 ⇒ 同一个归属
    //    问题（旧 fiber 的缓存实例会继续被 `credits.balances` 读到）。一起回收。
    if (sharedBalanceCache?.owner === owner)
        sharedBalanceCache = undefined;
    return removed;
}
/**
 * **共享余额读数缓存**的进程级注册位（2026-10-15，规格 §5.7）。
 *
 * ## ⚠️ 为什么走全局注册表而不是给 `registerJetHubRpc` 加形参
 *
 * 那个函数的签名有**成文不变式**：只剩 **4 个形参**（`ctx, pool, auths, modelAdapters`），
 * 且 `tests/unit/zcode-wiring.spec.ts` 有一组「不占形参位的是谁」的守卫。
 * 加第 5 个可选形参正是那条注释记录的**复发 6 次**的错位形态（在它之前插入任何
 * 可选形参都会让调用点静默错位）。
 *
 * ⇒ 与本文件既有的 `runtimeOf` / 全局注册表同一取向：「拿不到形参的跨模块消费点」
 * 走注册表（`ProviderRuntime.credits` 的先例就在本文件）。
 *
 * ## 生命周期
 *
 * ⚠️ 由 `src/index.ts` 的 `apply()` 在建缓存后**立即**注册；`dispose` 时由
 * `releaseProviderRuntimes(ctx.fiber)` 按归属回收（与 runtime 表同一处调用，
 * 避免「旧 fiber 的缓存被新 fiber 读到」这类串味）。
 * ⚠️ 未注册 ⇒ 消费方（`credits.balances`）**走自己的原路径**，行为与升级前一致 ——
 * 那是刻意保留的降级路径（本仓库对「可选接线缺失」的一贯取向：不得静默改变行为）。
 */
let sharedBalanceCache;
/** 注册共享余额缓存（`src/index.ts` 的 `apply()` 调用，第二参传 `ctx.fiber`）。 */
export function registerBalanceCache(cache, owner) {
    sharedBalanceCache = { cache, owner };
}
/** 取共享余额缓存；未注册（或归属 fiber 已失活）返回 `undefined`（调用方回退到自己的原路径）。 */
export function balanceCacheOf(caller) {
    const entry = sharedBalanceCache;
    if (entry === undefined)
        return undefined;
    if (isOwnerGone(entry.owner))
        return undefined;
    if (caller === undefined || entry.owner === undefined)
        return entry.cache;
    return entry.owner === caller ? entry.cache : undefined;
}
/**
 * 按 provider id 从一张 `expiry` 表里取实现。
 *
 * ⚠️ 用 `Object.hasOwn` 而非 `in` 或下标：`in`/下标会命中**原型链**上的键
 *（如 `constructor`），把 `req.provider` 为怪值时误判成「有该 provider」——
 * 与 `creditsOf` / `onboardingOf` / `authOf` 同因（四处必须同款）。
 */
export function expiryOf(table, provider) {
    if (!Object.hasOwn(table, provider))
        return undefined;
    return table[provider];
}
/**
 * 清空注册表。
 *
 * ⚠️ 只给**单测**与热重载用。生产路径**不应**调用 —— 生产走
 * `releaseProviderRuntimes(ctx.fiber)` 的**按归属回收**（只删自己那批，
 * 不会误删新 fiber 刚接管的条目）。整表清空会让所有 provider 的能力一起消失，
 * 而 `apply()` 不会重新注册（它只在启动时跑一次）。
 */
export function clearProviderRuntimes() {
    runtimes.clear();
    // ⚠️ 共享缓存注册位也要清：它挂在同一张进程级表上，留着会让**下一个用例**
    //    读到上一个用例的缓存实例（串味，且症状是「余额读数莫名命中」）。
    sharedBalanceCache = undefined;
}
/**
 * 已注册的 id 列表（诊断与单测用）。
 *
 * ⚠️ 保持**注册顺序**（`Map` 的插入序），不要排序、不要 Set 化 ——
 * 排障时「哪个 provider 先注册上」是有用信息。
 *
 * ⚠️ 与 {@link wiredRefreshTargets} **同一套归属判据**（`usableFor`）：
 * 两个派生表对「什么算可用」必须给出一致答案，否则「诊断输出说有、续期表里没有」
 * 这类不一致会把排障带偏。
 */
export function registeredRuntimeIds() {
    const out = [];
    for (const [id, entry] of runtimes) {
        if (!usableFor(entry))
            continue;
        out.push(id);
    }
    return out;
}
/**
 * 派生出「**批量续期表**」：provider id → 它的 `refreshAll`（Task 10）。
 *
 * ## 为什么需要它
 *
 * `src/index.ts` 原先**手抄 13 行** provider 清单。它的失效形态极隐蔽：
 * **漏一家 ⇒ 该家凭据永不自动续期**，而症状只是「每隔一段时间就要重新登录」，
 * **日志里一个字都没有**（`src/index.ts` 的原注释记录了这一点）。
 * ⇒ 改为从本表派生：**有 `auth.refreshAll` 的才进表**。
 *
 * ## ⚠️⚠️ 必须是**函数**，不能是模块级常量
 *
 * 注册发生在 `apply()`（`registerProviderRuntime`），而模块级常量在**模块加载时**
 * 求值 ⇒ 常量版本**恒为空表** ⇒ **所有 provider 都不再自动续期**，而日志里
 * 只有 `isPoolEmpty` 的常规输出。
 *
 * ⚠️ 反例对照：`src/aggregate-expiry.ts` 的 `WIRED_EXPIRY_PROVIDERS` **刻意保持
 * 模块级常量**（理由与实测计数写在该文件里：29 处探针 + 86 处适配器构造都不调
 * `apply()`），它与 runtime 的一致性由 `expiry-runtime-parity.spec.ts` 真跑
 * `apply()` 的用例锁死。⇒ 「派生表必须是函数」这条**只适用于读注册表建索引的表**
 * （本函数），不适用于纯数据清单 —— 别照搬本条去改那张常量。
 *
 * ## ⚠️ `this` 绑定
 *
 * 各家的 `refreshAll` 是**类方法**、内部用 `this.product` / `this.ctx`。
 * ⇒ 必须包一层 `.call(rt.auth, pool)`；直接传 `rt.auth.refreshAll` 引用会丢 `this`，
 * 调用即抛 `Cannot read properties of undefined`。
 * （Task 2 的 `refreshAccount` 也用包一层的方式，同因。）
 *
 * ## ⚠️ 只交**归属 fiber 还活着**的条目（独立对抗审计 P1-a，见表 `runtimes` 的注释）
 *
 * 修前 fiber `dispose A → 加载 B` 之后，本表会交出**A 注册的** auth 实例 ⇒
 * B 的续期轮读 A 的死 ctx ⇒ 每轮 `cannot get required service "credentials" in
 * inactive context`，而 B 自己的实例一次都不会被调到。现在由**注册侧接管** +
 * **卸载侧按归属回收** + 本处**失活归属过滤** 三层一起挡住。
 *
 * ⚠️ 保持**零参**：本仓库有一批源码级守卫逐字断言 `wiredRefreshTargets()` 的
 * 零参形态（见 `usableFor` 的注释），加形参会让它们当场变红 —— 而「当前 fiber」
 * 这一维由注册侧的归属接管替代，见同处说明。
 */
export function wiredRefreshTargets() {
    const out = [];
    for (const [id, entry] of runtimes) {
        if (!usableFor(entry))
            continue;
        const rt = entry.runtime;
        const refreshAll = rt.auth?.refreshAll;
        // ⚠️ 判据是**方法存在**，不是「有 auth 域」—— 只注册了 `refreshAccount`
        //    的 provider 不该进表（它的账号无法批量续期）。
        if (refreshAll === undefined)
            continue;
        out.push([id, (pool) => refreshAll.call(rt.auth, pool)]);
    }
    return out;
}
//# sourceMappingURL=provider-runtime.js.map