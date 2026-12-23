/**
 * 系统提示注入的纯函数测试：派活开关文案、身份分流、工具可见性守卫。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import {
  CODENOW_POLICY,
  DISPATCH_ON,
  DISPATCH_OFF,
  TEAMMATE_LANGUAGE,
  policyText,
  sectionTextForMembership,
  toolVisibleToAgent,
  policyTextFor,
} from '../src/host/policy.ts'

test('policyText：开关打开用强制派活段，关闭用按需派活段', () => {
  const on = policyText(true)
  const off = policyText(false)
  assert.ok(on.includes(DISPATCH_ON))
  assert.ok(!on.includes(DISPATCH_OFF))
  assert.ok(off.includes(DISPATCH_OFF))
  assert.ok(!off.includes(DISPATCH_ON))
  // 只有派活段不同，其余正文逐字一致
  assert.equal(on.replace(DISPATCH_ON, 'X'), off.replace(DISPATCH_OFF, 'X'))
})

test('policyText：非 true 一律按关闭处理', () => {
  assert.equal(policyText(undefined), policyText(false))
  assert.equal(policyText('true'), policyText(false))
  assert.equal(policyText(1), policyText(false))
})

test('CODENOW_POLICY 保留占位派活段，模板里恰好一处', () => {
  assert.ok(CODENOW_POLICY.includes('**派活（默认必须）**'))
  assert.equal(CODENOW_POLICY.split('**派活（默认必须）**').length, 2)
})

test('sectionTextForMembership：lead 拿策略、teammate 拿英文语言段、其余为空', () => {
  assert.equal(sectionTextForMembership({ role: 'lead' }, true), policyText(true))
  assert.equal(sectionTextForMembership({ role: 'lead' }, false), policyText(false))
  assert.equal(sectionTextForMembership({ role: 'teammate' }, true), TEAMMATE_LANGUAGE)
  assert.equal(sectionTextForMembership({ role: 'teammate' }, false), TEAMMATE_LANGUAGE)
  assert.equal(sectionTextForMembership({ role: 'other' }, true), '')
  assert.equal(sectionTextForMembership(null, true), '')
  assert.equal(sectionTextForMembership(undefined, false), '')
})

test('TEAMMATE_LANGUAGE 全文是纯 ASCII（避免与宿主中文指令混杂编码问题）', () => {
  assert.match(TEAMMATE_LANGUAGE, /^[\x00-\x7f]*$/)
})

test('toolVisibleToAgent：get 返回对象才算可见；抛错/缺失/无 tools 都算不可见', () => {
  assert.equal(toolVisibleToAgent({ get: () => ({ name: 'codenow' }) }, {}), true)
  assert.equal(toolVisibleToAgent({ get: () => undefined }, {}), false)
  assert.equal(toolVisibleToAgent({ get: () => { throw new Error('ToolRegistryUnavailableError') } }, {}), false)
  assert.equal(toolVisibleToAgent(undefined, {}), false)
  assert.equal(toolVisibleToAgent({}, {}), false)
})

test('policyTextFor：没有 agent 或工具不可见时返回空串', () => {
  const visible = { get: () => ({ name: 'codenow' }) }
  const hidden = { get: () => undefined }
  assert.equal(policyTextFor(undefined, visible), '')
  assert.equal(policyTextFor({}, visible), '')
  assert.equal(policyTextFor({ agent: null, scope: {} }, visible), '')
  // 工具不可见：在取身份之前就短路，不需要真的 agent 对象
  assert.equal(policyTextFor({ agent: { fake: true }, scope: {} }, hidden), '')
  assert.equal(policyTextFor({ agent: { fake: true }, scope: {} }, undefined), '')
})
