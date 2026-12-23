/**
 * 协调视图与 chat 分页的纯函数测试。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { toCoordination, chatLimit, chatValue, COORDINATION_TOOLS } from '../src/host/coordination.ts'

function event(seq, type, data) {
  return { seq, time: 1_700_000_000_000 + seq, type, data }
}

test('toCoordination：todo/write 取最后一次的列表', () => {
  const out = toCoordination([
    event(1, 'todo/write', { todos: [{ content: 'a', status: 'pending' }] }),
    event(2, 'todo/write', { todos: [{ content: 'a', status: 'completed' }, { content: 'b', status: 'in_progress' }] }),
  ])
  assert.deepEqual(out.todos, [
    { content: 'a', status: 'completed' },
    { content: 'b', status: 'in_progress' },
  ])
})

test('toCoordination：team/task 按 revision 取最新，过滤 deleted', () => {
  const out = toCoordination([
    event(1, 'team/task', { task: { id: 't1', revision: 1, subject: '旧标题', status: 'pending' } }),
    event(2, 'team/task', { task: { id: 't1', revision: 2, subject: '新标题', status: 'in_progress' } }),
    event(3, 'team/task', { task: { id: 't2', revision: 1, subject: '将被删', status: 'pending' } }),
    event(4, 'team/task', { task: { id: 't2', revision: 2, subject: '将被删', status: 'deleted' } }),
  ])
  assert.equal(out.tasks.length, 1)
  assert.equal(out.tasks[0].id, 't1')
  assert.equal(out.tasks[0].subject, '新标题')
  assert.equal(out.tasks[0].status, 'in_progress')
})

test('toCoordination：没有权威任务事件时用 team_task_create 工具调用兜底', () => {
  const out = toCoordination([
    event(1, 'tool/call', { name: 'team_task_create', arguments: JSON.stringify({ subject: '写测试', description: '覆盖边界', blocked_by: ['t0'] }) }),
  ])
  assert.equal(out.tasks.length, 1)
  assert.equal(out.tasks[0].subject, '写测试')
  assert.equal(out.tasks[0].status, '')
  assert.deepEqual(out.tasks[0].blockedBy, ['t0'])
})

test('toCoordination：team/member 与派活工具调用都进 teammates；非协调工具不进 actions', () => {
  const out = toCoordination([
    event(1, 'team/member', { member: { name: 'backend-engineer', description: '后端', phase: 'working' } }),
    event(2, 'tool/call', { name: 'subagent', arguments: JSON.stringify({ name: 'test-engineer', description: '测试' }) }),
    event(3, 'tool/call', { name: 'bash', arguments: JSON.stringify({ command: 'ls' }) }),
    event(4, 'tool/call', { name: 'send_message', arguments: JSON.stringify({ agent: 'test-engineer', message: 'hello' }) }),
  ])
  assert.deepEqual(out.teammates.map((t) => t.name).sort(), ['backend-engineer', 'test-engineer'])
  assert.deepEqual(out.actions.map((a) => a.name), ['subagent', 'send_message'])
  assert.equal(out.actions[1].target, 'test-engineer')
  assert.equal(out.actions[1].summary, 'hello')
  // 非协调工具被忽略
  assert.ok(!out.actions.some((a) => a.name === 'bash'))
})

test('toCoordination：tool/call 参数不是合法 JSON 时按空参数处理，不抛错', () => {
  const out = toCoordination([event(1, 'tool/call', { name: 'send_message', arguments: '{bad json' })])
  assert.equal(out.actions.length, 1)
  assert.equal(out.actions[0].target, '')
  assert.equal(out.actions[0].summary, '')
})

test('COORDINATION_TOOLS 只认协调类工具', () => {
  for (const name of ['team_task_create', 'team_task_list', 'subagent', 'subagent_fork', 'send_message', 'wait_agent', 'list_agents']) {
    assert.ok(COORDINATION_TOOLS.test(name), name)
  }
  for (const name of ['bash', 'read', 'write', 'codenow', 'web_search', 'team_task_other']) {
    assert.ok(!COORDINATION_TOOLS.test(name), name)
  }
})

test('chatLimit：默认 50、上限 500、非法值退回默认', () => {
  assert.equal(chatLimit(undefined), 50)
  assert.equal(chatLimit(null), 50)
  assert.equal(chatLimit(''), 50)
  assert.equal(chatLimit(0), 50)
  assert.equal(chatLimit(-3), 50)
  assert.equal(chatLimit(1.5), 50)
  assert.equal(chatLimit('abc'), 50)
  assert.equal(chatLimit(20), 20)
  assert.equal(chatLimit('30'), 30)
  assert.equal(chatLimit(9999), 500)
})

test('chatValue：切片、hasMore、oldestSeq 三个口径', () => {
  const pool = [1, 2, 3, 4, 5].map((seq) => ({ seq, text: `m${seq}` }))
  const full = chatValue(pool, 3, 5)
  assert.deepEqual(full.value.messages.map((m) => m.seq), [3, 4, 5])
  assert.equal(full.value.hasMore, true)
  assert.equal(full.value.oldestSeq, 3)

  const tailUnknown = chatValue(pool, 3, null)
  assert.equal(tailUnknown.value.hasMore, true)
  assert.equal(tailUnknown.value.oldestSeq, 3)

  const all = chatValue(pool, 10, 5)
  assert.equal(all.value.messages.length, 5)
  assert.equal(all.value.hasMore, false)
  assert.equal(all.value.oldestSeq, 1)

  const empty = chatValue([], 10, 0)
  assert.deepEqual(empty.value.messages, [])
  assert.equal(empty.value.hasMore, false)
  assert.equal(empty.value.oldestSeq, null)
})
