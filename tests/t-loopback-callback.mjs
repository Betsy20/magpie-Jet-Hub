/**
 * 远程 / 异机浏览器「粘贴回调链接」登录 + OfficeAce STS 过期误判/清熔断回归测试。
 *
 * 覆盖两件事：
 *  1. `src/plugin.mjs` 对 6 家本机回环回调渠道（codearts / lobsterai / trae / gemini /
 *     accio / autoclawintl）新增的 `loopbackPasteMethod`（两屏 `type: 'oauth'` +
 *     `method: 'code'`，按渠道分流到 `account.submitCallback` 或 `login.submitCallback`），
 *     并与 `vendor/lib/client/jet-hub.js` 的 `PROVIDERS_WITH_LOOPBACK_CALLBACK` 严格对账；
 *  2. `vendor/lib/officeace-adapter.js` 与 `vendor/lib/officeace-credential-health.js`：
 *     - STS 过期（`STS5.1806` 失败导致 `expiresAt <= now`）+ `401 APIG.1009` 时不再误报
 *       「重新登录也改变不了」，而是给出「STS 已过期、请重新登录」诊断；
 *     - 熔断开启后，重登调用 `noteOfficeaceSuccess` 会立刻解除熔断（即使 Basic 二元组不变）；
 *     - 熔断快返文案在 STS 已过期时明确提示重新登录。
 *
 * 跑法：`node tests/t-loopback-callback.mjs`（完全离线、隔离 ~/.dsh 与 ~/.dsh-officeace）。
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

process.env.JET_HUB_NO_AUTH_SYNC = '1'
process.env.JET_HUB_NO_ADDR_FILE = '1'

const TMP_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'jh-loopback-cb-'))
process.env.DSH_HOME = path.join(TMP_HOME, '.dsh')
process.env.DSH_OFFICEACE_HOME = path.join(TMP_HOME, 'officeace')
fs.mkdirSync(process.env.DSH_OFFICEACE_HOME, { recursive: true })
process.on('exit', () => {
  try { fs.rmSync(TMP_HOME, { recursive: true, force: true }) } catch {}
})

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)))
const SRC_PATH = path.join(ROOT, 'src', 'plugin.mjs')
const CLIENT_PATH = path.join(ROOT, 'vendor', 'lib', 'client', 'jet-hub.js')

const src = fs.readFileSync(SRC_PATH, 'utf8').replace(/\r\n/g, '\n')
const clientSrc = fs.readFileSync(CLIENT_PATH, 'utf8').replace(/\r\n/g, '\n')

let total = 0
let failed = 0
const ok = (cond, msg) => {
  total++
  console.log(`  ${cond ? '✓' : '✗'} ${msg}`)
  if (!cond) failed++
}

/* ── 1. 名单对账：与上游 client 的 PROVIDERS_WITH_LOOPBACK_CALLBACK 完全一致 ── */

console.log('【1】回环回调渠道名单对账')
const pluginLoopback = [
  ...(src.match(/const LOOPBACK_CALLBACK_PROVIDERS = new Set\(\[([^\]]*)\]\)/)?.[1] ?? '')
    .matchAll(/'([^']+)'/g),
].map((m) => m[1])
const clientLoopback = [
  ...(clientSrc.match(/PROVIDERS_WITH_LOOPBACK_CALLBACK = [^\n]*new Set\(\[([^\]]+)\]\)/)?.[1] ?? '')
    .matchAll(/"([^"]+)"/g),
].map((m) => m[1])

ok(pluginLoopback.length === 6, `plugin.mjs 声明了 6 家回环回调渠道（实际 ${pluginLoopback.length}）`)
ok(
  pluginLoopback.slice().sort().join(',') === clientLoopback.slice().sort().join(','),
  `plugin.mjs 与 vendor/lib/client/jet-hub.js 名单逐家一致：${pluginLoopback.join(', ')}`,
)

/* ── 2. 真工厂方法的两屏形状（ask → authorize method:'code'） ── */

