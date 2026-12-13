// auth.usage 契约测试：真实调用本体 credits.balances，断言形状。
//
// 为什么要有这个测试：magpie 的用量卡此前显示「上游模型 / 当前可用」这种
// 自造条目，用户要的是**真实积分**（m07216「账号积分也未接入」）。
import * as mod from '../src/plugin.mjs'

// ⚠️ 本文件会真起容器，必须隔离 —— 不隔离时 `resolveHome(undefined)` 退回
// `homedir()`，把本体 `DSH_HOME` 直指用户真实凭据目录；实测跑一次就把
// `~/.dsh/.credentials.yaml` 与 `jet-hub/state.json` 改写（cline 账号的
// access_token 被真实轮换）。三层隔离与踩过的坑写在 `tests/_iso.mjs` 文件头。
import { isolate, live, skipLive } from './_iso.mjs'

const iso = isolate()

/** 未来 20 天的周期结束时刻。
 *
 * ⚠ 夹具**不能写死日期**：原来这三处写的是 `2026-11-30 23:59:59`，
 * 到 2026-12-13 就全变成「已过期」—— 有周期的配额被渲染期重算判成作废窗，
 * `limit` / `used` 一并消失，三条断言集体假红。改用相对当前时间的未来值。
 */
const futureCycleEnd = () => new Date(Date.now() + 20 * 86400000).toISOString()
const problems = []
const ok = (cond, msg) => { if (!cond) problems.push(msg) }

// 1) 契约：每个 provider 都要有 usage，且形参是 (getAuth, provider)
for (const [id, fn] of mod.PLUGINS) {
  const plugin = await fn({}, iso.options())
  ok(typeof plugin.auth.usage === 'function', `${id}: 缺 auth.usage`)
}

// ⚠️ 下面这段打的是**真实账号**（隔离沙箱里没有凭据 ⇒ 默认跳过）。
// 保留它的理由：`user` / `balance` 这些字段只有真凭据路径才产出，是
// 「积分真的连上了」的唯一硬证据。跑法：`JET_HUB_LIVE=1 node tests/t-usage.mjs`。
if (live()) {
  // 真实段落必须先**撤销隔离**：沙箱里没有 `.credentials.yaml`，不撤销就只能拿到
  // 「上游模型 / 当前可用」这种没有余额的兜底卡，等于白跑。
  // ⚠️ 必须先丢掉隔离段建的那个容器单例：`iso.restore()` 只恢复环境变量，
  //    而 `shared` 已经按隔离 home 钉死了，不丢的话真实段读到的还是空目录。
  mod.__resetContainerForTest()
  iso.restore()
  // 2) 真实读数：从账号池里**动态**挑一个已启用的 workbuddy 账号。
  //
  // 原来这里写死了 `workbuddy-9c0d1e2f` + 昵称 `user-g7h8`。那是**当时机器上恰好在池里**的一条，
  // 账号一旦被删（本机 2026-10-31 已不在），这条就变成永久假失败：
  // 读到的不是“契约坏了”而是“被试体没了”。契约本身不依赖具体哪一条：
  // 任意一个已启用账号都应归回它自己的昵称与非空余额。
  const statePath = `${process.env.USERPROFILE || process.env.HOME}/.dsh/jet-hub/state.json`
  let wbAccount
  try {
    const st = JSON.parse(await import('node:fs').then((m) => m.readFileSync(statePath, 'utf8')))
    wbAccount = (st.accounts || []).find(
      (a) => a?.provider === 'workbuddy' && a?.enabled !== false && a?.credentialRef,
    )
  } catch {
    wbAccount = undefined
  }
  if (wbAccount === undefined) {
    skipLive('真实积分读数（workbuddy）—— 账号池里没有已启用的 workbuddy 账号')
  } else {
    const fn = mod.PLUGINS.find(([i]) => i === 'jet-hub-workbuddy')[1]
    const plugin = await fn({}, {})
    const getAuth = async () => ({
      type: 'api',
      key: `jet-hub-local:workbuddy/${wbAccount.id}`,
      uid: wbAccount.id,
      accountId: wbAccount.nickname,
    })
    const u = await plugin.auth.usage(getAuth, { id: 'jet-hub-workbuddy' })
    console.log('usage =', JSON.stringify(u).slice(0, 300))

    ok(u.error === undefined || u.error === '', `workbuddy 不该报错：${u.error}`)
    ok(typeof u.balance === 'string' && u.balance !== '', 'balance 应为非空字符串')
    ok(u.user === wbAccount.nickname, `user 应为该账号昵称 ${wbAccount.nickname}，实际 ${u.user}`)
    ok(Array.isArray(u.windows) && u.windows.length > 0, 'windows 应非空')
    for (const w of u.windows ?? []) {
      ok(typeof w.name === 'string' && w.name !== '', 'window 缺 name')
      ok(w.used === null || (typeof w.used === 'number' && w.used >= 0 && w.used <= 200), `window used 越界：${w.used}`)
      ok(typeof w.display === 'string' && w.display !== '', 'window 缺 display')
      ok(w.amount === undefined || typeof w.amount === 'number', 'window amount 应为数字')
    }
    // 空套餐必须被过滤掉（astudio 的 total=0 条目踩过）
    ok(!(u.windows ?? []).some((w) => w.limit === 0 && w.amount === 0), '空套餐 0/0 应被过滤')
  }
} else {
  skipLive('真实积分读数（workbuddy）')
}

// ⚠️ 下面这段打的是**真实账号**（隔离沙箱里没有凭据 ⇒ 默认跳过）。
// 保留它的理由：`user` / `balance` 这些字段只有真凭据路径才产出，是
// 「积分真的连上了」的唯一硬证据。跑法：`JET_HUB_LIVE=1 node tests/t-usage.mjs`。
if (live()) {
  // ⚠️ 必须先丢掉隔离段建的那个容器单例：`iso.restore()` 只恢复环境变量，
  //    而 `shared` 已经按隔离 home 钉死了，不丢的话真实段读到的还是空目录。
  mod.__resetContainerForTest()
  iso.restore()
  // 3) 失败要原样报，不能吞成 0 积分。
  //
  // 这里原本钉死「codearts 凭据失效必须报 error」—— 断言本身没错，但它把
  // **上游账号当时的健康状态**当成了契约。账号一旦恢复登录（或换了条账号，
  // 见下面第 5 节的兜底逻辑），这条就必然假失败：实测 2026-10-29 该账号
  // 返回了真实余额 28700 credit，测试却报「凭据失效应报 error」。
  // 真正要守的契约与账号健康无关，只有两条：
  //   ① 有 error 就非空（别把失败渲染成空白卡）；
  //   ② 有余额就非空（别把失败渲染成 0）。
  // 换句话说：任何情况下都不能既没 error 又没有余额。
  const fn2 = mod.PLUGINS.find(([i]) => i === 'jet-hub-codearts')[1]
  const p2 = await fn2({}, {})
  const u2 = await p2.auth.usage(async () => ({ uid: '', accountId: 'x' }), { id: 'jet-hub-codearts' })
  console.log('codearts =', JSON.stringify(u2).slice(0, 200))
  const hasError = typeof u2.error === 'string' && u2.error !== ''
  const hasBalance = typeof u2.balance === 'string' && u2.balance !== ''
  ok(hasError || hasBalance, 'codearts 既没 error 也没余额（失败被吞成 0 积分）')
  ok(!hasError || u2.error.trim() !== '', 'codearts 的 error 是空白字符串')
  ok(!(u2.error === undefined && (u2.windows ?? []).length === 0), 'codearts 无读数时应报 error 而非空卡')
} else {
  skipLive('codearts 失败语义（真实账号）')
}

