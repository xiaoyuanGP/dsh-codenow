import { addQuestion, answerQuestion, clearStop, currentProject, decideContinuation, deliverBlockers, deliveryNeedsRetry, deliveryReceipts, emptyState, markDelivery, migrateLegacy, noteFor, openProject, projectView, readState, receiptForChild, reconcileDeliveries, recordVerification, refreshArtifacts, requestContinuation, safeRoot, setStop, upsertTask, writeState } from './autonomy.ts'
import { DSH_HOME } from './constants.ts'
import { errorMessage, trace, valuesOf } from './util.ts'
import { readSessionEventsStrict, readSessionTail, stampOf, readProjection, teamParent, memberOfAgent, memberRecordOf, listSessions, findSession } from './session.ts'
import { answer } from './payloads.ts'
import { TEAM_CTX } from './rpc.ts'
import { join } from 'node:path'

// —— 自主接续：项目状态是插件的，唤醒动作走宿主真实接口 ——
// 宿主的 Agent 实例有 followup/steer/inject（dsh-agent-loop 的循环对象），
// followup 会往 next-turn 追加并唤醒驱动，这是「不需要用户打字也能继续」的真实通道。
// 插件的职责只是：判断该不该唤醒、唤醒时说清下一步、不重复唤醒。
export const AUTONOMY_TICK_MS = 8 * 1000

export function rootOf(sessionId) {
  return safeRoot(sessionId)
}

/** 面板可选子会话；沿真实 header 找根，不把子会话 id 当成项目存储目录。 */
export function resolveRootSession(sessionId) {
  if (!rootOf(sessionId)) return null
  const seen = new Set()
  let row = findSession(sessionId)
  while (row && seen.size < 32) {
    const id = rootOf(row.id)
    if (!id || seen.has(id)) return null
    seen.add(id)
    if (row.origin !== 'subagent') return id
    const parent = teamParent(row)
    if (!parent) return null
    row = findSession(parent)
  }
  return null
}

export function readProjectState(rootSessionId) {
  const root = rootOf(rootSessionId)
  if (!root) return { state: emptyState(null), present: false, problem: 'no-root-session' }
  return readState(DSH_HOME, root)
}

export function saveProjectState(rootSessionId, state) {
  const root = rootOf(rootSessionId)
  if (!root) throw new Error('no-root-session')
  return writeState(DSH_HOME, root, state)
}

/** 调用者身份只认 exec 里的真实会话与 Team 名册：参数里写的身份一概不采信。 */
export function callerOf(exec) {
  const sessionId = rootOf(exec?.agent?.session?.id)
  if (!sessionId) return { ok: false, reason: 'no-session-id' }
  const agent = exec?.agent ?? null
  const membership = memberOfAgent(agent)
  const rootSessionId = rootOf(membership?.rootSessionId)
  if (!membership || !rootSessionId) return { ok: false, reason: 'no-team-membership' }
  // 工作目录按可信度降级：服务给出的 committed 目录 > 会话 header 记录的 cwd > 未知。
  // 都不猜：拿不到就交 null，让需要它的产物校验自己报「缺少项目实际工作目录」。
  let cwd = null
  let cwdSource = 'unknown'
  try {
    const session = membership.rootSession ?? (sessionId === rootSessionId ? agent.session : TEAM_CTX?.agents?.get?.(rootSessionId)?.session)
    const fromService = session && agent.ctx?.get?.('workingDirectory')?.get?.(session)
    if (fromService) { cwd = String(fromService); cwdSource = 'working-directory-service' }
  } catch {
    // 旧宿主未提供目录投影时保留会话头的回退路径。
  }
  if (!cwd) {
    const row = findSession(rootSessionId)
    if (row?.cwd) { cwd = row.cwd; cwdSource = 'session-header' }
  }
  return { ok: true, sessionId, rootSessionId, role: membership.role, name: membership.name,
    agent, cwd, cwdSource, callId: exec?.callId ?? null }
}

/** 项目写操作串行：同一个 root 上一次只跑一笔，避免读改写互相覆盖。 */
export const PROJECT_QUEUES = new Map()

