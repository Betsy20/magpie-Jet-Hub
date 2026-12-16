/**
 * CodeArts 远端模型目录拉取（vendor/lib/service.js）回归测试。
 *
 * 覆盖 13 个关键场景：
 *  1. 前 4 个已过期启用号 + 后 2 个未过期启用号 → 跳过全部过期号，用第 5 个号拉取并返回模型
 *  2. 首个未过期号返回 401，第二个未过期号返回 200 → 自动顺延到第二个号成功并记日志
 *  3. 停用未过期号排在启用未过期号前面 → 优先尝试启用号，成功时不触碰停用号
 *  4. 启用号已过期 + 停用号未过期 → 跳过过期号，回退到停用未过期号成功
 *  5. 全部账号已过期 → 零网络请求，返回 [] 且 lastCatalogOutcome 全 false
 *  6. 过期时间优先级与缺失保护：
 *     - 池内 expiresAt 过期但凭据 expires_at 未过期 → 以凭据为准，正常拉取；
 *     - 凭据缺 expires_at 但池内 expiresAt 已过期 → 判过期跳过；
 *     - 两者均缺失 → 不 fail-closed，正常尝试
 *  7. 重复 STS 三元组失败后紧跟不同凭据 → 重复三元组只请求一次即跳过，直接打到不同凭据
 *  8. Outcome 保留：第 1 个号返回 200 空目录，第 2 个号返回 401 → lastCatalogOutcome 保持 true（不被覆盖）
 *  9. 仅 windowOnly（gateway/builtin 失败、AgentCenter 有窗）时继续顺延下一号
 * 10. credentials.resolve 抛错时跳过该账号，继续下一个账号
 * 11. firstUsableCredential(pool) 跳过过期并优先启用号
 * 12. stop() 阻止发起网络请求与写缓存
 * 13. persistLogin 先调用 pool.addAccount 再调用 refreshModels(pool)
 *
 * 跑法：node tests/t-codearts-catalog.mjs
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { credentialRef } from '@deepseek-ai/dsh-credentials'
import { CodeArtsAuth } from '../vendor/lib/service.js'
import {
  OPENGW_GATEWAY_CONFIG_URL,
  SNAP_AGENT_CENTER_DETAIL_URL,
  SNAP_AGENT_CENTER_USERAGENTS_URL,
  SNAP_MODEL_BUILTIN_URL,
  loadModelsCache,
  setBenefitMemoryCache,
  setMemoryCache,
} from '../vendor/lib/models.js'

process.env.NODE_ENV = 'test'
const CACHE_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'jh-codearts-catalog-'))
process.env.DSH_CODEARTS_CACHE_DIR = CACHE_DIR
process.on('exit', () => {
  try { fs.rmSync(CACHE_DIR, { recursive: true, force: true }) } catch {}
})

let total = 0
let failed = 0
function ok(cond, msg, extra) {
  total++
  if (cond) {
    console.log(`  ✓ ${msg}`)
  } else {
    failed++
    console.log(`  ✗ ${msg}${extra === undefined ? '' : ` — ${String(extra)}`}`)
  }
}

const FUTURE_ISO = new Date(Date.now() + 2 * 3600_000).toISOString()
const PAST_ISO = new Date(Date.now() - 2 * 3600_000).toISOString()
const FUTURE_MS = Date.now() + 2 * 3600_000
const PAST_MS = Date.now() - 2 * 3600_000

function makeCredJson({ ak, sk = `sk-${ak}`, st = `st-${ak}`, expiresAt = FUTURE_ISO }) {
  const obj = {
    access_key_id: ak,
    secret_access_key: sk,
    security_token: st,
  }
  if (expiresAt !== undefined && expiresAt !== null) obj.expires_at = expiresAt
  return JSON.stringify(obj)
}

function makeAccount({ id, enabled = true, expiresAt, credValue, throwOnResolve = false }) {
  return {
    entry: {
      id,
      provider: 'codearts',
      nickname: id,
      enabled,
      credentialRef: `CODEARTS_ACCOUNT_${id.toUpperCase().replace(/[^A-Z0-9_]/g, '_')}`,
      createdAt: Date.now() - 86_400_000,
      ...(expiresAt === undefined ? {} : { expiresAt }),
      refreshable: true,
    },
    credValue,
    throwOnResolve,
  }
}

function clearCaches() {
  setMemoryCache(undefined)
  setBenefitMemoryCache(undefined)
  for (const name of ['codearts_models.json', 'codearts_benefit_models.json']) {
    try { fs.unlinkSync(path.join(CACHE_DIR, name)) } catch {}
  }
}

function jsonResponse(payload, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { 'content-type': 'application/json' },
  })
}

function extractAkFromInit(init) {
  const headers = init?.headers
  const auth = headers instanceof Headers
    ? headers.get('authorization')
    : (headers?.Authorization ?? headers?.authorization ?? '')
  const m = /Access=([^,]+)/.exec(String(auth))
  return m?.[1] ?? 'unknown'
}

function setupHarness({ accounts, responder }) {
  clearCaches()
  const ctx = new Context()
  const logs = { info: [], warn: [] }
  ctx.logger = {
    info: (msg) => logs.info.push(String(msg)),
    warn: (msg) => logs.warn.push(String(msg)),
  }

  const byRef = new Map()
  const entries = []
  for (const acc of accounts) {
    entries.push(acc.entry)
    byRef.set(credentialRef(acc.entry.credentialRef), acc)
  }

  ctx.credentials = {
    resolve: async (ref) => {
      const rec = byRef.get(ref)
      if (!rec) return undefined
      if (rec.throwOnResolve) throw new Error(`simulated resolve failure for ${ref}`)
      if (rec.credValue === undefined) return undefined
      return { value: rec.credValue }
    },
    set: async (ref, value) => {
      const existing = byRef.get(ref)
      if (existing) {
        existing.credValue = value
      } else {
        byRef.set(ref, { entry: { credentialRef: String(ref) }, credValue: value })
      }
    },
  }

  const poolEvents = []
  const pool = {
    listAccountsByProvider: (provider) => (provider === 'codearts' ? [...entries] : []),
    addAccount: async (entry) => {
      poolEvents.push({ type: 'addAccount', id: entry.id })
      entries.push(entry)
    },
  }

  const calls = []
  const fetcher = async (url, init) => {
    const ak = extractAkFromInit(init)
    calls.push({ url: String(url), ak })
    return await responder(String(url), ak)
  }

  const service = new CodeArtsAuth(ctx, { fetcher })
  service.lastCatalogOutcome = { gatewayOk: false, builtinOk: false }

  return { ctx, service, pool, calls, logs, poolEvents, entries }
}

function standardOkResponder({ builtinIds = ['deepseek-v4.1-flash-1017', 'GLM-5.2'], gatewayIds = ['glm-5.3-flash'] } = {}) {
  return async (url) => {
    if (url === OPENGW_GATEWAY_CONFIG_URL) {
      return jsonResponse({
        result: {
          models: gatewayIds.map((id) => ({ model_id: id, model_name: id })),
        },
      })
    }
    if (url === SNAP_MODEL_BUILTIN_URL) {
      return jsonResponse({
        count: builtinIds.length,
        builtinModels: builtinIds.map((id) => ({
          model_id: id,
          model_name: id,
          credit: [{ ratio: '0.02', ratio_display: '0.12x' }],
        })),
      })
    }
    if (url === SNAP_AGENT_CENTER_USERAGENTS_URL) {
      return jsonResponse({ agents: [{ agent_id: 'agent-1', is_primary_agent: true }] })
    }
    if (url.startsWith(SNAP_AGENT_CENTER_DETAIL_URL)) {
      return jsonResponse({
        gpts: {
          models: builtinIds.map((id) => ({
            model_alias: id,
            model_name: id,
            model_parameters: { context_window: 1048576 },
          })),
        },
      })
    }
    return jsonResponse({}, 404)
  }
}

console.log('· 1  前 4 个过期号 + 后 2 个活号：跳过过期号，用第 5 个号拉取完整目录')
{
  const { service, pool, calls } = setupHarness({
    accounts: [
      makeAccount({ id: 'exp-1', expiresAt: PAST_MS, credValue: makeCredJson({ ak: 'AK_EXP_1', expiresAt: PAST_ISO }) }),
      makeAccount({ id: 'exp-2', expiresAt: PAST_MS, credValue: makeCredJson({ ak: 'AK_EXP_2', expiresAt: PAST_ISO }) }),
      makeAccount({ id: 'exp-3', expiresAt: PAST_MS, credValue: makeCredJson({ ak: 'AK_EXP_3', expiresAt: PAST_ISO }) }),
      makeAccount({ id: 'exp-4', expiresAt: PAST_MS, credValue: makeCredJson({ ak: 'AK_EXP_4', expiresAt: PAST_ISO }) }),
      makeAccount({ id: 'live-5', expiresAt: FUTURE_MS, credValue: makeCredJson({ ak: 'AK_LIVE_5', expiresAt: FUTURE_ISO }) }),
      makeAccount({ id: 'live-6', expiresAt: FUTURE_MS, credValue: makeCredJson({ ak: 'AK_LIVE_6', expiresAt: FUTURE_ISO }) }),
    ],
    responder: standardOkResponder(),
  })

  const models = await service.refreshModels(pool)
  const aksUsed = new Set(calls.map((c) => c.ak))
  ok(aksUsed.size === 1 && aksUsed.has('AK_LIVE_5'), '只使用第 5 个活号发起请求，跳过全部 4 个过期号', [...aksUsed])
  ok(models.some((m) => m.id === 'deepseek-v4.1-flash-1017'), '返回目录含 deepseek-v4.1-flash-1017')
  ok(service.lastCatalogOutcome?.gatewayOk === true && service.lastCatalogOutcome?.builtinOk === true,
    'lastCatalogOutcome 双路均为 true', service.lastCatalogOutcome)
  const disk = loadModelsCache()
  ok(Array.isArray(disk) && disk.some((m) => m.id === 'deepseek-v4.1-flash-1017'), '目录已写入磁盘缓存')
}

console.log('\n· 2  首个活号返回 401 时自动顺延到下一个活号')
{
  const okResp = standardOkResponder()
  const { service, pool, calls, logs } = setupHarness({
    accounts: [
      makeAccount({ id: 'bad-1', expiresAt: FUTURE_MS, credValue: makeCredJson({ ak: 'AK_BAD_1', expiresAt: FUTURE_ISO }) }),
      makeAccount({ id: 'good-2', expiresAt: FUTURE_MS, credValue: makeCredJson({ ak: 'AK_GOOD_2', expiresAt: FUTURE_ISO }) }),
    ],
    responder: async (url, ak) => {
      if (ak === 'AK_BAD_1') return jsonResponse({ error: 'unauthorized' }, 401)
      return await okResp(url, ak)
    },
  })

  const models = await service.refreshModels(pool)
  ok(calls.some((c) => c.ak === 'AK_BAD_1') && calls.some((c) => c.ak === 'AK_GOOD_2'),
    '先尝试 AK_BAD_1，失败后顺延 AK_GOOD_2')
  ok(models.some((m) => m.id === 'deepseek-v4.1-flash-1017'), '第二个号成功返回目录')
  ok(service.lastCatalogOutcome?.gatewayOk === true && service.lastCatalogOutcome?.builtinOk === true,
    'lastCatalogOutcome 更新为成功账号的结果')
  ok(logs.info.some((m) => m.includes('bad-1') && m.includes('继续尝试下一个账号')),
    '记录顺延尝试的 info 日志')
}

console.log('\n· 3  停用活号排在启用活号前面：优先用启用号，不触碰停用号')
{
  const { service, pool, calls } = setupHarness({
    accounts: [
      makeAccount({ id: 'dis-1', enabled: false, expiresAt: FUTURE_MS, credValue: makeCredJson({ ak: 'AK_DIS_1', expiresAt: FUTURE_ISO }) }),
      makeAccount({ id: 'ena-2', enabled: true, expiresAt: FUTURE_MS, credValue: makeCredJson({ ak: 'AK_ENA_2', expiresAt: FUTURE_ISO }) }),
    ],
    responder: standardOkResponder(),
  })

  const models = await service.refreshModels(pool)
  const aksUsed = new Set(calls.map((c) => c.ak))
  ok(aksUsed.size === 1 && aksUsed.has('AK_ENA_2'), '启用号成功时不请求停用号', [...aksUsed])
  ok(models.length > 0, '成功返回模型目录')
}

console.log('\n· 4  启用号已过期 + 停用号未过期：跳过过期启用号，回退到停用活号')
{
  const { service, pool, calls } = setupHarness({
    accounts: [
      makeAccount({ id: 'ena-exp', enabled: true, expiresAt: PAST_MS, credValue: makeCredJson({ ak: 'AK_ENA_EXP', expiresAt: PAST_ISO }) }),
      makeAccount({ id: 'dis-live', enabled: false, expiresAt: FUTURE_MS, credValue: makeCredJson({ ak: 'AK_DIS_LIVE', expiresAt: FUTURE_ISO }) }),
    ],
    responder: standardOkResponder(),
  })

  const models = await service.refreshModels(pool)
  const aksUsed = new Set(calls.map((c) => c.ak))
  ok(aksUsed.size === 1 && aksUsed.has('AK_DIS_LIVE'), '跳过过期启用号并回退到停用活号', [...aksUsed])
  ok(models.some((m) => m.id === 'GLM-5.2'), '停用活号成功拉回目录')
}

console.log('\n· 5  全部账号已过期：零请求、返回空数组、outcome 全 false')
{
  const { service, pool, calls } = setupHarness({
    accounts: [
      makeAccount({ id: 'exp-a', expiresAt: PAST_MS, credValue: makeCredJson({ ak: 'AK_EXP_A', expiresAt: PAST_ISO }) }),
      makeAccount({ id: 'exp-b', expiresAt: PAST_MS, credValue: makeCredJson({ ak: 'AK_EXP_B', expiresAt: PAST_ISO }) }),
    ],
    responder: standardOkResponder(),
  })

  const models = await service.refreshModels(pool)
  ok(calls.length === 0, '全部过期时不发任何 HTTP 请求', calls.length)
  ok(models.length === 0, '返回空数组')
  ok(service.lastCatalogOutcome?.gatewayOk === false && service.lastCatalogOutcome?.builtinOk === false,
    'lastCatalogOutcome 为 { gatewayOk: false, builtinOk: false }')
}

console.log('\n· 6  过期判定优先级与缺省不误杀（credential.expires_at > entry.expiresAt > 缺失放行）')
{
  // 6a: 池过期、凭据未过期 → 以凭据为准，放行
  const h6a = setupHarness({
    accounts: [
      makeAccount({ id: 'stale-entry', expiresAt: PAST_MS, credValue: makeCredJson({ ak: 'AK_FRESH_CRED', expiresAt: FUTURE_ISO }) }),
    ],
    responder: standardOkResponder(),
  })
  const m6a = await h6a.service.refreshModels(h6a.pool)
  ok(h6a.calls.some((c) => c.ak === 'AK_FRESH_CRED') && m6a.length > 0,
    '池内 expiresAt 陈旧但凭据 expires_at 未过期时正常拉取')

  // 6b: 凭据缺 expires_at，池内已过期 → 判过期跳过
  const h6b = setupHarness({
    accounts: [
      makeAccount({ id: 'no-cred-exp', expiresAt: PAST_MS, credValue: makeCredJson({ ak: 'AK_NO_CRED_EXP', expiresAt: null }) }),
      makeAccount({ id: 'fallback-live', expiresAt: FUTURE_MS, credValue: makeCredJson({ ak: 'AK_FALLBACK', expiresAt: FUTURE_ISO }) }),
    ],
    responder: standardOkResponder(),
  })
  await h6b.service.refreshModels(h6b.pool)
  const aks6b = new Set(h6b.calls.map((c) => c.ak))
  ok(!aks6b.has('AK_NO_CRED_EXP') && aks6b.has('AK_FALLBACK'),
    '凭据缺 expires_at 时回退池内 expiresAt 判过期并跳过', [...aks6b])

  // 6c: 两者均缺 → 不 fail-closed，正常尝试
  const h6c = setupHarness({
    accounts: [
      makeAccount({ id: 'unknown-exp', expiresAt: undefined, credValue: makeCredJson({ ak: 'AK_UNKNOWN_EXP', expiresAt: null }) }),
    ],
    responder: standardOkResponder(),
  })
  const m6c = await h6c.service.refreshModels(h6c.pool)
  ok(h6c.calls.some((c) => c.ak === 'AK_UNKNOWN_EXP') && m6c.length > 0,
    'expires_at 与 entry.expiresAt 均缺失时不误杀，正常尝试拉取')
}

console.log('\n· 7  相同 STS 三元组去重：重复凭据失败后直接跳到下一组不同凭据')
{
  const okResp = standardOkResponder()
  const { service, pool, calls } = setupHarness({
    accounts: [
      makeAccount({ id: 'dup-1', expiresAt: FUTURE_MS, credValue: makeCredJson({ ak: 'AK_DUP', sk: 'SK_DUP', st: 'ST_DUP', expiresAt: FUTURE_ISO }) }),
      makeAccount({ id: 'dup-2', expiresAt: FUTURE_MS, credValue: makeCredJson({ ak: 'AK_DUP', sk: 'SK_DUP', st: 'ST_DUP', expiresAt: FUTURE_ISO }) }),
      makeAccount({ id: 'uniq-3', expiresAt: FUTURE_MS, credValue: makeCredJson({ ak: 'AK_UNIQ', sk: 'SK_UNIQ', st: 'ST_UNIQ', expiresAt: FUTURE_ISO }) }),
    ],
    responder: async (url, ak) => {
      if (ak === 'AK_DUP') return jsonResponse({ error: 'unauthorized' }, 401)
      return await okResp(url, ak)
    },
  })

  const models = await service.refreshModels(pool)
  const dupGatewayCalls = calls.filter((c) => c.ak === 'AK_DUP' && c.url === OPENGW_GATEWAY_CONFIG_URL).length
  ok(dupGatewayCalls === 1, '重复 STS 三元组仅尝试一次即跳过', dupGatewayCalls)
  ok(calls.some((c) => c.ak === 'AK_UNIQ') && models.length > 0, '随后立即使用 AK_UNIQ 成功拉取')
}

console.log('\n· 8  Outcome 保留：第 1 号返回 200 空列表，第 2 号 401，不被覆盖为 false')
{
  const { service, pool } = setupHarness({
    accounts: [
      makeAccount({ id: 'empty-ok', expiresAt: FUTURE_MS, credValue: makeCredJson({ ak: 'AK_EMPTY_OK', expiresAt: FUTURE_ISO }) }),
      makeAccount({ id: 'fail-401', expiresAt: FUTURE_MS, credValue: makeCredJson({ ak: 'AK_FAIL_401', expiresAt: FUTURE_ISO }) }),
    ],
    responder: async (url, ak) => {
      if (ak === 'AK_EMPTY_OK') {
        if (url === OPENGW_GATEWAY_CONFIG_URL) return jsonResponse({ result: { models: [] } })
        if (url === SNAP_MODEL_BUILTIN_URL) return jsonResponse({ count: 0, builtinModels: [] })
        return jsonResponse({}, 404)
      }
      return jsonResponse({ error: 'unauthorized' }, 401)
    },
  })

  const models = await service.refreshModels(pool)
  ok(models.length === 0, '两号均无模型时返回 []')
  ok(service.lastCatalogOutcome?.gatewayOk === true && service.lastCatalogOutcome?.builtinOk === true,
    'lastCatalogOutcome 保留第 1 号的 { gatewayOk: true, builtinOk: true }，未被第 2 号的 401 覆盖',
    service.lastCatalogOutcome)
}

console.log('\n· 9  第 1 号仅 AgentCenter 有窗（gateway/builtin 均失败），顺延第 2 号取回完整目录')
{
  const okResp = standardOkResponder()
  const { service, pool, calls } = setupHarness({
    accounts: [
      makeAccount({ id: 'win-only', expiresAt: FUTURE_MS, credValue: makeCredJson({ ak: 'AK_WIN_ONLY', expiresAt: FUTURE_ISO }) }),
      makeAccount({ id: 'full-2', expiresAt: FUTURE_MS, credValue: makeCredJson({ ak: 'AK_FULL_2', expiresAt: FUTURE_ISO }) }),
    ],
    responder: async (url, ak) => {
      if (ak === 'AK_WIN_ONLY') {
        if (url === OPENGW_GATEWAY_CONFIG_URL || url === SNAP_MODEL_BUILTIN_URL) {
          return jsonResponse({ error: 'unauthorized' }, 401)
        }
        return await okResp(url, ak)
      }
      return await okResp(url, ak)
    },
  })

  const models = await service.refreshModels(pool)
  ok(calls.some((c) => c.ak === 'AK_FULL_2'), '仅有 windowOnly 条目时不提前停止，继续尝试第 2 个号')
  ok(models.some((m) => m.id === 'deepseek-v4.1-flash-1017' && m.windowOnly !== true),
    '最终返回第 2 个号拉取的完整目录')
  ok(service.lastCatalogOutcome?.gatewayOk === true && service.lastCatalogOutcome?.builtinOk === true,
    'lastCatalogOutcome 为完整成功')
}

console.log('\n· 10  credentials.resolve 抛错时跳过坏账号并继续下一个')
{
  const { service, pool, calls } = setupHarness({
    accounts: [
      makeAccount({ id: 'broken-resolve', expiresAt: FUTURE_MS, credValue: undefined, throwOnResolve: true }),
      makeAccount({ id: 'healthy-2', expiresAt: FUTURE_MS, credValue: makeCredJson({ ak: 'AK_HEALTHY_2', expiresAt: FUTURE_ISO }) }),
    ],
    responder: standardOkResponder(),
  })

  const models = await service.refreshModels(pool)
  ok(calls.some((c) => c.ak === 'AK_HEALTHY_2') && models.length > 0,
    'resolve 抛错不中断遍历，第二个号成功拉取')
}

console.log('\n· 11  firstUsableCredential(pool) 跳过过期号并优先启用号')
{
  const { service, pool } = setupHarness({
    accounts: [
      makeAccount({ id: 'exp', enabled: true, expiresAt: PAST_MS, credValue: makeCredJson({ ak: 'AK_EXP', expiresAt: PAST_ISO }) }),
      makeAccount({ id: 'dis', enabled: false, expiresAt: FUTURE_MS, credValue: makeCredJson({ ak: 'AK_DIS', expiresAt: FUTURE_ISO }) }),
      makeAccount({ id: 'ena', enabled: true, expiresAt: FUTURE_MS, credValue: makeCredJson({ ak: 'AK_ENA', expiresAt: FUTURE_ISO }) }),
    ],
    responder: standardOkResponder(),
  })

  const cred = await service.firstUsableCredential(pool)
  ok(cred?.access_key_id === 'AK_ENA', '跳过过期号并优先返回启用号 AK_ENA', cred?.access_key_id)
}

console.log('\n· 12  stop() 后不发起网络请求也不写缓存')
{
  const { service, pool, calls } = setupHarness({
    accounts: [
      makeAccount({ id: 'live', expiresAt: FUTURE_MS, credValue: makeCredJson({ ak: 'AK_LIVE', expiresAt: FUTURE_ISO }) }),
    ],
    responder: standardOkResponder(),
  })

  service.stop()
  const models = await service.refreshModels(pool)
  ok(models.length === 0 && calls.length === 0, 'stop() 后直接返回 [] 且零网络请求')
  ok(loadModelsCache() === undefined, 'stop() 后不写入磁盘缓存')
}

console.log('\n· 13  persistLogin 先 addAccount 再 refreshModels')
{
  const { service, pool, poolEvents, calls } = setupHarness({
    accounts: [],
    responder: standardOkResponder(),
  })

  const callOrder = []
  const origAdd = pool.addAccount.bind(pool)
  pool.addAccount = async (entry) => {
    callOrder.push('addAccount')
    return await origAdd(entry)
  }
  const origRefresh = service.refreshModels.bind(service)
  service.refreshModels = async (p) => {
    callOrder.push('refreshModels')
    return await origRefresh(p)
  }

  const credStr = makeCredJson({ ak: 'AK_NEW_LOGIN', expiresAt: FUTURE_ISO })
  await service.persistLogin({
    access: credStr,
    expires: FUTURE_MS,
    loginUrl: 'https://example.test/auth',
  }, {
    refName: 'CODEARTS_ACCOUNT_NEW1',
    accountId: 'new1',
    pool,
  })
  // 等待 fire-and-forget 的 refreshModels 完成
  await new Promise((r) => setTimeout(r, 30))

  ok(poolEvents.length === 1 && poolEvents[0].id === 'new1', '已向账号池登记新账号')
  ok(callOrder[0] === 'addAccount' && callOrder[1] === 'refreshModels',
    '调用顺序严格为先 addAccount 后 refreshModels', callOrder)
  ok(calls.some((c) => c.ak === 'AK_NEW_LOGIN'),
    'persistLogin 触发的 refreshModels 能立即看见刚入库的账号凭据')
}

console.log(`\n${failed === 0 ? '✓ 全部通过' : `✗ ${failed} 项失败`}（${total} 项 CodeArts 目录拉取测试）`)
process.exit(failed === 0 ? 0 : 1)
