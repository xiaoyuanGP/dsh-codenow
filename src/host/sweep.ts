import { DSH_HOME, TRASH_ROOT, SWEEP_RETENTION_MS } from './constants.ts'
import { trace, fail, errorMessage, dayStamp, dayStartOf } from './util.ts'
import { roleLabelOf } from './roles.ts'
import {
  readSessionHead, readSubagentMode, readSessionTail, sessionCache, recentCache, coordinationCache,
} from './session.ts'
import {
  readProjection, teamParent, memberOfAgent, sessionLogOf, normalizeSessionId, pickModel, listLiveIds,
} from './session.ts'
import { TEAM_CTX } from './rpc.ts'
import { mkdirSync, readdirSync, renameSync, rmSync, statSync } from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'

export const SWEEP_INTERVAL_MS = 3 * 60 * 1000
export const SWEEP_GRACE_MS = 10 * 60 * 1000
export const FIRST_SWEEP_DELAY_MS = 10 * 60 * 1000
export const STALL_MS = 10 * 60 * 1000
export const RETRYABLE_SWEEP_CODES = new Set(['EBUSY', 'EPERM', 'EACCES', 'ENOTEMPTY'])
export const SETTLED_TAIL_TYPES = new Set(['turn/end'])

const EXCLUDE_KEYS = ['live', 'grace', 'parentAlive', 'parentUnknown', 'continuable', 'modeUnknown', 'tailUnsettled']
const tryOr = (fn, fallback) => {
  try {
    return fn()
  } catch {
    return fallback
  }
}
const entriesOr = (dir) => tryOr(() => readdirSync(dir, { withFileTypes: true }), null)
const isDir = (e) => e.isDirectory()
const dirsOf = (dir) => entriesOr(dir)?.filter(isDir) ?? null
const tryStat = (file) => tryOr(() => statSync(file), null)
const sizeOf = (file) => tryStat(file)?.size ?? 0
const nextMidnight = (ms) => {
  const d = new Date(ms)
  d.setDate(d.getDate() + 1)
  return d.getTime()
}

export function tailSettled(file) {
  const { event } = readSessionTail(file)
  return event !== null && SETTLED_TAIL_TYPES.has(String(event?.type ?? ''))
}

function childRow(root, workspace, name, dirNames, complete) {
  const dir = join(root, workspace, name)
  const log = sessionLogOf(dir)
  const head = log ? readSessionHead(log.file) : null
  const stat = log && teamParent(head) ? tryStat(log.file) : null
  const id = head ? normalizeSessionId(head.id || name) : ''
  if (!stat || !id) return null
  const parent = normalizeSessionId(head.parentSession)
  const parentAlive = parent !== '' && (dirNames.has(parent) || dirNames.has(`session-${parent}`))
  return {
    ...{ id, dir, workspace, bytes: stat.size, updatedAt: stat.mtimeMs, parent },
    ...{ parentDirExists: parentAlive ? true : complete ? false : null },
    ...{ mode: readSubagentMode(log.file), tailSettled: tailSettled(log.file) },
  }
}

export function scanChildSessions() {
  const root = join(DSH_HOME, 'sessions')
  const workspaces = dirsOf(root)
  if (!workspaces) return []
  let complete = true
  const listings = workspaces.flatMap((w) => {
    const entries = dirsOf(join(root, w.name))
    if (!entries) complete = false
    return entries ? [{ workspace: w.name, entries }] : []
  })
  const dirNames = new Set(listings.flatMap((l) => l.entries.map((e) => e.name)))
  return listings.flatMap((l) =>
    l.entries.map((e) => childRow(root, l.workspace, e.name, dirNames, complete)).filter(Boolean),
  )
}

function sweepExclusion(row, now, live) {
  const rid = normalizeSessionId(row.id)
  if (live.has(rid) || (row.id && live.has(row.id))) return 'live'
  if (now - row.updatedAt < SWEEP_GRACE_MS) return 'grace'
  if (row.mode !== 'one-shot') return row.mode === 'continuable' ? 'continuable' : 'modeUnknown'
  if (row.parentDirExists === true) return 'parentAlive'
  if (row.parentDirExists !== false) return 'parentUnknown'
  return row.tailSettled ? null : 'tailUnsettled'
}

