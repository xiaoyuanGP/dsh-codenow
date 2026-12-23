import { projectView } from './autonomy.ts'
import { DSH_HOME } from './constants.ts'
import { listRoles, roleText } from './roles.ts'
import { readProjection, listSessions, sessionRow } from './session.ts'
import { TREND_DAYS, readUsage } from './usage.ts'
import { setupStatus } from './setup.ts'
import { resolveRootSession, readProjectState, callerOf } from './project.ts'
import { projectOp } from './project.ts'

const OBJ_BASE = { type: 'object', additionalProperties: false }
const obj = (properties, extra = {}) => ({ ...OBJ_BASE, properties, ...extra })
const str = (d = '') => (d ? { type: 'string', description: d } : { type: 'string' })
const en = (e, d = '') => ({ type: 'string', enum: e, ...(d ? { description: d } : {}) })
const arr = (items, d = '') => ({ type: 'array', items, ...(d ? { description: d } : {}) })
const roleLine = (role) => {
  const level = role.level && !role.displayName.includes(role.level) ? `（${role.level}）` : ''
  return `- ${role.id}：${role.displayName}${level}${role.summary ? ` —— ${role.summary}` : ''}`
}
const projectAnswer = async (args, exec) => {
  const out = await projectOp(args?.project ?? args, callerOf(exec))
  return out.message ?? JSON.stringify(out)
}
const autonomyOf = (rootSessionId) => {
  const info = readProjectState(resolveRootSession(rootSessionId))
  return projectView(info.state, { problem: info.problem, present: info.present })
}

export function statePayload(rootSessionId = undefined) {
  const sessions = listSessions(), usage = readUsage()
  const roles = listRoles().map(({ body, file, ...rest }) => rest), autonomy = autonomyOf(rootSessionId)
  const { ledgerFound, currency, totals, trend, byProviderModel } = usage
  return {
    ...{ home: DSH_HOME, ledgerFound, currency, roles, totals, trend: trend.slice(-TREND_DAYS) },
    ...{ sessionsTotal: sessions.length, byProviderModel, autonomy, sessions: sessions.slice(0, 40).map(sessionRow(usage)) },
  }
}

export const SESSIONS_LIMIT_DEFAULT = 40
export const SESSIONS_LIMIT_MAX = 200

export function sessionsPayload(payload) {
  const usage = readUsage(), listed = listSessions()
  const all = payload?.withUsage === true ? listed.filter((s) => usage.perSession.has(s.id)) : listed
  const rawOffset = Number(payload?.offset), rawLimit = Number(payload?.limit)
  const offset = Number.isInteger(rawOffset) && rawOffset > 0 ? rawOffset : 0
  const limit = Number.isInteger(rawLimit) && rawLimit > 0 ? Math.min(rawLimit, SESSIONS_LIMIT_MAX) : SESSIONS_LIMIT_DEFAULT
  const needle = String(payload?.q ?? '').trim().toLowerCase()
  const hit = (session) =>
    [session.id, session.cwd, session.preset].some((v) => String(v ?? '').toLowerCase().includes(needle)) ||
    readProjection(session.id).title.toLowerCase().includes(needle)
  const matched = needle === '' ? all : all.filter(hit)
  return { total: matched.length, offset, limit, items: matched.slice(offset, offset + limit).map(sessionRow(usage)) }
}

export async function answer(args, exec) {
  const action = String(args?.action ?? 'roles')
  switch (action) {
    case 'roles':
      return listRoles().map(roleLine).join('\n')
    case 'role':
      return roleText(String(args?.id ?? ''))
    case 'setup':
      return JSON.stringify(setupStatus(), null, 2)
    case 'project':
      return projectAnswer(args, exec)
    default:
      return `未知 action：${action}（可用：roles / role）`
  }
}

const taskProps = {
  ...{ id: str(), title: str(), owner: str('实际执行成员 name；Lead 自己执行时填 lead。关联子会话时必须与名册一致。') },
  ...{ status: en(['pending', 'in_progress', 'verified', 'rework', 'blocked']) },
  ...{
    dependsOn: arr({ type: 'string' }),
    artifacts: arr(
      { type: 'string' },
      '实际文件或验证报告路径；相对路径绑定建项时的真实工作目录，不展开变量。verify/deliver 重读内容 SHA256。',
    ),
    blocker: obj(
      { kind: en(['env', 'business']), detail: str() },
      { type: ['object', 'null'], description: '阻塞原因；kind=env 表示缺环境/凭据/授权。' },
    ),
    childSessionId: { type: ['string', 'null'], description: '子会话 ID。宿主只返回 name 时填 owner，由当前团队名册补齐 ID。传 null 解绑。' },
  },
}

const projectProps = {
  ...{
    op: en(
      ['status', 'open', 'task', 'verify', 'ask', 'answer', 'next', 'deliver', 'stop', 'resume', 'migrate'],
      'status 只读；open 建项目；task 建/改任务；verify 独立成员提交复核；ask/answer 记录必要问题；next 写检查点；deliver 交付；stop/resume 停止恢复；migrate 显式迁移有归属证据的旧状态。',
    ),
    objective: str('open：项目目标（必填）。'),
    acceptance: arr({ type: ['string', 'object'] }, 'open：验收条件（必填，至少一条）。元素可以是字符串，或 {text, evidence}。'),
    scope: str('open：本次不做什么。'),
    nextAction: str('open/next：下一步要做什么。'),
    task: obj(taskProps, { description: 'task：任务字段；taskId 单独给时也能定位任务。' }),
  },
  ...{
    taskId: str('verify/ask：任务 id。'),
    verdict: en(['pass', 'fail'], 'verify：复核结论。'),
    reviewer: str('verify：可省略；传入时必须等于调用者在 Team 名册中的实际 name，不能代录或自证。'),
    evidence: str('verify：复核证据（命令/文件/数字）。'),
    artifactStamp: str('verify：被复核产物的版本戳，必须与任务当前戳一致。'),
    question: str('ask：要用户回答的问题。'),
    kind: en(['business', 'env'], 'ask：业务定义还是环境/凭据。'),
    impact: str('ask：不回答的后果。'),
    questionId: str('answer：问题 id。'),
    answer: str('answer：用户原话回答。'),
    reason: str('stop：叫停原因。'),
    acceptanceEvidence: arr({ type: 'object' }, 'deliver：逐条验收条件的证据，元素为 {text, evidence}。'),
  },
}

export const TOOL_DEFINITION = {
  name: 'codenow',
  description:
    '列岗位/取岗位全文（只读）、查 Blender 能力（只读），或用 project 读写当前项目状态（open/task/verify/ask/answer/next/deliver/stop/resume/status）。',
  parameters: obj(
    {
      action: en(['roles', 'role', 'setup', 'project'], 'roles 列岗位；role 取岗位规范全文；setup 查 Blender 能力（只读）；project 读写项目状态。'),
      id: str('岗位 id（action=role）。'),
      project: obj(projectProps, {
        required: ['op'],
        description: '项目状态操作（action=project）。生命周期由 Lead 写入；verify 只能由实际独立 teammate 提交。按根会话串行。',
      }),
    },
    { required: ['action'] },
  ),
  isConcurrencySafe: (args) => String(args?.action ?? '') !== 'project',
  output: {
    schema: { type: 'object', properties: { text: { type: 'string' } } },
    render: (_args, value) => [{ type: 'text', text: String(value?.text ?? '') }],
  },
  execute: async (args, exec) => ({ text: await answer(args, exec) }),
}
