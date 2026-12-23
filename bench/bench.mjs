/**
 * dsh-codenow 可复现基准（只读，读取本机 ~/.dsh 的真实数据）。
 *
 * 用法：node bench/bench.mjs [--iterations 5] [--json]
 * 环境变量：CODENOW_NATIVE=auto|0|1（与宿主一致，用于对比 JS 回退与 Rust 原生核心）
 *
 * 指标：每次调用的墙钟耗时（首次冷调用 + 多次中位/P95）、进程 RSS 峰值、事件循环延迟 P99。
 */
import { performance, monitorEventLoopDelay } from 'node:perf_hooks'
import { statePayload, sessionsPayload } from '../src/host/payloads.ts'
import { listSessions, readProjection, readSessionEvents } from '../src/host/session.ts'
import { readUsage } from '../src/host/usage.ts'
import { readLeadReceipts } from '../src/host/project.ts'
import { nativeCore } from '../src/host/native.ts'

const args = process.argv.slice(2)
const iterationsArg = args.indexOf('--iterations')
const iterations = iterationsArg >= 0 ? Math.max(1, Number(args[iterationsArg + 1]) || 5) : 5
const asJson = args.includes('--json')

function round(ms) {
  return Math.round(ms * 10) / 10
}

function stats(times) {
  const sorted = [...times].sort((a, b) => a - b)
  const pick = (q) => sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil(sorted.length * q) - 1))]
  return {
    cold: round(times[0]),
    median: round(sorted[Math.floor(sorted.length / 2)]),
    p95: round(pick(0.95)),
    min: round(sorted[0]),
    max: round(sorted[sorted.length - 1]),
  }
}

function bench(fn) {
  const times = []
  for (let i = 0; i < iterations; i += 1) {
    const t0 = performance.now()
    fn()
    times.push(performance.now() - t0)
  }
  return stats(times)
}

// ---- 取样本（只读真实数据）----
let sessions = []
try {
  sessions = listSessions()
} catch {
  sessions = []
}
const largest = [...sessions].sort((a, b) => (b.bytes ?? 0) - (a.bytes ?? 0))[0] ?? null
const roots = sessions
  .filter((row) => !row.parentSession && row.id)
  .sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0))
const leadRoot = roots[0]?.id ?? null
const sample = sessions.slice(0, 40).map((row) => row.id)

const delay = monitorEventLoopDelay({ resolution: 10 })
delay.enable()
const rssStart = process.memoryUsage().rss

const cases = [
  ['statePayload', () => statePayload(null)],
  ['sessionsPayload', () => sessionsPayload({})],
  ['readUsage', () => readUsage()],
  ['listSessions', () => listSessions()],
  ['readProjection x40', () => { for (const id of sample) readProjection(id) }],
  ['readSessionEvents(largest)', () => { if (largest) readSessionEvents(largest.file) }],
  ['readSessionEvents(largest,msg)', () => { if (largest) readSessionEvents(largest.file, new Set(['user/message', 'assistant/message'])) }],
  ['readLeadReceipts', () => { if (leadRoot) readLeadReceipts(leadRoot) }],
]

const rows = []
for (const [name, fn] of cases) {
  try {
    rows.push({ name, ...bench(fn) })
  } catch (error) {
    rows.push({ name, error: String(error?.message ?? error) })
  }
}

delay.disable()
const rssEnd = process.memoryUsage().rss
const meta = {
  node: process.version,
  platform: `${process.platform}-${process.arch}`,
  native: !!nativeCore(),
  nativeMode: String(process.env.CODENOW_NATIVE ?? 'auto'),
  iterations,
  sessions: sessions.length,
  largestSession: largest ? { id: largest.id, bytes: largest.bytes, format: largest.format } : null,
  leadRoot,
  rssStartMB: round(rssStart / 1048576),
  rssEndMB: round(rssEnd / 1048576),
  eventLoopDelayP99Ms: round(delay.percentile(99) / 1e6),
  eventLoopDelayMaxMs: round(delay.max / 1e6),
}

if (asJson) {
  process.stdout.write(JSON.stringify({ meta, rows }, null, 2) + '\n')
} else {
  console.log('dsh-codenow bench')
  console.log(`node ${meta.node}  ${meta.platform}  native=${meta.native} (CODENOW_NATIVE=${meta.nativeMode})  iterations=${iterations}`)
  console.log(`sessions=${meta.sessions}  largest=${meta.largestSession ? `${meta.largestSession.id} ${(meta.largestSession.bytes / 1048576).toFixed(1)}MB` : 'n/a'}  leadRoot=${meta.leadRoot ?? 'n/a'}`)
  console.log(`rss ${meta.rssStartMB}MB → ${meta.rssEndMB}MB  eventLoopDelay p99=${meta.eventLoopDelayP99Ms}ms max=${meta.eventLoopDelayMaxMs}ms`)
  console.log('')
  console.log('case                          cold      median    p95       min       max')
  for (const row of rows) {
    if (row.error) {
      console.log(`${row.name.padEnd(28)}  n/a (${row.error})`)
      continue
    }
    console.log(
      `${row.name.padEnd(28)}  ${String(row.cold).padStart(7)}ms ${String(row.median).padStart(8)}ms ${String(row.p95).padStart(7)}ms ${String(row.min).padStart(7)}ms ${String(row.max).padStart(7)}ms`,
    )
  }
}