console.log('\n【2】真工厂方法的两屏形状（6 家回环渠道）')
{
  const mod = await import('file:///' + path.join(ROOT, 'index.mjs').replace(/\\/g, '/'))
  const { idOf, LOOPBACK_START_INPUT } = await import(pathToFileURL(SRC_PATH).href)
  ok(LOOPBACK_START_INPUT === 'loopbackStart', `导出 LOOPBACK_START_INPUT = ${LOOPBACK_START_INPUT}`)

  const pluginByProvider = new Map()
  for (const fn of Object.values(mod)) {
    if (typeof fn !== 'function') continue
    const p = await fn({ client: { app: { log: () => {} } } }, { home: TMP_HOME })
    pluginByProvider.set(p.auth.provider, p)
  }

  for (const dshProvider of pluginLoopback) {
    const magpieId = idOf(dshProvider)
    const p = pluginByProvider.get(magpieId)
    ok(p !== undefined, `已导出 ${magpieId}`)
    const oauthMethods = (p?.auth?.methods ?? []).filter((m) => m.type === 'oauth')
    ok(oauthMethods.length === 2, `${magpieId} 有 2 条 oauth 方法（同机自动 + 远程粘贴）`)
    const paste = oauthMethods.find((m) => typeof m.ask === 'function')
    ok(paste !== undefined, `${magpieId} 存在带 ask() 的远程粘贴方法`)
    if (paste) {
      ok(Array.isArray(paste.prompts) && paste.prompts.some((q) => q.key === LOOPBACK_START_INPUT),
        `${magpieId} 声明 prompts[${LOOPBACK_START_INPUT}]，宿主才会递 inputs`)
      const first = await paste.ask({})
      ok(first?.type === 'select' && first?.key === LOOPBACK_START_INPUT, `${magpieId} 第一屏 ask 返回 select 说明`)
      ok(typeof first?.message === 'string' && first.message.includes('127.0.0.1') && first.message.includes('无法访问'),
        `${magpieId} 第一屏说清 127.0.0.1 跳转失败是正常现象并引导粘地址`)
      const second = await paste.ask({ [LOOPBACK_START_INPUT]: 'go' })
      ok(second === null, `${magpieId} 第二轮 ask 返回 null（不死循环）`)
    }
  }
}

/* ── 3. 从源码切出 loopbackPasteMethod / finishLoopbackPasteLogin 做端到端行为测试 ── */

console.log('\n【3】远程粘贴回调端到端行为（从源码切片求值）')

const sliceBetween = (startMarker, endMarker, label) => {
  const s = src.indexOf(startMarker)
  const e = src.indexOf(endMarker, s)
  if (s < 0 || e <= s) {
    console.error(`✗ 切不出 ${label}:`, { s, e })
    process.exit(1)
  }
  return src.slice(s, e)
}

const listAndAccountById = sliceBetween('async function listAccountsOf(', '\n/* ── 新建账号：')
const newAcctBlockRaw = sliceBetween('/**\n * 本体里**没有** `account.create` 分支的三家', '\n/**\n * 账号在 magpie 里显示成什么。')
const labelBlock = sliceBetween('function accountLabel(', '\n/**\n * magpie 账号记录里的')
const loopbackBlock = sliceBetween('function loopbackCallbackTextOf(', '\nexport const PLUGINS =')

const waitedLabelSrc = sliceBetween('function waitedLabel(waitMs) {', '\n\n/**\n * 阻塞等本体那边登录完成。')
const waitedLabel = new Function(`${waitedLabelSrc}\nreturn waitedLabel`)()
ok(waitedLabel(90_000) === '90 秒', `90 秒的上限报「90 秒」而不是虚报成「2 分钟」（实际：${waitedLabel(90_000)}）`)
ok(waitedLabel(9 * 60 * 1000) === '9 分钟', `整分钟仍按分钟报（实际：${waitedLabel(9 * 60 * 1000)}）`)
ok(waitedLabel(30_000) === '30 秒', `不足 1 分钟按秒报（实际：${waitedLabel(30_000)}）`)

