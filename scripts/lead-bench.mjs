// Lead 独立端到端基准：基线纯 JS（CODENOW_NATIVE=0） vs 当前纯 JS（0） vs 当前原生（auto）。
// 指标定义（不把缓存命中冒充计算提速、不把模块 import 混进执行耗时，二者分列）：
//   coldFirstCallMs：每个子进程 import 后第一次调用端点的纯执行耗时（全新进程缓存为空），取 N 次中位数。
//   warmCachedMs：同一进程预热 2 次后连续 9 次调用的中位数（含插件自身结果缓存，代表 UI RPC 常态响应）。
//   parity：基线/当前输出规范化后是否逐字节相等（功能不退化的独立校验）。
import { symlinkSync, existsSync, cpSync, writeFileSync, rmSync, mkdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { tmpdir, cpus } from 'node:os'
import { fileURLToPath } from 'node:url'
import { execFileSync } from 'node:child_process'

export const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)))
export const BACKUP = process.env.CODENOW_BENCH_BACKUP || 'D:\\source code\\极源科技Dsh插件\\.codenow-backup-20261223-164552'
export const BIG_ID = 'session-ba75f8f6-0876-441f-8271-3f08f76891f3'

export function makeBasePkg() {
  const dir = join(tmpdir(), 'cn-baseline-pkg')
  mkdirSync(dir, { recursive: true })
  const hostDst = join(dir, 'src', 'host')
  rmSync(hostDst, { recursive: true, force: true })
  cpSync(join(BACKUP, 'src', 'host'), hostDst, { recursive: true })
  for (const name of ['assets', 'native', 'bin']) {
    const link = join(dir, name)
    const target = join(ROOT, name)
    if (existsSync(target) && !existsSync(link)) symlinkSync(target, link, 'junction')
  }
  return dir
}

const TARGETS = {
  'base-js': { src: 'base', native: '0' },
  'cur-js': { src: 'cur', native: '0' },
  'cur-native': { src: 'cur', native: 'auto' },
}
const ENDPOINTS = ['stateNull', 'sessionsFirst', 'sessionsUsage', 'usage', 'listSessions', 'scanChild', 'chatBig', 'tasksBig', 'rpcState', 'rpcLive']

const CHILD = `
import { pathToFileURL } from 'node:url'
function digestOf(v) {
  const clean = (x) => {
    if (x instanceof Map) return { __map: [...x.entries()].map(([k, e]) => [k, clean(e)]).sort((a, b) => JSON.stringify(a[0]).localeCompare(JSON.stringify(b[0]))) }
    if (Array.isArray(x)) return x.map(clean)
    if (x && typeof x === 'object') {
      const o = {}
      for (const k of Object.keys(x).sort()) {
        if (['mtimeMs', 'fetchedAt', 'generatedAt'].includes(k)) continue
        o[k] = clean(x[k])
      }
      return o
    }
    return x
  }
  return JSON.stringify(clean(v))
}
const [side, mode, target] = [process.argv[1], process.argv[2], process.argv[3]]
const dir = (side === 'base' ? process.env.CN_BENCH_BASE_DIR : process.env.CN_BENCH_CUR_DIR) + '/src/host/'
const imp = (f) => import(pathToFileURL(dir + f).href)
const [payloads, session, usage, sweep, rpc] = await Promise.all([imp('payloads.ts'), imp('session.ts'), imp('usage.ts'), imp('sweep.ts'), imp('rpc.ts')])
const BIG = ${JSON.stringify(BIG_ID)}
const fns = {
  stateNull: () => payloads.statePayload(null),
  sessionsFirst: () => payloads.sessionsPayload({}),
  sessionsUsage: () => payloads.sessionsPayload({ withUsage: true }),
  usage: () => usage.readUsage(),
  listSessions: () => session.listSessions(),
  scanChild: () => sweep.scanChildSessions(),
  chatBig: () => rpc.handle('chat', { sessionId: BIG, limit: 50 }),
  tasksBig: () => rpc.handle('tasks', { sessionId: BIG }),
  rpcState: () => rpc.handle('state', {}),
  rpcLive: () => rpc.handle('live', {}),
}
const fn = fns[target]
if (mode === 'cold') {
  const t0 = performance.now()
  const out = await fn()
  const ms = performance.now() - t0
  process.stdout.write(JSON.stringify({ ms, digest: digestOf(out) }))
} else {
  await fn(); await fn()
  const times = []
  for (let i = 0; i < 9; i++) {
    const s0 = performance.now()
    await fn()
    times.push(performance.now() - s0)
  }
  times.sort((a, b) => a - b)
  process.stdout.write(JSON.stringify({ warmMs: times[4] }))
}
`