// ⚠️ 这一段也走真实容器/真实账号，同样 opt-in。
if (live()) {
  // ⚠️ 必须先丢掉隔离段建的那个容器单例：`iso.restore()` 只恢复环境变量，
  //    而 `shared` 已经按隔离 home 钉死了，不丢的话真实段读到的还是空目录。
  mod.__resetContainerForTest()
  iso.restore()
  // 4) 直连模式的用量卡文案：不能出现 `undefined` 与本地端口。
  //
  // 原来这一节拿 `jet-hub-aggregate`（路由组）当被试体，因为它没有可查账号、
  // 用量卡只能靠模型计数兑底。路由组不再注册成 provider 后，这个被试体没了，
  // 但它守的那个回归（直连改造删掉了 container.port，曾拼出
  // 「容器 127.0.0.1:undefined」直接显示在用量卡上）仍然有效 —— 换成任一家
  // 真渠道都行：只要它拿得到用量。拿不到（没登录）就跳过，不假绿。
  const fn3pair = mod.PLUGINS.find(([, f]) => typeof f === 'function')
  if (fn3pair) {
    const p3 = await fn3pair[1]({}, {})
    const u3 = await p3.auth.usage(async () => ({ uid: '' }), {})
    const first = u3.windows?.[0]
    if (first !== undefined) {
      const display = String(first.display ?? '')
      ok(display !== '', `${fn3pair[0]} 的 window 缺 display`)
      ok(!display.includes('undefined'), `${fn3pair[0]} 的 display 出现 undefined：${display}`)
      ok(!display.includes('127.0.0.1'), `直连模式不该再出现本地端口：${display}`)
    } else {
      skipLive(`${fn3pair[0]} 的 usage 没拿到 windows（该家没登录）`)
    }
  }

} else {
  skipLive('路由组 usage（真实容器）')
}
// ⚠️ 这一段也走真实容器/真实账号，同样 opt-in。
if (live()) {
  // ⚠️ 必须先丢掉隔离段建的那个容器单例：`iso.restore()` 只恢复环境变量，
  //    而 `shared` 已经按隔离 home 钉死了，不丢的话真实段读到的还是空目录。
  mod.__resetContainerForTest()
  iso.restore()
  // 5) 空 uid 兜底：本体是逐账号兜错的，坏账号的 error 会把整张卡变成内部堆栈文案。
  //    退回账号时必须优先挑没有 error 的那条，且透出去的文案不能是裸 TypeError。
  const fn4 = mod.PLUGINS.find(([i]) => i === 'jet-hub-workbuddy')[1]
  if (fn4) {
    const p4 = await fn4({}, {})
    const u4 = await p4.auth.usage(async () => ({ uid: '' }), { id: 'jet-hub-workbuddy' })
    console.log('workbuddy(空uid) =', JSON.stringify(u4).slice(0, 200))
    ok(
      !/^Cannot read propert/.test(String(u4.error ?? '')),
      `空 uid 时不该把裸 TypeError 透给用户：${u4.error}`,
    )
  }

} else {
  skipLive('workbuddy 空 uid 兜底（真实账号）')
}
// 6) 积分包合并：同名同单位的包必须合成一条。
//
// 用户 m05242 的反馈是「用量积分包占比太大了」—— 实测 trae 一个账号有 20+ 条
// `{name:'签到奖励', total:100}`，每条都变成一个 window，magpie 的用量卡被撑成
// 一长列 100/100，真正的「每月登录赠送 500」反而被淹没。
//
// 判据（从源码里截 mergePackages/toMagpieUsage 求值，不复制粘贴）：
//   ① 同名同单位合并成一条，名字带 ×N；
//   ② total / remaining 求和；
//   ③ 名字里带到期日（用户 m07331：「能看到每个积分包的过期时间」）；
//   ④ 排序首判据是**到期时间**，快到期的排前面（用户 m07331：「按到期顺序展示」）；
//   ⑤ 同一到期档内再按**组内单包最大额度**降序（旧的额度语义保住了，但降为次判据）；
//   ⑥ aside（active:false）压到最后。
{
  const fs = await import('node:fs')
  const src = fs.readFileSync(new URL('../src/plugin.mjs', import.meta.url), 'utf8')
  // 起点要在 groupName 之前：mergePackages 会调它，截漏就 ReferenceError。
  const from = src.indexOf('function groupName')
  const to = src.indexOf(String.fromCharCode(10) + 'function writeCache')
  ok(from > 0 && to > from, '从 src/plugin.mjs 截不到 mergePackages/toMagpieUsage')
  if (from > 0 && to > from) {
    const body = src.slice(from, to)
    // `NAMES` 也要当形参传进去：`toMagpieUsage` 的 `plan` 现在取
    // `NAMES[provider] ?? provider`（2026-10-30 去掉「Jet Hub · 」前缀后不再用
    // `DISPLAY_NAME`），漏传会 ReferenceError。值取真实表的前几项即可 ——
    // 下面的断言只看 plan 是否带前缀，不看具体名字。
    const NAMES_FIXTURE = { trae: 'TRAE (字节)', workbuddy: 'WorkBuddy (国际版)', codearts: 'CodeArts (华为云)' }
    const { toMagpieUsage, windowName, dateLabel } = new Function(
      'NAMES',
      'humanizeUsageError',
      // 切片范围（groupName…writeCache）不含这两个 —— 每日额度基线在文件更前面。
      // 桩语义与 src 一致：**首见额度即分母**，之后不再变（测试里用全局表模拟）。
      'isDailyPool',
      'dailyTotalOf',
      'isWalletWindowPool',
      'walletPeakOf',
      'WALLET_WINDOW_POOLS',
      body + String.fromCharCode(10) + 'return { mergePackages, toMagpieUsage, windowName, dateLabel }',
    )(
      NAMES_FIXTURE,
      (x) => String(x),
      (name) => ['每日积分', '每日赠送', '每日额度', '每日签到奖励'].includes(String(name ?? '').trim()),
      // 每个 key 记住第一次见到的余额当分母；之后只抬不降（与 src 的 dailyTotalOf 同语义）
      (() => {
        const base = new Map()
        return (key, remaining) => {
          if (!base.has(key) || remaining > base.get(key)) base.set(key, remaining)
          return base.get(key)
        }
      })(),
      // 白名单判定桩：与 src 的 isWalletWindowPool 同表（百智云「充值积分」）。
      (p, name) => ({ baizhi: ['充值积分'] }[String(p ?? '')] ?? []).includes(String(name ?? '').trim()),
      // 水位桩：与 src 的 walletPeakOf 同语义 —— 只抬不降。
      (() => {
        const base = new Map()
        return (key, remaining) => {
          if (!base.has(key) || remaining > base.get(key)) base.set(key, remaining)
          return base.get(key)
        }
      })(),
      { baizhi: ['充值积分'] },
    )

    // 到期时间一律用**相对当前时间的未来值**：渲染期会按 deductionEndTime
    // 重算过期（过期组改 text 窗口），写死绝对时间戳会让夹具在某天悄悄变过期。
    const T0 = Date.now()
    const DAY = 86400000
    const big = { name: '每月登录赠送', unit: 'credits', remaining: 500, total: 500, used: 0, active: true, deductionEndTime: T0 + 30 * DAY }
    const small = Array.from({ length: 20 }, (_, i) => ({
      name: '签到奖励', unit: 'credits', remaining: 100, total: 100, used: 0, active: true,
      deductionEndTime: T0 + DAY + i * DAY,
    }))
    const dead = { name: '已过期包', unit: 'credits', remaining: 0, total: 0, active: false }
    const u6 = toMagpieUsage(
      { provider: 'trae', accountId: 'a', nickname: 'n', balance: { total: 3650, packages: [big, ...small, dead] } },
      'trae',
    )
    const ws = u6.windows ?? []
    console.log('trae 合并后 windows =', JSON.stringify(ws.map((w) => w.name + ' ' + w.display)))
    ok(ws.length === 2, `22 个包应收敛为「最近到期主窗 + 1 条总积分副窗」共 2 条，实际 ${ws.length} 条`)
    ok(String(ws[0]?.name).startsWith('最近到期 · 签到奖励') && ws[0]?.aside !== true, `第一条应为无 aside 的「最近到期 · 签到奖励」，实际 ${JSON.stringify(ws[0])}`)
    ok(ws[0]?.limit === 100 && ws[0]?.amount === 0 && ws[0]?.used === 0, `最近到期批次应为 100/已用 0，实际 ${JSON.stringify(ws[0])}`)
    ok(ws[0]?.runsOutAt === T0 + DAY && ws[0]?.runsOut === 100, `最近到期主窗 runsOutAt/runsOut 应取最近一批（100），实际 ${JSON.stringify(ws[0])}`)
    ok(ws[0]?.credits === true, `还有其他未到期包时应标记 credits=true 防止误判停用，实际 ${JSON.stringify(ws[0]?.credits)}`)
    ok(Number(ws[0]?.span) >= 30 * 86400, `一次性过期批次 span 应 >= 30 天，实际 ${JSON.stringify(ws[0]?.span)}`)
    ok(ws[0]?.resetsAt === undefined, `一次性积分不应设置 resetsAt，实际 ${ws[0]?.resetsAt}`)
    const totalW = ws[1]
    ok(totalW !== undefined && totalW.aside === true, `第二条应为 aside=true 的总积分副窗，实际 ${JSON.stringify(totalW)}`)
    ok(String(totalW?.name).startsWith('总积分 ×21'), `汇总副窗应带 ×21，实际 ${totalW?.name}`)
    ok(totalW && totalW.limit === 2500 && totalW.amount === 0 && totalW.used === 0, `合并后 total=2500 且已用 amount=0/used=0，实际 ${JSON.stringify(totalW)}`)
    ok(totalW && String(totalW.name).includes('到期') && String(totalW.name).includes('~'), `汇总副窗名字应带到期区间，实际 ${totalW?.name}`)
    ok(ws.every((w) => w.limit > 0), '合并后不该留下 0/0 的空包')

    // aside 压到最后
    const u7 = toMagpieUsage(
      {
        provider: 'x', accountId: 'a', nickname: 'n',
        balance: {
          total: 600,
          packages: [
            // 三审指出的盲区：原来「已失效」总额更小（100 < 500），aside 判据
            // 即使被删掉、靠额度比较也能得出同样顺序 ⇒ 断言恒真。
            // 改成「已失效总额**更大**」，aside 判据成为唯一决定因素。
            { name: '已失效', unit: 'credits', remaining: 900, total: 900, active: false },
            { name: '在用的', unit: 'credits', remaining: 500, total: 500, active: true },
          ],
        },
      },
      'x',
    )
    const ws7 = u7.windows ?? []
    ok(ws7[0]?.name === '在用的', `aside 应压到最后，实际第一条是 ${ws7[0]?.name}`)
    ok(ws7[ws7.length - 1]?.aside === true, '最后一条应带 aside 标记')

    // 排序判据必须是「组内单包最大额度」而不是平均值。
    //
    // 2026-10-29 四审的 M-G 变异指出：原来只有 trae 那组夹具（主套餐 500 vs
    // 签到组 100），最大值和平均值给出的顺序相同，测不出差别。这里补一个
    // **平均值会被稀释** 的场景：一个 500 的大包 + 19 个 1 的小包合成一组
    // （each = 500，avg ≈ 25.9），另一家单个 300 的包（each = avg = 300）。
    //   · 最大值判据 → 大包组在前（正确）
    //   · 平均值判据 → 另一家在前（错误，主套餐被小包压下去）
    const u8 = toMagpieUsage(
      {
        provider: 'x', accountId: 'a', nickname: 'n',
        balance: {
          total: 819,
          packages: [
            { name: '主套餐', unit: 'c', total: 500, remaining: 500, active: true },
            ...Array.from({ length: 19 }, () => ({
              name: '主套餐', unit: 'c', total: 1, remaining: 1, active: true,
            })),
            { name: '另一家', unit: 'c', total: 300, remaining: 300, active: true },
          ],
        },
      },
      'x',
    )
    const ws8 = u8.windows ?? []
    ok(
      ws8[0]?.name === '总积分' && String(ws8[1]?.name) === '主套餐 ×20',
      `each 判据：明细第一条应为含大包的合并组，实际 ${JSON.stringify(ws8.map((w) => w.name))}`,
    )

    // 到期时间的两个方向都要测，否则「按到期排序」可能被写成「按额度排序 + 名字带日期」。
    const u9 = toMagpieUsage(
      {
        provider: 'x', accountId: 'a', nickname: 'n',
        balance: {
          total: 1200,
          packages: [
            // 主套餐 500 到期 T0+5d；小包 20 个 100 到期 T0+15d 起。
            { name: '主套餐', unit: 'c', total: 500, remaining: 500, active: true, deductionEndTime: T0 + 5 * DAY },
            ...Array.from({ length: 20 }, (_, i) => ({
              name: '小包', unit: 'c', total: 100, remaining: 100, active: true,
              deductionEndTime: T0 + 15 * DAY + i * DAY,
            })),
          ],
        },
      },
      'x',
    )
    const ws9 = u9.windows ?? []
    ok(
      ws9.length === 2 &&
        String(ws9[0]?.name).startsWith('最近到期 · 主套餐') &&
        ws9[0]?.runsOutAt === T0 + 5 * DAY &&
        ws9[1]?.aside === true &&
        String(ws9[1]?.name).startsWith('总积分 ×21'),
      `到期更早的主套餐应作为最近到期主窗且汇总为 2 条，实际是 ${JSON.stringify(ws9.map((w) => w.name))}`,
    )

    const u10 = toMagpieUsage(
      {
        provider: 'x', accountId: 'a', nickname: 'n',
        balance: {
          total: 5500,
          packages: [
            // 主套餐 500 到期 T0+30d 更晚；小包 50 个 100 到期 T0+DAY 起。
            { name: '主套餐', unit: 'c', total: 500, remaining: 500, active: true, deductionEndTime: T0 + 30 * DAY },
            ...Array.from({ length: 50 }, (_, i) => ({
              name: '小包', unit: 'c', total: 100, remaining: 100, active: true,
              deductionEndTime: T0 + DAY + i * DAY,
            })),
          ],
        },
      },
      'x',
    )
    const ws10 = u10.windows ?? []
    ok(
      ws10.length === 2 &&
        String(ws10[0]?.name).startsWith('最近到期 · 小包') &&
        ws10[0]?.runsOutAt === T0 + DAY &&
        ws10[1]?.aside === true &&
        String(ws10[1]?.name).startsWith('总积分 ×51'),
      `到期判据必须压过额度判据：小包先过期应作为最近到期主窗且汇总为 2 条，实际是 ${JSON.stringify(ws10.map((w) => w.name))}`,
    )

    // 同一到期档（都没有到期时间）仍按 each 降序 —— 保住旧语义。
    const u11 = toMagpieUsage(
      {
        provider: 'x', accountId: 'a', nickname: 'n',
        balance: {
          total: 800,
          packages: [
            { name: '小的', unit: 'c', total: 100, remaining: 100, active: true },
            { name: '大的', unit: 'c', total: 700, remaining: 700, active: true },
          ],
        },
      },
      'x',
    )
    const ws11 = u11.windows ?? []
    ok(
      ws11[0]?.name === '总积分' && ws11[1]?.name === '大的',
      `同档（都无到期时间）内明细应按额度降序，实际是 ${JSON.stringify(ws11.map((w) => w.name))}`,
    )

    // 日期标签：今年只写 MM-DD，非今年必须带年份。
    //
    // 起因是实测输出 `Bonus Pack ×2 · 11-04~04-01 到期` 与
    // `Free Plan Subscription · 01-01 到期` —— 后者真实到期是 **2034-12-28**，
    // 只写 `01-01` 会让人以为一个多月后就没了。
    {
      const now = new Date(2026, 9, 30, 12, 0, 0).getTime() // 2026-10-30 本地时间
      ok(dateLabel(new Date(2026, 10, 4, 0, 0, 0).getTime(), now) === '11-04', '今年的日期应只写 MM-DD')
      ok(
        dateLabel(new Date(2034, 11, 28, 0, 0, 0).getTime(), now) === '2034-12-28',
        `非今年的日期必须带年份（否则 2034-12-28 会显示成 12-28），实际 ${dateLabel(new Date(2034, 11, 28, 0, 0, 0).getTime(), now)}`,
      )
      ok(dateLabel(Number.NaN, now) === '', '非法时间戳应返回空串而不是 Invalid Date')

      // 组内首尾跨年 ⇒ 两端都带年份
      const cross = windowName({
        name: 'Bonus Pack', count: 2,
        untils: [new Date(2026, 10, 4, 0, 0, 0).getTime(), new Date(2027, 2, 28, 0, 0, 0).getTime()],
      })
      ok(
        cross === 'Bonus Pack ×2 · 2026-11-04~2027-03-28 到期',
        `跨年区间两端都应带年份，实际 ${cross}`,
      )
    }
  }
}

