import { projectView } from './autonomy.ts'
import { DSH_HOME } from './constants.ts'
import { fail } from './util.ts'
import { listRoles, roleText } from './roles.ts'
import { readProjection, listSessions, sessionRow } from './session.ts'
import { TREND_DAYS, readUsage } from './usage.ts'
import { setupStatus } from './setup.ts'
import { resolveRootSession, readProjectState, callerOf, projectOp } from './project.ts'
import { join } from 'node:path'

export function statePayload(rootSessionId = undefined) {
  const sessions = listSessions()
  const usage = readUsage()
  // 岗位只给元数据：正文（body）有 10+ KB、file 是绝对路径，都没必要进 state，取全文走 codenow 工具。
  const roles = listRoles().map(({ body, file, ...rest }) => rest)
  return {
    home: DSH_HOME,
    ledgerFound: usage.ledgerFound,
    currency: usage.currency,
    roles,
    totals: usage.totals,
    trend: usage.trend.slice(-TREND_DAYS),
    sessionsTotal: sessions.length,
    byProviderModel: usage.byProviderModel,
    sessions: sessions.slice(0, 40).map(sessionRow(usage)),
    // 新增（兼容：原有字段一个没动）：项目级自主状态，面板据此区分内部处理与需要用户。
    autonomy: (() => {
      const info = readProjectState(resolveRootSession(rootSessionId))
      return projectView(info.state, { problem: info.problem, present: info.present })
    })(),
  }
}

export const SESSIONS_LIMIT_DEFAULT = 40
export const SESSIONS_LIMIT_MAX = 200

/**
 * 会话分页（state.sessions 只有前 40 条）：q 匹配 id/title/cwd/preset，大小写不敏感子串。
 * 元数据只扫一次；标题仅在搜索或返回当前页时读取。
 */
export function sessionsPayload(payload) {
  const usage = readUsage()
  let all = listSessions()
  // withUsage：只留账本里有用量记录的会话。total 必须是**过滤后**的总数，
  // 否则前端按 total 算出来的页数会包含实际不存在的页。
  if (payload?.withUsage === true) all = all.filter((session) => usage.perSession.has(session.id))
  const rawOffset = Number(payload?.offset)
  const offset = Number.isInteger(rawOffset) && rawOffset > 0 ? rawOffset : 0
  const rawLimit = Number(payload?.limit)
  const limit = Number.isInteger(rawLimit) && rawLimit > 0 ? Math.min(rawLimit, SESSIONS_LIMIT_MAX) : SESSIONS_LIMIT_DEFAULT
  const needle = String(payload?.q ?? '').trim().toLowerCase()
  const matched =
    needle === ''
      ? all
      : all.filter((session) =>
          [session.id, session.cwd, session.preset].some((value) => String(value ?? '').toLowerCase().includes(needle)) ||
          readProjection(session.id).title.toLowerCase().includes(needle),
        )
  return { total: matched.length, offset, limit, items: matched.slice(offset, offset + limit).map(sessionRow(usage)) }
}

export async function answer(args, exec) {
  const action = String(args?.action ?? 'roles')
  switch (action) {
    case 'roles': {
      const roles = listRoles()
      return roles
        .map((role) => `- ${role.id}：${role.displayName}${role.level && !role.displayName.includes(role.level) ? `（${role.level}）` : ''}${role.summary ? ` —— ${role.summary}` : ''}`)
        .join('\n')
    }
    case 'role':
      return roleText(String(args?.id ?? ''))
    case 'setup':
      // 只读：告诉调用方 blender 能力装没装、缺什么。装的动作留给面板按钮（用户点一次才算数）。
      return JSON.stringify(setupStatus(), null, 2)
    case 'project':
      // 项目状态：目标、验收、任务、复核、待用户问题与下一步。写操作也走这里。
      { const out = await projectOp(args?.project ?? args, callerOf(exec)); return out.message ?? JSON.stringify(out) }
    default:
      return `未知 action：${action}（可用：roles / role）`
  }
}