export function withProjectLock(root, fn) {
  const prev = PROJECT_QUEUES.get(root) ?? Promise.resolve()
  const next = prev.then(fn, fn)
  const settled = next.then(() => {}, () => {}).then(() => {
    if (PROJECT_QUEUES.get(root) === settled) PROJECT_QUEUES.delete(root)
  })
  PROJECT_QUEUES.set(root, settled)
  return next
}

export function projectStatusText(root) {
  const info = readProjectState(root)
  const project = currentProject(info.state)
  if (project) refreshArtifacts(project)
  const view = projectView(info.state, { problem: info.problem, present: info.present })
  return JSON.stringify({ rootSessionId: root, migrated: info.migrated ?? false, ...view }, null, 2)
}

/** 把 deliver 现给的验收证据贴到项目的验收条件上（只贴文本能对上的那些）。 */
export function applyAcceptanceEvidence(project, rows) {
  const list = Array.isArray(rows) ? rows : []
  const merged = (project.acceptance ?? []).map((row) => {
    const hit = list.find((item) => String(item?.text ?? '').trim() === row.text)
    return hit ? { ...row, evidence: String(hit.evidence ?? '').trim() } : row
  })
  return merged
}

export async function projectOp(input, caller) {
  const op = String(input?.op ?? '').trim()
  const root = caller?.rootSessionId ?? null
  if (!caller?.ok) return { ok: false, message: `拿不到当前会话身份，拒绝访问项目状态（${caller?.reason ?? 'unknown'}）` }
  if (op === 'status' || op === '') return { ok: true, message: projectStatusText(root) }
  // 复核只能由独立成员亲自提交；Lead 负责其余生命周期。
  if (op === 'verify' ? caller.role !== 'teammate' : caller.role !== 'lead') {
    return { ok: false, message: `${op === 'verify' ? '只有实际独立 teammate 能提交复核，Lead 不能代录' : '只有当前项目的 Lead 能执行此操作'}（${op}；当前身份：${caller.name ?? '未知'}）` }
  }
  return withProjectLock(root, async () => {
    if (op === 'migrate') {
      const result = migrateLegacy(DSH_HOME, root)
      return { ok: !result.problem, message: result.problem ?? (result.migrated ? '已迁移，原文件及备份保留。' : '无需迁移。') }
    }
    const info = readProjectState(root)
    // 坏文件、未知版本一律不写，避免把用户数据覆盖成空状态。
    if (info.problem) return { ok: false, message: `项目状态文件不可用（${info.problem}），已拒绝写入；请先备份并人工处理` }
    const state = info.state
    const guarded = (label, fn) => {
      try {
        return fn()
      } catch (error) {
        return { ok: false, message: `${label} 被拒绝：${errorMessage(error)}` }
      }
    }
    if (op === 'open') {
      return guarded('open', () => {
        const project = openProject(state, { ...input, cwd: caller.cwd, cwdSource: caller.cwdSource })
        saveProjectState(root, state)
        return { ok: true, message: `已建立项目 ${project.id}（验收 ${project.acceptance.length} 条）` }
      })
    }
    if (op === 'resume') {
      clearStop(state)
      const project = currentProject(state)
      if (project) requestContinuation(project, '已恢复，继续检查点')
      saveProjectState(root, state)
      return { ok: true, message: '已恢复自动接续。' }
    }
    const project = currentProject(state)
    // 早期项目可能没记 cwd：后续任一次带可信 cwd 的写操作补上并留痕，不改历史结论。
    if (project && !project.cwd && caller.cwd) {
      project.cwd = String(caller.cwd)
      project.cwdFilledAt = new Date().toISOString()
      project.cwdSource = caller.cwdSource ?? 'unknown'
    }
    if (!project) return { ok: false, message: '当前没有打开的项目，先用 op=open 建立' }
    if (op === 'stop') {
      setStop(state, { reason: input?.reason, by: caller.name ?? 'lead' })
      saveProjectState(root, state)
      return { ok: true, message: '已停止自动接续。恢复必须由用户明确要求，然后再调用 op=resume。' }
    }
    if (op === 'task') {
      return guarded('task', () => {
        const fields = { ...(input?.task ?? input) }
        if (fields.childSessionId !== null && fields.childSessionId !== undefined && !rootOf(fields.childSessionId)) throw new Error('child-not-in-team')
        const before = project.tasks.find((row) => row.id === fields.id)
        // RC2 的 subagent 只返回 name。只在当前 Lead 的直接子会话中补 ID，显式 null 表示解绑。
        const clearing = fields.childSessionId === null
        const requested = fields.childSessionId ?? before?.childSessionId
        let entry
        if (!clearing && (requested || (fields.owner && fields.owner !== 'lead'))) {
          const projections = caller.agent?.ctx?.get?.('sessionProjections')
          const snapshot = projections?.getProjections?.(caller.agent.session, ['subagentCatalog'])
          if (snapshot && 'error' in snapshot) throw new Error('subagent-catalog-unavailable')
          const requestedId = rootOf(requested)
          entry = snapshot?.values?.subagentCatalog?.find((row) => requestedId ? rootOf(row.id) === requestedId : row.name === fields.owner)
        }
        const childId = clearing ? null : (requested ?? entry?.id)
        if (childId) {
          const member = memberRecordOf(root, childId, entry?.name ?? entry?.label)
          if (!member) throw new Error('child-not-in-team')
          if (fields.owner && fields.owner !== member.name) throw new Error('owner-must-match-team-name')
          fields.owner = member.name
          fields.childSessionId = rootOf(member.id)
        }
        fields.ownerSessionId = fields.childSessionId ?? ((fields.owner ?? before?.owner) === 'lead' ? root : null)
        const task = upsertTask(project, fields)
        refreshArtifacts(project)
        if (!before || ['status', 'owner', 'childSessionId', 'artifactStamp'].some((key) => before[key] !== task[key])) requestContinuation(project, '任务检查点已更新', task.id)
        saveProjectState(root, state)
        return { ok: true, message: `任务 ${task.id}：${task.status}（artifactStamp ${task.artifactStamp}）` }
      })
    }
    if (op === 'verify') {
      const reviewer = caller.name
      if (input?.reviewer && input.reviewer !== reviewer) {
        return { ok: false, message: 'reviewer 与实际调用成员不一致，拒绝代录。' }
      }
      try {
        refreshArtifacts(project)
        const record = recordVerification(project, {
          taskId: input?.taskId ?? input?.task?.id,
          verdict: input?.verdict,
          reviewer,
          evidence: input?.evidence,
          artifactStamp: input?.artifactStamp,
          by: caller.name,
          reviewerSessionId: caller.sessionId,
          callId: caller.callId,
          source: 'team-tool',
        })
        saveProjectState(root, state)
        return { ok: true, message: `已记录复核：${record.taskId} ${record.verdict}（复核者 ${record.reviewer}，记录者 ${record.by}）` }
      } catch (error) {
        return { ok: false, message: `复核被拒绝：${errorMessage(error)}` }
      }
    }
    if (op === 'ask') {
      return guarded('ask', () => {
        const question = addQuestion(project, input)
        saveProjectState(root, state)
        return { ok: true, message: `已提问 ${question.id}：${question.question}（回答时用 op=answer questionId=${question.id}）` }
      })
    }
    if (op === 'answer') {
      try {
        const row = answerQuestion(project, { questionId: input?.questionId, answer: input?.answer, answeredBy: caller.name ?? 'user' })
        requestContinuation(project, '必要问题已回答，继续受影响任务', row.taskId)
        saveProjectState(root, state)
        return { ok: true, message: `已记录 ${row.id} 的回答（回答者 ${row.answeredBy}），自动接续恢复` }
      } catch (error) {
        return { ok: false, message: `回答被拒绝：${errorMessage(error)}` }
      }
    }
    if (op === 'next') {
      const nextAction = String(input?.nextAction ?? '').trim()
      if (nextAction !== project.nextAction) requestContinuation(project, '下一步已保存')
      project.nextAction = nextAction
      saveProjectState(root, state)
      return { ok: true, message: `下一步已更新：${project.nextAction || '（空）'}` }
    }
    if (op === 'deliver') {
      project.acceptance = applyAcceptanceEvidence(project, input?.acceptanceEvidence)
      refreshArtifacts(project)
      reconcileDeliveries(state, readLeadReceipts(root))
      const blockers = deliverBlockers(project, state)
      if (blockers.length > 0) {
        saveProjectState(root, state)
        return { ok: false, message: `交付被拒绝（项目保持打开）：${blockers.join('；')}` }
      }
      project.deliveredAt = new Date().toISOString()
      project.status = 'delivered'
      saveProjectState(root, state)
      return { ok: true, message: `项目 ${project.id} 已交付。` }
    }
    return { ok: false, message: `未知 op：${op}（可用：status/open/task/verify/ask/answer/next/deliver/stop/resume/migrate）` }
  })
}

