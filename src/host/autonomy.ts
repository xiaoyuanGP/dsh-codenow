import { entriesOf, valuesOf } from './util.ts'
import { closeSync, copyFileSync, existsSync, fstatSync, mkdirSync, openSync, readFileSync } from 'node:fs'
import { readSync, renameSync, statSync, writeFileSync } from 'node:fs'
import { createHash, randomUUID } from 'node:crypto'
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'

export const AUTONOMY_VERSION = 2
const S1 = { delivered: 'delivered', needsUser: 'needs-user', blockedEnv: 'blocked-env' }
const S2 = { review: 'review', working: 'working', queued: 'queued', unknown: 'unknown' }
export const STAGE = { ...S1, ...S2 }

const STATUSES = ['pending', 'in_progress', 'verified', 'rework', 'blocked']
const RECONCILE_S = ['pending', 'sending', 'unknown', 'failed']
const PENDING_S = ['pending', 'sending', 'failed', 'unknown', 'canceled']
const ACC_ERR = 'acceptance-invalid:text/evidence 必须为文本'
const OPEN_ERR = 'project-already-open:先接续当前项目，不能覆盖未交付工作'
const RETRY_ERR = '宿主已领取，尚无 user/message；不自动重放'
const NOTE_TAIL =
  '先读 codenow({action:"project",project:{op:"status"}}) 恢复产物、复核与待解决问题；不要重复已完成的副作用。常规分派、返工、集成自行继续；真缺业务信息或授权时集中提问，仍可推进不受影响的任务。'
const NEXT_DEFAULT = '先核对该子任务的磁盘产物，再决定复核、返工还是集成'

let stampSeq = 0
const nowIso = () => new Date().toISOString()
const stampNow = () => `${nowIso()}#${(stampSeq += 1)}`
const need = (ok, msg) => void (ok || (() => { throw new Error(msg) })())
const runRules = (rules, ctx) => rules.forEach((r) => need(r[0](ctx), r[1](ctx)))
const attempt = (fn) => {
  try {
    return { ok: true, v: fn() }
  } catch (e) {
    return { ok: false, e }
  }
}
const merge = (...xs: any[]) => Object.assign({}, ...xs)
const effect = (fn, val) => (fn(), val)
const firstHit = (list: any[], visit) => list.reduce((acc, x) => acc || visit(x), null)
const jsonEq = (a, b) => JSON.stringify(a) === JSON.stringify(b)
const shaHex = (v) => createHash('sha256').update(JSON.stringify(v)).digest('hex')
const nameKey = (v) => String(v ?? '').trim().toLowerCase()
const rootKey = (v) => safeRoot(v)?.toLowerCase() ?? null
const scopeOf = (v) => (typeof v === 'string' ? v : v == null ? '' : String(v))
const eventTime = (v) => (typeof v === 'number' ? v : Date.parse(v))
const msOfStamp = (v) => Date.parse(String(v ?? '').split('#')[0])
const pair = (text, evidence) => ({ text, evidence })

export function safeRoot(rs) {
  const s = String(rs ?? '').trim()
  const id = s.replace(/^session-/, '')
  return /^[A-Za-z0-9_-]{1,128}$/.test(id) ? `session-${id}` : null
}

export function storePath(d, rs) {
  const root = safeRoot(rs)
  if (!root) return null
  const base = resolve(d, 'storages', 'codenow-autonomy')
  const file = resolve(base, root, 'state.v1.json')
  const rel = relative(base, file)
  return rel.startsWith(`..${sep}`) || isAbsolute(rel) ? null : file
}

export const legacyStorePath = (d) => join(d, 'storages', 'codenow-autonomy', 'state.v1.json')
const E1 = (rootSessionId) => ({ version: AUTONOMY_VERSION, rootSessionId, projects: [], deliveries: {} })
export const emptyState = (rs = undefined): any => ({ ...E1(safeRoot(rs)), held: [], stop: null, savedAt: null })

export function asList(v) {
  if (v === undefined || v === null || v === '') return []
  const rows = Array.isArray(v) ? v : String(v).split('\n')
  return rows.map((r) => String(r).trim()).filter(Boolean)
}

const accOne = (r) => {
  if (typeof r === 'string' && r.trim()) return pair(r.trim(), '')
  const e = r?.evidence
  const ok = r && typeof r.text === 'string' && !!r.text.trim() && (e === undefined || typeof e === 'string')
  need(ok, ACC_ERR)
  return pair(r.text.trim(), r.evidence?.trim() ?? '')
}
const acceptanceRows = (v) => (Array.isArray(v) ? v : asList(v)).map(accOne)
export const deliveryKeyOf = (rs, cs, seq) => `${safeRoot(rs) ?? '?'}:${safeRoot(cs) ?? '?'}:${seq}`

