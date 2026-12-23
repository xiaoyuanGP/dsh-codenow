import { recentCache, listLiveIds } from './session.ts'
import { STALL_MS } from './sweep.ts'
import { join } from 'node:path'

export function textOf(content) {
  if (!Array.isArray(content)) return ''
  return content
    .filter((block) => block && block.type === 'text' && typeof block.text === 'string')
    .map((block) => block.text)
    .join('\n')
    .trim()
}

/**
 * 一条事件能变成哪条群聊消息（不能变返回 null）。
 * toMessages 与尾部解码共用这一份判定：两条路径的出口必须逐字节一致，口径不能各写一份。
 */
export function messageOf(event) {
  if (event?.type === 'user/message') {
    // 只有真人输入（kind=user）进群聊；其余是 dsh 注入的指令/上下文/技能目录。
    if (event.data?.source?.kind !== 'user') return null
    // 用户消息的 content 直接在 data 上，assistant 的包在 data.message 里。
    const text = textOf(event.data?.content ?? event.data?.message?.content)
    return text === '' ? null : { seq: event.seq, time: event.time, role: 'user', text }
  }
  if (event?.type === 'assistant/message') {
    const text = textOf(event.data?.message?.content)
    if (text === '') return null
    return {
      seq: event.seq,
      time: event.time,
      role: 'assistant',
      text,
      model: String(event.data?.message?.source?.model ?? ''),
      provider: String(event.data?.message?.source?.provider ?? ''),
    }
  }
  return null
}

/** 群聊：会话日志里的 user / assistant 可见文本，reasoning 不展示。 */
export function toMessages(events, limit) {
  const messages = []
  for (const event of events) {
    const message = messageOf(event)
    if (message) messages.push(message)
  }
  return limit > 0 ? messages.slice(-limit) : messages
}

export const COORDINATION_TOOLS = /^(team_task_create|team_task_get|team_task_update|team_task_list|spawn_teammate|subagent|subagent_fork|send_message|wait_agent|interrupt_agent|list_agents)$/
/** 群聊只吃这两类事件：按类型预筛后，最大会话（18,856 行）整行 JSON.parse 从 427ms 降到 116ms。 */
export const MESSAGE_EVENT_TYPES = new Set(['user/message', 'assistant/message'])

/** 任务板/成员/动作/待办用到的事件类型（与 toCoordination 的分支一一对应）。 */
export const COORDINATION_EVENT_TYPES = new Set(['todo/write', 'team/task', 'team/member', 'tool/call'])

/**
 * 任务「现在卡在谁身上」。只吃结构化字段：宿主 `team/task` 的 status / blockedBy / 事件时间，
 * 外加全局活跃成员数——**不碰消息文本**，签名也只有 (task, ctx) 两个参数。
 * 宿主不给「等人回答」「投递失败」这两个信号，那两种如实返回 unknown，不猜。
 */
export function taskStageOf(task, ctx) {
  const status = String(task?.status ?? '')
  const blocked = Array.isArray(task?.blockedBy) && task.blockedBy.length > 0
  const liveCount = ctx?.liveCount ?? null
  const stallMs = Number(ctx?.stallMs ?? 0)
  const now = Number(ctx?.now ?? Date.now())
  const at = Number(task?.at ?? 0)
  if (status === 'completed') return { stage: 'review', waitingOn: 'person' }
  if (blocked) return { stage: 'blocked', waitingOn: 'agent' }
  if (status === 'pending') return { stage: 'queued', waitingOn: 'none' }
  if (status === 'in_progress') {
    // liveCount 为 null 表示 registry 拿不到：这种情况下不判停摆，宁可 working。
    const stalled = liveCount === 0 && stallMs > 0 && at > 0 && now - at > stallMs
    if (stalled) return { stage: 'stalled', waitingOn: 'unknown' }
    return { stage: 'working', waitingOn: 'agent' }
  }
  return { stage: 'unknown', waitingOn: 'unknown' }
}

/** 把 stage 叠到任务行上。stage 与时间、活跃成员数有关，所以不进协调缓存，每次请求现算。 */
export function tasksWithStage(value, ctx) {
  const tasks = Array.isArray(value?.tasks) ? value.tasks : []
  return { ...value, tasks: tasks.map((task) => ({ ...task, ...taskStageOf(task, ctx) })) }
}

/** 停摆判定要用的全局事实：活跃成员数（拿不到就是 null）、当前时间、静默窗口。 */
export function stageContext() {
  const liveIds = listLiveIds()
  return { liveCount: liveIds ? liveIds.size : null, now: Date.now(), stallMs: STALL_MS }
}

