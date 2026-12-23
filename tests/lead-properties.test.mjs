// Lead-owned property tests complementing properties.test.mjs: covers historical fixes in coordination,
// usage/trend, autonomy persistence/locking/delivery gates, and host apply() crash isolation.
import test from 'node:test'
import assert from 'node:assert/strict'
import * as fc from 'fast-check'
import { checkProperty } from './fc-check.mjs'
import { mkdtempSync, writeFileSync, readFileSync, rmSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { execFileSync } from 'node:child_process'

import {
  toCoordination, taskStageOf, chatValue, chatLimit,
} from '../src/host/coordination.ts'
import {
  providerModelOf, localDayKey, dayKeyMs, TREND_DAYS, trendWindow,
} from '../src/host/usage.ts'
import {
  emptyState, openProject, upsertTask, refreshArtifacts, recordVerification, deliverBlockers,
  decideContinuation, writeState, readRawState, storePath, openQuestions,
  addQuestion, deliveryKeyOf,
} from '../src/host/autonomy.ts'
import { PROJECT_QUEUES, withProjectLock } from '../src/host/project.ts'

const HERE = dirname(fileURLToPath(import.meta.url))
const tmpDirs = []
function makeTmp() {
  const dir = mkdtempSync(join(tmpdir(), 'cn-lprops-'))
  tmpDirs.push(dir)
  return dir
}
test.after(() => {
  for (const d of tmpDirs) {
    try { rmSync(d, { recursive: true, force: true }) } catch {}
  }
})

test('L01 BUG-团队任务权威: 同 id 最大 revision 胜出（与到达顺序无关），deleted 最新版本不显示', async () => {
  await checkProperty(fc.property(
    fc.array(fc.record({
      id: fc.constantFrom('t1', 't2', 't3'),
      revision: fc.integer({ min: 0, max: 8 }),
      status: fc.constantFrom('pending', 'in_progress', 'completed', 'deleted'),
    }), { minLength: 1, maxLength: 40 }),
    (rows) => {
      const events = rows.map((r, i) => ({ type: 'team/task', seq: i, time: 1000 + i, data: { task: { ...r, subject: `r${r.revision}` } } }))
      const out = toCoordination(events)
      const board = new Map()
      for (const r of rows) {
        const prev = board.get(r.id)
        if (!prev || r.revision >= prev.revision) board.set(r.id, r)
      }
      const expected = [...board.values()].filter((r) => r.status !== 'deleted').map((r) => r.id).sort()
      assert.deepEqual(out.tasks.map((t) => t.id).sort(), expected)
      for (const t of out.tasks) assert.equal(t.revision, board.get(t.id).revision)
      assert.ok(!out.tasks.some((t) => t.status === 'deleted'))
    },
  ), { numRuns: 150 })
})

test('L02 BUG-推断任务只在无 team/task 快照时兜底，已删除快照不触发 inferred 复活', async () => {
  await checkProperty(fc.property(fc.boolean(), fc.string({ minLength: 1, maxLength: 20 }), (withBoard, subject) => {
    const cleanSubject = subject.replace(/"/g, '')
    const events = [
      { type: 'tool/call', seq: 1, time: 10, data: { name: 'team_task_create', arguments: JSON.stringify({ subject: cleanSubject }) } },
    ]
    if (withBoard) events.push({ type: 'team/task', seq: 2, time: 20, data: { task: { id: 'real', revision: 1, status: 'deleted', subject: 's' } } })
    const out = toCoordination(events)
    if (withBoard) assert.equal(out.tasks.length, 0)
    else assert.ok(out.tasks.length === 1 && out.tasks[0].id === '')
  }), { numRuns: 80 })
})

test('L03 BUG-停摆误判: registry 不可用(liveCount=null)绝不判停摆；优先级 completed>blocked>pending>in_progress', async () => {
  await checkProperty(fc.property(
    fc.constantFrom('completed', 'pending', 'in_progress', 'unknown', ''),
    fc.boolean(),
    fc.option(fc.integer({ min: 0, max: 3 }), { nil: null }),
    fc.integer({ min: 0, max: 5000 }),
    (status, hasBlocked, liveCount, ageMs) => {
      const now = 1_000_000
      const at = now - ageMs
      const s = taskStageOf({ status, blockedBy: hasBlocked ? ['b'] : [], at }, { liveCount, now, stallMs: 1000 })
      if (status === 'completed') assert.deepEqual(s, { stage: 'review', waitingOn: 'person' })
      else if (hasBlocked) assert.deepEqual(s, { stage: 'blocked', waitingOn: 'agent' })
      else if (status === 'pending') assert.deepEqual(s, { stage: 'queued', waitingOn: 'none' })
      else if (status === 'in_progress') {
        const shouldStall = liveCount === 0 && ageMs > 1000
        assert.equal(s.stage, shouldStall ? 'stalled' : 'working')
        if (liveCount === null) assert.notEqual(s.stage, 'stalled')
      } else assert.deepEqual(s, { stage: 'unknown', waitingOn: 'unknown' })
    },
  ), { numRuns: 150 })
})

test('L04 BUG-模型名冒号: byProviderModel 只在第一个冒号处切 provider/model', async () => {
  await checkProperty(fc.property(
    fc.string({ maxLength: 15, unit: fc.constantFrom(...'abc-_12') }),
    fc.string({ maxLength: 15, unit: fc.constantFrom(...'xyz:-_09/') }),
    (p, m) => {
      const key = `${p}:${m}`
      assert.deepEqual(providerModelOf(key), { provider: p, model: m })
      assert.deepEqual(providerModelOf(p), { provider: p, model: '' })
    },
  ), { numRuns: 100 })
})

test('L05 BUG-trend锚点: 以本地今天为末日往回 N 天、日期严格连续、缺日 missing 且零值', async () => {
  await checkProperty(fc.property(fc.integer({ min: Date.UTC(2020, 0, 2), max: Date.UTC(2035, 11, 28) }), (now) => {
    const today = localDayKey(now)
    const w = trendWindow([{ date: today, cost: 12 }], TREND_DAYS, now)
    assert.equal(w.length, TREND_DAYS)
    assert.equal(w[w.length - 1].date, today)
    assert.equal(w[w.length - 1].cost, 12)
    for (let i = 1; i < w.length; i++) assert.equal(dayKeyMs(w[i].date) - dayKeyMs(w[i - 1].date), 86_400_000)
    for (const row of w) {
      if (row.missing) {
        assert.equal(row.missing, true)
        const { missing, date, ...rest } = row
        assert.deepEqual(rest, { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, calls: 0, cost: 0 })
      }
    }
  }), { numRuns: 80 })
})

test('L06 BUG-分页hasMore: total=null(尾部未解全)时满页仍 hasMore=true，游标取本页最早 seq', async () => {
  await checkProperty(fc.property(fc.integer({ min: 1, max: 50 }), fc.integer({ min: 0, max: 80 }), fc.option(fc.integer({ min: 0, max: 200 }), { nil: null }), (limit, poolLen, total) => {
    const pool = Array.from({ length: poolLen }, (_, i) => ({ seq: i * 2 + 10, text: `m${i}` }))
    const out = chatValue(pool, limit, total).value
    assert.ok(out.messages.length <= limit)
    const expectedLen = Math.min(limit, poolLen)
    assert.equal(out.messages.length, expectedLen)
    assert.equal(out.hasMore, total === null ? expectedLen >= limit : total > out.messages.length)
    assert.equal(out.oldestSeq, expectedLen > 0 ? out.messages[0].seq : null)
  }), { numRuns: 120 })
  assert.ok(chatLimit(0) > 0 && chatLimit(10_000) <= 500)
})

test('L07 BUG-并发写根锁: 同一 root 严格串行、抛错不毒化后继、PROJECT_QUEUES 最终清空', async () => {
  await checkProperty(fc.asyncProperty(fc.array(fc.record({ ms: fc.integer({ min: 1, max: 3 }), fail: fc.boolean() }), { minLength: 2, maxLength: 12 }), async (ops) => {
    let active = 0
    const root = `root-lock-${Math.random().toString(36).slice(2)}`
    const results = await Promise.all(ops.map((o, i) => withProjectLock(root, async () => {
      active++
      assert.equal(active, 1, '同一 root 不允许两个任务同时进入临界区')
      await new Promise((r) => setTimeout(r, o.ms))
      active--
      if (o.fail) throw new Error(`op-${i}-failed`)
      return `ok-${i}`
    }).then((v) => ({ ok: true, v }), (e) => ({ ok: false, m: e.message }))))
    results.forEach((r, i) => {
      if (ops[i].fail) assert.deepEqual(r, { ok: false, m: `op-${i}-failed` })
      else assert.deepEqual(r, { ok: true, v: `ok-${i}` })
    })
    await new Promise((r) => setTimeout(r, 5))
    assert.equal(PROJECT_QUEUES.has(root), false)
  }), { numRuns: 30 })
})

test('L08 BUG-坏状态不覆盖: 损坏 JSON / 未知版本拒绝 writeState 覆盖，原字节保持不变', async () => {
  await checkProperty(fc.property(fc.oneof(fc.constant('{broken json'), fc.jsonValue({ maxDepth: 2 }).map((v) => JSON.stringify({ version: 999, ...(typeof v === 'object' && v && !Array.isArray(v) ? v : {}) }))), (content) => {
    const home = makeTmp()
    const root = 'session-state-safety'
    const file = storePath(home, root)
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(file, content, 'utf8')
    const before = readFileSync(file, 'utf8')
    const info = readRawState(home, root)
    assert.notEqual(info.problem, null)
    const s = emptyState(root)
    s.rootSessionId = root
    assert.throws(() => writeState(home, root, s))
    assert.equal(readFileSync(file, 'utf8'), before)
  }), { numRuns: 30 })
})

test('L09 BUG-产物篡改失效: 文件内容或任务字段在复核后变化 → status 降 rework 且交付门禁拦截', async () => {
  await checkProperty(fc.property(fc.string({ minLength: 1, maxLength: 30 }), (content) => {
    const dir = makeTmp()
    const f = join(dir, 'out.txt')
    writeFileSync(f, 'initial-v1', 'utf8')
    const state = emptyState('session-rootX')
    state.rootSessionId = 'session-rootX'
    const p = openProject(state, { objective: 'goal', acceptance: ['acc'], cwd: dir })
    upsertTask(p, { id: 't1', owner: 'worker', childSessionId: 'session-workerX', artifacts: [f] })
    refreshArtifacts(p)
    const t = p.tasks[0]
    recordVerification(p, {
      taskId: 't1', verdict: 'pass', reviewer: 'checker', evidence: 'ran tests ok',
      artifactStamp: t.artifactStamp, reviewerSessionId: 'session-revX', by: 'checker', callId: 'call-1', source: 'team-tool',
    })
    for (const a of p.acceptance) a.evidence = 'acc evidence'
    assert.equal(t.status, 'verified')
    assert.deepEqual(deliverBlockers(p, state), [])
    // Mutate file content on disk → refreshArtifacts must invalidate the old stamp.
    writeFileSync(f, `changed-${content}`, 'utf8')
    refreshArtifacts(p)
    assert.equal(t.status, 'rework')
    assert.ok(deliverBlockers(p, state).length > 0)
  }), { numRuns: 30 })
})

test('L10 BUG-投递门禁与幂等: stop/busy/全局待答问题阻断；只有 turn/end 触发；同 key 已投递不重复', async () => {
  await checkProperty(fc.property(
    fc.record({
      idle: fc.boolean(),
      stop: fc.boolean(),
      tailType: fc.constantFrom('turn/end', 'session/end-seed', 'turn/start', ''),
      lastSeq: fc.integer({ min: -2, max: 50 }),
      prevStatus: fc.option(fc.constantFrom('sent', 'consumed', 'pending', 'failed', 'unknown'), { nil: null }),
    }),
    (c) => {
      const state = emptyState('session-rL10')
      state.rootSessionId = 'session-rL10'
      if (c.stop) state.stop = { reason: 'user', at: '2026-01-01T00:00:00.000Z' }
      const p = openProject(state, { objective: 'g', acceptance: ['a'] })
      upsertTask(p, { id: 't1', owner: 'w', childSessionId: 'session-cL10' })
      const key = deliveryKeyOf(state.rootSessionId, 'session-cL10', c.lastSeq)
      if (c.prevStatus) state.deliveries[key] = { key, status: c.prevStatus, retryable: false, attempts: 1 }
      const out = decideContinuation({ state, project: p, leadTurnIdle: c.idle, children: [{ id: 'session-cL10', tailType: c.tailType, lastSeq: c.lastSeq, lastEventAt: Date.now() + 60_000, endReason: 'completed' }], taskOfChild: () => 't1', now: Date.now() })
      if (c.stop) assert.deepEqual(out, { deliver: false, reason: 'stopped' })
      else if (!c.idle) assert.deepEqual(out, { deliver: false, reason: 'lead-busy' })
      else if (out.deliver) {
        assert.equal(c.tailType, 'turn/end')
        assert.ok(Number.isSafeInteger(c.lastSeq) && c.lastSeq >= 0)
        assert.equal(out.key, key)
        assert.ok(c.prevStatus === null || (c.prevStatus === 'failed'))
      }
      // 全局未答问题（无 taskId）阻断一切投递
      addQuestion(p, { question: 'who?', kind: 'business' })
      assert.ok(openQuestions(p).length > 0)
      const blockedOut = decideContinuation({ state, project: p, leadTurnIdle: true, children: [], taskOfChild: () => null })
      assert.equal(blockedOut.deliver, false)
      assert.equal(blockedOut.reason, c.stop ? 'stopped' : 'needs-user')
    },
  ), { numRuns: 150 })
})

// 模型对齐 @deepseek-ai/cordis/lib/index.js:568 与 :1872：
// ctx.effect(fn) 在 fiber._execute 中同步执行并向外抛错；ctx.inject(deps, cb) 启动子 Fiber，cb 在 apply 返回后才执行。
const MAIN_CRASH_SCRIPT = (entryHref) => `
  process.env.DSH_HOME = ${JSON.stringify(makeTmp())}
  const m = await import(${JSON.stringify(entryHref)})
  const deferred = []
  const boom = () => { throw new Error('host-dep-down') }
  const ctx = {
    on: () => {},
    effect: (fn) => fn(),
    inject: (deps, cb) => { deferred.push(() => cb(ctx)) },
    webServer: { register: boom },
    connection: { register: boom },
    tools: { register: boom },
    systemPrompt: { section: boom },
    agents: { list: boom },
    agentTeams: { isEnabled: boom },
    logger: { info: () => {}, warn: () => {}, error: () => {} },
  }
  await m.apply(ctx)
  for (const fn of deferred) await fn()
  process.stdout.write('APPLY_OK deferred=' + deferred.length)
`
test('L11 BUG-Host 崩溃隔离: apply 返回后 inject 回调抛错不得外泄（基线外泄反例）', () => {
  const curHref = pathToFileURL(join(HERE, '..', 'src', 'host', 'main.ts')).href
  const out = execFileSync(process.execPath, ['--input-type=module', '-e', MAIN_CRASH_SCRIPT(curHref)], { encoding: 'utf8', timeout: 20000 })
  assert.match(out, /APPLY_OK deferred=(\d+)/)
  assert.ok(Number(out.match(/deferred=(\d+)/)[1]) >= 3)
})



test("L12 BUG-34 隔离区路径穿越: 任意恶意 id/workspace/dir 组合均只能落 TRASH_ROOT/<day>/<ws>/<leaf> 第3层且哨兵目录完好", () => {
  const tmp = makeTmp()
  const script = `
    const { mkdtempSync, mkdirSync, writeFileSync, existsSync, readdirSync } = await import("node:fs")
    const { join, relative, resolve } = await import("node:path")
    const fc = await import("fast-check")
    const checkProperty = async (prop, params = {}) => { await fc.assert(prop, { ...params, noDefaultPlugins: true }) }
    const base = process.env.DSH_HOME
    const victim = join(base, "victim-sentinel")
    mkdirSync(victim, { recursive: true })
    writeFileSync(join(victim, "marker.txt"), "DO-NOT-MOVE")
    const victim2 = join(base, "sessions", "--ws--", "sibling-keep")
    mkdirSync(victim2, { recursive: true })
    writeFileSync(join(victim2, "a.txt"), "KEEP")
    const sweep = await import(${JSON.stringify(pathToFileURL(join(HERE, "..", "src", "host", "sweep.ts")).href)})
    const trashRoot = join(base, "codenow-trash")
    const segArb = fc.oneof(
      fc.constant(".."), fc.constant("."), fc.constant(""), fc.constant("a/b"), fc.constant("a\\\\b"),
      fc.constant("..\\\\..\\\\victim-sentinel"), fc.constant("../../victim-sentinel"),
      fc.string({ minLength: 0, maxLength: 12 }).filter(s => !s.includes("\\u0000"))
    )
    let movedCount = 0
    await checkProperty(fc.property(
      fc.array(fc.record({ id: segArb, workspace: segArb, dir: segArb }), { minLength: 0, maxLength: 6 }),
      (items) => {
        const now = Date.now()
        // 前一半构造真实存在的源目录（位于 base/real-src-* 内），后一半用纯字符串假路径
        const candidates = items.map((it, i) => {
          let dir = it.dir
          if (i % 2 === 0) {
            const realDir = mkdtempSync(join(base, "real-src-"))
            writeFileSync(join(realDir, "data.txt"), "x")
            dir = realDir
          } else {
            dir = resolve(base, String(it.dir || "nonexistent-" + i))
            if (!dir.startsWith(base)) dir = join(base, "safe-fallback-" + i)
          }
          return { ...it, dir, scanned: true }
        })
        const res = sweep.applySweep({ candidates, scanned: candidates.length, live: 0, excludedBy: {} }, now)
        movedCount += (res?.moved ?? res?.movedCount ?? 0) || 0
        if (!existsSync(join(victim, "marker.txt")) || !existsSync(join(victim2, "a.txt"))) throw new Error("sentinel escaped/moved")
        // 校验 trashRoot 下所有项严格位于第3层：day / ws / leaf，无越界兄弟目录
        const walk = (d, depth) => {
          if (!existsSync(d)) return
          for (const e of readdirSync(d, { withFileTypes: true })) {
            const p = join(d, e.name)
            const rel = relative(trashRoot, p).split(/[\\\\/]+/)
            if (rel.some(seg => seg === ".." || seg === "." || seg === "")) throw new Error("bad rel segment: " + rel.join("/"))
            if (e.isDirectory() && depth < 2) walk(p, depth + 1)
            else if (depth < 2) throw new Error("unexpected file above leaf level: " + p)
          }
        }
        walk(trashRoot, 0)
      }
    ), { numRuns: 80 })
    // 再验证到期 purge 也只删 trashRoot 内部
    sweep.purgeTrash(Date.now() + 400 * 86400000)
    if (!existsSync(join(victim, "marker.txt")) || !existsSync(join(victim2, "a.txt"))) throw new Error("sentinel purged!")
    process.stdout.write("L12_OK")
  `
  const out = execFileSync(process.execPath, ["--input-type=module", "-e", script], {
    env: { ...process.env, DSH_HOME: tmp, CODENOW_NATIVE: "0" }, encoding: "utf8", timeout: 120000,
  })
  assert.match(out, /L12_OK/)
})