// ── 「本次查询失败，但还有上一次快照」的展示 ────────────────────────
//
// 起因（2026-11-01 用户截图）：OfficeAce 的卡片只显示「暂时无法获取额度：本次查询失败，
// 显示的是上一次成功读到的数据（可能已过期）」，一个数字都没有 —— 说自己显示了旧数据，
// 而画面上什么都没有。原因是两层相叠：上游对「有快照 + 本次失败」故意把快照一起回传并
// 带 `error` 标注；而 magpie 一见 `error` 就整块只画错误、不画 `windows`。
// 修法：有快照就照常画 windows，把「本次未刷新」写进第一条的名字；真没快照才回 error。
{
  console.log('')
  // 从源码里截 mergePackages/toMagpieUsage 求值，避免复制一份逻辑。
  const fs2 = await import('node:fs')
  const src2 = fs2.readFileSync(new URL('../src/plugin.mjs', import.meta.url), 'utf8').replace(/\r\n/g, String.fromCharCode(10))
  const a2 = src2.indexOf('function windowName(')
  const b2 = src2.indexOf('function writeCache(')
  ok(a2 >= 0 && b2 > a2, '能从 src/plugin.mjs 截到 windowName 到 toMagpieUsage 的片段')
  const fn2 = new Function(
    'NAMES',
    'humanizeUsageError',
    // 切片范围不含每日额度基线（它在文件更前面），必须注入桩，否则 ReferenceError。
    'isDailyPool',
    'dailyTotalOf',
    'isWalletWindowPool',
    'walletPeakOf',
    'WALLET_WINDOW_POOLS',
    // 起点要在 mergePackages 之前：toMagpieUsage 会调它，截漏就 ReferenceError。
    // 起点要在 groupName 之前：它被 mergePackages 调用，截漏就 ReferenceError。
    src2.slice(src2.indexOf('function groupName('), b2) + String.fromCharCode(10) + 'return { toMagpieUsage, groupName }',
  )(
    { officeace: 'OfficeAce' },
    (x) => `已人化:${x}`,
    (name) => ['每日积分', '每日赠送', '每日额度', '每日签到奖励'].includes(String(name ?? '').trim()),
    (() => {
      const base = new Map()
      return (key, remaining) => {
        if (!base.has(key) || remaining > base.get(key)) base.set(key, remaining)
        return base.get(key)
      }
    })(),
    // 白名单判定桩：与 src 的 isWalletWindowPool 同表（百智云「充值积分」）。
    (p, name) => ({ baizhi: ['充值积分'] }[String(p ?? '')] ?? []).includes(String(name ?? '').trim()),
    // 水位桩：与 src 的 walletPeakOf 同语义 —— 只抬不降。
    (() => {
      const base = new Map()
      return (key, remaining) => {
        if (!base.has(key) || remaining > base.get(key)) base.set(key, remaining)
        return base.get(key)
      }
    })(),
    { baizhi: ['充值积分'] },
  )

  const withSnapshot = {
    provider: 'officeace',
    accountId: 'officeace-1',
    nickname: 'OfficeAce 5c2eddfe',
    // 上游在「有快照 + 本次失败」时就是这个形状：数据在，另带一条 error。
    balance: {
      total: 100,
      packages: [{
        name: '每日签到有礼', unit: 'Token', remaining: 100, total: 100, used: 0, active: true,
        // ⚠️ 必须有周期字段：本节的断言是「旧快照的数据别丢」，需要一个**确定是配额**
        // 的包。没有周期的 `total===remaining && used===0` 包与钱包同形，会被
        // toMagpieUsage 判成 wallet（只报 `N left`、不画分母），那时 display/used
        // 本来就不该有 —— 那是另一条契约，见 t-usage.mjs 后面的钱包小节。
        cycleStartTime: '2026-11-01 00:00:00',
        cycleEndTime: futureCycleEnd(),
      }],
    },
    error: '本次查询失败，显示的是上一次成功读到的数据（可能已过期）',
  }
  const uSnap = fn2.toMagpieUsage(withSnapshot, 'officeace')
  ok(
    Array.isArray(uSnap.windows) && uSnap.windows.length > 0,
    `有快照时必须照常画 windows（实际 ${JSON.stringify(uSnap.windows?.length)}）—— 否则就是「说显示了旧数据却什么都没有」`,
  )
  ok(
    !uSnap.error,
    `有快照时不能带 error（实际 ${JSON.stringify(uSnap.error)}）—— magpie 见到 error 就只画错误、不画数据`,
  )
  ok(
    String(uSnap.windows?.[0]?.name ?? '').includes('本次未刷新'),
    `第一条名字要标出「本次未刷新」（实际 ${JSON.stringify(uSnap.windows?.[0]?.name)}）`,
  )
  ok(String(uSnap.windows?.[0]?.display ?? '').includes('100'), '数据本身不能丢（display 里仍有 100）')
  // 标注是「后缀」，不是「替换」：套餐名与数字都必须原样保留，否则等于换了张脸。
  ok(
    String(uSnap.windows?.[0]?.name ?? '').includes('每日签到有礼'),
    `标注不能盖掉原套餐名（实际 ${JSON.stringify(uSnap.windows?.[0]?.name)}）`,
  )
  ok(
    Number.isFinite(uSnap.windows?.[0]?.used),
    `used 必须仍是数字（实际 ${JSON.stringify(uSnap.windows?.[0]?.used)}）`,
  )

  // ── 过期桶渲染期重算（2026-11-09 用户截图回归）──
  //
  // OfficeAce 凭据失效走 stale 快照时，上游把过期每日桶的 active 冻成 true、
  // remaining 冻成 100 ⇒ 旧码画成「100 / 100 · 剩余 100%」，还因到期最早排第一
  // 占住卡片前两行。deductionEndTime 才是「这批积分何时作废」的硬事实，
  // 渲染期必须按当前时间重算：过期组改 text 窗口、aside 压后。
  const uExpired = fn2.toMagpieUsage(
    {
      provider: 'officeace',
      accountId: 'officeace-exp',
      balance: {
        total: 4100,
        packages: [
          // 故意 active:true（stale 快照冻住的形状）+ 到期在过去
          { name: '每日签到有礼', unit: 'Token', remaining: 100, total: 100, used: 0, active: true, deductionEndTime: Date.now() - 86400000 },
          { name: '新用户专属福利', unit: 'Token', remaining: 1314.48, total: 4000, used: 2685.52, active: true, deductionEndTime: Date.now() + 4 * 86400000 },
        ],
      },
      error: '本次查询失败，显示的是上一次成功读到的数据（可能已过期）',
    },
    'officeace',
  )
  const wsExp = uExpired.windows ?? []
  ok(wsExp.length === 2, `过期桶不该被丢掉（实际 ${wsExp.length} 条）`)
  ok(
    String(wsExp[0]?.name ?? '').startsWith('新用户专属福利'),
    `过期桶必须压后、活跃包占第一行（实际第一条 ${JSON.stringify(wsExp[0]?.name)}）`,
  )
  const expW = wsExp.find((w) => String(w?.name ?? '').includes('每日签到有礼'))
  ok(expW !== undefined && String(expW.display ?? '').includes('过期') && expW.text === undefined,
    `过期桶应改纯文本 display 窗口报「已过期作废」（实际 ${JSON.stringify(expW)}）`)
  ok(
    expW !== undefined && expW.limit === undefined && expW.used === undefined && expW.amount === undefined,
    `过期桶不该再画进度条（limit/used/amount 必须缺席，实际 ${JSON.stringify(expW)}）`,
  )
  ok(expW?.aside === true, '过期桶应带 aside 标记')
  ok(
    String(wsExp[0]?.name ?? '').includes('本次未刷新'),
    `stale 标注应落在第一条（现在是活跃包）上（实际 ${JSON.stringify(wsExp[0]?.name)}）`,
  )

  // 多个套餐时只该标第一条：magpie 行内只画前 2 条，全标就是噪音。
  const uTwo = fn2.toMagpieUsage(
    {
      provider: 'officeace',
      accountId: 'officeace-2',
      balance: {
        total: 300,
        packages: [
          { name: '每日签到有礼', unit: 'Token', remaining: 100, total: 100, used: 0, active: true },
          { name: '个人体验版', unit: 'Token', remaining: 200, total: 200, used: 0, active: true },
        ],
      },
      error: '本次查询失败，显示的是上一次成功读到的数据（可能已过期）',
    },
    'officeace',
  )
  const marked = (uTwo.windows ?? []).filter((w) => String(w?.name ?? '').includes('本次未刷新'))
  ok(marked.length === 1, `只标第一条（实际标了 ${marked.length} 条）`)

  // 有快照、但所有套餐都是 0/0，且本次失败：没有数字可画，必须照实报错。
  // 否则 magpie 会画成「Balance 0 积分」的健康读数 —— 比空白更误导。
  const uZero = fn2.toMagpieUsage(
    {
      provider: 'officeace',
      accountId: 'officeace-3',
      balance: {
        total: 0,
        packages: [{ name: '每日签到有礼', unit: 'Token', remaining: 0, total: 0, used: 0, active: true }],
      },
      error: '本次查询失败，显示的是上一次成功读到的数据（可能已过期）',
    },
    'officeace',
  )
  ok(
    uZero.error !== undefined,
    `全 0/0 且本次失败时必须报错（实际 ${JSON.stringify(uZero.error)}）—— 否则 magpie 画成「0 积分」健康读数`,
  )
  ok(Array.isArray(uZero.windows) && uZero.windows.length === 0, '全 0/0 时 windows 为空')

  // ── 名字里带发放日的包要归成一类 ──
  //
  // 上游 minimax 把每个积分包起名成 `积分包 2026/10/9`（发放日，每笔都不同）。
  // 按原名分组的话，30 笔赠送就是 30 行一模一样的流水账（2026-11-01 用户截图）。
  const gn = fn2.groupName
  ok(gn('积分包 2026/10/9') === '积分包', `剥掉结尾的 yyyy/m/d（实际 ${JSON.stringify(gn('积分包 2026/10/9'))}）`)
  ok(gn('积分包 2026-10-09') === '积分包', `剥掉结尾的 yyyy-mm-dd（实际 ${JSON.stringify(gn('积分包 2026-10-09'))}）`)
  ok(gn('每日签到有礼') === '每日签到有礼', '不带日期的名字原样保留')
  ok(gn('Free Plan Subscription') === 'Free Plan Subscription', 'Free Plan 不能被误剥')
  ok(gn(' 2026/10/9') === '2026/10/9', '只由日期组成的名字剥空后要退回原名（不能变成空串）')

  // 到期时间用相对当前时间的未来值（渲染期会重算过期，绝对时间戳会某天悄悄变过期）
  const T1 = Date.now()
  const DAY1 = 86400000
  const uMiniPkgs = [
          ...Array.from({ length: 20 }, (_, i) => ({
            name: `积分包 2026/10/${9 + i}`,
            unit: 'credit',
            remaining: 400,
            total: 400,
            used: 0,
            active: true,
            deductionEndTime: T1 + (i + 1) * DAY1,
          })),
          ...Array.from({ length: 2 }, (_, i) => ({
            name: `积分包 2026/11/${1 + i}`,
            unit: 'credit',
            remaining: 1000,
            total: 1000,
            used: 0,
            active: true,
            deductionEndTime: T1 + (25 + i) * DAY1,
          })),
        ]
  const uMini = fn2.toMagpieUsage(
    {
      provider: 'minimax',
      accountId: 'minimax-1',
      balance: {
        total: 20 * 400 + 2 * 1000,
        packages: uMiniPkgs,
      },
    },
    'minimax',
  )
  ok(
    uMini.windows?.length === 2,
    `22 笔带发放日的积分包要收敛为「最近到期主窗 + ×22 汇总副窗」共 2 条（实际 ${JSON.stringify(uMini.windows?.length)} 条）—— 否则卡片变成流水账`,
  )
  ok(
    String(uMini.windows?.[0]?.name ?? '').startsWith('最近到期 · 积分包') &&
      uMini.windows?.[0]?.runsOut === 400 &&
      uMini.windows?.[0]?.limit === 400 &&
      uMini.windows?.[0]?.credits === true,
    `主路由窗应锁定最临期批次 400/400 + credits=true（实际 ${JSON.stringify(uMini.windows?.[0])}）`,
  )
  const uMiniSum = uMini.windows?.[1]
  ok(
    uMiniSum?.aside === true && String(uMiniSum?.name ?? '').includes('积分包 ×22'),
    `汇总副窗名字要带 aside=true 和 ×22（实际 ${JSON.stringify(uMiniSum)}）`,
  )
  ok(
    !String(uMiniSum?.name ?? '').includes('/'),
    `合并后名字里不该再留发放日（实际 ${JSON.stringify(uMiniSum?.name)}）`,
  )
  ok(
    String(uMiniSum?.name ?? '').includes('~'),
    `合并后要给出到期区间（实际 ${JSON.stringify(uMiniSum?.name)}）`,
  )
  // 「最早到期」不能取第一条：夹具是升序的，实现里写成 `untils[0]` 也会绿。
  // 这里把顺序打乱再问一次，钉住「取最小」而不是「取第一个」。
  const miniPkgs = uMiniPkgs
  const uShuffled = fn2.toMagpieUsage(
    { provider: 'minimax', accountId: 'minimax-2', balance: { total: 8800, packages: [...miniPkgs].reverse() } },
    'minimax',
  )
  ok(
    uShuffled.until === T1 + DAY1,
    `乱序输入时 until 仍要取最早（实际 ${JSON.stringify(uShuffled.until)}，期望 ${T1 + DAY1}）`,
  )
  ok(
    uMini.until === T1 + DAY1,
    `升序输入时 until 同样是最早（实际 ${JSON.stringify(uMini.until)}）`,
  )

  // 余额是纯文本，magpie 原样贴 —— 上游给的是原始浮点，不过 fmtNum 就是 12 位小数
  // 的 `4584.442685714286 Token`（2026-11-01 用户截图）。
  //
  // 2026-11-11 起走 `fmtScaled`：token 单位的读数先压量级再留两位
  // ⇒ `4.58K Token`（截断，不是四舍五入成 4.59 —— 剩余量宁可少报）。
  // 这条最初断言的是 `4584.44 Token`，`507035b` 加量级压缩时漏改了它。
  const uLong = fn2.toMagpieUsage(
    {
      provider: 'officeace',
      accountId: 'officeace-9',
      balance: {
        total: 4584.442685714286,
        packages: [{ name: '个人体验版', unit: 'Token', remaining: 500, total: 500, used: 0, active: true }],
      },
    },
    'officeace',
  )
  ok(
    uLong.balance === '4.58K Token',
    `余额最多两位小数（实际 ${JSON.stringify(uLong.balance)}）`,
  )

  // 连快照都没有：这个时候只能报错，但要带人话提示
  const uNull = fn2.toMagpieUsage(
    { provider: 'officeace', accountId: 'x', balance: null, error: '积分查询失败（凭据已失效）' },
    'officeace',
  )
  ok(uNull.error !== undefined, '没快照时必须回 error')
  ok(Array.isArray(uNull.windows) && uNull.windows.length === 0, '没快照时 windows 为空')

  // 正常读数：不能凭空多标一句
  const uOk = fn2.toMagpieUsage(
    {
      provider: 'officeace',
      accountId: 'y',
      nickname: 'n',
      balance: { total: 100, packages: [{ name: '每日签到有礼', unit: 'Token', remaining: 100, total: 100, used: 0, active: true }] },
    },
    'officeace',
  )
  ok(
    !String(uOk.windows?.[0]?.name ?? '').includes('本次未刷新'),
    `正常读数时不该有「本次未刷新」标注（实际 ${JSON.stringify(uOk.windows?.[0]?.name)}）`,
  )
}

// ── 7. 「凭据不在了」这句报错必须说人话 ────────────────────────────
//
// 上游 `collectCreditBalances` 在「凭据解析不出来」时会去读 `product.id`，而那条
// 路上的 `product` 恒为 undefined ⇒ 真实报错是
// `undefined is not an object (evaluating 'product.id')`。
// 用户看到这句只会来问「为什么额度取不到」，所以插件必须把它翻成可执行的话。
{
  const fs3 = await import('node:fs')
  const src3 = fs3.readFileSync(new URL('../src/plugin.mjs', import.meta.url), 'utf8').split(String.fromCharCode(13)).join('')
  const a3 = src3.indexOf('function humanizeUsageError(')
  const b3 = src3.indexOf('function groupName(')
  ok(a3 >= 0 && b3 > a3, '能从 src/plugin.mjs 截到 humanizeUsageError')
  const human = new Function(src3.slice(a3, b3) + String.fromCharCode(10) + 'return humanizeUsageError')()
  const cred = human("undefined is not an object (evaluating 'product.id')")
  ok(
    cred.includes('凭据'),
    `「凭据不在了」的 JSC 报错要翻成提凭据的话（实际 ${JSON.stringify(cred)}）`,
  )
  ok(
    cred.includes("evaluating 'product.id'"),
    `按约定要保留原文（同函数其它分支都留了原文，出问题才定位得到），实际 ${JSON.stringify(cred)}`,
  )
  // V8 形状：engines 是 node，只兜 JSC 等于在 node 宿主上什么都没做。
  // 它不带对象名（只有 `(reading 'id')`），所以措辞只能到「可能」。
  const v8 = human("Cannot read properties of undefined (reading 'id')")
  ok(
    v8.includes('凭据') && v8.includes('可能'),
    `V8 形状也要朝凭据方向提示（实际 ${JSON.stringify(v8)}）`,
  )
  ok(human('别的错误原样透出') === '别的错误原样透出', '不认识的错误不许改写')

  // 行为级锁：真 import vendor，构造「凭据解析不出来」的账号，看它回什么。
  // 只锁文案是没用的 —— 把 vendor 里的 `product?.id` 改回 `product.id`
  // 文案层照样绿，而真实行为会退化成一句 TypeError。实测：删守卫后这里变红。
  {
    const { collectCreditBalances } = await import('../vendor/lib/jet-hub-rpc.js')
    const out = await collectCreditBalances(
      [{ id: 'probe-account', nickname: 'probe', credentialRef: 'Definitely_Missing_Ref' }],
      undefined,
      { resolve: async () => undefined },
    )
    ok(
      out?.[0]?.error === '凭据未配置',
      `凭据缺失时 vendor 应回「凭据未配置」（实际 ${JSON.stringify(out?.[0]?.error)}）—— 回 TypeError 说明 product 判空守卫被删了`,
    )

    // 另一处同形守卫在 `collectCreditsStatus`（credits.status 那条路）。它**不会**把
    // 错误给用户（整段 catch 只 warn），所以结果层分不出来 —— 断言必须打在 warn 上：
    // 守卫在时这条路径压根不抛；删了守卫才会有带 "reading 'id'" 的 warn。
    const { collectCreditsStatus } = await import('../vendor/lib/jet-hub-rpc.js')
    const warns = []
    await collectCreditsStatus(
      [{ id: 'probe-status', nickname: 'probe', credentialRef: 'Definitely_Missing_Ref' }],
      undefined,
      { resolve: async () => undefined, warn: (m) => warns.push(String(m)) },
    )
    ok(
      !warns.some((w) => w.includes("reading 'id'")),
      `credits.status 侧也不该抛 product.id（实际 warn：${JSON.stringify(warns)}）—— 两处守卫都要在`,
    )
  }
}

