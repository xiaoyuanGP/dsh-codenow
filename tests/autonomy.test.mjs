/**
 * 自主协作状态机纯函数测试：项目开档、任务校验、阻塞传播、交付门禁、续跑判定、投递重试。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import {
  safeRoot,
  storePath,
  emptyState,
  openProject,
  upsertTask,
  blockedTaskIds,
  deliverBlockers,
  decideContinuation,
  deliveryNeedsRetry,
  deliveryKeyOf,
  setStop,
} from '../src/host/autonomy.ts'

test('safeRoot：补/去 session- 前缀，拒绝非法字符与超长', () => {
  assert.equal(safeRoot('abc-123'), 'session-abc-123')
  assert.equal(safeRoot('session-abc-123'), 'session-abc-123')
  assert.equal(safeRoot(''), null)
  assert.equal(safeRoot(null), null)
  assert.equal(safeRoot('a/b'), null)
  assert.equal(safeRoot('a'.repeat(129)), null)
  assert.equal(safeRoot('a'.repeat(128)), 'session-' + 'a'.repeat(128))
})

test('storePath：按 root 分文件，非法 root 返回 null，路径不逃出目录', () => {
  const p = storePath('C:\\dsh', 'abc')
  assert.equal(p, join('C:\\dsh', 'storages', 'codenow-autonomy', 'session-abc', 'state.v1.json'))
  assert.equal(storePath('C:\\dsh', '../x'), null)
  assert.equal(storePath('C:\\dsh', ''), null)
})

test('openProject：objective 与 acceptance 必填；重复同项目幂等；不同项目报 already-open', () => {
  const state = emptyState('session-root')
  assert.throws(() => openProject(state, { acceptance: ['a'] }), /objective-required/)
  assert.throws(() => openProject(state, { objective: 'x' }), /acceptance-required/)
  const p = openProject(state, { objective: '做审计', acceptance: ['产物齐备'], scope: '只读' })
  assert.equal(p.objective, '做审计')
  assert.deepEqual(p.acceptance, [{ text: '产物齐备', evidence: '' }])
  assert.equal(p.status, 'open')
  assert.equal(state.projects.length, 1)
  // 相同 objective/scope/acceptance → 返回原项目
  const again = openProject(state, { objective: '做审计', acceptance: ['产物齐备'], scope: '只读' })
  assert.equal(again, p)
  assert.equal(state.projects.length, 1)
  // 不同项目 → 拒绝覆盖
  assert.throws(() => openProject(state, { objective: '另一个', acceptance: ['x'] }), /project-already-open/)
})

test('upsertTask：校验 id / status / 依赖存在性 / 循环依赖 / verified 必须走复核', () => {
  const state = emptyState('session-root')
  const project = openProject(state, { objective: 'o', acceptance: ['a'] })
  assert.throws(() => upsertTask(project, { title: 'x' }), /task-id-required/)
  assert.throws(() => upsertTask(project, { id: 't1', status: 'weird' }), /task-status-invalid/)
  assert.throws(() => upsertTask(project, { id: 't1', status: 'verified' }), /verify-required/)
  assert.throws(() => upsertTask(project, { id: 't1', dependsOn: ['missing'] }), /task-dependency-invalid/)

  const t1 = upsertTask(project, { id: 't1', title: '任务一' })
  assert.equal(t1.status, 'pending')
  const t2 = upsertTask(project, { id: 't2', dependsOn: ['t1'] })
  assert.deepEqual(t2.dependsOn, ['t1'])
  // 循环依赖
  assert.throws(() => upsertTask(project, { id: 't1', dependsOn: ['t2'] }), /task-dependency-cycle/)
  // 自依赖
  assert.throws(() => upsertTask(project, { id: 't1', dependsOn: ['t1'] }), /task-dependency-invalid/)
})

test('blockedTaskIds：blocker / blocked 状态 / 未回答问题 / 依赖传递', () => {
  const state = emptyState('session-root')
  const project = openProject(state, { objective: 'o', acceptance: ['a'] })
  upsertTask(project, { id: 'a', status: 'in_progress' })
  upsertTask(project, { id: 'b', dependsOn: ['a'] })
  upsertTask(project, { id: 'c', dependsOn: ['b'] })
  upsertTask(project, { id: 'd', blocker: { kind: 'env', detail: '缺凭据' } })
  upsertTask(project, { id: 'e' })

  // 初始：只有 d 自己阻塞（blocker 存在）
  let blocked = blockedTaskIds(project)
  assert.equal(blocked.has('d'), true)
  assert.equal(blocked.has('a'), false)
  assert.equal(blocked.has('b'), false)
  assert.equal(blocked.has('e'), false)

  // a 变 blocked 后 b、c 沿依赖链传递阻塞
  upsertTask(project, { id: 'a', status: 'blocked' })
  blocked = blockedTaskIds(project)
  assert.deepEqual([...blocked].sort(), ['a', 'b', 'c', 'd'])

  // 未回答问题（无 taskId）→ 全部任务阻塞
  project.questions.push({ id: 'q1', text: '缺业务定义', status: 'open', at: 'x' })
  blocked = blockedTaskIds(project)
  assert.equal(blocked.size, 5)
})

test('deliverBlockers：验收证据、任务未复核、缺独立来源、未完成投递都要报', () => {
  const state = emptyState('session-root')
  state.deliveries = { k1: { status: 'pending', projectId: 'p1' } }
  const project = openProject(state, { objective: 'o', acceptance: ['a', { text: 'b', evidence: '已验' }] })
  upsertTask(project, { id: 't1', owner: 'backend', ownerSessionId: 'session-child1' })

  const blockers = deliverBlockers(project, state)
  assert.ok(blockers.some((b) => b.includes('验收条件缺证据：a')))
  assert.ok(blockers.some((b) => b.includes('任务 t1 未通过复核')))
  assert.ok(blockers.some((b) => b.includes('任务 t1 没有复核记录')))
  assert.ok(blockers.some((b) => b.includes('条投递未完成')))

  // 验收证据补齐后不再报该条
  project.acceptance[0].evidence = '已验'
  assert.ok(!deliverBlockers(project, state).some((b) => b.includes('缺证据')))
})

test('deliverBlockers：env 阻塞的任务不挡交付', () => {
  const state = emptyState('session-root')
  state.deliveries = {}
  const project = openProject(state, { objective: 'o', acceptance: [{ text: 'a', evidence: 'e' }] })
  upsertTask(project, { id: 't1', owner: 'x', ownerSessionId: 'session-c1', status: 'blocked', blocker: { kind: 'env', detail: '缺 token' } })
  const blockers = deliverBlockers(project, state)
  // 只剩「产物不可核验」等产物相关条目；状态类阻断不再出现
  assert.ok(!blockers.some((b) => b.includes('未通过复核')))
})

test('decideContinuation：无项目 / 已停止 / lead 忙 / 需用户回答 四种短路', () => {
  const state = emptyState('session-root')
  assert.equal(decideContinuation({ state, project: null }).reason, 'no-open-project')

  const project = openProject(state, { objective: 'o', acceptance: ['a'] })
  setStop(state, { reason: '等用户' })
  assert.equal(decideContinuation({ state, project, leadTurnIdle: true, children: [] }).reason, 'stopped')
  state.stop = null

  assert.equal(decideContinuation({ state, project, leadTurnIdle: false, children: [] }).reason, 'lead-busy')

  project.questions.push({ id: 'q1', text: '缺业务定义', status: 'open', at: 'x' })
  assert.equal(decideContinuation({ state, project, leadTurnIdle: true, children: [] }).reason, 'needs-user')
})

test('decideContinuation：只认 turn/end 的子智能体收尾；无任务映射记 unmapped', () => {
  const state = emptyState('session-root')
  const project = openProject(state, { objective: 'o', acceptance: ['a'] })
  upsertTask(project, { id: 't1', status: 'in_progress', childSessionId: 'session-c1', ownerSessionId: 'session-c1' })

  // session/end-seed 不算完成
  const seed = decideContinuation({
    state, project, leadTurnIdle: true,
    children: [{ id: 'session-c1', lastSeq: 5, tailType: 'session/end-seed' }],
    taskOfChild: () => 't1',
  })
  assert.equal(seed.deliver, false)

  // turn/end 但没有任务映射 → unmapped-child
  const unmapped = decideContinuation({
    state, project, leadTurnIdle: true,
    children: [{ id: 'session-c2', lastSeq: 7, tailType: 'turn/end' }],
    taskOfChild: () => null,
  })
  assert.equal(unmapped.reason, 'unmapped-child')
  assert.equal(unmapped.unmapped.length, 1)
  assert.equal(unmapped.unmapped[0].key, deliveryKeyOf('session-root', 'session-c2', 7))
})

test('deliveryNeedsRetry：failed/unknown 按 retryAt 到期重试，sending 超时才重试，满 3 次不再试', () => {
  const now = 1_700_000_000_000
  const base = { key: 'k', messageId: 'm', attempts: 0 }
  assert.equal(deliveryNeedsRetry(null, now), false)
  assert.equal(deliveryNeedsRetry({ key: 'k' }, now), false) // 缺 messageId
  assert.equal(deliveryNeedsRetry({ ...base, status: 'sent' }, now), false)
  assert.equal(deliveryNeedsRetry({ ...base, status: 'pending' }, now), false)
  assert.equal(deliveryNeedsRetry({ ...base, status: 'failed' }, now), true)
  assert.equal(deliveryNeedsRetry({ ...base, status: 'unknown' }, now), true)
  assert.equal(deliveryNeedsRetry({ ...base, status: 'failed', retryAt: new Date(now + 60_000).toISOString() }, now), false)
  assert.equal(deliveryNeedsRetry({ ...base, status: 'failed', retryAt: new Date(now - 1).toISOString() }, now), true)
  assert.equal(deliveryNeedsRetry({ ...base, status: 'failed', attempts: 3 }, now), false)
  assert.equal(deliveryNeedsRetry({ ...base, status: 'sending', attempts: 1, at: new Date(now - 10_000).toISOString() }, now), false)
  assert.equal(deliveryNeedsRetry({ ...base, status: 'sending', attempts: 1, at: new Date(now - 120_000).toISOString() }, now), true)
})
