// OfficeAce 目录实时化回归测试：
// - 解析 /v2/models JSON，保留已知模型元数据并纳入上游新增模型（如 deepseek-v4.1-flash-1017）
// - 去重、忽略空 id
// - 缓存 TTL 内不重复请求上游；刷新失败保留旧缓存；冷启动失败返回空数组
// - syncCatalogEntries 与 listAllModels 跟着实时目录走，不再混入已下线的静态旧表

import { installLiveOfficeAceCatalog, parseOfficeAceModelsPayload } from '../src/container.mjs'
import { OfficeAceAdapter } from '../vendor/lib/officeace-adapter.js'

let pass = 0
let fail = 0
const ok = (cond, name, extra = '') => {
  if (cond) {
    pass++
    console.log(`  ✓ ${name}${extra ? `（${extra}）` : ''}`)
  } else {
    fail++
    console.log(`  ✗ ${name}${extra ? `（${extra}）` : ''}`)
  }
}

console.log('OfficeAce 实时目录')

// ── 1. parseOfficeAceModelsPayload：保留已知元数据 + 纳入新增模型 + 去重 ──
{
  const parsed = parseOfficeAceModelsPayload({
    data: [
      { id: 'deepseek-v4.1-flash' },
      { id: 'deepseek-v4.1-flash-1017' },
      { id: 'deepseek-v4.1-flash-1017' },
      { id: 'kimi-k3.1-pro-highspeed', name: 'Kimi K3.1 Pro HS' },
      { id: '' },
      { id: '   ' },
      {},
    ],
  })
  ok(parsed.length === 3, '忽略空 id 并按 exact id 去重', `实际 ${parsed.length}`)
  const ds = parsed.find((m) => m.id === 'deepseek-v4.1-flash')
  ok(ds?.multimodal === true && ds?.contextWindow === 1_048_576, '已知模型保留 multimodal 与 contextWindow')
  ok(ds?.name === 'DeepSeek-V4.1-Flash', '已知模型保留展示名', String(ds?.name))
  const ds1017 = parsed.find((m) => m.id === 'deepseek-v4.1-flash-1017')
  ok(ds1017?.name === 'deepseek-v4.1-flash-1017', '新增模型默认以 id 作为展示名', String(ds1017?.name))
  const kimi = parsed.find((m) => m.id === 'kimi-k3.1-pro-highspeed')
  ok(kimi?.name === 'Kimi K3.1 Pro HS', '上游自带 name 时优先使用', String(kimi?.name))
}