// 钱包 vs 配额：没有初始总额就不能编分母（2026-11-09 用户报「剩余永远 100%」）。
//
// magpie 画进度条用 `limit` 当分母、文案「剩余 N%」。上游只给余额时我们把
// remaining 冗余填进 total ⇒ 分母==余额 ⇒ 永远 100%。契约依据
// `vendor/lib/credits.d.ts:184-196`（totalKnown:false 时面板不得并列显示）。
// 判据：① 上游明说 totalKnown:false；② 组内每份都无周期 且 used==0 且 total==remaining
//       ⇒ wallet（只给 balance，不给 limit/used，magpie 只写「N left」不画进度条）。
{
  console.log('')
  const fs3 = await import('node:fs')
  const src3 = fs3.readFileSync(new URL('../src/plugin.mjs', import.meta.url), 'utf8').replace(/\r\n/g, String.fromCharCode(10))
  const e3 = src3.indexOf('function writeCache(')
  const fn3 = new Function(
    'NAMES',
    'humanizeUsageError',
    'isDailyPool',
    'dailyTotalOf',
    'isWalletWindowPool',
    'walletPeakOf',
    'WALLET_WINDOW_POOLS',
    src3.slice(src3.indexOf('function groupName('), e3) + String.fromCharCode(10) + 'return { toMagpieUsage }',
  )(
    { baizhi: '百度云', cline: 'Cline', codearts: 'CodeArts' },
    (x) => String(x),
    (name) => ['每日积分', '每日赠送', '每日额度', '每日签到奖励'].includes(String(name ?? '').trim()),
    (() => {
      const base = new Map()
      return (key, remaining) => {
        if (!base.has(key) || remaining > base.get(key)) base.set(key, remaining)
        return base.get(key)
      }
    })(),
    // 白名单判定桩：与 src 的 isWalletWindowPool 同表（百智云「充值积分」）。
    (p, name) => ({ baizhi: ['充值积分'] }[String(p ?? '')] ?? []).includes(String(name ?? '').trim()),
    // 水位桩：与 src 的 walletPeakOf 同语义 —— 只抬不降。
    (() => {
      const base = new Map()
      return (key, remaining) => {
        if (!base.has(key) || remaining > base.get(key)) base.set(key, remaining)
        return base.get(key)
      }
    })(),
    { baizhi: ['充值积分'] },
  )
  // ⚠️ 每个用例用独立 accountId：基线/水位桩是**跨调用共享**的 Map，
  // 同一个账号复用会把上一个用例抬上去的水位带进下一个，断言就成了假红。
  const one = (pkgs, provider = 'x', accountId = 'a') => fn3.toMagpieUsage(
    { provider, accountId, nickname: 'n', balance: { total: 0, packages: pkgs } }, provider,
  )

  // 反例：**不在白名单**的渠道 + 典型钱包形状 ⇒ 仍然是钱包（只给 balance）。
  // 百智云的「充值积分」已经改走水位窗口（见下一段），所以这里用 provider='x'
  // 验证「白名单之外的渠道一个都不动」这条边界。
  const uBz = one([{ name: '充值积分', unit: 'credit', remaining: 817.04, total: 817.04, used: 0, totalKnown: false, active: true }])
  const bz = uBz.windows[0]
  ok(bz && bz.balance === 817.04, `非白名单渠道的「充值积分」应保持钱包 balance=817.04（实际 ${JSON.stringify(bz?.balance)}）`)
  ok(bz && bz.limit === undefined && bz.used === undefined,
    `钱包不得给 limit/used（否则 magpie 画出 817.04/817.04 剩余 100%），实际 limit=${JSON.stringify(bz?.limit)} used=${JSON.stringify(bz?.used)}`)

  // 正例：白名单渠道（baizhi）「充值积分」⇒ 水位分母，画进度条
  // 首见无水位历史 ⇒ 分母==余额，此时理应显示 100%（这是诚实的：还没消耗过）
  const uBzPk = one([{ name: '充值积分', unit: 'credit', remaining: 500, total: 500, used: 0, totalKnown: false, active: true }], 'baizhi', 'pk1')
  const bzPk = uBzPk.windows[0]
  ok(bzPk && bzPk.balance === undefined,
    `百智「充值积分」不能给 balance（给了 magpie 就不画进度条，等于没改），实际 ${JSON.stringify(bzPk?.balance)}`)
  ok(bzPk && bzPk.limit === 500 && bzPk.amount === 0,
    `首见应给 limit=500 且已用 amount=0，实际 limit=${JSON.stringify(bzPk?.limit)} amount=${JSON.stringify(bzPk?.amount)}`)
  ok(bzPk && bzPk.display === '500 / 500 credit', `展示串应为 500 / 500 credit，实际 ${JSON.stringify(bzPk?.display)}`)

  // 消耗后：余额 420，水位仍是 500 ⇒ 已用 amount=80, used=16%
  const uBzPk2 = one([{ name: '充值积分', unit: 'credit', remaining: 420, total: 420, used: 0, totalKnown: false, active: true }], 'baizhi', 'pk1')
  const bzPk2 = uBzPk2.windows[0]
  ok(bzPk2 && bzPk2.limit === 500 && bzPk2.amount === 80,
    `消耗后已用 amount 应为 80 / limit 500，实际 ${JSON.stringify(bzPk2?.amount)}/${JSON.stringify(bzPk2?.limit)}`)
  ok(bzPk2 && bzPk2.used === 16, `420/500 ⇒ 已用 16%，实际 ${JSON.stringify(bzPk2?.used)}%`)

  // 充值后：余额 820 > 水位 500 ⇒ 水位抬到 820（用户说的「充值会让窗口扩大」）
  const uBzPk3 = one([{ name: '充值积分', unit: 'credit', remaining: 820, total: 820, used: 0, totalKnown: false, active: true }], 'baizhi', 'pk1')
  const bzPk3 = uBzPk3.windows[0]
  ok(bzPk3 && bzPk3.limit === 820 && bzPk3.used === 0 && bzPk3.amount === 0,
    `充值后水位应抬到 820、已用 0%，实际 ${JSON.stringify(bzPk3?.limit)}/${JSON.stringify(bzPk3?.used)}/${JSON.stringify(bzPk3?.amount)}`)

  // 合计行也带分母（用户 m01511 选的「总额度 + 充值积分 都加」）。
  // 实机形状：充值积分 500 + 每日积分 199.96 ⇒ 未消耗时 699.96 / 699.96。
  const uBzSum = one([
    { name: '充值积分', unit: 'credit', remaining: 500, total: 500, used: 0, totalKnown: false, active: true },
    { name: '每日积分', unit: 'credit', remaining: 199.96, total: 199.96, used: 0, totalKnown: false, active: true },
  ], 'baizhi', 'sum1')
  ok(String(uBzSum.balance ?? '') === '699.96 / 699.96 credit',
    `合计行应为 699.96 / 699.96 credit（总额度窗口），实际 ${JSON.stringify(uBzSum.balance)}`)

  // 消耗后：充值 420（水位 500）+ 每日 100/199.96 ⇒ 520 / 699.96 —— 分母不动、分子变小。
  // 先做一次「未消耗」读数，把水位与当天首见额度种进桩（模拟昨天查过一次）。
  one([
    { name: '充值积分', unit: 'credit', remaining: 500, total: 500, used: 0, totalKnown: false, active: true },
    { name: '每日积分', unit: 'credit', remaining: 199.96, total: 199.96, used: 0, totalKnown: false, active: true },
  ], 'baizhi', 'sum4')
  const uBzSum4 = one([
    { name: '充值积分', unit: 'credit', remaining: 420, total: 420, used: 0, totalKnown: false, active: true },
    { name: '每日积分', unit: 'credit', remaining: 100, total: 100, used: 0, totalKnown: false, active: true },
  ], 'baizhi', 'sum4')
  ok(String(uBzSum4.balance ?? '') === '520 / 699.96 credit',
    `消耗后合计行应为 520 / 699.96 credit（分母来自水位与首见额度），实际 ${JSON.stringify(uBzSum4.balance)}`)

  // 只要有一条窗口没分母 ⇒ 合计行不加分母（拿部分分母拼总和就是编数字）。
  // 这里用「赠送积分」（非白名单包名、上游只说余额）当那条没分母的窗口。
  const uBzSum2 = one([
    { name: '充值积分', unit: 'credit', remaining: 500, total: 500, used: 0, totalKnown: false, active: true },
    { name: '赠送积分', unit: 'credit', remaining: 30, total: 30, used: 0, totalKnown: false, active: true },
  ], 'baizhi', 'sum2')
  ok(!String(uBzSum2.balance ?? '').includes('/'),
    `有一条窗口没分母时合计行不加 /，实际 ${JSON.stringify(uBzSum2.balance)}`)

  // aside 的包（冻结/过期作废）不进分子分母：只剩它时不加 /。
  const uBzSum3 = one([
    { name: '冻结积分', unit: 'credit', remaining: 10, total: 10, used: 0, active: false },
  ], 'baizhi', 'sum3')
  ok(!String(uBzSum3.balance ?? '').includes('/'),
    `只剩 aside 包时合计行不加 /，实际 ${JSON.stringify(uBzSum3.balance)}`)

  // Cline 账户余额 / ModelScope 魔粒 / Raccoon 奖励积分：无周期、used=0、total==remaining
  const uCl = one([{ name: 'Cline 账户余额', unit: 'USD', remaining: 5, total: 5, used: 0, active: true }])
  ok(uCl.windows[0]?.balance === 5, `Cline 账户余额（无周期、恰好没用过）应判钱包（实际 ${JSON.stringify(uCl.windows[0]?.balance)}）`)

  // 反例：codearts 赠送积分包 —— cycleEndTime 为空但 used=4.48，是真配额，必须仍画进度条
  const uCa = one([{ name: '赠送积分包', unit: 'credit', remaining: 17095.52, total: 17100, used: 4.48, active: true }])
  const ca = uCa.windows[0]
  ok(ca && ca.limit === 17100 && ca.amount === 4.48,
    `codearts 赠送积分包（无周期但有消耗）必须仍是配额且 amount=已用，实际 limit=${JSON.stringify(ca?.limit)} amount=${JSON.stringify(ca?.amount)}`)
  ok(ca && Math.abs(ca.used - 0.03) < 0.01, `17100 里只用了 4.48 ⇒ 已用约 0.03%，实际 ${JSON.stringify(ca?.used)}`)

  // 反例：有周期的配额（WorkBuddy Free Plan）即便 total==remaining、used=0 也必须画进度条
  const uWb = one([{ name: 'Free Plan', unit: 'credits', remaining: 100, total: 100, used: 0, active: true,
    cycleStartTime: '2026-11-01 00:00:00', cycleEndTime: futureCycleEnd() }])
  ok(uWb.windows[0]?.limit === 100 && uWb.windows[0]?.balance === undefined,
    `有周期的 Free Plan（未使用）必须仍是配额，实际 limit=${JSON.stringify(uWb.windows[0]?.limit)}`)

  // 每日积分桶：分母 = **当天首见额度**（用户 2026-11-09 定的口径）。
  // 百智云每日发放额不固定：实测有的账号 100、有的账号 200（上游
  // `temporary_credit_cents: 19996`）。而 baizhi-credits 里
  // `dailyTotal = max(100, temporary)` ⇒ 200 的账号分母==余额 ⇒ 永远 100%。
  // 首次读到 199.96 时就以它为分母；后续消耗才算得出百分比。
  // ⚠️ totalKnown:false 是关键：百智云发放额超过写死的 100 时，vendor 的
  // `buildBaizhiBalance` 会标 totalKnown:false（dailyExcess 分支）—— 只有这种
  // 「上游没给可信总额」的情况才走自采基线。给了真总额的每日桶（MonkeyCode
  // 的 10000000）必须直接用上游值，见本文件后面的回归断言。
  const uD1 = one([{ name: '每日积分', unit: 'credit', remaining: 199.96, total: 199.96, used: 0, totalKnown: false, active: true }])
  ok(uD1.windows[0]?.limit === 199.96 && uD1.windows[0]?.amount === 0,
    `每日积分首见 199.96 ⇒ 分母取 199.96 且已用 amount=0，实际 limit=${JSON.stringify(uD1.windows[0]?.limit)} amount=${JSON.stringify(uD1.windows[0]?.amount)}`)

  // 同一账号第二次读数：余额降到 150、上游 total 仍给 199.96 ⇒ 分母**必须还是 199.96**
  // 且已用 = (199.96-150)/199.96 ≈ 24.98%，不能变成「150/150 剩余 100%」。
  const uD2 = fn3.toMagpieUsage({
    provider: 'x', accountId: 'a', nickname: 'n',
    balance: { total: 0, packages: [{ name: '每日积分', unit: 'credit', remaining: 150, total: 150, used: 0, totalKnown: false, active: true }] },
  }, 'x')
  ok(uD2.windows[0]?.limit === 199.96,
    `同账号第二次读数分母应保持首见值 199.96，实际 ${JSON.stringify(uD2.windows[0]?.limit)}`)
  ok(Math.abs((uD2.windows[0]?.used ?? -1) - 24.98) < 0.05,
    `已用应约为 24.98%（(199.96-150)/199.96），实际 ${JSON.stringify(uD2.windows[0]?.used)}%`)

  // 当天中途补发（余额超过首见值）⇒ 基线抬高，避免「已用为负」
  const uD3 = fn3.toMagpieUsage({
    provider: 'x', accountId: 'a', nickname: 'n',
    balance: { total: 0, packages: [{ name: '每日积分', unit: 'credit', remaining: 260, total: 260, used: 0, totalKnown: false, active: true }] },
  }, 'x')
  ok(uD3.windows[0]?.limit === 260 && uD3.windows[0]?.used === 0,
    `余额涨到 260 ⇒ 基线抬到 260 且已用 0，实际 limit=${JSON.stringify(uD3.windows[0]?.limit)} used=${JSON.stringify(uD3.windows[0]?.used)}`)

  // 不同账号各有各的发放额：另一个账号首见 99.48 ⇒ 分母 99.48（不串号）
  const uD4 = fn3.toMagpieUsage({
    provider: 'x', accountId: 'other', nickname: 'n',
    balance: { total: 0, packages: [{ name: '每日积分', unit: 'credit', remaining: 99.48, total: 100, used: 0.52, totalKnown: false, active: true }] },
  }, 'x')
  ok(uD4.windows[0]?.limit === 99.48,
    `另一个账号首见 99.48 ⇒ 分母 99.48（基线按账号隔离），实际 ${JSON.stringify(uD4.windows[0]?.limit)}`)
}

