import { DSH_HOME, ZSTD_MAGIC, ZSTD_MAGIC_BYTES, HEAD_BYTES, TAIL_BYTES } from './constants.ts'
import { trace, errorMessage } from './util.ts'
import { messageOf, toMessages } from './coordination.ts'
import { rootOf, resolveRootSession } from './project.ts'
import { TEAM_CTX } from './rpc.ts'
import { nativeCore } from './native.ts'
import { closeSync, openSync, readFileSync, readdirSync, readSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { zstdDecompressSync } from 'node:zlib'

/**
 * 按 zstd 帧结构定位每一帧（与宿主 scanZstdFrames 同算法），不用 magic 搜索切帧：
 * 压缩块内部完全可能出现 28 B5 2F FD 字节序列，magic 搜索会把它误判成帧边界。
 * 帧结构 = magic + frameHeaderDescriptor + 变长帧头 + 若干 3 字节 blockHeader 数据块 + 可选 4 字节 checksum。
 * 尾部被追加写了半帧/损坏时返回已定位的完整帧 + torn 偏移，交给调用方按需处理。
 */
export function zstdFrameRanges(buffer) {
  const ranges = []
  let offset = 0
  while (buffer.length - offset >= 4) {
    const start = offset
    if (buffer.readUInt32LE(offset) !== ZSTD_MAGIC) return { ranges, torn: start }
    offset += 4
    if (offset >= buffer.length) return { ranges, torn: start }
    const descriptor = buffer.readUInt8(offset)
    offset += 1
    if ((descriptor & 24) !== 0) return { ranges, torn: start } // 保留位必须为 0
    const contentSizeFlag = descriptor >>> 6
    const singleSegment = (descriptor & 32) !== 0
    const checksum = (descriptor & 4) !== 0
    const dictionaryFlag = descriptor & 3
    const contentSizeBytes = contentSizeFlag === 0 ? (singleSegment ? 1 : 0) : 1 << contentSizeFlag
    const headerBytes = (singleSegment ? 0 : 1) + (dictionaryFlag === 3 ? 4 : dictionaryFlag) + contentSizeBytes
    if (buffer.length - offset < headerBytes) return { ranges, torn: start }
    offset += headerBytes
    for (;;) {
      if (buffer.length - offset < 3) return { ranges, torn: start }
      const blockHeader = buffer.readUIntLE(offset, 3)
      offset += 3
      const lastBlock = (blockHeader & 1) !== 0
      const blockType = (blockHeader >>> 1) & 3
      if (blockType === 3) return { ranges, torn: start } // 保留块类型
      const payloadBytes = blockType === 1 ? 1 : blockHeader >>> 3 // RLE 块只占 1 字节
      if (buffer.length - offset < payloadBytes) return { ranges, torn: start }
      offset += payloadBytes
      if (lastBlock) break
    }
    if (checksum) {
      if (buffer.length - offset < 4) return { ranges, torn: start }
      offset += 4
    }
    ranges.push({ start, end: offset })
  }
  // 循环只因「剩下的字节不够一个 magic」退出：剩余 1–3 字节是写了一半的帧头，必须报 torn，
  // 否则调用方会把「正在追加的文件」当成「已完整收尾的日志」。
  if (offset < buffer.length) return { ranges, torn: offset }
  return { ranges }
}

/**
 * 逐帧解压（宽松）：返回已解出的文本 + torn 偏移（undefined 表示整条都解开了）。
 * 头部/尾部只读一段的调用方用这个——那两处必然切在帧中间，属于正常现象。
 */
export function decodeSessionFrames(buffer) {
  const { ranges, torn } = zstdFrameRanges(buffer)
  const frames = []
  for (const { start, end } of ranges) {
    try {
      frames.push(zstdDecompressSync(buffer.subarray(start, end)))
    } catch (error) {
      // 帧边界合法但解不开＝内容损坏：按 torn 上报，不静默少一段。
      return { text: Buffer.concat(frames).toString('utf8'), torn: start, reason: errorMessage(error) }
    }
  }
  return { text: Buffer.concat(frames).toString('utf8'), torn }
}

/** 会话日志是多帧 zstd 串联：逐帧解压后拼成 UTF-8 文本。整条读的调用方用这个（严格）。 */
export function decodeSession(buffer) {
  const { text, torn, reason } = decodeSessionFrames(buffer)
  if (torn !== undefined) {
    throw new Error(`session 日志在字节 ${torn} 处断裂（已解出 ${text.length} 字符）${reason ? `：${reason}` : ''}`)
  }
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
      try {
        closeSync(fd)
      } catch {
        // 关不掉没有补救手段，进程退出会回收。
      }
    }
  }
}

