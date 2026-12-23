/**
 * 原生核心加载器（Rust / Node-API）。
 * `CODENOW_NATIVE`：`auto`（默认）/ `0`、`off`（强制 JS）/ `1`、`on`（强制原生，失败回退 JS 并 trace）。
 * 优先加载 `codenow-core-v2.node`（支持被占用旧 `codenow-core.node` 原地并存升级），找不到再读 `codenow-core.node`。
 */
import { createRequire } from 'node:module'
import { existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { trace, errorMessage } from './util.ts'

export const NATIVE_ABI = 1

let cached: any = null

export function nativePath() {
  const here = dirname(fileURLToPath(import.meta.url))
  const rel = join('native', 'prebuilds', `${process.platform}-${process.arch}`)
  const roots = [here, join(here, '..', '..')]
  for (const name of ['codenow-core-v2.node', 'codenow-core.node']) {
    for (const root of roots) {
      const file = join(root, rel, name)
      if (existsSync(file)) return file
    }
  }
  return join(here, rel, 'codenow-core.node')
}

/** 返回原生模块对象；不可用（关闭/缺失/ABI 不符/加载抛错）返回 false。结果只解析一次。 */
export function nativeCore() {
  if (cached !== null) return cached
  const mode = String(process.env.CODENOW_NATIVE ?? 'auto').trim().toLowerCase()
  if (mode === '0' || mode === 'off' || mode === 'false') {
    cached = false
    return cached
  }
  try {
    const file = nativePath()
    const mod = createRequire(import.meta.url)(file)
    if (typeof mod?.nativeAbi !== 'function' || mod.nativeAbi() !== NATIVE_ABI) throw new Error(`abi mismatch (want ${NATIVE_ABI})`)
    if (typeof mod.readSessionLines !== 'function') throw new Error('readSessionLines export missing')
    cached = mod
    trace(`native core loaded abi=${NATIVE_ABI} file=${file}`)
  } catch (error) {
    cached = false
    trace(`native core unavailable, using JS: ${errorMessage(error)}`)
  }
  return cached
}