// 回归：有真实总额的每日桶**不能**被自采基线覆盖；负余额要保留且不画进度条。
//
// 用户 2026-11-09 报「这都变成负数了，还不如之前的」—— 两处都是我先引入的：
//  ① 第一版对**所有**每日桶采基线 ⇒ MonkeyCode「每日额度」（真总额 10000000、
//     已用 439414）被写成基线 9560586（当时残值）⇒ `9560586 / 9560586 · 剩余 0%`，
//     比修复前的 `9560586 / 10000000 · 剩余 4%` 更糟。
//  ② 过滤 `total>0 || remaining>0` 把 MonkeyCode 欠费账号的
//     `积分余额 total=-10.402` **整条丢掉** ⇒ 卡片上毫无欠费痕迹。
{
  console.log('')
  const fs4 = await import('node:fs')
  const src4 = fs4.readFileSync(new URL('../src/plugin.mjs', import.meta.url), 'utf8').replace(/\r\n/g, String.fromCharCode(10))
  const f4 = src4.indexOf('function writeCache(')
  const fn4 = new Function(
    'NAMES', 'humanizeUsageError', 'isDailyPool', 'dailyTotalOf',
    'isWalletWindowPool', 'walletPeakOf', 'WALLET_WINDOW_POOLS',
    src4.slice(src4.indexOf('function groupName('), f4) + String.fromCharCode(10) + 'return { toMagpieUsage }',
  )(
    { monkeycode: 'MonkeyCode' },
    (x) => String(x),
    (name) => ['每日积分', '每日赠送', '每日额度', '每日签到奖励'].includes(String(name ?? '').trim()),
    (() => {
      const base = new Map()
      return (key, remaining) => {
        if (!base.has(key) || remaining > base.get(key)) base.set(key, remaining)
        return base.get(key)
      }
    })(),
    // 白名单判定桩：与 src 的 isWalletWindowPool 同表（百智云「充值积分」）。
    (p, name) => ({ baizhi: ['充值积分'] }[String(p ?? '')] ?? []).includes(String(name ?? '').trim()),
    // 水位桩：与 src 的 walletPeakOf 同语义 —— 只抬不降。
    (() => {
      const base = new Map()
      return (key, remaining) => {
        if (!base.has(key) || remaining > base.get(key)) base.set(key, remaining)
        return base.get(key)
      }
    })(),
    { baizhi: ['充值积分'] },
  )

  // ① MonkeyCode 正常账号：每日额度有真总额 ⇒ 必须直接用 10000000
  const mc = fn4.toMagpieUsage({
    provider: 'monkeycode', accountId: 'mc1', nickname: 'n',
    balance: { total: 146.341, packages: [
      { name: '积分余额', unit: 'credit', remaining: 146.341, total: 146.341, used: 0, totalKnown: false, active: true },
      { name: '每日额度', unit: 'token', remaining: 9560586, total: 10000000, used: 439414, active: true },
    ] },
  }, 'monkeycode')
  const day = mc.windows.find((w) => String(w.name).startsWith('每日额度'))
  ok(day && day.limit === 10000000,
    `有真总额的每日额度必须用上游 10000000 当分母（不能被首见残值 9560586 覆盖），实际 ${JSON.stringify(day?.limit)}`)
  ok(day && day.amount === 439414 && Math.abs(day.used - 4.39) < 0.05,
    `amount 应为已用 439414 / 10000000 · 已用约 4.39%，实际 amount=${JSON.stringify(day?.amount)} used=${JSON.stringify(day?.used)}`)

  // ② MonkeyCode 欠费账号：负数包必须保留，且用 display 文本窗口（不写 text/limit/used/balance）
  const od = fn4.toMagpieUsage({
    provider: 'monkeycode', accountId: 'mc2', nickname: 'n',
    balance: { total: -10.402, packages: [
      { name: '积分余额', unit: 'credit', remaining: -10.402, total: -10.402, used: 0, totalKnown: false, active: true },
      { name: '每日额度', unit: 'token', remaining: 0, total: 10000000, used: 10000000, active: true },
    ] },
  }, 'monkeycode')
  const owed = od.windows.find((w) => String(w.name).startsWith('积分余额'))
  ok(owed !== undefined, '欠费账号的负数「积分余额」不能被过滤掉（否则卡片毫无欠费痕迹）')
  ok(owed && typeof owed.display === 'string' && owed.display.includes('欠费') && owed.text === undefined,
    `负数包应给 display「已欠费 …」且不设 text，实际 ${JSON.stringify(owed)}`)
  ok(owed && owed.limit === undefined && owed.used === undefined && owed.balance === undefined,
    `负数包不得带 limit/used/balance（负值会让百分比失控），实际 limit=${JSON.stringify(owed?.limit)} used=${JSON.stringify(owed?.used)} balance=${JSON.stringify(owed?.balance)}`)
  // 汇总 balance 行不铺负数（否则整家渠道看起来像坏了）
  ok(od.balance === undefined,
    `合计为负时不写 balance 行（交给各包自己报），实际 ${JSON.stringify(od.balance)}`)

  // ③ 恰为 0/0 的空包仍必须被丢掉（astudio 的「会员积分」实测形状）
  const empty = fn4.toMagpieUsage({
    provider: 'astudio', accountId: 'a', nickname: 'n',
    balance: { total: 7200, packages: [
      { name: '会员积分', unit: 'credit', remaining: 0, total: 0, used: 0, active: true },
      { name: '赠送积分', unit: 'credit', remaining: 7200, total: 7200, used: 0, active: true,
        cycleStartTime: '2026-11-01 00:00:00', cycleEndTime: futureCycleEnd() },
    ] },
  }, 'astudio')
  ok(empty.windows.length === 1 && !empty.windows.some((w) => String(w.name).includes('会员积分')),
    `0/0 空包仍必须丢弃（否则画出「0/0、可用 100%」），实际 ${JSON.stringify(empty.windows.map((w) => w.name))}`)
}

// MonkeyCode「近 30 天收入之和为总窗口」（用户 2026-11-09 口径）。
//
// 上游没有积分包概念：`/wallet/credits` 等包接口全 404，流水
// `inout_type/kind/amount/amount_balance/amount_daily/remark/created_at`
// 不含任何到期时间；`/wallet` 只给标量 balance（单位千分之一积分，可为负）。
// 账目实测吻合：4 个负余额账号的 balance 与「30 天收入 − 30 天支出」逐位相等。
//
// 这里测**纯函数部分**（不联网）：把 withRollingIncomeWindow 的改写逻辑抽出来
// 求值，覆盖「负余额按 0」「分母=30天收入」「拿不到收入不改写」三条。
{
  console.log('')
  const fs5 = await import('node:fs')
  const src5 = fs5.readFileSync(new URL('../src/plugin.mjs', import.meta.url), 'utf8').replace(/\r\n/g, String.fromCharCode(10))

  // 从源码里截 withRollingIncomeWindow（它依赖 fmtNum，一并带上）
  const iFn = src5.indexOf('async function withRollingIncomeWindow(')
  ok(iFn > 0, '从 src/plugin.mjs 截到 withRollingIncomeWindow')
  if (iFn > 0) {
    const endFn = src5.indexOf('\n}\n', iFn)
    const body = src5.slice(iFn, endFn + 3)
    const iFmt = src5.indexOf('function fmtNum(')
    const endFmt = src5.indexOf('\n}\n', iFmt)
    const fmtBody = src5.slice(iFmt, endFmt + 3)
    // 桩：credentialOfAccount 返回假凭据，monkeycodeIncome30d 返回指定收入
    const make = (income) => new Function('fmtNum', 'MONKEYCODE_WINDOW_TTL_MS', 'monkeycodeWindowCache',
      'credentialOfAccount', 'monkeycodeIncome30d',
      fmtBody + String.fromCharCode(10) + body + String.fromCharCode(10) + 'return { withRollingIncomeWindow }',
    )(
      (n) => (Number.isInteger(n) ? String(n) : Number(n).toFixed(2)),
      60_000,
      new Map(),
      async () => ({ session_cookie: 'x' }),
      async () => income,
    ).withRollingIncomeWindow

    const mkBase = (unit, balance, display, aside = false) => ({
      plan: 'MonkeyCode',
      windows: [
        { name: '积分余额', unit, ...(balance === undefined ? {} : { balance }), ...(display === undefined ? {} : { display }), ...(aside ? { aside: true } : {}) },
        { name: '每日额度', unit: 'token', used: 4.39, display: '9.56M / 10M token', amount: 439414, limit: 10000000 },
      ],
    })

    // ① 负余额 ⇒ 剩余按 0，已用 amount=700，分母 700
    const r1 = await make(700_000)(mkBase('credit', -16.616), 'monkeycode', {}, 'acc1', () => {})
    const w1 = r1.windows.find((w) => w.name === '积分余额')
    ok(w1 && w1.amount === 700, `负余额已用 amount 应为 700，实际 ${JSON.stringify(w1?.amount)}`)
    ok(w1 && w1.limit === 700, `分母应为 30 天收入 700，实际 ${JSON.stringify(w1?.limit)}`)
    ok(w1 && w1.used === 100, `负余额 ⇒ 已用 100%，实际 ${JSON.stringify(w1?.used)}`)
    ok(w1 && w1.display === '0.00 / 700.00 credit', `展示串应含 0 / 700，实际 ${JSON.stringify(w1?.display)}`)

    // ② 正余额 ⇒ 正常算已用与百分比，并保留 aside 与 30 天 span
    const r2 = await make(700_000)(mkBase('credit', 146.341, undefined, true), 'monkeycode', {}, 'acc2', () => {})
    const w2 = r2.windows.find((w) => w.name === '积分余额')
    ok(w2 && Math.abs(w2.amount - 553.66) < 0.01 && w2.limit === 700, `正余额已用应给 553.66/700，实际 ${JSON.stringify(w2?.amount)}/${JSON.stringify(w2?.limit)}`)
    ok(w2 && Math.abs(w2.used - 79.09) < 0.05, `剩余 146.341/700 ⇒ 已用约 79.09%，实际 ${JSON.stringify(w2?.used)}%`)
    ok(w2 && w2.aside === true && w2.span === 30 * 86400, `应保留 aside=true 并设置 30 天 span，实际 aside=${w2?.aside} span=${w2?.span}`)

    // ③ 每日额度（token）不能被改写 —— 它有上游真总额
    const dayW = r2.windows.find((w) => w.name === '每日额度')
    ok(dayW && dayW.limit === 10000000, `每日额度必须保持上游总额 10000000，实际 ${JSON.stringify(dayW?.limit)}`)

    // ④ 拿不到收入 ⇒ 原样返回（退回钱包语义，不编分母）
    const base4 = mkBase('credit', -16.616)
    const r4 = await make(undefined)(base4, 'monkeycode', {}, 'acc4', () => {})
    ok(r4 === base4, '拿不到 30 天收入时必须原样返回 base（不编造分母）')

    // ⑤ 收入为 0 ⇒ 同样不改写（除以 0 会出 Infinity）
    const r5 = await make(0)(base4, 'monkeycode', {}, 'acc5', () => {})
    ok(r5 === base4, '收入为 0 时也不改写（避免除零）')

    // ⑥ display 形态（负数走纯文本 display 窗口时的兜底解析）
    const r6 = await make(700_000)(mkBase('credit', undefined, '已欠费 16.6 credit'), 'monkeycode', {}, 'acc6', () => {})
    const w6 = r6.windows.find((w) => w.name === '积分余额')
    ok(w6 && w6.amount === 700 && w6.used === 100, `display 形态的负数也应按 0 剩余解析（已用 700 / 100%），实际 ${JSON.stringify(w6)}`)
  }
}

