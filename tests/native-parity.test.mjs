/**
 * JS ↔ Rust 原生核心差分测试：同一 fixture 在 CODENOW_NATIVE=0 与 =1 下输出必须逐字节一致。
 * 用子进程跑（native.ts 的加载结果按进程缓存，且 CODENOW_NATIVE 只在首次解析时读取）。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { writeFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tempDir, frame, frameBytes, writeFrames, ev } from './support/helpers.mjs'

const here = dirname(fileURLToPath(import.meta.url))
const child = join(here, 'support', 'parity-child.mjs')

function run(file, mode, native) {
  const env = { ...process.env, CODENOW_NATIVE: native }
  const out = execFileSync(process.execPath, [child, file, mode], { env, encoding: 'utf8' })
  return JSON.parse(out)
}

function both(file, mode = 'all') {
  const js = run(file, mode, '0')
  const nat = run(file, mode, '1')
  assert.equal(js.native, false, 'CODENOW_NATIVE=0 应禁用原生')
  assert.equal(nat.native, true, 'CODENOW_NATIVE=1 应加载原生核心（缺失则用例应显式失败）')
  return { js, nat }
}

function assertParity(js, nat) {
  assert.deepEqual(nat.loose, js.loose)
  assert.deepEqual(nat.strict, js.strict)
  assert.equal(nat.looseError !== null, js.looseError !== null, `loose 错误存在性不一致：js=${js.looseError} native=${nat.looseError}`)
  assert.equal(nat.strictError !== null, js.strictError !== null, `strict 错误存在性不一致：js=${js.strictError} native=${nat.strictError}`)
}

test('差分：多帧 + 混合事件类型 + 白名单过滤', () => {
  const dir = tempDir()
  const file = join(dir, 'multi.v4.jsonl.zstd')
  const f1 = [ev(1, 'session', { formatVersion: 4 }), ev(2, 'user/message', { text: '你好🌍' })].join('\n') + '\n'
  const f2 = [ev(3, 'tool/call', { name: 'codenow', args: { a: 1 } }), ev(4, 'assistant/message', { text: 'line\\nwith\\"quote' })].join('\n') + '\n'
  const f3 = ev(5, 'team/task', { id: 't1', title: '任务' }) + '\n'
  writeFrames(file, [frame(f1), frame(f2), frame(f3)])

  for (const mode of ['all', 'msg', 'coord']) {
    const { js, nat } = both(file, mode)
    assertParity(js, nat)
    assert.equal(js.looseError, null)
    assert.equal(js.strictError, null)
    if (mode === 'msg') assert.deepEqual(js.loose.map((e) => e.seq), [2, 4])
    if (mode === 'coord') assert.deepEqual(js.loose.map((e) => e.seq), [3, 5])
  }
})

test('差分：UTF-8 多字节字符被帧边界切开', () => {
  const dir = tempDir()
  const file = join(dir, 'utf8.v4.jsonl.zstd')
  const line = ev(1, 'user/message', { text: '汉字与 emoji 混合 🚀 测试' }) + '\n'
  const bytes = Buffer.from(line, 'utf8')
  let cut = bytes.length >> 1
  while ((bytes[cut] & 0xc0) === 0x80) cut += 1
  writeFileSync(file, Buffer.concat([frameBytes(bytes.subarray(0, cut)), frameBytes(bytes.subarray(cut))]))
  const { js, nat } = both(file, 'msg')
  assertParity(js, nat)
  assert.equal(js.loose.length, 1)
  assert.equal(js.loose[0].data.text, '汉字与 emoji 混合 🚀 测试')
})

test('差分：尾行半截 JSON（完整帧内）两边都跳过', () => {
  const dir = tempDir()
  const file = join(dir, 'partial.v4.jsonl.zstd')
  const text = ev(1, 'user/message', { text: 'ok' }) + '\n' + '{"seq":2,"type":"user/message","data":{"text":"半截'
  writeFrames(file, [frame(text)])
  const { js, nat } = both(file, 'msg')
  assertParity(js, nat)
  assert.deepEqual(js.loose.map((e) => e.seq), [1])
  assert.notEqual(js.strictError, null, '严格模式必须拒绝半截 JSON 行')
})

test('差分：撕裂尾帧两边都抛错', () => {
  const dir = tempDir()
  const file = join(dir, 'torn.v4.jsonl.zstd')
  const f = frame(ev(1, 'user/message', { text: 'ok' }) + '\n')
  writeFileSync(file, Buffer.concat([f, frame(ev(2, 'assistant/message', { text: 'x' }) + '\n').subarray(0, 6)]))
  const { js, nat } = both(file, 'msg')
  assertParity(js, nat)
  assert.notEqual(js.looseError, null)
  assert.notEqual(js.strictError, null)
})

test('差分：空文件与空行', () => {
  const dir = tempDir()
  const empty = join(dir, 'empty.v4.jsonl.zstd')
  writeFileSync(empty, Buffer.alloc(0))
  const a = both(empty, 'all')
  assertParity(a.js, a.nat)
  assert.deepEqual(a.js.loose, [])

  const blanks = join(dir, 'blanks.v4.jsonl.zstd')
  writeFrames(blanks, [frame('\n\n' + ev(1, 'user/message', { text: 'a' }) + '\n\n' + ev(2, 'user/message', { text: 'b' }) + '\n\n')])
  const b = both(blanks, 'all')
  assertParity(b.js, b.nat)
  assert.deepEqual(b.js.loose.map((e) => e.seq), [1, 2])
})

test('差分：大文本多帧（跨 100 帧）', () => {
  const dir = tempDir()
  const file = join(dir, 'big.v4.jsonl.zstd')
  const frames = []
  for (let i = 0; i < 100; i += 1) {
    frames.push(frame(ev(i, 'assistant/message', { text: 'x'.repeat(2000) + i }) + '\n'))
  }
  writeFrames(file, frames)
  const { js, nat } = both(file, 'all')
  assertParity(js, nat)
  assert.equal(js.loose.length, 100)
})
