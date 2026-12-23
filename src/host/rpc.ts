import { projectView } from './autonomy.ts'
import { fail } from './util.ts'
import { decodeSessionTail, readSessionEvents, recentCache, coordinationCache } from './session.ts'
import { CHAT_TAIL_MIN_BYTES, stampOf, cacheGet, cachePut, findSession } from './session.ts'
import { toMessages, tasksWithStage, stageContext, toCoordination } from './coordination.ts'
import { MESSAGE_EVENT_TYPES, COORDINATION_EVENT_TYPES, RECENT_MESSAGES, chatLimit, chatValue } from './coordination.ts'
import { livePayload } from './sweep.ts'
import { installBundledSkills, setupStatus, installMcpEntry, installBlenderAddon } from './setup.ts'
import { resolveRootSession, readProjectState } from './project.ts'
import { statePayload, sessionsPayload } from './payloads.ts'

export const MAX_BODY_BYTES = 1024 * 1024

export function rpcRequestRejection(connection, req, peer = undefined) {
  const admission = peer === undefined ? connection?.admit?.(req) : { peer }
  if (!admission) return 503
  if ('rejection' in admission) return admission.rejection
  return admission.peer?.principal?.kind === 'owner' ? null : 403
}

export function readBody(req): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: any[] = []
    let size = 0
    req.on('data', (chunk) => {
      size += chunk.length
      if (size > MAX_BODY_BYTES) {
        reject(new Error('request body too large'))
        req.destroy()
      } else chunks.push(chunk)
    })
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')))
    req.on('error', reject)
  })
}

export function jsonResponse(res, status, body) {
  const text = JSON.stringify(body), length = Buffer.byteLength(text)
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'content-length': length })
  res.end(text)
}

export let TEAM_CTX = null
export function setTeamCtx(value) {
  TEAM_CTX = value
}

const posIntOrNull = (v) => {
  const n = Number(v)
  return Number.isInteger(n) && n > 0 ? n : null
}
const unknownSession = () => fail('unknown-session', '会话不存在')
const unknownTarget = (target) => fail('unknown-target', `install 的 target 只能是 skills / mcp / addon，收到：${String(target)}`)
const okValue = (value) => ({ ok: true, value })
const autonomyRoute = (p) => {
  const info = readProjectState(resolveRootSession(p?.sessionId))
  return okValue(projectView(info.state, { problem: info.problem, present: info.present }))
}
const INSTALLERS = new Map<string, () => any>([
  ['skills', () => okValue(installBundledSkills())],
  ['mcp', installMcpEntry],
  ['addon', installBlenderAddon],
])
const installRoute = (p) => {
  const install = INSTALLERS.get(p?.target)
  return install ? install() : unknownTarget(p?.target)
}
const tailChat = (file, size, limit, before, poolOf, key) => {
  if (size <= CHAT_TAIL_MIN_BYTES) return null
  const tail = decodeSessionTail(file, limit, size, { beforeSeq: before })
  if (!tail) return null
  const matching = poolOf(tail.events), total = tail.complete ? matching.length : null
  const cached = { messages: matching.slice(-RECENT_MESSAGES), total }
  if (tail.complete || matching.length >= RECENT_MESSAGES) cachePut(recentCache, key, cached)
  return matching.length >= limit || tail.complete ? chatValue(matching, limit, total) : null
}
const chatRoute = (payload) => {
  const session = findSession(payload?.sessionId)
  if (!session) return unknownSession()
  const limit = chatLimit(payload?.limit), before = posIntOrNull(payload?.before)
  const { stamp, size } = stampOf(session.file), key = `${session.id}:${stamp}:${before ?? ''}`
  const hot = cacheGet(recentCache, key)
  if (hot) return chatValue(hot.messages, limit, hot.total)
  const poolOf = (evs) => toMessages(evs, 0).filter((m) => before === null || Number(m.seq) < before)
  const tailed = tailChat(session.file, size, limit, before, poolOf, key)
  if (tailed) return tailed
  const matching = poolOf(readSessionEvents(session.file, MESSAGE_EVENT_TYPES))
  cachePut(recentCache, key, { messages: matching.slice(-RECENT_MESSAGES), total: matching.length })
  return chatValue(matching, limit, matching.length)
}
const tasksRoute = (payload) => {
  const session = findSession(payload?.sessionId)
  if (!session) return unknownSession()
  const { stamp } = stampOf(session.file), key = `${session.id}:${stamp}`
  const hot = cacheGet(coordinationCache, key)
  const base = hot ?? toCoordination(readSessionEvents(session.file, COORDINATION_EVENT_TYPES))
  if (!hot) cachePut(coordinationCache, key, base)
  return okValue(tasksWithStage(base, stageContext()))
}
const ROUTES = new Map<string, (p: any) => any>([
  ['state', (p) => okValue(statePayload(p?.sessionId))],
  ['setup', () => okValue(setupStatus())],
  ['autonomy', autonomyRoute],
  ['install', installRoute],
  ['sessions', (p) => okValue(sessionsPayload(p))],
  ['live', (p) => livePayload(p?.sessionId)],
  ['chat', chatRoute],
  ['tasks', tasksRoute],
])

export async function handle(endpoint, payload) {
  try {
    const route = ROUTES.get(endpoint)
    return route ? route(payload) : fail('unknown-endpoint', `unknown endpoint: ${String(endpoint)}`)
  } catch (error) {
    return fail('failed', String(error?.message ?? error))
  }
}