/** 首事件（type==='session'）：头部切片必然落在帧中间，用宽松解码。 */
export function parseFirstEvent(text) {
  for (const line of text.split('\n')) {
    if (line.trim() === '') continue
    try {
      const parsed = JSON.parse(line)
      return parsed?.type === 'session' ? parsed : {}
    } catch {
      return {}
    }
  }
  return {}
}

// 首事件缓存：listSessions 每轮给 338 个会话各开一次文件读 64KB（实测 39ms/轮），
// 头部内容不会因追加而变，按 mtime:size 印迹命中即可。
export const headCache = new Map()
export const HEAD_CACHE_MAX_ENTRIES = 512

/** 只读文件头 64KB 解首帧：会话再大也不整文件读进来。 */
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
  const view = readWindow(file, 0, HEAD_BYTES)
  if (!view) return {}
  let head
  const first = zstdFrameRanges(view).ranges[0]
  if (first) {
    const text = decodeSessionFrames(view.subarray(first.start, first.end)).text
    // 首条完整记录通常独占首帧；跨帧或尚未写完时仍走原有窗口解码。
    head = text.trimStart().includes('\n') ? parseFirstEvent(text) : parseFirstEvent(decodeSessionFrames(view).text)
  } else {
    head = parseFirstEvent(decodeSessionFrames(view).text)
  }
  headCache.set(file, { stamp, head })
  if (headCache.size > HEAD_CACHE_MAX_ENTRIES) headCache.delete(headCache.keys().next().value)
  return head
}

/**
 * 子会话自身带的是 subagent/descriptor（subagent/catalog 记在父会话里）：
 * mode==='continuable' 说明宿主还能续跑它，回收必须放过。找不到返回 ''（未知）。
 */
export function readSubagentMode(file) {
  const view = readWindow(file, 0, HEAD_BYTES)
  if (!view) return ''
  for (const line of decodeSessionFrames(view).text.split('\n')) {
    if (line.trim() === '') continue
    let event
    try {
      event = JSON.parse(line)
    } catch {
      continue // 头部末行可能半截
    }
    const type = String(event?.type ?? '')
    if (type === 'subagent/descriptor' || type === 'subagent/catalog') return String(event?.data?.mode ?? '')
  }
  return ''
}

/**
 * 读文件尾部，返回最后一条事件（判断子会话是否「还在半路」）。
 * 多帧 zstd 只能从帧边界起解，尾部切片必然切在帧中间：从每个 magic 出现处试起，
 * 取第一条能一路解到文件末尾的链。尾部正在追加（半帧）时找不到合法链 → event=null，
 * 调用方按「未收尾」保守处理。
 */
export function readSessionTail(file, bytes = TAIL_BYTES) {
  let size = 0
  try {
    size = statSync(file).size
  } catch (error) {
    trace(`session tail stat FAILED ${file}: ${errorMessage(error)}`)
    return { event: null, size: 0 }
  }
  const view = readWindow(file, Math.max(0, size - bytes), bytes)
  if (!view) return { event: null, size }
  for (let at = view.indexOf(ZSTD_MAGIC_BYTES); at !== -1; at = view.indexOf(ZSTD_MAGIC_BYTES, at + 1)) {
    const { text, torn } = decodeSessionFrames(view.subarray(at))
    if (torn !== undefined) continue // 这条起点接不到文件末尾
    const lines = text.split('\n')
    for (let i = lines.length - 1; i >= 0; i -= 1) {
      if (lines[i].trim() === '') continue
      try {
        return { event: JSON.parse(lines[i]), size }
      } catch {
        return { event: null, size } // 末行是半截，按未收尾处理
      }
    }
    return { event: null, size }
  }
  return { event: null, size }
}

