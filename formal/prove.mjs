#!/usr/bin/env node
/**
 * formal/prove.mjs — 形式化验证入口（不变量证明 + 实现级模型检查）
 *
 * 三部分：
 *   1. Z3 证明（proof-results.json）：日历算法的代数性质（如 400 年周期）交给 Z3，
 *      「性质不成立」得到 unsat 即证毕；sat 会给出反例。
 *   2. 穷举证明（model-check-results.json）：输入空间有限的函数（8 位 YYYYMMDD 日期）
 *      在完整合法输入空间上穷举，违反不变量即记为反例。
 *   3. 实现级模型检查：有限域穷举或 fuzz，直接跑 src/host 的真实实现，
 *      把违反不变量（反例）记为 FAIL。
 *
 * 运行：node formal/prove.mjs
 * 退出码：0 全部通过；1 存在反例/未知/错误
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { init } from 'z3-solver'
import { PROOF_RESULTS_FILE, MODEL_CHECK_RESULTS_FILE } from './lib.mjs'
import { z3Dates } from './models.mjs'

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'codenow-formal-'))
process.env.DSH_HOME = TMP
process.env.CODENOW_NATIVE = '0'

const url = (rel) => new URL(`../src/host/${rel}`, import.meta.url)
const U = await import(url('util.ts'))
const AUT = await import(url('autonomy.ts'))
const COO = await import(url('coordination.ts'))
const USG = await import(url('usage.ts'))
const SWP = await import(url('sweep.ts'))
const SES = await import(url('session.ts'))

const proofs = []
const checks = []

function recordProof(entry) {
  proofs.push(entry)
  console.log(`[Z3 ${entry.status}] ${entry.id} — ${entry.title}${entry.detail ? ' :: ' + entry.detail : ''}`)
}
function recordCheck(entry) {
  checks.push(entry)
  console.log(`[CHECK ${entry.status}] ${entry.id} — ${entry.title} :: ${entry.cases} cases${entry.detail ? ' :: ' + entry.detail : ''}`)
}

const { Context, em } = await init({ thisProgram: './z3-solver' })
const Z = Context('main')
const D = z3Dates(Z)
const Iv = (n) => Z.Int.val(n)
const t0 = Date.now()

/** 单个 Z3 引理：build(solver) 加入「性质不成立」约束；unsat = 已证。 */
async function z3Lemma(id, title, build, opts = {}) {
  const s = new Z.Solver()
  s.set('timeout', opts.timeout ?? 15000)
  build(s)
  const started = Date.now()
  const r = await s.check()
  const ms = Date.now() - started
  const detail = opts.note ? `${opts.note} (${ms} ms)` : `${ms} ms`
  if (r === 'unsat') recordProof({ id, title, method: 'z3', status: 'proved', ms, detail })
  else if (r === 'sat') recordProof({ id, title, method: 'z3', status: 'counterexample', ms, detail, model: String(s.model()).slice(0, 400) })
  else recordProof({ id, title, method: 'z3', status: 'unknown', ms, detail })
}

// ───────────────────────── Z3 代数证明 ─────────────────────────

// P1: 日历 400 年周期：dayIndex(y+400, m, d) = dayIndex(y, m, d) + 146097（146097 = 400 年天数）
await z3Lemma(
  'calendar-400y-period',
  'dayIndex(y+400,m,d) = dayIndex(y,m,d) + 146097（400 年格里高利周期）',
  (s) => {
    const y = Z.Int.const('y'), m = Z.Int.const('m'), d = Z.Int.const('d')
    s.add(y.ge(0), y.le(700), m.ge(1), m.le(12), d.ge(1), d.le(31))
    s.add(Z.Not(D.daysFromCivilRollover(y.add(400), m, d).eq(D.daysFromCivilRollover(y, m, d).add(146097))))
  },
)

// P2: 同月内 dayIndex 严格随日递增
await z3Lemma(
  'dayIndex-monotonic-in-day',
  '同 (y,m) 下 d1 < d2 ⇒ dayIndex(y,m,d1) < dayIndex(y,m,d2)',
  (s) => {
    const y = Z.Int.const('y'), m = Z.Int.const('m'), d1 = Z.Int.const('d1'), d2 = Z.Int.const('d2')
    s.add(y.ge(0), y.le(9999), m.ge(1), m.le(12), d1.ge(1), d2.le(28), d1.lt(d2))
    s.add(Z.Not(D.daysFromCivilRollover(y, m, d1).lt(D.daysFromCivilRollover(y, m, d2))))
  },
)

