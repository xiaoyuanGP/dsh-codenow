import { DSH_HOME, TRASH_ROOT, SWEEP_RETENTION_MS } from './constants.ts'
import { trace, fail, errorMessage, dayStamp, dayStartOf } from './util.ts'
import { roleLabelOf } from './roles.ts'
import { readSessionHead, readSubagentMode, readSessionTail, sessionCache, recentCache, coordinationCache, readProjection, teamParent, memberOfAgent, sessionLogOf, normalizeSessionId, pickModel, listLiveIds } from './session.ts'
import { TEAM_CTX } from './rpc.ts'
import { mkdirSync, readdirSync, renameSync, rmSync, statSync } from 'node:fs'
import { dirname, join } from 'node:path'

export const SWEEP_INTERVAL_MS = 3 * 60 * 1000
export const SWEEP_GRACE_MS = 10 * 60 * 1000
// 首次 sweep 等 10 分钟：插件刚加载时会话可能正被宿主接续，早扫没有收益只有风险。
export const FIRST_SWEEP_DELAY_MS = 10 * 60 * 1000

/** 「推测停摆」的静默窗口：全局没有活跃成员、任务又超过这么久没动，才敢这么标。 */
export const STALL_MS = 10 * 60 * 1000

/**
 * 搬目录时能靠「下一轮」解决的错误码：宿主可能正开着会话文件，锁一松开就好了。
 * 不在这个集合里的一律当失败记录，免得把真问题说成「稍后重试」。
 */
export const RETRYABLE_SWEEP_CODES = new Set(['EBUSY', 'EPERM', 'EACCES', 'ENOTEMPTY'])
// 只有 turn/end 能证明「这一轮真结束了」。session/end-seed 名字像收尾，实际是生命周期**起点**：
// 宿主在建会话、继承和恢复会话时都会写它（事件定义里带 inherited?: true），本机 90 个会话中有 28 个
// 出现在日志中段、还有会话出现过 2 次 —— 它不能证明任务完成，所以不在白名单里。
// 其它一切（end-seed、approval/policy、session/title、model/selection、job/registered、tool/call…）都不算证据。
export const SETTLED_TAIL_TYPES = new Set(['turn/end'])

/**
 * 子会话尾巴「已收尾」：只认明确证据。
 * 反过来（白名单外一律算未收尾、读不出事件也算未收尾）是刻意的 —— 判错的代价是
 * 一个还能续跑的会话被搬进隔离区，宁可少回收，不可多回收。
 */
export function tailSettled(file) {
  const { event } = readSessionTail(file)
  if (event === null) return false
  return SETTLED_TAIL_TYPES.has(String(event?.type ?? ''))
}

/** 全盘扫出派生子会话（只读首帧/尾部 + stat）：sweep 与自检共用这一份扫描。 */
export function scanChildSessions() {
  const out = []
  const root = join(DSH_HOME, 'sessions')
  let workspaces = []
  try {
    workspaces = readdirSync(root, { withFileTypes: true }).filter((entry) => entry.isDirectory())
  } catch {
    return out // 还没有 sessions 目录
  }
  // 先收齐所有会话目录名（含 v3 老目录）：判「父会话目录还在不在」只看目录，不用读文件。
  const dirNames = new Set()
  const listings = new Map()
  let complete = true
  for (const workspace of workspaces) {
    let entries = []
    try {
      entries = readdirSync(join(root, workspace.name), { withFileTypes: true }).filter((entry) => entry.isDirectory())
    } catch {
      complete = false // 这个工作区读不动：父会话可能在里面，下面按「父位置未知」保守处理
      continue
    }
    listings.set(workspace.name, entries)
    for (const entry of entries) dirNames.add(entry.name)
  }
  for (const [workspace, entries] of listings) {
    for (const entry of entries) {
      const dir = join(root, workspace, entry.name)
      const log = sessionLogOf(dir)
      if (!log) continue
      const file = log.file
      const head = readSessionHead(file) // 内部已吞异常，解不出就是 {}
      if (!teamParent(head)) continue
      let stat
      try {
        stat = statSync(file)
      } catch {
        continue
      }
      const id = normalizeSessionId(head.id || entry.name)
      if (!id) continue
      const parent = normalizeSessionId(head.parentSession)
      const parentAlive = parent !== '' && (dirNames.has(parent) || dirNames.has(`session-${parent}`))
      out.push({
        id,
        dir,
        workspace,
        bytes: stat.size,
        updatedAt: stat.mtimeMs,
        parent,
        // 父目录状态：true=还在（别动）；false=确实不在；null=有工作区读不动、位置未知（也别动）
        parentDirExists: parentAlive ? true : complete ? false : null,
        // 原始 mode（''=读不到）：判定放行只认 one-shot，认不出来一律不放行。
        mode: readSubagentMode(file),
        tailSettled: tailSettled(file),
      })
    }
  }
  return out
}