/** 从窗口里挑「覆盖字节最多」的那条帧链：窗口起点几乎必然切在帧中间，试错很便宜（起点不对第一次解析就退出）。 */
export function bestFrameChain(view) {
  let best = null
  let attempts = 0
  for (let at = view.indexOf(ZSTD_MAGIC_BYTES); at !== -1 && attempts < 64; at = view.indexOf(ZSTD_MAGIC_BYTES, at + 1)) {
    attempts += 1
    const { ranges, torn } = zstdFrameRanges(view.subarray(at))
    if (ranges.length === 0) continue
    const covered = ranges[ranges.length - 1].end
    if (!best || covered > best.covered) best = { at, ranges, covered, torn }
    if (torn === undefined) break // 帧链正好收在窗口末尾，不用再试
  }
  return best
}

/**
 * 从文件尾部往前解帧，攒够 needMessages 条消息就停（chat 首开专用）。
 * 一段窗口不够就继续往前扩（每段 maxBytes），最多扩到文件开头——
 * 所以一个文件只会解一遍，不存在「尾部解一遍、不够再整份解一遍」的双倍开销。
 * 返回 { events, complete }：events 按时间正序；complete 表示已解到文件开头，与全量解码等价。
 * beforeSeq 给「往更早翻页」用：seq >= beforeSeq 的消息（比游标新的）跳过且不计数，
 * 攒够就停，不会为了一个很老的游标把整份日志解一遍。
 * 读不动、帧解不开、尾部正在被追加（半帧）都返回 null，让调用方回落全量路径。
 */
export function decodeSessionTail(file, needMessages, size, { maxBytes = CHAT_TAIL_MAX_BYTES, beforeSeq = null } = {}) {
  const events = [] // 倒序攒，出口再翻正
  let end = size
  let first = true
  for (;;) {
    const from = Math.max(0, end - maxBytes)
    const view = readWindow(file, from, end - from)
    if (!view) return null
    const chain = bestFrameChain(view)
    if (!chain) return null
    if (first && chain.torn !== undefined) {
      // 末尾有半帧＝宿主正在追加：按规格回落全量路径，不拿半截结果冒充完整。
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
        // 帧边界合法却解不开＝这段窗口不可信：整段作废，别拿半截结果冒充完整。
        trace(`chat tail decode FAILED ${file}@${from}: ${errorMessage(error)}`)
        return null
      }
      const lines = text.split('\n')
      for (let j = lines.length - 1; j >= 0; j -= 1) {
        if (lines[j].trim() === '') continue
        let event
        try {
          event = JSON.parse(lines[j])
        } catch {
          continue // 链条最前面那一帧可能接着上一帧的半行，按现有口径跳过
        }
        // 与 toMessages 同一口径，攒够的条数才算数。
        const message = messageOf(event)
        if (!message) continue
        // 游标：只要 seq 严格小于 before 的消息。
        if (beforeSeq !== null && !(Number(message.seq) < beforeSeq)) continue
        events.push(event)
      }
      // 一帧最多一条消息（实测最大会话 11,708 帧无一例外），+1 是给「一帧多条」留的余量。
      if (events.length >= needMessages + 1) return { events: events.reverse(), complete: false }
    }
    const nextEnd = from + chain.at
    if (nextEnd >= end) return null // 没往前推进：防御死循环
    if (nextEnd === 0) return { events: events.reverse(), complete: true }
    end = nextEnd
  }
}

