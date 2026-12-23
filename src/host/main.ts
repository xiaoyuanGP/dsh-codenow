import { HERE, RPC_PREFIX, ENDPOINT_PATTERN } from './constants.ts'
import { trace, errorMessage } from './util.ts'
import { hostCapabilities, memberCache } from './session.ts'
import { SWEEP_INTERVAL_MS, FIRST_SWEEP_DELAY_MS, sweepFinishedChildren } from './sweep.ts'
import { policyTextFor } from './policy.ts'
import { installBundledSkills } from './setup.ts'
import { startAutonomy } from './project.ts'
import { TOOL_DEFINITION } from './payloads.ts'
import { rpcRequestRejection, readBody, jsonResponse, TEAM_CTX, setTeamCtx, handle } from './rpc.ts'
import { selfCheck } from './selfcheck.ts'
import { appendFileSync, closeSync, copyFileSync, existsSync, mkdirSync, openSync, readFileSync, readdirSync, readSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { createHash, randomUUID } from 'node:crypto'
import { homedir, tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { zstdDecompressSync } from 'node:zlib'

/**
 * dsh-codenow — 多角色 AI 协同工作台（Host half）。
 *
 * 把 Origin CodeNow 的组织法接进 dsh：19 个岗位模板（1 首席 + 18 专家），
 * 并把 dsh 自己已有的运行数据（会话、团队动作、各 agent 用量与缓存）
 * 汇总成一个只读视图 + 一个供 Lead 编排用的 `codenow` 工具。
 *
 * 会话与账本只读；项目状态、接续入箱、安装和隔离区管理各有明确写入边界。
 */
export const name = 'codenow'
export const inject = ['connection', 'webServer']

// invokedDirectly 是函数声明，会提升，这里可以直接用。
if (!invokedDirectly()) trace(`module evaluated from ${HERE}`)

export async function apply(ctx) {
  trace('apply start')

  // 技能随插件走：装上插件就有 Blender 技能，不用自己 clone。装过什么记在 manifest 里，哈希一致就跳过。
  try {
    const skills = installBundledSkills()
    if (skills.installed.length > 0) trace(`setup skills installed: ${skills.installed.join(', ')}`)
  } catch (error) {
    trace(`setup skills install FAILED: ${errorMessage(error)}`)
  }

  const routeHandler = async (req, res, peer) => {
    const url = new URL(req.url ?? '/', 'http://dsh.internal')
    const endpoint = url.pathname.startsWith(`${RPC_PREFIX}/`) ? url.pathname.slice(RPC_PREFIX.length + 1) : ''
    if (!ENDPOINT_PATTERN.test(endpoint)) {
      res.writeHead(404)
      res.end()
      return
    }
    if (req.method !== 'POST') {
      res.writeHead(405)
      res.end()
      return
    }
    const rejection = rpcRequestRejection(ctx.connection, req, peer)
    if (rejection !== undefined && rejection !== null) {
      res.writeHead(rejection)
      res.end(rejection === 401 ? 'unauthorized' : rejection === 503 ? 'authentication unavailable' : 'forbidden')
      return
    }
    if (String(req.headers['content-type'] ?? '').split(';', 1)[0].trim().toLowerCase() !== 'application/json') {
      res.writeHead(415)
      res.end()
      return
    }
    let message
    try {
      message = JSON.parse(await readBody(req))
    } catch {
      res.writeHead(400)
      res.end()
      return
    }
    if (message?.type !== 'client-request' || typeof message?.rpcId !== 'string' || message?.method !== endpoint) {
      res.writeHead(400)
      res.end()
      return
    }
    const rpcId = message.rpcId
    const result = await handle(endpoint, message?.payload)
    jsonResponse(res, 200, { type: 'server-response', rpcId, result })
  }

  try {
    ctx.effect(() => ctx.webServer.register({ kind: 'prefix', path: RPC_PREFIX, auth: 'required', handler: routeHandler }), 'codenow.route')
    trace(`route registered on ${RPC_PREFIX}`)
  } catch (error) {
    trace(`route register FAILED: ${error?.stack ?? error}`)
  }

  try {
    // 计划任务：定期把已结束的子会话搬进隔离区，不需要任何按钮。
    ctx.effect(() => {
      const run = () => {
        try {
          sweepFinishedChildren() // 自查有搬运/清理才写日志
        } catch (error) {
          trace('sweep FAILED: ' + errorMessage(error))
        }
      }
      // 周期定时器必须在首扫**跑完之后**才创建：早先两个句柄同时启动，setInterval 在 180s 就先跑，
      // 所谓「首次等 600s」根本不成立。两个句柄都 unref；卸载时一起清掉，
      // 若还没到 600s，周期定时器压根没被创建过，自然也不会残留。
      let timer = null
      const firstRun = () => {
        trace('sweep first run') // 每次进程启动只写一行，让「首扫确实等满了 600s」在真机上可观测
        run()
        timer = setInterval(run, SWEEP_INTERVAL_MS)
        if (typeof timer.unref === 'function') timer.unref()
      }
      const first = setTimeout(firstRun, FIRST_SWEEP_DELAY_MS)
      if (typeof first.unref === 'function') first.unref()
      trace('sweep timer armed (' + SWEEP_INTERVAL_MS / 1000 + 's) first=' + FIRST_SWEEP_DELAY_MS / 1000 + 's')
      return () => {
        clearTimeout(first)
        if (timer !== null) clearInterval(timer)
      }
    }, 'codenow.sweep')

    ctx.inject(['tools'], (toolCtx) => {
      toolCtx.effect(() => toolCtx.tools.register(TOOL_DEFINITION), 'codenow.tool')
      trace('tool registered')
    })
  } catch (error) {
    trace(`tool inject FAILED: ${error?.stack ?? error}`)
  }

  try {
    ctx.inject(['agents', 'agentTeams'], (teamCtx) => {
      teamCtx.effect(() => {
        setTeamCtx(teamCtx)
        return () => {
          if (TEAM_CTX === teamCtx) setTeamCtx(null)
          memberCache.clear()
        }
      }, 'codenow.team')
      trace('team services ready')
      const caps = hostCapabilities()
      trace('host caps teams.isEnabled=' + (caps.teams.isEnabled ? 1 : 0) + ' tryMembership=' + (caps.teams.tryMembership ? 1 : 0) + ' listMembers=' + (caps.teams.listMembers ? 1 : 0) + ' missing=' + (caps.missing.join(',') || '-'))
    })
  } catch (error) {
    trace(`team inject FAILED: ${error?.stack ?? error}`)
  }

  try {
    // 卸载时 clearInterval：旧回调不得在新版本卸载后继续派工。
    ctx.effect(() => startAutonomy(), 'codenow.autonomy')
    trace('autonomy armed')
  } catch (error) {
    trace(`autonomy start FAILED: ${errorMessage(error)}`)
  }

  // 自动分配：让主模型自己按任务拉岗位子智能体，不靠用户点按钮。
  try {
    ctx.inject(['systemPrompt', 'tools'], (promptCtx) => {
      promptCtx.effect(
        () =>
          promptCtx.systemPrompt.section({
            name: 'codenow:multi-agent',
            order: 3251,
            interpolate: false,
            text: (context) => policyTextFor(context, promptCtx.tools),
          }),
        'codenow: multi-agent policy'
      )
      trace('system prompt section registered')
    })
  } catch (error) {
    trace(`systemPrompt inject FAILED: ${error?.stack ?? error}`)
  }
}

export default { name, inject, apply }

/** argv[1] 与自身路径一致 = 被 `node index.js` 直接执行（而不是被宿主 import）。 */
export function invokedDirectly() {
  const entry = process.argv[1]
  if (!entry) return false
  try {
    return pathToFileURL(entry).href === import.meta.url
  } catch {
    return false
  }
}

if (invokedDirectly()) process.exitCode = selfCheck() === 0 ? 0 : 1

