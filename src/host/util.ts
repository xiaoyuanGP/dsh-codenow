import { BOOT_LOG } from './constants.ts'
import { appendFileSync, copyFileSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { dirname, join } from 'node:path'

/** 启动/加载诊断：宿主吞掉插件错误，写一份可读的落盘日志。 */
export function trace(line) {
  try {
    appendFileSync(BOOT_LOG, `${new Date().toISOString()} ${line}\n`)
  } catch {
    // 日志写不进去也不能影响插件本身
  }
}

// 直接 `node index.js` 跑自检时不写这行：诊断日志只该记宿主的真实加载。
export function fail(code, message) {
  return { ok: false, error: { code, message, details: {} } }
}

export function errorMessage(error) {
  return String(error?.message ?? error)
}

export const pad2 = (value) => String(value).padStart(2, '0')

/** 本地自然日的 yyyymmdd：隔离区按日分目录，和 `.codenow-backup-<stamp>` 同一套命名。 */
export function dayStamp(now) {
  const date = new Date(now)
  return `${date.getFullYear()}${pad2(date.getMonth() + 1)}${pad2(date.getDate())}`
}

/** yyyymmdd → 本地当天 0 点毫秒；不是合法日期返回 null。 */
export function dayStartOf(stamp) {
  const hit = /^(\d{4})(\d{2})(\d{2})$/.exec(String(stamp))
  if (!hit) return null
  const month = Number(hit[2])
  const day = Number(hit[3])
  if (month < 1 || month > 12 || day < 1 || day > 31) return null
  const ms = new Date(Number(hit[1]), month - 1, day).getTime()
  return Number.isNaN(ms) ? null : ms
}

export function hashFile(file) {
  try {
    return createHash('sha256').update(readFileSync(file)).digest('hex').slice(0, 16)
  } catch {
    return ''
  }
}

export function listDirs(root) {
  try {
    return readdirSync(root, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name)
  } catch {
    return []
  }
}

export function readJsonFile(file) {
  try {
    return JSON.parse(readFileSync(file, 'utf8'))
  } catch {
    return null
  }
}

export function writeJsonFile(file, value) {
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, JSON.stringify(value, null, 2) + '\n')
}

export function copyTree(from, to) {
  mkdirSync(to, { recursive: true })
  for (const entry of readdirSync(from, { withFileTypes: true })) {
    const src = join(from, entry.name)
    const dest = join(to, entry.name)
    if (entry.isDirectory()) copyTree(src, dest)
    else if (entry.isFile()) copyFileSync(src, dest)
  }
}

export function entriesOf(o: any): [string, any][] {
  return Object.entries(o ?? {})
}

export function valuesOf(o: any): any[] {
  return Object.values(o ?? {})
}