/**
 * 纯函数：从派生子会话里挑出「可以进隔离区」的，只产出候选列表，不动任何文件。
 * rows 默认取真实扫描结果（自检也只用真实行，不造合成数据）。
 * 判据全部只用磁盘上读得到的证据，不依赖 registry（19 个会话就是这么被删掉的），
 * 且一律「默认拒绝」——认不出来就不动：
 *   1) 不在活会话集合里；2) 安静超过宽限期；
 *   3) mode 明确是 one-shot（continuable 或读不到 mode 都不动）；
 *   4) 父会话目录已不在磁盘；5) 尾巴已收尾（只认 turn/end；end-seed 是生命周期起点，不算收尾）。
 * 两侧都过 normalizeSessionId：registry 给的是 `session-<uuid>`，磁盘目录名是裸 uuid。
 */
export function planSweep(liveIds, now = Date.now(), rows = scanChildSessions()) {
  const live = new Set()
  for (const id of liveIds ?? []) {
    const norm = normalizeSessionId(id)
    if (norm) live.add(norm)
  }
  const candidates = []
  const excludedBy = { live: 0, grace: 0, parentAlive: 0, parentUnknown: 0, continuable: 0, modeUnknown: 0, tailUnsettled: 0 }
  for (const row of rows) {
    if (live.has(row.id)) {
      excludedBy.live += 1
      continue
    }
    if (now - row.updatedAt < SWEEP_GRACE_MS) {
      excludedBy.grace += 1
      continue
    }
    if (row.mode !== 'one-shot') {
      // continuable＝宿主还能续跑；'' 等未知值同样不动（认不出来的证据不算证据）。
      if (row.mode === 'continuable') excludedBy.continuable += 1
      else excludedBy.modeUnknown += 1
      continue
    }
    if (row.parentDirExists === true) {
      excludedBy.parentAlive += 1
      continue
    }
    if (row.parentDirExists !== false) {
      excludedBy.parentUnknown += 1
      continue
    }
    if (!row.tailSettled) {
      excludedBy.tailUnsettled += 1
      continue
    }
    candidates.push({ ...row, reason: 'finished' })
  }
  return { candidates, scanned: rows.length, live: live.size, excludedBy }
}

/**
 * 只负责搬：把候选目录 rename 进隔离区，失败只留痕、绝不回退成删除
 * （rename 失败＝多半被占用/跨卷，就地留着至少还能续跑）。
 */
export function applySweep(plan, now = Date.now()) {
  let moved = 0
  const stamp = dayStamp(now)
  for (const candidate of plan?.candidates ?? []) {
    const target = join(TRASH_ROOT, stamp, String(candidate.workspace ?? '_'), candidate.id)
    try {
      mkdirSync(dirname(target), { recursive: true })
      renameSync(candidate.dir, target)
      moved += 1
      trace(`sweep moved ${candidate.id} ${candidate.bytes}B ${candidate.dir} -> ${target}`)
    } catch (error) {
      const code = String(error?.code ?? '')
      if (RETRYABLE_SWEEP_CODES.has(code)) {
        // 宿主可能正开着这些文件。搬不动不算失败：下一个 180 秒周期会自动重试。
        trace(`sweep defer ${candidate.id} ${code}（下一轮重试）`)
      } else {
        trace(`sweep move FAILED ${candidate.id} ${candidate.dir} -> ${target}: ${errorMessage(error)}`)
      }
    }
  }
  if (moved > 0) {
    // 搬走的会话不能从任何一层缓存里复活。
    sessionCache.clear()
    recentCache.clear()
    coordinationCache.clear()
  }
  return { moved, scanned: plan?.scanned ?? 0, live: plan?.live ?? 0 }
}

/** 目录体积（只用于日志里报回收了多少字节）。 */
export function dirBytes(dir) {
  let total = 0
  let entries = []
  try {
    entries = readdirSync(dir, { withFileTypes: true })
  } catch {
    return 0
  }
  for (const entry of entries) {
    const child = join(dir, entry.name)
    if (entry.isDirectory()) total += dirBytes(child)
    else if (entry.isFile()) {
      try {
        total += statSync(child).size
      } catch {
        // 文件刚被删掉，算 0 就行
      }
    }
  }
  return total
}

/**
 * 清隔离区：整个插件里**唯一**真正删除磁盘内容的地方。
 * 只清 `codenow-trash/<yyyymmdd>/...` 下满 30 天的子会话目录，每条都留痕。
 * 到期时刻从桶日的**结束**（次日 0 点）起算：目录是当天某时刻搬进来的，
 * 从当天 0 点起算会让实际保留期短到 29 天 1 分钟，凑不满「≥30×24 小时」。
 * 空的日期/工作区目录不删（rmSync 只此一处，不为了清理空壳再引一个删除 API）。
 */