let newAcctBlock = newAcctBlockRaw
  .replace('const NEW_ACCOUNT_WAIT_MS = 9 * 60 * 1000', 'const NEW_ACCOUNT_WAIT_MS = 120')
  .replace('const LOGIN_POLL_MS = 2_000', 'const LOGIN_POLL_MS = 15')
  .replace('const LOGIN_POLL_TIMEOUT_MS = 15_000', 'const LOGIN_POLL_TIMEOUT_MS = 60')
  .replace('const CREATE_TIMEOUT_MS = 45_000', 'const CREATE_TIMEOUT_MS = 100')
  .replace('const SUBMIT_CALLBACK_TIMEOUT_MS = 20_000', 'const SUBMIT_CALLBACK_TIMEOUT_MS = 80')
  .replace('const CALLBACK_EXCHANGE_WAIT_MS = 90_000', 'const CALLBACK_EXCHANGE_WAIT_MS = 120')

for (const want of [
  'const NEW_ACCOUNT_WAIT_MS = 120',
  'const LOGIN_POLL_MS = 15',
  'const SUBMIT_CALLBACK_TIMEOUT_MS = 80',
  'const CALLBACK_EXCHANGE_WAIT_MS = 120',
]) {
  ok(newAcctBlock.includes(want), `测试超时替换生效：${want}`)
}

const NAMES_MOCK = {
  codearts: 'CodeArts (华为云)',
  trae: 'TRAE (字节)',
  lobsterai: 'LobsterAI (网易有道)',
  gemini: 'Gemini CLI',
  accio: 'Accio (阿里)',
  autoclawintl: 'AutoClaw (国际版)',
}

const makeHarness = (container, log = () => {}) => {
  const accountsCache = new Map()
  return new Function(
    'container',
    'log',
    'accountsCache',
    'ACCOUNTS_TTL_MS',
    'NAMES',
    'LOOPBACK_START_INPUT',
    'DSH_PROVIDERS',
    'fullModels',
    'modelsOfFull',
    'writeCache',
    `${listAndAccountById}\n${newAcctBlock}\n${labelBlock}\n${loopbackBlock}\n`
      + 'return { loopbackPasteMethod, finishLoopbackPasteLogin, LOOPBACK_CALLBACK_PROVIDERS, DIRECT_MANUAL_CALLBACK_PROVIDERS }',
  )(
    container,
    log,
    accountsCache,
    15_000,
    NAMES_MOCK,
    'loopbackStart',
    ['codearts', 'trae', 'lobsterai', 'gemini', 'accio', 'autoclawintl'],
    {},
    (prov) => ({ [`${prov}-m1`]: {} }),
    () => {},
  )
}

function makeFakeContainer({ createResult, polls, accounts, submitHandler, catalogFail = false }) {
  const calls = []
  let pollIdx = 0
  return {
    calls,
    async start() {},
    async refreshFullCatalog() {
      if (catalogFail) throw new Error('catalog unavailable')
      return {}
    },
    async rpc(method, payload) {
      calls.push({ method, payload })
      if (method === 'account.create') return createResult
      if (method === 'account.list') return accounts
      if (method === 'account.delete') return undefined
      if (method === 'account.submitCallback' || method === 'login.submitCallback') {
        if (submitHandler) return await submitHandler(method, payload)
        return { accepted: true, status: 307 }
      }
      if (method === 'login.poll') {
        const res = polls[Math.min(pollIdx, polls.length - 1)]
        pollIdx++
        if (res instanceof Error) throw res
        return res
      }
      throw new Error(`unexpected rpc: ${method}`)
    },
  }
}