/**
 * 任务：dsh 的任务板不在磁盘上，按会话日志里的团队动作如实重建。
 * `team/task` 是权威快照（带 status / revision，同一 task 会多次出现，取最大 revision），
 * 有它就以它为准；早期会话没有该事件时才退回用 `team_task_create` 的入参推断——推断出来的没有状态。
 */
export function toCoordination(events) {
  const taskBoard = new Map()
  const inferred = []
  const actions = []
  const teammates = new Map()
  let todos = []
  for (const event of events) {
    if (event?.type === 'todo/write') {
      if (Array.isArray(event.data?.todos)) {
        todos = event.data.todos.map((todo) => ({
          content: String(todo?.content ?? ''),
          status: String(todo?.status ?? ''),
        }))
      }
      continue
    }
    if (event?.type === 'team/task') {
      const task = event.data?.task
      const id = String(task?.id ?? '')
      if (id) {
        const revision = Number(task?.revision ?? 0)
        const prev = taskBoard.get(id)
        if (!prev || revision >= prev.revision) {
          taskBoard.set(id, {
            id,
            revision,
            subject: String(task?.subject ?? '(未命名任务)'),
            description: String(task?.description ?? ''),
            status: String(task?.status ?? ''),
            blockedBy: Array.isArray(task?.blockedBy) ? task.blockedBy.map(String) : [],
            at: event.time,
            seq: event.seq,
          })
        }
      }
      continue
    }
    if (event?.type === 'team/member') {
      const member = event.data?.member
      const name = String(member?.name ?? '')
      if (name) {
        const prev = teammates.get(name)
        teammates.set(name, {
          name,
          description: String(member?.description ?? prev?.description ?? ''),
          phase: String(member?.phase ?? prev?.phase ?? ''),
          at: event.time,
        })
      }
      continue
    }
    if (event?.type !== 'tool/call') continue
    const toolName = String(event.data?.name ?? '')
    if (!COORDINATION_TOOLS.test(toolName)) continue
    let args: any = {}
    try {
      args = JSON.parse(String(event.data?.arguments ?? '{}'))
    } catch {
      args = {}
    }
    const action = {
      seq: event.seq,
      time: event.time,
      name: toolName,
      target: String(args.agent ?? args.target ?? args.task_id ?? args.name ?? ''),
      summary: String(args.subject ?? args.description ?? args.message ?? '').slice(0, 240),
    }
    actions.push(action)
    if (toolName === 'spawn_teammate' || toolName === 'subagent' || toolName === 'subagent_fork') {
      const name = String(args.name ?? '')
      if (name && !teammates.has(name)) {
        teammates.set(name, { name, description: String(args.description ?? ''), phase: '', at: event.time })
      }
    }
    if (toolName === 'team_task_create') {
      inferred.push({
        id: '',
        revision: 0,
        subject: String(args.subject ?? '(未命名任务)'),
        description: String(args.description ?? ''),
        status: '',
        blockedBy: Array.isArray(args.blocked_by) ? args.blocked_by.map(String) : [],
        at: event.time,
        seq: event.seq,
      })
    }
  }
  return {
    // 宿主会保留已删除的任务（status='deleted'），它们不该占着任务板的位置。
    // inferred 兜底来自工具调用记录，status 为空，一律保留。
    tasks: (taskBoard.size > 0 ? [...taskBoard.values()] : inferred).filter((task) => String(task?.status ?? '') !== 'deleted'),
    actions: actions.slice(-60),
    teammates: [...teammates.values()],
    todos,
  }
}

export const CHAT_LIMIT_DEFAULT = 50
export const CHAT_LIMIT_MAX = 500
// recentCache 只留最后这么多条消息，必须 ≥ chat 的条数上限，否则热路径切不出够数的消息。
// 条目形状 { messages, total }：messages = 该游标下最后 RECENT_MESSAGES 条；total = 该游标下的消息总数，
// 只解到一半的尾部结果记 null（「不知道总共多少」）。total 的消费方是 hasMore，不进 chat 出参。
export const RECENT_MESSAGES = CHAT_LIMIT_MAX

/** chat 的条数：不传给默认，非法值（负数/小数/空串）也退回默认，上限 500。 */
export function chatLimit(value) {
  const requested = Number(value)
  return Number.isInteger(requested) && requested > 0 ? Math.min(requested, CHAT_LIMIT_MAX) : CHAT_LIMIT_DEFAULT
}

/**
 * chat 出口（所有路径共用，保证口径一致）：pool 是已按游标过滤、按时间正序的消息。
 * hasMore：total 已知就比条数；total=null（只解了尾部一段）则「切满了 limit」就认为更早还有。
 * oldestSeq：本次最早一条的 seq，下一次请求把它当 before 就能继续往前翻。
 */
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