export function purgeTrash(now = Date.now()) {
  let purged = 0
  let bytes = 0
  let dates = []
  try {
    dates = readdirSync(TRASH_ROOT, { withFileTypes: true })
  } catch {
    return { purged, bytes } // 隔离区还没建，正常
  }
  for (const dateDir of dates) {
    if (!dateDir.isDirectory()) continue
    const dayStart = dayStartOf(dateDir.name)
    if (dayStart === null || now - (dayStart + 86400000) < SWEEP_RETENTION_MS) continue
    let workspaces = []
    try {
      workspaces = readdirSync(join(TRASH_ROOT, dateDir.name), { withFileTypes: true })
    } catch (error) {
      trace(`trash purge list FAILED ${dateDir.name}: ${errorMessage(error)}`)
      continue
    }
    for (const workspace of workspaces) {
      if (!workspace.isDirectory()) continue
      let items = []
      try {
        items = readdirSync(join(TRASH_ROOT, dateDir.name, workspace.name), { withFileTypes: true })
      } catch (error) {
        trace(`trash purge list FAILED ${dateDir.name}/${workspace.name}: ${errorMessage(error)}`)
        continue
      }
      for (const item of items) {
        if (!item.isDirectory()) continue
        const dir = join(TRASH_ROOT, dateDir.name, workspace.name, item.name)
        const size = dirBytes(dir)
        try {
          rmSync(dir, { recursive: true, force: true })
          purged += 1
          bytes += size
          trace(`trash purge ${item.name} ${size}`)
        } catch (error) {
          trace(`trash purge FAILED ${item.name}: ${errorMessage(error)}`)
        }
      }
    }
  }
  if (purged > 0) {
    // 隔离区里的副本刚被真删掉：结果缓存里若还留着它们的出口数据，等于让已删内容继续可见。
    recentCache.clear()
    coordinationCache.clear()
    trace(`trash purged=${purged} bytes=${bytes}`)
  }
  return { purged, bytes }
}

/** 定时任务入口：活会话以 registry 为准（含非 Team 子智能体），其余交给 planSweep 判定。 */
export function sweepFinishedChildren() {
  if (!TEAM_CTX) return { moved: 0, scanned: 0, live: -1 }
  const liveIds = listLiveIds()
  if (!liveIds) {
    trace('sweep SKIPPED: agents.list() 拿不到会话 id，本轮一个目录都不动')
    return { moved: 0, scanned: 0, live: -1 }
  }
  const result = applySweep(planSweep(liveIds))
  // 只有真搬了东西才记一行，否则每 3 分钟一条纯噪声。
  if (result.moved > 0) trace(`sweep moved=${result.moved} scanned=${result.scanned} live=${result.live}`)
  const trashed = purgeTrash()
  return { ...result, purged: trashed.purged }
}

/** 纯函数：从全量名单里挑出属于某个会话的成员（自身 + 团队 + 父链）。sessionId 为空时返回空，绝不回退全量。 */
export function pickTeamRows(roster, sessionId) {
  if (!sessionId) return []
  const mine = normalizeSessionId(sessionId)
  if (!mine) return []
  // 从子会话打开时，以它所属团队的 root 为锚点，才能看到同一团队的全部成员。
  const self = roster.find((row) => normalizeSessionId(row.id) === mine)
  const anchor = self ? normalizeSessionId(self.root ?? self.id) : mine
  const keep = new Set()
  for (const row of roster) if (row.root && normalizeSessionId(row.root) === anchor) keep.add(row.id)
  // 向上补父链：从子会话打开时也能看到主智能体。
  for (let changed = true; changed; ) {
    changed = false
    for (const row of roster) {
      if (keep.has(row.id) && row.parent && !keep.has(row.parent)) {
        keep.add(row.parent)
        changed = true
      }
    }
  }
  return roster.filter((row) => keep.has(row.id))
}

export function livePayload(sessionId) {
  if (!TEAM_CTX) return fail('team-unavailable', 'agentTeams 服务尚未就绪')
  const unresolved = []
  const all = (TEAM_CTX.agents.list() ?? [])
  const roster = all
    .map((agent) => {
      const id = agent?.session?.id ?? agent?.sessionId ?? agent?.id ?? null
      const title = agent?.title ?? agent?.session?.title ?? (id ? readProjection(id).title : '') ?? null
      const member = memberOfAgent(agent)
      const memberName = member?.name ?? ''
      const memberRoot = member?.rootSessionId ?? ''
      const memberRole = member?.role ?? ''
      const label = roleLabelOf(memberName) || roleLabelOf(title) || null
      if (!memberName) unresolved.push({ id, title: title || null })
      return {
        id,
        title: title || null,
        name: memberName || null,
        label,
        model: pickModel(agent),
        parent: memberRole === 'teammate' ? agent?.session?.header?.parentSession ?? null : null,
        root: memberRoot || null,
        role: memberRole || null,
      }
    })
    // 只保留真正在某个活跃 Team 里的 agent；registry 里其余的是历史遗留的孤儿会话。
    .filter((row) => row.id && row.role)
  const rows = pickTeamRows(roster, sessionId)
  const byId: Map<string, any> = new Map(rows.map((row) => [row.id, row]))
  const withParentModel = rows.map((row) => ({
    ...row,
    parentModel: row.parent ? byId.get(row.parent)?.model ?? '' : '',
  }))
  return { ok: true, value: { agents: withParentModel, unresolved } }
}
