// bench/bench-100x.mjs — 「提速 100 倍」目标判定基准。
//
// 口径（与 scripts/lead-bench.mjs 完全一致，避免另立数字）：
//   baseline  = 重构前备份（.codenow-backup-20261223-164552/src/host，纯 JS）
//   current   = 当前 src/host（Rust native 核心开启，CODENOW_NATIVE=auto）
//   coldFirstCallMs：fresh 子进程、空缓存下第一次调用端点的纯执行耗时（中位数）
//   warmCachedMs ：同进程预热 2 次后连续 9 次调用的中位数（含插件结果缓存，代表 UI RPC 常态）
//
// 判定：speedup = baseline / current。≥100 记 pass（100× 达标），否则记 miss。
//   - cold 达标：单次冷调用端到端加速 ≥100×
//   - warm 达标：热路径（缓存命中）加速 ≥100×
// 用法：node bench/bench-100x.mjs [--reuse]   --reuse 复用 bench/lead-bench.json 不重跑
import fs from 'node:fs'
import { execFileSync } from 'node:child_process'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)))
const LEAD = join(ROOT, 'bench', 'lead-bench.json')
const OUT = join(ROOT, 'bench', 'bench-100x-result.json')
const TARGET = 100

const reuse = process.argv.includes('--reuse')
if (!reuse || !fs.existsSync(LEAD)) {
  console.log('running scripts/lead-bench.mjs (base-js vs cur-native)...')
  const args = [join(ROOT, 'scripts', 'lead-bench.mjs'), '--targets=base-js,cur-native']
  execFileSync(process.execPath, args, { cwd: ROOT, stdio: 'inherit', timeout: 30 * 60 * 1000 })
}
const data = JSON.parse(fs.readFileSync(LEAD, 'utf8'))
const base = data.results['base-js'] || {}
const cur = data.results['cur-native'] || {}

const endpointNames = Object.keys(base).filter((k) => cur[k])
const rows = []
for (const ep of endpointNames) {
  const b = base[ep]
  const c = cur[ep]
  const cold = +(b.coldFirstCallMs / Math.max(c.coldFirstCallMs, 1e-6)).toFixed(2)
  const warm = +(b.warmCachedMs / Math.max(c.warmCachedMs, 1e-6)).toFixed(2)
  rows.push({
    endpoint: ep,
    baselineColdMs: b.coldFirstCallMs,
    currentColdMs: c.coldFirstCallMs,
    coldSpeedup: cold,
    baselineWarmMs: b.warmCachedMs,
    currentWarmMs: c.warmCachedMs,
    warmSpeedup: warm,
    coldHit: cold >= TARGET,
    warmHit: warm >= TARGET,
  })
}
const maxCold = Math.max(...rows.map((r) => r.coldSpeedup))
const maxWarm = Math.max(...rows.map((r) => r.warmSpeedup))
const report = {
  generatedAt: new Date().toISOString(),
  target: `${TARGET}x`,
  metric: {
    baseline: 'backup src/host (pure JS, CODENOW_NATIVE=0)',
    current: 'working tree src/host + native core (CODENOW_NATIVE=auto)',
    cold: 'fresh node process, empty caches, first call, median of N runs (N from lead-bench meta)',
    warm: '2 warmups + median of 9 timed calls (plugin result cache active)',
    speedup: 'baseline / current',
  },
  environment: data.meta,
  summary: {
    endpoints: rows.length,
    coldHit: rows.filter((r) => r.coldHit).map((r) => r.endpoint),
    warmHit: rows.filter((r) => r.warmHit).map((r) => r.endpoint),
    maxColdSpeedup: maxCold,
    maxWarmSpeedup: maxWarm,
    targetReachedCold: maxCold >= TARGET,
    targetReachedWarm: maxWarm >= TARGET,
  },
  rows,
  verdict:
    maxCold >= TARGET
      ? 'cold path reaches 100x on at least one endpoint'
      : `cold path max ${maxCold}x < 100x; ${rows.filter((r) => r.warmHit).length} warm/cached path(s) reach 100x (${rows
          .filter((r) => r.warmHit)
          .map((r) => r.endpoint)
          .join(', ') || 'none'})`,
}
fs.writeFileSync(OUT, JSON.stringify(report, null, 2) + '\n', 'utf8')
console.log(JSON.stringify(report.summary, null, 2))
console.log('verdict:', report.verdict)
console.log('saved', OUT)
