/**
 * 会话日志解码与事件读取的边界测试（node --test）。
 * 覆盖：多帧拼接、跨帧 UTF-8、撕裂尾帧、尾行半截 JSON、类型白名单、头部首事件。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tempDir, frame, frameBytes, writeFrames, ev } from './support/helpers.mjs'
import {
  zstdFrameRanges,
  decodeSessionFrames,
  decodeSession,
  readSessionEvents,
  readSessionHead,
} from '../src/host/session.ts'

test('zstdFrameRanges 切出连续的多帧区间', () => {
  const frames = [frame('a\n'), frame('b\n'), frame('c\n')]
  const buf = Buffer.concat(frames)
  const { ranges, torn } = zstdFrameRanges(buf)
  assert.equal(torn, undefined)
  assert.equal(ranges.length, 3)
  assert.equal(ranges[0].start, 0)
  assert.equal(ranges[0].end, frames[0].length)
  assert.equal(ranges[1].start, frames[0].length)
  assert.equal(ranges[2].end, buf.length)
  assert.equal(decodeSession(buf), 'a\nb\nc\n')
})

test('撕裂尾帧：宽松解码给出已解部分并上报 torn，严格解码抛错', () => {
  const first = frame('{"seq":1,"type":"user/message"}\n')
  const second = frame('{"seq":2,"type":"assistant/message"}\n')
  const tornBuf = Buffer.concat([first, second.subarray(0, second.length - 5)])
  const { ranges, torn } = zstdFrameRanges(tornBuf)
  assert.equal(ranges.length, 1)
  assert.equal(torn, first.length)
  const loose = decodeSessionFrames(tornBuf)
  assert.equal(loose.text, '{"seq":1,"type":"user/message"}\n')
  assert.equal(loose.torn, first.length)
  assert.throws(() => decodeSession(tornBuf), /断裂/)
})

test('尾部残留 1–3 字节也算 torn（正在追加的帧头）', () => {
  const buf = Buffer.concat([frame('x\n'), Buffer.from([0x28, 0xb5])])
  const { ranges, torn } = zstdFrameRanges(buf)
  assert.equal(ranges.length, 1)
  assert.equal(torn, buf.length - 2)
})

test('非 zstd 字节流不抛错，报 torn=0', () => {
  const buf = Buffer.from('not a zstd stream at all')
  const { ranges, torn } = zstdFrameRanges(buf)
  assert.equal(ranges.length, 0)
  assert.equal(torn, 0)
  assert.throws(() => decodeSession(buf), /断裂/)
})

test('UTF-8 多字节字符被帧边界切开仍能正确拼接', () => {
  const text = '{"seq":1,"type":"user/message","data":{"text":"你好，世界🌍"}}\n'
  const bytes = Buffer.from(text, 'utf8')
  // 在第一个汉字中间（字节 40 附近）切开，确保切在多字节序列内部
  let cut = 40
  while ((bytes[cut] & 0xc0) === 0x80) cut += 1
  const buf = Buffer.concat([frameBytes(bytes.subarray(0, cut)), frameBytes(bytes.subarray(cut))])
  assert.equal(decodeSession(buf), text)
})

test('readSessionEvents 按类型白名单过滤并跳过半截尾行', () => {
  const dir = tempDir()
  const file = join(dir, 'session.v4.jsonl.zstd')
  const lines = [
    ev(1, 'session', { formatVersion: 4 }),
    ev(2, 'user/message', { text: 'hi' }),
    ev(3, 'tool/call', { name: 'x' }),
    ev(4, 'assistant/message', { text: 'yo' }),
    '{"seq":5,"type":"assistant/message","data":{"text":"半截',
  ].join('\n')
  writeFileSync(file, frame(lines))
  const only = readSessionEvents(file, new Set(['user/message', 'assistant/message']))
  assert.deepEqual(only.map((e) => e.seq), [2, 4])
  const all = readSessionEvents(file)
  assert.deepEqual(all.map((e) => e.seq), [1, 2, 3, 4])
})

test('readSessionEvents 空文件返回空数组', () => {
  const dir = tempDir()
  const file = join(dir, 'empty.v4.jsonl.zstd')
  writeFrames(file, [])
  assert.deepEqual(readSessionEvents(file, new Set(['user/message'])), [])
})

test('readSessionEvents 撕裂文件抛错（宽松与原生路径同语义）', () => {
  const dir = tempDir()
  const file = join(dir, 'torn.v4.jsonl.zstd')
  const full = frame(ev(1, 'user/message', { text: 'x' }) + '\n')
  writeFileSync(file, full.subarray(0, full.length - 3))
  assert.throws(() => readSessionEvents(file, new Set(['user/message'])))
})

test('readSessionHead 读出首个 session 事件', () => {
  const dir = tempDir()
  const file = join(dir, 'head.v4.jsonl.zstd')
  writeFrames(file, [
    frame(ev(1, 'session', { formatVersion: 4, cwd: 'D:\\work' }) + '\n'),
    frame(ev(2, 'user/message', { text: 'hi' }) + '\n'),
  ])
  const head = readSessionHead(file)
  assert.equal(head.type, 'session')
  assert.equal(head.data.formatVersion, 4)
  assert.equal(head.data.cwd, 'D:\\work')
})

test('readSessionHead 首事件不是 session 时返回空对象', () => {
  const dir = tempDir()
  const file = join(dir, 'nosession.v4.jsonl.zstd')
  writeFrames(file, [frame(ev(1, 'user/message', { text: 'hi' }) + '\n')])
  assert.deepEqual(readSessionHead(file), {})
})