export const TOOL_DEFINITION = {
  name: 'codenow',
  description: '列岗位/取岗位全文（只读）、查 Blender 能力（只读），或用 project 读写当前项目状态（open/task/verify/ask/answer/next/deliver/stop/resume/status）。',
  parameters: {
    type: 'object',
    properties: {
      action: {
        type: 'string',
        enum: ['roles', 'role', 'setup', 'project'],
        description: 'roles 列岗位；role 取岗位规范全文；setup 查 Blender 能力（只读）；project 读写项目状态。',
      },
      id: { type: 'string', description: '岗位 id（action=role）。' },
      project: {
        type: 'object',
        description: '项目状态操作（action=project）。生命周期由 Lead 写入；verify 只能由实际独立 teammate 提交。按根会话串行。',
        properties: {
          op: {
            type: 'string',
            enum: ['status', 'open', 'task', 'verify', 'ask', 'answer', 'next', 'deliver', 'stop', 'resume', 'migrate'],
            description: 'status 只读；open 建项目；task 建/改任务；verify 独立成员提交复核；ask/answer 记录必要问题；next 写检查点；deliver 交付；stop/resume 停止恢复；migrate 显式迁移有归属证据的旧状态。',
          },
          objective: { type: 'string', description: 'open：项目目标（必填）。' },
          acceptance: {
            type: 'array',
            description: 'open：验收条件（必填，至少一条）。元素可以是字符串，或 {text, evidence}。',
            items: { type: ['string', 'object'] },
          },
          scope: { type: 'string', description: 'open：本次不做什么。' },
          nextAction: { type: 'string', description: 'open/next：下一步要做什么。' },
          task: {
            type: 'object',
            description: 'task：任务字段；taskId 单独给时也能定位任务。',
            properties: {
              id: { type: 'string' },
              title: { type: 'string' },
              owner: { type: 'string', description: '实际执行成员 name；Lead 自己执行时填 lead。关联子会话时必须与名册一致。' },
              status: { type: 'string', enum: ['pending', 'in_progress', 'verified', 'rework', 'blocked'] },
              dependsOn: { type: 'array', items: { type: 'string' } },
              artifacts: { type: 'array', items: { type: 'string' }, description: '实际文件或验证报告路径；相对路径绑定建项时的真实工作目录，不展开变量。verify/deliver 重读内容 SHA256。' },
              blocker: {
                type: ['object', 'null'],
                description: '阻塞原因；kind=env 表示缺环境/凭据/授权。',
                properties: { kind: { type: 'string', enum: ['env', 'business'] }, detail: { type: 'string' } },
                additionalProperties: false,
              },
              childSessionId: { type: ['string', 'null'], description: '子会话 ID。宿主只返回 name 时填 owner，由当前团队名册补齐 ID。传 null 解绑。' },
            },
            additionalProperties: false,
          },
          taskId: { type: 'string', description: 'verify/ask：任务 id。' },
          verdict: { type: 'string', enum: ['pass', 'fail'], description: 'verify：复核结论。' },
           reviewer: { type: 'string', description: 'verify：可省略；传入时必须等于调用者在 Team 名册中的实际 name，不能代录或自证。' },
          evidence: { type: 'string', description: 'verify：复核证据（命令/文件/数字）。' },
          artifactStamp: { type: 'string', description: 'verify：被复核产物的版本戳，必须与任务当前戳一致。' },
          question: { type: 'string', description: 'ask：要用户回答的问题。' },
          kind: { type: 'string', enum: ['business', 'env'], description: 'ask：业务定义还是环境/凭据。' },
          impact: { type: 'string', description: 'ask：不回答的后果。' },
          questionId: { type: 'string', description: 'answer：问题 id。' },
          answer: { type: 'string', description: 'answer：用户原话回答。' },
          reason: { type: 'string', description: 'stop：叫停原因。' },
          acceptanceEvidence: {
            type: 'array',
            description: 'deliver：逐条验收条件的证据，元素为 {text, evidence}。',
            items: { type: 'object' },
          },
        },
        required: ['op'],
        additionalProperties: false,
      },
    },
    required: ['action'],
    additionalProperties: false,
  },
  // project 写操作共享一个状态文件，不能让宿主并发调起两笔；只读 action 不受影响。
  isConcurrencySafe: (args) => String(args?.action ?? '') !== 'project',
  output: {
    schema: { type: 'object', properties: { text: { type: 'string' } } },
    render: (_args, value) => [{ type: 'text', text: String(value?.text ?? '') }],
  },
  execute: async (args, exec) => ({ text: await answer(args, exec) }),
}