const D_RULES = [
  [(r) => r && typeof r === 'object', () => 'delivery-invalid'],
  [(r, o) => !r.rootSessionId || safeRoot(r.rootSessionId) === o.root, () => 'delivery-root-mismatch'],
]
const delKey = (r, oldKey, root) => {
  const c = r.childSessionId ?? r.childId
  const seq = r.lastEventSeq ?? r.seq
  return { c, seq, key: c && Number.isSafeInteger(seq) ? deliveryKeyOf(root, c, seq) : (r.key ?? oldKey) }
}
function putDelivery(map, oldKey, row, root) {
  runRules(D_RULES, [row, { root }])
  const k = delKey(row, oldKey, root)
  const o = { key: k.key, rootSessionId: root, childSessionId: k.c, lastEventSeq: k.seq, status: row.status ?? 'unknown' }
  map[k.key] = { ...row, ...o }
}

const migAcc = (r) => (typeof r === 'string' ? pair(r, '') : pair(String(r?.text ?? ''), String(r?.evidence ?? '')))
const migTask = (t) => ({ blocker: null, artifacts: [], ...t })
const migProject = (p) => {
  const acceptance = Array.isArray(p?.acceptance) ? p.acceptance.map(migAcc) : []
  const tasks = (p?.tasks ?? []).map(migTask)
  const m = { acceptance, tasks, questions: p?.questions ?? [], verifications: p?.verifications ?? [] }
  return { ...p, ...m }
}
function deliveryMap(rows, root) {
  const map = {}
  entriesOf(rows ?? {}).forEach(([k, r]) => putDelivery(map, k, r, root))
  return map
}
function migrateShape(parsed, root) {
  const ps = Array.isArray(parsed?.projects) ? parsed.projects : []
  const deliveries = deliveryMap(parsed?.deliveries, root)
  const unmapped = parsed?.unmapped ?? [], rec = parsed?.reconciliationProblem ?? null
  const held = Array.isArray(parsed?.held) ? parsed.held : [], stop = parsed?.stop ?? null
  const a = { version: AUTONOMY_VERSION, rootSessionId: root, projects: ps.map(migProject), deliveries }
  return { ...a, unmapped, reconciliationProblem: rec, held, stop, savedAt: parsed?.savedAt ?? null }
}

const readFail = (root, file, present, problem) => ({ state: emptyState(root), file, present, problem })
const readOk = (state, file) => ({ state, file, present: true, problem: null })
function parseState(raw, root, file) {
  const p = JSON.parse(raw)
  if (p?.version !== AUTONOMY_VERSION) return readFail(root, file, true, `unsupported-version:${p?.version ?? 'none'}`)
  need(safeRoot(p.rootSessionId) === root, 'state-root-mismatch')
  need(Array.isArray(p.projects), 'projects-invalid')
  return readOk(migrateShape(p, root), file)
}

export function readRawState(d, rs) {
  const file = storePath(d, rs), root = safeRoot(rs)
  if (!file) return readFail(root, null, false, 'bad-root-session-id')
  const r = attempt(() => readFileSync(file, 'utf8'))
  if (!r.ok) return readFail(root, file, false, r.e?.code === 'ENOENT' ? null : (r.e?.code ?? String(r.e)))
  const p = attempt(() => parseState(r.v, root, file))
  return p.ok ? p.v : readFail(root, file, true, `parse-error:${p.e?.message ?? p.e}`)
}

const migOut = (migrated, problem) => ({ migrated, problem })
function doMigrate(p, root, legacy, d) {
  copyFileSync(legacy, `${legacy}.bak-${randomUUID()}`)
  writeState(d, root, migrateShape(p, root))
  return true
}
export function migrateLegacy(d, rs) {
  const target = storePath(d, rs), legacy = legacyStorePath(d)
  if (!target || !existsSync(legacy) || existsSync(target)) return migOut(false, null)
  const r = attempt(() => JSON.parse(readFileSync(legacy, 'utf8')))
  if (!r.ok) return migOut(false, `legacy-parse-error:${r.e?.message ?? r.e}`)
  const p = r.v, root = safeRoot(rs)
  if (p?.version !== 1 && p?.version !== AUTONOMY_VERSION) return migOut(false, `legacy-unsupported-version:${p?.version ?? 'none'}`)
  if (!root || safeRoot(p.rootSessionId) !== root) return migOut(false, 'legacy-owner-unverified')
  const m = attempt(() => doMigrate(p, root, legacy, d))
  return m.ok ? migOut(true, null) : migOut(false, `legacy-migrate-error:${m.e.message}`)
}

export const readState = (d, rs): any => {
  const info = readRawState(d, rs)
  const legacyMissing = !info.present && !info.problem && existsSync(legacyStorePath(d))
  return legacyMissing ? { ...info, problem: 'legacy-migration-required', migrated: false } : { ...info, migrated: false }
}