// ── 8. yetone/magpie 路由引擎兼容与全渠道真机形态仿真 ──────────────────
//
// 精确复现 yetone/magpie (internal/provider/routing.go + internal/routes/strategies.go)
// 的 Allowance / CapUsed / Renewal / Pace / Lapsing / Smart / LeastUsed / FreeExpiring，
// 验证 32 家供应商各类真实余额结构在 magpie 中的分层与排序完全符合预期。
{
  console.log('')
  const fs6 = await import('node:fs')
  const src6 = fs6.readFileSync(new URL('../src/plugin.mjs', import.meta.url), 'utf8').replace(/\r\n/g, String.fromCharCode(10))
  const f6 = src6.indexOf('function writeCache(')
  const dailyStub = new Map()
  const peakStub = new Map()
  const { toMagpieUsage } = new Function(
    'NAMES', 'humanizeUsageError', 'isDailyPool', 'dailyTotalOf',
    'isWalletWindowPool', 'walletPeakOf', 'WALLET_WINDOW_POOLS',
    src6.slice(src6.indexOf('function groupName('), f6) + String.fromCharCode(10) + 'return { toMagpieUsage }',
  )(
    {
      trae: 'TRAE (字节)', lobsterai: 'LobsterAI (有道)', codearts: 'CodeArts (华为云)',
      qoder: 'Qoder (国际版)', qodercn: 'Qoder (中国版)', marvis: '腾讯 Marvis',
      baizhi: '百智云 (Baizhi)', loomy: 'Loomy (讯飞)', buddy: 'CodeBuddy (腾讯)',
      workbuddy: 'WorkBuddy (国际版)', officeace: 'OfficeAce (果办)', astudio: 'AStudio (讯飞)',
      autoclaw: 'AutoClaw (智谱)', monkeycode: 'MonkeyCode', zcode: 'ZCode (智谱)',
      gemini: 'Gemini Code Assist (谷歌)', cline: 'Cline (开源)',
    },
    (x) => String(x),
    (name) => ['每日积分', '每日赠送', '每日额度', '每日签到奖励', '每日签到有礼'].includes(String(name ?? '').trim()),
    (key, rem) => {
      if (!dailyStub.has(key) || rem > dailyStub.get(key)) dailyStub.set(key, rem)
      return dailyStub.get(key)
    },
    (p, name) => ({ baizhi: ['充值积分'] }[String(p ?? '')] ?? []).includes(String(name ?? '').trim()),
    (key, rem) => {
      if (!peakStub.has(key) || rem > peakStub.get(key)) peakStub.set(key, rem)
      return peakStub.get(key)
    },
    { baizhi: ['充值积分'] },
  )

  const BUDGET_SPAN_H = 24
  const WEEK_HOURS = 7 * 24
  const HOUR_MS = 3600_000
  const DAY_MS = 86400_000
  const truncHour = (ms) => Math.floor(ms / HOUR_MS) * HOUR_MS

  // 按 magpie Go internal/provider/routing.go 构建 Seat
  function toMagpieSeat(key, provId, usage, nowMs) {
    const rawWs = Array.isArray(usage?.windows) ? usage.windows : []
    const limits = []
    for (const x of rawWs) {
      let used = x.used == null ? undefined : Math.max(0, Number(x.used) || 0)
      const limit = Number(x.limit) || 0
      const amount = Number(x.amount) || 0
      if (used === undefined && limit > 0 && amount > 0 && x.balance == null) {
        used = (amount / limit) * 100
      }
      const hasBal = typeof x.balance === 'number' && Number.isFinite(x.balance)
      const isText = (!x.aside && used === undefined && !hasBal) ||
        (x.aside && x.display !== '' && (used === undefined || used === 0) && amount === 0 && limit === 0 && !hasBal)
      if (x.aside || isText) continue
      const u = used ?? 0
      const l = {
        name: x.name || '',
        used: hasBal && x.balance <= 0 ? Math.max(u, 100) : u,
        spanH: (Number(x.span) || 0) / 3600,
        resets: Number(x.resetsAt) || 0,
        runsOut: Number(x.runsOutAt) || 0,
        runsOutLeft: Number(x.runsOut) || 0,
        amount,
        of: limit,
        unit: x.unit || '',
        credits: !!x.credits,
        balance: hasBal ? x.balance : undefined,
      }
      limits.push(l)
    }
    if (limits.length === 0) {
      return { key, known: false, used: 0, weekLow: false, soon: [], lapse: 0, lapsing: 0, pace: 100 / WEEK_HOURS, credits: false, trial: false, left: undefined, leftIn: '', freePlan: /free|trial|免费|试用/i.test(usage?.plan || '') }
    }
    let forUsed = 0
    for (const l of limits) {
      let u = l.used
      if (l.resets > 0 && l.resets <= nowMs) u = 0
      forUsed = Math.max(forUsed, u)
    }
    let capUsed = 0
    for (const l of limits) {
      if (l.spanH >= BUDGET_SPAN_H) continue
      if (l.resets > 0 && l.resets <= nowMs) continue
      capUsed = Math.max(capUsed, l.used)
    }
    const renewLs = limits.map((l) => {
      let r = l.resets
      if (!(r > nowMs)) r = l.spanH > 0 ? nowMs + l.spanH * HOUR_MS : 0
      if (l.runsOut > nowMs && (r === 0 || l.runsOut < r)) r = l.runsOut
      return { spanH: l.spanH, resets: r }
    }).sort((a, b) => (a.spanH !== b.spanH ? b.spanH - a.spanH : b.resets - a.resets))
    const soon = renewLs.map((x) => x.resets)

    let lapse = 0
    for (const l of limits) {
      if (l.runsOut > nowMs && (lapse === 0 || l.runsOut < lapse)) lapse = l.runsOut
    }
    let lapsing = 0
    for (const l of limits) {
      if (l.runsOut > nowMs && l.runsOutLeft > 0 && l.of > 0 && (l.runsOut - nowMs) < WEEK_HOURS * HOUR_MS) {
        const u = Math.min(100, Math.max(0, l.used))
        lapsing = Math.max(lapsing, Math.min((100 * l.runsOutLeft) / l.of, 100 - u))
      }
    }

    let any = false
    let pace = 0
    let short = false
    let shortPace = 0
    let usedShort = 0
    for (const l of limits) {
      let u = Math.min(100, Math.max(0, l.used))
      if (l.resets > 0 && l.resets <= nowMs) u = 0
      if (l.spanH !== 0 && l.spanH < BUDGET_SPAN_H) {
        usedShort = Math.max(usedShort, u)
        const untilH = l.resets > nowMs ? (l.resets - nowMs) / HOUR_MS : l.spanH
        const p = (100 - u) / Math.max(untilH, 1)
        if (!short || p < shortPace) { shortPace = p; short = true }
        continue
      }
      let untilH = l.spanH === 0 ? WEEK_HOURS : l.spanH
      if (l.resets > nowMs) untilH = (l.resets - nowMs) / HOUR_MS
      let p = (100 - u) / Math.max(untilH, 1)
      const endsMs = nowMs + untilH * HOUR_MS
      if (l.runsOut > nowMs && l.runsOut < endsMs) {
        const share = l.runsOutLeft > 0 && l.of > 0 ? Math.min(100, (100 * l.runsOutLeft) / l.of) : 100 - u
        const q = share / Math.max((l.runsOut - nowMs) / HOUR_MS, 1)
        if (q > p) p = q
      }
      if (!any || p < pace) { pace = p; any = true }
    }
    if (!any) pace = short ? shortPace : (100 - usedShort) / WEEK_HOURS

    let leftBal
    let leftUnit = ''
    let hasLeft = false
    for (const l of limits) {
      if (l.balance === undefined) continue
      if (!hasLeft || l.balance < leftBal) { leftBal = l.balance; leftUnit = l.unit; hasLeft = true }
    }
    const onCredits = limits.some((l) => l.credits)
    return {
      key,
      known: true,
      used: forUsed,
      weekLow: forUsed >= 90 && forUsed < 100 && capUsed < 90,
      soon,
      lapse,
      lapsing,
      pace,
      credits: onCredits,
      trial: onCredits,
      left: hasLeft ? leftBal : undefined,
      leftIn: hasLeft ? `${provId}\u0000${leftUnit}` : '',
      freePlan: true,
    }
  }

  function seatTier(s) {
    if (s.trial && s.known && s.used >= 100) return 0
    if (s.used >= 100) return 2
    if (s.used >= 90) return s.weekLow ? 0 : 1
    return 0
  }

  function rankSmart(seats) {
    return [...seats].sort((a, b) => {
      const ta = seatTier(a), tb = seatTier(b)
      if (ta !== tb) return ta - tb
      if (ta === 2) return a.used - b.used
      if (ta === 1) return a.used - b.used
      const len = Math.max(a.soon.length, b.soon.length)
      for (let k = 0; k < len; k++) {
        const x = k < a.soon.length && a.soon[k] > 0 ? truncHour(a.soon[k]) : 0
        const y = k < b.soon.length && b.soon[k] > 0 ? truncHour(b.soon[k]) : 0
        if (x === y) continue
        if (x === 0 || y === 0) return y === 0 ? -1 : 1
        return x - y
      }
      const lx = a.lapse > 0 ? truncHour(a.lapse) : 0
      const ly = b.lapse > 0 ? truncHour(b.lapse) : 0
      if (lx !== ly) {
        if (lx === 0 || ly === 0) return ly === 0 ? -1 : 1
        return lx - ly
      }
      if (a.leftIn && a.leftIn === b.leftIn && a.left !== b.left) return b.left - a.left
      return 0
    })
  }

  function rankPace(seats) {
    const byPace = seats.filter((s) => seatTier(s) === 0).sort((a, b) => b.pace - a.pace)
    const band = new Map()
    let top = 0
    let bIdx = 0
    for (let k = 0; k < byPace.length; k++) {
      const p = byPace[k].pace
      if (k === 0 || p < 0.9 * top) {
        top = p
        if (k > 0) bIdx++
      }
      band.set(byPace[k].key, bIdx)
    }
    return [...seats].sort((a, b) => {
      const ta = seatTier(a), tb = seatTier(b)
      if (ta !== tb) return ta - tb
      if (ta > 0) return a.used - b.used
      const ba = band.get(a.key) ?? 0
      const bb = band.get(b.key) ?? 0
      if (ba !== bb) return ba - bb
      if (a.leftIn && a.leftIn === b.leftIn && a.left !== b.left) return b.left - a.left
      return 0
    })
  }

  const now = Date.now()
  const H = 3600_000
  const D = 86400_000

  // 8.1 TRAE 3 账号真实形态：有 0/100 历史耗尽包，最快可用包分别在 1h / 58h / 96h 到期
  {
    const mkTrae = (id, packs) => toMagpieUsage({ provider: 'trae', accountId: id, nickname: id, balance: { total: packs.reduce((s, p) => s + p.remaining, 0), packages: packs } }, 'trae')
    const u1 = mkTrae('t1', [
      { name: '签到奖励', unit: 'credits', remaining: 100, total: 100, used: 0, active: true, deductionEndTime: now + 1 * H },
      { name: '每月登录赠送', unit: 'credits', remaining: 500, total: 500, used: 0, active: true, deductionEndTime: now + 72 * H },
      ...Array.from({ length: 10 }, (_, i) => ({ name: '签到奖励', unit: 'credits', remaining: 100, total: 100, used: 0, active: true, deductionEndTime: now + (i + 5) * D })),
    ])
    const u2 = mkTrae('t2', [
      { name: '签到奖励', unit: 'credits', remaining: 0, total: 100, used: 100, active: true, deductionEndTime: now + 1 * H },
      { name: '签到奖励', unit: 'credits', remaining: 86.08, total: 100, used: 13.92, active: true, deductionEndTime: now + 58 * H },
      { name: '每月登录赠送', unit: 'credits', remaining: 500, total: 500, used: 0, active: true, deductionEndTime: now + 96 * H },
    ])
    const u3 = mkTrae('t3', [
      { name: '每月登录赠送', unit: 'credits', remaining: 500, total: 500, used: 0, active: true, deductionEndTime: now + 96 * H },
      { name: '签到奖励', unit: 'credits', remaining: 100, total: 100, used: 0, active: true, deductionEndTime: now + 11 * D },
    ])
    for (const [tag, u] of [['t1', u1], ['t2', u2], ['t3', u3]]) {
      ok(u.windows.length === 2 && !u.windows[0].aside && u.windows[1].aside === true && String(u.windows[1].name).startsWith('总积分'),
        `8.1 ${tag} 多包应收敛为 2 窗（1 主窗 + 1 aside 总积分），实际 ${JSON.stringify(u.windows)}`)
    }
    const s1 = toMagpieSeat('trae-1h', 'jet-hub-trae', u1, now)
    const s2 = toMagpieSeat('trae-58h-used', 'jet-hub-trae', u2, now)
    const s3 = toMagpieSeat('trae-96h', 'jet-hub-trae', u3, now)
    ok(s1.credits && s2.credits && s3.credits, '8.1 TRAE 多包应带 credits=true')
    const paced = rankPace([s3, s2, s1]).map((s) => s.key)
    const smart = rankSmart([s3, s2, s1]).map((s) => s.key)
    ok(paced.join(',') === 'trae-1h,trae-58h-used,trae-96h', `8.1 TRAE Pace 应按最近有余量包排序，实际 ${paced}`)
    ok(smart.join(',') === 'trae-1h,trae-58h-used,trae-96h', `8.1 TRAE Smart 应按最近有余量包排序，实际 ${smart}`)

    // 单批耗尽 95%（WeekLow）时不得被压后，也不得因耗尽被踢
    const uLow = mkTrae('tlow', [
      { name: '签到奖励', unit: 'credits', remaining: 5, total: 100, used: 95, active: true, deductionEndTime: now + 2 * H },
      { name: '每月登录赠送', unit: 'credits', remaining: 500, total: 500, used: 0, active: true, deductionEndTime: now + 72 * H },
    ])
    const sLow = toMagpieSeat('trae-low', 'jet-hub-trae', uLow, now)
    ok(sLow.weekLow === true && seatTier(sLow) === 0, `8.1 TRAE 95% 临期批应 WeekLow=true 且 tier=0，实际 ${JSON.stringify(sLow)}`)
  }

  // 8.2 跨渠道路由组 (TRAE 1h > LobsterAI 12.5h > CodeArts 21d > QoderCN 未知)
  {
    const sTrae = toMagpieSeat('trae', 'jet-hub-trae', toMagpieUsage({
      provider: 'trae', accountId: 'a', nickname: 'a',
      balance: { total: 4100, packages: [
        { name: '签到奖励', unit: 'credits', remaining: 100, total: 100, used: 0, active: true, deductionEndTime: now + 1 * H },
        { name: '新用户福利', unit: 'credits', remaining: 4000, total: 4000, used: 0, active: true, deductionEndTime: now + 11 * D },
      ] },
    }, 'trae'), now)
    const uLob = toMagpieUsage({
      provider: 'lobsterai', accountId: 'b', nickname: 'b',
      balance: { total: 3300, packages: [
        { name: '每日登录奖励', unit: 'credit', remaining: 100, total: 100, used: 0, active: true, deductionEndTime: now + 12.5 * H },
        ...Array.from({ length: 29 }, (_, i) => ({ name: '每日登录奖励', unit: 'credit', remaining: 100, total: 100, used: 0, active: true, deductionEndTime: now + (i + 2) * D })),
        { name: '邀请奖励', unit: 'credit', remaining: 300, total: 300, used: 0, active: true, deductionEndTime: now + 10 * D },
      ] },
    }, 'lobsterai')
    ok(uLob.windows.length === 2 && !uLob.windows[0].aside && uLob.windows[1].aside === true && String(uLob.windows[1].name).startsWith('总积分 ×31'),
      `8.2 LobsterAI 应收敛为 2 窗，实际 ${JSON.stringify(uLob.windows)}`)
    const sLob = toMagpieSeat('lobsterai', 'jet-hub-lobsterai', uLob, now)
    const sCa21d = toMagpieSeat('codearts', 'jet-hub-codearts', toMagpieUsage({
      provider: 'codearts', accountId: 'c-21d', nickname: 'c-21d',
      balance: { total: 17000, packages: [
        { name: '基础积分包', unit: 'credit', remaining: 2000, total: 2000, used: 0, active: true, deductionEndTime: now + 21 * D },
        { name: '赠送积分包', unit: 'credit', remaining: 15000, total: 15000, used: 0, active: true },
      ] },
    }, 'codearts'), now)
    const uCa2 = toMagpieUsage({
      provider: 'codearts', accountId: 'c', nickname: 'c',
      balance: { total: 17150, expiringTotal: 150, packages: [
        { name: '基础积分包', unit: 'credit', remaining: 2000, total: 2000, used: 0, active: true, deductionEndTime: now + 21 * D },
        { name: '赠送积分包', unit: 'credit', remaining: 15150, total: 15150, used: 0, active: true, expiringRemaining: 150 },
      ] },
    }, 'codearts')
    ok(
      uCa2.windows.length === 3 &&
        uCa2.windows[0]?.name === '每日积分' &&
        uCa2.windows[0]?.display === '150 / 150 credit' &&
        uCa2.windows[0]?.credits === true &&
        uCa2.windows[0]?.span === 86400 &&
        uCa2.windows[1]?.aside === true &&
        String(uCa2.windows[1]?.name).startsWith('基础积分包') &&
        uCa2.windows[2]?.aside === true &&
        uCa2.windows[2]?.name === '赠送积分包' &&
        uCa2.windows[2]?.balance === 15000 &&
        !uCa2.windows.some((w) => String(w.name).includes('即将到期')),
      `8.2 CodeArts 应把 150 临期额度拆为每日积分主窗、基础+赠送压 aside，实际 ${JSON.stringify(uCa2.windows)}`,
    )
    const sCaDaily = toMagpieSeat('codearts-daily', 'jet-hub-codearts', uCa2, now)
    const sQod = toMagpieSeat('qodercn', 'jet-hub-qodercn', toMagpieUsage({
      provider: 'qodercn', accountId: 'd', nickname: 'd',
      balance: { total: 2100, packages: [
        { name: '资源包', unit: 'credits', remaining: 2100, total: 2100, used: 0, active: true, expiryUnknown: true },
      ] },
    }, 'qodercn'), now)
    ok(sLob.pace > 7.5 && sQod.pace < 0.15, `8.2 LobsterAI 12.5h pace(${sLob.pace.toFixed(2)}) 应远大于 QoderCN(${sQod.pace.toFixed(3)})`)
    const gSmart = rankSmart([sQod, sCa21d, sLob, sTrae]).map((s) => s.key)
    const gPace = rankPace([sQod, sCa21d, sLob, sTrae]).map((s) => s.key)
    ok(gSmart.join(',') === 'trae,lobsterai,codearts,qodercn', `8.2 组内 Smart 顺序错误：${gSmart}`)
    ok(gPace.join(',') === 'trae,lobsterai,codearts,qodercn', `8.2 组内 Pace 顺序错误：${gPace}`)
    ok(rankSmart([sCa21d, sCaDaily])[0].key === 'codearts-daily', '8.2 带每日 150 临期的 CodeArts 在 Smart 下应优先于仅 21 天包')
    ok(rankPace([sCa21d, sCaDaily])[0].key === 'codearts-daily', '8.2 带每日 150 临期的 CodeArts 在 Pace 下应优先于仅 21 天包')
  }

  // 8.3 Marvis 每日 10M token + 受限态
  {
    const uMv = toMagpieUsage({
      provider: 'marvis', accountId: 'mv1', nickname: 'mv',
      balance: { total: 10_000_000, packages: [
        { name: '令牌用量', unit: 'token', remaining: 10_000_000, total: 10_000_000, used: 0, active: true, expiryUnknown: true },
      ] },
    }, 'marvis')
    ok(uMv.windows[0]?.span === 86400 && uMv.windows[0]?.resetsAt > now && uMv.windows[0]?.resetsAt <= now + D, `8.3 Marvis 应设每日 86400 span 与下次零点 resetsAt`)
    ok(uMv.until === undefined, `8.3 Marvis 不应用合成零点伪造顶层 until，实际 ${uMv.until}`)
    const sMv = toMagpieSeat('marvis', 'jet-hub-marvis', uMv, now)
    const sCa = toMagpieSeat('codearts', 'jet-hub-codearts', toMagpieUsage({
      provider: 'codearts', accountId: 'c2', nickname: 'c2',
      balance: { total: 500, packages: [{ name: '基础积分包', unit: 'credit', remaining: 500, total: 500, used: 0, active: true, deductionEndTime: now + 25 * D }] },
    }, 'codearts'), now)
    ok(rankSmart([sCa, sMv])[0].key === 'marvis', '8.3 每日重置 Marvis 在 Smart 下应优先于 25 天长期包')
    ok(rankPace([sCa, sMv])[0].key === 'marvis', '8.3 每日重置 Marvis 在 Pace 下应优先于 25 天长期包')

    const uMvOff = toMagpieUsage({
      provider: 'marvis', accountId: 'mv2', nickname: 'mv2',
      balance: { total: 0, packages: [
        { name: '令牌用量', unit: 'token', remaining: 10_000_000, total: 10_000_000, used: 0, active: false, expiryUnknown: true },
      ] },
    }, 'marvis')
    const sMvOff = toMagpieSeat('marvis-off', 'jet-hub-marvis', uMvOff, now)
    ok(seatTier(sMvOff) === 2, `8.3 受限 Marvis 应为 tier 2 (spent)，实际 tier=${seatTier(sMvOff)}`)
  }

  // 8.4 百智云三态（每日0+充值500 / 每日100+充值500 / 全0）
  {
    const uPermOnly = toMagpieUsage({
      provider: 'baizhi', accountId: 'bz1', nickname: 'bz1',
      balance: { total: 500, packages: [
        { name: '每日积分', unit: 'credit', remaining: 0, total: 100, totalKnown: false, used: 0, active: true },
        { name: '充值积分', unit: 'credit', remaining: 500, total: 500, totalKnown: false, used: 0, active: true },
      ] },
    }, 'baizhi')
    const sPerm = toMagpieSeat('bz-perm', 'jet-hub-baizhi', uPermOnly, now)
    ok(seatTier(sPerm) === 0, `8.4 百智每日 0 但充值 500 必须可路由 (tier=0)，实际 ${seatTier(sPerm)}`)
    ok(uPermOnly.windows.find((w) => w.name.startsWith('每日积分'))?.aside === true, '8.4 每日为 0 时必须标 aside=true')

    const uDailyOn = toMagpieUsage({
      provider: 'baizhi', accountId: 'bz2', nickname: 'bz2',
      balance: { total: 600, packages: [
        { name: '每日积分', unit: 'credit', remaining: 100, total: 100, totalKnown: true, used: 0, active: true },
        { name: '充值积分', unit: 'credit', remaining: 500, total: 500, totalKnown: false, used: 0, active: true },
      ] },
    }, 'baizhi')
    const sDaily = toMagpieSeat('bz-daily', 'jet-hub-baizhi', uDailyOn, now)
    ok(sDaily.credits === true && uDailyOn.windows[0]?.span === 86400 && uDailyOn.windows[0]?.resetsAt > now, '8.4 有每日积分且有充值备用时应设 credits=true 且 span=86400')
    ok(rankSmart([sPerm, sDaily])[0].key === 'bz-daily', '8.4 有每日积分账号应排在仅充值账号前 (Smart)')
    ok(rankPace([sPerm, sDaily])[0].key === 'bz-daily', '8.4 有每日积分账号应排在仅充值账号前 (Pace)')

    const uAllZero = toMagpieUsage({
      provider: 'baizhi', accountId: 'bz3', nickname: 'bz3',
      balance: { total: 0, packages: [
        { name: '每日积分', unit: 'credit', remaining: 0, total: 100, totalKnown: false, used: 0, active: true },
        { name: '充值积分', unit: 'credit', remaining: 0, total: 0, totalKnown: false, used: 0, active: true },
      ] },
    }, 'baizhi')
    ok(seatTier(toMagpieSeat('bz-0', 'jet-hub-baizhi', uAllZero, now)) === 2, '8.4 百智全 0 应为 tier 2 (spent)')
  }

  // 8.5 Loomy 每日+永久（无 cycleEnd 且 total===remaining 时仍采基线；每日为 0 时切永久大余额优先）
  {
    const uLm1 = toMagpieUsage({
      provider: 'loomy', accountId: 'lm1', nickname: 'lm1',
      balance: { total: 19985, packages: [
        { name: '永久积分', unit: '积分', remaining: 14985, total: 14985, used: 0, active: true },
        { name: '每日赠送', unit: '积分', remaining: 5000, total: 5000, used: 0, active: true },
      ] },
    }, 'loomy')
    const uLm1b = toMagpieUsage({
      provider: 'loomy', accountId: 'lm1', nickname: 'lm1',
      balance: { total: 17985, packages: [
        { name: '永久积分', unit: '积分', remaining: 14985, total: 14985, used: 0, active: true },
        { name: '每日赠送', unit: '积分', remaining: 3000, total: 3000, used: 0, active: true },
      ] },
    }, 'loomy')
    ok(uLm1b.windows[0]?.limit === 5000 && uLm1b.windows[0]?.amount === 2000 && uLm1b.windows[0]?.used === 40 && uLm1b.windows[0]?.credits === true,
      `8.5 Loomy 每日赠送应守住首见 5000 基线并算已用 40%，实际 ${JSON.stringify(uLm1b.windows[0])}`)
    const sLmA = toMagpieSeat('lm-big', 'jet-hub-loomy', toMagpieUsage({
      provider: 'loomy', accountId: 'lmA', nickname: 'lmA',
      balance: { total: 14985, packages: [
        { name: '永久积分', unit: '积分', remaining: 14985, total: 14985, used: 0, active: true },
        { name: '每日赠送', unit: '积分', remaining: 0, total: 0, used: 0, active: true },
      ] },
    }, 'loomy'), now)
    const sLmB = toMagpieSeat('lm-small', 'jet-hub-loomy', toMagpieUsage({
      provider: 'loomy', accountId: 'lmB', nickname: 'lmB',
      balance: { total: 4962, packages: [
        { name: '永久积分', unit: '积分', remaining: 4962, total: 4962, used: 0, active: true },
        { name: '每日赠送', unit: '积分', remaining: 0, total: 0, used: 0, active: true },
      ] },
    }, 'loomy'), now)
    ok(rankSmart([sLmB, sLmA])[0].key === 'lm-big' && rankPace([sLmB, sLmA])[0].key === 'lm-big',
      '8.5 Loomy 无每日额度时应按永久积分余量 14985 > 4962 排序')
  }

  // 8.6 WorkBuddy / Buddy 月周期 Free Plan vs 即将过期 Bonus Pack
  {
    const sBonusSoon = toMagpieSeat('wb-bonus-2d', 'jet-hub-workbuddy', toMagpieUsage({
      provider: 'workbuddy', accountId: 'wb1', nickname: 'wb1',
      balance: { total: 160, packages: [
        { name: 'Free Plan Subscription', unit: 'credits', remaining: 100, total: 100, used: 0, active: true, cycleStartTime: '2026-11-01 00:00:00', cycleEndTime: new Date(now + 3 * D).toISOString(), deductionEndTime: now + 3000 * D },
        { name: 'Bonus Pack', unit: 'credit', remaining: 0, total: 100, used: 100, active: false, deductionEndTime: now + 100 * D },
        { name: 'Bonus Pack', unit: 'credit', remaining: 30, total: 30, used: 0, active: true, deductionEndTime: now + 1.5 * D },
        { name: 'Bonus Pack', unit: 'credit', remaining: 30, total: 30, used: 0, active: true, deductionEndTime: now + 5 * D },
      ] },
    }, 'workbuddy'), now)
    const sFreeOnly = toMagpieSeat('wb-free-3d', 'jet-hub-workbuddy', toMagpieUsage({
      provider: 'workbuddy', accountId: 'wb2', nickname: 'wb2',
      balance: { total: 200, packages: [
        { name: 'Free Plan Subscription', unit: 'credits', remaining: 100, total: 100, used: 0, active: true, cycleStartTime: '2026-11-01 00:00:00', cycleEndTime: new Date(now + 3 * D).toISOString(), deductionEndTime: now + 3000 * D },
        { name: 'Bonus Pack', unit: 'credit', remaining: 100, total: 100, used: 0, active: true, deductionEndTime: now + 130 * D },
      ] },
    }, 'workbuddy'), now)
    ok(rankSmart([sFreeOnly, sBonusSoon])[0].key === 'wb-bonus-2d', '8.6 WorkBuddy 即将过期的 Bonus Pack 应优先于 3 天后重置的 Free Plan (Smart)')
    ok(rankPace([sFreeOnly, sBonusSoon])[0].key === 'wb-bonus-2d', '8.6 WorkBuddy 即将过期的 Bonus Pack 应优先于 3 天后重置的 Free Plan (Pace)')

    // 8.6b 顶层 until 不得被周期包的「订阅最终到期」哨兵污染。
    //
    // WorkBuddy/CodeBuddy 体验版把 `deductionEndTime` 恒定写成 2034-12-28：那是
    // 「订阅哪天彻底结束」，不是「这批额度何时作废」。拿它当顶层 until，卡片会
    // 报出 3000 天后的到期日（实测 `Until 2034-12-28`），比不报还误导。
    const uWbFreeOnly = toMagpieUsage({
      provider: 'workbuddy', accountId: 'wb2', nickname: 'wb2',
      balance: { total: 100, packages: [
        { name: 'Free Plan Subscription', unit: 'credits', remaining: 100, total: 100, used: 0, active: true, cycleStartTime: '2026-11-01 00:00:00', cycleEndTime: new Date(now + 3 * D).toISOString(), deductionEndTime: now + 3000 * D },
      ] },
    }, 'workbuddy')
    ok(uWbFreeOnly.until === undefined,
      `8.6b 只有周期重置包时不得报出 2034 哨兵到期日，实际 ${JSON.stringify(uWbFreeOnly.until)}`)
    ok(uWbFreeOnly.windows[0]?.resetsAt === now + 3 * D && uWbFreeOnly.windows[0]?.limit === 100,
      `8.6b 周期窗本身仍要按本月周期重置，实际 ${JSON.stringify(uWbFreeOnly.windows[0])}`)
  }

  // 8.7 OfficeAce：体验版 0/500 用光但每日签到有礼 50/50 时不得卡死，且全 0 时为 tier 2
  {
    const uOaOk = toMagpieUsage({
      provider: 'officeace', accountId: 'oa1', nickname: 'oa1',
      balance: { total: 50, packages: [
        { name: '个人体验版', unit: 'Token', remaining: 0, total: 500, used: 500, active: true },
        { name: '每日签到有礼', unit: 'Token', remaining: 50, total: 50, used: 0, active: true, deductionEndTime: now + 6 * H },
      ] },
    }, 'officeace')
    const sOaOk = toMagpieSeat('oa-daily', 'jet-hub-officeace', uOaOk, now)
    ok(seatTier(sOaOk) === 0 && sOaOk.used === 0, `8.7 OfficeAce 有每日 50 时不得被 0/500 体验版卡死或稀释，实际 ${JSON.stringify(sOaOk)}`)

    const uOaZero = toMagpieUsage({
      provider: 'officeace', accountId: 'oa2', nickname: 'oa2',
      balance: { total: 0, packages: [
        { name: '个人体验版', unit: 'Token', remaining: 0, total: 500, used: 500, active: true },
        { name: '每日签到有礼', unit: 'Token', remaining: 0, total: 50, used: 50, active: true, deductionEndTime: now + 6 * H },
      ] },
    }, 'officeace')
    ok(seatTier(toMagpieSeat('oa-0', 'jet-hub-officeace', uOaZero, now)) === 2, '8.7 OfficeAce 全 0 应为 tier 2')
  }

  // 8.8 MonkeyCode 每日=0 + 积分>0 切换备用积分；全 0/欠费为 tier 2
  {
    const uMcReserve = toMagpieUsage({
      provider: 'monkeycode', accountId: 'mc3', nickname: 'mc3',
      balance: { total: 80, packages: [
        { name: '积分余额', unit: 'credit', remaining: 80, total: 80, used: 0, totalKnown: false, active: true },
        { name: '每日额度', unit: 'token', remaining: 0, total: 10_000_000, used: 10_000_000, active: true },
      ] },
    }, 'monkeycode')
    const sMcRes = toMagpieSeat('mc-res', 'jet-hub-monkeycode', uMcReserve, now)
    ok(seatTier(sMcRes) === 0 && sMcRes.left === 80, `8.8 MonkeyCode 每日用光但积分 80 时应可路由至积分，实际 ${JSON.stringify(sMcRes)}`)
  }

  // 8.9 AStudio 独立池（星火积分）永不参投
  {
    const uSparkOnly = toMagpieUsage({
      provider: 'astudio', accountId: 'as1', nickname: 'as1',
      balance: { total: 0, packages: [
        { name: '赠送积分', unit: 'credit', remaining: 0, total: 0, used: 0, active: true },
        { name: '星火积分（独立池，不参与主池合计）', unit: 'credit', remaining: 25000, total: 25000, used: 0, active: true, deductionEndTime: now + 20 * D },
      ] },
    }, 'astudio')
    const sSpark = toMagpieSeat('as-spark', 'jet-hub-astudio', uSparkOnly, now)
    ok(seatTier(sSpark) === 2, `8.9 AStudio 仅剩星火独立池时主池必须判 spent (tier=2)，实际 ${seatTier(sSpark)} / ${JSON.stringify(uSparkOnly.windows)}`)

    const uMainPlusSpark = toMagpieUsage({
      provider: 'astudio', accountId: 'as2', nickname: 'as2',
      balance: { total: 3300, packages: [
        { name: '赠送积分', unit: 'credit', remaining: 3300, total: 3300, used: 0, active: true, deductionEndTime: now + 9 * D },
        { name: '星火积分（独立池，不参与主池合计）', unit: 'credit', remaining: 5000, total: 5000, used: 0, active: true, deductionEndTime: now + 20 * D },
      ] },
    }, 'astudio')
    ok(uMainPlusSpark.windows.filter((w) => !w.aside).length === 1 && uMainPlusSpark.windows[0]?.credits === undefined,
      `8.9 AStudio 星火独立池不得触发 credits=true，实际 ${JSON.stringify(uMainPlusSpark.windows)}`)
  }

  // 8.10 Gemini 并发 5 小时 + 周窗口保持独立
  {
    const uGem = toMagpieUsage({
      provider: 'gemini', accountId: 'g1', nickname: 'g1',
      balance: { total: 99, packages: [
        { name: '5 小时窗口', unit: '%', remaining: 99, total: 100, used: 1, active: true, cycleEndTime: new Date(now + 4 * H).toISOString() },
        { name: '周窗口', unit: '%', remaining: 95, total: 100, used: 5, active: true, cycleEndTime: new Date(now + 6 * D).toISOString() },
      ] },
    }, 'gemini')
    ok(uGem.windows.length === 2 && uGem.windows.every((w) => !w.aside && w.limit === 100 && w.unit === '%'),
      `8.10 Gemini 两窗不得合并，实际 ${JSON.stringify(uGem.windows)}`)
    ok(uGem.windows[0].span === 5 * 3600 && uGem.windows[1].span === 7 * 86400,
      `8.10 Gemini span 应为 5h / 7d，实际 ${uGem.windows.map((w) => w.span)}`)
    // 百分比窗不是余额：唯一单位是 `%` 时顶层 balance 必须留空，
    // 否则卡片会写出 `5 %` 这种「还剩百分之五」被当成余额的读数。
    ok(uGem.balance === undefined, `8.10 纯百分比窗不得把百分比当余额，实际 ${JSON.stringify(uGem.balance)}`)

    // 8.10b 百分比窗与独立池共存：早退捷径必须让位，独立池那条窗不能丢。
    //
    // 早退分支只发 pctWindows，条件若写成「活跃非独有包都是 pct」，同账号里的
    // 独立池（AStudio 星火积分）与停用包会被整条丢掉 —— 实测 Gemini 5 小时窗
    // + 独立池时，独立池窗与顶层余额一起消失。
    const uGemPool = toMagpieUsage({
      provider: 'gemini', accountId: 'g1b', nickname: 'g1b',
      balance: { total: 5, packages: [
        { name: '5 小时窗口', unit: '%', remaining: 20, total: 100, used: 80, active: true, cycleEndTime: new Date(now + 4 * H).toISOString() },
        { name: '星火积分（独立池，不参与主池合计）', unit: 'credit', remaining: 5, total: 5, used: 0, active: true },
      ] },
    }, 'gemini')
    ok(uGemPool.windows.length === 2 && uGemPool.windows.some((w) => String(w.name).includes('星火积分')),
      `8.10b 百分比窗 + 独立池时不得丢掉独立池那条窗，实际 ${JSON.stringify(uGemPool.windows)}`)
    ok(uGemPool.balance === '5 credit',
      `8.10b 顶层余额应取非百分比单位的包，实际 ${JSON.stringify(uGemPool.balance)}`)
  }

  // 8.11 ZCode / AutoClaw / Qoder 确认 0 余额不得返回 empty windows（必须判 spent tier 2）
  for (const [prov, pkgs] of [
    ['autoclaw', []],
    ['qoder', [{ name: '套餐额度', unit: 'credits', remaining: 0, total: 0, used: 0, active: true }]],
    ['zcode', [{ name: 'ZCode 免费额度', unit: 'token', remaining: 0, total: 0, used: 0, active: true }]],
  ]) {
    const u0 = toMagpieUsage({ provider: prov, accountId: 'z', nickname: 'z', balance: { total: 0, packages: pkgs } }, prov)
    const s0 = toMagpieSeat(`${prov}-0`, `jet-hub-${prov}`, u0, now)
    ok(u0.windows.length === 1 && s0.known === true && seatTier(s0) === 2,
      `8.11 ${prov} 确认 0 余额必须 known=true & tier=2，实际 ${JSON.stringify({ w: u0.windows, s0 })}`)
  }

  // 8.12 QoderCN 已用 vs 未用同口径配额 & CodeArts 即将到期说明保留
  {
    const sQUnused = toMagpieSeat('q-0', 'jet-hub-qodercn', toMagpieUsage({
      provider: 'qodercn', accountId: 'q1', nickname: 'q1',
      balance: { total: 2100, packages: [{ name: '资源包', unit: 'credits', remaining: 2100, total: 2100, used: 0, active: true, expiryUnknown: true }] },
    }, 'qodercn'), now)
    const sQUsed = toMagpieSeat('q-used', 'jet-hub-qodercn', toMagpieUsage({
      provider: 'qodercn', accountId: 'q2', nickname: 'q2',
      balance: { total: 1344, packages: [{ name: '资源包', unit: 'credits', remaining: 1344, total: 2100, used: 756, active: true, expiryUnknown: true }] },
    }, 'qodercn'), now)
    ok(sQUnused.left === undefined && sQUsed.left === undefined && sQUnused.used === 0 && sQUsed.used === 36,
      `8.12 QoderCN 两账号都必须按配额口径比较，实际 ${JSON.stringify({ sQUnused, sQUsed })}`)
    ok(rankPace([sQUsed, sQUnused])[0].key === 'q-0', '8.12 QoderCN 未用账号 Pace 应优于已用 36% 账号')
  }

  // 8.13 CodeArts 赠送积分包拆分 1 天临期/每日积分：部分消耗保持当天基线、用尽回退基础包、仅每日不留空赠送包
  {
    const baseEnd = now + 24 * D
    // ① 实机形态（基础 500 + 赠送 16100 含 100 临期）→ 每日 100/100 主窗 + 基础/赠送 aside，until 仍取真实套餐到期
    const u1 = toMagpieUsage({
      provider: 'codearts', accountId: 'ca-split-1', nickname: 'ca-split-1',
      balance: { total: 16600, expiringTotal: 100, packages: [
        { name: '基础积分包', unit: 'credit', remaining: 500, total: 500, used: 0, active: true, deductionEndTime: baseEnd },
        { name: '赠送积分包', unit: 'credit', remaining: 16100, total: 16100, used: 0, active: true, expiringRemaining: 100 },
      ] },
    }, 'codearts')
    ok(
      u1.windows.length === 3 &&
        u1.windows[0]?.name === '每日积分' &&
        u1.windows[0]?.limit === 100 &&
        u1.windows[0]?.amount === 0 &&
        u1.windows[0]?.resetsAt > now &&
        u1.windows[0]?.resetsAt <= now + D &&
        u1.windows[0]?.credits === true &&
        u1.windows[1]?.aside === true &&
        String(u1.windows[1]?.name).startsWith('基础积分包') &&
        u1.windows[2]?.aside === true &&
        u1.windows[2]?.balance === 16000 &&
        u1.balance === '16600 credit' &&
        u1.until === baseEnd,
      `8.13① 实机形态拆分不符：${JSON.stringify(u1)}`,
    )

    // ② 当天消耗 40 每日积分（剩余 16060 含 60 临期）→ 每日积分守住首见 100 基线（60/100, used=40%），长期部分保持 16000 不重复扣减
    const u2 = toMagpieUsage({
      provider: 'codearts', accountId: 'ca-split-1', nickname: 'ca-split-1',
      balance: { total: 16560, expiringTotal: 60, packages: [
        { name: '基础积分包', unit: 'credit', remaining: 500, total: 500, used: 0, active: true, deductionEndTime: baseEnd },
        { name: '赠送积分包', unit: 'credit', remaining: 16060, total: 16100, used: 40, active: true, expiringRemaining: 60 },
      ] },
    }, 'codearts')
    ok(
      u2.windows[0]?.name === '每日积分' &&
        u2.windows[0]?.display === '60 / 100 credit' &&
        u2.windows[0]?.amount === 40 &&
        u2.windows[0]?.used === 40 &&
        u2.windows[2]?.name === '赠送积分包' &&
        u2.windows[2]?.balance === 16000,
      `8.13② 当天消耗后应保持 100 基线且长期部分不重复计入本日已用：${JSON.stringify(u2.windows)}`,
    )

    // ②b 既有历史已用 1000 + 当日消耗 40（总计 17100, 已用 1040, 剩余 16060, 含 60 临期）→ 每日 60/100，赠送 16000/17000
    toMagpieUsage({
      provider: 'codearts', accountId: 'ca-hist-1', nickname: 'ca-hist-1',
      balance: { total: 16100, expiringTotal: 100, packages: [
        { name: '赠送积分包', unit: 'credit', remaining: 16100, total: 17100, used: 1000, active: true, expiringRemaining: 100 },
      ] },
    }, 'codearts')
    const uHist = toMagpieUsage({
      provider: 'codearts', accountId: 'ca-hist-1', nickname: 'ca-hist-1',
      balance: { total: 16060, expiringTotal: 60, packages: [
        { name: '赠送积分包', unit: 'credit', remaining: 16060, total: 17100, used: 1040, active: true, expiringRemaining: 60 },
      ] },
    }, 'codearts')
    ok(
      uHist.windows[0]?.display === '60 / 100 credit' &&
        uHist.windows[1]?.aside === true &&
        uHist.windows[1]?.display === '16000 / 17000 credit',
      `8.13②b 历史已用应精确留在赠送积分包分母上：${JSON.stringify(uHist.windows)}`,
    )

    // ③ 每日额度已耗尽（expiringRemaining 为 0 / 缺失）→ 回到 2 窗：最近到期基础包 + 总积分 ×2
    const u3 = toMagpieUsage({
      provider: 'codearts', accountId: 'ca-split-1', nickname: 'ca-split-1',
      balance: { total: 16500, packages: [
        { name: '基础积分包', unit: 'credit', remaining: 500, total: 500, used: 0, active: true, deductionEndTime: baseEnd },
        { name: '赠送积分包', unit: 'credit', remaining: 16000, total: 16100, used: 100, active: true },
      ] },
    }, 'codearts')
    ok(
      u3.windows.length === 2 &&
        String(u3.windows[0]?.name).startsWith('最近到期 · 基础积分包') &&
        u3.windows[0]?.credits === true &&
        u3.windows[1]?.aside === true &&
        String(u3.windows[1]?.name).startsWith('总积分 ×2'),
      `8.13③ 每日用尽后应回退基础积分包主窗：${JSON.stringify(u3.windows)}`,
    )

    // ④ 赠送积分包里仅有今日 100（没有长期赠送余量）→ 拆出每日 100，不留 0/0 赠送包
    const u4 = toMagpieUsage({
      provider: 'codearts', accountId: 'ca-daily-only', nickname: 'ca-daily-only',
      balance: { total: 100, expiringTotal: 100, packages: [
        { name: '赠送积分包', unit: 'credit', remaining: 100, total: 100, used: 0, active: true, expiringRemaining: 100 },
      ] },
    }, 'codearts')
    ok(
      u4.windows.length === 1 &&
        u4.windows[0]?.name === '每日积分' &&
        u4.windows[0]?.display === '100 / 100 credit' &&
        u4.windows[0]?.credits === undefined,
      `8.13④ 仅每日积分时不该留空赠送包也不该设 credits=true：${JSON.stringify(u4.windows)}`,
    )

    // ⑤ 非 codearts 渠道带 expiringRemaining（回归护栏）不得误拆
    const uOther = toMagpieUsage({
      provider: 'x', accountId: 'other-1', nickname: 'other-1',
      balance: { total: 500, expiringTotal: 50, packages: [
        { name: '赠送积分包', unit: 'credit', remaining: 500, total: 500, used: 0, active: true, expiringRemaining: 50 },
      ] },
    }, 'x')
    ok(
      uOther.windows.length === 1 && String(uOther.windows[0]?.name).includes('含 50 即将到期'),
      `8.13⑤ 非 codearts 不得走 CodeArts 拆分分支：${JSON.stringify(uOther.windows)}`,
    )
  }
}

if (problems.length) {
  console.log('✗ ' + problems.length + ' 处不符：')
  for (const p of problems) console.log('  ' + p)
  process.exit(1)
}
console.log('✓ usage 契约与真实读数均正确')
process.exit(0)