export function planSweep(liveIds, now = Date.now(), rows = scanChildSessions()) {
  const ids = liveIds instanceof Set ? [...liveIds] : Array.isArray(liveIds) ? liveIds : []
  const live = new Set(ids.map((id) => normalizeSessionId(id)).filter(Boolean))
  const candidates = []
  const excludedBy: Record<string, number> = Object.fromEntries(EXCLUDE_KEYS.map((k) => [k, 0]))
  rows.forEach((row) => {
    const reason = sweepExclusion(row, now, live)
    if (reason) excludedBy[reason] += 1
    else candidates.push({ ...row, reason: 'finished' })
  })
  return { candidates, scanned: rows.length, live: live.size, excludedBy }
}

const badSeg = (s: string) => !s || s === '.' || s === '..' || /[\\/:*?"<>|\x00-\x1f]/.test(s)
const cleanSeg = (s: string) => s.replace(/[\\/:*?"<>|\x00-\x1f]/g, '_').replace(/^\.+/, '')
const hashName = (s: string) => {
  let h = 0
  for (let i = 0; i < s.length; i++) h = (Math.imul(h, 31) + s.charCodeAt(i)) >>> 0
  return `item-${h.toString(36)}`
}
const safeWs = (value) => {
  const raw = String(value ?? '_')
  return badSeg(raw) ? '_' : raw
}
const safeLeaf = (dir, id) => {
  const base = basename(String(dir ?? '')), fb = cleanSeg(String(id ?? '')) || hashName(String(id ?? ''))
  return badSeg(base) ? fb : base
}

function moveToTrash(candidate, stamp) {
  const wsName = safeWs(candidate?.workspace)
  const base = resolve(TRASH_ROOT, stamp, wsName)
  const target = resolve(base, safeLeaf(candidate?.dir, candidate?.id))
  if (target === base || dirname(target) !== base) return false
  try {
    mkdirSync(dirname(target), { recursive: true })
    renameSync(candidate.dir, target)
    trace(`sweep moved ${candidate.id} ${candidate.bytes}B ${candidate.dir} -> ${target}`)
    return true
  } catch (error) {
    const code = String(error?.code ?? '')
    const msg = RETRYABLE_SWEEP_CODES.has(code)
      ? `sweep defer ${candidate.id} ${code}（下一轮重试）`
      : `sweep move FAILED ${candidate.id} ${candidate.dir} -> ${target}: ${errorMessage(error)}`
    trace(msg)
    return false
  }
}

export function applySweep(plan, now = Date.now()) {
  let moved = 0
  const stamp = dayStamp(now)
  for (const candidate of plan?.candidates ?? []) if (moveToTrash(candidate, stamp)) moved += 1
  if (moved > 0) [sessionCache, recentCache, coordinationCache].forEach((c) => c.clear())
  return { moved, scanned: plan?.scanned ?? 0, live: plan?.live ?? 0 }
}

export function dirBytes(dir) {
  const sum = (t, e) => t + (e.isDirectory() ? dirBytes(join(dir, e.name)) : e.isFile() ? sizeOf(join(dir, e.name)) : 0)
  return (entriesOr(dir) ?? []).reduce(sum, 0)
}

function listTrashOrTrace(dir, label) {
  try {
    return readdirSync(dir, { withFileTypes: true })
  } catch (error) {
    trace(`trash purge list FAILED ${label}: ${errorMessage(error)}`)
    return []
  }
}

function purgeItem(dir, name, acc) {
  const size = dirBytes(dir)
  try {
    rmSync(dir, { recursive: true, force: true })
    acc.purged += 1
    acc.bytes += size
    trace(`trash purge ${name} ${size}`)
  } catch (error) {
    trace(`trash purge FAILED ${name}: ${errorMessage(error)}`)
  }
}

export function purgeTrash(now = Date.now()) {
  const acc = { purged: 0, bytes: 0 }
  const due = (dirsOf(TRASH_ROOT) ?? []).filter((d) => {
    const dayStart = dayStartOf(d.name)
    return dayStart !== null && now - nextMidnight(dayStart) >= SWEEP_RETENTION_MS
  })
  due.forEach((dateDir) =>
    listTrashOrTrace(join(TRASH_ROOT, dateDir.name), dateDir.name)
      .filter(isDir)
      .forEach((w) => {
        const label = `${dateDir.name}/${w.name}`
        const base = join(TRASH_ROOT, label)
        listTrashOrTrace(base, label)
          .filter(isDir)
          .forEach((item) => purgeItem(join(base, item.name), item.name, acc))
      }),
  )
  if (acc.purged > 0) {
    recentCache.clear()
    coordinationCache.clear()
    trace(`trash purged=${acc.purged} bytes=${acc.bytes}`)
  }
  return acc
}

export function sweepFinishedChildren() {
  if (!TEAM_CTX) return { moved: 0, scanned: 0, live: -1 }
  const liveIds = listLiveIds()
  if (!liveIds) {
    trace('sweep SKIPPED: agents.list() 拿不到会话 id，本轮一个目录都不动')
    return { moved: 0, scanned: 0, live: -1 }
  }
  const result = applySweep(planSweep(liveIds))
  if (result.moved > 0) trace(`sweep moved=${result.moved} scanned=${result.scanned} live=${result.live}`)
  const trashed = purgeTrash()
  return { ...result, purged: trashed.purged }
}

const stepParent = (row, keep) => {
  const parent = row.parent ? normalizeSessionId(row.parent) : ''
  return keep.has(normalizeSessionId(row.id)) && parent && !keep.has(parent) ? (keep.add(parent), true) : false
}

export function pickTeamRows(roster, sessionId) {
  if (!sessionId) return []
  const mine = normalizeSessionId(sessionId)
  if (!mine) return []
  const self = roster.find((row) => normalizeSessionId(row.id) === mine)
  const anchor = self ? normalizeSessionId(self.root ?? self.id) : mine
  const keep = new Set([mine])
  for (const row of roster) {
    if (row.root && anchor && normalizeSessionId(row.root) === anchor) keep.add(normalizeSessionId(row.id))
  }
  for (let changed = true; changed; changed = roster.reduce((acc, row) => stepParent(row, keep) || acc, false)) {}
  return roster.filter((row) => keep.has(normalizeSessionId(row.id)))
}

function agentRowOf(agent, unresolved) {
  const id = agent?.session?.id ?? agent?.sessionId ?? agent?.id ?? null
  const title = agent?.title ?? agent?.session?.title ?? (id ? readProjection(id).title : '') ?? null
  const member = memberOfAgent(agent)
  const memberName = member?.name ?? '', memberRoot = member?.rootSessionId ?? '', memberRole = member?.role ?? ''
  const label = roleLabelOf(memberName) || roleLabelOf(title) || null
  const parent = memberRole === 'teammate' ? agent?.session?.header?.parentSession ?? null : null
  if (!memberName) unresolved.push({ id, title: title || null })
  return {
    ...{ id, title: title || null, name: memberName || null, label },
    ...{ model: pickModel(agent), parent, root: memberRoot || null, role: memberRole || null },
  }
}

export function livePayload(sessionId) {
  if (!TEAM_CTX) return fail('team-unavailable', 'agentTeams 服务尚未就绪')
  const unresolved = []
  const all = TEAM_CTX.agents.list() ?? []
  const roster = all.map((agent) => agentRowOf(agent, unresolved)).filter((row) => row.id && row.role)
  const rows = pickTeamRows(roster, sessionId)
  const byId = new Map(rows.map((row) => [row.id, row]))
  const parentModel = (row) => (row.parent ? ((byId.get(row.parent) as any)?.model ?? '') : '')
  const withParentModel = rows.map((row) => ({ ...row, parentModel: parentModel(row) }))
  return { ok: true, value: { agents: withParentModel, unresolved } }
}