const WS_RULES: any[] = [
  [(c) => c[0], () => 'bad-root-session-id'],
  [(c) => safeRoot(c[1].st?.rootSessionId) === safeRoot(c[1].rs), () => 'state-root-mismatch'],
  [(c) => !c[1].cur.problem, (c) => c[1].cur.problem],
]
export function writeState(d, rs, state) {
  const file = storePath(d, rs)
  const cur = readRawState(d, rs)
  runRules(WS_RULES, [file, { rs, st: state, cur }])
  mkdirSync(dirname(file), { recursive: true })
  const payload = { ...state, version: AUTONOMY_VERSION, rootSessionId: safeRoot(rs), savedAt: nowIso() }
  const tmp = `${file}.tmp-${randomUUID()}`
  writeFileSync(tmp, JSON.stringify(payload, null, 2), 'utf8')
  renameSync(tmp, file)
  return payload
}

export const currentProject = (st) => (st?.projects ?? []).filter((r) => r?.deliveredAt == null).at(-1) ?? null
const textsOf = (list) => list.map((r) => r.text)
const newProject = (input, st, objective, acceptance, scope) => {
  const id = input?.id ? String(input.id) : `p${(st.projects?.length ?? 0) + 1}`
  const cwd = input?.cwd ?? null, cwdSource = input?.cwdSource ?? null
  const a = { id, objective, acceptance, scope, cwd, cwdSource }
  const b = { status: 'open', createdAt: nowIso(), tasks: [], questions: [], verifications: [] }
  return merge(a, b, { nextAction: input?.nextAction ? String(input.nextAction) : '', deliveredAt: null })
}

export function openProject(st, input) {
  const objective = String(input?.objective ?? '').trim()
  need(objective, 'objective-required')
  const acceptance = acceptanceRows(input?.acceptance)
  need(acceptance.length > 0, 'acceptance-required')
  const scope = scopeOf(input?.scope), current = currentProject(st)
  if (current) {
    const same = current.objective === objective && current.scope === scope
    need(same && jsonEq(textsOf(current.acceptance), textsOf(acceptance)), OPEN_ERR)
    return current
  }
  const project = newProject(input, st, objective, acceptance, scope)
  st.projects = [...(st.projects ?? []), project]
  return project
}

const reaches = (tasks, id, dep, seen = new Set()): boolean =>
  dep === id ? true : seen.has(dep) ? false : (seen.add(dep), (tasks.find((t) => t.id === dep)?.dependsOn ?? []).some((p) => reaches(tasks, id, p, seen)))
const uniqList = (v) => [...new Set(asList(v))]
const T_RULES = [
  [(c) => c.id, () => 'task-id-required'],
  [(c) => STATUSES.includes(c.status), (c) => `task-status-invalid:${c.status}`],
  [(c) => c.status !== 'verified' || c.ex?.status === 'verified', () => 'verify-required'],
  [(c) => !c.next.dependsOn.some((d) => d === c.id || !c.tasks.some((t) => t.id === d)), () => 'task-dependency-invalid'],
  [(c) => !c.next.dependsOn.some((d) => reaches(c.tasks, c.id, d)), () => 'task-dependency-cycle'],
]
const taskSame = (ex, next) =>
  ex.title === next.title && ex.owner === next.owner && ex.status === next.status && jsonEq(ex.dependsOn ?? [], next.dependsOn) && jsonEq(ex.artifacts ?? [], next.artifacts) && (ex.childSessionId ?? null) === next.childSessionId && jsonEq(ex.blocker ?? null, next.blocker)

export function upsertTask(p, input) {
  const id = String(input?.id ?? '').trim(), tasks = p.tasks ?? []
  const ex = tasks.find((row) => row.id === id)
  const status = String(input?.status ?? ex?.status ?? 'pending')
  const cs = input?.childSessionId === undefined ? (ex?.childSessionId ?? null) : input.childSessionId
  const osid = input?.ownerSessionId === undefined ? (ex?.ownerSessionId ?? ex?.childSessionId ?? null) : input.ownerSessionId
  const rebound = input?.childSessionId && safeRoot(input.childSessionId) !== safeRoot(ex?.childSessionId)
  const boundAt = !ex || rebound ? nowIso() : (ex.boundAt ?? ex.at)
  const blocker = input?.blocker === undefined ? (ex?.blocker ?? null) : (input.blocker ?? null)
  const a = { id, title: String(input?.title ?? ex?.title ?? id), owner: String(input?.owner ?? ex?.owner ?? ''), status }
  const b = { dependsOn: uniqList(input?.dependsOn ?? ex?.dependsOn), artifacts: asList(input?.artifacts ?? ex?.artifacts) }
  const next: any = merge(a, b, { childSessionId: cs, ownerSessionId: osid, boundAt, blocker, at: stampNow() })
  const changed = !ex || !taskSame(ex, next) || (input?.ownerSessionId !== undefined && (ex.ownerSessionId ?? null) !== next.ownerSessionId)
  next.artifactStamp = changed ? stampNow() : (ex?.artifactStamp ?? stampNow())
  runRules(T_RULES.slice(0, 3), { id, status, ex })
  runRules(T_RULES.slice(3), { id, tasks, next })
  if (!changed && ex?.verification) next.verification = ex.verification
  p.tasks = ex ? tasks.map((row) => (row.id === id ? { ...ex, ...next } : row)) : [...tasks, next]
  return p.tasks.find((row) => row.id === id)
}

