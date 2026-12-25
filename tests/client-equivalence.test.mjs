import { test, before } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'
import { createHarness, findDiffs } from './support/client-harness.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const TMP_DIR = path.join(os.tmpdir(), 'cn-work', 'client')
const CANDIDATE_BUNDLE = path.join(TMP_DIR, 'client.new.js')
const BASELINE_BUNDLE = (() => {
  const candidates = [
    path.join(ROOT, 'tests', 'fixtures', 'baseline-client.js'),
    path.join(ROOT, '.codenow-backup-20261223-164552', 'client.js'),
    path.resolve(ROOT, '..', '.codenow-backup-20261223-164552', 'client.js'),
  ]
  const hit = candidates.find((p) => fs.existsSync(p))
  if (!hit) throw new Error(`Baseline bundle not found in: ${candidates.join(', ')}`)
  return hit
})()

let baselineCode = ''
let candidateCode = ''

function deferred() {
  let resolve
  let reject
  const promise = new Promise((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

function parseRolesFromDisk() {
  const dir = path.join(ROOT, 'assets', 'roles')
  const roles = []
  for (const name of fs.readdirSync(dir).filter((f) => f.endsWith('.md') && !f.startsWith('_')).sort()) {
    const text = fs.readFileSync(path.join(dir, name), 'utf8')
    const split = text.match(/^---\r?\n([\s\S]*?)\r?\n---/)
    const front = split ? split[1] : ''
    const scalar = (key) => new RegExp(`^${key}:\\s*(.+)$`, 'm').exec(front)?.[1].trim() ?? ''
    const list = (key) => {
      const hit = new RegExp(`^\\s*${key}:\\s*\\r?\\n((?:\\s+-\\s*.+\\r?\\n?)+)`, 'm').exec(front)
      return hit ? hit[1].split(/\r?\n/).map((line) => line.replace(/^\s+-\s+/, '').trim()).filter(Boolean) : []
    }
    const id = scalar('role_id') || name.replace(/\.md$/, '')
    roles.push({
      id,
      displayName: scalar('display_name') || id,
      level: scalar('level'),
      version: scalar('role_version'),
      summary: scalar('summary'),
      canHandoffTo: list('can_handoff_to'),
      canReceiveFrom: list('can_receive_from'),
    })
  }
  return roles
}

const T0 = Date.UTC(2026, 3, 15, 8, 30, 0)

function makeUsage(seed, withCny = true) {
  const cost = Number((0.25 + seed * 0.0137).toFixed(6))
  const u = {
    input: 12000 + seed * 731,
    output: 3400 + seed * 211,
    cacheRead: 8000 + seed * 397,
    cacheWrite: 900 + seed * 37,
    reasoning: 500 + seed * 19,
    calls: 12 + seed * 3,
    cost,
  }
  if (withCny) u.costCny = Number((cost * 7.2).toFixed(4))
  return u
}

function buildWorld() {
  const realRoles = parseRolesFromDisk()
  const richRoles = realRoles.map((r) => {
    if (r.id === 'chief-engineer') {
      return { ...r, canHandoffTo: ['system-architect', 'frontend-design-engineer', 'backend-engineer', 'security-engineer'] }
    }
    if (r.id === 'frontend-design-engineer') return { ...r, canHandoffTo: ['backend-engineer', 'unknown-external-role'] }
    if (r.id === 'security-engineer') return { ...r, summary: '', level: '', version: '' }
    return r
  })

  const sessions = []
  for (let i = 0; i < 95; i += 1) {
    const id = i === 0 ? 'sess-lead-001' : `session-${String(i).padStart(4, '0')}-proj-${i % 7}-${'abcdef1234567890'.slice(0, i % 12)}`
    sessions.push({
      id,
      title: i % 6 === 3 ? '' : `会话标题 ${i}（${i % 2 ? '极源前端' : '后端排障'}）`,
      cwd: `D:/work/project-${i % 4}`,
      parentSession: i % 9 === 0 ? 'sess-parent-0001' : null,
      preset: i % 5 === 4 ? '' : ['default', 'code', 'research'][i % 3],
      createdAt: T0 - i * 3600_000,
      updatedAt: i === 2 ? Date.UTC(2025, 10, 2, 12, 5, 0) : T0 - i * 120_000,
      bytes: 12000 + i * 512,
      format: i % 5 === 0 ? 'v3' : 'v4',
      usage: i % 7 === 5 ? null : makeUsage(i + 1, i % 4 !== 0),
    })
  }

  const trend = []
  for (let i = 29; i >= 0; i -= 1) {
    const date = new Date(T0 - i * 86400_000).toISOString().slice(0, 10)
    if (i === 11 || i === 23) {
      trend.push({ date, missing: true, input: 0, output: 0, cacheRead: 0, cacheWrite: 0, calls: 0, cost: 0 })
    } else {
      trend.push({
        date,
        input: 45000 + i * 2300,
        output: 12000 + i * 700,
        cacheRead: 30000 + i * 1100,
        cacheWrite: 2000 + i * 50,
        calls: 40 + i,
        cost: Number((1.2 + i * 0.03).toFixed(4)),
      })
    }
  }

  const byProviderModel = [
    { key: 'deepseek:deepseek-v4-pro', provider: 'deepseek', model: 'deepseek-v4-pro', ...makeUsage(21, true) },
    { key: 'openai:gpt-5.4', provider: 'openai', model: 'gpt-5.4', ...makeUsage(9, false) },
    { key: 'custom:glm-5', model: 'glm-5', ...makeUsage(4, true) },
    { model: 'model-only-keyless', ...makeUsage(2, false) },
    { ...makeUsage(1, false) },
  ]

  const totals = { ...makeUsage(50, true), costCny: 99.4321 }

  const baseAutonomy = {
    version: 4,
    rootSessionId: 'root-session-1',
    present: true,
    problem: '',
    stopped: null,
    reconciliationProblem: '',
    project: {
      id: 'proj-alpha',
      objective: '完成客户端差分等价重构并上线',
      scope: 'dsh-codenow 客户端',
      nextAction: '跑通基线差分测试后合并产物',
      createdAt: T0 - 3600_000,
      cwd: 'D:/work/project-1/dsh-codenow',
      cwdSource: 'session',
      deliveredAt: null,
      acceptance: ['快照零差异', '指标达标'],
      tasks: [
        { id: 't1', status: 'verified', artifactStamp: 'sha-1', verification: { verdict: 'pass', artifactStamp: 'sha-1' } },
        { id: 't2', status: 'verified', artifactStamp: 'sha-2', verification: { verdict: 'pass', artifactStamp: 'sha-old' } },
        { id: 't3', status: 'in_progress', artifactStamp: 'sha-3' },
        { id: 't4', status: 'pending' },
      ],
      stages: [],
      questions: [
        { id: 'q1', question: '是否采用方案 A 的构建入口？', answeredAt: null },
        { id: 'q2', question: '已确认问题', answeredAt: T0 - 1000 },
        { id: 'q3', question: '是否保留旧端口兼容？', answeredAt: '' },
      ],
      openQuestions: [],
      verifications: [],
      deliverBlockers: [],
    },
    deliveries: { total: 2, byStatus: { delivered: 1 }, unresolved: [{ id: 'd1' }, { id: 'd2' }] },
    unmapped: [],
  }

  const messagesBySession = new Map()
  for (const s of sessions.slice(0, 60)) {
    const list = []
    const count = s.id === 'sess-lead-001' ? 135 : 60 + (s.id.charCodeAt(s.id.length - 1) % 70)
    for (let seq = 1; seq <= count; seq += 1) {
      const time = T0 - (count - seq) * 45_000
      if (seq % 2 === 1) {
        list.push({ seq, time, role: 'user', text: `第 ${seq} 条用户指令：请检查模块 ${seq % 9} 的实现 (${s.id.slice(0, 12)})` })
      } else {
        const variant = seq % 8
        const msg = { seq, time, role: 'assistant', text: `第 ${seq} 条回复：已完成检查并给出结论。\n- 细节 A\n- 细节 B` }
        if (variant !== 2 && variant !== 0) msg.provider = variant === 4 ? '' : 'deepseek'
        if (variant !== 0 && variant !== 6) msg.model = 'deepseek-v4-pro'
        list.push(msg)
      }
    }
    messagesBySession.set(s.id, list)
  }
  for (const s of sessions.slice(0, 40)) {
    if (!messagesBySession.has(s.id)) messagesBySession.set(s.id, [])
  }

  const stages = ['review', 'blocked', 'queued', 'working', 'stalled', 'unknown', 'custom-stage', undefined]
  const tasksValue = {
    tasks: stages.map((stage, i) => ({
      id: `task-${i}`,
      revision: i + 1,
      subject: `任务主题 ${i + 1}`,
      description: `任务详细说明 ${i + 1}：` + '补充上下文说明。'.repeat(12),
      status: ['in_progress', 'pending', 'completed', 'open'][i % 4],
      blockedBy: i % 3 === 1 ? ['task-0', 'task-2'] : [],
      at: T0 - i * 90_000,
      seq: 100 + i,
      ...(stage !== undefined ? { stage } : {}),
      waitingOn: i % 3 === 1 ? 'task-0' : null,
    })),
    actions: Array.from({ length: 12 }, (_, i) => ({
      seq: 200 + i,
      time: T0 - i * 60_000,
      name: ['assign', 'review', 'handoff'][i % 3],
      target: i % 4 === 3 ? '' : `agent-${i % 5}`,
      summary: i % 5 === 4 ? '' : `动作摘要 ${i}`,
    })),
    teammates: [
      { name: 'frontend-design-engineer', description: '前端界面', phase: 'active', at: T0 - 5000 },
      { name: 'test-engineer', description: '测试工程师', phase: 'idle', at: T0 - 10000 },
      { name: 'security-engineer', description: '安全工程师', phase: 'active', at: T0 - 20000 },
    ],
    todos: [
      { content: '核对快照差异', status: 'in_progress' },
      { content: '收集代码指标', status: 'pending' },
      { content: '建立测试夹具', status: 'completed' },
    ],
  }

  const baseSetup = {
    skills: {
      root: 'C:/Users/16520/.dsh/skills',
      items: [
        { name: 'ponytail', installed: true },
        { name: 'frontend-design', installed: true },
        { name: 'office', installed: true },
      ],
    },
    mcp: { name: 'codenow', bridge: 'npx tsx src/host/mcp-bridge.ts', registered: true, enabled: true },
    blender: { versions: ['4.2', '3.6'], addons: ['codenow_bridge'], bundled: true },
    host: 'dsh 2.1',
  }

  return { realRoles, richRoles, sessions, trend, byProviderModel, totals, baseAutonomy, messagesBySession, tasksValue, baseSetup }
}

const world = buildWorld()

function defaultSetupMissing() {
  const s = structuredClone(world.baseSetup)
  s.skills.items[1].installed = false
  s.mcp.registered = false
  s.mcp.enabled = false
  s.blender.addons = []
  return s
}

function makeStateValue(overrides = {}) {
  return {
    home: 'C:/Users/16520',
    ledgerFound: true,
    currency: 'CNY',
    roles: world.richRoles,
    totals: world.totals,
    trend: world.trend,
    sessionsTotal: world.sessions.length,
    byProviderModel: world.byProviderModel,
    sessions: world.sessions.slice(0, 40),
    autonomy: world.baseAutonomy,
    ...overrides,
  }
}

function sessionsPageRouter(pool, payload = {}) {
  const offset = Math.max(0, Number(payload.offset ?? 0) || 0)
  const limit = Math.min(100, Math.max(1, Number(payload.limit ?? 40) || 40))
  const needle = String(payload.q ?? '').trim().toLowerCase()
  const wantUsage = Boolean(payload.withUsage)
  const matched = pool.filter((s) => {
    if (wantUsage && !s.usage) return false
    if (!needle) return true
    return [s.id, s.title || '', s.cwd || '', s.preset || ''].some((v) => String(v).toLowerCase().includes(needle))
  })
  const items = matched.slice(offset, offset + limit)
  return { ok: true, value: { total: matched.length, offset, limit, items } }
}

function chatPage(sessionId, payload = {}, opts = {}) {
  const all = world.messagesBySession.get(sessionId) ?? []
  const limit = Math.max(1, Number(payload.limit ?? 50) || 50)
  const filtered = payload.before != null ? all.filter((m) => m.seq < payload.before) : all
  const page = filtered.slice(Math.max(0, filtered.length - limit))
  const hasMoreField = opts.omitHasMore ? {} : { hasMore: opts.hasMoreOverride !== undefined ? opts.hasMoreOverride : filtered.length > page.length }
  return {
    ok: true,
    value: {
      messages: page,
      ...hasMoreField,
      oldestSeq: page.length ? page[0].seq : null,
    },
  }
}

function makeDefaultRouter(hooks = {}) {
  const state = {
    setup: structuredClone(world.baseSetup),
    liveAgents: null,
    sessionsPool: world.sessions,
    value: makeStateValue(),
    ...(hooks.state ?? {}),
  }
  const router = (endpoint, payload, meta) => {
    if (hooks.before) {
      const handled = hooks.before(endpoint, payload, meta, state)
      if (handled !== undefined) return handled
    }
    switch (endpoint) {
      case 'state':
        return { ok: true, value: state.value }
      case 'sessions':
        return sessionsPageRouter(state.sessionsPool, payload)
      case 'chat':
        return chatPage(payload?.sessionId, payload, state.chatOpts ?? {})
      case 'tasks':
        return {
          ok: true,
          value: state.emptyTasks || payload?.sessionId === 'sess-empty-tasks'
            ? { tasks: [], actions: [], teammates: [], todos: [] }
            : world.tasksValue,
        }
      case 'live':
        if (state.liveAgents !== null && state.liveAgents !== undefined) {
          return typeof state.liveAgents === 'function' ? state.liveAgents(payload, meta) : { ok: true, value: { agents: state.liveAgents, unresolved: [] } }
        }
        return {
          ok: true,
          value: {
            agents: [
              { id: 'lead-1', name: 'chief-engineer', label: '主智能体', model: 'deepseek:deepseek-v4-pro', role: 'lead', parent: null },
            ],
            unresolved: [],
          },
        }
      case 'setup':
        return { ok: true, value: state.setup }
      case 'install': {
        if (state.installFail) return { ok: false, error: { code: 'denied', message: state.installFail } }
        if (payload?.target === 'mcp') {
          state.setup.mcp.registered = true
          state.setup.mcp.enabled = true
        } else {
          state.setup.blender.addons = ['codenow_bridge']
        }
        return { ok: true, value: { ok: true } }
      }
      default:
        return { ok: false, error: { code: 'unknown-endpoint', message: `未知端点 ${endpoint}` } }
    }
  }
  return { router, state }
}

function agentListRich() {
  return [
    { id: 'lead-1', name: 'chief-engineer', label: '首席', model: 'deepseek:deepseek-v4-pro', role: 'lead', parent: null },
    { id: 'a1', name: 'frontend-design-engineer', label: '前端设计师', model: 'deepseek:deepseek-v4-pro', role: 'teammate', parent: 'lead-1' },
    { id: 'a2', name: 'backend-engineer', label: '', title: '后端专家（标题）', model: 'openai:gpt-5.4', role: 'teammate', parent: 'lead-1' },
    { id: 'a3', name: '', label: '', title: '', model: 'ab:short-prefix-model', role: 'teammate', parent: 'lead-1' },
    { id: 'a4', name: 'security-engineer', label: '安全专家', model: 'toolong:not-stripped', role: 'teammate', parent: 'lead-1' },
    { id: 'a5', name: 'model-less', label: '', title: '', model: '', role: 'teammate', parent: 'lead-1' },
  ]
}

function tabButtons(h) {
  return h.findAll((n) => n.kind === 'host' && n.tag === 'button' && n.props.role === 'tab')
}

function clickTabById(h, id) {
  const node = tabButtons(h).find((n) => n.props.id === `cn-tab-${id}`)
  if (!node) throw new Error(`Tab button cn-tab-${id} not found`)
  h.clickNode(node)
}

function sessionButtons(h) {
  return h.findAll((n) => n.kind === 'host' && n.tag === 'button' && n.props['aria-pressed'] !== undefined)
}

function findById(h, id) {
  const node = h.findAll((n) => n.kind === 'host' && n.props.id === id)[0]
  if (!node) throw new Error(`Element id=${id} not found`)
  return node
}

function exactButton(h, text, index = 0) {
  const matches = h.findAll((n) => n.kind === 'host' && n.tag === 'button' && h.textOf(n) === text)
  if (!matches[index]) throw new Error(`Exact button "${text}" (index ${index}) not found`)
  h.clickNode(matches[index])
}

function clickByAriaLabel(h, label) {
  const node = h.findAll((n) => n.kind === 'host' && n.props['aria-label'] === label)[0]
  if (!node) throw new Error(`Element aria-label=${label} not found`)
  h.clickNode(node)
}

function streamNode(h) {
  const node = h.findAll((n) => n.kind === 'host' && n.props.className === 'cn-stream')[0]
  if (!node) throw new Error('cn-stream node not found')
  return node
}

// ---------------------------------------------------------------------------
// Scenarios
// ---------------------------------------------------------------------------
const scenarios = []
const addScenario = (name, run, options = {}, beforeMount = null) =>
  scenarios.push({ name, run, options, beforeMount })

addScenario('slot-descriptors-and-exports', async ({ h, record }) => {
  const mod = h.apply()
  record('after-apply', {
    modKeys: Object.keys(mod).sort(),
    modInject: mod.inject,
    desc: h.descriptorSnapshot(),
    labels: h.registrations.size
      ? [...h.registrations.values()].map(({ desc }) => (desc.label ? desc.label() : null))
      : [],
  })
})

addScenario('panel-deferred-loading-then-rich-autopick', async ({ h, record }) => {
  const firstState = deferred()
  const firstSetup = deferred()
  let stateCalls = 0
  let setupCalls = 0
  const base = makeDefaultRouter()
  const stateRef = base.state
  setRouterHolder(h, (endpoint, payload, meta) => {
    if (endpoint === 'state' && stateCalls++ === 0) return firstState.promise
    if (endpoint === 'setup' && setupCalls++ === 0) return firstSetup.promise
    return base.router(endpoint, payload, meta)
  })
  h.apply()
  h.mount(h.registrations.get('main').Comp)
  record('mounted-loading', { active: h.activeElementInfo() })

  const missingSetup = defaultSetupMissing()
  firstSetup.resolve({ ok: true, value: missingSetup })
  await h.settle()
  record('setup-missing-state-still-loading')

  stateRef.value = makeStateValue({ sessionsTotal: 95 })
  firstState.resolve({ ok: true, value: stateRef.value })
  await h.settle(12)
  record('after-autopick-settled', { timers: h.activeTimerSnapshot() })

  // Trigger manual refresh + dedup while a refresh is in-flight
  const slow = deferred()
  let slowCalls = 0
  setRouterHolder(h, (endpoint, payload, meta) => {
    if (endpoint === 'state' && slowCalls++ === 0) return slow.promise
    return base.router(endpoint, payload, meta)
  })
  h.clickButton('刷新')
  record('refresh-clicked-pending')
  h.clickButton('刷新')
  record('second-refresh-clicked-while-disabled')
  slow.resolve({ ok: true, value: makeStateValue({ sessionsTotal: 96 }) })
  await h.settle()
  record('manual-refresh-resolved')
})

// Holder for overriding a harness's rpc router from inside run() before mount:
// scenario.beforeMount installs `h.setRouter`, or harness reads `env.routerOverride`.
function setRouterHolder(h, fn) {
  h.env.routerOverride = fn
}

// Wire createHarness rpc to consult env.routerOverride dynamically via a small patch below.

addScenario('panel-all-tabs-click-and-keyboard-navigation', async ({ h, record }) => {
  h.apply()
  h.mount(h.registrations.get('main').Comp)
  await h.settle()
  record('initial-team-tab')

  for (const id of ['chat', 'tasks', 'cache', 'usage', 'team']) {
    clickTabById(h, id)
    record(`clicked-${id}-immediate`)
    await h.settle()
    record(`clicked-${id}-settled`)
  }

  const keys = ['ArrowRight', 'ArrowRight', 'ArrowLeft', 'ArrowDown', 'ArrowUp', 'Home', 'End', 'End', 'Home', 'Enter', 'Tab', 'Escape']
  for (const key of keys) {
    const active = tabButtons(h).find((n) => n.props.tabIndex === 0) ?? tabButtons(h)[0]
    const ev = h.keyDownNode(active, key)
    await h.settle()
    record(`keydown-${key}`, {
      defaultPrevented: ev.defaultPrevented,
      propagationStopped: ev.propagationStopped,
      activeElement: h.activeElementInfo(),
    })
  }
})

addScenario('panel-visibility-poll-and-unmount-cleanup', async ({ h, record }) => {
  const base = makeDefaultRouter()
  h.apply()
  h.mount(h.registrations.get('main').Comp)
  await h.settle()
  record('mounted')

  await settleTimers(h, 8000)
  record('after-8000-visible')

  h.setVisibility('hidden')
  h.advanceTimers(24000)
  await h.settle()
  record('after-24000-hidden')

  h.setVisibility('visible')
  h.advanceTimers(8000)
  await h.settle()
  record('after-8000-visible-again')
  void base
}, {})

function settleTimers(h, ms) {
  h.advanceTimers(ms)
  return h.settle()
}

addScenario('session-search-pagination-and-pager-clicks', async ({ h, record }) => {
  h.apply()
  h.mount(h.registrations.get('main').Comp)
  await h.settle()

  clickTabById(h, 'usage')
  await h.settle()
  record('usage-tab-initial')

  const nextUsage = h.findAll((n) => n.kind === 'host' && n.tag === 'button' && h.textOf(n) === '下一页')
  h.clickNode(nextUsage[0])
  record('usage-next-click-immediate')
  await h.settle()
  record('usage-next-click-settled')

  h.clickButton('上一页')
  await h.settle()
  record('usage-prev-click-settled')

  clickTabById(h, 'chat')
  await h.settle()
  record('chat-tab-initial')

  h.changeById('cn-session-search', '项目 2')
  record('chat-search-typed-before-debounce')
  await settleTimers(h, 150)
  record('chat-search-after-150ms')
  await settleTimers(h, 160)
  await h.settle()
  record('chat-search-after-debounce')

  h.changeById('cn-session-search', '')
  await settleTimers(h, 350)
  await h.settle()
  record('chat-search-cleared')
})

addScenario('degraded-sessions-fallback-reason-and-offset-clamp', async ({ h, record }) => {
  h.apply()
  h.mount(h.registrations.get('main').Comp)
  await h.settle()

  let mode = 'unknown-endpoint'
  setRouterHolder(h, (endpoint, payload) => {
    if (endpoint === 'sessions') {
      if (mode === 'unknown-endpoint') return { ok: false, error: { code: 'unknown-endpoint', message: 'not found' } }
      if (mode === 'internal') return { ok: false, error: { code: 'internal', message: 'Host 尚未升级分页' } }
      if (mode === 'throw') throw new Error('网络超时断开')
      if (mode === 'non-array-items') return { ok: true, value: { items: null, total: 10 } }
    }
    if (endpoint === 'state') return { ok: true, value: makeStateValue() }
    return undefined
  })
  // Use wrapper below via env.routerFallback for fallthrough
  h.env.routerFallback = makeDefaultRouter().router

  clickTabById(h, 'chat')
  await h.settle()
  record('degraded-unknown-endpoint-chat')

  h.changeById('cn-session-search', '极源前端')
  await settleTimers(h, 320)
  await h.settle()
  record('degraded-filtered-by-title')

  h.clickButton('下一页')
  await h.settle()
  record('degraded-page-2')

  // Now change query so matched < offset to hit clamp logic
  h.changeById('cn-session-search', '项目-3')
  await settleTimers(h, 320)
  await h.settle()
  record('degraded-offset-clamped')

  mode = 'internal'
  h.changeById('cn-session-search', '项目-3')
  h.changeById('cn-session-search', '项目')
  await settleTimers(h, 320)
  await h.settle()
  record('degraded-internal-with-reason')

  mode = 'throw'
  h.changeById('cn-session-search', '项目')
  h.changeById('cn-session-search', '极源')
  await settleTimers(h, 320)
  await h.settle()
  record('degraded-throw')

  mode = 'non-array-items'
  h.changeById('cn-session-search', '')
  await settleTimers(h, 320)
  await h.settle()
  record('degraded-non-array-items')

  clickTabById(h, 'tasks')
  await h.settle()
  record('tasks-withusage-filter-against-snapshot')
})

addScenario('chat-session-switch-immediate-hide-and-stale-guard', async ({ h, record }) => {
  h.apply()
  h.mount(h.registrations.get('main').Comp)
  await h.settle()
  clickTabById(h, 'chat')
  await h.settle()
  record('chat-initial-autopicked-first-session')

  const slowA = deferred()
  let holdA = false
  const base = makeDefaultRouter()
  h.env.routerOverride = (endpoint, payload) => {
    if (endpoint === 'chat' && payload.sessionId !== 'sess-lead-001' && holdA) return slowA.promise
    return base.router(endpoint, payload)
  }
  const btns = sessionButtons(h)
  const secondId = btns[1].props.title
  holdA = true
  h.clickNode(btns[1])
  record('immediately-after-pick-second-session-before-resolve')
  h.clickNode(sessionButtons(h)[2])
  record('immediately-after-pick-third-session-before-resolve')
  holdA = false
  await h.settle(6)
  record('third-session-resolved')
  slowA.resolve(chatPage(secondId))
  await h.settle(6)
  record('late-response-from-abandoned-request-must-not-pollute')
})

addScenario('chat-load-older-scroll-behavior-poll-and-return-latest', async ({ h, record }) => {
  h.apply()
  h.mount(h.registrations.get('main').Comp)
  await h.settle()
  clickTabById(h, 'chat')
  await h.settle()
  record('initial-chat')

  // Simulate user scrolling up away from bottom
  let stream = streamNode(h)
  stream.dom.scrollHeight = 3000
  stream.dom.clientHeight = 500
  stream.dom.scrollTop = 200
  h.fireEvent(stream, 'onScroll')
  record('after-scroll-away-from-latest')

  h.advanceTimers(8000)
  await h.settle()
  record('after-8s-poll-while-away-from-latest')

  // Load older messages until Host reports hasMore=false
  for (let step = 1; step <= 5; step += 1) {
    const btn = h.findAll((n) => n.kind === 'host' && n.props['aria-label'] === '加载更早的消息')[0]
    if (!btn) break
    h.clickNode(btn)
    if (step === 1) record('load-older-clicked-immediate')
    await h.settle()
    record(`load-older-${step}-settled`)
    if (step === 1) {
      stream = streamNode(h)
      record('after-load-older-scrollTop-observed')
    }
  }

  h.clickButton('回到最新')
  record('after-return-latest-click')
  stream = streamNode(h)
  stream.dom.scrollTop = 100000
  h.fireEvent(stream, 'onScroll')
  record('after-scroll-to-bottom')
  void stream
})

addScenario('chat-error-retry-and-empty-session-states', async ({ h, record }) => {
  let chatFailCount = 3
  h.env.routerOverride = (endpoint, payload) => {
    if (endpoint === 'chat') {
      if (payload.sessionId === 'sess-empty-chat') return { ok: true, value: { messages: [], hasMore: false, oldestSeq: null } }
      if (chatFailCount > 0) {
        chatFailCount -= 1
        return { ok: false, error: { code: 'log-broken', message: `会话日志损坏 #${chatFailCount}` } }
      }
      if (payload.sessionId === 'sess-fetch-throw') throw new Error('连接被重置')
    }
    return undefined
  }
  h.env.routerFallback = makeDefaultRouter({
    state: {
      sessionsPool: [...world.sessions.slice(0, 5), { ...world.sessions[0], id: 'sess-empty-chat', title: '空会话测试' }],
    },
  }).router

  h.apply()
  h.mount(h.registrations.get('main').Comp)
  await h.settle()
  clickTabById(h, 'chat')
  await h.settle()
  record('initial-chat-error')

  // Poll tick after error without messages
  await settleTimers(h, 8000)
  record('chat-after-poll-still-error-recovered-or-attempts')

  exactButton(h, '重试')
  await h.settle()
  record('after-retry-success')

  // Select empty session
  const emptyBtn = sessionButtons(h).find((n) => n.props.title === 'sess-empty-chat')
  if (emptyBtn) h.clickNode(emptyBtn)
  await h.settle()
  record('empty-session-selected')
})

addScenario('panel-state-errors-http-envelope-and-fetch-fallback', async ({ h, record, setRouter }) => {
  let stateMode = 'http-500'
  const defaultR = makeDefaultRouter().router
  const runState = (endpoint, payload) => {
    if (endpoint !== 'state') return defaultR(endpoint, payload)
    if (stateMode === 'http-500') return { __httpError: 500, text: '内部服务错误 stack trace', statusText: 'Internal Server Error' }
    if (stateMode === 'http-empty') return { __httpError: 502, text: '', statusText: 'Bad Gateway' }
    if (stateMode === 'not-ok') return { ok: false, error: { code: 'forbidden', message: '无权读取该会话账本' } }
    if (stateMode === 'not-ok-no-message') return { ok: false, error: { code: 'weird' } }
    if (stateMode === 'throw') throw new Error('ECONNREFUSED 127.0.0.1')
    if (stateMode === 'empty-message-error') throw new Error('')
    if (stateMode === 'raw-body-ok') return { __rawBody: makeStateValue({ sessionsTotal: 77 }) }
    return { ok: true, value: makeStateValue() }
  }
  setRouter(runState)

  h.apply()
  h.mount(h.registrations.get('main').Comp)
  await h.settle()
  record('http-500-error-state')

  for (const m of ['http-empty', 'not-ok', 'not-ok-no-message', 'throw', 'empty-message-error', 'raw-body-ok', 'ok']) {
    stateMode = m
    h.clickButton('刷新')
    record(`${m}-refresh-immediate`)
    await h.settle()
    record(`${m}-refresh-settled`)
  }
}, { connectionMode: 'none' })

addScenario('transport-connection-rpc-reject-sync-throw-fallback', async ({ h, record, setRouter }) => {
  const base = makeDefaultRouter().router
  let connMode = 'ok'
  // Patch window fetch count handled by harness rpcLog. Simulate connection failure via custom router behavior keyed by meta.transport:
  setRouter((endpoint, payload, meta) => {
    if (meta.transport === 'connection') {
      if (connMode === 'reject') return Promise.reject(new Error('connection channel lost'))
      if (connMode === 'sync-throw') throw new Error('sync bridge failure')
    }
    return base(endpoint, payload, meta)
  })
  h.apply()
  h.mount(h.registrations.get('main').Comp)
  await h.settle()
  record('connection-ok')

  connMode = 'reject'
  h.clickButton('刷新')
  await h.settle()
  record('connection-reject-fell-back-to-fetch')

  connMode = 'sync-throw'
  clickTabById(h, 'tasks')
  await h.settle()
  record('connection-sync-throw-fell-back-to-fetch')
})

addScenario('transport-no-connection-modes', async ({ h, record }) => {
  h.apply()
  h.mount(h.registrations.get('main').Comp)
  await h.settle()
  clickTabById(h, 'cache')
  await h.settle()
  record('degraded-connection-mode-done')
}, { connectionMode: 'none' })

addScenario('transport-connection-mode-noRpc', async ({ h, record }) => {
  h.apply()
  h.mount(h.registrations.get('main').Comp)
  await h.settle()
  record('noRpc-mode')
}, { connectionMode: 'noRpc' })

addScenario('transport-connection-mode-never-call', async ({ h, record }) => {
  h.apply()
  h.mount(h.registrations.get('main').Comp)
  await h.settle()
  record('never-call-mode')
}, { connectionMode: 'never-call' })

addScenario('scheme-detection-all-branches-light-and-dark', async ({ h, record }) => {
  h.apply()
  h.mount(h.registrations.get('main').Comp)
  await h.settle()
  record('initial-scheme', { schemeStyle: findById(h, 'cn-tab-team').props.style })

  h.setColorScheme('light')
  h.triggerMutation()
  record('explicit-light-via-colorScheme')

  h.setColorScheme('dark')
  h.triggerMutation()
  record('explicit-dark-via-colorScheme')

  h.setColorScheme('')
  h.setBodyDarkAttr(true)
  h.triggerMutation()
  record('body-dark-attr-dark')

  h.setBodyDarkAttr(false)
  h.setComputedColor('rgb(245, 247, 250)')
  h.triggerMutation()
  record('computed-light-color')

  h.setComputedColor('rgb(24, 26, 32)')
  h.triggerMutation()
  record('computed-dark-color')

  h.setComputedColor('rgba(250, 250, 250, 0.98)')
  h.setDarkMedia(false)
  record('computed-near-white-rgba')

  h.setComputedColor('transparent')
  h.setDarkMedia(true)
  record('transparent-color-falls-back-to-media-dark')

  h.setDarkMedia(false)
  record('media-switched-to-light')

  // Also CoordHeaderAction scheme tracking
  const coordComp = h.registrations.get('conversation.session.header.actions').Comp
  h.unmount()
  // Fresh harness per phase handled via second component tree is covered in multi-mount scenario.
  void coordComp
})

addScenario('scheme-initial-from-options-dark-media-and-colorScheme', async ({ h, record }) => {
  h.apply()
  h.mount(h.registrations.get('main').Comp)
  await h.settle()
  record('initial-mounted-scheme')
}, { darkMedia: true, computedColor: 'rgb(20, 20, 24)' }, (h) => {
  // beforeMount runs before apply; set explicit document colorScheme on documentElement via style
  h.document.documentElement.style.colorScheme = 'dark'
})

addScenario('narrow-wide-resize-observer-orientation', async ({ h, record }) => {
  h.apply()
  h.mount(h.registrations.get('main').Comp)
  await h.settle()
  const nav = h.findAll((n) => n.kind === 'host' && n.props.role === 'tablist')[0]
  record('initial-orientation', { navDomAttrs: { ...nav.dom.__imperativeAttrs }, clientWidth: nav.dom.clientWidth })

  for (const w of [375, 600, 760, 761, 1024, 1440, 500]) {
    h.triggerResize(w)
    record(`resize-${w}`, { navDomAttrs: { ...nav.dom.__imperativeAttrs } })
  }
})

addScenario('panel-without-resize-observer-api', async ({ h, record }) => {
  h.apply()
  h.mount(h.registrations.get('main').Comp)
  await h.settle()
  record('no-resize-observer-api')
}, { noResizeObserver: true })

addScenario('team-tab-loading-empty-and-no-lead-variants', async ({ h, record }) => {
  let variant = 0
  const variants = [
    makeStateValue({ roles: [] }),
    makeStateValue({ roles: world.realRoles.filter((r) => r.id === 'chief-engineer') }),
    makeStateValue({ roles: world.realRoles.filter((r) => r.id !== 'chief-engineer') }),
    makeStateValue({ roles: world.realRoles.map((r) => ({ ...r, summary: '', level: '', version: '', canHandoffTo: [] })) }),
    makeStateValue({ roles: undefined }),
  ]
  const base = makeDefaultRouter().router
  setRouterHolder(h, (endpoint, payload) => {
    if (endpoint === 'state') return { ok: true, value: variants[variant] }
    return base(endpoint, payload)
  })
  h.apply()
  h.mount(h.registrations.get('main').Comp)
  await h.settle()
  record('team-roles-empty')
  for (let i = 1; i < variants.length; i += 1) {
    variant = i
    h.clickButton('刷新')
    await h.settle()
    record(`team-variant-${i}`)
  }
})

addScenario('autonomy-variants-matrix', async ({ h, record }) => {
  const b = world.baseAutonomy
  const autoVariants = [
    undefined,
    { ...b, present: false, project: null },
    { ...b, problem: '项目根目录不存在或无权限读取 state.json' },
    { ...b, reconciliationProblem: '发现 2 条未映射的团队任务事件' },
    { ...b, stopped: { reason: '连续 3 次验证失败' } },
    { ...b, project: null, stopped: { reason: '' } },
    {
      ...b,
      project: { ...b.project, deliveredAt: T0, objective: '已完成的交付目标', nextAction: '' },
      deliveries: { total: 3, byStatus: { delivered: 3 }, unresolved: [] },
    },
    {
      ...b,
      project: {
        ...b.project,
        tasks: [
          { id: 'v1', status: 'verified', artifactStamp: 's1', verification: { verdict: 'pass', artifactStamp: 's1' } },
          { id: 'v2', status: 'verified', artifactStamp: 's2', verification: { verdict: 'fail', artifactStamp: 's2' } },
        ],
        questions: [],
        nextAction: '提交最终交付报告',
      },
    },
    { ...b, stopped: { reason: '用户叫停' }, project: null },
  ]
  let idx = 0
  const base = makeDefaultRouter().router
  setRouterHolder(h, (endpoint, payload) => {
    if (endpoint === 'state') return { ok: true, value: makeStateValue({ autonomy: autoVariants[idx] }) }
    return base(endpoint, payload)
  })
  h.apply()
  h.mount(h.registrations.get('main').Comp)
  await h.settle()
  record('auto-variant-0')
  for (let i = 1; i < autoVariants.length; i += 1) {
    idx = i
    h.clickButton('刷新')
    await h.settle()
    record(`auto-variant-${i}`)
  }
})

addScenario('environment-detection-install-success-and-failure', async ({ h, record }) => {
  const base = makeDefaultRouter()
  base.state.setup = defaultSetupMissing()
  base.state.installFail = '权限不足：无法写入 .mcp.json'
  let setupMode = 'ok'
  let installCount = 0
  setRouterHolder(h, (endpoint, payload, meta) => {
    if (endpoint === 'setup') {
      if (setupMode === 'throw') throw new Error('setup endpoint offline')
      if (setupMode === 'nonok') return { ok: false, error: { code: 'setup-fail', message: '环境接口返回失败' } }
      return { ok: true, value: base.state.setup }
    }
    if (endpoint === 'install') {
      installCount += 1
      // First install fails; later installs succeed WITHOUT mutating setup.mcp so button stays visible until final step
      if (installCount === 1) return { ok: false, error: { code: 'eacces', message: '权限不足：无法写入 .mcp.json' } }
      return { ok: true, value: { target: payload.target } }
    }
    return base.router(endpoint, payload, meta)
  })

  h.apply()
  h.mount(h.registrations.get('main').Comp)
  await h.settle()
  record('env-initial-missing')

  h.clickButton('装 MCP')
  record('install-mcp-clicked-immediate')
  await h.settle()
  record('install-mcp-failed-note')

  setupMode = 'throw'
  h.clickButton('装 MCP')
  await h.settle()
  record('install-ok-then-loadenv-rejects')

  setupMode = 'nonok'
  h.clickButton('装 MCP')
  await h.settle()
  record('install-ok-then-loadenv-nonok-note')

  // Final step: setup returns ready MCP + addon and missing 1 skill
  setupMode = 'ok'
  base.state.setup.mcp.registered = true
  base.state.setup.blender.addons = ['bridge-addon']
  base.state.setup.skills.items[0].installed = false
  h.clickButton('装 Blender addon')
  await h.settle()
  record('partially-ready-env-buttons-hidden')
})

addScenario('env-setup-nonok-empty-skills-and-null-value', async ({ h, record }) => {
  let setupValue = { ok: false, error: { code: 'setup-denied', message: '读取环境配置被拒绝' } }
  h.env.routerOverride = (endpoint) => (endpoint === 'setup' ? setupValue : undefined)
  h.apply()
  h.mount(h.registrations.get('main').Comp)
  await h.settle()
  record('setup-nonok-error-message')

  setupValue = { ok: true, value: { skills: { root: '/x', items: [] }, mcp: { registered: false }, blender: { versions: [], addons: [], bundled: false } } }
  void setupValue
})

addScenario('env-empty-skills-install-fail-default-msgs', async ({ h, record }) => {
  h.env.routerOverride = (endpoint) => {
    if (endpoint === 'install') return { ok: false, error: {} }
    if (endpoint === 'setup') return { ok: true, value: { skills: { root: '/x', items: [] }, mcp: { registered: false }, blender: { versions: [], addons: [] } } }
    return undefined
  }
  h.apply()
  h.mount(h.registrations.get('main').Comp)
  await h.settle()
  record('empty-skills-branch')

  h.clickButton('装 MCP')
  await h.settle()
  record('install-fail-default-msg')

  h.clickButton('装 Blender addon')
  await h.settle()
  record('install-fail-default-msg-2')
})

addScenario('env-setup-null-value-renders-loading-state', async ({ h, record }) => {
  h.env.routerOverride = (endpoint) => (endpoint === 'setup' ? { ok: true, value: null } : undefined)
  h.apply()
  h.mount(h.registrations.get('main').Comp)
  await h.settle()
  record('setup-null-value-env-null')
})

addScenario('tasks-tab-rich-empty-error-retry-and-session-change', async ({ h, record }) => {
  const base = makeDefaultRouter()
  let failTasks = true
  h.env.routerOverride = (endpoint, payload) => {
    if (endpoint === 'tasks' && failTasks) return { ok: false, error: { code: 'tasks-fail', message: '无法解析 team 事件流' } }
    return base.router(endpoint, payload)
  }
  h.apply()
  h.mount(h.registrations.get('main').Comp)
  await h.settle()

  clickTabById(h, 'tasks')
  await h.settle()
  record('tasks-error-initial')

  failTasks = false
  exactButton(h, '重试')
  await h.settle()
  record('tasks-after-retry-rich')

  // Session select change to empty-tasks session
  h.changeById('cn-task-session', 'session-0001-proj-1')
  record('tasks-select-change-immediate')
  await h.settle()
  record('tasks-select-change-settled')

  // Switch to a session with zero todos/tasks
  base.state.emptyTasks = true
  h.changeById('cn-task-session', world.sessions[1].id)
  await h.settle()
  record('tasks-both-empty')

  base.state.emptyTasks = false
  // Session not present in current page -> placeholder option
  h.changeById('cn-task-session', 'sess-not-in-listing-abcdef123456')
  await h.settle()
  record('tasks-session-not-in-listing')

  h.changeById('cn-task-session', '')
  record('tasks-session-cleared-immediate')
  await h.settle()
  record('tasks-session-cleared-settled')
})

addScenario('tasks-tab-projections-empty-todos-only-tasks-and-only-todos', async ({ h, record }) => {
  const customTasks = {
    onlyTodos: { tasks: [], actions: [], teammates: [], todos: world.tasksValue.todos },
    onlyTasks: { ...world.tasksValue, todos: [] },
    onlyActions: { tasks: [], todos: [], teammates: [], actions: world.tasksValue.actions },
  }
  let mode = 'onlyTodos'
  const base = makeDefaultRouter().router
  h.env.routerOverride = (endpoint, payload) => {
    if (endpoint === 'tasks') return { ok: true, value: customTasks[mode] }
    return base(endpoint, payload)
  }
  h.apply()
  h.mount(h.registrations.get('main').Comp)
  await h.settle()
  clickTabById(h, 'tasks')
  await h.settle()
  record('only-todos')
  mode = 'onlyTasks'
  h.changeById('cn-task-session', world.sessions[2].id)
  await h.settle()
  record('only-tasks')
  mode = 'onlyActions'
  h.changeById('cn-task-session', world.sessions[3].id)
  await h.settle()
  record('only-actions')
})

addScenario('usage-tab-currency-ledger-trend-and-model-edge-cases', async ({ h, record }) => {
  const variants = [
    makeStateValue({
      currency: 'USD',
      ledgerFound: false,
      totals: { ...world.totals, costCny: undefined },
      byProviderModel: [
        { provider: 'p1', model: 'm1', ...makeUsage(1, false) },
        { provider: 'p2', model: 'm1', ...makeUsage(2, false) },
        { model: 'm2', ...makeUsage(3, true) },
      ],
    }),
    makeStateValue({
      trend: [],
      byProviderModel: [],
      totals: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, reasoning: 0, calls: 0, cost: 0 },
      sessionsTotal: 0,
      sessions: [],
    }),
    makeStateValue({
      trend: Array.from({ length: 30 }, (_, i) => ({ date: `2026-03-${String(i + 1).padStart(2, '0')}`, missing: true, input: 0, output: 0, cacheRead: 0, cacheWrite: 0, calls: 0, cost: 0 })),
      sessionsTotal: undefined,
    }),
    makeStateValue({
      currency: 'USD',
      totals: { input: 10, output: 5, cacheRead: 1, cost: 0 },
      sessions: world.sessions.slice(0, 5).map((s) => ({ ...s, usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, calls: 0, cost: 0 } })),
    }),
  ]
  let idx = 0
  const base = makeDefaultRouter().router
  setRouterHolder(h, (endpoint, payload) => {
    if (endpoint === 'state') return { ok: true, value: variants[idx] }
    if (endpoint === 'sessions') return sessionsPageRouter(variants[idx].sessions, payload)
    return base(endpoint, payload)
  })
  h.apply()
  h.mount(h.registrations.get('main').Comp)
  await h.settle()
  clickTabById(h, 'usage')
  await h.settle()
  record('usage-variant-0')
  for (let i = 1; i < variants.length; i += 1) {
    idx = i
    h.clickButton('刷新')
    await h.settle()
    record(`usage-variant-${i}`)
  }
})

addScenario('cache-tab-pagination-and-ledger-missing', async ({ h, record }) => {
  const base = makeDefaultRouter()
  base.state.value = makeStateValue({ ledgerFound: false })
  h.apply()
  h.mount(h.registrations.get('main').Comp)
  await h.settle()
  clickTabById(h, 'cache')
  await h.settle()
  record('cache-ledger-missing-page-1')
  h.clickButton('下一页')
  await h.settle()
  record('cache-page-2')
  h.clickButton('下一页')
  await h.settle()
  record('cache-page-3-last')
  h.clickButton('上一页')
  await h.settle()
  record('cache-back-page-2')
})

addScenario('coord-header-action-agents-states-and-modal-lifecycle', async ({ h, record }) => {
  const { router, state } = makeDefaultRouter()
  let liveFail = false
  setRouterHolder(h, (endpoint, payload, meta) => {
    if (endpoint === 'live' && liveFail) return { ok: false, error: { code: 'no-team', message: '团队功能未启用' } }
    return router(endpoint, payload, meta)
  })
  h.apply()
  const Coord = h.registrations.get('conversation.session.header.actions').Comp
  h.mount(Coord, { sessionId: 'sess-lead-001' })
  await h.settle()
  record('chips-with-1-lead-agent')

  // Open modal and inspect portal tree, focus placement
  const chips = h.findAll((n) => n.kind === 'host' && n.tag === 'button' && n.props['aria-haspopup'] === 'dialog')[0]
  h.clickNode(chips)
  await h.settle()
  record('modal-opened-portal-and-focus', { activeElement: h.activeElementInfo(), timers: h.activeTimerSnapshot() })

  // Tab and Shift+Tab focus trap
  for (const [label, extra] of [
    ['tab-1', { shiftKey: false }],
    ['shift-tab-1', { shiftKey: true }],
    ['shift-tab-2', { shiftKey: true }],
    ['tab-2', { shiftKey: false }],
  ]) {
    const ev = h.fireKey('Tab', extra)
    record(`modal-${label}`, { defaultPrevented: ev.defaultPrevented, activeElement: h.activeElementInfo() })
  }

  // Live poll while open
  state.liveAgents = agentListRich()
  await settleTimers(h, 4000)
  record('modal-after-4s-poll-rich-agents')

  // Close via Escape and verify focus restoration
  const escEv = h.fireKey('Escape')
  record('after-escape-close', { defaultPrevented: escEv.defaultPrevented, activeElement: h.activeElementInfo(), timers: h.activeTimerSnapshot() })

  // Reopen, close via 关闭 button
  const chips2 = h.findAll((n) => n.kind === 'host' && n.tag === 'button' && n.props['aria-haspopup'] === 'dialog')[0]
  h.clickNode(chips2)
  await h.settle()
  exactButton(h, '关闭')
  await h.settle()
  record('closed-via-close-button', { activeElement: h.activeElementInfo() })

  // Reopen, click inner dialog (stopPropagation -> stays open), then click overlay (closes)
  const chips3 = h.findAll((n) => n.kind === 'host' && n.tag === 'button' && n.props['aria-haspopup'] === 'dialog')[0]
  h.clickNode(chips3)
  await h.settle()
  const dialog = h.findAll((n) => n.kind === 'host' && n.props.role === 'dialog')[0]
  const clickEv = h.clickNode(dialog)
  record('clicked-inside-dialog-stop-propagation', { propagationStopped: clickEv.propagationStopped })

  // Overlay is the fixed zIndex 9998 div; click its root DOM
  const overlays = h.findAll((n) => n.kind === 'host' && n.props.style && n.props.style.zIndex === 9998)
  h.clickNode(overlays[0])
  record('closed-via-overlay-click', { activeElement: h.activeElementInfo() })

  // Live error path
  liveFail = true
  const chips4 = h.findAll((n) => n.kind === 'host' && n.tag === 'button' && n.props['aria-haspopup'] === 'dialog')[0]
  h.clickNode(chips4)
  await h.settle()
  record('modal-open-live-error')

  liveFail = false
  await settleTimers(h, 4000)
  record('modal-live-error-recovered-by-poll')

  // Session prop update
  h.updateProps({ sessionId: 'session-0002-proj-2-abcdef1234' })
  await h.settle()
  record('session-id-prop-updated')
})

addScenario('coord-header-action-zero-and-empty-models-and-no-agents-at-all', async ({ h, record }) => {
  const base = makeDefaultRouter().router
  let liveValue = { agents: [], unresolved: [{ id: 'u1', title: '未解析' }] }
  setRouterHolder(h, (endpoint, payload) => {
    if (endpoint === 'live') return { ok: true, value: liveValue }
    return base(endpoint, payload)
  })
  h.apply()
  const Coord = h.registrations.get('conversation.session.header.actions').Comp
  h.mount(Coord, {})
  await h.settle()
  record('coord-no-session-prop-zero-agents')

  const chips = h.findAll((n) => n.kind === 'host' && n.tag === 'button' && n.props['aria-haspopup'] === 'dialog')[0]
  h.clickNode(chips)
  await h.settle()
  record('modal-zero-agents-no-lead-no-children')

  liveValue = { agents: [{ id: 'l2', name: 'chief-engineer', model: 'deepseek/deepseek-reasoner', role: 'lead' }] }
  h.advanceTimers(4000)
  await h.settle()
  record('modal-lead-model-slash-format')
})

addScenario('sidebar-entry-multiple-sizes', async ({ h, record }) => {
  h.apply()
  const Sidebar = h.registrations.get('sidebar.panellist').Comp
  h.mount(h.createElement('div', { id: 'sidebar-wrap' },
    h.createElement(Sidebar, { size: 16 }),
    h.createElement(Sidebar, { size: 20 }),
    h.createElement(Sidebar, { size: 24 }),
    h.createElement(Sidebar, { size: 32 }),
    h.createElement(Sidebar, {}),
  ))
  record('sidebar-icons')
})

addScenario('portal-fallback-when-react-dom-missing', async ({ h, record }) => {
  h.apply()
  const Coord = h.registrations.get('conversation.session.header.actions').Comp
  h.mount(Coord, { sessionId: 'sess-lead-001' })
  await h.settle()
  const chips = h.findAll((n) => n.kind === 'host' && n.tag === 'button' && n.props['aria-haspopup'] === 'dialog')[0]
  h.clickNode(chips)
  await h.settle()
  record('modal-inline-fallback-no-react-dom')
  h.fireKey('Escape')
  record('escape-closes-inline-fallback')
}, { noReactDom: true })

addScenario('portal-fallback-when-createportal-not-function', async ({ h, record }) => {
  h.apply()
  const Coord = h.registrations.get('conversation.session.header.actions').Comp
  h.mount(Coord, { sessionId: 'sess-lead-001' })
  await h.settle()
  const chips = h.findAll((n) => n.kind === 'host' && n.tag === 'button' && n.props['aria-haspopup'] === 'dialog')[0]
  h.clickNode(chips)
  await h.settle()
  record('modal-inline-fallback-no-createportal')
}, { noCreatePortal: true })

addScenario('injectcnstyles-idempotence-and-multi-root-mount-cleanup', async ({ h, record }) => {
  h.apply()
  const Panel = h.registrations.get('main').Comp
  const Coord = h.registrations.get('conversation.session.header.actions').Comp
  h.mount(h.createElement('div', { id: 'root-multi' },
    h.createElement(Panel, { key: 'p1' }),
    h.createElement(Coord, { key: 'c1', sessionId: 'sess-lead-001' }),
  ))
  await h.settle()
  const s1 = h.snapshot()
  record('multi-mounted-style-count', { styleCount: s1.styles.length })

  // Remove Panel, keep Coord, remount new Panel -> style element must stay single
  h.updateProps({
    children: [
      h.createElement(Coord, { key: 'c1', sessionId: 'sess-lead-001' }),
      h.createElement(Panel, { key: 'p2' }),
    ],
  })
  await h.settle()
  const s2 = h.snapshot()
  record('after-swap-panel-key-style-count', { styleCount: s2.styles.length })

  h.unmount()
  record('after-full-unmount-resources', { resourceCounts: h.resourceCounts() })
})

// ---------------------------------------------------------------------------
// Patch createHarness rpc so scenarios using setRouterHolder / env.routerOverride /
// env.routerFallback can dynamically intercept without touching harness internals.
// ---------------------------------------------------------------------------
// (Implemented via wrapper around options.rpc in runScenario below.)

async function runOneScenario(scenario, code, label) {
  let currentRouter = makeDefaultRouter().router
  const setRouter = (r) => {
    currentRouter = r
  }
  const h = createHarness({
    code,
    filename: `client-${label}.js`,
    rpc: (endpoint, payload, meta) => {
      if (typeof h.env.routerOverride === 'function') {
        const out = h.env.routerOverride(endpoint, payload, meta)
        if (out !== undefined) return out
      }
      const primary = currentRouter(endpoint, payload, meta)
      if (primary !== undefined) return primary
      if (typeof h.env.routerFallback === 'function') return h.env.routerFallback(endpoint, payload, meta)
      return makeDefaultRouter().router(endpoint, payload, meta)
    },
    ...scenario.options,
  })

  const trace = []
  const record = (step, extra = {}) => {
    const snap = h.snapshot()
    trace.push({
      step,
      styles: snap.styles,
      tree: snap.tree,
      rpc: h.rpcLog.map((r) => ({ ...r })),
      timers: h.activeTimerSnapshot(),
      resources: h.resourceCounts(),
      extra,
    })
  }

  if (scenario.beforeMount) await scenario.beforeMount(h)
  await scenario.run({ h, record, setRouter })
  if (!scenario.keepMounted) {
    h.unmount()
    record('after-unmount', { activeElement: h.activeElementInfo() })
    h.advanceTimers(30000)
    h.triggerMutation()
    await h.settle(4)
    record('after-unmount-timers-advance', { resourceCounts: h.resourceCounts() })
  }
  return trace
}

addScenario('chat-hasMore-null-and-nonoverlap-replace-and-window-trim', async ({ h, record }) => {
  const base = makeDefaultRouter()
  let mode = 'null-hasmore'
  setRouterHolder(h, (endpoint, payload) => {
    if (endpoint === 'chat') {
      if (mode === 'null-hasmore') return { ok: true, value: { messages: world.messagesBySession[payload.sessionId].slice(0, 20), hasMore: null, oldestSeq: 1 } }
      if (mode === 'shift-window') {
        // Non-overlapping page: only seq >= 500 while loaded seqs are 1..20
        const shifted = Array.from({ length: 55 }, (_, i) => ({ seq: 500 + i, time: world.T0 + i * 1000, role: i % 2 ? 'assistant' : 'user', text: '新页消息 ' + i, model: 'm', provider: 'p' }))
        return { ok: true, value: { messages: shifted, hasMore: true } }
      }
      if (mode === 'overlap-cap') {
        // Overlapping window that grows then shrinks below CHAT_PAGE -> Math.max(CHAT_PAGE, prev.messages.length)
        const msgs = Array.from({ length: 10 }, (_, i) => ({ seq: 15 + i, time: world.T0 + i * 1000, role: 'user', text: '重叠 ' + i, model: 'm', provider: 'p' }))
        return { ok: true, value: { messages: msgs, hasMore: true } }
      }
      if (mode === 'overlap-hug') {
        // Overlap merging that produces more than CHAT_PAGE messages so slice(-capacity) trims head
        const msgs = Array.from({ length: 60 }, (_, i) => ({ seq: 500 + i, time: world.T0 + i * 1000, role: 'assistant', text: '合并 ' + i, model: 'm', provider: 'p' }))
        return { ok: true, value: { messages: msgs, hasMore: false } }
      }
    }
    return base.router(endpoint, payload)
  })
  h.apply()
  h.mount(h.registrations.get('main').Comp)
  await h.settle()
  clickTabById(h, 'chat')
  await h.settle()
  record('hasMore-null-renders-neither-button-nor-earliest-marker')

  mode = 'shift-window'
  h.advanceTimers(8000)
  await h.settle()
  record('non-overlap-page-replaces-and-resets-scroll')

  mode = 'overlap-hug'
  h.advanceTimers(8000)
  await h.settle()
  record('overlap-merge-trimmed-to-max-capacity')

  mode = 'overlap-cap'
  h.advanceTimers(8000)
  await h.settle()
  record('overlap-merge-smaller-than-CHAT_PAGE-keeps-capacity')
})

addScenario('chat-search-empty-then-restore-and-pager-clicks', async ({ h, record }) => {
  const base = makeDefaultRouter()
  setRouterHolder(h, base.router)
  h.apply()
  h.mount(h.registrations.get('main').Comp)
  await h.settle()
  clickTabById(h, 'chat')
  await h.settle()
  record('chat-initial-sessions')

  h.clickButton('下一页')
  await h.settle()
  record('chat-session-pager-page-2')
  h.clickButton('上一页')
  await h.settle()
  record('chat-session-pager-back-to-page-1')

  h.changeById('cn-session-search', '完全不存在的关键词XYZ')
  h.advanceTimers(299)
  await h.settle()
  record('chat-search-before-debounce-fires')
  h.advanceTimers(2)
  await h.settle()
  record('chat-search-applied-empty-result')

  h.changeById('cn-session-search', '   ')
  h.advanceTimers(300)
  await h.settle()
  record('chat-search-whitespace-query')
})

addScenario('panel-project-select-empty-and-external-and-autonomy-cleared', async ({ h, record }) => {
  const base = makeDefaultRouter()
  setRouterHolder(h, base.router)
  h.apply()
  h.mount(h.registrations.get('main').Comp)
  await h.settle()
  record('initial-autopicked')

  h.changeById('cn-project-session', 'sess-lead-001')
  await h.settle()
  record('select-same-session-is-noop')

  h.changeById('cn-project-session', 'external-session-not-in-list-1234567890')
  record('select-external-session-clears-autonomy-immediate')
  await h.settle()
  record('select-external-session-settled')

  // Simulate session present on page 1 then picking '' when another session selected
  h.changeById('cn-project-session', '')
  await h.settle()
  record('select-empty-value-rejected-or-picked')
})

addScenario('tasks-tab-pagination-session-select-and-tick-propagation', async ({ h, record }) => {
  const base = makeDefaultRouter()
  setRouterHolder(h, base.router)
  h.apply()
  h.mount(h.registrations.get('main').Comp)
  await h.settle()
  clickTabById(h, 'tasks')
  await h.settle()
  record('tasks-tab-loaded')

  h.clickButton('下一页')
  await h.settle()
  record('tasks-pager-page-2')

  const select = findById(h, 'cn-task-session')
  const secondOptionId = select.props.children.find((c) => c && c.props && c.props.value && c.props.value !== '').props.value
  h.changeNode(select, secondOptionId)
  record('tasks-select-change-immediate')
  await h.settle()
  record('tasks-select-change-settled')

  h.changeById('cn-task-session', '')
  await h.settle()
  record('tasks-select-cleared-no-session')

  h.advanceTimers(8000)
  await h.settle()
  record('tasks-poll-tick-after-panel-refresh')
})

addScenario('cache-tab-pagination-and-degraded-with-usage-filter', async ({ h, record }) => {
  const base = makeDefaultRouter()
  setRouterHolder(h, base.router)
  h.apply()
  h.mount(h.registrations.get('main').Comp)
  await h.settle()
  clickTabById(h, 'cache')
  await h.settle()
  record('cache-tab-loaded')

  h.clickButton('下一页')
  await h.settle()
  record('cache-page-2')

  setRouterHolder(h, (endpoint, payload) => {
    if (endpoint === 'sessions') return { ok: false, error: { code: 'internal', message: '分页查询超时' } }
    return base.router(endpoint, payload)
  })
  h.clickButton('上一页')
  await h.settle()
  record('cache-degraded-filter-with-usage-reason')
})

addScenario('coord-tab-focus-trap-when-focus-outside-or-middle', async ({ h, record }) => {
  const base = makeDefaultRouter()
  setRouterHolder(h, (endpoint, payload) => {
    if (endpoint === 'live') return { ok: true, value: { agents: agentListRich(), unresolved: [] } }
    return base.router(endpoint, payload)
  })
  h.apply()
  h.mount(h.registrations.get('conversation.session.header.actions').Comp, { sessionId: 'sess-lead-001' })
  await h.settle()

  const chips = h.findAll((n) => n.kind === 'host' && n.tag === 'button' && n.props['aria-haspopup'] === 'dialog')[0]
  h.clickNode(chips)
  await h.settle()
  record('opened-dialog-focus-on-close-button')

  // Focus moves to a non-first button inside dialog: Tab should not wrap
  const buttons = h.findAll((n) => n.kind === 'host' && n.tag === 'button')
  const insideButtons = buttons.filter((b) => b.dom.isConnected && b.props.title !== '查看本会话的 AI 团队')
  if (insideButtons.length > 1) {
    h.setActiveElement(insideButtons[1].dom)
    const ev1 = h.fireKey('Tab')
    record('tab-when-not-first-or-last-no-trap', { prevented: ev1.defaultPrevented })
  }

  // Focus outside dialog entirely: Shift+Tab behavior
  h.setActiveElement(h.document.body)
  const ev2 = h.fireKey('Tab', { shiftKey: true })
  record('shift-tab-when-active-element-is-body', { prevented: ev2.defaultPrevented })

  // Focus last button + Tab -> wraps to first
  if (insideButtons.length) {
    h.setActiveElement(insideButtons[insideButtons.length - 1].dom)
    const ev3 = h.fireKey('Tab')
    record('tab-from-last-button-wraps', { prevented: ev3.defaultPrevented })
  }
  // Non-Tab / non-Escape key ignored
  const ev4 = h.fireKey('Enter')
  record('non-special-key-ignored', { prevented: ev4.defaultPrevented })
})

addScenario('narrow-initial-panel-orientation-horizontal', async ({ h, record }) => {
  const base = makeDefaultRouter()
  setRouterHolder(h, base.router)
  h.apply()
  const root = h.document.createElement('div')
  root.clientWidth = 640
  const origCreate = h.document.createElement
  h.document.createElement = (tag) => {
    const el = origCreate(tag)
    if (tag === 'div' && el.className === '') el.clientWidth = 640
    return el
  }
  h.mount(h.registrations.get('main').Comp)
  await h.settle()
  record('narrow-panel-orientation-horizontal')
  h.triggerResize(600)
  record('narrow-trigger-resize-600')
  h.triggerResize(1280)
  record('resize-to-1280-vertical')
  void root
})


before(async () => {
  fs.mkdirSync(TMP_DIR, { recursive: true })
  baselineCode = fs.readFileSync(BASELINE_BUNDLE, 'utf8')
  await build({
    entryPoints: [path.join(ROOT, 'src/client/index.ts')],
    bundle: true,
    format: 'iife',
    platform: 'browser',
    target: 'es2020',
    outfile: CANDIDATE_BUNDLE,
    logLevel: 'silent',
  })
  candidateCode = fs.readFileSync(CANDIDATE_BUNDLE, 'utf8')
})

for (const scenario of scenarios) {
  test(`equivalence: ${scenario.name}`, async () => {
    let baseTrace
    try {
      baseTrace = await runOneScenario(scenario, baselineCode, 'baseline')
    } catch (err) {
      throw new Error(`Scenario "${scenario.name}" threw on BASELINE: ${err?.stack ?? err}`)
    }
    let candTrace
    try {
      candTrace = await runOneScenario(scenario, candidateCode, 'candidate')
    } catch (err) {
      fs.mkdirSync(TMP_DIR, { recursive: true })
      fs.writeFileSync(path.join(TMP_DIR, `mismatch-${slug(scenario.name)}-baseline.json`), JSON.stringify(baseTrace, null, 2))
      throw new Error(`Scenario "${scenario.name}" threw on CANDIDATE (baseline succeeded!): ${err?.stack ?? err}`)
    }
    assert.deepStrictEqual(candTrace.length, baseTrace.length, `step count differs for ${scenario.name}`)
    const diffs = findDiffs(baseTrace, candTrace, '$', [], 20)
    if (diffs.length) {
      fs.mkdirSync(TMP_DIR, { recursive: true })
      fs.writeFileSync(path.join(TMP_DIR, `mismatch-${slug(scenario.name)}-baseline.json`), JSON.stringify(baseTrace, null, 2))
      fs.writeFileSync(path.join(TMP_DIR, `mismatch-${slug(scenario.name)}-candidate.json`), JSON.stringify(candTrace, null, 2))
      const detail = diffs.map((d) => `  ${d.path}\n    baseline : ${JSON.stringify(d.baseline)}\n    candidate: ${JSON.stringify(d.candidate)}`).join('\n')
      assert.fail(`Render/behavior mismatch in "${scenario.name}" (${diffs.length} diffs, snapshots written to ${TMP_DIR}):\n${detail}`)
    }
  })
}