export const sessionCache = new Map()
// 缓存的是整份事件数组，大会话解压后上百 MB（实测最大会话解出 70 MB 文本）：
// 单条超 4M 字符直接不缓存，总量超 8M 字符淘汰最旧，条数上限沿用 4（一次请求最多同时要三条会话）。
export const SESSION_CACHE_MAX_CHARS = 4_000_000
export const SESSION_CACHE_TOTAL_CHARS = 8_000_000
export const SESSION_CACHE_MAX_ENTRIES = 4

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
      // 原生核心：一次调用完成 zstd 多帧解压 + 行扫描 + 白名单预筛，只返回命中行的原始 JSON 文本。
      const text = core.readSessionLines(file, types ? [...types] : null)
      chars = text.length
      events = []
      for (const line of text.split('\n')) {
        if (line.trim() === '') continue
        try {
          const event = JSON.parse(line)
          if (types && !types.has(event?.type)) continue
          events.push(event)
        } catch {
          // 半截行只可能出现在尾部追加，跳过即可。
        }
      }
    } catch (error) {
      trace(`native readSessionLines failed, fallback JS: ${errorMessage(error)}`)
      events = null
    }
  }
  if (events === null) {
    const text = decodeSession(readFileSync(file))
    chars = text.length
    events = []
    for (const line of text.split('\n')) {
      if (line.trim() === '') continue
      let type = null
      if (types) {
        // 事件对象的 type 是首个字段（实测全部事件如此）；只有不是这种形状的行才回退整行解析。
        if (line.startsWith('{"type":"')) {
          const end = line.indexOf('"', 9)
          if (end > 0) type = line.slice(9, end)
        }
        if (type !== null && !types.has(type)) continue
      }
      try {
        const event = JSON.parse(line)
        if (types && type === null && !types.has(event?.type)) continue
        events.push(event)
      } catch {
        // 半截行只可能出现在尾部追加，跳过即可。
      }
    }
  }
  if (chars > SESSION_CACHE_MAX_CHARS) {
    sessionCache.delete(cacheKey) // 这次变大到不该缓存了，别留着上次那份旧数组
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
 * 严格读取：每一行非空行都必须是合法 JSON，任何损坏/半截行都抛错。
 * 给 readLeadReceipts 用——只有完整、稳定的日志才能证明消息未入箱（旧实现靠 JSON.parse 抛错→null）。
 */
export function readSessionEventsStrict(file, types = null) {
  const core = nativeCore()
  if (core) {
    const text = core.readSessionLinesStrict(file, types ? [...types] : null)
    const events = []
    for (const line of text.split('\n')) {
      if (line.trim() === '') continue
      const event = JSON.parse(line)
      if (types && !types.has(event?.type)) continue
      events.push(event)
    }
    return events
  }
  const events = decodeSession(readFileSync(file)).split('\n').filter((line) => line.trim()).map((line) => JSON.parse(line))
  return types ? events.filter((event) => types.has(event?.type)) : events
}

// 结果级缓存：只留「已经算好的出口结果」，不再留事件数组。
// 大会话（最大 21.8 MB、解出 70.9M 字符）超出 SESSION_CACHE_MAX_CHARS 就永远进不了 sessionCache，
// 于是每次 chat/tasks 都要整份重解一遍（实测 577 / 617 ms）。这两张表把这笔重复开销摊平成一次。
// key = `${id}:${mtimeMs}:${size}`：文件一被追加 stamp 必变，旧条目自然不再命中。
export const RESULT_CACHE_MAX_ENTRIES = 8
export const recentCache = new Map()
export const coordinationCache = new Map()

// 大文件 chat 首开走尾部解码：只回读最后一段帧，攒够条数就停。
// 4 MB 以下整解也就几十毫秒，没必要折腾；8 MB 是回读上限。
// 实测最大会话（21.8 MB）取最后 500 条消息只需回读到 4.1 MB，所以 8 MB 够用。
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

/**
 * projcache 的文件名有两种并存写法：带 `session-` 前缀 与 裸 uuid（实测 84 / 80），入参两种形态都出现过。
 * 所以返回**两个候选**而不是归一成一个——只补前缀会让裸 uuid 命名的会话读不到标题（静默空标题）。
 */
export function projectionCandidates(sessionId) {
  const raw = String(sessionId ?? '').trim()
  if (!raw) return []
  const bare = raw.startsWith('session-') ? raw.slice('session-'.length) : raw
  return [`session-${bare}`, bare]
}

export const projectionCache = new Map()
// 本机实测会话数 338：上限 96 时每轮 listSessions 都会抖动（首轮 665ms → 热 308ms），调到 512 后整表常驻。
export const PROJECTION_CACHE_MAX_ENTRIES = 512

/**
 * 标题与模型名同出一份 projcache 投影（模型名不在 rows.model 上，在 modelSelection / costUsage 里），
 * 一次读盘一次解析；按 mtime 判新旧，重复轮询（live 每 4s）不再重复解析几 MB JSON。
 */
/**
 * 投影结构从 v1 一路改到 v7，字段还可能继续变（rc.5 起按版本号演进）。
 * 这里只认两件事：先试 `record.rows.*.val`（v7+），再退回顶层同名字段（旧版），
 * 版本号本身不参与判断——只认形状，未来加版本也不会读不到标题。
 */
export function projectionValue(raw) {
  const record = raw?.record ?? raw ?? {}
  const rows = record?.rows && typeof record.rows === 'object' ? record.rows : {}
  const pick = (...candidates) => {
    for (const candidate of candidates) {
      if (typeof candidate === 'string' && candidate !== '') return candidate
    }
    return ''
  }
  const title = pick(rows?.title?.val, rows?.title, record?.title)
  const model = pick(
    rows?.modelSelection?.val?.pending?.model,
    rows?.modelSelection?.val?.lastUsed?.model,
    rows?.modelSelection?.val?.model,
    rows?.model?.val,
    rows?.model,
    rows?.costUsage?.val?.model,
    record?.model,
  )
  return { title: String(title), model: String(model) }
}

/**
 * 宿主能力快照：rc 版本之间服务会改名/删方法，插件不能等崩了才发现。
 * 只读、无副作用；启动时打一行日志，也经 setup 端点暴露给面板。
 */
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
      isEnabled: typeof teams?.isEnabled === 'function',
      tryMembership: typeof teams?.tryMembership === 'function',
      listMembers: typeof teams?.listMembers === 'function',
      createTask: typeof teams?.createTask === 'function',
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
    const candidate = join(DSH_HOME, 'storages', 'session_projcache', 'sessions', `${name}.json`)
    try {
      const info = statSync(candidate)
      file = candidate
      // Windows 的文件时间刻度实测约 6ms，同一刻度内改写标题 mtimeMs 不变，
      // 只比 mtime 会把新标题永久吞掉，所以 stamp 必须带上 size。
      stamp = `${info.mtimeMs}:${info.size}`
      break
    } catch {
      // 这个命名不存在，试下一个
    }
  }
  if (!file) return { title: '', model: '' } // 投影还没生成
  const cacheKey = candidates[1] // 裸 uuid 作缓存键，两种入参命中同一条
  const cached = projectionCache.get(cacheKey)
  if (cached && cached.stamp === stamp) return cached.value
  let value = { title: '', model: '' }
  try {
    // 版本无关：只认形状（rows.*.val 优先，旧版顶层字段兜底）
    value = projectionValue(JSON.parse(readFileSync(file, 'utf8')))
  } catch {
    // 半写/损坏：按「无标题无模型」返回，UI 会显示为空。
  }
  projectionCache.set(cacheKey, { stamp, value })
  // 用「删最旧一条」而不是 clear()：会话数与上限接近时，clear() 会在每次新增 key 时
  // 把整个缓存清空再全量重解析（实测 64 个 projcache 重解析 185ms），退化成每次都冷启动。
  if (projectionCache.size > PROJECTION_CACHE_MAX_ENTRIES) projectionCache.delete(projectionCache.keys().next().value)
  return value
}

