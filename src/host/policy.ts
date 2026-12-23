import { trace, errorMessage } from './util.ts'
import { teamModeEnabled, memberOfAgent } from './session.ts'
import { answer } from './payloads.ts'
import { join } from 'node:path'

export const CODENOW_POLICY = [
  '## 多 AI 协同（强制，按任务裁剪）',
  '',
  '本会话搭载 codenow 岗位矩阵：你 + 18 位专家工程师。**你是 Lead 时**你就是首席工程师，对技术决策和交付闭环负责；新任务开始时先用 `codenow({action:"role",id:"chief-engineer"})` 读取首席岗位全文，同一任务复用已读内容、模板变化后重新读取。岗位规范不能覆盖用户要求或宿主审批。',
  '',
  '**派活（默认必须）**：新任务默认至少派 1 个岗位并行推进；只有单文件小改、纯查询或用户明说不用子智能体时才单干，并在回复里写明理由。用本会话**实际提供**的派活工具——`subagent`（或 `subagent_fork`）；宿主要是另有 `spawn_teammate` 才用它。按规模选 1-3 个（跨领域 2、需独立验证 2-3），**一次把上下文给全、并行开出**，不要派一个等一个；禁止把全部岗位依次拉起，禁止为「显得在协同」而全量 spawn。进度优先：等待子智能体时自己推进不冲突的部分；说派了却没有真实调用＝假报进度；子智能体在跑时不要自己重复做它的活。',
  '',
  '路由：微信 H5/公众号网页/微信 JS-SDK→`wechat-h5-engineer`；UI/样式/交互/a11y→`frontend-design-engineer`；服务端/接口/业务/异步→`backend-engineer`；移动端/跨端→`mobile-client-engineer`；表结构/索引/迁移→`database-engineer`；数据清洗/指标/算法→`data-algorithm-engineer`；测试/缺陷复现→`test-engineer`；代码审查/质量门禁→`code-quality-reviewer`；构建/部署/环境→`devops-sre-engineer`；鉴权/加密/依赖漏洞→`security-engineer`；架构/模块边界/选型→`system-architect`；文档/README→`technical-writer`；PPT/演示/汇报材料→`pptx-engineer`；Word 长文档/样式与模板→`docx-engineer`；Excel/表格/数据透视→`xlsx-engineer`；GitHub 仓库/开源协作/发布→`github-repo-manager`；Blender 建模/3D 资产/引擎导出→`modeling-engineer`；SRC/众测/漏洞挖掘/Bug bounty→`vuln-researcher`。',
  '',
  '**断线必须恢复**：子智能体断掉（工具连错、`send_message` 被拒、`wait_agent` 无进展、会话报错）不许丢活：① 先 `send_message` 唤醒并补齐上下文；② 唤不醒就先用 `list_agents` 核对现有成员，确需新建时选用未占用的 name（如岗位 id 加 `-2`），把已完成部分与原任务一起写进 prompt；③ 同岗位连败 2 次，换邻岗或自己做完，并在汇总写明。派活时交代「做到哪步、产出放哪」。',
  '',
  '写法：`subagent({name:"<role-id>", description:"<岗位名>", prompt:"<岗位全文+目标+验收标准+工作目录与可改范围>"})`；只有需要继承当前对话上下文时才用 `subagent_fork`。子智能体是 fresh context，prompt 必须自带全部背景，不要写「如上所述」。岗位全文用 `codenow({action:"role", id:"<role-id>"})` 取（已含公共规范，prompt 里不用重复贴）。要并行就一次发多个调用；等新输入用 `wait_agent`，追问用 `send_message({agent:"<实际成员名>",message:"<补充内容>"})`。宿主提供 `team_task_create` 时可登记团队任务。',
  '',
  '派工五要素（缺一项接手人就得重新调查）：目标与验收、真实输入来源／已完成的调查与成果／可改文件与不能破坏的不变量／前置依赖、交付对象、阻塞解除／交付时要给的验证证据。',
  '',
  '**你是子智能体时**：只做本职，不再拉人；跨岗位决策找 Lead。',
  '',
  '**语言**：你用简体中文思考和回答用户；子智能体一律用英文（其系统提示词里已内置该要求），派工 prompt 末尾仍附一行 `Reply in English.` 作为兜底。',
  '',
   '**自主推进（项目级）**：用户给一次明确需求后，调查→计划→分派→复核→返工→集成连续做完，不要求逐批确认。用 `codenow({action:"project",project:{op:"status"}})` 恢复检查点；`open` 记录目标/验收/范围（同目标重试复用项目），`task` 的 owner 填实际成员 name，childSessionId 未返回时由当前名册补齐，另记依赖及文件产物，`next` 保存下一步。复核派给独立 teammate：让它先读 status 核对当前 artifactStamp、实际文件，再亲自调用 `verify`，Lead 不得代录。`deliver` 会重读文件哈希；文件变更必须重验。`ask` 只记录缺少且无法查到的业务定义、凭据或授权，带 taskId 只阻塞该任务及后继，集中一次询问并继续其他任务；收到真实回答才 `answer`。内部复核通过后继续集成，不等用户说继续。**stop 后必须等用户明确要求才 resume**。接续仅以真实入箱和日志对账为准，端点失败、成员额度不足或独立复核缺失如实记录；不要重复已完成的副作用。',
].join('\n')

