// scripts/verify-properties.mjs — 反向验证（mutation testing）：
// 把历史 Bug 修回去（注入变异），确认对应的属性测试会失败 —— 证明测试不是空断言。
// 做法：在 %TEMP% 下复制一份 src/ + tests/ + package.json（node_modules 走 junction），
//       对副本做单点字符串替换变异，再跑对应 BUG 的测试，期望它失败。
// 用法：node scripts/verify-properties.mjs [--out bench/property-mutation-result.json]
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(fileURLToPath(new URL('..', import.meta.url)))
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cn-mutate-'))

function copyTree(src, dst) {
  fs.cpSync(src, dst, { recursive: true })
}
copyTree(path.join(ROOT, 'src'), path.join(tmp, 'src'))
copyTree(path.join(ROOT, 'tests'), path.join(tmp, 'tests'))
fs.copyFileSync(path.join(ROOT, 'package.json'), path.join(tmp, 'package.json'))
fs.symlinkSync(path.join(ROOT, 'node_modules'), path.join(tmp, 'node_modules'), 'junction')
if (fs.existsSync(path.join(ROOT, 'formal'))) copyTree(path.join(ROOT, 'formal'), path.join(tmp, 'formal'))

/** @type {{bug:string, file:string, from:string, to:string, note:string}[]} */
const MUTATIONS = [
  {
    bug: 'BUG-10', file: 'src/host/coordination.ts',
    from: 'return Number.isInteger(requested) && requested > 0 ? Math.min(requested, CHAT_LIMIT_MAX) : CHAT_LIMIT_DEFAULT',
    to: 'return Number.isInteger(requested) && requested > 0 ? requested : CHAT_LIMIT_DEFAULT',
    note: 'chatLimit 不再封顶 500（旧 Bug：上限失效）',
  },
  {
    bug: 'BUG-16', file: 'src/host/autonomy.ts',
    from: "return /^[A-Za-z0-9_-]{1,128}$/.test(id) ? `session-${id}` : null",
    to: "return /^[\\s\\S]{0,128}$/.test(id) ? `session-${id}` : null",
    note: 'safeRoot 字符白名单放宽（旧 Bug：路径穿越/非法字符被接受）',
  },
  {
    bug: 'BUG-04', file: 'src/host/sweep.ts',
    from: "export const SETTLED_TAIL_TYPES = new Set(['turn/end'])",
    to: "export const SETTLED_TAIL_TYPES = new Set(['turn/end', 'session/end-seed'])",
    note: 'tailSettled 白名单误收 session/end-seed（旧 Bug）',
  },
  {
    bug: 'BUG-05', file: 'src/host/sweep.ts',
    from: "return row.tailSettled ? null : 'tailUnsettled'",
    to: 'return null',
    note: 'planSweep 不检查收尾（旧 Bug：未收尾会话会被回收）',
  },
  {
    bug: 'BUG-05', file: 'src/host/sweep.ts',
    from: "if (row.mode !== 'one-shot') return row.mode === 'continuable' ? 'continuable' : 'modeUnknown'",
    to: "if (row.mode === 'never') return 'modeUnknown'",
    note: 'planSweep 放行 continuable 子会话（旧 Bug：可继续会话被回收）',
  },
  {
    bug: 'BUG-12', file: 'src/host/coordination.ts',
    from: "tasks: board.filter((task) => strOr(task?.status) !== 'deleted'),",
    to: 'tasks: board.slice(),',
    note: 'toCoordination 不过滤 deleted 任务（旧 Bug）',
  },
]

const results = []
for (const m of MUTATIONS) {
  const target = path.join(tmp, m.file)
  const original = fs.readFileSync(target, 'utf8')
  const first = original.indexOf(m.from)
  if (first === -1) {
    results.push({ ...m, outcome: 'not-applied', detail: 'from-string 未找到' })
    console.log(`[SKIP] ${m.bug} (${m.file}) — from-string 未找到：${m.note}`)
    continue
  }
  const mutated = original.slice(0, first) + m.to + original.slice(first + m.from.length)
  fs.writeFileSync(target, mutated, 'utf8')
  let failed = false
  let output = ''
  try {
    output = execFileSync(process.execPath, ['--test', '--test-name-pattern', m.bug, path.join(tmp, 'tests/property/bug-properties.test.mjs')], {
      cwd: tmp, encoding: 'utf8', timeout: 300000, stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, DSH_HOME: path.join(tmp, 'dsh-home-mutation') },
    })
    failed = false
  } catch (e) {
    failed = true
    output = String(e.stdout ?? '') + String(e.stderr ?? '')
  }
  fs.writeFileSync(target, original, 'utf8')
  const caught = failed
  results.push({
    bug: m.bug, file: m.file, note: m.note, outcome: caught ? 'caught' : 'not-caught',
    detail: caught ? output.split('\n').filter((l) => l.includes('not ok') || l.includes('AssertionError')).slice(0, 3).join(' | ').slice(0, 400) : '测试在变异下仍然通过',
  })
  console.log(`[${caught ? 'CAUGHT' : 'MISSED'}] ${m.bug} ${m.file} — ${m.note}`)
}

const summary = {
  generatedAt: new Date().toISOString(),
  total: results.length,
  caught: results.filter((r) => r.outcome === 'caught').length,
  missed: results.filter((r) => r.outcome === 'not-caught').length,
  notApplied: results.filter((r) => r.outcome === 'not-applied').length,
  mutations: results,
}
const outPath = path.join(ROOT, 'bench', 'property-mutation-result.json')
fs.writeFileSync(outPath, JSON.stringify(summary, null, 2) + '\n', 'utf8')
fs.rmSync(tmp, { recursive: true, force: true })
console.log(`\n反向验证：${summary.caught}/${summary.total} 变异被属性测试捕获（missed=${summary.missed}, not-applied=${summary.notApplied}）`)
console.log('saved', outPath)
process.exit(summary.missed === 0 && summary.notApplied === 0 ? 0 : 1)