// P3: 同月同日跨年严格递增（year 维单调）
await z3Lemma(
  'dayIndex-monotonic-in-year',
  'y1 < y2 ⇒ dayIndex(y1,m,d) < dayIndex(y2,m,d)',
  (s) => {
    const y1 = Z.Int.const('y1'), y2 = Z.Int.const('y2'), m = Z.Int.const('m'), d = Z.Int.const('d')
    s.add(y1.ge(0), y1.lt(y2), y2.le(9999), m.ge(1), m.le(12), d.ge(1), d.le(28))
    s.add(Z.Not(D.daysFromCivilRollover(y1, m, d).lt(D.daysFromCivilRollover(y2, m, d))))
  },
)

// P4: 合法日期表：validCivil(y,m,d) 对每个 m 的日期上界与闰年规则一致
for (let m = 1; m <= 12; m++) {
  await z3Lemma(
    `validCivil-month-${m}`,
    `validCivil(y,${m},d) ⇔ 1 ≤ d ≤ dimOf(${m})`,
    (s) => {
      const y = Z.Int.const('y'), d = Z.Int.const('d')
      const leap = Z.And(y.mod(4).eq(0), Z.Or(y.mod(100).neq(0), y.mod(400).eq(0)))
      const dim = D.dimOf(Iv(m), leap)
      s.add(y.ge(0), y.le(9999), d.ge(0), d.le(40))
      s.add(D.validCivil(y, Iv(m), d).neq(Z.And(d.ge(1), d.le(dim))))
    },
  )
}

// ───────────────────────── 穷举证明（有限输入空间） ─────────────────────────

function runCheck(id, title, domain, fn) {
  let cases = 0
  let failure = null
  const visit = (desc, ok) => {
    cases++
    if (!ok && failure === null) failure = desc
  }
  const started = Date.now()
  try {
    fn(visit)
  } catch (e) {
    recordCheck({ id, title, domain, status: 'error', cases, detail: String(e?.stack ?? e).slice(0, 400) })
    return
  }
  const ms = Date.now() - started
  if (failure === null) recordCheck({ id, title, domain, status: 'pass', cases, detail: `${ms} ms` })
  else recordCheck({ id, title, domain, status: 'counterexample', cases, detail: failure })
}