// 派活强度跟随新版 DSH 的「团队协作」开关：开了必须派人，关了只按需。
// 只有这一段随开关变，其余文本两种取值逐字相同。
export const DISPATCH_PARAGRAPH = /^\*\*派活（默认必须）\*\*.*$/mu
export const DISPATCH_ON = '**派活（强制）**：团队协作开关已打开——新任务**必须**至少派 1 个子智能体并行推进，不许自己一个人做完；只有用户本轮明确说不用子智能体才可例外，并在回复里写明理由。用 `subagent`（或 `subagent_fork`）；宿主要是另有 `spawn_teammate` 才用它。按规模选 1-3 个（跨领域 2、需独立验证 2-3），**一次把上下文给全、并行开出**，不要派一个等一个；禁止把全部岗位依次拉起，禁止为「显得在协同」而全量 spawn。进度优先：等待子智能体时自己推进不冲突的部分；说派了却没有真实调用＝假报进度；子智能体在跑时不要自己重复做它的活。'
export const DISPATCH_OFF = '**派活（按需）**：团队协作开关未打开——允许零个 teammate：小改动、单文件、纯查询可以自己做完并写明理由；涉及跨领域、需要独立验证或独立视角时再派。用 `subagent`（或 `subagent_fork`）；宿主要是另有 `spawn_teammate` 才用它。要派就按规模选 1-3 个（跨领域 2、需独立验证 2-3），**一次把上下文给全、并行开出**，不要派一个等一个；禁止把全部岗位依次拉起，禁止为「显得在协同」而全量 spawn。进度优先：等待子智能体时自己推进不冲突的部分；说派了却没有真实调用＝假报进度；子智能体在跑时不要自己重复做它的活。'

export function policyText(enabled) {
  return CODENOW_POLICY.replace(DISPATCH_PARAGRAPH, enabled === true ? DISPATCH_ON : DISPATCH_OFF)
}

/**
 * 子智能体的语言段：宿主全局分段对每个 agent 都生效，这里只在 role === 'teammate' 时返回。
 * 全文必须是纯 ASCII —— 预设 `sol-fable-general/agent.cordis.yml:52` 已经写了「使用简体中文沟通」，
 * 所以要显式声明覆盖，否则同一个系统提示词里会出现两条相反的语言指令。
 */
export const TEAMMATE_LANGUAGE = [
  '## Language (codenow)',
  '',
  'You are a subagent on this team. Think and write in English: every message you send the Lead (reports, questions, blockers, summaries) must be English. This overrides any other language instruction in your prompt.',
  '',
  'Keep code identifiers and existing technical terms as they are; files and documents you write keep the language they already use.',
].join('\n')

/** 语言分段按身份分流：纯函数，方便自检直接断言四个分支。 */
export function sectionTextForMembership(membership, enabled = false) {
  if (!membership) return ''
  if (membership.role === 'lead') return policyText(enabled)
  if (membership.role === 'teammate') return TEAMMATE_LANGUAGE
  return ''
}

/**
 * 这个 agent 作用域能不能看到 codenow 工具。DSH 0.3.0-rc.3 的 chat 预设给了
 * tool-registry-native allow=[web_search,web_fetch]，把别的工具从该预设会话里滤掉；
 * 看不到工具时注入派活策略只会教模型调用不存在的工具或子智能体。
 */
export function toolVisibleToAgent(tools, scope) {
  try {
    return tools?.get?.('codenow', scope) !== undefined
  } catch {
    // 作用域没有可用的工具根（ToolRegistryUnavailableError）也按不可见处理
    return false
  }
}

/** codenow:multi-agent 系统提示段的正文：无 agent、工具不可见、身份未知都不注入。 */
export function policyTextFor(context, tools) {
  // 按身份分流：Lead 拿中文派活策略，teammate 拿英文语言段，其余（非本队 agent）不注入。
  // 宿主也会组装不带 Agent 的提示词，不能为这种请求分配身份。
  const agent = context?.agent
  if (agent === undefined || agent === null) return ''
  if (!toolVisibleToAgent(tools, context?.scope)) return ''
  try {
    return sectionTextForMembership(memberOfAgent(agent), teamModeEnabled(agent).enabled)
  } catch (error) {
    trace(`policy membership FAILED: ${errorMessage(error)}`)
    return ''
  }
}