function withFd(path, fn) {
  let fd
  try {
    fd = openSync(path, 'r')
    return fn(fd)
  } finally {
    if (fd !== undefined) closeSync(fd)
  }
}
const fdHash = (fd) => {
  const hash = createHash('sha256'), buf = Buffer.allocUnsafe(1024 * 1024)
  for (let n; (n = readSync(fd, buf, 0, buf.length, null)) > 0;) hash.update(buf.subarray(0, n))
  return hash.digest('hex')
}
const statDiff = (a, b) => a.size !== b.size || a.mtimeNs !== b.mtimeNs || a.ctimeNs !== b.ctimeNs || a.ino !== b.ino
const hashFd = (path, fd) => {
  const before = fstatSync(fd, { bigint: true })
  need(before.isFile(), '产物必须是文件')
  const sha256 = fdHash(fd), after = fstatSync(fd, { bigint: true })
  need(![after, statSync(path, { bigint: true })].some((s) => statDiff(s, before)), '读取期间产物变化')
  return { path, bytes: Number(after.size), sha256 }
}
function hashOne(cwd, input) {
  if (/%[^%]+%|\$\{|^~/.test(input)) return { problem: `${input}：路径含未展开变量` }
  if (!isAbsolute(input) && !isAbsolute(cwd ?? '')) return { problem: `${input}：缺少项目实际工作目录` }
  const path = isAbsolute(input) ? resolve(input) : resolve(cwd, input)
  const r = attempt(() => withFd(path, (fd) => hashFd(path, fd)))
  return r.ok ? { row: r.v } : { problem: `${input}：${r.e.code ?? r.e.message}` }
}
function refreshTask(task, cwd) {
  const res = (task.artifacts ?? []).map((input) => hashOne(cwd, input))
  const manifest = res.filter((r) => r.row).map((r) => r.row)
  const problems = res.filter((r) => r.problem).map((r) => r.problem)
  if (!manifest.length && !problems.length) problems.push('尚未登记文件产物或验证报告')
  const sig = { id: task.id, title: task.title, owner: task.owner, ownerSessionId: task.ownerSessionId }
  const sig2 = { childSessionId: task.childSessionId, dependsOn: task.dependsOn, artifacts: task.artifacts }
  task.artifactManifest = manifest
  task.artifactProblems = problems
  task.artifactStamp = `sha256:${shaHex(merge(sig, sig2, { manifest, problems }))}`
  if (task.status === 'verified' && task.verification?.artifactStamp !== task.artifactStamp) task.status = 'rework'
}
export const refreshArtifacts = (project) => (project.tasks ?? []).forEach((t) => refreshTask(t, project.cwd))
export const requestContinuation = (project, reason, taskId = null) =>
  void (project.continuation = { revision: stampNow(), reason, taskId })

export const openQuestions = (p, taskId = undefined) =>
  (p?.questions ?? []).filter((r) => !r.answeredAt && (taskId === undefined || r.taskId === taskId))

export function addQuestion(p, input) {
  const question = String(input?.question ?? '').trim()
  need(question, 'question-required')
  const taskId = input?.taskId ? String(input.taskId) : null
  need(!taskId || (p.tasks ?? []).some((t) => t.id === taskId), 'unknown-task')
  const dup = openQuestions(p).find((r) => r.taskId === taskId && r.question === question)
  if (dup) return dup
  const a = { id: `q${(p.questions?.length ?? 0) + 1}`, taskId, kind: input?.kind === 'env' ? 'env' : 'business', question }
  const record = merge(a, { impact: String(input?.impact ?? ''), askedAt: stampNow(), answeredAt: null, answeredBy: null, answer: null })
  p.questions = [...(p.questions ?? []), record]
  return record
}

const A_RULES: any[] = [
  [(c) => c.id, () => 'question-id-required'],
  [(c) => c.answer, () => 'answer-required'],
  [(c) => c.row, () => 'unknown-question'],
  [(c) => !c.row.answeredAt, () => 'already-answered'],
]
export function answerQuestion(p, input) {
  const ctx: any = { id: String(input?.questionId ?? '').trim(), answer: String(input?.answer ?? '').trim() }
  ctx.row = (p.questions ?? []).find((r) => r.id === ctx.id)
  runRules(A_RULES, ctx)
  Object.assign(ctx.row, { answeredAt: stampNow(), answeredBy: String(input?.answeredBy ?? 'user'), answer: ctx.answer })
  return ctx.row
}

const V_RULES: any[] = [
  [(c) => c.task, () => 'unknown-task'],
  [(c) => c.verdict === 'pass' || c.verdict === 'fail', (c) => `verdict-invalid:${c.verdict || 'empty'}`],
  [(c) => c.reviewer, () => 'reviewer-required'],
  [(c) => nameKey(c.reviewer) !== nameKey(c.task.owner), () => 'reviewer-cannot-be-owner'],
  [(c) => c.input?.source === 'team-tool' && c.reviewSid && c.input?.callId, () => 'reviewer-provenance-required'],
  [(c) => c.ownerSid, () => 'task-owner-session-required'],
  [(c) => c.reviewSid.toLowerCase() !== c.ownerSid?.toLowerCase(), () => 'reviewer-cannot-be-owner'],
  [(c) => c.evidence, () => 'evidence-required'],
  [(c) => c.artifactStamp, () => 'artifact-stamp-required'],
  [(c) => c.artifactStamp === c.task?.artifactStamp, (c) => `stale-artifact-stamp:${c.artifactStamp}!=${c.task.artifactStamp}`],
  [(c) => !(c.verdict === 'pass' && (c.task?.artifactProblems?.length || !c.task?.artifactManifest?.length)), () => 'artifacts-unavailable'],
]
export function recordVerification(p, input) {
  const id = String(input?.taskId ?? '').trim()
  const task = (p.tasks ?? []).find((r) => r.id === id)
  const c = {
    id, task,
    verdict: String(input?.verdict ?? ''),
    reviewer: String(input?.reviewer ?? '').trim(),
    reviewSid: safeRoot(input?.reviewerSessionId),
    evidence: String(input?.evidence ?? '').trim(),
    artifactStamp: String(input?.artifactStamp ?? ''),
    ownerSid: task ? safeRoot(task.ownerSessionId ?? task.childSessionId) : null,
    input,
  }
  runRules(V_RULES, c)
  const a = { taskId: c.id, reviewer: c.reviewer, verdict: c.verdict, evidence: c.evidence, artifactStamp: c.artifactStamp }
  const record = merge(a, { reviewerSessionId: c.reviewSid, source: 'team-tool', callId: String(input.callId), by: input?.by ? String(input.by) : null, at: stampNow() })
  p.verifications = [...(p.verifications ?? []), record]
  Object.assign(c.task, { verification: record, status: c.verdict === 'pass' ? 'verified' : 'rework' })
  requestContinuation(p, c.verdict === 'pass' ? '复核通过，继续集成验收' : '复核未通过，继续返工', c.id)
  return record
}

export const setStop = (st, input) =>
  (st.stop = { at: stampNow(), reason: String(input?.reason ?? ''), by: String(input?.by ?? 'lead') })
export const clearStop = (st) => void (st.stop = null)

const stgObj = (stage, waitingOn) => ({ stage, waitingOn })
const S_RULES = [
  [(c) => !c.t, () => stgObj(STAGE.unknown, 'unknown')],
  [(c) => c.p?.deliveredAt, () => stgObj(STAGE.delivered, 'none')],
  [(c) => c.qs.length > 0, (c) => stgObj(c.qs.some((r) => r.kind === 'business') ? STAGE.needsUser : STAGE.blockedEnv, 'user')],
  [(c) => c.t.blocker || c.t.status === 'blocked', () => stgObj(STAGE.blockedEnv, 'agent')],
  [(c) => c.v?.verdict === 'pass' && c.t.artifactStamp === c.v.artifactStamp, () => stgObj(STAGE.review, 'agent')],
  [(c) => c.v?.verdict === 'fail' || c.depOpen, () => stgObj(STAGE.working, 'agent')],
  [(c) => c.t.status === 'pending', () => stgObj(STAGE.queued, 'none')],
  [(c) => c.t.status === 'in_progress', () => stgObj(STAGE.working, 'agent')],
]
export function stageOfTask(task, p) {
  const qs = openQuestions(p).filter((r) => !r.taskId || r.taskId === task?.id)
  const depOpen = task && (task.dependsOn ?? []).some((id) => (p?.tasks ?? []).find((r) => r.id === id)?.status !== 'verified')
  const ctx = { t: task, p, qs, v: task?.verification, depOpen }
  const hit = S_RULES.find((r) => r[0](ctx))
  return hit ? hit[1](ctx) : stgObj(STAGE.unknown, 'unknown')
}

const blockPass = (tasks, blocked) =>
  firstHit(tasks, (t) =>
    blocked.has(t.id) || !(t.dependsOn ?? []).some((id) => blocked.has(id)) ? null : effect(() => blocked.add(t.id), true),
  )
export function blockedTaskIds(p) {
  const tasks = p?.tasks ?? [], qs = openQuestions(p)
  const ids = qs.some((r) => !r.taskId) ? tasks.map((t) => t.id) : qs.map((r) => r.taskId)
  const blocked = new Set(ids)
  tasks.forEach((t) => (t.blocker || t.status === 'blocked') && blocked.add(t.id))
  while (blockPass(tasks, blocked)) void 0
  return blocked
}

function provenanceBad(r, task, st) {
  const ownerK = rootKey(task.ownerSessionId ?? task.childSessionId), revK = rootKey(r.reviewerSessionId)
  const noProv = r.source !== 'team-tool' || !r.reviewerSessionId || !r.callId || !ownerK
  const badName = nameKey(r.reviewer) === 'lead' || nameKey(r.reviewer) === nameKey(task.owner)
  return noProv || badName || (!!revK && (revK === ownerK || revK === rootKey(st?.rootSessionId)))
}
const VER_ERRS: any[] = [
  [(r) => !r, '没有复核记录'],
  [(r) => r.verdict !== 'pass', '复核未通过'],
  [(r, task) => r.artifactStamp !== task.artifactStamp, '的复核早于当前产物'],
  [(r, task, st) => provenanceBad(r, task, st), '缺少独立复核来源'],
]
const verErr = (r, task, st, id) => {
  const hit = VER_ERRS.find((row) => row[0](r, task, st))
  return hit ? `任务 ${id} ${hit[1]}` : false
}
function taskGateErrors(task, tasks, st) {
  if (task?.status === 'blocked' && task?.blocker?.kind === 'env') return []
  const id = task.id
  const rows: any[] = [
    task.status !== 'verified' && `任务 ${id} 未通过复核（${task.status}）`,
    verErr(task.verification, task, st, id),
    (!task.artifactManifest?.length || task.artifactProblems?.length) && `任务 ${id} 产物不可核验`,
    Boolean(task.blocker) && `任务 ${id} 阻塞尚未解除`,
    (task.dependsOn ?? []).some((d) => !tasks.some((r) => r.id === d && r.status === 'verified')) && `任务 ${id} 依赖尚未验收`,
  ]
  return rows.filter(Boolean)
}

export function deliverBlockers(p: any, st: any) {
  const out: any[] = [], tasks = p?.tasks ?? [], acceptance = p?.acceptance ?? []
  if (!acceptance.length) out.push('验收条件为空')
  acceptance.forEach((r) => !String(r?.evidence ?? '').trim() && out.push(`验收条件缺证据：${r?.text ?? '?'}`))
  if (!tasks.length) out.push('没有任何任务')
  tasks.forEach((t) => out.push(...taskGateErrors(t, tasks, st)))
  const open = openQuestions(p)
  if (open.length) out.push(`还有 ${open.length} 个未回答问题`)
  const pending = valuesOf(st?.deliveries ?? {}).filter(
    (r) => (!r.projectId || r.projectId === p?.id) && PENDING_S.includes(r?.status),
  )
  if (pending.length) out.push(`还有 ${pending.length} 条投递未完成`)
  return out
}

export function retryDueMs(v) {
  if (v === null || v === undefined || v === '') return 0
  if (typeof v === 'number') return v
  const s = String(v).trim()
  return /^-?\d+(\.\d+)?$/.test(s) ? Number(s) : Date.parse(s)
}
const retryReady = (row, now) =>
  !row || (row.status === 'failed' && row.retryable === true && (row.attempts ?? 0) < 3 && retryDueMs(row.retryAt) <= now)
const noDeliver = (reason, extra = {}) => ({ deliver: false, reason, ...extra })

function visitChild(child, ctx) {
  const { state, project, taskOfChild, blocked, unmapped, ready } = ctx
  const seq = child?.lastSeq
  if (!child?.id || !Number.isSafeInteger(seq) || seq < 0 || child.tailType !== 'turn/end') return null
  const key = deliveryKeyOf(state?.rootSessionId, child.id, seq)
  const taskId = typeof taskOfChild === 'function' ? taskOfChild(child) : null
  if (!taskId) return effect(() => unmapped.push({ key, childId: child.id, lastSeq: seq }), null)
  const task = project.tasks.find((r) => r.id === taskId)
  if (blocked.has(taskId) || task?.status === 'verified' || !ready(key)) return null
  const boundAt = msOfStamp(task?.boundAt ?? task?.at ?? ''), endedAt = eventTime(child.lastEventAt)
  const lateBind = Number.isFinite(boundAt) && (!Number.isFinite(endedAt) || endedAt < boundAt)
  const reason = child.endReason === 'completed' ? 'child-turn-end' : 'child-turn-interrupted'
  const a = { deliver: true, reason, key, projectId: project.id, childId: child.id, childName: child.name ?? child.id }
  return merge(a, { lastSeq: seq, taskId, lateBind, tailType: child.tailType, endReason: child.endReason ?? 'unknown', unmapped })
}

const D_RULES_EARLY: any[] = [
  [(c) => !c.input.project, () => 'no-open-project'],
  [(c) => c.input.state?.stop, () => 'stopped'],
  [(c) => !c.input.leadTurnIdle, () => 'lead-busy'],
  [(c) => openQuestions(c.input.project).some((r) => !r.taskId), () => 'needs-user'],
]
export function decideContinuation(input: any) {
  const early = D_RULES_EARLY.find((r) => r[0]({ input }))
  if (early) return noDeliver(early[1]())
  const { state, project, children, taskOfChild } = input
  const blocked = blockedTaskIds(project), deliveries = state?.deliveries ?? {}
  const unmapped: any[] = [], now = input.now ?? Date.now()
  const ready = (key) => retryReady(deliveries[key], now)
  const hit = firstHit(children ?? [], (c) => visitChild(c, { state, project, taskOfChild, blocked, unmapped, ready }))
  if (hit) return hit
  const cont = project.continuation
  const ok = cont && (!cont.taskId || !blocked.has(cont.taskId)) && (project.tasks ?? []).some((t) => !blocked.has(t.id))
  const key = ok ? `${state.rootSessionId}:${project.id}:continue:${cont.revision}` : ''
  if (ok && ready(key)) return { deliver: true, reason: 'project-continuation', key, projectId: project.id, taskId: cont.taskId, unmapped }
  return noDeliver(blocked.size ? 'tasks-blocked' : unmapped.length ? 'unmapped-child' : 'nothing-new', { unmapped })
}

export function noteFor(input: any) {
  const { project, decision } = input
  const task = (project?.tasks ?? []).find((r) => r.id === decision.taskId)
  const head = decision.childId
    ? `[codenow 自动接续] 子会话 ${decision.childName ?? decision.childId} 本轮已结束（seq ${decision.lastSeq}，reason ${decision.endReason ?? 'unknown'}）；这不是完成验收的证明。`
    : `[codenow 自动接续] ${project.continuation?.reason ?? '恢复项目检查点'}。`
  const line2 = decision.taskId ? `对应任务：${decision.taskId}${task?.title ? `（${task.title}）` : ''}` : '继续项目内部验收。'
  const cp = (project.tasks ?? []).map((r) => `${r.id}=${r.status}（${r.owner || '未分派'}）`).join('；')
  return [head, line2, `当前目标：${project?.objective ?? ''}`, `检查点：${cp}`, `下一步：${project?.nextAction || NEXT_DEFAULT}`, NOTE_TAIL].join('\n')
}

export function deliveryNeedsRetry(row, nowMs, opts: any = {}) {
  if (!row?.messageId || !row?.key || Number(row.attempts ?? 0) >= (opts.maxAttempts ?? 3)) return false
  if (row.status === 'sending') {
    const at = msOfStamp(row.at)
    return Number.isFinite(at) ? nowMs - at > (opts.staleMs ?? 90_000) : true
  }
  if (row.status !== 'failed' && row.status !== 'unknown') return false
  const due = retryDueMs(row.retryAt)
  return !Number.isFinite(due) || due <= nowMs
}

export function markDelivery(st, row, status, error = undefined) {
  const key = row?.key
  if (!key) return null
  const deliveries = { ...(st.deliveries ?? {}) }, prev = deliveries[key] ?? {}
  const attempts = (prev.attempts ?? 0) + (status === 'sending' ? 1 : 0)
  const a = { key, rootSessionId: st.rootSessionId ?? null, projectId: row.projectId ?? prev.projectId ?? null }
  const childSessionId = row.childId ?? row.childSessionId ?? prev.childSessionId ?? null
  const lastEventSeq = row.lastSeq ?? row.lastEventSeq ?? prev.lastEventSeq ?? null
  const b = { childSessionId, lastEventSeq, taskId: row.taskId ?? prev.taskId ?? null }
  const messageId = row.messageId ?? prev.messageId ?? randomUUID()
  const c = { messageId, origin: row.origin ?? prev.origin ?? 'codenow', attempts, retryable: row.retryable ?? false }
  const retryAt = status === 'sending' ? null : (row.retryAt ?? prev.retryAt ?? null)
  const d = { retryAt, status, at: stampNow(), text: row.text ?? prev.text ?? null, error: error ? String(error) : null }
  deliveries[key] = merge(prev, a, b, c, d)
  st.deliveries = deliveries
  return deliveries[key]
}

const putMsg = (map, row, time, status) => (map.set(row.id, { id: row.id, source: row.source, time: eventTime(time), status }), undefined)
function spliceReceipt(splice, queues, messages, time) {
  const queue = queues[splice?.target], start = splice?.start, count = splice?.removedCount ?? 0
  const qlen = queue?.length ?? -1
  const ok = queue && Number.isSafeInteger(start) && start >= 0 && start + count <= qlen && start <= qlen
  need(ok && Number.isSafeInteger(count) && count >= 0 && Array.isArray(splice?.inserted), 'invalid-inbox-history')
  const status = splice.outcome === 'canceled' ? 'canceled' : 'claimed'
  queue.splice(start, count, ...splice.inserted).forEach((r) => messages.set(r.id, { ...messages.get(r.id), status }))
  splice.inserted.forEach((r) => {
    need(typeof r.id === 'string', 'invalid-inbox-message-id')
    putMsg(messages, r, time, 'sent')
  })
}

export function deliveryReceipts(events) {
  const queues = { 'next-turn': [], 'next-step': [] }, messages = new Map()
  for (const event of events) {
    if (event.type === 'agent/inbox/spliced') spliceReceipt(event.data, queues, messages, event.time)
    else if (event.type === 'user/message' && typeof event.data?.id === 'string') putMsg(messages, event.data, event.time, 'consumed')
  }
  return messages
}

export function receiptForChild(receipts, child) {
  const ended = eventTime(child.lastEventAt)
  if (!Number.isFinite(ended)) return null
  return [...receipts.values()].find((r) => r.source?.kind === 'subagent-settled' && safeRoot(r.source.senderSessionId) === safeRoot(child.id) && r.time >= ended) ?? null
}

function reconcileRow(row, receipts, now) {
  if (row.status === 'consumed' || row.status === 'canceled') return
  const receipt = row.messageId ? receipts?.get(row.messageId) : null
  if (receipt) {
    const claimed = receipt.status === 'claimed'
    return void Object.assign(row, { status: claimed ? 'unknown' : receipt.status, retryable: false, error: claimed ? RETRY_ERR : null })
  }
  if (!RECONCILE_S.includes(row.status)) return
  row.retryable = receipts !== null && !!row.messageId
  row.status = row.retryable ? 'failed' : 'unknown'
  row.retryAt ??= now + 8000 * Math.min(8, 2 ** (row.attempts ?? 0))
  row.error = row.retryable ? '完整日志中无入箱证据，可有限重试' : '缺少可靠入箱证据，等待对账'
}
export const reconcileDeliveries = (st, receipts, now = Date.now()) =>
  valuesOf(st.deliveries ?? {}).forEach((r) => reconcileRow(r, receipts, now))

const byStatusOf = (deliveries) =>
  deliveries.reduce((acc, row) => ((acc[row.status ?? 'unknown'] = (acc[row.status ?? 'unknown'] ?? 0) + 1), acc), {})
function projView(p, st) {
  if (!p) return null
  const tasks = p.tasks ?? [], stages = tasks.map((t) => ({ id: t.id, ...stageOfTask(t, p) }))
  const a = { id: p.id, objective: p.objective, scope: p.scope, nextAction: p.nextAction, createdAt: p.createdAt }
  const b = { cwd: p.cwd ?? null, cwdSource: p.cwdSource ?? null, deliveredAt: p.deliveredAt }
  const c = { acceptance: p.acceptance ?? [], tasks, stages, questions: p.questions ?? [] }
  const d = { openQuestions: openQuestions(p), verifications: p.verifications ?? [], deliverBlockers: p.deliveredAt ? [] : deliverBlockers(p, st) }
  return merge(a, b, c, d)
}
export function projectView(st, extra) {
  const p = currentProject(st) ?? st?.projects?.at(-1) ?? null
  const deliveries = valuesOf(st?.deliveries ?? {}).filter((r) => !r.projectId || r.projectId === p?.id)
  const unresolved = deliveries.filter((r) => ['failed', 'unknown', 'canceled'].includes(r.status))
  const deliv = { total: deliveries.length, byStatus: byStatusOf(deliveries), unresolved }
  const a = { version: AUTONOMY_VERSION, rootSessionId: st?.rootSessionId ?? null, present: extra?.present ?? false }
  return merge(a, { problem: extra?.problem ?? null, stopped: st?.stop ?? null, reconciliationProblem: st?.reconciliationProblem ?? null, project: projView(p, st), deliveries: deliv, unmapped: st?.unmapped ?? [] })
}