function median(arr) {
  const s = [...arr].sort((a, b) => a - b)
  return s[Math.floor(s.length / 2)]
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  makeBasePkg()
  const smoke = process.argv.includes('--smoke')
  const coldRuns = smoke ? 2 : 7
  const only = process.argv.find((a) => a.startsWith('--targets='))?.slice(10)?.split(',') || Object.keys(TARGETS)
  const eps = process.argv.find((a) => a.startsWith('--endpoints='))?.slice(12)?.split(',') || ENDPOINTS
  const report = {
    meta: {
      node: process.version,
      cpu: cpus()[0]?.model,
      logicalCores: cpus().length,
      platform: `${process.platform}-${process.arch}`,
      tz: Intl.DateTimeFormat().resolvedOptions().timeZone,
      coldRuns,
      metrics: {
        coldFirstCallMs: `fresh process, empty caches, median of ${coldRuns}`,
        warmCachedMs: '2 warmups + median of 9 timed calls (includes plugin caches)',
      },
      timestamp: new Date().toISOString(),
    },
    results: {},
    parity: {},
  }
  for (const t of only) report.results[t] = {}
  const makeEnv = (t) => ({
    ...process.env,
    CODENOW_NATIVE: TARGETS[t].native,
    CN_BENCH_BASE_DIR: join(tmpdir(), 'cn-baseline-pkg').replace(/\\/g, '/'),
    CN_BENCH_CUR_DIR: ROOT.replace(/\\/g, '/'),
  })
  const runOne = (t, mode, ep) => JSON.parse(execFileSync(process.execPath, ['--input-type=module', '-e', CHILD, t === 'base-js' ? 'base' : 'cur', mode, ep], {
    env: makeEnv(t), encoding: 'utf8', timeout: 120000, maxBuffer: 256 * 1024 * 1024,
  }))
  for (const ep of eps) {
    for (const t of only) {
      const cold = []
      for (let r = 0; r < coldRuns; r++) cold.push(runOne(t, 'cold', ep).ms)
      const w = runOne(t, 'warm', ep)
      report.results[t][ep] = {
        coldFirstCallMs: Math.round(median(cold) * 100) / 100,
        coldAllMs: cold.map((x) => Math.round(x * 100) / 100),
        warmCachedMs: Math.round(w.warmMs * 100) / 100,
      }
    }
    // 成对背靠背比对（账本/会话文件在实时写入，隔几秒比可能撞上真实数据变化；最多重试 3 次）
    report.parity[ep] = {}
    for (const [label, a, b] of [['base==cur-js', 'base-js', 'cur-js'], ['base==cur-native', 'base-js', 'cur-native']]) {
      if (!only.includes(a) || !only.includes(b)) continue
      let ok = false
      for (let attempt = 0; attempt < 3 && !ok; attempt++) {
        const da = runOne(a, 'cold', ep).digest
        const db = runOne(b, 'cold', ep).digest
        ok = da === db
      }
      report.parity[ep][label] = ok
    }
  }
  for (const [key, a, b] of [['speedupBaseToCurJs', 'base-js', 'cur-js'], ['speedupBaseToNative', 'base-js', 'cur-native']]) {
    if (!only.includes(a) || !only.includes(b)) continue
    report[key] = {}
    for (const ep of eps) {
      const x = report.results[a]?.[ep], y = report.results[b]?.[ep]
      if (!x || !y) continue
      report[key][ep] = {
        cold: +(x.coldFirstCallMs / Math.max(y.coldFirstCallMs, 1e-6)).toFixed(2),
        warm: +(x.warmCachedMs / Math.max(y.warmCachedMs, 1e-6)).toFixed(2),
      }
    }
  }
  const outFile = join(ROOT, 'bench', smoke ? 'lead-bench-smoke.json' : 'lead-bench.json')
  writeFileSync(outFile, JSON.stringify(report, null, 2))
  console.log(JSON.stringify({ results: report.results, speedupBaseToCurJs: report.speedupBaseToCurJs, speedupBaseToNative: report.speedupBaseToNative, parity: report.parity }, null, 2))
  console.error('saved', outFile)
}