export function liveLeadAgents() {
  if (!TEAM_CTX) return []
  let list = []
  try {
    list = TEAM_CTX.agents?.list?.() ?? []
  } catch {
    return []
  }
  return list.filter((agent) => {
    try {
      return memberOfAgent(agent)?.role === 'lead' && typeof agent?.followup === 'function'
    } catch {
      return false
    }
  })
}

export function childRowsOf(parentId) {
  const parent = rootOf(parentId)
  if (!parent) return []
  return listSessions()
    .filter((row) => teamParent(row) === parent)
    .map((row) => {
      const tail = readSessionTail(row.file)
      return {
        id: row.id,
        name: readProjection(row.id).title || row.id,
        lastSeq: tail?.event?.seq ?? null,
        lastEventAt: tail?.event?.time ?? null,
        tailType: tail?.event?.type ?? null,
        endReason: tail?.event?.data?.reason?.kind ?? null,
      }
    })
    .filter((row) => Boolean(row.id))
}

export const RECEIPT_CACHE = new Map()
/** 收据只需要这两类事件（deliveryReceipts 的输入），其余事件不解析。 */
export const RECEIPT_EVENT_TYPES = new Set(['agent/inbox/spliced', 'user/message'])

/** 完整且稳定的日志才可用于证明消息缺席；只缓存小型收据，不常驻整份事件。 */
export function readLeadReceipts(root) {
  try {
    const row = findSession(root)
    if (!row) return null
    const before = stampOf(row.file).stamp
    if (RECEIPT_CACHE.get(root)?.stamp === before) return RECEIPT_CACHE.get(root).receipts
    const events = readSessionEventsStrict(row.file, RECEIPT_EVENT_TYPES)
    const receipts = deliveryReceipts(events)
    if (stampOf(row.file).stamp !== before) return null
    RECEIPT_CACHE.set(root, { stamp: before, receipts })
    while (RECEIPT_CACHE.size > 4) RECEIPT_CACHE.delete(RECEIPT_CACHE.keys().next().value)
    return receipts
  } catch {
    return null
  }
}

