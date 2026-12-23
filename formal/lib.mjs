// Shared helpers for formal verification scripts (no src/host imports at module load time).
// Every caller that imports src/host/*.ts MUST set process.env.DSH_HOME to a temp directory first,
// because constants.ts binds DSH_HOME/TRASH_ROOT/BOOT_LOG at module evaluation time.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import crypto from 'node:crypto'
import { zstdCompressSync } from 'node:zlib'
import { fileURLToPath, pathToFileURL } from 'node:url'

export const FORMAL_DIR = fileURLToPath(new URL('./', import.meta.url))
export const PROJECT_ROOT = fileURLToPath(new URL('../', import.meta.url)).replace(/[\\/]$/, '')
export const HOST_DIR = path.join(PROJECT_ROOT, 'src', 'host')
export const BASELINE_HOST_DIR = path.resolve(PROJECT_ROOT, '..', '.codenow-backup-20261223-164552', 'src', 'host')
export const COUNTEREXAMPLE_DIR = path.join(FORMAL_DIR, 'counterexamples')
export const PROOF_RESULTS_FILE = path.join(FORMAL_DIR, 'proof-results.json')
export const MODEL_CHECK_RESULTS_FILE = path.join(FORMAL_DIR, 'model-check-results.json')

export const srcUrl = (rel) => pathToFileURL(path.join(HOST_DIR, rel)).href
export const baselineUrl = (rel) => pathToFileURL(path.join(BASELINE_HOST_DIR, rel)).href

export function sha256Text(text) {
  return crypto.createHash('sha256').update(text).digest('hex')
}

export function sha256File(file) {
  try {
    return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex')
  } catch {
    return null
  }
}

export function snapshotHostHashes() {
  const out = { projectRoot: PROJECT_ROOT, baselineHostDir: fs.existsSync(BASELINE_HOST_DIR) ? BASELINE_HOST_DIR : null, current: {}, baseline: {} }
  for (const f of fs.readdirSync(HOST_DIR).filter((n) => n.endsWith('.ts')).sort()) {
    const full = path.join(HOST_DIR, f)
    out.current[f] = { sha256: sha256File(full), mtime: fs.statSync(full).mtime.toISOString() }
    if (out.baselineHostDir) {
      const bfull = path.join(out.baselineHostDir, f)
      out.baseline[f] = fs.existsSync(bfull) ? sha256File(bfull) : null
    }
  }
  return out
}

export function makeTempDir(prefix = 'cn-formal-') {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix))
}

export function rmDir(dir) {
  if (!dir) return
  try {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 })
  } catch {
    // best-effort cleanup of temp fixtures
  }
}