// 3a: codearts & trae 走 account.submitCallback，并等 login.poll 直到成功
for (const prov of ['codearts', 'trae']) {
  const acctId = `${prov}-abc12345`
  const fc = makeFakeContainer({
    createResult: { accountId: acctId, loginUrl: `https://auth.example/${prov}`, incognitoOpened: false },
    polls: [{ done: false }, { done: false }, { done: true, success: true }],
    accounts: [{ id: acctId, nickname: `${prov}-user`, enabled: true, credentialRef: `${prov.toUpperCase()}_1` }],
  })
  const h = makeHarness(fc)
  const method = h.loopbackPasteMethod(prov, fc, () => {})
  const authRes = await method.authorize()
  ok(authRes.method === 'code', `${prov} authorize() 返回 method:'code'`)
  ok(authRes.url === `https://auth.example/${prov}`, `${prov} authorize() 立即返回 loginUrl`)
  ok(fc.calls.filter((c) => c.method === 'login.poll').length === 0, `${prov} authorize() 阶段不阻塞轮询`)

  const cbUrl = `http://127.0.0.1:34197/${prov === 'codearts' ? 'oauth/callback?code=xyz' : 'authorize?refreshToken=rt'}`
  const done = await authRes.callback(cbUrl)
  const submitCall = fc.calls.find((c) => c.method === 'account.submitCallback')
  ok(
    submitCall !== undefined && submitCall.payload.accountId === acctId && submitCall.payload.callbackUrl === cbUrl,
    `${prov} callback() 调用了 account.submitCallback({ accountId, callbackUrl })`,
  )
  ok(done.type === 'success' && done.key === `jet-hub-local:${prov}/${acctId}` && done.uid === acctId,
    `${prov} callback() 成功返回 type:'success' 与正确的 key/uid`)
}

// 3b: lobsterai / gemini / accio / autoclawintl 走 login.submitCallback({ url })
for (const prov of ['lobsterai', 'gemini', 'accio', 'autoclawintl']) {
  const acctId = `${prov}-def67890`
  const fc = makeFakeContainer({
    createResult: { accountId: acctId, loginUrl: `https://auth.example/${prov}` },
    polls: [{ done: false }, { done: true, success: true }],
    accounts: [{ id: acctId, nickname: `${prov}-nick`, enabled: true, credentialRef: `${prov.toUpperCase()}_2` }],
  })
  const h = makeHarness(fc)
  const authRes = await h.loopbackPasteMethod(prov, fc, () => {}).authorize()
  const cbUrl = prov === 'gemini'
    ? 'http://localhost:41234/oauth-callback?code=gem123&state=s1'
    : 'http://127.0.0.1:41234/auth/callback?code=abc123&state=s1'
  const done = await authRes.callback({ url: cbUrl })
  const submitCall = fc.calls.find((c) => c.method === 'login.submitCallback')
  ok(submitCall !== undefined && submitCall.payload.url === cbUrl,
    `${prov} callback() 调用了 login.submitCallback({ url })（支持对象入参）`)
  ok(done.type === 'success' && done.uid === acctId, `${prov} callback() 成功收口`)
}

// 3c: 已在同机自动完成时，不调 submitCallback 直接成功
{
  const acctId = 'codearts-already1'
  const fc = makeFakeContainer({
    createResult: { accountId: acctId, loginUrl: 'https://auth.example/codearts' },
    polls: [{ done: true, success: true }],
    accounts: [{ id: acctId, nickname: '已自动完成', enabled: true, credentialRef: 'CODEARTS_OK' }],
  })
  const h = makeHarness(fc)
  const authRes = await h.loopbackPasteMethod('codearts', fc, () => {}).authorize()
  const done = await authRes.callback('')
  ok(fc.calls.every((c) => c.method !== 'account.submitCallback' && c.method !== 'login.submitCallback'),
    '若轮询已在同机自动完成，即使空提交也直接成功、不误删账号')
  ok(done.type === 'success' && done.uid === acctId, '已自动完成场景正确返回 success')
}

// 3d: 空粘贴且未登录 -> 清理占位账号并抛可读错误
{
  const acctId = 'codearts-empty1'
  const fc = makeFakeContainer({
    createResult: { accountId: acctId, loginUrl: 'https://auth.example/codearts' },
    polls: [{ done: false }],
    accounts: [],
  })
  const h = makeHarness(fc)
  const authRes = await h.loopbackPasteMethod('codearts', fc, () => {}).authorize()
  let errMsg = ''
  try {
    await authRes.callback('   ')
  } catch (e) {
    errMsg = String(e?.message ?? e)
  }
  ok(errMsg.includes('回调链接为空'), `空粘贴抛可读提示（实际：${errMsg}）`)
  ok(fc.calls.some((c) => c.method === 'account.delete' && c.payload.accountId === acctId),
    '空粘贴失败时清理了占位账号')
}

