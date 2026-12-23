/**
 * 原生核心加载器（Rust / Node-API）。
 *
 * 开关 `CODENOW_NATIVE`：
 *   - `auto`（默认）：存在且 ABI 匹配就加载，否则静默回退 JS；
 *   - `0` / `off`：强制 JS 实现；
 *   - `1` / `on`：强制原生，加载失败时在 trace 里留痕并回退（不阻塞宿主）。
 *
 * 路径：构建产物 `index.js` 位于插件根，故原生模块固定放在 `native/prebuilds/<platform>-<arch>/codenow-core.node`。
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
  const rel = join('native', 'prebuilds', `${process.platform}-${process.arch}`, 'codenow-core.node')
  // 构建产物 index.js 在插件根（here 即根）；直接跑 TS 源码（src/host/native.ts）时向上两级找插件根。
  const root = join(here, rel)
  return existsSync(root) ? root : join(here, '..', '..', rel)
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
    if (!existsSync(file)) throw new Error(`missing ${file}`)
    const require = createRequire(import.meta.url)
    const mod = require(file)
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
