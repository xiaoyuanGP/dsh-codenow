import { recentCache, listLiveIds } from './session.ts'
import { STALL_MS } from './sweep.ts'

const strOr = (v, fallback = '') => String(v ?? fallback)
const strList = (v) => (Array.isArray(v) ? v.map(String) : [])
const stageObj = (stage, waitingOn) => ({ stage, waitingOn })
const aiExtra = (s) => ({ model: String(s?.model ?? ''), provider: String(s?.provider ?? '') })
const textBlocks = (c) => c.flatMap((b) => (b?.type === 'text' && typeof b.text === 'string' ? [b.text] : []))
const msgRow = (e, role, content, extra = {}) => {
  const text = textOf(content)
  return text === '' ? null : { seq: e.seq, time: e.time, role, text, ...extra }
}
const taskRow = (src, id, revision, status, blockedRaw, event) => ({
  ...{ id, revision, subject: strOr(src?.subject, '(未命名任务)'), description: strOr(src?.description) },
  ...{ status, blockedBy: strList(blockedRaw), at: event.time, seq: event.seq },
})
const memberRow = (m, prev, time) => ({
  name: strOr(m?.name),
  description: strOr(m?.description ?? prev?.description),
  phase: strOr(m?.phase ?? prev?.phase),
  at: time,
})
const todoRows = (list) => list.map((t) => ({ content: strOr(t?.content), status: strOr(t?.status) }))
const toolArgs = (event) => {
  try {
    return JSON.parse(String(event.data?.arguments ?? '{}'))
  } catch {
    return {}
  }
}
const SPAWN_TOOLS = new Set(['spawn_teammate', 'subagent', 'subagent_fork'])
const COORD_HANDLERS = new Map([
  ['todo/write', (s, e) => Array.isArray(e.data?.todos) && (s.todos = todoRows(e.data.todos))],
  [
    'team/task',
    (s, e) => {
      const task = e.data?.task, id = strOr(task?.id)
      if (!id) return
      const revision = Number(task?.revision ?? 0), prev = s.board.get(id)
      if (!prev || revision >= prev.revision) s.board.set(id, taskRow(task, id, revision, strOr(task?.status), task?.blockedBy, e))
    },
  ],
  [
    'team/member',
    (s, e) => {
      const member = e.data?.member, name = strOr(member?.name)
      if (name) s.team.set(name, memberRow(member, s.team.get(name), e.time))
    },
  ],
  [
    'tool/call',
    (s, e) => {
      const toolName = strOr(e.data?.name)
      if (!COORDINATION_TOOLS.test(toolName)) return
      const args = toolArgs(e)
      s.actions.push({
        seq: e.seq,
        time: e.time,
        name: toolName,
        target: strOr(args.agent ?? args.target ?? args.task_id ?? args.name),
        summary: strOr(args.subject ?? args.description ?? args.message).slice(0, 240),
      })
      const name = strOr(args.name)
      if (SPAWN_TOOLS.has(toolName) && name && !s.team.has(name))
        s.team.set(name, { name, description: strOr(args.description), phase: '', at: e.time })
      if (toolName === 'team_task_create') s.inferred.push(taskRow(args, '', 0, '', args.blocked_by, e))
    },
  ],
])

export function textOf(content) {
  return Array.isArray(content) ? textBlocks(content).join('\n').trim() : ''
}

export function messageOf(event) {
  const type = event?.type, d = event?.data
  if (type !== 'user/message' && type !== 'assistant/message') return null
  if (type === 'user/message' && d?.source?.kind !== 'user') return null
  const text = textOf(type === 'user/message' ? d?.content ?? d?.message?.content : d?.message?.content)
  if (text === '') return null
  const extra = type === 'assistant/message' ? aiExtra(d?.message?.source) : {}
  return { seq: event.seq, time: event.time, role: type === 'user/message' ? 'user' : 'assistant', text, ...extra }
}

export function toMessages(events, limit) {
  const messages = events.map(messageOf).filter(Boolean)
  return limit > 0 ? messages.slice(-limit) : messages
}

export const COORDINATION_TOOLS =
  /^(team_task_create|team_task_get|team_task_update|team_task_list|spawn_teammate|subagent|subagent_fork|send_message|wait_agent|interrupt_agent|list_agents)$/
export const MESSAGE_EVENT_TYPES = new Set(['user/message', 'assistant/message'])
export const COORDINATION_EVENT_TYPES = new Set(['todo/write', 'team/task', 'team/member', 'tool/call'])

export function taskStageOf(task, ctx) {
  const status = strOr(task?.status)
  if (status === 'completed') return stageObj('review', 'person')
  if (Array.isArray(task?.blockedBy) && task.blockedBy.length > 0) return stageObj('blocked', 'agent')
  if (status === 'pending') return stageObj('queued', 'none')
  if (status !== 'in_progress') return stageObj('unknown', 'unknown')
  const liveCount = ctx?.liveCount ?? null, stallMs = Number(ctx?.stallMs ?? 0), now = Number(ctx?.now ?? Date.now()), at = Number(task?.at ?? 0)
  return liveCount === 0 && stallMs > 0 && at > 0 && now - at > stallMs ? stageObj('stalled', 'unknown') : stageObj('working', 'agent')
}

export function tasksWithStage(value, ctx) {
  const tasks = Array.isArray(value?.tasks) ? value.tasks : []
  return { ...value, tasks: tasks.map((task) => ({ ...task, ...taskStageOf(task, ctx) })) }
}

export function stageContext() {
  const liveIds = listLiveIds()
  return { liveCount: liveIds ? liveIds.size : null, now: Date.now(), stallMs: STALL_MS }
}

export function toCoordination(events) {
  const s = { board: new Map(), inferred: [], actions: [], team: new Map(), todos: [] }
  events.forEach((event) => COORD_HANDLERS.get(event?.type)?.(s, event))
  const board = s.board.size > 0 ? [...s.board.values()] : s.inferred
  return {
    tasks: board.filter((task) => strOr(task?.status) !== 'deleted'),
    actions: s.actions.slice(-60),
    teammates: [...s.team.values()],
    todos: s.todos,
  }
}

export const CHAT_LIMIT_DEFAULT = 50
export const CHAT_LIMIT_MAX = 500
export const RECENT_MESSAGES = CHAT_LIMIT_MAX

export function chatLimit(value) {
  // 只认真数字或非空字符串（JSON/query 传参可能是 '120'）；布尔、数组、Symbol、空白串一律回默认 50。
  const requested = typeof value === 'number' ? value : typeof value === 'string' && value.trim() !== '' ? Number(value) : NaN
  return Number.isInteger(requested) && requested > 0 ? Math.min(requested, CHAT_LIMIT_MAX) : CHAT_LIMIT_DEFAULT
}

export function chatValue(pool, limit, total) {
  const messages = pool.slice(-limit)
  return {
    ok: true,
    value: {
      messages,
      hasMore: total === null ? messages.length >= limit : total > messages.length,
      oldestSeq: messages.length > 0 ? messages[0].seq : null,
    },
  }
}