// 3e: submitCallback 失败时若恰在此时已完成（abandonAccount -> kept），按成功收口；否则删占位并抛原错
{
  const acctId = 'gemini-reject1'
  const fcFail = makeFakeContainer({
    createResult: { accountId: acctId, loginUrl: 'https://auth.example/gemini' },
    polls: [{ done: false }],
    accounts: [],
    submitHandler: async () => { throw new Error('只接受本机回调地址') },
  })
  const h1 = makeHarness(fcFail)
  const a1 = await h1.loopbackPasteMethod('gemini', fcFail, () => {}).authorize()
  let err1 = ''
  try { await a1.callback('https://evil.example/cb') } catch (e) { err1 = String(e?.message ?? e) }
  ok(err1.includes('只接受本机回调地址'), `submitCallback 拒绝时原样抛出可读原因（实际：${err1}）`)
  ok(fcFail.calls.some((c) => c.method === 'account.delete' && c.payload.accountId === acctId),
    'submitCallback 失败后删掉占位账号')

  const acctKept = 'gemini-kept1'
  const fcKept = makeFakeContainer({
    createResult: { accountId: acctKept, loginUrl: 'https://auth.example/gemini' },
    polls: [{ done: false }, { done: true, success: true }],
    accounts: [{ id: acctKept, nickname: 'kept-user', enabled: true, credentialRef: 'GEMINI_OK' }],
    submitHandler: async () => { throw new Error('回调刚刚过期') },
  })
  const h2 = makeHarness(fcKept)
  const a2 = await h2.loopbackPasteMethod('gemini', fcKept, () => {}).authorize()
  const res2 = await a2.callback('http://localhost:1234/oauth-callback?code=ok')
  ok(res2.type === 'success' && res2.uid === acctKept, 'submitCallback 报错但末次 poll 已成功时保留账号并返 success')
  ok(!fcKept.calls.some((c) => c.method === 'account.delete'), 'kept 场景绝不调 account.delete')
}

// 3f: 回调链接已提交、本体在等待上限内没换到凭据 -> 文案说清「链接已提交」，不再指着用户已做完的授权
{
  const acctId = 'codearts-slow1'
  const fc = makeFakeContainer({
    createResult: { accountId: acctId, loginUrl: 'https://auth.example/codearts' },
    polls: [{ done: false }],
    accounts: [],
  })
  const h = makeHarness(fc)
  const authRes = await h.loopbackPasteMethod('codearts', fc, () => {}).authorize()
  let msg = ''
  try {
    await authRes.callback('http://127.0.0.1:34197/authentication?code=slow')
  } catch (e) {
    msg = String(e?.message ?? e)
  }
  ok(msg.includes('回调链接已提交'), `换凭据超时的文案说明链接已提交（实际：${msg.slice(0, 160)}）`)
  ok(!msg.includes('还没在浏览器里完成授权'), '换凭据超时不再把原因指向用户已经做完的授权动作')
  ok(msg.includes('重新点这个入口'), '并给出下一步：重新点入口取新链接')
  ok(fc.calls.some((c) => c.method === 'account.delete'), '换凭据超时仍会清掉占位账号')
}

/* ── 4. OfficeAce STS 过期误判修复 + 重登清熔断行为测试 ── */

