import { ROLES_DIR, COMMON_ROLE_FILE } from './constants.ts'
import { trace, errorMessage } from './util.ts'
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'

/** 岗位 MD：取 frontmatter 标量 + can_handoff_to，正文原样保留。 */
export function parseRole(file) {
  const raw = readFileSync(file, 'utf8')
  const split = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(raw)
  const front = split ? split[1] : ''
  const body = split ? split[2] : raw
  const scalar = (key) => {
    const hit = new RegExp(`^${key}:\\s*(.+)$`, 'm').exec(front)
    return hit ? hit[1].trim() : ''
  }
  const list = (key) => {
    // 这些列表嵌在 collaboration: 之下，允许前导缩进。
    const hit = new RegExp(`^\\s*${key}:\\s*\\r?\\n((?:\\s+-\\s*.+\\r?\\n?)+)`, 'm').exec(front)
    return hit
      ? hit[1]
          .split(/\r?\n/)
          .map((line) => line.replace(/^\s*-\s*/, '').trim())
          .filter(Boolean)
      : []
  }
  return {
    id: scalar('role_id') || file.split(/[\\/]/).pop().replace(/\.md$/i, ''),
    displayName: scalar('display_name') || scalar('role_id'),
    level: scalar('level'),
    version: scalar('role_version'),
    summary: scalar('summary'),
    canHandoffTo: list('can_handoff_to'),
    canReceiveFrom: list('can_receive_from'),
    body: body.trim(),
    // 岗位全文读取原文件，保留 frontmatter 中的执行约束和交接契约。
    file,
  }
}

export function listRoles() {
  if (!existsSync(ROLES_DIR)) return []
  return readdirSync(ROLES_DIR)
    .filter((f) => f.endsWith('.md') && !f.startsWith('_'))
    .sort()
    .map((f) => parseRole(join(ROLES_DIR, f)))
}

// 公共规范按 mtime+size 缓存：同一进程内多次派工只解析一次，文件被改后自动失效。
export let commonRoleCache = { stamp: '', text: '' }

/** 读 _common.md。缺失或读不动时降级为空串——岗位原文照发，不因公共规范挡住派工。 */
export function commonRoleText() {
  let info
  try {
    info = statSync(COMMON_ROLE_FILE)
  } catch {
    return ''
  }
  const stamp = `${info.mtimeMs}:${info.size}`
  if (commonRoleCache.stamp === stamp) return commonRoleCache.text
  try {
    const text = readFileSync(COMMON_ROLE_FILE, 'utf8').trim()
    commonRoleCache = { stamp, text }
    return text
  } catch (error) {
    trace(`common role FAILED ${COMMON_ROLE_FILE}: ${errorMessage(error)}`)
    return ''
  }
}

export function roleText(roleId) {
  const role = listRoles().find((item) => item.id === roleId)
  if (!role) return `未找到岗位：${roleId}`
  // 派工需要完整 frontmatter 与正文，不能只发送解析后的摘要。
  let raw = ''
  try {
    raw = readFileSync(role.file, 'utf8')
  } catch (error) {
    trace(`role text FAILED ${role.file}: ${errorMessage(error)}`)
    return `读不到岗位原文：${roleId}（${errorMessage(error)}）`
  }
  // 标题 → 公共规范 → 岗位原文：公共方法只写一遍，岗位文件只写专业判断与交付要求。
  const common = commonRoleText()
  return [
    `# ${role.displayName}（${role.id} v${role.version || '?'}${role.level && !role.displayName.includes(role.level) ? ` · ${role.level}` : ''}）`,
    '',
    ...(common ? [common, ''] : []),
    raw.trim(),
  ].join('\n')
}

export let ROLES_CACHE = null

/** 界面上显示岗位名（如「前端设计工程师」），不显示「子智能体」。 */
export function roleLabelOf(title) {
  try {
    const text = String(title ?? '').trim().toLowerCase()
    if (!text) return ''
    if (!ROLES_CACHE) ROLES_CACHE = listRoles()
    const keysOf = (role) =>
      [String(role.id ?? '').toLowerCase(), String(role.displayName ?? '').toLowerCase()].filter(Boolean)
    // 先精确命中：`backend-engineer` 不能被更长的 id 抢走。
    const exact = ROLES_CACHE.find((role) => keysOf(role).includes(text))
    if (exact) return exact.displayName
    // 再按「命中最长」取：短 id 不能盖过长 id（data-algorithm-engineer vs database-engineer 这类）。
    const longestHit = (test) => {
      let best = null
      let bestLen = 0
      for (const role of ROLES_CACHE) {
        for (const key of keysOf(role)) {
          if (key.length > bestLen && test(key)) {
            best = role
            bestLen = key.length
          }
        }
      }
      return best
    }
    const prefixed = longestHit((key) => text.startsWith(key))
    if (prefixed) return prefixed.displayName
    const anywhere = longestHit((key) => text.includes(key)) // 兜底：标题里夹带岗位于任意位置
    return anywhere ? anywhere.displayName : ''
  } catch {
    return ''
  }
}
