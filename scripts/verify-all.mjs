#!/usr/bin/env node
/**
 * 一键串行验收：build → typecheck → code-metrics 对比基线 → npm test（CODENOW_NATIVE=auto/0/1）
 * → 自检（CODENOW_NATIVE=auto/0）→ formal/prove.mjs → 可选 bench。
 *
 * 用法（在插件根目录或任意目录执行均可）：
 *   node scripts/verify-all.mjs [--out <jsonPath>] [--skip-build] [--strict-size] [--bench]
 * 参数：
 *   --out <path>     JSON 报告路径（默认 <插件根>/bench/verify-all-result.json）
 *   --skip-build     跳过 build（结果记为 SKIPPED，不阻塞后续步骤）
 *   --strict-size    开启后，NLOC/语句数/字节数 三项 ≥50% 缩减阈值未达标会使 metrics 步骤失败
 *   --bench          额外执行 node bench/bench-100x.mjs（默认关闭，记录为 NOT_RUN）
 * 退出码：所有必需步骤通过（含 formal/prove.mjs 必须存在且 exit 0）为 0，否则为 1。
 */
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const argv = process.argv.slice(2)
const hasFlag = (name) => argv.includes(name)
const valueFlag = (name, fallback) => {
  const i = argv.indexOf(name)
  return i >= 0 && argv[i + 1] ? path.resolve(argv[i + 1]) : fallback
}
const outPath = valueFlag('--out', path.join(root, 'bench', 'verify-all-result.json'))
const skipBuild = hasFlag('--skip-build')
const strictSize = hasFlag('--strict-size')
const runBench = hasFlag('--bench')
const startedAt = Date.now()

const tailText = (text, lines = 14) => String(text || '').trim().split(/\r?\n/).filter(Boolean).slice(-lines).join('\n')

function run(name, command, args, extraEnv = {}, tailLines = 14) {
  const started = Date.now()
  const useShell = command === 'npm' && process.platform === 'win32'
  const printable = command === process.execPath ? ['node', ...args].join(' ') : [command, ...args].join(' ')
  const r = spawnSync(useShell ? printable : command, useShell ? [] : args, {
    cwd: root,
    env: { ...process.env, ...extraEnv },
    encoding: 'utf8',
    shell: useShell,
    maxBuffer: 64 * 1024 * 1024,
  })
  const combined = `${r.stdout || ''}\n${r.stderr || ''}`
  return {
    name,
    command: printable,
    status: r.status === 0 ? 'PASS' : 'FAIL',
    exitCode: r.status,
    durationMs: Date.now() - started,
    summary: r.error ? String(r.error.message) : `exit ${r.status}`,
    tail: tailText(combined, tailLines),
    output: combined,
  }
}

const clean = (step, extra = {}) => {
  const { output, ...rest } = step
  return { ...rest, ...extra }
}
const skippedStep = (name, command, summary, status = 'SKIPPED') => ({
  name, command, status, exitCode: null, durationMs: 0, summary, tail: '',
})

const baselineMetricsPath = path.join(root, '..', '.codenow-backup-20261223-164552', 'baseline-code-metrics.json')
const steps = []
const byName = {}
const record = (s) => {
  const c = s.output !== undefined ? clean(s) : s
  steps.push(c)
  byName[c.name] = c
  console.log(`[${c.status}] ${c.name} (${c.durationMs} ms, exit=${c.exitCode}) — ${c.summary}`)
  return c
}

// 1. build（失败即快速停止后续步骤）
if (skipBuild) record(skippedStep('build', 'npm run build', '--skip-build 指定跳过'))
else {
  const b = record(run('build', 'npm', ['run', 'build'], {}, 20))
  if (b.status !== 'PASS') {
    const restNames = [
      ['typecheck', 'npm run typecheck'],
      ['metrics', 'node scripts/code-metrics.mjs --json'],
      ['test-CODENOW_NATIVE=auto', 'npm test'],
      ['test-CODENOW_NATIVE=0', 'npm test'],
      ['test-CODENOW_NATIVE=1', 'npm test'],
      ['selfcheck-CODENOW_NATIVE=auto', 'node index.js'],
      ['selfcheck-CODENOW_NATIVE=0', 'node index.js'],
      ['formal', 'node formal/prove.mjs'],
    ]
    for (const [n, c] of restNames) record(skippedStep(n, c, 'build 失败，快速停止'))
    record(skippedStep('bench', 'node bench/bench-100x.mjs', runBench ? 'build 失败，跳过' : '未传 --bench', 'NOT_RUN'))
  }
}

