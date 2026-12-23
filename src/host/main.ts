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
import { pathToFileURL } from 'node:url'

/**
 * dsh-codenow — 多角色 AI 协同工作台（Host half）。
 * 19 个岗位模板（1 首席 + 18 专家），只读会话/账本视图 + 项目状态、接续入箱、安装与隔离区。
 */
export const name = 'codenow'
export const inject = ['connection', 'webServer']

const isDirect = invokedDirectly()
if (!isDirect) trace(`module evaluated from ${HERE}`)

const unref = (timer) => {
  if (typeof timer?.unref === 'function') timer.unref()
  return timer
}
const guard = (label, fn) => {
  try {
    return fn()
  } catch (error) {
    trace(`${label} FAILED: ${error?.stack ?? errorMessage(error)}`)
  }
}

export async function apply(ctx) {
  trace('apply start')
  // 技能随插件走；manifest 哈希一致时跳过。
  guard('setup skills install', () => {
    const skills = installBundledSkills()
    if (skills.installed.length > 0) trace(`setup skills installed: ${skills.installed.join(', ')}`)
  })

  const routeHandler = async (req, res, peer) => {
    const url = new URL(req.url ?? '/', 'http://dsh.internal')
    const endpoint = url.pathname.startsWith(`${RPC_PREFIX}/`) ? url.pathname.slice(RPC_PREFIX.length + 1) : ''
    const reject = (code, body = '') => {
      res.writeHead(code)
      res.end(body)
    }
    if (!ENDPOINT_PATTERN.test(endpoint)) return reject(404)
    if (req.method !== 'POST') return reject(405)
    const rejection = rpcRequestRejection(ctx.connection, req, peer)
    if (rejection !== undefined && rejection !== null) {
      return reject(rejection, rejection === 401 ? 'unauthorized' : rejection === 503 ? 'authentication unavailable' : 'forbidden')
    }
    if (String(req.headers['content-type'] ?? '').split(';', 1)[0].trim().toLowerCase() !== 'application/json') return reject(415)
    let message
    try {
      message = JSON.parse(await readBody(req))
    } catch {
      return reject(400)
    }
    if (message?.type !== 'client-request' || typeof message?.rpcId !== 'string' || message?.method !== endpoint) return reject(400)
    let result
    try {
      result = await handle(endpoint, message?.payload)
    } catch (error) {
      trace(`route ${endpoint} FAILED: ${errorMessage(error)}`)
      result = { ok: false, error: { code: 'INTERNAL', message: errorMessage(error) } }
    }
    jsonResponse(res, 200, { type: 'server-response', rpcId: message.rpcId, result })
  }

  guard('route register', () => {
    ctx.effect(() => ctx.webServer.register({ kind: 'prefix', path: RPC_PREFIX, auth: 'required', handler: routeHandler }), 'codenow.route')
    trace(`route registered on ${RPC_PREFIX}`)
  })

  // 周期定时器必须在首扫跑完之后创建，否则 setInterval 会先跑，首次等 600s 就不成立。
  guard('sweep timer', () => {
    ctx.effect(() => {
      const run = () => guard('sweep', () => sweepFinishedChildren())
      let timer = null
      const first = unref(
        setTimeout(() => {
          trace('sweep first run')
          run()
          timer = unref(setInterval(run, SWEEP_INTERVAL_MS))
        }, FIRST_SWEEP_DELAY_MS),
      )
      trace(`sweep timer armed (${SWEEP_INTERVAL_MS / 1000}s) first=${FIRST_SWEEP_DELAY_MS / 1000}s`)
      return () => {
        clearTimeout(first)
        if (timer !== null) clearInterval(timer)
      }
    }, 'codenow.sweep')
  })

  // ctx.inject 回调异步执行，外层 try 接不住回调内的同步异常，每个回调内部各自 guard。
  guard('tool inject', () => {
    ctx.inject(['tools'], (toolCtx) => {
      guard('tool register', () => {
        toolCtx.effect(() => toolCtx.tools.register(TOOL_DEFINITION), 'codenow.tool')
        trace('tool registered')
      })
    })
  })

  guard('team inject', () => {
    ctx.inject(['agents', 'agentTeams'], (teamCtx) => {
      guard('team effect', () => {
        teamCtx.effect(() => {
          setTeamCtx(teamCtx)
          return () => {
            if (TEAM_CTX === teamCtx) setTeamCtx(null)
            memberCache.clear()
          }
        }, 'codenow.team')
        trace('team services ready')
        const caps = hostCapabilities()
        trace(
          `host caps teams.isEnabled=${caps.teams.isEnabled ? 1 : 0} tryMembership=${caps.teams.tryMembership ? 1 : 0} listMembers=${caps.teams.listMembers ? 1 : 0} missing=${caps.missing.join(',') || '-'}`,
        )
      })
    })
  })

  // 卸载时 clearInterval：旧回调不得在新版本卸载后继续派工。
  guard('autonomy start', () => {
    ctx.effect(() => startAutonomy(), 'codenow.autonomy')
    trace('autonomy armed')
  })

  guard('systemPrompt inject', () => {
    ctx.inject(['systemPrompt', 'tools'], (promptCtx) => {
      guard('systemPrompt section', () => {
        promptCtx.effect(
          () =>
            promptCtx.systemPrompt.section({
              name: 'codenow:multi-agent',
              order: 3251,
              interpolate: false,
              text: (context) => policyTextFor(context, promptCtx.tools),
            }),
          'codenow: multi-agent policy',
        )
        trace('system prompt section registered')
      })
    })
  })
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

if (isDirect) process.exitCode = selfCheck() === 0 ? 0 : 1