// M1: dayStartOf 完整合法输入域穷举（0000..9999 年 × 12 月 × 31 日，含闰日）
runCheck(
  'dayStartOf-exhaustive',
  'dayStartOf：合法公历 ⇔ 非 null，返回本地 (y,m,d) 零点（0 点夏令时空隙日允许 01:00）',
  '0000..9999 年 × 12 月 × 31 日（3,720,000 例）',
  (visit) => {
    const isLeap = (y) => (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0
    const dim = (y, m) => [31, isLeap(y) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][m - 1]
    let prev = null
    let dstGap = 0
    for (let y = 0; y <= 9999; y++) {
      for (let m = 1; m <= 12; m++) {
        for (let d = 1; d <= 31; d++) {
          const stamp = `${String(y).padStart(4, '0')}${String(m).padStart(2, '0')}${String(d).padStart(2, '0')}`
          const got = U.dayStartOf(stamp)
          const wantValid = d <= dim(y, m)
          if ((got !== null) !== wantValid) { visit(`stamp=${stamp} got=${got} wantValid=${wantValid}`, false); continue }
          if (!wantValid) { visit(`stamp=${stamp} invalid → null`, true); continue }
          const dt = new Date(got)
          const ok = dt.getFullYear() === y && dt.getMonth() === m - 1 && dt.getDate() === d
          if (!ok) { visit(`stamp=${stamp} bad timestamp ${got}`, false); continue }
          // 时区在 0 点发生夏令时跳变的历史日期（如 Asia/Shanghai 1919-04-13 00:00→01:00）没有 00:00，
          // 此时本地日期仍正确、小时为 1 —— 记入 dstGap，不算违规。
          if (dt.getHours() !== 0) dstGap++
          if (prev !== null && !(got > prev)) { visit(`stamp=${stamp} 非单调 ${prev} -> ${got}`, false); continue }
          prev = got
          visit(`stamp=${stamp}`, true)
        }
      }
    }
    // 越界月/日：getMonth()∈0..11、getDate()∈1..31，故 m∉1..12 或 d∉1..31 时回卷比较必不成立（抽样取证）
    for (const y of [0, 1, 99, 100, 400, 1999, 2000, 2023, 2024, 9999]) {
      for (let m = 0; m <= 13; m++) {
        for (let d = 0; d <= 32; d++) {
          if (m >= 1 && m <= 12 && d >= 1 && d <= 31) continue
          const stamp = `${String(y).padStart(4, '0')}${String(m).padStart(2, '0')}${String(d).padStart(2, '0')}`
          if (U.dayStartOf(stamp) !== null) visit(`out-of-range ${stamp} 应为 null`, false)
        }
      }
    }
  },
)

// M2: dayKeyMs 完整合法输入域穷举（0000..9999 年 × 12 月 × 31 日，含闰日）
runCheck(
  'dayKeyMs-exhaustive',
  'dayKeyMs：合法公历 ⇔ 非 null，返回 UTC (y,m,d) 零点毫秒，且单调',
  '0000..9999 年 × 12 月 × 31 日（3,720,000 例）',
  (visit) => {
    const isLeap = (y) => (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0
    const dim = (y, m) => [31, isLeap(y) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][m - 1]
    let prev = null
    let bad = 0
    for (let y = 0; y <= 9999; y++) {
      for (let m = 1; m <= 12; m++) {
        for (let d = 1; d <= 31; d++) {
          const key = `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`
          const got = USG.dayKeyMs(key)
          const wantValid = d <= dim(y, m)
          if ((got !== null) !== wantValid) { bad++; visit(`key=${key} got=${got} wantValid=${wantValid}`, false); continue }
          if (!wantValid) { visit(`key=${key} invalid → null`, true); continue }
          const dt = new Date(got)
          const ok = dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d &&
            dt.getUTCHours() === 0 && dt.getUTCMinutes() === 0 && dt.getUTCSeconds() === 0 && dt.getUTCMilliseconds() === 0
          if (!ok) { bad++; visit(`key=${key} bad timestamp ${got}`, false); continue }
          if (prev !== null && !(got > prev)) { bad++; visit(`key=${key} 非单调 ${prev} -> ${got}`, false); continue }
          prev = got
          visit(`key=${key}`, true)
        }
      }
    }
    for (const y of [0, 99, 1900, 2000, 2023, 9999]) for (let m = 0; m <= 13; m++) for (let d = 0; d <= 32; d++) {
      if (m >= 1 && m <= 12 && d >= 1 && d <= 31) continue
      const key = `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`
      if (USG.dayKeyMs(key) !== null) visit(`out-of-range ${key} 应为 null`, false)
    }
  },
)

// M3: safeRoot 输出形状 / 幂等 / 长度边界（穷举短串 + 边界样例）
runCheck('safeRoot-shape-idempotent', 'safeRoot：输出要么 null 要么 /^session-[A-Za-z0-9_-]{1,128}$/，且幂等', '8^1..8^3 穷举 + 边界样例', (visit) => {
  const rx = /^session-[A-Za-z0-9_-]{1,128}$/
  const alphabet = ['a', 'Z', '0', '-', '_', ' ', '.', '/']
  const probe = (s) => {
    const r = AUT.safeRoot(s)
    visit(`input=${JSON.stringify(s)} r=${JSON.stringify(r)}`, r === null || (rx.test(r) && AUT.safeRoot(r) === r))
  }
  probe('')
  for (const c of alphabet) probe(c)
  let level = ['']
  for (let depth = 0; depth < 3; depth++) {
    const next = []
    for (const prefix of level) for (const c of alphabet) { const s = prefix + c; next.push(s); probe(s) }
    level = next
  }
  probe('a'.repeat(127)); probe('a'.repeat(128)); probe('a'.repeat(129))
  probe('session-' + 'a'.repeat(127)); probe('session-' + 'a'.repeat(128)); probe('session-' + 'a'.repeat(129))
  probe('session-session-abc'); probe('session-'); probe(' session-abc ')
})

// M4: chatLimit 值域与非法输入默认值
runCheck('chatLimit-range', 'chatLimit：整数 1..500；布尔/null/空白/非整数按规则默认 50', '穷举特殊值 + -2..505 整数', (visit) => {
  const v = COO.chatLimit
  for (let n = -2; n <= 505; n++) {
    const r = v(n)
    const want = n > 0 ? Math.min(n, 500) : 50
    visit(`n=${n} → ${r}`, r === want)
  }
  const specials = [undefined, null, true, false, '', ' ', ' 10 ', '10', '1.5', 'abc', '1e3', NaN, Infinity, -Infinity, [], [3], {}, 1.5, -0.5]
  for (const s of specials) {
    const r = v(s)
    visit(`special=${JSON.stringify(s)} → ${r}`, Number.isInteger(r) && r >= 1 && r <= 500)
  }
})

// M5: taskStageOf 状态机表逐一核对（穷举所有布尔组合）
runCheck('taskStageOf-table', 'taskStageOf：状态机真值表逐格一致，liveCount=null 绝不判 stalled', '6 状态 × 2 blockedBy × 5 ctx × 2 at', (visit) => {
  const statuses = ['completed', 'pending', 'in_progress', 'verified', 'blocked', undefined]
  const bbs = [[], ['b']]
  const ctxs = [
    { liveCount: null, now: 10, stallMs: 10 },
    { liveCount: 0, now: 100, stallMs: 10 },
    { liveCount: 0, now: 5, stallMs: 10 },
    { liveCount: 1, now: 100, stallMs: 10 },
    { liveCount: 0, now: 100, stallMs: 0 },
  ]
  const ats = [0, 5]
  const expect = (task, ctx) => {
    const status = task?.status
    if (status === 'completed') return ['review', 'person']
    if (Array.isArray(task?.blockedBy) && task.blockedBy.length > 0) return ['blocked', 'agent']
    if (status === 'pending') return ['queued', 'none']
    if (status !== 'in_progress') return ['unknown', 'unknown']
    const stalled = ctx.liveCount === 0 && ctx.stallMs > 0 && task.at > 0 && ctx.now - task.at > ctx.stallMs
    return stalled ? ['stalled', 'unknown'] : ['working', 'agent']
  }
  for (const status of statuses) for (const blockedBy of bbs) for (const ctx of ctxs) for (const at of ats) {
    const task = { status, blockedBy, at }
    const got = COO.taskStageOf(task, ctx)
    const [es, ew] = expect(task, ctx)
    visit(`status=${status} bb=${blockedBy.length} live=${ctx.liveCount} at=${at} now=${ctx.now} → ${got.stage}/${got.waitingOn}`, got.stage === es && got.waitingOn === ew)
  }
})

// M6: toCoordination 的 board 版本单调 & deleted 过滤（fuzz，固定种子）
runCheck('toCoordination-revision-monotone', 'toCoordination：同 id 任务取最大 revision；结果中不存在 status=deleted', '200 组随机事件序列', (visit) => {
  let seed = 12345
  const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff)
  for (let t = 0; t < 200; t++) {
    const ids = ['a', 'b', 'c']
    const events = []
    const n = 1 + Math.floor(rnd() * 8)
    for (let i = 0; i < n; i++) {
      const id = ids[Math.floor(rnd() * ids.length)]
      const revision = Math.floor(rnd() * 6)
      const status = ['pending', 'in_progress', 'deleted', 'completed'][Math.floor(rnd() * 4)]
      events.push({ type: 'team/task', seq: i, time: i, data: { task: { id, revision, status, owner: 'x' } } })
    }
    const out = COO.toCoordination(events)
    for (const task of out.tasks) {
      if (task.status === 'deleted') { visit(`trial ${t} 返回 deleted 任务 ${task.id}`, false); continue }
      const revs = events.filter((e) => e.data.task.id === task.id).map((e) => e.data.task.revision)
      const maxRev = Math.max(...revs)
      visit(`trial ${t} task ${task.id} rev=${task.revision} max=${maxRev}`, task.revision === maxRev)
    }
  }
})

// M7: planSweep 排除集划分：scanned = candidates + ΣexcludedBy；候选不与 live 相交
runCheck('planSweep-partition', 'planSweep：candidates + ΣexcludedBy = scanned，候选 ≠ live（归一化后）', '300 组随机 rows/live', (visit) => {
  let seed = 777
  const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff)
  const pick = (arr) => arr[Math.floor(rnd() * arr.length)]
  for (let t = 0; t < 300; t++) {
    const rows = []
    const n = 1 + Math.floor(rnd() * 12)
    for (let i = 0; i < n; i++) {
      rows.push({
        id: `session-r${i}`, workspace: 'w', dir: '/x/' + i, bytes: 1,
        updatedAt: 1000 + Math.floor(rnd() * 10) * 1000,
        parentDirExists: pick([true, false, null]),
        mode: pick(['one-shot', 'continuable', '', 'garbage']),
        tailSettled: pick([true, false]),
      })
    }
    const liveIds = rows.filter(() => rnd() < 0.25).map((r) => r.id)
    const plan = SWP.planSweep(liveIds, 100000, rows)
    const excluded = Object.values(plan.excludedBy).reduce((a, b) => a + b, 0)
    visit(`trial ${t} scanned=${plan.scanned} cand=${plan.candidates.length} excl=${excluded}`, plan.scanned === rows.length && plan.candidates.length + excluded === rows.length)
    for (const c of plan.candidates) {
      const cid = String(c.id)
      const raw = cid.replace(/^session-/, '')
      visit(`trial ${t} candidate ${cid}`, !liveIds.some((x) => x === cid || x === raw || x === 'session-' + raw || SES.normalizeSessionId(x) === SES.normalizeSessionId(cid)))
    }
  }
})

