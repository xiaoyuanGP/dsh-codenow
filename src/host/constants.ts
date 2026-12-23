import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

// 源码模式位于 src/host/（上两级是包根），打包产物位于包根；两者统一解析到包根，避免直接 import TS 源码时找不到 assets/bin。
const moduleDir = dirname(fileURLToPath(import.meta.url))
export const HERE = existsSync(join(moduleDir, 'assets', 'roles')) ? moduleDir : dirname(dirname(moduleDir))
export const ROLES_DIR = join(HERE, 'assets', 'roles')
// 公共分析与实施规范：不是岗位，不进岗位列表，由 roleText 前置到每份岗位全文之前。
export const COMMON_ROLE_FILE = join(ROLES_DIR, '_common.md')
export const DSH_HOME = process.env.DSH_HOME || join(homedir(), '.dsh')
export const RPC_PREFIX = '/codenow'
export const ENDPOINT_PATTERN = /^[A-Za-z0-9_$.-]+$/
export const ZSTD_MAGIC = 4247762216 // zstd 帧起始 0xFD2FB528，落盘即 28 B5 2F FD（小端）
export const ZSTD_MAGIC_BYTES = Buffer.from([0x28, 0xb5, 0x2f, 0xfd])
export const HEAD_BYTES = 64 * 1024
export const TAIL_BYTES = 64 * 1024
export const BOOT_LOG = join(DSH_HOME, 'codenow-boot.log')
export const TRASH_ROOT = join(DSH_HOME, 'codenow-trash')
// 隔离区保留期：搬进去的子会话目录在这里放 30 天，过期才真删（删除不可逆）。
export const SWEEP_RETENTION_MS = 30 * 24 * 60 * 60 * 1000