// ── 2. 安装补丁幂等 + 实时拉取 / TTL 缓存 / 失败保留 / 冷启动空返回 ──
{
  const firstInstall = installLiveOfficeAceCatalog(OfficeAceAdapter, {
    fetchModelTokenRates: async () => new Map([['deepseek-v4.1-flash-1017', 0.8]]),
  })
  const secondInstall = installLiveOfficeAceCatalog(OfficeAceAdapter)
  ok(firstInstall === true, '首次安装返回 true')
  ok(secondInstall === false, '重复安装幂等返回 false')

  let now = 1_000_000
  let fetchCalls = 0
  let mode = 'fail'
  const cred = {
    modelAppKey: 'k',
    modelAppSecret: 's',
    maasBaseUrl: 'https://modelgw-test.example.com',
  }
  const adapter = new OfficeAceAdapter({
    probeCredential: async () => cred,
    now: () => now,
    fetchImpl: async (url) => {
      fetchCalls++
      ok(url === 'https://modelgw-test.example.com/v2/models', '请求账号专属 maasBaseUrl 的 /v2/models', url)
      if (mode === 'fail') return new Response('err', { status: 500, headers: { 'content-type': 'text/plain' } })
      return new Response(
        JSON.stringify({
          data: [
            { id: 'deepseek-v4.1-flash' },
            { id: 'deepseek-v4.1-flash-1017' },
            { id: 'glm-5.3-flash' },
          ],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      )
    },
  })

  // 2a. 冷启动失败 → 空目录，不写入 catalogAt
  const cold = await adapter.loadCatalogEntries()
  ok(cold.length === 0, '冷启动失败返回空目录', `实际 ${cold.length}`)
  ok(adapter.catalogAt === 0, '冷启动失败不更新 catalogAt')

  // 2b. 恢复成功 → 拿到实时 3 条，并拼入倍率；未在倍率表里的标出提示语并排在后面
  mode = 'ok'
  const live = await adapter.loadCatalogEntries()
  ok(live.length === 3, '成功拉取实时 3 条模型', `实际 ${live.length}`)
  ok(live[0]?.id === 'deepseek-v4.1-flash-1017', '有倍率（果办客户端官方）模型排在前面', String(live[0]?.id))
  const ds1017 = live.find((m) => m.id === 'deepseek-v4.1-flash-1017')
  ok(ds1017?.name === 'deepseek-v4.1-flash-1017 · x0.8', '实时模型正确拼接倍率', String(ds1017?.name))
  ok(ds1017?.inputModalities?.join(',') === 'text', '未实测多模态的新模型保守报 text')
  const ds = live.find((m) => m.id === 'deepseek-v4.1-flash')
  ok(ds?.inputModalities?.join(',') === 'text,image', '已实测多模态的已知模型保留 image')
  ok(ds?.name?.includes('仅网关返回（果办未列出，可能不可用）'), '不在倍率表里的模型带未列出提示语', String(ds?.name))

  // 2c. syncCatalogEntries 与 listAllModels 跟随实时目录
  const all = adapter.listAllModels()
  ok(all.length === 3 && all.some((m) => m.id === 'deepseek-v4.1-flash-1017'), 'listAllModels 返回实时目录')
  ok(all.find((m) => m.id === 'deepseek-v4.1-flash-1017')?.name === 'deepseek-v4.1-flash-1017 · x0.8', 'listAllModels 携带倍率/提示语')
  ok(!all.some((m) => m.id === 'qwen3-30b-a3b'), 'listAllModels 不再混入不在上游的旧静态条目')
  const synced = adapter.syncCatalogEntries()
  ok(synced.length === 3 && synced.some((m) => m.id === 'glm-5.3-flash'), 'syncCatalogEntries 返回实时目录')

  // 2c2. 夜间优惠提示 + 倍率表为空时不误标「果办未列出」
  const withNight = parseOfficeAceModelsPayload(
    { data: [{ id: 'glm-5.2-router' }, { id: 'deepseek-v4.1-flash-1017' }] },
    undefined,
    new Map([['deepseek-v4.1-flash-1017', { coeff: 0.18, nightCoeff: 0.12 }]]),
  )
  ok(withNight[0]?.id === 'deepseek-v4.1-flash-1017', '夜间优惠模型排序仍靠前')
  ok(withNight[0]?.displayName === 'deepseek-v4.1-flash-1017 · x0.18（夜间 x0.12）', '夜间优惠提示语正确', String(withNight[0]?.displayName))
  ok(withNight[1]?.displayName === 'glm-5.2-router · 仅网关返回（果办未列出，可能不可用）', '非官方模型带未列出提示语', String(withNight[1]?.displayName))

  const noRates = parseOfficeAceModelsPayload(
    { data: [{ id: 'glm-5.2-router' }] },
    undefined,
    new Map(),
  )
  ok(noRates[0]?.displayName === 'glm-5.2-router', '倍率表为空时不误标「果办未列出」', String(noRates[0]?.displayName))

  // 2d. TTL 内不重复请求
  const beforeCalls = fetchCalls
  now += 5 * 60 * 1000
  const cached = await adapter.loadCatalogEntries()
  ok(fetchCalls === beforeCalls, '20 分钟 TTL 内命中缓存不重打上游')
  ok(cached.length === 3, 'TTL 缓存返回完整实时目录')

  // 2e. TTL 到期后失败 → 保留旧缓存，不清空目录
  now += 25 * 60 * 1000
  mode = 'fail'
  const staleOk = await adapter.loadCatalogEntries()
  ok(fetchCalls === beforeCalls + 1, 'TTL 到期后重新请求上游')
  ok(staleOk.length === 3 && staleOk.some((m) => m.id === 'deepseek-v4.1-flash-1017'), '刷新失败保留旧实时目录')
}

console.log(`\n${fail === 0 ? '✓ 全部通过' : '✗ 有失败'}（${pass + fail} 项）`)
process.exit(fail === 0 ? 0 : 1)