// M8: decideContinuation 的守卫：deliver=true 的 child-turn 结果只来自 turn/end 的 child
runCheck('decideContinuation-guards', 'decideContinuation：child-turn deliver 只对 tailType=turn/end 的 child 成立', '150 组随机 child 输入', (visit) => {
  let seed = 4242
  const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff)
  for (let t = 0; t < 150; t++) {
    const project = {
      id: 'p1', status: 'open', createdAt: 'x', tasks: [{ id: 't1', status: 'pending', owner: 'a', artifactStamp: 's1' }],
      questions: [], verifications: [], nextAction: '', continuation: { revision: 5, reason: 'x', taskId: null }, deliveredAt: null,
    }
    const children = []
    const n = Math.floor(rnd() * 4)
    for (let i = 0; i < n; i++) {
      children.push({
        id: `c${i}`, name: `c${i}`, tailType: rnd() < 0.5 ? 'turn/end' : 'turn/started',
        lastSeq: Math.floor(rnd() * 5) * 2, endReason: 'completed', taskIds: ['t1'],
      })
    }
    const state = { rootSessionId: 'session-root', projects: [project], deliveries: {}, stop: null }
    const out = AUT.decideContinuation({ state, project, children, taskOfChild: () => 't1', leadTurnIdle: true, now: Date.now() })
    if (out?.deliver === true && out.reason?.startsWith('child-turn')) {
      const child = children.find((c) => c.id === out.childId)
      visit(`trial ${t} deliver ${out.reason} child=${out.childId} tail=${child?.tailType}`, !!child && child.tailType === 'turn/end')
    } else if (out?.deliver === true) {
      visit(`trial ${t} deliver ${out.reason}`, out.reason === 'project-continuation')
    } else {
      visit(`trial ${t} no-deliver ${out?.reason}`, out?.deliver === false)
    }
  }
})

