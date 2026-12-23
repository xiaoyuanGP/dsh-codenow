/**
 * 测试夹具：临时目录 + 多帧 zstd 会话日志的构造器。
 */
import { zstdCompressSync } from 'node:zlib'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

export function tempDir(prefix = 'codenow-test-') {
  return mkdtempSync(join(tmpdir(), prefix))
}

/** 把一段文本压成一帧 zstd（多帧串联即 DSH 的会话日志格式）。 */
export function frame(text) {
  return zstdCompressSync(Buffer.from(text, 'utf8'))
}

/** 把字节压成一帧（用于跨帧切 UTF-8 字符的边界用例）。 */
export function frameBytes(bytes) {
  return zstdCompressSync(bytes)
}

export function writeFrames(file, frames) {
  writeFileSync(file, Buffer.concat(frames))
}

export function ev(seq, type, data = {}) {
  return JSON.stringify({ seq, time: 1_700_000_000_000 + seq, type, data })
}