// RC2 名册的 name 是可寻址成员名，label 是任务描述。旧名册只有 label。
export const catalogCache = new Map()

export function readSubagentName(rootId, childId) {
  const root = normalizeSessionId(rootId)
  const child = normalizeSessionId(childId)
  if (!root || !child) return ''
  for (const name of projectionCandidates(root)) {
    const file = join(DSH_HOME, 'storages', 'session_projcache', 'sessions', `${name}.json`)
    let stamp = ''
    try {
      const info = statSync(file)
      stamp = `${info.mtimeMs}:${info.size}`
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
    } catch {
      // 这个命名不存在，试下一个
    }
  }
  return ''
}

// side、rewind 和历史分支也会记录 parentSession，只有 subagent 继承团队归属。
export function teamParent(header) {
  return header?.origin === 'subagent' ? rootOf(header.parentSession) : null
}

export const memberCache = new Map()
export const MEMBER_TTL_MS = 5000

// 团队协作开关读投影里的 agentTeam 行；只有开关被显式写过才有布尔值。
export const teamModeCache = new Map()

export function readTeamEnabled(rootId) {
  const root = normalizeSessionId(rootId)
  if (!root) return null
  for (const name of projectionCandidates(root)) {
    const file = join(DSH_HOME, 'storages', 'session_projcache', 'sessions', `${name}.json`)
    try {
      const info = statSync(file)
      const stamp = `${info.mtimeMs}:${info.size}`
      const cached = teamModeCache.get(root)
      if (cached && cached.stamp === stamp) return cached.enabled
      const rows = JSON.parse(readFileSync(file, 'utf8'))?.record?.rows ?? {}
      const value = rows?.agentTeam?.val?.enabled
      const enabled = typeof value === 'boolean' ? value : null
      teamModeCache.set(root, { stamp, enabled })
      if (teamModeCache.size > 128) teamModeCache.delete(teamModeCache.keys().next().value)
      return enabled
    } catch {
      // 这个命名不存在，试下一个
    }
  }
  return null
}

