import { entriesOf } from './util.ts'
import { DSH_HOME } from './constants.ts'
import { nativeCore } from './native.ts'
import { readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'

export const EMPTY_USAGE = () => ({ input: 0, output: 0, cacheRead: 0, cacheWrite: 0, reasoning: 0, calls: 0, cost: 0 })
export const TREND_DAYS = 30
const DAY_RE = /^(\d{4})-(\d{2})-(\d{2})$/
const FIELDS = ['input', 'output', 'cacheRead', 'cacheWrite', 'reasoning', 'calls', 'cost']
const TREND_FIELDS = ['input', 'output', 'cacheRead', 'cacheWrite', 'calls', 'cost']
const num = (v) => Number(v) || 0
const isCny = (v) => typeof v === 'number' && Number.isFinite(v)
const zeroFields = (keys) => Object.fromEntries(keys.map((k) => [k, 0]))
const pickNums = (row, keys) => Object.fromEntries(keys.map((k) => [k, num(row?.[k])]))

export function dayKeyMs(key) {
  const hit = DAY_RE.exec(String(key))
  if (!hit) return null
  const [y, m, d] = hit.slice(1).map(Number)
  const dt = new Date(Date.UTC(2000, m - 1, d))
  dt.setUTCFullYear(y)
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d ? dt.getTime() : null
}

export function localDayKey(now = Date.now()) {
  const at = new Date(now)
  return `${at.getFullYear()}-${String(at.getMonth() + 1).padStart(2, '0')}-${String(at.getDate()).padStart(2, '0')}`
}

export function trendWindow(trend, days = TREND_DAYS, now = Date.now()) {
  const byDate = new Map(trend.map((day) => [day.date, day]))
  const anchorMs = dayKeyMs(localDayKey(now))
  if (anchorMs === null) return []
  const out = []
  for (let i = days - 1; i >= 0; i -= 1) {
    const date = new Date(anchorMs - i * 86400000).toISOString().slice(0, 10)
    out.push(byDate.get(date) ?? { date, missing: true, ...zeroFields(TREND_FIELDS) })
  }
  return out
}

export function providerModelOf(key) {
  const at = key.indexOf(':')
  return at === -1 ? { provider: key, model: '' } : { provider: key.slice(0, at), model: key.slice(at + 1) }
}

const windowDates = (now) => {
  const anchorMs = dayKeyMs(localDayKey(now))
  return anchorMs === null ? [] : Array.from({ length: TREND_DAYS }, (_, i) => new Date(anchorMs - (TREND_DAYS - 1 - i) * 86400000).toISOString().slice(0, 10))
}

const fromNative = (buf, now) => {
  const parse = nativeCore()?.parseUsageLedger
  if (typeof parse !== 'function') return null
  const raw = parse(buf, windowDates(now))
  if (typeof raw !== 'string') return null
  const r: any = JSON.parse(raw)
  const models = [...new Map<string, any>(r.byProviderModel).values()].sort((a, b) => b.cost - a.cost)
  return { currency: r.currency, trend: r.trend, totals: r.totals, perSession: new Map(r.perSession), byProviderModel: models }
}

const addCny = (acc, v) => {
  if (isCny(v)) acc.costCny = (acc.costCny ?? 0) + v
  return acc
}
const addUsage = (acc, row) => {
  for (const k of FIELDS) acc[k] += num(row?.[k])
  return acc
}

const fromJs = (parsed) => {
  const perSession = new Map(), byProviderModel = new Map(), daysSeen = new Map(), trend = []
  const totals: any = EMPTY_USAGE()
  const currency = String(parsed?.config?.currency ?? 'USD') || 'USD'
  for (const [date, day] of entriesOf(parsed?.days ?? {})) {
    trend.push({ date, ...pickNums(day, TREND_FIELDS) })
    addCny(addUsage(totals, day), day?.costCny)
    for (const s of Array.isArray(day?.sessions) ? day.sessions : []) {
      const id = String(s?.id ?? '')
      if (!id) continue
      const acc = perSession.get(id) ?? { ...EMPTY_USAGE(), lastAt: 0 }
      addCny(addUsage(acc, s), s?.costCny)
      acc.lastAt = Math.max(acc.lastAt, num(s?.at))
      const prev = daysSeen.get(id) ?? { d: 0, c: 0 }
      daysSeen.set(id, { d: prev.d + 1, c: prev.c + (isCny(s?.costCny) ? 1 : 0) })
      perSession.set(id, acc)
    }
    for (const [key, m] of entriesOf(day?.byProviderModel ?? {})) {
      const acc = byProviderModel.get(key) ?? { key, ...providerModelOf(key), ...EMPTY_USAGE() }
      byProviderModel.set(key, addCny(addUsage(acc, m), m?.costCny))
    }
  }
  for (const [id, acc] of perSession) {
    const c = daysSeen.get(id)
    if (!(c.d > 0 && c.c === c.d)) delete acc.costCny
  }
  trend.sort((a, b) => a.date.localeCompare(b.date))
  const models = [...byProviderModel.values()].sort((a, b) => b.cost - a.cost)
  return { currency, trend, totals, perSession, byProviderModel: models }
}

let usageCache = null
export function readUsage() {
  const file = join(DSH_HOME, 'storages', 'cost-meter', 'ledger.json')
  const now = Date.now()
  let stamp = `missing:${localDayKey(now)}`
  try {
    const info = statSync(file)
    stamp = `${info.mtimeMs}:${info.size}:${localDayKey(now)}`
  } catch {}
  if (usageCache?.stamp === stamp) return usageCache.value
  let ledgerFound = false, core: any = null
  try {
    const buf = readFileSync(file)
    core = fromNative(buf, now)
    ledgerFound = true
    if (!core) core = fromJs(JSON.parse(buf.toString('utf8')))
  } catch {}
  const value = { ledgerFound, currency: core?.currency ?? 'USD', perSession: core?.perSession ?? new Map(), trend: trendWindow(core?.trend ?? [], TREND_DAYS, now), totals: core?.totals ?? EMPTY_USAGE(), byProviderModel: core?.byProviderModel ?? [] }
  usageCache = { stamp, value }
  return value
}
