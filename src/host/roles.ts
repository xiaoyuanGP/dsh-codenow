import { ROLES_DIR, COMMON_ROLE_FILE } from './constants.ts'
import { trace, errorMessage } from './util.ts'
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'

export function parseRole(file) {
  const raw = readFileSync(file, 'utf8')
  const split = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(raw)
  const front = split ? split[1] : ''
  const scalar = (key) => new RegExp(`^${key}:\\s*(.+)$`, 'm').exec(front)?.[1].trim() ?? ''
  const list = (key) => {
    const hit = new RegExp(`^\\s*${key}:\\s*\\r?\\n((?:\\s+-\\s*.+\\r?\\n?)+)`, 'm').exec(front)
    return (hit?.[1] ?? '').split(/\r?\n/).map((line) => line.replace(/^\s*-\s*/, '').trim()).filter(Boolean)
  }
  return {
    id: scalar('role_id') || file.split(/[\\/]/).pop().replace(/\.md$/i, ''),
    displayName: scalar('display_name') || scalar('role_id'),
    ...{ level: scalar('level'), version: scalar('role_version'), summary: scalar('summary') },
    ...{ canHandoffTo: list('can_handoff_to'), canReceiveFrom: list('can_receive_from') },
    ...{ body: (split ? split[2] : raw).trim(), file },
  }
}

export function listRoles() {
  if (!existsSync(ROLES_DIR)) return []
  const files = readdirSync(ROLES_DIR).filter((f) => f.endsWith('.md') && !f.startsWith('_')).sort()
  return files.map((f) => parseRole(join(ROLES_DIR, f)))
}

export let commonRoleCache = { stamp: '', text: '' }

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
  let raw = ''
  try {
    raw = readFileSync(role.file, 'utf8')
  } catch (error) {
    trace(`role text FAILED ${role.file}: ${errorMessage(error)}`)
    return `读不到岗位原文：${roleId}（${errorMessage(error)}）`
  }
  const common = commonRoleText()
  const level = role.level && !role.displayName.includes(role.level) ? ` · ${role.level}` : ''
  return [
    `# ${role.displayName}（${role.id} v${role.version || '?'}${level}）`,
    '',
    ...(common ? [common, ''] : []),
    raw.trim(),
  ].join('\n')
}

export let ROLES_CACHE = null

export function roleLabelOf(title) {
  try {
    const text = String(title ?? '').trim().toLowerCase()
    if (!text) return ''
    if (!ROLES_CACHE) ROLES_CACHE = listRoles()
    const keys = (role) =>
      [String(role.id ?? '').toLowerCase(), String(role.displayName ?? '').toLowerCase()].filter(Boolean)
    const exact = ROLES_CACHE.find((role) => keys(role).includes(text))
    if (exact) return exact.displayName
    const longestHit = (test) =>
      ROLES_CACHE.flatMap((role) => keys(role).map((key) => ({ key, role }))).reduce(
        (acc, { key, role }) => (key.length > acc.len && test(key) ? { role, len: key.length } : acc),
        { role: null, len: 0 },
      ).role
    const hit = longestHit((key) => text.startsWith(key)) ?? longestHit((key) => text.includes(key))
    return hit ? hit.displayName : ''
  } catch {
    return ''
  }
}