// Deterministic PRNG so conformance/model-check samples are reproducible across runs.
export function mulberry32(seed) {
  let a = seed >>> 0
  return function next() {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

export const randInt = (rng, lo, hi) => lo + Math.floor(rng() * (hi - lo + 1))
export const pickFrom = (rng, arr) => arr[Math.floor(rng() * arr.length)]

// Build a multi-frame zstd session log. Each entry in `groups` is an array of event objects or raw strings.
export function writeZstdLog(file, groups, opts = {}) {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const buffers = []
  for (const group of groups) {
    const lines = (Array.isArray(group) ? group : [group]).map((item) =>
      typeof item === 'string' ? item : JSON.stringify(item),
    )
    if (lines.length === 0) continue
    let buf = zstdCompressSync(Buffer.from(lines.join('\n') + '\n', 'utf8'))
    if (opts.tornLastFrameBytes && group === groups[groups.length - 1] && buf.length > opts.tornLastFrameBytes + 4) {
      buf = buf.subarray(0, buf.length - opts.tornLastFrameBytes)
    }
    buffers.push(buf)
  }
  fs.writeFileSync(file, Buffer.concat(buffers))
  return file
}

export const clone = (value) => (value === undefined ? undefined : structuredClone(value))

const ISO_STAMP_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z(#\d+)?$/

// Canonical serialization for model-checking state deduplication.
// Timestamp/stamp strings (ISO or ISO#seq produced by stampNow) are renamed to T0, T1, ... in order of first
// appearance during a sorted-key traversal. This removes wall-clock jitter while preserving both:
//   (a) stamp equality across fields (two fields sharing a stamp stay equal), and
//   (b) stamp change detection (an old stamp replaced by a fresh stampNow value still changes canonical form).
export function canonicalSerialize(root) {
  const stamps = new Map()
  const encode = (val) => {
    if (val === undefined) return '"~undefined"'
    if (val === null) return 'null'
    const t = typeof val
    if (t === 'number') return Number.isFinite(val) ? JSON.stringify(val) : JSON.stringify(String(val))
    if (t === 'boolean') return val ? 'true' : 'false'
    if (t === 'string') {
      if (ISO_STAMP_RE.test(val)) {
        if (!stamps.has(val)) stamps.set(val, `T${stamps.size}`)
        return JSON.stringify(stamps.get(val))
      }
      return JSON.stringify(val)
    }
    if (Array.isArray(val)) return '[' + val.map(encode).join(',') + ']'
    if (t === 'object') {
      const keys = Object.keys(val).filter((k) => val[k] !== undefined).sort()
      return '{' + keys.map((k) => JSON.stringify(k) + ':' + encode(val[k])).join(',') + '}'
    }
    return JSON.stringify(String(val))
  }
  return encode(root)
}

export const stableStringify = (value) => {
  if (value === null || typeof value !== 'object') return JSON.stringify(value)
  if (Array.isArray(value)) return '[' + value.map(stableStringify).join(',') + ']'
  const keys = Object.keys(value).filter((k) => value[k] !== undefined).sort()
  return '{' + keys.map((k) => JSON.stringify(k) + ':' + stableStringify(value[k])).join(',') + '}'
}

export function formatTraceStep(step, index) {
  const argStr = Object.entries(step.args ?? {})
    .map(([k, v]) => `${k}=${typeof v === 'string' ? JSON.stringify(v) : JSON.stringify(v)}`)
    .join(', ')
  return `${index + 1}. ${step.op}${argStr ? ` (${argStr})` : ''}`
}

export function ensureCounterexampleDir() {
  fs.mkdirSync(COUNTEREXAMPLE_DIR, { recursive: true })
}

export function clearReproScripts(prefix) {
  ensureCounterexampleDir()
  for (const name of fs.readdirSync(COUNTEREXAMPLE_DIR)) {
    if (name.startsWith(prefix) && name.endsWith('.mjs')) {
      fs.rmSync(path.join(COUNTEREXAMPLE_DIR, name), { force: true })
    }
  }
}

/**
 * Writes a standalone, cwd-independent counterexample / regression verifier `.mjs`.
 * Exit convention (also written into the script header comment):
 *   exit 1 + stdout contains `REPRODUCED`  -> bug/invariant violation reproduces on current code
 *   exit 0 + stdout contains `FIXED`       -> invariant holds on current code (bug fixed or not present)
 * Every script runs the check inside a re-spawned child process with an isolated temporary DSH_HOME
 * (and optional TZ) set BEFORE importing any src/host/*.ts module, so real ~/.dsh is never touched.
 */
export function writeReproScript(file, { id, title, severity = 'medium', expectedReproduces, tz = null, checkSource }) {
  ensureCounterexampleDir()
  const header = [
    '// AUTO-GENERATED by formal verification harness (dsh-codenow formal methods task).',
    `// Invariant: ${id}`,
    `// Statement: ${title.replace(/\r?\n/g, ' ')}`,
    `// Severity (if violated): ${severity}`,
    `// Expected reproduces on current code at generation time: ${expectedReproduces}`,
    '// Exit convention:',
    '//   exit code 1 (prints REPRODUCED) = invariant violation IS reproduced on current code.',
    '//   exit code 0 (prints FIXED)      = invariant holds on current code (fixed / not violated).',
    '// Usage: node <this-file>   (works from any cwd; uses isolated temp DSH_HOME and cleans up).',
    '',
  ].join('\n')
  const body = [
    "import fs from 'node:fs'",
    "import os from 'node:os'",
    "import path from 'node:path'",
    "import { spawnSync } from 'node:child_process'",
    "import { fileURLToPath, pathToFileURL } from 'node:url'",
    '',
    "const selfPath = fileURLToPath(import.meta.url)",
    "const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), 'cn-repro-home-'))",
    'if (process.env.__CN_REPRO_CHILD !== \'1\') {',
    '  try {',
    '    const r = spawnSync(process.execPath, [selfPath], {',
    `      env: { ...process.env, DSH_HOME: tmpHome, ${tz ? `TZ: ${JSON.stringify(tz)},` : ''} __CN_REPRO_CHILD: '1' },`,
    "      encoding: 'utf8', timeout: 60000, maxBuffer: 16 * 1024 * 1024,",
    '    })',
    "    process.stdout.write(r.stdout ?? '')",
    "    process.stderr.write(r.stderr ?? '')",
    '    if (r.error) { console.error(r.error.message); process.exit(2) }',
    '    process.exit(r.status ?? 1)',
    '  } finally {',
    "    try { fs.rmSync(tmpHome, { recursive: true, force: true }) } catch {}",
    '  }',
    '}',
    "const hostUrl = (name) => pathToFileURL(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'src', 'host', name)).href",
    `const BASELINE_HOST = ${JSON.stringify(pathToFileURL(path.join(BASELINE_HOST_DIR, '')).href)}`,
    'const fail = (msg) => { throw new Error(msg) }',
    'try {',
    checkSource,
    "} catch (error) {",
    "  console.error('HARNESS_ERROR: ' + (error && error.stack ? error.stack : String(error)))",
    '  process.exit(2)',
    '}',
    '',
  ].join('\n')
  fs.writeFileSync(file, header + body, 'utf8')
  return file
}

export const reproEmitHelpers = `
const reportReproduced = (details) => { console.log('REPRODUCED ' + JSON.stringify(details)); process.exit(1) }
const reportFixed = (details) => { console.log('FIXED ' + JSON.stringify(details)); process.exit(0) }
`
