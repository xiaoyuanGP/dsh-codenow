// fast-check v5.0.1 的 fc.assert 默认 reporter 在失败时用异步 errorInstance 序列化（lib/fast-check.js:1057），
// 在 node:test 中偶发「测试先报通过、随后以 unhandledRejection 报 generated asynchronous activity」。
// 这里关掉默认 reporter（noDefaultPlugins），在 onAllRunsComplete 同步捕获 RunDetails 后由测试协程统一抛出，保证同步归因而非游离拒绝。
import * as fc from 'fast-check'

export async function checkProperty(property, params = {}) {
  let details = null
  await fc.assert(property, {
    ...params,
    noDefaultPlugins: true,
    plugins: [() => ({ onAllRunsComplete: (d) => { details = d } })],
  })
  if (!details || details.failed) {
    let ce = ''
    try { ce = JSON.stringify(details?.counterexample) } catch { ce = String(details?.counterexample) }
    throw new Error(`Property failed after ${details?.numRuns ?? 0} runs, seed=${details?.seed}, path=${details?.counterexamplePath}, counterexample=${ce}: ${details?.errorInstance?.message ?? 'unknown'}`)
  }
  return details
}