/** 与 projectOp 共用根锁：持久化消息 id 后投递，崩溃窗口由真实 inbox 对账恢复。 */
export async function autonomyTickFor(root, lead, control) {
  return withProjectLock(root, async () => {
    if (control.disposed || lead.status !== 'idle') return
    const info = readProjectState(root)
    if (info.problem) return
    const state = info.state
    const project = currentProject(state)
    if (!project || state.stop) return
    const before = JSON.stringify(state)
    const receipts = readLeadReceipts(root)
    reconcileDeliveries(state, receipts)
    state.reconciliationProblem = receipts === null ? 'lead-log-unavailable' : null
    if (receipts === null) {
      if (JSON.stringify(state) !== before) saveProjectState(root, state)
      return
    }
    // 先做投递恢复：进程在 sending 中途挂掉、或上一轮 followup 抛错的，这里按退避重试；
    // 同一 messageId 复用，宿主侧按 id 去重，不会因为重试变成两次唤醒。
    const nowMs = Date.now()
    const due = valuesOf(state.deliveries ?? {})
      .filter((row) => (row.projectId ?? project.id) === project.id && deliveryNeedsRetry(row, nowMs))
      .sort((a, b) => String(a.at ?? '').localeCompare(String(b.at ?? '')))[0]
    if (due) {
      const attempt = Number(due.attempts ?? 0) + 1
      markDelivery(state, { ...due, text: due.text }, 'sending', null)
      saveProjectState(root, state)
      try {
        await lead.followup({
          id: due.messageId,
          role: 'user',
          content: [{ type: 'text', text: due.text ?? noteFor({ project, decision: due }) }],
          source: { kind: 'agent-message', form: 'relay', senderSessionId: due.childSessionId ?? lead.id },
        })
        markDelivery(state, { ...due }, 'sent', null)
        saveProjectState(root, state)
        trace(`autonomy retry ok message=${due.messageId} attempt=${attempt}`)
      } catch (error) {
        markDelivery(state, { ...due, retryAt: new Date(Date.now() + 60_000 * attempt).toISOString() }, 'unknown', errorMessage(error))
        saveProjectState(root, state)
        trace(`autonomy retry FAILED message=${due.messageId} attempt=${attempt}: ${errorMessage(error)}`)
      }
      return
    }
    const children = childRowsOf(lead.id)
    const taskOfChild = (child) => {
      const tasks = (project.tasks ?? []).filter((task) => task.childSessionId && rootOf(task.childSessionId) === rootOf(child.id))
      return tasks.length === 1 ? tasks[0].id : null
    }
    const decision = decideContinuation({
      state,
      project,
      children,
      leadTurnIdle: lead.status === 'idle',
      taskOfChild,
    })
    state.unmapped = decision.unmapped ?? []
    if (!decision.deliver) {
      if (JSON.stringify(state) !== before) saveProjectState(root, state)
      return
    }
    const child = children.find((row) => rootOf(row.id) === rootOf(decision.childId))
    const hostReceipt = child ? receiptForChild(receipts, child) : null
    if (hostReceipt) {
      markDelivery(state, { ...decision, messageId: hostReceipt.id, origin: 'host' }, hostReceipt.status === 'claimed' ? 'unknown' : hostReceipt.status)
      project.continuation = null
      saveProjectState(root, state)
      return
    }
    if (control.disposed || lead.status !== 'idle') return
    const noteText = noteFor({ project, decision })
    const delivery = markDelivery(state, { ...decision, text: noteText }, 'sending', null)
    saveProjectState(root, state)
    try {
      await lead.followup({
        id: delivery.messageId,
        role: 'user',
        content: [{ type: 'text', text: noteText }],
        source: { kind: 'agent-message', form: 'relay', senderSessionId: decision.childId ?? lead.id },
      })
      markDelivery(state, decision, 'sent', null)
      if (decision.childId) project.continuation = null
      saveProjectState(root, state)
      trace(`autonomy queued message=${delivery.messageId} project=${project.id} task=${decision.taskId ?? '-'} child=${decision.childId ?? '-'} seq=${decision.lastSeq ?? '-'}`)
    } catch (error) {
      markDelivery(state, decision, 'unknown', errorMessage(error))
      saveProjectState(root, state)
      trace(`autonomy wake FAILED for ${decision.childId} seq=${decision.lastSeq}: ${errorMessage(error)}`)
    }
  }).catch((error) => {
    trace(`autonomy tick FAILED: ${errorMessage(error)}`)
  })
}

export async function autonomyTick(control) {
  for (const lead of liveLeadAgents()) {
    if (control.disposed) break
    const root = rootOf(lead?.id) ?? rootOf(lead?.session?.id)
    if (!root) continue
    await autonomyTickFor(root, lead, control)
  }
}
export function startAutonomy() {
  const control = { disposed: false }
  let flight = null
  const timer = setInterval(() => {
    if (!control.disposed && !flight) flight = autonomyTick(control).finally(() => { flight = null })
  }, AUTONOMY_TICK_MS)
  if (typeof timer.unref === 'function') timer.unref()
  return async () => {
    control.disposed = true
    clearInterval(timer)
    await flight
  }
}

