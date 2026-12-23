import { BOOT_LOG } from './constants.ts'
import { appendFileSync, copyFileSync, mkdirSync } from 'node:fs'
import { readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { dirname, join } from 'node:path'

const tryOr = (fn, fallback) => {
  try {
    return fn()
  } catch {
    return fallback
  }
}
const sha256 = (buf) => createHash('sha256').update(buf).digest('hex')
const dirEntries = (dir) => readdirSync(dir, { withFileTypes: true }).filter((d) => d.isDirectory())

export const trace = (line) =>
  tryOr(() => appendFileSync(BOOT_LOG, `${new Date().toISOString()} ${line}\n`), undefined)
export const fail = (code, message) => ({ ok: false, error: { code, message, details: {} } })
export const errorMessage = (error) => String(error?.message ?? error)
export const pad2 = (value) => String(value).padStart(2, '0')

export const dayStamp = (now) => {
  const d = new Date(now)
  return `${d.getFullYear()}${pad2(d.getMonth() + 1)}${pad2(d.getDate())}`
}

export const dayStartOf = (stamp) => {
  const hit = /^(\d{4})(\d{2})(\d{2})$/.exec(String(stamp))
  if (!hit) return null
  const [y, m, day] = hit.slice(1).map(Number)
  const d = new Date(0)
  d.setFullYear(y, m - 1, day)
  d.setHours(0, 0, 0, 0)
  return d.getFullYear() === y && d.getMonth() === m - 1 && d.getDate() === day ? d.getTime() : null
}

export const hashFile = (file) => tryOr(() => sha256(readFileSync(file)).slice(0, 16), '')
export const listDirs = (dir) => tryOr(() => dirEntries(dir).map((d) => d.name), [])
export const readJsonFile = (file) => tryOr(() => JSON.parse(readFileSync(file, 'utf8')), null)

export const writeJsonFile = (file, value) => {
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, JSON.stringify(value, null, 2) + '\n')
}

export const copyTree = (from, to) => {
  mkdirSync(to, { recursive: true })
  for (const e of readdirSync(from, { withFileTypes: true })) {
    const src = join(from, e.name)
    const dest = join(to, e.name)
    if (e.isDirectory()) copyTree(src, dest)
    else if (e.isFile()) copyFileSync(src, dest)
  }
}

export const entriesOf = (o: any): [string, any][] => Object.entries(o ?? {})
export const valuesOf = (o: any): any[] => Object.values(o ?? {})