/**
 * 团队协作开关的真实取值：宿主服务优先（同步），退回投影，两边都读不到就算关闭。
 * 读不到时按关闭处理——宁可少强制，也不要凭猜测要求模型必须派活。
 */
export function teamModeEnabled(agent) {
  try {
    const value = TEAM_CTX?.agentTeams?.isEnabled?.(agent)
    if (typeof value === 'boolean') return { enabled: value, source: 'service' }
  } catch {
    // 旧宿主没有 isEnabled，或传进来的不是活 agent
  }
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
      // 已离开运行树的实例不能凭旧日志或缓存重新取得项目身份。
      return null
    }
  }
  let legacy
  try {
    legacy = TEAM_CTX?.agentTeams?.tryMembership?.(agent)
  } catch {
    return null
  }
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

/**
 * 一个会话目录里可能同时躺着多代日志（真实磁盘：59 个只有 v4、22 个只有 v3、9 个并存），
 * 事件结构完全同构，取**最大分代**那份 —— 只认 v4 会漏掉 22 个会话（68 → 90）。
 * 返回 { file, generation }；目录里没有任何日志返回 null。
 */
export function sessionLogOf(dir) {
  let entries = []
  try {
    entries = readdirSync(dir)
  } catch {
    return null
  }
  let best = null
  for (const name of entries) {
    const hit = /^session(?:\.v(\d+))?\.jsonl(?:\.zstd)?$/.exec(name)
    if (!hit) continue
    const generation = hit[1] === undefined ? 1 : Number(hit[1])
    if (!best || generation > best.generation) best = { file: join(dir, name), generation }
  }
  return best
}

/** 分代标签（`v4` / `v3`）：前端要能看出这条是第几代日志。 */
export const formatOf = (generation) => `v${generation}`

/** 会话元数据不读标题（listSessions 与 findSession 共用）；文件中途消失返回 null。 */
export function sessionRowOf(workspace, dirName, log) {
  const file = log.file
  try {
    const stat = statSync(file)
    const head = readSessionHead(file)
    const id = String(head.id || dirName)
    return {
      id,
      workspace,
      cwd: String(head.cwd || ''),
      parentSession: head.parentSession ? String(head.parentSession) : null,
      origin: head.origin,
      preset: String(head.agentPreset || ''),
      createdAt: Number(head.createdAt) || 0,
      updatedAt: stat.mtimeMs,
      bytes: stat.size,
      format: formatOf(log.generation),
      file,
    }
  } catch (error) {
    trace(`session row FAILED ${file}: ${errorMessage(error)}`)
    return null
  }
}

