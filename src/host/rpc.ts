import { projectView } from './autonomy.ts'
import { fail } from './util.ts'
import { decodeSessionTail, readSessionEvents, recentCache, coordinationCache, CHAT_TAIL_MIN_BYTES, stampOf, cacheGet, cachePut, findSession } from './session.ts'
import { messageOf, toMessages, tasksWithStage, stageContext, toCoordination, MESSAGE_EVENT_TYPES, COORDINATION_EVENT_TYPES, RECENT_MESSAGES, chatLimit, chatValue } from './coordination.ts'
import { livePayload } from './sweep.ts'
import { installBundledSkills, setupStatus, installMcpEntry, installBlenderAddon } from './setup.ts'
import { resolveRootSession, readProjectState } from './project.ts'
import { statePayload, sessionsPayload } from './payloads.ts'

/** 请求体上限 1MB：RPC 载荷只有 sessionId/limit/action 这类小字段，超了直接掐连接。 */
export const MAX_BODY_BYTES = 1024 * 1024

/** 新宿主由 WebServer 传入已认证 Peer；rc.5 通过 Connection 准入，缺少能力时拒绝访问。 */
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
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')))
    req.on('error', reject)
  })
}

export function jsonResponse(res, status, body) {
  const text = JSON.stringify(body)
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(text),
  })
  res.end(text)
}

export let TEAM_CTX = null
export function setTeamCtx(value) {
  TEAM_CTX = value
}

export async function handle(endpoint, payload) {
  try {
    switch (endpoint) {
      case 'state':
        return { ok: true, value: statePayload(payload?.sessionId) }
      case 'setup':
        return { ok: true, value: setupStatus() }
      case 'autonomy': {
        const info = readProjectState(resolveRootSession(payload?.sessionId))
        return { ok: true, value: projectView(info.state, { problem: info.problem, present: info.present }) }
      }
      case 'install': {
        // 三个写操作都只由面板按钮触发，模型侧没有对应工具动作。
        const target = payload?.target
        if (target === 'skills') return { ok: true, value: installBundledSkills() }
        if (target === 'mcp') return installMcpEntry()
        if (target === 'addon') return installBlenderAddon()
        return fail('unknown-target', `install 的 target 只能是 skills / mcp / addon，收到：${String(target)}`)
      }
      case 'sessions':
        return { ok: true, value: sessionsPayload(payload) }
      case 'live':
        return livePayload(payload?.sessionId)
      case 'chat': {
        const session = findSession(payload?.sessionId)
        if (!session) return fail('unknown-session', '会话不存在')
        // 不传 limit 就给默认条数；传了就必须是正整数，别再把「<=0」读成全给。
        const limit = chatLimit(payload?.limit)
        // 游标：before 是排他上界（只要 seq < before 的消息），非法值当没传。
        const rawBefore = Number(payload?.before)
        const before = Number.isInteger(rawBefore) && rawBefore > 0 ? rawBefore : null
        const { stamp, size } = stampOf(session.file)
        // key 必须带 before：不同游标的消息池不同，共用一条缓存会互相污染。
        const key = `${session.id}:${stamp}:${before ?? ''}`
        const hot = cacheGet(recentCache, key)
        // 热路径：这份 stamp + 游标的消息池已经算过了，切一刀就返回，重复刷新 0 成本。
        if (hot) return chatValue(hot.messages, limit, hot.total)
        // 消息池：先按 messageOf 口径取出，再按游标过滤（tail 路径已经按 beforeSeq 过滤过，这里是幂等的）。
        const poolOf = (events) => {
          const all = toMessages(events, 0)
          return before === null ? all : all.filter((message) => Number(message.seq) < before)
        }
        // 大文件首开：只回头解尾部一段帧，不够再往前扩，一个文件只解一遍。
        if (size > CHAT_TAIL_MIN_BYTES) {
          const tail = decodeSessionTail(session.file, limit, size, { beforeSeq: before })
          if (tail) {
            const matching = poolOf(tail.events)
            const total = tail.complete ? matching.length : null
            // 解到文件头、或手上已经攒够 RECENT_MESSAGES 条，尾部结果就能当完整结果缓存。
            if (tail.complete || matching.length >= RECENT_MESSAGES) {
              cachePut(recentCache, key, { messages: matching.slice(-RECENT_MESSAGES), total })
            }
            // 尾部解码保证「够 limit 条」或「已到文件头」，两道保险都对不上才回落全量路径。
            if (matching.length >= limit || tail.complete) return chatValue(matching, limit, total)
          }
        }
        const matching = poolOf(readSessionEvents(session.file, MESSAGE_EVENT_TYPES))
        cachePut(recentCache, key, { messages: matching.slice(-RECENT_MESSAGES), total: matching.length })
        return chatValue(matching, limit, matching.length)
      }
      case 'tasks': {
        const session = findSession(payload?.sessionId)
        if (!session) return fail('unknown-session', '会话不存在')
        const { stamp } = stampOf(session.file)
        const key = `${session.id}:${stamp}`
        // 热路径：toCoordination 的最终返回值是纯函数结果，命中就一条解码都不用做。
        // stage 与时间相关，不进缓存，命中缓存后照样现算一遍。
        const hot = cacheGet(coordinationCache, key)
        const base = hot ?? toCoordination(readSessionEvents(session.file, COORDINATION_EVENT_TYPES))
        if (!hot) cachePut(coordinationCache, key, base)
        return { ok: true, value: tasksWithStage(base, stageContext()) }
      }
      default:
        return fail('unknown-endpoint', `unknown endpoint: ${String(endpoint)}`)
    }
  } catch (error) {
    return fail('failed', String(error?.message ?? error))
  }
}
