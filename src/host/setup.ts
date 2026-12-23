import { HERE, DSH_HOME } from './constants.ts'
import { trace, fail, errorMessage, hashFile, listDirs, readJsonFile, writeJsonFile, copyTree } from './util.ts'
import { hostCapabilities } from './session.ts'
import { copyFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'

// ---- 内置资源：技能 / MCP 桥 / Blender addon ------------------------------------
// 目标：别人装了插件就有 Blender 能力，不用自己去 clone 技能、不用装 Python 包。
// 技能与桥在插件包里，addon 也在包里；写用户目录只有两处（技能目录、Blender addon 目录），
// 都走幂等 + 显式触发，装了什么写在返回值里，不靠"没报错"猜。
export const BUNDLED_SKILLS = join(HERE, 'assets', 'skills')
export const BUNDLED_ADDON = join(HERE, 'assets', 'blender-addon', 'blender_mcp_addon')
export const BRIDGE_FILE = join(HERE, 'bin', 'blender-mcp-server.mjs')
export const SKILLS_ROOT = join(DSH_HOME, 'skills')
export const SKILL_MANIFEST = join(SKILLS_ROOT, '.codenow-skills.json')
export const MCP_CONFIG = join(DSH_HOME, 'mcp-manager.json')
export const MCP_SERVER_NAME = 'codenow-blender'

// 技能内容用 SKILL.md 的哈希判断版本：技能真正的正文就是它，改了就重装一次。
export function bundledSkills() {
  return listDirs(BUNDLED_SKILLS)
    .map((name) => ({ name, src: join(BUNDLED_SKILLS, name), hash: hashFile(join(BUNDLED_SKILLS, name, 'SKILL.md')) }))
    .filter((skill) => skill.hash !== '')
}

export function installBundledSkills() {
  const skills = bundledSkills()
  if (skills.length === 0) return { installed: [], skipped: [], reason: '插件包里没有内置技能' }
  const manifest = readJsonFile(SKILL_MANIFEST) ?? { version: 1, skills: {} }
  const installed = []
  const skipped = []
  for (const skill of skills) {
    const dest = join(SKILLS_ROOT, skill.name)
    const upToDate = manifest.skills?.[skill.name]?.hash === skill.hash && existsSync(join(dest, 'SKILL.md'))
    if (upToDate) {
      skipped.push(skill.name)
      continue
    }
    copyTree(skill.src, dest)
    manifest.skills = { ...(manifest.skills ?? {}), [skill.name]: { hash: skill.hash, at: new Date().toISOString() } }
    installed.push(skill.name)
  }
  if (installed.length > 0) writeJsonFile(SKILL_MANIFEST, manifest)
  return { installed, skipped }
}

// Blender 各版本的 addon 目录：只探测存在 blender_mcp_addon 的那些，没装过的不瞎猜。
export function blenderAddonDirs() {
  const base = process.env.APPDATA ? join(process.env.APPDATA, 'Blender Foundation', 'Blender') : ''
  if (base === '') return []
  return listDirs(base)
    .map((version) => ({ version, dir: join(base, version, 'scripts', 'addons', 'blender_mcp_addon') }))
    .filter((row) => existsSync(join(row.dir, '__init__.py')))
}

export function blenderVersions() {
  const base = process.env.APPDATA ? join(process.env.APPDATA, 'Blender Foundation', 'Blender') : ''
  return base === '' ? [] : listDirs(base)
}

export function mcpEntry() {
  const config = readJsonFile(MCP_CONFIG)
  const servers = config?.servers
  if (!Array.isArray(servers)) return null
  return servers.find((row) => row?.serverName === MCP_SERVER_NAME) ?? null
}

// 只读：告诉面板"缺什么"，不改任何东西（Q3：装不装由用户点）。
export function setupStatus() {
  // 宿主能力跟着一起吐，面板能直接看出当前 rc 缺了什么。
  const host = hostCapabilities()
  const entry = mcpEntry()
  return {
    skills: {
      root: SKILLS_ROOT,
      items: bundledSkills().map((skill) => ({
        name: skill.name,
        installed: existsSync(join(SKILLS_ROOT, skill.name, 'SKILL.md')),
      })),
    },
    mcp: {
      name: MCP_SERVER_NAME,
      bridge: existsSync(BRIDGE_FILE),
      registered: Boolean(entry),
      enabled: entry?.enabled === true,
    },
    blender: {
      versions: blenderVersions(),
      addons: blenderAddonDirs().map((row) => row.version),
      bundled: existsSync(join(BUNDLED_ADDON, '__init__.py')),
    },
    host,
  }
}

// 写操作 1：把 MCP 条目注册进 mcp-manager.json（先备份，结构不符就拒绝，不硬写）。
export function installMcpEntry() {
  if (!existsSync(BRIDGE_FILE)) return fail('bridge-missing', '插件包里的 MCP 桥文件不存在，无法注册')
  const config = readJsonFile(MCP_CONFIG)
  if (!config || !Array.isArray(config.servers)) {
    return fail('mcp-config-unknown', `mcp-manager.json 不存在或 servers 不是数组：${MCP_CONFIG}`)
  }
  const command = /node(\.exe)?$/i.test(process.execPath) ? process.execPath : 'node'
  const entry = { serverName: MCP_SERVER_NAME, transport: 'stdio', command, args: [BRIDGE_FILE], env: {}, cwd: HERE, enabled: true }
  const index = config.servers.findIndex((row) => row?.serverName === MCP_SERVER_NAME)
  if (index >= 0) config.servers[index] = { ...config.servers[index], ...entry }
  else config.servers.push(entry)
  const backup = `${MCP_CONFIG}.bak-${new Date().toISOString().replace(/[:.]/g, '-')}`
  try {
    if (existsSync(MCP_CONFIG)) copyFileSync(MCP_CONFIG, backup)
    writeJsonFile(MCP_CONFIG, config)
  } catch (error) {
    return fail('mcp-write-failed', `写 mcp-manager.json 失败：${errorMessage(error)}`)
  }
  trace(`setup installed mcp entry ${MCP_SERVER_NAME}（备份 ${backup}）`)
  return { ok: true, value: { registered: true, backup, config: MCP_CONFIG } }
}

// 写操作 2：把 addon 拷进已检测到的 Blender 版本目录（不新建未知版本目录）。
export function installBlenderAddon() {
  if (!existsSync(join(BUNDLED_ADDON, '__init__.py'))) return fail('addon-missing', '插件包里没有 Blender addon 文件')
  const versions = blenderVersions()
  if (versions.length === 0) {
    return fail('blender-missing', '没有找到 Blender 用户目录（先启动一次 Blender 再装）')
  }
  const installed = []
  const failed = []
  for (const version of versions) {
    const dest = join(process.env.APPDATA, 'Blender Foundation', 'Blender', version, 'scripts', 'addons', 'blender_mcp_addon')
    try {
      copyTree(BUNDLED_ADDON, dest)
      installed.push(version)
    } catch (error) {
      failed.push(`${version}: ${errorMessage(error)}`)
    }
  }
  if (installed.length === 0) return fail('addon-install-failed', `addon 没装成功：${failed.join('；')}`)
  trace(`setup installed blender addon → ${installed.join(', ')}`)
  return { ok: true, value: { installed, failed } }
}