export function listSessions() {
  const root = join(DSH_HOME, 'sessions')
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
  // 快路径只拼安全字符：id 直接进路径，禁止客户端用 `..` 之类穿出去（怪 id 退回全扫，不报错）。
  if (/^[A-Za-z0-9_-]{1,128}$/.test(target)) {
    const root = join(DSH_HOME, 'sessions')
    let workspaces = []
    try {
      workspaces = readdirSync(root, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name)
    } catch {
      workspaces = []
    }
    // 目录名就是 id（带或不带 `session-` 前缀），每工作区两次 stat 就命中，
    // 不用整盘 listSessions，避免为一次定位读取所有会话头部。
    for (const workspace of workspaces) {
      for (const dirName of [target, `session-${target}`]) {
        const log = sessionLogOf(join(root, workspace, dirName))
        if (!log) continue
        const row = sessionRowOf(workspace, dirName, log)
        // 目录名和首事件里的 id 都要对得上，否则宁可全扫也不串会话。
        if (row && normalizeSessionId(row.id) === target) return row
      }
    }
  }
  // 只回放扫描到的文件，不接受客户端传路径。
  return listSessions().find((session) => normalizeSessionId(session.id) === target) ?? null
}

/** 会话行：筛选、分页后才读取标题，避免扫描时解析不在当前页的投影。 */
export function sessionRow(usage) {
  return (session) => ({
    id: session.id,
    title: readProjection(session.id).title,
    cwd: session.cwd,
    parentSession: session.parentSession,
    preset: session.preset,
    createdAt: session.createdAt,
    updatedAt: session.updatedAt,
    bytes: session.bytes,
    format: session.format,
    usage: usage.perSession.get(session.id) ?? null,
  })
}

/** 会话模型名：dsh 在不同层可能暴露 model，按已知路径依次取第一个非空字符串。 */
export function pickModel(agent) {
  const session = agent?.session ?? {}
  const rows = session?.rows ?? {}
  let current
  try {
    current = agent?.model?.current?.()?.model
  } catch {
    // Agent 可能在轮询时已离开，继续使用投影。
  }
  const candidates = [
    current,
    rows?.modelSelection?.val?.pending?.model,
    rows?.modelSelection?.val?.lastUsed?.model,
    rows?.costUsage?.val?.model,
    session?.model,
    session?.header?.model,
    agent?.model,
    session?.lastModel,
  ]
  for (const value of candidates) {
    if (typeof value === 'string' && value.trim()) return value.trim()
  }
  const id = session?.id ?? agent?.sessionId ?? agent?.id ?? ''
  return id ? readProjection(id).model : ''
}

/**
 * 「活着的会话」= registry 里所有存活 agent（agents.list 的语义就是 All live agents）。
 * 不能用 agentTeams.membership() 判活：它对非 Team 子智能体返回 undefined，
 * 会把正在跑的 subagent 误判成「已结束」，随后的 sweep 就会删掉活会话的日志。
 * 返回的 id 一律去掉 `session-` 前缀，与磁盘上的目录名同形。
 * 拿不到 id 时返回 null（而不是空集合）：空集合的含义是「没有活会话，可以全删」，
 * 宿主改了 Agent 形状时不能退化成这个语义，调用方见 null 直接跳过本轮回收。
 */
export function listLiveIds() {
  const ids = new Set()
  if (!TEAM_CTX) return null
  const agents = TEAM_CTX.agents.list() ?? []
  for (const agent of agents) {
    const id = normalizeSessionId(agent?.id ?? agent?.sessionId)
    if (id) ids.add(id)
  }
  // 一条 id 都拿不到就按「未知」处理：空集合会被读成「没有活会话，可以全删」。
  // 宿主换 Agent 形状、registry 暂时为空都落在这里，宁可不回收也不误删。
  return ids.size === 0 ? null : ids
}