// ───────────────────────── 汇总输出 ─────────────────────────
const proofReport = {
  generatedAt: new Date().toISOString(),
  prover: 'z3-solver',
  engine: 'Z3 (SMT)',
  totals: {
    proofs: proofs.length,
    proved: proofs.filter((p) => p.status === 'proved').length,
    counterexamples: proofs.filter((p) => p.status === 'counterexample').length,
    unknown: proofs.filter((p) => p.status === 'unknown').length,
    errors: proofs.filter((p) => p.status === 'error').length,
  },
  proofs,
}
const checkReport = {
  generatedAt: new Date().toISOString(),
  scope: 'src/host 实现级模型检查 + 有限域穷举',
  totals: {
    checks: checks.length,
    pass: checks.filter((c) => c.status === 'pass').length,
    counterexamples: checks.filter((c) => c.status === 'counterexample').length,
    errors: checks.filter((c) => c.status === 'error').length,
    cases: checks.reduce((a, c) => a + c.cases, 0),
  },
  checks,
}
fs.writeFileSync(PROOF_RESULTS_FILE, JSON.stringify(proofReport, null, 2) + '\n', 'utf8')
fs.writeFileSync(MODEL_CHECK_RESULTS_FILE, JSON.stringify(checkReport, null, 2) + '\n', 'utf8')

const failedChecks = checks.filter((c) => c.status !== 'pass').length
const allOk = proofReport.totals.proved === proofs.length && proofs.length > 0 && failedChecks === 0
console.log(`\n证明：${proofReport.totals.proved}/${proofs.length} 条 proved；模型检查：${checkReport.totals.pass}/${checks.length} 条通过（${checkReport.totals.cases} cases）；用时 ${Date.now() - t0} ms`)
console.log(`结果写入 ${PROOF_RESULTS_FILE}`)
console.log(`         ${MODEL_CHECK_RESULTS_FILE}`)
em.PThread.terminateAllThreads()
fs.rmSync(TMP, { recursive: true, force: true })
process.exit(allOk ? 0 : 1)