if (!byName.build || byName.build.status !== 'FAIL') {
  // 2. typecheck
  record(run('typecheck', 'npm', ['run', 'typecheck']))

  // 3. code-metrics 对比基线
  const m = run('metrics', process.execPath, ['scripts/code-metrics.mjs', '--json'])
  let current = null
  try { current = JSON.parse(m.output.slice(m.output.indexOf('{'))).totals } catch { /* 下方记录失败 */ }
  const baseline = fs.existsSync(baselineMetricsPath)
    ? JSON.parse(fs.readFileSync(baselineMetricsPath, 'utf8')).totals
    : null
  const red = (b, c) => (b > 0 && typeof c === 'number' ? (b - c) / b : 0)
  const nlocReduction = current && baseline ? red(baseline.nloc, current.nloc) : 0
  const statementReduction = current && baseline ? red(baseline.statements, current.statements) : 0
  const bytesReduction = current && baseline ? red(baseline.bytes, current.bytes) : 0
  const half = { nloc: nlocReduction >= 0.5, statements: statementReduction >= 0.5, bytes: bytesReduction >= 0.5 }
  m.status = m.exitCode === 0 && current && baseline && (!strictSize || (half.nloc && half.statements && half.bytes)) ? 'PASS' : 'FAIL'
  m.summary = `nloc ${(nlocReduction * 100).toFixed(1)}% / stmts ${(statementReduction * 100).toFixed(1)}% / bytes ${(bytesReduction * 100).toFixed(1)}%${strictSize ? '（strict-size 已生效）' : '（阈值仅供参考）'}`
  m.tail = [m.tail, JSON.stringify({ baseline, current })].filter(Boolean).join('\n')
  record(m)
  byName.metrics.thresholds = {
    baseline, current, nlocReduction, statementReduction, bytesReduction, halfMet: half, strictSizeApplied: strictSize,
  }

  // 4. npm test × 3（CODENOW_NATIVE=auto/0/1）
  for (const mode of ['auto', '0', '1']) {
    const t = run(`test-CODENOW_NATIVE=${mode}`, 'npm', ['test'], { CODENOW_NATIVE: mode }, 30)
    const pass = [...t.output.matchAll(/^[#ℹ] pass (\d+)$/gm)].at(-1)?.[1]
    const fail = [...t.output.matchAll(/^[#ℹ] fail (\d+)$/gm)].at(-1)?.[1]
    t.status = t.exitCode === 0 && fail === '0' ? 'PASS' : 'FAIL'
    t.summary = `CODENOW_NATIVE=${mode} pass=${pass ?? '?'} fail=${fail ?? '?'}`
    const lines = t.output.split(/\r?\n/).filter((l) => /^(not ok|✖|# (fail|pass|tests|duration_ms)|# Subtest:|ℹ (fail|pass|tests|duration_ms))/.test(l))
    t.tail = tailText((lines.length ? lines.join('\n') : '') + '\n' + tailText(t.tail, 8), 24)
    record(t)
  }

  // 5. 自检（CODENOW_NATIVE=auto/0）
  for (const mode of ['auto', '0']) {
    const s = run(`selfcheck-CODENOW_NATIVE=${mode}`, process.execPath, ['index.js'], { CODENOW_NATIVE: mode }, 40)
    const summaryLine = s.output.split(/\r?\n/).find((l) => l.includes('codenow 自检：')) || ''
    const failLines = s.output.split(/\r?\n/).filter((l) => l.startsWith('FAIL '))
    s.status = s.exitCode === 0 && / 0 失败（/.test(summaryLine) && failLines.length === 0 ? 'PASS' : 'FAIL'
    s.summary = summaryLine || `exit ${s.exitCode}`
    s.tail = [...s.output.split(/\r?\n/).filter((l) => l.startsWith('未验证')), ...failLines, summaryLine].filter(Boolean).join('\n')
    record(s)
  }

  // 6. formal/prove.mjs 必须存在且 exit 0
  const formalScript = path.join(root, 'formal', 'prove.mjs')
  if (fs.existsSync(formalScript)) record(run('formal', process.execPath, ['formal/prove.mjs'], {}, 20))
  else record(skippedStep('formal', 'node formal/prove.mjs', '缺少 formal/prove.mjs（必需）', 'MISSING'))

  // 7. 可选 bench
  if (runBench) {
    const benchScript = path.join(root, 'bench', 'bench-100x.mjs')
    if (fs.existsSync(benchScript)) record(run('bench', process.execPath, ['bench/bench-100x.mjs'], {}, 20))
    else record(skippedStep('bench', 'node bench/bench-100x.mjs', '缺少 bench/bench-100x.mjs', 'MISSING'))
  } else record(skippedStep('bench', 'node bench/bench-100x.mjs', '默认不运行（传 --bench 开启）', 'NOT_RUN'))
}

const passOrSkip = (n) => byName[n]?.status === 'PASS' || byName[n]?.status === 'SKIPPED'
const formalOk = byName.formal?.status === 'PASS'
const metricsStep = byName.metrics
const testsOk = ['auto', '0', '1'].every((m) => byName[`test-CODENOW_NATIVE=${m}`]?.status === 'PASS')
const selfcheckOk = ['auto', '0'].every((m) => byName[`selfcheck-CODENOW_NATIVE=${m}`]?.status === 'PASS')
const benchOk = !runBench || byName.bench?.status === 'PASS'
const ok = Boolean(
  byName.build && passOrSkip('build') && byName.typecheck?.status === 'PASS' &&
  metricsStep?.status === 'PASS' && testsOk && selfcheckOk && formalOk && benchOk,
)

const report = {
  ok,
  formalOk,
  strictSize,
  skipBuild,
  durationMs: Date.now() - startedAt,
  root,
  metrics: metricsStep?.thresholds ?? null,
  steps,
}

fs.mkdirSync(path.dirname(outPath), { recursive: true })
fs.writeFileSync(outPath, JSON.stringify(report, null, 2) + '\n', 'utf8')

console.log('\n步骤汇总：')
for (const s of steps) console.log(`${s.status.padEnd(8)} ${s.name.padEnd(30)} ${String(s.durationMs).padStart(7)} ms  ${s.summary}`)
if (report.metrics?.current && report.metrics?.baseline) {
  const { baseline, current, nlocReduction, statementReduction, bytesReduction } = report.metrics
  console.log(`metrics：NLOC ${baseline.nloc}→${current.nloc}（-${(nlocReduction * 100).toFixed(1)}%），statements ${baseline.statements}→${current.statements}（-${(statementReduction * 100).toFixed(1)}%），bytes ${baseline.bytes}→${current.bytes}（-${(bytesReduction * 100).toFixed(1)}%）`)
}
console.log(`总体结果：${ok ? 'PASS' : 'FAIL'}（formalOk=${formalOk}）→ ${outPath}`)
process.exitCode = ok ? 0 : 1
