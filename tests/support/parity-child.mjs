/**
 * 差分测试子进程：在同一份 fixture 上分别以 CODENOW_NATIVE=0 / 1 运行 JS 与原生实现，
 * 把 readSessionEvents / readSessionEventsStrict 的结果或错误原样输出成 JSON，由父测试比对。
 */
import { readSessionEvents, readSessionEventsStrict } from '../../src/host/session.ts'
import { nativeCore } from '../../src/host/native.ts'

const [file, mode] = process.argv.slice(2)
const types = mode === 'msg'
  ? new Set(['user/message', 'assistant/message'])
  : mode === 'coord'
    ? new Set(['team/task', 'tool/call'])
    : null

const out = { native: !!nativeCore(), loose: null, strict: null, looseError: null, strictError: null }
try {
  out.loose = readSessionEvents(file, types)
} catch (error) {
  out.looseError = String(error?.message ?? error)
}
try {
  out.strict = readSessionEventsStrict(file, types)
} catch (error) {
  out.strictError = String(error?.message ?? error)
}
process.stdout.write(JSON.stringify(out))
