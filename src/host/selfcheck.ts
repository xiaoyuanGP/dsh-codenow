import { addQuestion, answerQuestion, decideContinuation, deliverBlockers, deliveryNeedsRetry, emptyState, legacyStorePath, markDelivery, migrateLegacy, openProject, readState, recordVerification, refreshArtifacts, setStop, storePath, upsertTask, writeState } from './autonomy.ts'
import { ROLES_DIR, COMMON_ROLE_FILE, DSH_HOME, ZSTD_MAGIC_BYTES, HEAD_BYTES } from './constants.ts'
import { entriesOf, errorMessage, fail } from './util.ts'
import { listRoles, commonRoleText, roleText, roleLabelOf } from './roles.ts'
import { zstdFrameRanges, decodeSessionFrames, decodeSession, readWindow, parseFirstEvent, readSessionHead, readSessionTail, decodeSessionTail, readSessionEvents, CHAT_TAIL_MIN_BYTES, stampOf, projectionCache, projectionValue, hostCapabilities, readProjection, readSubagentName, teamParent, teamModeEnabled, memberOfAgent, memberRecordOf, listSessions, normalizeSessionId } from './session.ts'
import { TREND_DAYS } from './usage.ts'
import { toMessages, COORDINATION_TOOLS, taskStageOf, RECENT_MESSAGES, chatLimit } from './coordination.ts'
import { SWEEP_GRACE_MS, FIRST_SWEEP_DELAY_MS, STALL_MS, SETTLED_TAIL_TYPES, tailSettled, scanChildSessions, planSweep } from './sweep.ts'
import { CODENOW_POLICY, DISPATCH_ON, DISPATCH_OFF, policyText, TEAMMATE_LANGUAGE, sectionTextForMembership, toolVisibleToAgent, policyTextFor } from './policy.ts'
import { rootOf, resolveRootSession } from './project.ts'
import { statePayload, SESSIONS_LIMIT_DEFAULT, SESSIONS_LIMIT_MAX, sessionsPayload, answer } from './payloads.ts'
import { rpcRequestRejection, TEAM_CTX } from './rpc.ts'
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { zstdDecompressSync } from 'node:zlib'

/**
 * 自检里的「本机没有可测的真实数据」：打印出来，但不算通过也不算失败。
 */
export class SkipCheck extends Error {}

/**
 * 自检：`node index.js` 跑，被宿主 import 时不跑。
 * 全程只读真实 ~/.dsh 数据，不动任何目录、不写 boot log。护住最容易悄悄坏掉的事：
 * zstd 分帧（半帧必须报 torn）、sweep 的回收判据、岗位标签匹配、各端点载荷。
 * 有 FAIL 时退出码非 0；skip 只表示本机缺可测数据。
 */
