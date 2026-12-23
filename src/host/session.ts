import { DSH_HOME, ZSTD_MAGIC, ZSTD_MAGIC_BYTES, HEAD_BYTES, TAIL_BYTES } from './constants.ts'
import { trace, errorMessage } from './util.ts'
import { messageOf } from './coordination.ts'
import { rootOf, resolveRootSession } from './project.ts'
import { TEAM_CTX } from './rpc.ts'
import { nativeCore } from './native.ts'
import { closeSync, openSync, readFileSync, readdirSync, readSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { zstdDecompressSync } from 'node:zlib'

/**
 * 按 zstd 帧结构定位每一帧（与宿主 scanZstdFrames 同算法）：帧结构 = magic + FHD + 变长帧头
 * + 若干 3 字节块头 + 可选 4 字节 checksum。保留位/保留块类型/截断返回已定位完整帧 + torn 偏移。
 */
export function zstdFrameRanges(buffer): { ranges: any[]; torn?: number } {
  const ranges = []
  let offset = 0
  const tornAt = (start) => ({ ranges, torn: start })
  while (buffer.length - offset >= 4) {
    const start = offset
    if (buffer.readUInt32LE(offset) !== ZSTD_MAGIC) return tornAt(start)
    offset += 4
    if (offset >= buffer.length) return tornAt(start)
    const d = buffer.readUInt8(offset)
    if ((d & 24) !== 0) return tornAt(start)
    offset += 1
    const ss = (d & 32) !== 0
    const dict = d & 3
    const csFlag = d >>> 6
    const head = (ss ? 0 : 1) + (dict === 3 ? 4 : dict) + (csFlag === 0 ? (ss ? 1 : 0) : 1 << csFlag)
    if (buffer.length - offset < head) return tornAt(start)
    offset += head
    for (let last = false; !last; ) {
      if (buffer.length - offset < 3) return tornAt(start)
      const bh = buffer.readUIntLE(offset, 3)
      offset += 3
      const bt = (bh >>> 1) & 3
      if (bt === 3) return tornAt(start)
      const payload = bt === 1 ? 1 : bh >>> 3
      if (buffer.length - offset < payload) return tornAt(start)
      offset += payload
      last = (bh & 1) !== 0
    }
    if ((d & 4) !== 0) {
      if (buffer.length - offset < 4) return tornAt(start)
      offset += 4
    }
    ranges.push({ start, end: offset })
  }
  return offset < buffer.length ? tornAt(offset) : { ranges }
}

/** 逐帧解压（宽松）：头部/尾部切片必然落在帧中间，属正常；解不开的完整帧按 torn 上报。 */
export function decodeSessionFrames(buffer) {
  const { ranges, torn } = zstdFrameRanges(buffer)
  const frames = []
  for (const { start, end } of ranges) {
    try {
      frames.push(zstdDecompressSync(buffer.subarray(start, end)))
    } catch (error) {
      return { text: Buffer.concat(frames).toString('utf8'), torn: start, reason: errorMessage(error) }
    }
  }
  return { text: Buffer.concat(frames).toString('utf8'), torn }
}

/** 会话日志是多帧 zstd 串联：逐帧解压后拼成 UTF-8 文本；有 torn 抛错（严格）。 */
export function decodeSession(buffer) {
  const { text, torn, reason } = decodeSessionFrames(buffer)
  if (torn !== undefined) throw new Error(`session 日志在字节 ${torn} 处断裂（已解出 ${text.length} 字符）${reason ? `：${reason}` : ''}`)
  return text
}

/** 读文件 [from, from+bytes) 一段（绝不整文件读进来）：读不动返回 null。 */
export function readWindow(file, from, bytes) {
  let fd
  try {
    fd = openSync(file, 'r')
    const want = Math.max(0, Math.min(bytes, statSync(file).size - from))
    const buffer = Buffer.allocUnsafe(want)
    const read = readSync(fd, buffer, 0, want, from)
    return buffer.subarray(0, read)
  } catch (error) {
    trace(`read window FAILED ${file}@${from}: ${errorMessage(error)}`)
    return null
  } finally {
    if (fd !== undefined) {
      try { closeSync(fd) } catch { /* 进程退出回收 */ }
    }
  }
}

const firstLineObj = (line) => {
  if (!line || line.trim() === '') return null
  try { return JSON.parse(line) } catch { return null }
}

/** 首事件（type==='session'）：首行不是合法 JSON 或非 session 头都返回 {}。 */
export function parseFirstEvent(text) {
  const parsed = firstLineObj(text.split('\n').find((line) => line.trim() !== ''))
  return parsed?.type === 'session' ? parsed : {}
}

export const headCache = new Map()
export const HEAD_CACHE_MAX_ENTRIES = 512

const cacheHead = (file, stamp, head) => {
  headCache.set(file, { stamp, head })
  if (headCache.size > HEAD_CACHE_MAX_ENTRIES) headCache.delete(headCache.keys().next().value)
  return head
}

/** 只读文件头 64KB 解首帧（原生 8KB 首帧快路径）：会话再大也不整文件读进来。 */
export function readSessionHead(file) {
  let stamp = ''
  try {
    const info = statSync(file)
    stamp = `${info.mtimeMs}:${info.size}`
  } catch {
    return {}
  }
  const cached = headCache.get(file)
  if (cached && cached.stamp === stamp) return cached.head
  const core = nativeCore()
  if (core && typeof core.sessionHeadLine === 'function') {
    try {
      return cacheHead(file, stamp, parseFirstEvent(core.sessionHeadLine(file, HEAD_BYTES) + '\n'))
    } catch { /* 回落 JS 窗口解码 */ }
  }
  const view = readWindow(file, 0, HEAD_BYTES)
  if (!view) return {}
  const first = zstdFrameRanges(view).ranges[0]
  const text = first ? decodeSessionFrames(view.subarray(first.start, first.end)).text : ''
  const head = text.trimStart().includes('\n') ? parseFirstEvent(text) : parseFirstEvent(decodeSessionFrames(view).text)
  return cacheHead(file, stamp, head)
}

/**
 * 子会话自身带的是 subagent/descriptor（subagent/catalog 记在父会话里）：
 * mode==='continuable' 说明宿主还能续跑它，回收必须放过。找不到返回 ''（未知）。
 */
export function readSubagentMode(file) {
  const core = nativeCore()
  if (core && typeof core.subagentModeLine === 'function') {
    try {
      const event = firstLineObj(core.subagentModeLine(file, HEAD_BYTES))
      return String(event?.data?.mode ?? '')
    } catch { /* 回落 JS */ }
  }
  const view = readWindow(file, 0, HEAD_BYTES)
  if (!view) return ''
  for (const line of decodeSessionFrames(view).text.split('\n')) {
    if (line.trim() === '') continue
    const event = firstLineObj(line)
    if (event === null) continue // 头部末行可能半截
    const type = String(event?.type ?? '')
    if (type === 'subagent/descriptor' || type === 'subagent/catalog') return String(event?.data?.mode ?? '')
  }
  return ''
}

/**
 * 读文件尾部最后一条事件：多帧 zstd 只能从帧边界起解，从尾部 magic 处试起取能接到文件末尾的链；
 * 末尾正在追加（半帧）或末行半截 JSON 时返回 event=null，调用方按「未收尾」保守处理。
 */
export function readSessionTail(file, bytes = TAIL_BYTES) {
  let size = 0
  try {
    size = statSync(file).size
  } catch (error) {
    trace(`session tail stat FAILED ${file}: ${errorMessage(error)}`)
    return { event: null, size: 0 }
  }
  const core = nativeCore()
  if (core && typeof core.tailEventLine === 'function') {
    try {
      const line = core.tailEventLine(file, bytes)
      return { event: line ? firstLineObj(line) : null, size }
    } catch { /* 回落 JS */ }
  }
  const view = readWindow(file, Math.max(0, size - bytes), bytes)
  if (!view) return { event: null, size }
  for (let at = view.indexOf(ZSTD_MAGIC_BYTES); at !== -1; at = view.indexOf(ZSTD_MAGIC_BYTES, at + 1)) {
    const { text, torn } = decodeSessionFrames(view.subarray(at))
    if (torn !== undefined) continue
    const lines = text.split('\n')
    for (let i = lines.length - 1; i >= 0; i -= 1) {
      if (lines[i].trim() === '') continue
      return { event: firstLineObj(lines[i]), size } // 末行半截时 firstLineObj=null → event:null
    }
    return { event: null, size }
  }
  return { event: null, size }
}

/** 从窗口里挑「覆盖字节最多」的那条帧链（试错最多 64 次）。 */
export function bestFrameChain(view) {
  let best = null
  let attempts = 0
  for (let at = view.indexOf(ZSTD_MAGIC_BYTES); at !== -1 && attempts < 64; at = view.indexOf(ZSTD_MAGIC_BYTES, at + 1)) {
    attempts += 1
    const { ranges, torn } = zstdFrameRanges(view.subarray(at))
    if (ranges.length === 0) continue
    const covered = ranges[ranges.length - 1].end
    if (!best || covered > best.covered) best = { at, ranges, covered, torn }
    if (torn === undefined) break
  }
  return best
}

/**
 * 从文件尾部往前解帧，攒够 needMessages 条消息就停（chat 首开专用）。
 * 原生 tailSessionEvents 用 rayon 并行解码末段帧并按 messageOf 同口径筛选、直接回传命中行 JSON；
 * 首窗只取够攒够消息的字节量，不足时按同一帧链继续往前扩，返回的 {events, complete} 与固定大窗完全一致。
 * 读不动、帧解不开、尾部正在追加（半帧）返回 null，让调用方回落全量路径。
 */
export function decodeSessionTail(file, needMessages, size, { maxBytes = CHAT_TAIL_MAX_BYTES, beforeSeq = null } = {}) {
  const core = nativeCore()
  if (core && typeof core.tailSessionEvents === 'function') {
    try {
      let probe = Math.min(maxBytes, Math.max(256 * 1024, (needMessages + 1) * 8192))
      for (;;) {
        const res = core.tailSessionEvents(file, needMessages, size, probe, beforeSeq)
        if (res) return { events: res.lines.map((l) => JSON.parse(l)), complete: res.complete }
        if (probe >= maxBytes) return null
        probe = Math.min(maxBytes, probe * 4)
      }
    } catch (error) {
      trace(`native tailSessionEvents failed: ${errorMessage(error)}`)
    }
  }
  const events = []
  let end = size
  let first = true
  for (;;) {
    const from = Math.max(0, end - maxBytes)
    const view = readWindow(file, from, end - from)
    if (!view) return null
    const chain = bestFrameChain(view)
    if (!chain) return null
    if (first && chain.torn !== undefined) {
      trace(`chat tail decode FAILED ${file}: 尾部字节 ${from + chain.torn} 处半帧`)
      return null
    }
    first = false
    for (let i = chain.ranges.length - 1; i >= 0; i -= 1) {
      let text
      try {
        const { start, end: stop } = chain.ranges[i]
        text = zstdDecompressSync(view.subarray(chain.at + start, chain.at + stop)).toString('utf8')
      } catch (error) {
        trace(`chat tail decode FAILED ${file}@${from}: ${errorMessage(error)}`)
        return null
      }
      const lines = text.split('\n')
      for (let j = lines.length - 1; j >= 0; j -= 1) {
        if (lines[j].trim() === '') continue
        const event = firstLineObj(lines[j])
        if (event === null) continue // 链条最前面一帧可能接半行，跳过
        const message = messageOf(event)
        if (!message) continue
        if (beforeSeq !== null && !(Number(message.seq) < beforeSeq)) continue
        events.push(event)
      }
      if (events.length >= needMessages + 1) return { events: events.reverse(), complete: false }
    }
    const nextEnd = from + chain.at
    if (nextEnd >= end) return null
    if (nextEnd === 0) return { events: events.reverse(), complete: true }
    end = nextEnd
  }
}

export const sessionCache = new Map()
// 单条超 4M 字符不缓存，总量超 8M 字符淘汰最旧，条数上限 4。
export const SESSION_CACHE_MAX_CHARS = 4_000_000
export const SESSION_CACHE_TOTAL_CHARS = 8_000_000
export const SESSION_CACHE_MAX_ENTRIES = 4

const prefixType = (line) => {
  if (!line.startsWith('{"type":"')) return null
  const end = line.indexOf('"', 9)
  return end > 0 ? line.slice(9, end) : null
}

/**
 * 行集合 → 事件数组。宽松口径先做 `{"type":"` 预筛（与旧实现同一快路径），再整批 JSON.parse 成数组
 * （一次 C++ JSON 解析代替上万次逐行 JSON.parse）；整批失败（半截尾行）回退逐行解析，严格口径直接抛错。
 */
function linesToEvents(text, types, strict) {
  const lines = []
  for (const line of text.split('\n')) {
    if (line.trim() === '') continue
    if (!strict && types) {
      const t = prefixType(line)
      if (t !== null && !types.has(t)) continue
    }
    lines.push(line)
  }
  try {
    const arr = JSON.parse(lines.length ? `[${lines.join(',')}]` : '[]')
    return types ? arr.filter((e) => types.has(e?.type)) : arr
  } catch (error) {
    if (strict) throw error
    const out = []
    for (const line of lines) {
      const event = firstLineObj(line)
      if (event !== null && (!types || types.has(event?.type))) out.push(event)
    }
    return out
  }
}

export function readSessionEvents(file, types = null) {
  const stamp = statSync(file).mtimeMs
  const cacheKey = types ? `${file}|${[...types].sort().join(',')}` : file
  const cached = sessionCache.get(cacheKey)
  if (cached && cached.stamp === stamp) return cached.events
  let events = null
  let chars = 0
  const core = nativeCore()
  if (core) {
    try {
      const text = core.readSessionLines(file, types ? [...types] : null)
      chars = text.length
      events = linesToEvents(text, types, false)
    } catch (error) {
      trace(`native readSessionLines failed, fallback JS: ${errorMessage(error)}`)
      events = null
    }
  }
  if (events === null) {
    const text = decodeSession(readFileSync(file))
    chars = text.length
    events = linesToEvents(text, types, false)
  }
  if (chars > SESSION_CACHE_MAX_CHARS) {
    sessionCache.delete(cacheKey)
    return events
  }
  sessionCache.set(cacheKey, { stamp, events, chars })
  let total = 0
  for (const entry of sessionCache.values()) total += entry.chars
  while (sessionCache.size > 1 && (sessionCache.size > SESSION_CACHE_MAX_ENTRIES || total > SESSION_CACHE_TOTAL_CHARS)) {
    const oldest = [...sessionCache.entries()].sort((a, b) => a[1].stamp - b[1].stamp)[0]
    if (!oldest) break
    sessionCache.delete(oldest[0])
    total -= oldest[1].chars
  }
  return events
}

/**
 * 严格读取：每一行非空行都必须是合法 JSON，任何损坏/半截行都抛错（原生 strict 抛错不回落宽松）。
 * 给 readLeadReceipts 用——只有完整、稳定的日志才能证明消息未入箱。
 */
export function readSessionEventsStrict(file, types = null) {
  const core = nativeCore()
  if (core) return linesToEvents(core.readSessionLinesStrict(file, types ? [...types] : null), types, true)
  return linesToEvents(decodeSession(readFileSync(file)), types, true)
}

export const RESULT_CACHE_MAX_ENTRIES = 8
export const recentCache = new Map()
export const coordinationCache = new Map()
export const CHAT_TAIL_MIN_BYTES = 4 * 1024 * 1024
export const CHAT_TAIL_MAX_BYTES = 8 * 1024 * 1024

/** 一次 statSync 拿到 mtime+size 印迹（会话文件一被追加，stamp 就变）。 */
export function stampOf(file) {
  const stat = statSync(file)
  return { stamp: `${stat.mtimeMs}:${stat.size}`, size: stat.size }
}

/** 命中即算「最近用过」（delete+set 重排插入序）；未命中返回 null。 */
export function cacheGet(cache, key) {
  if (!cache.has(key)) return null
  const value = cache.get(key)
  cache.delete(key)
  cache.set(key, value)
  return value
}

/** 写入并按插入序淘汰最旧；两张结果缓存共用这个上限（各 8 条）。 */
export function cachePut(cache, key, value) {
  cache.delete(key)
  cache.set(key, value)
  while (cache.size > RESULT_CACHE_MAX_ENTRIES) cache.delete(cache.keys().next().value)
}

/** 投影文件名有 `session-` 前缀与裸 uuid 两种并存写法：返回两个候选，避免静默丢标题。 */
export function projectionCandidates(sessionId) {
  const raw = String(sessionId ?? '').trim()
  if (!raw) return []
  const bare = raw.startsWith('session-') ? raw.slice('session-'.length) : raw
  return [`session-${bare}`, bare]
}

export const projectionCache = new Map()
export const PROJECTION_CACHE_MAX_ENTRIES = 512
const projFile = (name) => join(DSH_HOME, 'storages', 'session_projcache', 'sessions', `${name}.json`)

/** 版本无关只认形状：优先 `record.rows.*.val`（v7+），退回顶层同名字段（旧版）。 */
export function projectionValue(raw) {
  const record = raw?.record ?? raw ?? {}
  const rows = record?.rows && typeof record.rows === 'object' ? record.rows : {}
  const pick = (...candidates) => candidates.find((c) => typeof c === 'string' && c !== '') ?? ''
  const title = pick(rows?.title?.val, rows?.title, record?.title)
  const model = pick(
    rows?.modelSelection?.val?.pending?.model, rows?.modelSelection?.val?.lastUsed?.model,
    rows?.modelSelection?.val?.model, rows?.model?.val, rows?.model,
    rows?.costUsage?.val?.model, record?.model,
  )
  return { title: String(title), model: String(model) }
}

/** 宿主能力快照：只读、无副作用，缺什么服务如实列进 missing。 */
export function hostCapabilities() {
  const teams = TEAM_CTX?.agentTeams
  const agents = TEAM_CTX?.agents
  const probe = []
  if (!TEAM_CTX) probe.push('team-services')
  if (typeof teams?.isEnabled !== 'function') probe.push('agentTeams.isEnabled')
  if (typeof agents?.list !== 'function') probe.push('agents.list')
  return {
    services: { teamCtx: Boolean(TEAM_CTX), webServer: true, tools: true, systemPrompt: true },
    teams: {
      isEnabled: typeof teams?.isEnabled === 'function', tryMembership: typeof teams?.tryMembership === 'function',
      listMembers: typeof teams?.listMembers === 'function', createTask: typeof teams?.createTask === 'function',
    },
    agents: { list: typeof agents?.list === 'function' },
    missing: probe,
  }
}

export function readProjection(sessionId) {
  const candidates = projectionCandidates(sessionId)
  if (candidates.length === 0) return { title: '', model: '' }
  let file = ''
  let stamp = ''
  for (const name of candidates) {
    const candidate = projFile(name)
    try {
      const info = statSync(candidate)
      file = candidate
      stamp = `${info.mtimeMs}:${info.size}` // mtime 刻度约 6ms，必须带上 size
      break
    } catch { /* 试下一个命名 */ }
  }
  if (!file) return { title: '', model: '' }
  const cacheKey = candidates[1]
  const cached = projectionCache.get(cacheKey)
  if (cached && cached.stamp === stamp) return cached.value
  let value = { title: '', model: '' }
  try {
    value = projectionValue(JSON.parse(readFileSync(file, 'utf8')))
  } catch { /* 半写/损坏按空标题 */ }
  projectionCache.set(cacheKey, { stamp, value })
  if (projectionCache.size > PROJECTION_CACHE_MAX_ENTRIES) projectionCache.delete(projectionCache.keys().next().value)
  return value
}

export const catalogCache = new Map()

export function readSubagentName(rootId, childId) {
  const root = normalizeSessionId(rootId)
  const child = normalizeSessionId(childId)
  if (!root || !child) return ''
  for (const name of projectionCandidates(root)) {
    const file = projFile(name)
    try {
      const info = statSync(file)
      const stamp = `${info.mtimeMs}:${info.size}`
      const cached = catalogCache.get(root)
      if (cached && cached.stamp === stamp) return cached.names.get(child) ?? ''
      const rows = JSON.parse(readFileSync(file, 'utf8'))?.record?.rows ?? {}
      const names = new Map()
      for (let chunk = rows?.subagentCatalog?.val?.head; chunk; chunk = chunk.previous) {
        if (!Array.isArray(chunk.values)) break
        for (const row of chunk.values) {
          const id = normalizeSessionId(row?.childId)
          const name = row?.name || row?.label
          if (id && name && !names.has(id)) names.set(id, String(name))
        }
      }
      catalogCache.set(root, { stamp, names })
      if (catalogCache.size > 64) catalogCache.delete(catalogCache.keys().next().value)
      return names.get(child) ?? ''
    } catch { /* 试下一个命名 */ }
  }
  return ''
}

// side、rewind 和历史分支也会记录 parentSession，只有 subagent 继承团队归属。
export function teamParent(header) {
  return header?.origin === 'subagent' ? rootOf(header.parentSession) : null
}

export const memberCache = new Map()
export const MEMBER_TTL_MS = 5000
export const teamModeCache = new Map()

export function readTeamEnabled(rootId) {
  const root = normalizeSessionId(rootId)
  if (!root) return null
  for (const name of projectionCandidates(root)) {
    const file = projFile(name)
    try {
      const info = statSync(file)
      const stamp = `${info.mtimeMs}:${info.size}`
      const cached = teamModeCache.get(root)
      if (cached && cached.stamp === stamp) return cached.enabled
      const value = JSON.parse(readFileSync(file, 'utf8'))?.record?.rows?.agentTeam?.val?.enabled
      const enabled = typeof value === 'boolean' ? value : null
      teamModeCache.set(root, { stamp, enabled })
      if (teamModeCache.size > 128) teamModeCache.delete(teamModeCache.keys().next().value)
      return enabled
    } catch { /* 试下一个命名 */ }
  }
  return null
}

/** 团队开关：宿主服务优先（同步），退回投影，读不到算关闭。 */
export function teamModeEnabled(agent) {
  try {
    const value = TEAM_CTX?.agentTeams?.isEnabled?.(agent)
    if (typeof value === 'boolean') return { enabled: value, source: 'service' }
  } catch { /* 旧宿主无 isEnabled 或 agent 已失效 */ }
  const sessionId = normalizeSessionId(agent?.session?.id ?? agent?.sessionId ?? agent?.id ?? '')
  const flagged = sessionId ? readTeamEnabled(rootOf(sessionId) || sessionId) : null
  if (typeof flagged === 'boolean') return { enabled: flagged, source: 'projection' }
  return { enabled: false, source: 'unknown' }
}

export function memberOfAgent(agent) {
  const sessionId = rootOf(agent?.session?.id ?? agent?.sessionId ?? agent?.id ?? '')
  if (!sessionId) return null
  const tree = TEAM_CTX?.get?.('subagents') ?? agent?.ctx?.get?.('subagents')
  if (typeof tree?.rootOf === 'function') {
    try {
      const root = tree.rootOf(agent)
      const rootSessionId = rootOf(root?.id)
      if (!rootSessionId) return null
      const lead = root === agent
      const name = lead ? 'lead' : tree.namesOf?.(agent)?.self ?? readSubagentName(agent.session?.header?.parentSession, sessionId)
      return { role: lead ? 'lead' : 'teammate', name, rootSessionId, rootSession: root.session, source: 'subagents' }
    } catch {
      return null // 已离开运行树的实例不能凭旧日志或缓存重新取得项目身份
    }
  }
  let legacy
  try { legacy = TEAM_CTX?.agentTeams?.tryMembership?.(agent) } catch { return null }
  if (legacy?.role) {
    return {
      role: String(legacy.role), name: String(legacy.name ?? ''),
      rootSessionId: rootOf(legacy.root?.id) || sessionId, rootSession: legacy.root?.session, source: 'membership',
    }
  }
  const fresh = memberCache.get(sessionId)
  if (fresh && Date.now() - fresh.at < MEMBER_TTL_MS) return fresh.value
  const row = findSession(sessionId)
  if (!row) return null
  const parent = teamParent(row)
  const root = parent ? resolveRootSession(parent) : sessionId
  if (!root || (row.origin === 'subagent' && !parent)) return null
  const value = parent
    ? { role: 'teammate', name: readSubagentName(parent, sessionId), rootSessionId: root, source: 'disk' }
    : { role: 'lead', name: 'lead', rootSessionId: sessionId, source: 'disk' }
  memberCache.set(sessionId, { at: Date.now(), value })
  if (memberCache.size > 128) memberCache.delete(memberCache.keys().next().value)
  return value
}

/** 某个父会话名下、确实挂在它下面的子会话记录（替代已移除的 listMembers）。 */
export function memberRecordOf(rootSessionId, childSessionId, catalogName = undefined) {
  const child = rootOf(childSessionId)
  if (!child) return null
  const row = findSession(child)
  const root = rootOf(rootSessionId)
  if (!root || !row || teamParent(row) !== root) return null
  const agent = TEAM_CTX?.agents?.get?.(row.id)
  if (agent) {
    const member = memberOfAgent(agent)
    if (member?.role !== 'teammate' || member.rootSessionId !== root) return null
    return { id: child, name: member.name, role: member.role }
  }
  return { id: child, name: catalogName ?? readSubagentName(root, child), role: 'teammate' }
}

/** 目录里可能并存多代日志（v4/v3）：取最大分代那份，返回 { file, generation } 或 null。 */
export function sessionLogOf(dir) {
  let entries = []
  try { entries = readdirSync(dir) } catch { return null }
  let best = null
  for (const name of entries) {
    const hit = /^session(?:\.v(\d+))?\.jsonl(?:\.zstd)?$/.exec(name)
    if (!hit) continue
    const generation = hit[1] === undefined ? 1 : Number(hit[1])
    if (!best || generation > best.generation) best = { file: join(dir, name), generation }
  }
  return best
}

export const formatOf = (generation) => `v${generation}`

const rowFromHead = (workspace, dirName, log, head, stat) => ({
  id: String(head.id || dirName), workspace, cwd: String(head.cwd || ''),
  parentSession: head.parentSession ? String(head.parentSession) : null, origin: head.origin,
  preset: String(head.agentPreset || ''), createdAt: Number(head.createdAt) || 0,
  updatedAt: stat.mtimeMs, bytes: stat.size, format: formatOf(log.generation), file: log.file,
})

/** 会话元数据不读标题（listSessions 与 findSession 共用）；文件中途消失返回 null。 */
export function sessionRowOf(workspace, dirName, log) {
  try {
    return rowFromHead(workspace, dirName, log, readSessionHead(log.file), statSync(log.file))
  } catch (error) {
    trace(`session row FAILED ${log.file}: ${errorMessage(error)}`)
    return null
  }
}

export function listSessions() {
  const root = join(DSH_HOME, 'sessions')
  const core = nativeCore()
  if (core && typeof core.scanSessionFiles === 'function') {
    try {
      const out = core.scanSessionFiles(root).map((item) => {
        const line = item.line
        const head = parseFirstEvent(`${line}\n`)
        if (item.mtime) cacheHead(item.file, `${item.mtime}:${item.size}`, head)
        return rowFromHead(item.workspace, item.dir, { file: item.file, generation: item.generation }, head, { mtimeMs: item.mtime, size: item.size })
      })
      return out.sort((a, b) => b.updatedAt - a.updatedAt)
    } catch (error) {
      trace(`native scanSessionFiles failed, fallback JS: ${errorMessage(error)}`)
    }
  }
  const out = []
  let workspaces = []
  try {
    workspaces = readdirSync(root, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name)
  } catch {
    return out
  }
  for (const workspace of workspaces) {
    let entries = []
    try {
      entries = readdirSync(join(root, workspace), { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name)
    } catch {
      continue
    }
    for (const dirName of entries) {
      const log = sessionLogOf(join(root, workspace, dirName))
      if (!log) continue
      const row = sessionRowOf(workspace, dirName, log)
      if (row) out.push(row)
    }
  }
  return out.sort((a, b) => b.updatedAt - a.updatedAt)
}

/** 会话 id 在不同层可能带 `session-` 前缀，比较前统一去掉，避免因前缀差异串会话或漏匹配。 */
export function normalizeSessionId(value) {
  return String(value ?? '').trim().replace(/^session-/, '')
}

export function findSession(sessionId) {
  const target = normalizeSessionId(sessionId)
  if (target === '') return null
  // 快路径只拼安全字符：禁止客户端用 `..` 穿目录（怪 id 退回全扫，不报错）。
  if (/^[A-Za-z0-9_-]{1,128}$/.test(target)) {
    const root = join(DSH_HOME, 'sessions')
    let workspaces = []
    try {
      workspaces = readdirSync(root, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name)
    } catch { workspaces = [] }
    for (const workspace of workspaces) {
      for (const dirName of [target, `session-${target}`]) {
        const log = sessionLogOf(join(root, workspace, dirName))
        if (!log) continue
        const row = sessionRowOf(workspace, dirName, log)
        if (row && normalizeSessionId(row.id) === target) return row
      }
    }
  }
  return listSessions().find((session) => normalizeSessionId(session.id) === target) ?? null
}

/** 会话行：筛选、分页后才读取标题，避免扫描时解析不在当前页的投影。 */
export function sessionRow(usage) {
  return (session) => ({
    id: session.id, title: readProjection(session.id).title, cwd: session.cwd,
    parentSession: session.parentSession, preset: session.preset, createdAt: session.createdAt,
    updatedAt: session.updatedAt, bytes: session.bytes, format: session.format,
    usage: usage.perSession.get(session.id) ?? null,
  })
}

/** 会话模型名：按已知路径依次取第一个非空字符串，取不到读投影。 */
export function pickModel(agent) {
  const session = agent?.session ?? {}
  const rows = session?.rows ?? {}
  let current
  try { current = agent?.model?.current?.()?.model } catch { /* 继续用投影 */ }
  const candidates = [
    current, rows?.modelSelection?.val?.pending?.model, rows?.modelSelection?.val?.lastUsed?.model,
    rows?.costUsage?.val?.model, session?.model, session?.header?.model, agent?.model, session?.lastModel,
  ]
  for (const value of candidates) {
    if (typeof value === 'string' && value.trim()) return value.trim()
  }
  const id = session?.id ?? agent?.sessionId ?? agent?.id ?? ''
  return id ? readProjection(id).model : ''
}

/**
 * 「活着的会话」= registry 里所有存活 agent（不能用 membership 判活，否则误删非 Team 子智能体）。
 * 拿不到 id 返回 null（空集合含义是「没有活会话可全删」，与「未知」必须区分）。
 */
export function listLiveIds() {
  const ids = new Set()
  if (!TEAM_CTX) return null
  for (const agent of TEAM_CTX.agents.list() ?? []) {
    const id = normalizeSessionId(agent?.id ?? agent?.sessionId)
    if (id) ids.add(id)
  }
  return ids.size === 0 ? null : ids
}