console.log('\n【4】OfficeAce STS 过期误判修复与重登清熔断')
{
  const { OfficeAceAdapter } = await import(pathToFileURL(path.join(ROOT, 'vendor', 'lib', 'officeace-adapter.js')).href)
  const {
    noteOfficeaceRejection,
    noteOfficeaceSuccess,
    officeaceBreakerState,
    resetOfficeaceBreakerForTest,
  } = await import(pathToFileURL(path.join(ROOT, 'vendor', 'lib', 'officeace-credential-health.js')).href)

  const expiredCred = {
    modelAppKey: 'k-test-1234',
    modelAppSecret: 's-test-5678',
    maasBaseUrl: 'https://modelgw-0004.officeace.cn-southwest-2.huaweicloud-agentarts.com',
    access: 'ak',
    secret: 'sk',
    securityToken: 'st',
    projectId: '',
    expiresAt: new Date(Date.now() - 2 * 86400_000).toISOString(),
    refreshToken: 'rt',
    dpopPrivateJwk: { kty: 'EC', crv: 'P-256', x: 'a', y: 'b' },
  }
  const apig1009Body = JSON.stringify({
    error_msg: 'AppKey or AppSecret is invalid',
    error_code: 'APIG.1009',
    request_id: 'req-test-1',
  })

  try {
    resetOfficeaceBreakerForTest()

    // 4a: STS 已过期 + refresh() 失败返回旧凭据 + 401 APIG.1009 => 提示 STS 已过期并请重新登录，不再说「重新登录也改变不了」
    const adapter = new OfficeAceAdapter({
      credentialProvider: async () => ({ ...expiredCred }),
      refresh: async () => undefined,
      fetchImpl: async () => new Response(apig1009Body, { status: 401 }),
    })

    const consume = async () => {
      for await (const _chunk of adapter.stream({
        model: 'deepseek-v4.1-flash',
        messages: [{ role: 'user', content: 'hi' }],
      })) { /* no chunks */ }
    }

    let firstErr = ''
    try { await consume() } catch (e) { firstErr = String(e?.message ?? e) }
    ok(firstErr.includes('APIG.1009') && firstErr.includes('已过期') && firstErr.includes('重新登录'),
      `STS 过期时首次 APIG.1009 明确引导重新登录（实际：${firstErr.slice(0, 140)}）`)
    ok(!firstErr.includes('重新登录 OfficeAce 改不了') && !firstErr.includes('重新登录也改变不了'),
      'STS 过期时不再输出误导性的「重新登录改不了」')

    // 4b: 连续第二次拒发触发熔断，再调用一次走熔断快返分支，文案同样应引导重新登录
    let secondErr = ''
    try { await consume() } catch (e) { secondErr = String(e?.message ?? e) }
    ok(officeaceBreakerState(expiredCred).open === true, '连续 2 次 APIG.1009 后开启熔断')

    let thirdErr = ''
    try { await consume() } catch (e) { thirdErr = String(e?.message ?? e) }
    ok(thirdErr.includes('已临时跳过本渠道') && thirdErr.includes('重新登录'),
      `熔断快返且 STS 过期时提示重新登录（实际：${thirdErr.slice(0, 140)}）`)
    ok(!thirdErr.includes('重新登录也改变不了'), '熔断快返不再死板断言「重新登录也改变不了」')

    // 4c: 重登成功后调用 noteOfficeaceSuccess（即使 modelAppKey/modelAppSecret 完全不变）立即解除熔断
    noteOfficeaceSuccess(expiredCred)
    ok(officeaceBreakerState(expiredCred).open === false,
      '重登调用 noteOfficeaceSuccess 后，相同 Basic key 的熔断状态立刻清零')

    // 额外覆盖：直接记录拒绝再清零
    noteOfficeaceRejection(expiredCred, apig1009Body)
    noteOfficeaceRejection(expiredCred, apig1009Body)
    ok(officeaceBreakerState(expiredCred).open === true, '再次连续 2 次拒绝重新打开熔断')
    noteOfficeaceSuccess(expiredCred)
    ok(officeaceBreakerState(expiredCred).open === false, 'noteOfficeaceSuccess 再次清零')
  } finally {
    resetOfficeaceBreakerForTest()
  }
}

console.log(`\n${failed === 0 ? '✓ 全部通过' : `✗ ${failed} 项失败`}（${total} 项）`)
process.exit(failed === 0 ? 0 : 1)