export function selfCheck() {
  const results = []
  // 真实数据覆盖不到的分支：只打印，不进 results（不进分母，也不算通过）。
  const unverified = []
  const assert = (ok, message) => {
    if (!ok) throw new Error(message)
  }
  const skip = (message) => {
    throw new SkipCheck(message)
  }
  const check = (label, run) => {
    try {
      results.push({ state: 'ok', label, detail: String(run() ?? '') })
    } catch (error) {
      results.push({ state: error instanceof SkipCheck ? 'skip' : 'fail', label, detail: errorMessage(error) })
    }
  }
  /** 最大的会话最能逼出分帧问题；没有会话时返回 null。 */
  const biggestSession = () => {
    const sessions = listSessions()
    if (sessions.length === 0) return null
    return sessions.reduce((a, b) => (b.bytes > a.bytes ? b : a))
  }

  check('岗位 MD 全文与交接契约', () => {
    const roles = listRoles()
    assert(roles.length > 0, `${ROLES_DIR} 下没有岗位 MD`)
    const byId = new Map(roles.map((role) => [role.id, role]))
    assert(byId.size === roles.length && byId.has('chief-engineer'), '岗位 ID 重复或缺少首席岗位')
    assert(byId.get('wechat-h5-engineer')?.displayName === '微信H5开发工程师', '缺少微信 H5 岗位或显示名不匹配')
    for (const role of roles) {
      assert(role.id && role.body, '有岗位缺 role_id 或正文')
      const raw = readFileSync(role.file, 'utf8').trim()
      assert(roleText(role.id).endsWith(raw), `${role.id} 未透传完整岗位原文`)
      for (const target of role.canHandoffTo) {
        assert(byId.get(target)?.canReceiveFrom.includes(role.id), `${role.id} → ${target} 交接关系不一致`)
      }
      for (const source of role.canReceiveFrom) {
        assert(byId.get(source)?.canHandoffTo.includes(role.id), `${source} → ${role.id} 接收关系不一致`)
      }
    }
    return `${roles.length} 个岗位全文一致，ID 与交接关系通过`
  })

  check('公共规范 _common.md 逐字节前置（等值校验 + 变异必须被拒）', () => {
    const roles = listRoles()
    assert(!roles.some((role) => role.id === '_common'), '_common.md 混进了岗位列表')
    const common = commonRoleText()
    if (!common) skip(`读不到 ${COMMON_ROLE_FILE}`)
    for (const marker of ['## 一、分析规范', '## 二、实施规范', '## 三、协作契约']) {
      assert(common.includes(marker), `公共规范缺少「${marker}」`)
    }
    // 预期文本独立构造：只用约定格式（README「岗位全文的返回结构」）、真实岗位元数据与磁盘原文，
    // 不截取 roleText() 的返回值，否则等于用被测输出验证被测输出。
    const expectedOf = (role, raw) => {
      const tail = role.level && !role.displayName.includes(role.level) ? ` · ${role.level}` : ''
      return [`# ${role.displayName}（${role.id} v${role.version || '?'}${tail}）`, '', common, '', raw.trim()].join('\n')
    }
    // 正式校验逻辑：等值比较；不等值时给出首处差异位置与长度差。真实输出与变异文本都走这一套。
    const diffRoleText = (text, expected) => {
      if (text === expected) return null
      const limit = Math.min(text.length, expected.length)
      let at = 0
      while (at < limit && text[at] === expected[at]) at += 1
      return { at, delta: text.length - expected.length }
    }
    // 变异必须落在已知区域，才能核对「拒绝的理由对不对」——只判非等值，证明不了校验器有效。
    // 插入/等长替换的首处差异必然在插入点；删前缀则随内容重合程度落在 [0, 删除长度] 内，
    // 例如删掉标题后新文本以公共规范的「# 」开头，与前两个字符相同，首处差异就不是 0。
    const mutationsOf = (expected, version) => {
      const afterHeader = expected.indexOf('\n\n') + 2
      const afterCommon = afterHeader + common.length + 2
      const insert = (name, at, text) => ({ name, at, atMax: at, delta: text.length, text: `${expected.slice(0, at)}${text}${expected.slice(at)}` })
      const list = [
        { name: '删掉标题', at: 0, atMax: afterHeader, delta: -afterHeader, text: expected.slice(afterHeader) },
        insert('公共规范重复两遍', afterCommon, `${common}\n\n`),
        insert('中间多插入一段', afterCommon, '临时插入的段落\n\n'),
        insert('标题后多一个空行', afterHeader, '\n'),
      ]
      const wrong = String(version || '').replace(/\d/g, '9')
      const at = version ? expected.indexOf(`v${version}`) : -1
      if (wrong && wrong !== String(version) && at > 0 && at < afterHeader) {
        // 'v' 本身不改，首处差异落在版本号第一个数字上，所以是 at + 1。
        list.push({ name: '标题版本号写错（长度相同）', at: at + 1, atMax: at + 1, delta: 0, text: `${expected.slice(0, at)}v${wrong}${expected.slice(at + 1 + String(version).length)}` })
      }
      return list
    }
    let mutated = 0
    for (const role of roles) {
      const raw = readFileSync(role.file, 'utf8').trim()
      const expected = expectedOf(role, raw)
      const problem = diffRoleText(roleText(role.id), expected)
      if (problem) {
        throw new Error(`${role.id} 的全文不等于「标题+公共规范+岗位原文」：首处差异在 ${problem.at}，长度差 ${problem.delta}`)
      }
      for (const mutation of mutationsOf(expected, role.version)) {
        const rejected = diffRoleText(mutation.text, expected)
        assert(rejected, `${role.id}：${mutation.name} 没有被正式校验逻辑拒绝`)
        assert(rejected.delta === mutation.delta, `${role.id}：${mutation.name} 的长度差不对（${rejected.delta} 应为 ${mutation.delta}）`)
        assert(
          rejected.at >= mutation.at && rejected.at <= mutation.atMax,
          `${role.id}：${mutation.name} 的拒绝位置不对（首处差异 ${rejected.at}，应在 ${mutation.at}..${mutation.atMax}）`,
        )
        mutated += 1
      }
    }
    return `${roles.length} 个岗位全文等值通过；${mutated} 次变异全部在预期位置被拒（公共规范 ${common.length} 字符 / ${common.split('\n').length} 行）`
  })

  check('decodeSession 与旧 magic 切帧逐字节一致', () => {
    const target = biggestSession()
    if (!target) skip(`${DSH_HOME}/sessions 下没有会话`)
    const buffer = readFileSync(target.file)
    const { ranges, torn } = zstdFrameRanges(buffer)
    if (torn !== undefined) {
      // 会话正在被追加时尾部有半帧是正常现象（我们自己这个会话就在写），不当失败；
      // 安静了好几分钟的文件还断着，才是真损坏。
      const idleMs = Date.now() - statSync(target.file).mtimeMs
      if (idleMs < 120_000) skip(`最大的会话此刻正在追加（字节 ${torn} 处半帧，${Math.round(idleMs / 1000)}s 前刚写过）`)
      throw new Error(`帧结构在字节 ${torn} 处断裂（已 ${Math.round(idleMs / 1000)}s 没写过）`)
    }
    assert(ranges.length > 0, '没定位到任何帧')
    const legacy = []
    for (let start = 0; start < buffer.length; ) {
      const next = buffer.indexOf(ZSTD_MAGIC_BYTES, start + ZSTD_MAGIC_BYTES.length)
      const end = next === -1 ? buffer.length : next
      legacy.push(zstdDecompressSync(buffer.subarray(start, end)))
      start = end
    }
    const legacyText = Buffer.concat(legacy).toString('utf8')
    assert(legacyText === decodeSession(buffer), '新旧 decode 输出不一致')
    return `${target.bytes} B / ${ranges.length} 帧 / ${legacyText.length} 字符`
  })

  check('截断到第二帧头必须报 torn（半帧不能当成正常结尾）', () => {
    const target = biggestSession()
    if (!target) skip(`${DSH_HOME}/sessions 下没有会话`)
    const buffer = readFileSync(target.file)
    const { ranges } = zstdFrameRanges(buffer)
    if (ranges.length < 2) skip(`${target.bytes} B 的会话只有 ${ranges.length} 帧，切不出第二帧边界`)
    const cut = ranges[1].start
    for (const extra of [1, 2, 3]) {
      const truncated = buffer.subarray(0, cut + extra)
      assert(zstdFrameRanges(truncated).torn === cut, `截到 ${cut}+${extra} 字节时没报 torn=${cut}`)
      // 宽松解码要给出已解出的部分 + torn；严格 decodeSession 必须抛错，不能静默少一段。
      const decoded = decodeSessionFrames(truncated)
      assert(decoded.torn === cut && decoded.text.length > 0, `宽松解码没报 torn 或没解出内容（torn=${decoded.torn}）`)
      let thrown = ''
      try {
        decodeSession(truncated)
      } catch (error) {
        thrown = errorMessage(error)
      }
      assert(thrown.includes(String(cut)), `严格 decodeSession 没有抛断帧错（${thrown || '没有抛错'}）`)
    }
    return `第二帧头在字节 ${cut}，截断 1/2/3 字节全部报 torn`
  })

  check('sweep 判据（真实数据驱动，不移动任何目录）', () => {
    const rows = scanChildSessions()
    if (rows.length === 0) skip('没有派生子会话，判据无从验证')
    // 最坏情况：活集合给空集 + 时钟推过宽限期（此刻安静的会话都算超期）。
    // 这里没有合成行 —— 只用真实扫描出来的行，只操纵「时钟」和「活集合」这两个判据的输入。
    const worst = planSweep(new Set(), Date.now() + SWEEP_GRACE_MS + 60_000, rows)
    for (const candidate of worst.candidates) {
      assert(candidate.mode === 'one-shot', `候选不是 one-shot：${candidate.id} mode=${candidate.mode || '(读不到)'}`)
      assert(candidate.parentDirExists === false, `候选的父目录还在或位置未知：${candidate.id}`)
      assert(candidate.tailSettled === true, `候选的尾巴没看到收尾证据：${candidate.id}`)
    }
    // 活集合：把真实行全部当活会话，一条候选都不许出。
    const allLive = planSweep(new Set(rows.map((row) => row.id)), Date.now() + SWEEP_GRACE_MS + 60_000, rows)
    assert(allLive.candidates.length === 0 && allLive.excludedBy.live === rows.length, `活会话没被全部排除：${JSON.stringify(allLive.excludedBy)}`)
    // 宽限期：时钟压到最早一行的 1 秒后，所有真实行都该落在 grace。
    const quiet = planSweep(new Set(), Math.min(...rows.map((row) => row.updatedAt)) + 1000, rows)
    assert(quiet.candidates.length === 0 && quiet.excludedBy.grace === rows.length, `宽限期没拦住：${JSON.stringify(quiet.excludedBy)}`)
    // 逐行统计**每个判据**的真实覆盖（互不排斥，按谓词各算各的），
    // 某个判据一个真实样本都没有就明确打「未验证」，不计入通过。
    const seen = { parentAlive: 0, parentUnknown: 0, continuable: 0, modeUnknown: 0, tailUnsettled: 0, oneShot: 0 }
    for (const row of rows) {
      if (row.parentDirExists === true) seen.parentAlive += 1
      if (row.parentDirExists === null) seen.parentUnknown += 1
      if (row.mode === 'continuable') seen.continuable += 1
      else if (row.mode !== 'one-shot') seen.modeUnknown += 1
      else if (!row.tailSettled) seen.tailUnsettled += 1
      else if (row.parentDirExists === false) seen.oneShot += 1
    }
    for (const [branch, count] of entriesOf(seen)) {
      if (count === 0) unverified.push(`未验证：${branch}（真实数据未覆盖）`)
    }
    const summary = entriesOf(seen)
      .filter(([, count]) => count > 0)
      .map(([branch, count]) => `${branch}=${count}`)
      .join(' ')
    return `${rows.length} 个真实派生子会话：候选 ${worst.candidates.length}；分支分布 ${summary || '无'}`
  })

  check('干跑真实数据：候选与排除分布（不移动任何目录）', () => {
    const rows = scanChildSessions()
    if (rows.length === 0) skip('没有派生子会话')
    // 时钟往后推过宽限期＝最坏情况（此刻安静的子会话也算超期）；自检里 TEAM_CTX 为空，
    // 拿不到 registry，liveIds 只能给空集，同样是最坏情况。
    const worst = planSweep(new Set(), Date.now() + SWEEP_GRACE_MS + 60_000, rows)
    const real = planSweep(new Set(), Date.now(), rows)
    const dist = entriesOf(worst.excludedBy)
      .filter(([, count]) => count > 0)
      .map(([key, count]) => `${key}=${count}`)
      .join(' ')
    const parentsAlive = rows.filter((row) => row.parentDirExists === true).length
    return `扫到 ${rows.length} 个派生子会话（父目录仍在 ${parentsAlive}）；此刻候选 ${real.candidates.length}，忽略宽限期与活会话后候选 ${worst.candidates.length}（排除 ${dist || '无'}）`
  })

  check('session/end-seed 不算收尾证据（宿主建会话/恢复时都会写它）', () => {
    // 这个事件标记的是生命周期起点，不是完成：宿主建会话、继承、恢复时都会写，
    // 真实库里它出现在 28/90 个会话的日志中段。把它当收尾证据会误隔离还能续跑的会话。
    assert(SETTLED_TAIL_TYPES.has('session/end-seed') === false, 'session/end-seed 仍在收尾白名单里')
    assert(SETTLED_TAIL_TYPES.has('turn/end') === true, 'turn/end 被误删出白名单')
    const sample = listSessions().find((row) => String(readSessionTail(row.file).event?.type ?? '') === 'session/end-seed')
    if (!sample) skip('本机没有以 session/end-seed 收尾的会话，无法用真实数据验证')
    assert(tailSettled(sample.file) === false, `${sample.id} 的尾巴是 session/end-seed，却被判成已收尾`)
    return `${sample.id} 尾巴为 session/end-seed → tailSettled=false`
  })

  check('岗位标签精确匹配', () => {
    const roles = listRoles()
    for (const role of roles) {
      assert(roleLabelOf(role.id) === role.displayName, `${role.id} 未映射到自己的岗位名`)
    }
    const sample = roles[0]
    assert(roleLabelOf(`子智能体 ${sample.id}`) === sample.displayName, `夹带文本时未命中 ${sample.id}`)
    return `${roles.length} 个岗位 id 全部命中`
  })

  check('sessions / chat 的入参契约', () => {
    const page = sessionsPayload({ limit: 2 })
    assert(page.items.length <= 2 && page.total >= page.items.length, `分页切片不对：${page.items.length}/${page.total}`)
    assert(page.limit === 2 && page.offset === 0, `分页回显不对：${JSON.stringify({ limit: page.limit, offset: page.offset })}`)
    const clamped = sessionsPayload({ limit: 100000 })
    assert(clamped.limit === SESSIONS_LIMIT_MAX, `limit 没夹到上限：${clamped.limit}`)
    const fallback = sessionsPayload({ limit: -5, offset: -3 })
    assert(fallback.limit === SESSIONS_LIMIT_DEFAULT && fallback.offset === 0, '非法 limit/offset 没退回默认')
    const limits = [undefined, 0, -5, 3.7, '', 50, 700, '300'].map((value) => chatLimit(value))
    assert(String(limits) === String([50, 50, 50, 50, 50, 50, 500, 300]), `chatLimit 不合约：${limits}`)
    // withUsage 只是过滤，总数不能比全量还多。
    const withUsage = sessionsPayload({ withUsage: true, limit: 1 })
    assert(withUsage.total <= page.total, `withUsage 的 total 反而更大：${withUsage.total} > ${page.total}`)
    const title = String(page.items[0]?.title ?? '').trim()
    if (title !== '') {
      const hit = sessionsPayload({ q: title.slice(0, Math.min(8, title.length)).toLowerCase() })
      assert(hit.total >= 1, `q 搜不到已知标题：${title.slice(0, 8)}`)
    }
    return `total=${page.total} limit 上限 ${clamped.limit} / 非法 ${fallback.limit} / chat ${limits.join(',')}`
  })

  check('会话首事件快路径与完整头部窗口一致', () => {
    const rows = listSessions()
    if (rows.length === 0) skip('本机没有会话')
    for (const row of rows) {
      const view = readWindow(row.file, 0, HEAD_BYTES)
      assert(view, '会话头部读取失败')
      const expected = parseFirstEvent(decodeSessionFrames(view).text)
      assert(JSON.stringify(readSessionHead(row.file)) === JSON.stringify(expected), '首帧快路径与完整窗口不一致')
    }
    return `${rows.length} 个真实会话首事件逐字节一致`
  })

  check('会话扫描不加载标题投影，分页只读取返回行', () => {
    projectionCache.clear()
    const rows = listSessions()
    if (rows.length === 0) skip('本机没有会话')
    assert(projectionCache.size === 0, '元数据扫描提前加载了标题投影')
    const page = sessionsPayload({ limit: 2 })
    const ids = new Set(page.items.map((row) => normalizeSessionId(row.id)))
    assert([...projectionCache.keys()].every((id) => ids.has(id)), '分页读取了返回行之外的标题投影')
    for (const item of page.items) {
      assert(item.title === readProjection(item.id).title, '分页标题与真实投影不符')
    }
    return `${rows.length} 个会话扫描未读取标题，仅返回 ${page.items.length} 条时取标题`
  })

  check('任务 stage 只吃结构化字段（含停摆启发式与不可判定分支）', () => {
    assert(taskStageOf.length === 2, `taskStageOf 只能接收 (task, ctx) 两个参数，实际 ${taskStageOf.length}`)
    const ctx = { liveCount: 1, now: 1_000_000_000_000, stallMs: STALL_MS }
    const oldAt = ctx.now - STALL_MS - 1
    const cases = [
      [{ status: 'completed', blockedBy: [], at: ctx.now }, 1, 'review', 'person'],
      [{ status: 'in_progress', blockedBy: ['task-1'], at: ctx.now }, 1, 'blocked', 'agent'],
      [{ status: 'pending', blockedBy: [], at: ctx.now }, 0, 'queued', 'none'],
      [{ status: 'in_progress', blockedBy: [], at: ctx.now }, 1, 'working', 'agent'],
      [{ status: 'in_progress', blockedBy: [], at: oldAt }, 0, 'stalled', 'unknown'],
      [{ status: 'in_progress', blockedBy: [], at: oldAt }, 1, 'working', 'agent'],
      [{ status: '', blockedBy: [], at: ctx.now }, 1, 'unknown', 'unknown'],
    ]
    for (const [task, liveCount, stage, waitingOn] of cases) {
      const got = taskStageOf(task, { ...ctx, liveCount })
      assert(
        got.stage === stage && got.waitingOn === waitingOn,
        `${JSON.stringify(task)} @live=${liveCount} 期望 ${stage}/${waitingOn}，实际 ${got.stage}/${got.waitingOn}`,
      )
    }
    // registry 拿不到活跃成员数时不许判停摆：宁可说 working，也不误报「停摆」。
    const blind = taskStageOf({ status: 'in_progress', blockedBy: [], at: oldAt }, { ...ctx, liveCount: null })
    assert(blind.stage === 'working', `liveCount 未知时不应判停摆，实际 ${blind.stage}`)
    // 重载宿主不会打断在跑的工作：首扫必须等满 10 分钟。
    assert(FIRST_SWEEP_DELAY_MS >= 600_000, `首扫间隔必须 ≥600 秒，实际 ${FIRST_SWEEP_DELAY_MS}ms`)
    return `${cases.length} 类映射通过；活跃数未知时不判停摆；首扫 ${FIRST_SWEEP_DELAY_MS / 1000} 秒`
  })

  check('大文件尾部解码与全量解码逐字节一致', () => {
    const target = biggestSession()
    if (!target) skip(`${DSH_HOME}/sessions 下没有会话`)
    if (target.bytes <= CHAT_TAIL_MIN_BYTES) skip(`最大的会话只有 ${target.bytes} B，根本不走尾部解码`)
    let events = []
    try {
      events = readSessionEvents(target.file)
    } catch (error) {
      skip(`最大的会话此刻读不全（${errorMessage(error)}）`)
    }
    const size = stampOf(target.file).size
    const rounds = []
    for (const limit of [1, 50, RECENT_MESSAGES]) {
      const tail = decodeSessionTail(target.file, limit, size)
      if (!tail) {
        // 只有「窗口里攒不够这么多消息」才允许降级：那是性能回落，不是正确性问题。
        if (limit === 1) throw new Error('连 limit=1 都解不出来（末条消息离文件末尾超过 8 MB，或尾部帧解不开）')
        skip(`limit=${limit} 时 8 MB 尾部窗口攒不够 ${limit} 条消息（chat 会回落全量路径，功能不受影响）`)
      }
      const fast = toMessages(tail.events, limit)
      const full = toMessages(events, limit)
      assert(
        JSON.stringify(fast) === JSON.stringify(full),
        `limit=${limit} 时尾部解码与全量不一致（${fast.length} 条 / ${full.length} 条）`
      )
      rounds.push(`${limit}:${fast.length} 条`)
    }
    return `${target.bytes} B，${rounds.join(' / ')} 与全量逐字节一致`
  })

  check('state 载荷可构造', () => {
    const state = statePayload()
    assert(Array.isArray(state.roles) && Array.isArray(state.sessions), 'roles / sessions 不是数组')
    assert(Array.isArray(state.trend), 'trend 不是数组')
    assert(Number.isInteger(state.sessionsTotal) && state.sessionsTotal >= state.sessions.length, 'sessionsTotal 不对')
    assert(Array.isArray(state.byProviderModel), 'byProviderModel 不是数组')
    assert(typeof state.currency === 'string' && state.currency !== '', 'currency 缺失')
    assert(state.trend.length <= TREND_DAYS, `trend 超过 ${TREND_DAYS} 天`)
    return `${state.sessionsTotal} 个会话（列表 ${state.sessions.length}）/ ${state.roles.length} 个岗位 / 账本${state.ledgerFound ? '已找到' : '缺失'}（${state.currency}，${state.byProviderModel.length} 个 provider:model，trend ${state.trend.length} 天）`
  })

  check('语言分段按身份分流（Lead 中文 / teammate 英文 / 其余不注入）', () => {
    const lead = sectionTextForMembership({ role: 'lead' }, false)
    const mate = sectionTextForMembership({ role: 'teammate' })
    const none = sectionTextForMembership(undefined)
    const other = sectionTextForMembership({ role: 'spectator' })
    assert(lead === policyText(false) && lead.includes('简体中文'), 'Lead 分支没有拿到中文策略或缺少语言条款')
    assert(mate === TEAMMATE_LANGUAGE, 'teammate 分支没有拿到英文语言段')
    // 英文段里混进中文就等于给子智能体发了两条相反指令，用纯 ASCII 把它钉死。
    // eslint-disable-next-line no-control-regex
    assert(/^[\x09\x0A\x0D\x20-\x7E]*$/.test(mate), 'teammate 语言段含非 ASCII 字符')
    assert(!/[\u4e00-\u9fa5]/.test(mate), 'teammate 语言段含中文')
    assert(mate.includes('This overrides any other language instruction'), 'teammate 语言段没有声明覆盖预设的中文要求')
    assert(none === '' && other === '', '非本队身份不该被注入语言段')
    return `Lead ${lead.length} 字符（中文）/ teammate ${mate.length} 字符（纯 ASCII）/ 无身份与其它角色均不注入`
  })

  check('工具不可见的 agent 不注入派活策略（DSH 0.3.0-rc.3 chat 预设 allow 白名单）', () => {
    const scope = { marker: 'agent-scope' }
    const visible = { get: (name) => (name === 'codenow' ? { name } : undefined) }
    assert(toolVisibleToAgent(visible, scope) === true, '工具可见时被判成不可见')
    assert(toolVisibleToAgent({ get: () => undefined }, scope) === false, '工具被作用域白名单滤掉时仍判成可见')
    assert(toolVisibleToAgent({ get: () => { throw new Error('ToolRegistryUnavailableError') } }, scope) === false, '作用域没有工具根时没有兜住')
    assert(toolVisibleToAgent(undefined, scope) === false, '拿不到 tools 服务时没有按不可见处理')
    assert(policyTextFor({ agent: {}, scope }, { get: () => undefined }) === '', '工具不可见的 agent 仍拿到了派活策略')
    assert(policyTextFor({ scope }, visible) === '', '没有 agent 时仍注入了策略')
    return '可见→走身份分流；不可见 / 取不到工具根 / 无 tools 服务 / 无 agent 均返回空串'
  })

  check('派活强度跟随团队协作开关（开=强制 / 关=按需）', () => {
    const on = policyText(true)
    const off = policyText(false)
    assert(sectionTextForMembership({ role: 'lead' }, true) === on, 'Lead 分段没有跟随开关打开')
    assert(sectionTextForMembership({ role: 'lead' }, false) === off, 'Lead 分段没有跟随开关关闭')
    assert(on.includes('**派活（强制）**') && on.includes('必须'), '开关打开时没有要求强制派活')
    assert(!on.includes('允许零个 teammate'), '开关打开时还留着「允许零个 teammate」')
    assert(off.includes('**派活（按需）**') && off.includes('允许零个 teammate'), '开关关闭时没有放宽为按需')
    // 只有派活段随开关变，其余必须逐字相同——否则开关会顺手改掉别的规则。
    const strip = (text) => text.replace(DISPATCH_ON, '').replace(DISPATCH_OFF, '')
    assert(strip(on) === strip(off), '除派活段以外还有文本随开关变化')
    assert(Math.abs(on.length - off.length) < 400, '两版长度差异过大，说明分叉失控')
    for (const id of ['frontend-design-engineer', 'wechat-h5-engineer', 'backend-engineer', 'test-engineer', 'modeling-engineer']) {
      assert(on.includes(id) && off.includes(id), `路由表缺 ${id}`)
    }
    const mode = teamModeEnabled(undefined)
    assert(typeof mode.enabled === 'boolean' && typeof mode.source === 'string', 'teamModeEnabled 没有返回可判定结果')
    return `开关开 ${on.length} 字符 / 开关关 ${off.length} 字符，除派活段外逐字相同`
  })

  check('派活通道指向宿主真实提供的工具', () => {
    const policy = CODENOW_POLICY
    assert(policy.includes('subagent'), '策略没有提到 subagent')
    assert(policy.includes('wait_agent') || policy.includes('send_message'), '策略没有说明如何等结果/追问')
    for (const name of ['subagent', 'subagent_fork', 'team_task_create', 'send_message']) {
      assert(COORDINATION_TOOLS.test(name), `协调工具正则漏了 ${name}`)
    }
    const dispatch = policy.split('\n').find((line) => line.startsWith('**派活（默认必须）**')) ?? ''
    assert(dispatch.includes('subagent'), '派活首选通道不是 subagent')
    const spawnAt = dispatch.indexOf('spawn_teammate')
    if (spawnAt >= 0) assert(spawnAt > dispatch.indexOf('subagent'), '派活首选通道仍写着 spawn_teammate')
  })

  check('项目状态按 root 隔离、迁移必须显式、坏文件不猜', () => {
    const home = join(tmpdir(), `cn-autonomy-${randomUUID()}`)
    const legacyHome = join(tmpdir(), `cn-autonomy-legacy-${randomUUID()}`)
    const noRootHome = join(tmpdir(), `cn-autonomy-noroot-${randomUUID()}`)
    try {
      assert(storePath(home, '../escape') === null, '非法 root 竟然拼出了路径')
      const rootA = 'session-a'
      const rootB = 'session-b'
      writeState(home, rootA, emptyState(rootA))
      const a = readState(home, rootA).state
      openProject(a, { objective: 'A 的项目', acceptance: ['a1'] })
      writeState(home, rootA, a)
      assert(readState(home, rootB).state.projects.length === 0, 'B 读到了 A 的项目（root 没隔离）')
      assert(readState(home, rootA).state.projects.length === 1, 'A 的项目没落盘')

      writeState(home, rootB, emptyState(rootB))
      writeFileSync(storePath(home, rootB), '{"version":99}', 'utf8')
      assert(readState(home, rootB).problem === 'unsupported-version:99', '未知版本没报出来')
      writeFileSync(storePath(home, rootB), 'not json', 'utf8')
      assert(String(readState(home, rootB).problem).startsWith('parse-error'), '坏 JSON 没被识别')

      mkdirSync(dirname(legacyStorePath(legacyHome)), { recursive: true })
      writeFileSync(legacyStorePath(legacyHome), JSON.stringify({
        version: 1,
        rootSessionId: 'session-old',
        stop: null,
        projects: [{ id: 'p1', objective: '旧项目', acceptance: ['旧验收'], tasks: [], questions: [], verifications: [], continuation: null }],
        deliveries: [{ key: 'c1:5', childId: 'c1', seq: 5 }],
      }), 'utf8')
      assert(readState(legacyHome, 'session-old').problem === 'legacy-migration-required', '读取时不该隐式迁移')
      const migrated = migrateLegacy(legacyHome, 'session-old')
      assert(migrated.migrated === true && migrated.problem === null, `显式迁移失败：${migrated.problem}`)
      const after = readState(legacyHome, 'session-old').state
      assert(after.projects[0].acceptance[0].text === '旧验收', '验收条目没转成 {text,evidence}')
      assert(Object.keys(after.deliveries).length === 1, '旧投递记录没转成对象表')

      mkdirSync(dirname(legacyStorePath(noRootHome)), { recursive: true })
      writeFileSync(legacyStorePath(noRootHome), JSON.stringify({ version: 1, projects: [], deliveries: [] }), 'utf8')
      const refused = migrateLegacy(noRootHome, 'session-new')
      assert(refused.migrated === false && refused.problem === 'legacy-owner-unverified', '没有归属的旧文件被强行迁移')
      assert(existsSync(legacyStorePath(noRootHome)), '被拒绝的旧文件被删了')
      return 'root 隔离、未知版本、坏 JSON、显式迁移、无归属拒绝，全部按预期'
    } finally {
      try { rmSync(home, { recursive: true, force: true }) } catch {}
      try { rmSync(legacyHome, { recursive: true, force: true }) } catch {}
      try { rmSync(noRootHome, { recursive: true, force: true }) } catch {}
    }
  })

  check('自动接续只认 turn/end、早于登记的结果标 lateBind 不丢、必须能对回任务', () => {
    const state = emptyState('session-1')
    const project = openProject(state, { objective: '验证接续判定', acceptance: ['真实通过'] })
    const task = upsertTask(project, { id: 't1', title: '子任务', owner: 'backend-engineer', ownerSessionId: 'session-owner', status: 'in_progress', childSessionId: 'session-c1' })
    const taskOfChild = (child) => (child.id === task.childSessionId ? 't1' : null)
    const child = { id: 'session-c1', lastSeq: 7, tailType: 'turn/end', lastEventAt: new Date(Date.now() + 1000).toISOString() }
    const base = { state, project, children: [child], leadTurnIdle: true, taskOfChild }
    const first = decideContinuation(base)
    assert(first.deliver === true && first.taskId === 't1', '有未处理的 turn/end 却没唤醒或没对回任务')
    assert(String(first.key).includes(':session-c1:'), `投递键没带归一化子会话 id：${first.key}`)
    // 早于登记时间的结果不丢弃：先完成后补登记真实存在，改成投递并标 lateBind 让 Lead 判断。
    const late = decideContinuation({ ...base, children: [{ ...child, lastEventAt: '2020-01-01T00:00:00Z' }] })
    assert(late.deliver === true && late.lateBind === true, `登记之前的结果被丢掉或没标 lateBind：${JSON.stringify({ deliver: late.deliver, lateBind: late.lateBind })}`)
    assert(decideContinuation({ ...base, children: [{ ...child, tailType: 'session/end-seed' }] }).deliver === false, 'session/end-seed 被当成完成信号')
    assert(decideContinuation({ ...base, taskOfChild: () => null }).reason === 'unmapped-child', '对不回任务的子会话仍然投递')
    markDelivery(state, first, 'sent', null)
    assert(decideContinuation(base).deliver === false, '同一个 seq 被重复唤醒')
    assert(state.deliveries[first.key]?.status === 'sent', '投递状态没落进状态表')
    assert(decideContinuation({ ...base, leadTurnIdle: false }).reason === 'lead-busy', 'Lead 正在跑时仍然唤醒')
    assert(decideContinuation({ ...base, project: null }).reason === 'no-open-project', '没有项目时仍然唤醒')
    addQuestion(project, { taskId: 't1', kind: 'business', question: '缺口径' })
    const blocked = decideContinuation({ ...base, children: [{ ...child, lastSeq: 8 }] })
    assert(blocked.deliver === false && blocked.reason === 'tasks-blocked', `任务级未答问题没挡住接续：`)
    answerQuestion(project, { questionId: project.questions[0].id, answer: '按 123' })
    setStop(state, { reason: '用户叫停' })
    assert(decideContinuation({ ...base, children: [{ ...child, lastSeq: 9 }] }).reason === 'stopped', '叫停后仍然唤醒')
    const kept = upsertTask(project, { id: task.id, title: '更新任务' })
    assert(kept.childSessionId === child.id, '省略子会话字段时不应丢失绑定')
    const cleared = upsertTask(project, { id: task.id, childSessionId: null, ownerSessionId: null })
    assert(cleared.childSessionId === null && cleared.ownerSessionId === null, '解绑后仍然保留旧成员')
    return '已验证 turn/end、迟绑定、去重、阻塞、停止和显式解绑'
  })

  check('投递恢复只重试该重试的（退避、上限、状态机）', () => {
    const nowMs = Date.now()
    const base = { key: 'r:c:5', messageId: 'm1', attempts: 1, text: 'n' }
    const stale = { ...base, status: 'sending', at: new Date(nowMs - 120000).toISOString() + '#9' }
    const fresh = { ...base, status: 'sending', at: new Date(nowMs - 1000).toISOString() + '#9' }
    if (!deliveryNeedsRetry(stale, nowMs)) throw new Error('sending 超过窗口应重试')
    if (deliveryNeedsRetry(fresh, nowMs)) throw new Error('sending 刚发出不该重试')
    if (!deliveryNeedsRetry({ ...base, status: 'unknown', retryAt: new Date(nowMs - 1).toISOString() }, nowMs)) throw new Error('退避到期应重试')
    if (deliveryNeedsRetry({ ...base, status: 'unknown', retryAt: new Date(nowMs + 60000).toISOString() }, nowMs)) throw new Error('退避未到不该重试')
    if (deliveryNeedsRetry({ ...base, attempts: 3, status: 'unknown' }, nowMs)) throw new Error('跑满上限不该重试')
    if (deliveryNeedsRetry({ ...base, status: 'sent' }, nowMs)) throw new Error('sent 不该重试')
    if (deliveryNeedsRetry({ ...base, status: 'consumed' }, nowMs)) throw new Error('consumed 不该重试')
    if (deliveryNeedsRetry({ key: 'k', status: 'unknown' }, nowMs)) throw new Error('没有 messageId 不该重试')
    const st = emptyState('r')
    const row = markDelivery(st, { ...base, text: '正文' }, 'sending', null)
    if (row.attempts !== 1 || row.text !== '正文') throw new Error('sending 应记尝试与正文')
    markDelivery(st, { ...base }, 'sent', null)
    const again = markDelivery(st, { ...base }, 'sending', null)
    if (again.attempts !== 2 || again.messageId !== 'm1') throw new Error('重试应复用 messageId 并累加尝试')
    return 'sending/unknown/sent/consumed 8 种组合，重试复用同一 messageId'
  })

  check('交付门禁逐条可拒、复核不可伪造、产物变了旧复核失效', () => {
    const dir = join(tmpdir(), `cn-gate-${randomUUID()}`)
    try {
      mkdirSync(dir, { recursive: true })
      const artifact = join(dir, 'out.glb')
      writeFileSync(artifact, 'glTF-v1', 'utf8')
      const state = emptyState('session-2')
      const project = openProject(state, { objective: '门禁', acceptance: ['验收一'] })
      let blockers = deliverBlockers(project, state)
      assert(blockers.some((row) => row.includes('没有任何任务')), '没有任务时门禁没拦住')
      assert(blockers.some((row) => row.includes('缺证据')), '验收缺证据时门禁没拦住')
      const task = upsertTask(project, { id: 't1', title: 'x', owner: 'backend-engineer', ownerSessionId: 'session-owner', status: 'in_progress', artifacts: [artifact] })
      refreshArtifacts(project)
      assert(String(task.artifactStamp).startsWith('sha256:'), `产物版本没按内容算：${task.artifactStamp}`)
      assert(deliverBlockers(project, state).some((row) => row.includes('未通过复核')), '未复核就允许交付')
      const rej = (fn) => {
        try { fn(); return '' } catch (error) { return errorMessage(error) }
      }
      const stamp = task.artifactStamp
      const ok = { taskId: 't1', reviewer: 'code-quality-reviewer', verdict: 'pass', evidence: '真实跑过', artifactStamp: stamp, source: 'team-tool', reviewerSessionId: 'session-rev', callId: 'call-1' }
      assert(rej(() => recordVerification(project, { ...ok, taskId: 't9' })) === 'unknown-task', '未知任务没有被拦住')
      assert(rej(() => recordVerification(project, { ...ok, reviewer: 'backend-engineer' })) === 'reviewer-cannot-be-owner', '自证没有被拦住')
      assert(rej(() => recordVerification(project, { ...ok, reviewer: '' })) === 'reviewer-required', '空复核者没有被拦住')
      assert(rej(() => recordVerification(project, { ...ok, verdict: 'ok' })) === 'verdict-invalid:ok', '非法 verdict 没有被拦住')
      assert(rej(() => recordVerification(project, { ...ok, source: undefined })) === 'reviewer-provenance-required', '缺少调用来源没有被拦住')
      assert(rej(() => recordVerification(project, { ...ok, reviewerSessionId: 'session-owner' })) === 'reviewer-cannot-be-owner', '复核者与执行者同会话没有被拦住')
      assert(rej(() => recordVerification(project, { ...ok, artifactStamp: '' })) === 'artifact-stamp-required', '缺版本没有被拦住')
      assert(rej(() => recordVerification(project, { ...ok, artifactStamp: 'sha256:stale' })).startsWith('stale-artifact-stamp'), '旧版本没有被拦住')
      assert(rej(() => recordVerification(project, { ...ok, evidence: '  ' })) === 'evidence-required', '空证据没有被拦住')
      recordVerification(project, ok)
      const record = project.tasks.find((row) => row.id === 't1').verification
      assert(record.verdict === 'pass' && record.reviewerSessionId === 'session-rev' && record.callId === 'call-1', '复核来源没有记进记录')
      blockers = deliverBlockers(project, state)
      assert(blockers.length === 1 && blockers[0].includes('缺证据'), `复核过后应只剩验收缺证据，实际：${blockers.join('；')}`)
      project.acceptance[0].evidence = '导出文件 123 B'
      assert(deliverBlockers(project, state).length === 0, `验收证据补齐后门禁仍拦：${deliverBlockers(project, state).join('；')}`)
      writeFileSync(artifact, 'glTF-v2-内容变了', 'utf8')
      refreshArtifacts(project)
      const after = project.tasks.find((row) => row.id === 't1')
      assert(after.artifactStamp !== stamp, '同路径改内容后产物版本没变')
      assert(after.status === 'rework', `产物变了任务状态没退回返工：${after.status}`)
      const stale = deliverBlockers(project, state)
      assert(stale.some((row) => row.includes('未通过复核') || row.includes('复核早于当前产物')), `产物变了旧复核没有失效：${stale.join('；')}`)
      return '未知任务 / 自证 / 空复核者 / 非法 verdict / 缺来源 / 同会话 / 缺版本 / 旧版本 / 空证据 / 产物变更，十种都拦住'
    } finally {
      try { rmSync(dir, { recursive: true, force: true }) } catch {}
    }
  })
  check('按 subagent 来源识别真实子会话与根会话', () => {
    const rows = listSessions()
    let child = null
    let parentId = ''
    for (const row of rows) {
      const parent = teamParent(row)
      if (parent && resolveRootSession(parent) === parent) {
        child = row
        parentId = parent
        break
      }
    }
    if (!child) return skip('磁盘上此刻没有派生子会话')
    const childId = normalizeSessionId(child.id)
    const asChild = memberOfAgent({ session: { id: childId } })
    assert(asChild?.role === 'teammate', `子会话没被判成 teammate：${asChild?.role}`)
    assert(asChild?.rootSessionId === parentId, `子会话的 root 不对：${asChild?.rootSessionId} != ${parentId}`)
    assert(asChild?.name === readSubagentName(parentId, childId), '子会话名字与名册不一致')
    const asLead = memberOfAgent({ session: { id: parentId } })
    assert(asLead?.role === 'lead', `根会话没被判成 lead：${asLead?.role}`)
    assert(asLead?.rootSessionId === parentId, '根会话的 root 不是自己')
    assert(memberRecordOf(parentId, childId)?.role === 'teammate', 'memberRecordOf 没认出真子会话')
    assert(memberRecordOf(parentId, 'not-a-child-of-this-root') === null, 'memberRecordOf 把陌生会话认成成员')
    assert(memberOfAgent({ session: { id: 'deadbeef-0000-0000-0000-000000000000' } }) === null, '磁盘上不存在的会话被猜成了 lead')
    return `真实子会话 ${childId} → teammate（root=${parentId}，name=${asChild.name || '（投影缺 label）'}）/ 根会话 → lead`
  })
  check('有来源的普通分支不继承团队项目、任务或回收资格', () => {
    const forks = listSessions().filter((row) => row.parentSession && row.origin !== 'subagent')
    if (!forks.length) return skip('没有带来源的普通分支')
    const scanned = new Set(scanChildSessions().map((row) => row.id))
    for (const row of forks) {
      assert(resolveRootSession(row.id) === rootOf(row.id), '分支错误继承了来源项目')
      assert(!memberRecordOf(row.parentSession, row.id), '普通分支被绑定为团队成员')
      assert(!scanned.has(normalizeSessionId(row.id)), '普通分支进入了回收扫描')
    }
    return `已核对 ${forks.length} 个真实分支`
  })

  check('RPC 认证兼容新版 Peer 与 rc.5 准入，未知能力不放行', () => {
    const owner = { principal: { kind: 'owner' } }
    const mustNotAdmit = { admit: () => { throw new Error('已认证 Peer 不应再次准入') } }
    assert(rpcRequestRejection(mustNotAdmit, {}, owner) === null, '新版 owner Peer 未放行')
    assert(rpcRequestRejection({}, {}, { principal: {} }) === 403, '非 owner Peer 被放行')
    assert(rpcRequestRejection({ admit: () => ({ peer: owner }) }, {}) === null, 'rc.5 owner 准入失败')
    for (const rejection of [401, 403, 503]) {
      assert(rpcRequestRejection({ admit: () => ({ rejection }) }, {}) === rejection, `准入拒绝 ${rejection} 被吞掉`)
    }
    assert(rpcRequestRejection({}, {}) === 503, '缺少认证能力时被放行')
    assert(rpcRequestRejection({ admit: () => ({}) }, {}) === 403, '缺少身份时被放行')
    const failure = fail('unknown-session', '会话不存在')
    assert(failure.ok === false && failure.error.code === 'unknown-session' && failure.error.message === '会话不存在', 'RPC 失败语义被改变')
    assert(failure.error.details && !Array.isArray(failure.error.details) && typeof failure.error.details === 'object', 'RPC 失败缺少宿主要求的 details')
    return '已认证身份 / rc.5 准入 / 401、403、503 / 未知能力 / 错误信封均符合契约'
  })
  check('宿主版本兼容：投影形状无关解析 + 能力探测', () => {
    // 投影结构从 v1 演进到 v7，未来还可能加版本；解析只认形状，不认版本号。
    const rows = { title: { val: '标题A' }, modelSelection: { val: { lastUsed: { model: 'm1' } } } }
    const shapes = [
      ['v7', { version: 7, record: { rows } }],
      ['v9', { version: 9, record: { rows } }],
      ['legacy', { title: '标题A', model: 'm1' }],
    ]
    for (const [name, raw] of shapes) {
      const got = projectionValue(raw)
      assert(got.title === '标题A' && got.model === 'm1', name + ' 形状解析不符：' + JSON.stringify(got))
    }
    const selection = { pending: { model: 'deepseek-flash' }, lastUsed: { model: 'deepseek-v4-pro' } }
    assert(projectionValue({ rows: { modelSelection: { val: selection } } }).model === selection.pending.model, '切换后的模型被旧值覆盖')
    const empty = projectionValue({})
    assert(empty.title === '' && empty.model === '', '空投影应返回空串而不是猜值')
    const caps = hostCapabilities()
    assert(typeof caps.teams.isEnabled === 'boolean' && typeof caps.agents.list === 'boolean', '能力快照类型不对')
    assert(Array.isArray(caps.missing), '能力快照缺 missing 列表')
    return '投影 v7/v9/旧版三种形状一致；当前缺项 ' + caps.missing.length + '（' + (caps.missing.join(',') || '无') + '）'
  })
  for (const result of results) {
    const tag = result.state === 'ok' ? 'ok  ' : result.state === 'skip' ? 'skip' : 'FAIL'
    console.log(`${tag} ${result.label}${result.detail ? ` — ${result.detail}` : ''}`)
  }
  for (const line of unverified) console.log(line)
  const passed = results.filter((result) => result.state === 'ok').length
  const skipped = results.filter((result) => result.state === 'skip').length
  const failed = results.filter((result) => result.state === 'fail').length
  console.log(`codenow 自检：${passed} 通过 / ${skipped} 跳过 / ${failed} 失败（home=${DSH_HOME}）`)
  return failed
}
