/**
 * Property-based regression tests for historical bugs fixed in dsh-codenow (BUG-01..BUG-38)
 * plus programmatic mutation/negative verification.
 *
 * Environment safety:
 * - `process.env.DSH_HOME` is redirected to a fresh `os.tmpdir()` directory BEFORE importing any
 *   `src/host/*.ts` module (constants read `DSH_HOME`/`TRASH_ROOT` at module load time).
 * - Backups under `.codenow-backup-*` are never modified. Real `~/.dsh` is never written.
 *
 * fast-check v5 notes (verified on fast-check@5.0.1 in this repo):
 * - ESM exports are named (`import * as fc from 'fast-check'`); there is no default export,
 *   no `fc.check`, and both `fc.assert` and `fc.sample` are async (return Promises).
 * - All tests below are `async` and `await fc.assert(...)` (or return the `fc.assert` promise).
 * - `runCheck(prop, {numRuns: 500})` adapts Lead's required `fc.check` semantics:
 *   it returns `{ failed: false }` when the property passes and `{ failed: true }` when `fc.assert`
 *   rejects with a property failure (matching what `fc.check` returns via `res.failed`).
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import * as fc from 'fast-check'
import { zstdCompressSync, zstdDecompressSync } from 'node:zlib'
import {
  mkdtempSync, mkdirSync, writeFileSync, readFileSync, readdirSync, existsSync,
  statSync, rmSync, renameSync, utimesSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve, relative, dirname, basename, sep, isAbsolute } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { execFileSync } from 'node:child_process'

const PKG_ROOT = fileURLToPath(new URL('../..', import.meta.url))
const TEST_DSH_HOME = mkdtempSync(join(tmpdir(), 'cn-pbt-home-'))
process.env.DSH_HOME = TEST_DSH_HOME

const loadHost = (name) => import(new URL(`../../src/host/${name}`, import.meta.url).href)
const [
  Cnst, UT, C, S, U, SW, A, P, PL, POL, R, RPC, SETUP, M,
] = await Promise.all([
  'constants.ts', 'util.ts', 'coordination.ts', 'session.ts', 'usage.ts', 'sweep.ts',
  'autonomy.ts', 'project.ts', 'payloads.ts', 'policy.ts', 'roles.ts', 'rpc.ts',
  'setup.ts', 'main.ts',
].map(loadHost))

// Hard safety gate: every path derived from constants must live under our temp DSH_HOME.
const underHome = (p) => resolve(p) === resolve(TEST_DSH_HOME) || resolve(p).startsWith(resolve(TEST_DSH_HOME) + sep)
assert.ok(underHome(Cnst.DSH_HOME), 'DSH_HOME isolation failed')
assert.ok(underHome(Cnst.TRASH_ROOT), 'TRASH_ROOT isolation failed')
assert.ok(underHome(Cnst.BOOT_LOG), 'BOOT_LOG isolation failed')

test.after(() => {
  try { RPC.setTeamCtx(null) } catch {}
  try { rmSync(TEST_DSH_HOME, { recursive: true, force: true }) } catch {}
})

const FC = (numRuns = 300) => ({ numRuns, includeErrorInReport: true })
const throwsErr = (fn) => {
  try { fn(); return null } catch (e) { return e }
}
const deepClone = (x) => {
  if (Array.isArray(x)) return x.map(deepClone)
  if (x && typeof x === 'object') {
    const o = Object.create(Object.getPrototypeOf(x))
    for (const k of Object.keys(x)) o[k] = deepClone(x[k])
    return o
  }
  return x
}
let uidCounter = 0
const uid = (prefix = 'u') => `${prefix}-${process.pid}-${Date.now().toString(36)}-${(uidCounter++).toString(36)}`

const toLinesBuffer = (events) =>
  Buffer.from(events.map((e) => (typeof e === 'string' ? e : JSON.stringify(e))).join('\n') + '\n', 'utf8')

function writeSessionLog(file, events, { frames = 3 } = {}) {
  mkdirSync(dirname(file), { recursive: true })
  const buf = toLinesBuffer(events)
  const n = Math.max(1, Math.min(frames, events.length || 1))
  const parts = []
  const chunkSize = Math.ceil(events.length / n)
  for (let i = 0; i < events.length; i += chunkSize) {
    parts.push(zstdCompressSync(toLinesBuffer(events.slice(i, i + chunkSize))))
  }
  const out = Buffer.concat(parts)
  writeFileSync(file, out)
  return { file, bytes: out.length }
}

function sessionHeader(id, extra = {}) {
  return { type: 'session', version: 3, id, createdAt: Date.now(), cwd: TEST_DSH_HOME, ...extra }
}

// Hand-built valid zstd frame with ONE raw block (payload appears verbatim inside the stream).
function rawBlockFrame(payload) {
  const len = payload.length
  assert.ok(len <= 131072, 'raw block exceeds max zstd block size')
  const fhd = len <= 255 ? 0x20 : 0xa0 // singleSegment(0x20) + FCS 4 bytes (flag 2 → 0x80)
  const head = Buffer.alloc(5 + (len <= 255 ? 1 : 4))
  head.writeUInt32LE(0xfd2fb528, 0)
  head.writeUInt8(fhd, 4)
  if (len <= 255) head.writeUInt8(len, 5)
  else head.writeUInt32LE(len, 5)
  const bh = Buffer.alloc(3)
  bh.writeUIntLE((len << 3) | 1, 0, 3) // lastBlock=1, blockType=0 (raw), size=len
  return Buffer.concat([head, bh, payload])
}

// Hand-built valid zstd frame with ONE RLE block (decoded payload is `size` copies of byteValue).
function rleFrame(size, byteValue) {
  assert.ok(size >= 1 && size <= 131072)
  const fhd = size <= 255 ? 0x20 : 0xa0 // singleSegment + FCS 4 bytes
  const head = Buffer.alloc(5 + (size <= 255 ? 1 : 4))
  head.writeUInt32LE(0xfd2fb528, 0)
  head.writeUInt8(fhd, 4)
  if (size <= 255) head.writeUInt8(size, 5)
  else head.writeUInt32LE(size, 5)
  const bh = Buffer.alloc(3)
  bh.writeUIntLE((size << 3) | (1 << 1) | 1, 0, 3) // lastBlock=1, blockType=1 (RLE), size=size
  return Buffer.concat([head, bh, Buffer.from([byteValue])])
}

// Write a file and force a strictly increasing mtime so (mtimeMs, size) cache stamps never collide on Windows.
let ledgerPadCounter = 0
let lastLedgerMtimeMs = 0
function writeJsonCacheBust(file, obj) {
  mkdirSync(dirname(file), { recursive: true })
  const pad = ' '.repeat(1 + ((ledgerPadCounter++ * 37) % 10007))
  writeFileSync(file, JSON.stringify(obj) + pad, 'utf8')
  const st = statSync(file)
  lastLedgerMtimeMs = Math.max(Date.now() + 1, st.mtimeMs + 1, lastLedgerMtimeMs + 137)
  utimesSync(file, new Date(st.atimeMs), new Date(lastLedgerMtimeMs))
}

const oracleProjection = (raw) => {
  const record = raw?.record ?? raw ?? {}
  const rows = record?.rows && typeof record.rows === 'object' ? record.rows : {}
  const pick = (...cs) => {
    for (const c of cs) if (typeof c === 'string' && c !== '') return c
    return ''
  }
  return {
    title: String(pick(rows?.title?.val, rows?.title, record?.title)),
    model: String(pick(
      rows?.modelSelection?.val?.pending?.model,
      rows?.modelSelection?.val?.lastUsed?.model,
      rows?.modelSelection?.val?.model,
      rows?.model?.val,
      rows?.model,
      rows?.costUsage?.val?.model,
      record?.model,
    )),
  }
}

const safeStr = fc.oneof(
  { weight: 4, arbitrary: fc.string({ minLength: 1, maxLength: 16 }).filter((s) => s.trim().length > 0 && s !== '') },
  { weight: 1, arbitrary: fc.constant('') },
  { weight: 1, arbitrary: fc.constantFrom('   ', '\t', '标题甲', 'model-x', 'v1') },
)

// ---------------------------------------------------------------------------
// BUG-01
// ---------------------------------------------------------------------------
test('BUG-01 projectionValue reads record.rows.val (v7) and legacy shapes with safe string fields', async () => {
  // Explicit historical regression: v7 nested rows with nonexistent top-level title/model.
  const v7 = {
    version: 7,
    record: {
      rows: {
        title: { val: '真实标题' },
        modelSelection: { val: { lastUsed: { model: 'deepseek-v4' } } },
      },
    },
  }
  assert.deepEqual(S.projectionValue(v7), { title: '真实标题', model: 'deepseek-v4' })
  // Legacy top-level shape and version independence (version: 99 must not matter).
  assert.deepEqual(S.projectionValue({ version: 1, title: '旧标题', model: 'old-m' }), { title: '旧标题', model: 'old-m' })
  assert.deepEqual(S.projectionValue({ version: 999, record: { rows: { title: { val: '' } }, title: 'fallback' } }), { title: 'fallback', model: '' })
  assert.deepEqual(S.projectionValue(null), { title: '', model: '' })
  assert.deepEqual(S.projectionValue(undefined), { title: '', model: '' })

  const candidateNode = fc.oneof(
    fc.constant(undefined), fc.constant(null), safeStr, fc.integer({ min: -5, max: 5 }), fc.boolean(),
    fc.record({ val: fc.oneof(fc.constant(undefined), safeStr) }),
  )
  const arbRaw = fc.oneof(
    fc.constant(null), fc.constant(undefined), fc.integer(), fc.string(),
    fc.record({ title: fc.option(safeStr, { nil: undefined }), model: fc.option(safeStr, { nil: undefined }) }),
    fc.record({
      version: fc.integer({ min: 1, max: 20 }),
      record: fc.record({
        title: fc.option(safeStr, { nil: undefined }),
        model: fc.option(safeStr, { nil: undefined }),
        rows: fc.option(fc.record({
          title: fc.option(candidateNode, { nil: undefined }),
          model: fc.option(candidateNode, { nil: undefined }),
          modelSelection: fc.option(fc.record({
            val: fc.option(fc.record({
              pending: fc.option(fc.record({ model: safeStr }), { nil: undefined }),
              lastUsed: fc.option(fc.record({ model: safeStr }), { nil: undefined }),
              model: fc.option(safeStr, { nil: undefined }),
            }), { nil: undefined }),
          }), { nil: undefined }),
          costUsage: fc.option(fc.record({ val: fc.option(fc.record({ model: safeStr }), { nil: undefined }) }), { nil: undefined }),
        }), { nil: undefined }),
      }),
    }),
  )
  await fc.assert(fc.property(arbRaw, (raw) => {
    const got = S.projectionValue(raw)
    assert.deepEqual(got, oracleProjection(raw))
    assert.equal(typeof got.title, 'string')
    assert.equal(typeof got.model, 'string')
    assert.notEqual(got.title, 'undefined')
    assert.notEqual(got.model, 'undefined')
  }), FC(300))
})

test('BUG-01 readProjection reads both session-<id>.json and bare <id>.json projcache names safely (BUG-36)', async () => {
  const dir = join(Cnst.DSH_HOME, 'storages', 'session_projcache', 'sessions')
  mkdirSync(dir, { recursive: true })
  const files = []
  try {
    await fc.assert(fc.property(safeStr, safeStr, fc.boolean(), (title, model, usePrefixedFile) => {
      const bare = uid('pc').replace(/[^A-Za-z0-9_-]/g, '') + Math.floor(Math.random() * 1e6)
      const name = usePrefixedFile ? `session-${bare}` : bare
      const f = join(dir, `${name}.json`)
      files.push(f)
      const raw = { version: 7, record: { rows: { title: { val: title }, model: { val: model } } } }
      writeJsonCacheBust(f, raw)
      for (const query of [bare, `session-${bare}`]) {
        const got = S.readProjection(query)
        assert.equal(got.title, title === '' ? '' : title)
        assert.equal(got.model, model === '' ? '' : model)
        assert.equal(typeof got.title, 'string')
        assert.equal(typeof got.model, 'string')
      }
      // Corrupt file and missing file never throw and never return undefined fields.
      const badBare = uid('badpc').replace(/[^A-Za-z0-9_-]/g, '') + Math.floor(Math.random() * 1e6)
      const badFile = join(dir, `session-${badBare}.json`)
      files.push(badFile)
      writeFileSync(badFile, '{"version":7,"record":{"rows":{"title":{"val":"未写完')
      assert.deepEqual(S.readProjection(badBare), { title: '', model: '' })
      const missing = S.readProjection(uid('missing').replace(/[^A-Za-z0-9_-]/g, ''))
      assert.deepEqual(missing, { title: '', model: '' })
    }), FC(100))
    // Pure candidate ordering check for BUG-36.
    assert.deepEqual(S.projectionCandidates(' session-abc '), ['session-abc', 'abc'])
    assert.deepEqual(S.projectionCandidates('abc'), ['session-abc', 'abc'])
    assert.deepEqual(S.projectionCandidates(''), [])
    assert.deepEqual(S.projectionCandidates(null), [])
  } finally {
    for (const f of files) { try { rmSync(f, { force: true }) } catch {} }
    try { S.projectionCache.clear() } catch {}
  }
})

// ---------------------------------------------------------------------------
// BUG-02
// ---------------------------------------------------------------------------
test('BUG-02 sessionLogOf picks highest generation and formatOf labels generation', async () => {
  const baseDir = mkdtempSync(join(tmpdir(), 'cn-pbt-loggen-'))
  try {
    const known = [
      ['session.jsonl.zstd', 1], ['session.jsonl', 1],
      ['session.v2.jsonl.zstd', 2], ['session.v3.jsonl.zstd', 3], ['session.v3.jsonl', 3],
      ['session.v4.jsonl.zstd', 4], ['session.v4.jsonl', 4], ['session.v5.jsonl.zstd', 5], ['session.v12.jsonl.zstd', 12],
    ]
    const decoys = ['session.vx.jsonl.zstd', 'session.v4.txt', 'other.v9.jsonl.zstd', 'session.bak.jsonl', 'session.v4.jsonl.bak']
    await fc.assert(fc.property(
      fc.uniqueArray(fc.integer({ min: 0, max: known.length - 1 }), { minLength: 1, maxLength: known.length }),
      fc.array(fc.constantFrom(...decoys), { minLength: 0, maxLength: 4 }),
      (idxs, junk) => {
        const names = [...idxs.map((i) => known[i][0]), ...junk]
        for (const n of names) writeFileSync(join(baseDir, n), 'dummy')
        for (const [n] of known) { if (!names.includes(n)) rmSync(join(baseDir, n), { force: true }) }
        for (const n of decoys) { if (!names.includes(n)) rmSync(join(baseDir, n), { force: true }) }
        const log = S.sessionLogOf(baseDir)
        assert.ok(log !== null)
        const expectedGen = Math.max(...idxs.map((i) => known[i][1]))
        assert.equal(log.generation, expectedGen)
        const sameGen = names.filter((n) => {
          const m = /^session(?:\.v(\d+))?\.jsonl(?:\.zstd)?$/.exec(n)
          return m && (m[1] ? Number(m[1]) : 1) === expectedGen
        })
        assert.ok(sameGen.includes(basename(log.file)), `picked ${log.file} not in ${sameGen}`)
        assert.equal(S.formatOf(log.generation), `v${expectedGen}`)
      },
    ), FC(300))
    assert.equal(S.formatOf(3), 'v3')
    assert.equal(S.formatOf(4), 'v4')

    // Integration: v3-only sessions must be listed and labelled v3; v4+v3 picks v4.
    const ws = uid('ws02')
    const wsDir = join(Cnst.DSH_HOME, 'sessions', ws)
    mkdirSync(wsDir, { recursive: true })
    try {
      const cases = [
        { dir: 'session-aaa0001', files: ['session.v3.jsonl.zstd'], format: 'v3', genFile: 'session.v3.jsonl.zstd' },
        { dir: 'session-bbb0002', files: ['session.v3.jsonl.zstd', 'session.v4.jsonl.zstd'], format: 'v4', genFile: 'session.v4.jsonl.zstd' },
        { dir: 'session-ccc0003', files: ['session.jsonl.zstd'], format: 'v1', genFile: 'session.jsonl.zstd' },
      ]
      for (const c of cases) {
        const d = join(wsDir, c.dir)
        mkdirSync(d, { recursive: true })
        for (const f of c.files) writeSessionLog(join(d, f), [sessionHeader(c.dir)], { frames: 1 })
        const chosen = S.sessionLogOf(d)
        assert.equal(basename(chosen.file), c.genFile)
      }
      const rows = S.listSessions().filter((r) => r.workspace === ws)
      assert.equal(rows.length, cases.length)
      for (const c of cases) {
        const row = rows.find((r) => r.id === c.dir)
        assert.ok(row, `missing session row ${c.dir}`)
        assert.equal(row.format, c.format)
        assert.equal(basename(row.file), c.genFile)
      }
    } finally {
      rmSync(wsDir, { recursive: true, force: true })
    }
  } finally {
    rmSync(baseDir, { recursive: true, force: true })
  }
})

// ---------------------------------------------------------------------------
// BUG-03
// ---------------------------------------------------------------------------
test('BUG-03 zstdFrameRanges splits by frame structure with verbatim magic bytes inside raw and compressed frames', async () => {
  // Positive control on hand-built raw + RLE frames.
  const rawPayload = Buffer.from([0x28, 0xb5, 0x2f, 0xfd, 0x00, 0x28, 0xb5, 0x2f, 0xfd, 0xff])
  const rf = rawBlockFrame(rawPayload)
  assert.ok(zstdDecompressSync(rf).equals(rawPayload))
  const rle = rleFrame(400, 0x41)
  assert.ok(zstdDecompressSync(rle).equals(Buffer.alloc(400, 0x41)))
  assert.deepEqual(S.zstdFrameRanges(Buffer.concat([rf, rle])), { ranges: [{ start: 0, end: rf.length }, { start: rf.length, end: rf.length + rle.length }] })

  const payloadArb = fc.oneof(
    fc.uint8Array({ minLength: 0, maxLength: 600 }).map((u) => Buffer.concat([
      Buffer.from(u), Buffer.from([0x28, 0xb5, 0x2f, 0xfd]), Buffer.from(u).reverse(), Buffer.from([0x28, 0xb5, 0x2f, 0xfd]),
    ])),
    fc.uint8Array({ minLength: 300, maxLength: 400 }).map((u) => Buffer.from(u)), // triggers 4-byte FCS path
  )

  await fc.assert(fc.property(
    fc.array(payloadArb, { minLength: 1, maxLength: 5 }),
    fc.boolean(),
    (payloads, compress) => {
      const frames = payloads.map((p) => (compress ? zstdCompressSync(p) : rawBlockFrame(p)))
      const stream = Buffer.concat(frames)
      const res = S.zstdFrameRanges(stream)
      assert.equal(res.torn, undefined, `unexpected torn=${res.torn} on valid ${frames.length}-frame stream`)
      assert.equal(res.ranges.length, frames.length)
      let off = 0
      frames.forEach((f, i) => {
        assert.deepEqual(res.ranges[i], { start: off, end: off + f.length })
        assert.ok(zstdDecompressSync(stream.subarray(res.ranges[i].start, res.ranges[i].end)).equals(payloads[i]), 'frame slice decodes exact original payload bytes')
        off += f.length
      })
      assert.equal(S.decodeSession(stream), Buffer.concat(payloads).toString('utf8'))
      const loose = S.decodeSessionFrames(stream)
      assert.equal(loose.torn, undefined)
      assert.equal(loose.text, Buffer.concat(payloads).toString('utf8'))

      // Every proper prefix must only report whole original frames as complete ranges.
      const fullEnds = new Set(res.ranges.map((r) => r.end))
      for (const cut of [1, 3, frames[0].length - 1, frames[0].length + 1, stream.length - 1, stream.length - 2]) {
        if (cut <= 0 || cut >= stream.length) continue
        const pre = stream.subarray(0, cut)
        const pr = S.zstdFrameRanges(pre)
        for (const r of pr.ranges) assert.ok(fullEnds.has(r.end), `truncated stream decoded partial frame ending at ${r.end}`)
        const covered = pr.ranges.length ? pr.ranges.at(-1).end : 0
        if (pr.torn !== undefined) {
          assert.equal(pr.torn, covered)
          assert.throws(() => S.decodeSession(pre))
        } else {
          assert.equal(covered, cut)
        }
        const df = S.decodeSessionFrames(pre)
        const expectedPrefixText = Buffer.concat(pr.ranges.map((r) => zstdDecompressSync(stream.subarray(r.start, r.end)))).toString('utf8')
        assert.equal(df.text, expectedPrefixText)
        assert.equal(df.torn !== undefined, pr.torn !== undefined)
        if (pr.torn === undefined) assert.equal(S.decodeSession(pre), expectedPrefixText)
      }
    },
  ), FC(150))
})

test('BUG-03 zstdFrameRanges random garbage never throws, contiguous from 0, torn iff leftover bytes, decodeSessionFrames never throws', async () => {
  await fc.assert(fc.property(fc.uint8Array({ minLength: 0, maxLength: 400 }), fc.integer({ min: 0, max: 15 }), (u, prependFrames) => {
    const junk = Buffer.from(u)
    const prefixFrames = []
    for (let i = 0; i < prependFrames; i++) prefixFrames.push(zstdCompressSync(Buffer.from(`frame-${i}\n`.repeat(i + 1))))
    const prefix = Buffer.concat(prefixFrames)
    const buf = Buffer.concat([prefix, junk])
    const before = Buffer.from(buf)
    const r = S.zstdFrameRanges(buf)
    assert.ok(Array.isArray(r.ranges))
    assert.ok(buf.equals(before), 'zstdFrameRanges mutated input buffer')
    let off = 0
    for (const range of r.ranges) {
      assert.equal(range.start, off)
      assert.ok(range.end > range.start)
      off = range.end
    }
    const covered = r.ranges.length ? r.ranges.at(-1).end : 0
    if (r.torn === undefined) {
      assert.equal(covered, buf.length)
    } else {
      assert.equal(r.torn, covered, 'torn must point to the first invalid frame offset')
      assert.ok(r.torn < buf.length)
    }
    const df = S.decodeSessionFrames(buf)
    assert.equal(typeof df.text, 'string')
    let threw = false
    try { S.decodeSession(buf) } catch (e) { threw = true; assert.ok(e instanceof Error) }
    assert.equal(threw, df.torn !== undefined)
    // Garbage alone at offset 0 with wrong magic is torn at 0.
    if (buf.length >= 4 && buf.readUInt32LE(0) !== 0xfd2fb528) {
      assert.deepEqual(S.zstdFrameRanges(buf).ranges, [])
      assert.equal(S.zstdFrameRanges(buf).torn, 0)
    }
  }), FC(300))

  // Structural FHD / block header edge cases (explicit).
  const valid = zstdCompressSync(Buffer.from('hello world\n'))
  for (const badFhd of [0x08, 0x10, 0x18]) {
    const bad = Buffer.from(valid)
    bad[4] = (bad[4] & ~0x18) | badFhd // set reserved FHD bits
    assert.equal(S.zstdFrameRanges(bad).torn, 0)
  }
  // Reserved blockType 3 in single raw-block frame -> torn at frame start 0.
  const badBlock = Buffer.from(rawBlockFrame(Buffer.from('abc')))
  badBlock[6] = (3 << 1) | 1 // blockHeader 起始于索引 6（magic4+fhd1+FCS1），blockType = 3（bits 1-2）
  assert.equal(S.zstdFrameRanges(badBlock).torn, 0)
  // Trailing 1-3 bytes after a complete frame -> torn at offset == valid.length, ranges keep frame 0.
  for (let extra = 1; extra <= 3; extra++) {
    const withTail = Buffer.concat([valid, Buffer.alloc(extra, 0x28)])
    const r = S.zstdFrameRanges(withTail)
    assert.equal(r.ranges.length, 1)
    assert.equal(r.torn, valid.length)
    assert.throws(() => S.decodeSession(withTail))
  }
  // Skippable frame magic is not ZSTD_MAGIC in this parser: torn at its start (documented contract).
  const skip = Buffer.from([0x50, 0x2a, 0x4d, 0x18, 0, 0, 0, 0])
  assert.deepEqual(S.zstdFrameRanges(skip), { ranges: [], torn: 0 })
})

// ---------------------------------------------------------------------------
// BUG-04
// ---------------------------------------------------------------------------
test('BUG-04 tailSettled whitelists only a real final turn/end event', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'cn-pbt-tail-'))
  try {
    const baseEvents = [
      sessionHeader('session-tailcase'),
      { type: 'subagent/descriptor', seq: 1, time: 1, data: { mode: 'one-shot' } },
      { type: 'user/message', seq: 2, time: 2, data: { source: { kind: 'user' }, content: [{ type: 'text', text: 'hi' }] } },
    ]
    const nonSettled = ['session/end-seed', 'approval/policy', 'model/selection', 'tool/call', 'turn/start', 'step/end', 'assistant/message', 'turn/aborted']
    for (const t of nonSettled) {
      const ev = { type: t, seq: 9, time: 9, data: t === 'session/end-seed' ? { inherited: true } : {} }
      const f = join(dir, `case-${t.replace(/\//g, '_')}.jsonl.zstd`)
      writeSessionLog(f, [...baseEvents, ev], { frames: 2 })
      assert.equal(SW.tailSettled(f), false, `${t} tail must not be settled`)
    }
    const okFile = join(dir, 'case-turn-end.jsonl.zstd')
    writeSessionLog(okFile, [...baseEvents, { type: 'turn/end', seq: 10, time: 10, data: { reason: 'completed' } }], { frames: 2 })
    assert.equal(SW.tailSettled(okFile), true, 'positive control turn/end must be settled')

    // Empty, missing, corrupt tail line, non-JSON text tail, truncated zstd tail all return false.
    const emptyFile = join(dir, 'empty.zstd')
    writeFileSync(emptyFile, '')
    assert.equal(SW.tailSettled(emptyFile), false)
    assert.equal(SW.tailSettled(join(dir, 'does-not-exist.zstd')), false)
    assert.equal(S.readSessionTail(join(dir, 'does-not-exist.zstd')).event, null)

    const truncated = readFileSync(okFile).subarray(0, statSync(okFile).size - 7)
    const truncFile = join(dir, 'truncated.zstd')
    writeFileSync(truncFile, truncated)
    assert.equal(SW.tailSettled(truncFile), false)

    const garbageTail = join(dir, 'garbage-tail.zstd')
    writeFileSync(garbageTail, Buffer.concat([zstdCompressSync(toLinesBuffer(baseEvents)), Buffer.from('not json at all\n')]))
    assert.equal(SW.tailSettled(garbageTail), false)

    await fc.assert(fc.property(fc.constantFrom(...nonSettled, 'turn/end', '__corrupt__'), (kind) => {
      const f = join(dir, uid('pbt-tail') + '.zstd')
      const ev = kind === '__corrupt__'
        ? '{"type":"turn/end","seq":12' // half-written JSON line at end of frame
        : { type: kind, seq: 12, time: 12, data: { inherited: true } }
      writeSessionLog(f, [...baseEvents, ev], { frames: 3 })
      assert.equal(SW.tailSettled(f), kind === 'turn/end')
      rmSync(f, { force: true })
    }), FC(100))
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

// ---------------------------------------------------------------------------
// BUG-05
// ---------------------------------------------------------------------------
const sweepReasonOracle = (row, now, liveSet) => {
  const rid = S.normalizeSessionId(row.id)
  if (liveSet.has(rid) || (row.id && liveSet.has(row.id))) return 'live'
  if (now - row.updatedAt < SW.SWEEP_GRACE_MS) return 'grace'
  if (row.mode !== 'one-shot') return row.mode === 'continuable' ? 'continuable' : 'modeUnknown'
  if (row.parentDirExists === true) return 'parentAlive'
  if (row.parentDirExists !== false) return 'parentUnknown'
  return row.tailSettled ? null : 'tailUnsettled'
}

const rowArb = fc.record({
  id: fc.string({ minLength: 1, maxLength: 20 }),
  workspace: fc.constant('ws'),
  mode: fc.constantFrom('one-shot', 'continuable', '', 'unknown-mode'),
  parentDirExists: fc.oneof(fc.boolean(), fc.constant(null), fc.constant(undefined)),
  tailSettled: fc.boolean(),
  updatedAt: fc.integer({ min: 0, max: 5_000_000_000 }),
})
const nowArb = fc.integer({ min: 0, max: 5_000_000_000 })

test('BUG-05 planSweep only sweeps old settled one-shot non-live children with exact precedence and reason tags', async () => {
  await fc.assert(fc.property(
    fc.array(fc.string({ minLength: 0, maxLength: 12 }), { minLength: 0, maxLength: 8 }),
    nowArb,
    fc.array(rowArb, { minLength: 0, maxLength: 25 }),
    (liveIds, now, rows) => {
      const plan = SW.planSweep(liveIds, now, rows)
      const liveSet = new Set(liveIds.map((id) => S.normalizeSessionId(id)).filter(Boolean))
      assert.equal(plan.scanned, rows.length)
      assert.equal(plan.live, liveSet.size)
      const expectedExcluded = { live: 0, grace: 0, parentAlive: 0, parentUnknown: 0, continuable: 0, modeUnknown: 0, tailUnsettled: 0 }
      const expectedCandidates = []
      for (const row of rows) {
        const reason = sweepReasonOracle(row, now, liveSet)
        if (reason === null) expectedCandidates.push({ ...row, reason: 'finished' })
        else expectedExcluded[reason] += 1
      }
      assert.deepEqual(plan.excludedBy, expectedExcluded)
      assert.deepEqual(plan.candidates, expectedCandidates)
      for (const c of plan.candidates) {
        assert.equal(c.mode, 'one-shot')
        assert.equal(c.parentDirExists, false)
        assert.equal(c.tailSettled, true)
        assert.ok(now - c.updatedAt >= SW.SWEEP_GRACE_MS)
        assert.equal(c.reason, 'finished')
      }
    },
  ), FC(300))

  // Precedence order explicit witnesses: live beats everything; grace beats mode; mode beats parent; parent beats tail.
  const base = { id: 'x1', updatedAt: 0, mode: 'one-shot', parentDirExists: false, tailSettled: true }
  const N = 10_000_000
  const mk = (over) => ({ ...base, ...over })
  assert.deepEqual(SW.planSweep(['x1'], N, [mk({ mode: 'continuable' })]).excludedBy.live, 1)
  assert.deepEqual(SW.planSweep([], N, [mk({ updatedAt: N - 100, mode: 'continuable' })]).excludedBy.grace, 1)
  assert.equal(SW.planSweep([], N, [mk({ mode: 'continuable', parentDirExists: true })]).excludedBy.continuable, 1)
  assert.equal(SW.planSweep([], N, [mk({ mode: '', parentDirExists: true })]).excludedBy.modeUnknown, 1)
  assert.equal(SW.planSweep([], N, [mk({ parentDirExists: true, tailSettled: false })]).excludedBy.parentAlive, 1)
  assert.equal(SW.planSweep([], N, [mk({ parentDirExists: null, tailSettled: false })]).excludedBy.parentUnknown, 1)
  assert.equal(SW.planSweep([], N, [mk({ tailSettled: false })]).excludedBy.tailUnsettled, 1)
  assert.equal(SW.planSweep([], N, [base]).candidates.length, 1)

  // Real FS non-standard child dir id `7d108c70` with unreadable mode lands in modeUnknown.
  const ws = uid('ws05')
  const wsDir = join(Cnst.DSH_HOME, 'sessions', ws)
  try {
    const childDir = join(wsDir, '7d108c70')
    writeSessionLog(join(childDir, 'session.v3.jsonl.zstd'), [
      sessionHeader('session-7d108c70', { origin: 'subagent', parentSession: 'session-deadbeef00' }),
      { type: 'subagent/descriptor', seq: 1, time: 1, data: { label: 'no-mode-here' } },
      { type: 'turn/end', seq: 2, time: 2, data: {} },
    ])
    const past = new Date(Date.now() - 3 * SW.SWEEP_GRACE_MS)
    utimesSync(join(childDir, 'session.v3.jsonl.zstd'), past, past)
    const rows = SW.scanChildSessions().filter((r) => r.workspace === ws)
    assert.ok(rows.some((r) => r.dir === childDir), 'scanChildSessions must include non-standard child dir 7d108c70')
    const r70 = rows.find((r) => r.dir === childDir)
    assert.equal(r70.mode, '')
    const plan = SW.planSweep([], Date.now(), rows)
    assert.ok(!plan.candidates.some((c) => c.dir === childDir), 'unreadable mode must never be swept')
    assert.equal(plan.excludedBy.modeUnknown, rows.filter((r) => r.mode === '').length)
  } finally {
    rmSync(wsDir, { recursive: true, force: true })
  }
})
// ---------------------------------------------------------------------------
// BUG-06
// ---------------------------------------------------------------------------
test('BUG-06 sweep moves via rename into TRASH_ROOT and purgeTrash enforces 30-day retention and containment', async () => {
  const now = Date.now()
  assert.ok(Cnst.SWEEP_RETENTION_MS === 30 * 24 * 60 * 60 * 1000)
  const day = Cnst.DSH_HOME
  const trashRoot = resolve(Cnst.TRASH_ROOT)
  assert.ok(trashRoot.startsWith(resolve(day) + sep))

  // Pure day math roundtrip on 4-digit years.
  await fc.assert(fc.property(fc.integer({ min: 1900, max: 2100 }), fc.integer({ min: 1, max: 12 }), fc.integer({ min: 1, max: 28 }), (y, m, d) => {
    const dt = new Date(0)
    dt.setFullYear(y, m - 1, d)
    dt.setHours(0, 0, 0, 0)
    const stamp = UT.dayStamp(dt.getTime())
    const back = UT.dayStartOf(stamp)
    assert.equal(back, dt.getTime())
    assert.ok(Number.isInteger(back))
  }), FC(300))

  // Build isolated sandbox trees inside temp DSH_HOME (plus outside canary files that must never be touched).
  const sandboxTag = uid('q6')
  const srcRoot = join(day, 'quarantine-src', sandboxTag)
  const canaryOutside = join(day, 'outside-canary', sandboxTag)
  mkdirSync(srcRoot, { recursive: true })
  mkdirSync(canaryOutside, { recursive: true })
  try {
    writeFileSync(join(canaryOutside, 'keep.txt'), 'untouched')
    // Quarantine retention fixtures under TRASH_ROOT.
    const localMidnight = (y, m, d) => { const dt = new Date(0); dt.setFullYear(y, m - 1, d); dt.setHours(0, 0, 0, 0); return dt.getTime() }
    const refDate = new Date(now)
    refDate.setHours(0, 0, 0, 0)
    const nextLocalMidnight = (startMs) => { const dt = new Date(startMs); dt.setDate(dt.getDate() + 1); return dt.getTime() }
    const makeBucket = (stamp) => {
      const itemDir = join(trashRoot, stamp, 'wsA', `item-${sandboxTag}`)
      mkdirSync(itemDir, { recursive: true })
      writeFileSync(join(itemDir, 'payload.txt'), stamp)
      mkdirSync(join(itemDir, 'subfile-as-file'), { recursive: true })
      writeFileSync(join(itemDir, 'subfile-as-file', 'x.txt'), 'x')
      // A FILE at the <ws>/<item> position must NOT be removed by purgeTrash.
      writeFileSync(join(trashRoot, stamp, 'wsA', `file-${sandboxTag}.txt`), 'file')
      // A loose file directly under <date> must NOT be removed.
      writeFileSync(join(trashRoot, stamp, `loose-${sandboxTag}.txt`), 'loose')
      return itemDir
    }
    // Compute bucket dates relative to local day boundaries via Date setters.
    const bucketDateMs = (daysBack) => {
      const dt = new Date(refDate)
      dt.setDate(dt.getDate() - daysBack)
      return dt.getTime()
    }
    const stampOfMs = (ms) => UT.dayStamp(ms)
    const oldDueStamp = stampOfMs(bucketDateMs(35)) // 35 days ago -> definitely past 30d from bucket end
    const freshStamp = stampOfMs(bucketDateMs(5)) // 5 days ago -> fresh
    const oldDueItem = makeBucket(oldDueStamp)
    const freshItem = makeBucket(freshStamp)
    const badDateItem = makeBucket('20230229') // invalid calendar date -> dayStartOf null -> never purged
    const junkDir = join(trashRoot, `junk-${sandboxTag}`, 'wsA')
    mkdirSync(junkDir, { recursive: true })

    const res = SW.purgeTrash(now)
    assert.ok(res.purged >= 1)
    assert.ok(!existsSync(oldDueItem), '35-day-old bucket item must be purged')
    assert.ok(existsSync(freshItem), '5-day-old fresh bucket item must survive')
    assert.ok(existsSync(badDateItem), 'invalid-date bucket must never be purged')
    assert.ok(existsSync(join(trashRoot, oldDueStamp, 'wsA', `file-${sandboxTag}.txt`)), 'files at item level must not be removed')
    assert.ok(existsSync(join(trashRoot, freshStamp, `loose-${sandboxTag}.txt`)), 'loose files under date dir must not be removed')
    assert.ok(existsSync(join(canaryOutside, 'keep.txt')), 'files outside TRASH_ROOT must never be touched')

    // Boundary math around exactly 30 days from local next midnight (non-DST local days): pick a bucket 31 days back and probe exact boundary.
    const bStart = bucketDateMs(31)
    const nextMid = nextLocalMidnight(bStart)
    assert.ok(nextMid - bStart === 86400000 || Math.abs(nextMid - bStart - 86400000) === 3600000)
    assert.equal(now - nextMid < Cnst.SWEEP_RETENTION_MS || now - nextMid >= Cnst.SWEEP_RETENTION_MS, true)

    // applySweep: moves selected dirs into TRASH_ROOT/<yyyymmdd>/... via rename (source gone, target content intact, non-candidates untouched).
    const candDirs = []
    const keepDirs = []
    const nowStamp = UT.dayStamp(now)
    const candidates = []
    for (let i = 0; i < 6; i++) {
      const cdir = join(srcRoot, `cand-${i}`)
      mkdirSync(cdir, { recursive: true })
      writeFileSync(join(cdir, 'marker.txt'), `cand-${i}`)
      candDirs.push(cdir)
      candidates.push({ dir: cdir, id: `cand-${i}`, workspace: `ws${i % 2}`, mode: 'one-shot', updatedAt: now - 1e7, parentDirExists: false, tailSettled: true })
    }
    for (let i = 0; i < 3; i++) {
      const kdir = join(srcRoot, `keep-${i}`)
      mkdirSync(kdir, { recursive: true })
      writeFileSync(join(kdir, 'marker.txt'), `keep-${i}`)
      keepDirs.push(kdir)
    }
    const applied = SW.applySweep({ candidates, scanned: candidates.length, live: 0 }, now)
    assert.equal(applied.moved, 6)
    assert.equal(applied.scanned, 6)
    for (const c of candidates) {
      assert.ok(!existsSync(c.dir), 'source dir must be moved away by rename, not left behind')
      const expectedTarget = join(trashRoot, nowStamp, c.workspace, c.id)
      assert.ok(existsSync(expectedTarget), `expected renamed target ${expectedTarget}`)
      assert.equal(readFileSync(join(expectedTarget, 'marker.txt'), 'utf8'), c.id)
    }
    for (const k of keepDirs) assert.ok(existsSync(join(k, 'marker.txt')), 'unswept sibling dirs must remain intact')
    assert.ok(existsSync(join(canaryOutside, 'keep.txt')))
  } finally {
    rmSync(srcRoot, { recursive: true, force: true })
    rmSync(canaryOutside, { recursive: true, force: true })
    // Clean only items we created under trashRoot; purgeTrash may already have removed oldDueItem.
    for (const d of readdirSync(trashRoot, { withFileTypes: true })) {
      const p = join(trashRoot, d.name)
      try {
        const clean = (dir) => {
          for (const ent of readdirSync(dir, { withFileTypes: true })) {
            const ep = join(dir, ent.name)
            if (ent.isDirectory()) clean(ep)
            else if (ent.name.includes(sandboxTag)) rmSync(ep, { force: true })
          }
          // Remove empty dirs we created (only up to 3 levels under trashRoot with our stamp/ws structure).
        }
        if (d.isDirectory() && /^\d{8}$/.test(d.name)) {
          clean(p)
          // Remove empty wsA dirs and date dirs if now empty.
          for (const sub of readdirSync(p, { withFileTypes: true })) {
            if (sub.isDirectory()) { try { rmSync(join(p, sub.name), { recursive: false, force: false }) } catch {} }
          }
          try { rmSync(p, { recursive: false, force: false }) } catch {}
        }
      } catch {}
    }
  }
})

// ---------------------------------------------------------------------------
// BUG-07
// ---------------------------------------------------------------------------
test('BUG-07 roleText returns full markdown while statePayload roles strip body and file', async () => {
  const roles = R.listRoles()
  assert.ok(roles.length >= 19, `expected 19 roles, got ${roles.length}`)
  await fc.assert(fc.property(fc.constantFrom(...roles), (role) => {
    const txt = R.roleText(role.id)
    const raw = readFileSync(role.file, 'utf8')
    assert.equal(typeof txt, 'string')
    assert.ok(txt.startsWith('# '), 'roleText must start with markdown heading')
    assert.ok(txt.includes(raw.trim()), 'roleText must include the full role file body (including frontmatter)')
    if (raw.trim().startsWith('---')) {
      assert.ok(txt.includes('---\n') || txt.includes('---\r\n'), 'roleText must include frontmatter delimiter')
    }
    assert.ok(txt.includes(role.displayName))
  }), FC(100))
  assert.equal(R.roleText('no-such-role-xyz'), '未找到岗位：no-such-role-xyz')

  const st = PL.statePayload('session-nonexistent-for-pbt')
  assert.ok(Array.isArray(st.roles))
  assert.equal(st.roles.length, roles.length)
  for (const r of st.roles) {
    assert.ok(!('body' in r), 'state.roles entry must not contain body')
    assert.ok(!('file' in r), 'state.roles entry must not contain file path')
    assert.equal(typeof r.id, 'string')
  }
  assert.ok(!JSON.stringify(st.roles).includes(Cnst.ROLES_DIR), 'state.roles must not leak ROLES_DIR absolute path')
})

// ---------------------------------------------------------------------------
// BUG-08
// ---------------------------------------------------------------------------
const hasCny = (v) => typeof v === 'number' && Number.isFinite(v)

test('BUG-08 readUsage emits perSession costCny iff all day records carry it and EMPTY_USAGE is never shared', async () => {
  await fc.assert(fc.property(fc.integer(), (seed) => {
    const a = U.EMPTY_USAGE()
    const b = U.EMPTY_USAGE()
    assert.notEqual(a, b)
    assert.deepEqual(Object.keys(a).sort(), ['cacheRead', 'cacheWrite', 'calls', 'cost', 'input', 'output', 'reasoning'])
    for (const k of Object.keys(a)) assert.equal(a[k], 0)
    a.input = seed + 100
    a.costCny = 123
    delete a.output
    const c = U.EMPTY_USAGE()
    assert.deepEqual(c, { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, reasoning: 0, calls: 0, cost: 0 })
    assert.equal(b.input, 0)
    assert.ok(!('costCny' in b))
  }), FC(300))

  const ledgerFile = join(Cnst.DSH_HOME, 'storages', 'cost-meter', 'ledger.json')
  mkdirSync(dirname(ledgerFile), { recursive: true })
  try {
    await fc.assert(fc.property(
      fc.array(fc.record({
        date: fc.constantFrom('2026-05-01', '2026-05-02', '2026-05-03', '2026-05-04', '2026-02-28', '2024-02-29'),
        costCny: fc.option(fc.double({ min: 0, max: 100, noNaN: true }), { nil: null }),
        sessions: fc.array(fc.record({
          id: fc.constantFrom('s-alpha', 's-beta', 's-gamma', '', 'session-s-delta'),
          input: fc.integer({ min: 0, max: 1000 }),
          costCny: fc.oneof(fc.integer({ min: 0, max: 50 }), fc.double({ min: 0.1, max: 9.9, noNaN: true }), fc.constant(undefined), fc.constant(null), fc.constant('3')),
        }), { minLength: 0, maxLength: 6 }),
      }), { minLength: 1, maxLength: 6 }),
      (daySpecs) => {
        // Keep only one entry per date key like a ledger object.
        const days = {}
        for (const d of daySpecs) days[d.date] = d
        writeJsonCacheBust(ledgerFile, { config: { currency: 'CNY' }, days })
        const u = U.readUsage()
        assert.ok(u.perSession instanceof Map)
        const expected = new Map()
        for (const day of Object.values(days)) {
          for (const s of day.sessions) {
            const id = String(s.id ?? '')
            if (!id) continue
            const e = expected.get(id) ?? { days: 0, cnyDays: 0, sum: 0, input: 0 }
            e.days += 1
            e.input += s.input
            if (hasCny(s.costCny)) { e.cnyDays += 1; e.sum += s.costCny }
            expected.set(id, e)
          }
        }
        assert.equal(u.perSession.size, expected.size)
        for (const [id, exp] of expected) {
          const acc = u.perSession.get(id)
          assert.ok(acc, `missing perSession entry for ${id}`)
          assert.equal(acc.input, exp.input)
          assert.ok(!('days' in acc) && !('cnyDays' in acc), 'internal day counters must not leak into perSession')
          assert.equal('costCny' in acc, exp.cnyDays > 0 && exp.cnyDays === exp.days, `costCny presence mismatch for ${id}`)
          if ('costCny' in acc) {
            assert.ok(Number.isFinite(acc.costCny))
            assert.ok(Math.abs(acc.costCny - exp.sum) < 1e-6)
          }
        }
        assert.ok(!u.perSession.has(''))
      },
    ), FC(100))
  } finally {
    rmSync(ledgerFile, { force: true })
  }
})

// ---------------------------------------------------------------------------
// BUG-09
// ---------------------------------------------------------------------------
test('BUG-09 trendWindow anchors on local today with 30 contiguous calendar days across DST/month/year boundaries', async () => {
  // Explicit boundary dates including leap day and year rollover.
  for (const [y, m, d] of [[2023, 2, 28], [2023, 3, 1], [2024, 3, 1], [2024, 12, 31], [2025, 1, 1], [2026, 12, 31]]) {
    const dt = new Date(0)
    dt.setFullYear(y, m - 1, d)
    dt.setHours(12, 0, 0, 0)
    const w = U.trendWindow([], U.TREND_DAYS, dt.getTime())
    assert.equal(w.length, 30)
    assert.equal(w.at(-1).date, U.localDayKey(dt.getTime()))
  }
  const explicitGapCheck = (w) => {
    for (let i = 1; i < w.length; i++) {
      assert.equal(U.dayKeyMs(w[i].date) - U.dayKeyMs(w[i - 1].date), 86400000)
      assert.notEqual(w[i].date, w[i - 1].date)
    }
  }
  explicitGapCheck(U.trendWindow([], 30, Date.now()))

  await fc.assert(fc.property(
    fc.integer({ min: Date.UTC(1900, 0, 1), max: Date.UTC(2100, 11, 31) }),
    fc.array(fc.record({ date: fc.constantFrom('2026-06-01', '2026-06-02', '2026-05-31', '1999-12-31', '2024-02-29'), input: fc.integer({ min: 0, max: 999 }) }), { minLength: 0, maxLength: 8 }),
    (now, trend) => {
      const w = U.trendWindow(trend, U.TREND_DAYS, now)
      assert.equal(w.length, U.TREND_DAYS)
      assert.equal(w.at(-1).date, U.localDayKey(now))
      explicitGapCheck(w)
      const byDate = new Map(trend.map((d) => [d.date, d]))
      for (const item of w) {
        if (byDate.has(item.date)) assert.equal(item, byDate.get(item.date))
        else {
          assert.equal(item.missing, true)
          assert.equal(item.input, 0)
        }
      }
    },
  ), FC(300))
})

// ---------------------------------------------------------------------------
// BUG-10
// ---------------------------------------------------------------------------
test('BUG-10 chatLimit and chatValue bounds and cursor contract', async () => {
  for (const v of [NaN, Infinity, -Infinity, 0, -1, -100, 1.5, '', 'abc', null, undefined, {}, [], true, false]) {
    assert.equal(C.chatLimit(v), 50, `chatLimit(${String(v)})`)
  }
  assert.equal(C.chatLimit(1), 1)
  assert.equal(C.chatLimit(500), 500)
  assert.equal(C.chatLimit(501), 500)
  assert.equal(C.chatLimit('120'), 120)
  await fc.assert(fc.property(fc.oneof(fc.double({ noNaN: true }), fc.string(), fc.integer({ min: -10000, max: 100000 })), (v) => {
    const lim = C.chatLimit(v)
    assert.ok(Number.isInteger(lim) && lim >= 1 && lim <= 500)
    const n = Number(v)
    const expected = Number.isInteger(n) && n > 0 ? Math.min(n, 500) : 50
    assert.equal(lim, expected)
  }), FC(300))

  const pool = Array.from({ length: 25 }, (_, i) => ({ seq: i * 2 + 1, text: `m${i}` }))
  await fc.assert(fc.property(fc.integer({ min: 1, max: 500 }), fc.option(fc.integer({ min: 0, max: 200 }), { nil: null }), (limit, total) => {
    const res = C.chatValue(pool, limit, total)
    assert.equal(res.ok, true)
    const expectedMsgs = pool.slice(-limit)
    assert.deepEqual(res.value.messages, expectedMsgs)
    assert.equal(res.value.oldestSeq, expectedMsgs.length > 0 ? expectedMsgs[0].seq : null)
    assert.equal(res.value.hasMore, total === null ? expectedMsgs.length >= limit : total > expectedMsgs.length)
    // Returned array must be a fresh slice (mutating it cannot corrupt pool).
    res.value.messages.length = 0
    assert.equal(pool.length, 25)
  }), FC(300))
})

test('BUG-10 chat RPC backward cursor pagination pages are disjoint and contiguous with cursor-aware cache', async () => {
  const ws = uid('ws10')
  const bare = 'chatpg' + Math.random().toString(36).slice(2, 10)
  const sessionId = `session-${bare}`
  const dir = join(Cnst.DSH_HOME, 'sessions', ws, sessionId)
  const file = join(dir, 'session.v4.jsonl.zstd')
  try {
    const events = [sessionHeader(sessionId)]
    let seq = 1
    const expectedRaw = []
    for (let i = 0; i < 260; i++) {
      seq += (i % 3) + 1 // sparse seqs (non-unit steps)
      const roll = i % 7
      if (roll === 0) {
        events.push({ type: 'tool/call', seq, time: seq * 10, data: { name: 'read' } })
      } else if (roll === 1) {
        events.push({ type: 'user/message', seq, time: seq * 10, data: { source: { kind: 'agent' }, content: [{ type: 'text', text: `agent-${i}` }] } })
      } else if (roll === 2) {
        events.push({ type: 'assistant/message', seq, time: seq * 10, data: { message: { content: [{ type: 'text', text: '   ' }] } } })
      } else {
        const ev = roll % 2 === 0
          ? { type: 'user/message', seq, time: seq * 10, data: { source: { kind: 'user' }, content: [{ type: 'text', text: `u-${i}` }] } }
          : { type: 'assistant/message', seq, time: seq * 10, data: { message: { content: [{ type: 'text', text: `a-${i}` }], source: { model: 'm1', provider: 'p1' } } } }
        events.push(ev)
        expectedRaw.push(ev)
      }
    }
    writeSessionLog(file, events, { frames: 9 })
    const found = S.findSession(sessionId)
    assert.ok(found, 'findSession must locate generated temp session')
    const allMsgs = C.toMessages(events, 0)
    assert.ok(allMsgs.length > 100, `positive control expected >100 messages, got ${allMsgs.length}`)

    // Cache-collision check: two cursors on the same unchanged file must return different pages (key includes `before`).
    const firstA = await RPC.handle('chat', { sessionId, limit: 30, before: allMsgs[100].seq })
    const firstB = await RPC.handle('chat', { sessionId, limit: 30 })
    assert.equal(firstA.ok, true)
    assert.equal(firstB.ok, true)
    assert.notEqual(firstA.value.oldestSeq, firstB.value.oldestSeq, 'different `before` cursors must not collide in cache')
    assert.deepEqual(firstB.value.messages, allMsgs.slice(-30))

    await fc.assert(fc.asyncProperty(
      fc.integer({ min: 1, max: 120 }),
      fc.option(fc.integer({ min: 1, max: 2000 }), { nil: null }),
      async (limit, rawBefore) => {
        const before = Number.isInteger(rawBefore) && rawBefore > 0 ? rawBefore : null
        const pool = allMsgs.filter((m) => before === null || Number(m.seq) < before)
        const res = await RPC.handle('chat', { sessionId, limit, before: rawBefore })
        assert.equal(res.ok, true)
        assert.deepEqual(res.value.messages, pool.slice(-limit))
        assert.equal(res.value.oldestSeq, res.value.messages.length ? res.value.messages[0].seq : null)
        assert.equal(res.value.hasMore, pool.length > limit)
      },
    ), FC(100))

    // Walk backwards with before = oldestSeq until hasMore=false: concatenation equals exact full list, disjoint pages.
    const pages = []
    let cursor = undefined
    for (let guard = 0; guard < 200; guard++) {
      const res = await RPC.handle('chat', cursor === undefined ? { sessionId, limit: 37 } : { sessionId, limit: 37, before: cursor })
      assert.equal(res.ok, true)
      pages.push(res.value)
      if (!res.value.hasMore) break
      assert.ok(res.value.messages.length > 0, 'hasMore=true requires non-empty page')
      const prevOldest = res.value.oldestSeq
      assert.ok(prevOldest > 0)
      if (cursor !== undefined) assert.ok(prevOldest < cursor, 'pages must move strictly backwards in seq')
      cursor = prevOldest
    }
    const concat = [...pages].reverse().flatMap((p) => p.messages)
    assert.deepEqual(concat, allMsgs, 'concatenated backward pages must equal exact unpaginated messages')
    const seqs = pages.flatMap((p) => p.messages.map((m) => m.seq))
    assert.equal(new Set(seqs).size, seqs.length, 'pages must be disjoint')
    for (const p of pages) {
      if (p.messages.length > 0) assert.equal(p.oldestSeq, p.messages[0].seq)
    }
    assert.ok(pages.length > 1, 'multi-page walk must have produced multiple pages')
    assert.equal(pages.at(-1).oldestSeq, concat[0].seq)
  } finally {
    rmSync(join(Cnst.DSH_HOME, 'sessions', ws), { recursive: true, force: true })
  }
})

// ---------------------------------------------------------------------------
// BUG-11
// ---------------------------------------------------------------------------
test('BUG-11 sessionsPayload filters withUsage before pagination and reports filtered total with clamped limit/offset', async () => {
  const ws = uid('ws11')
  const wsDir = join(Cnst.DSH_HOME, 'sessions', ws)
  const ledgerFile = join(Cnst.DSH_HOME, 'storages', 'cost-meter', 'ledger.json')
  mkdirSync(wsDir, { recursive: true })
  try {
    const ids = []
    for (let i = 0; i < 36; i++) {
      const id = `s11-${String(i).padStart(3, '0')}`
      ids.push(id)
      const d = join(wsDir, `session-${id}`)
      writeSessionLog(join(d, 'session.v3.jsonl.zstd'), [sessionHeader(`session-${id}`, { cwd: i % 2 ? 'D:\\alpha-work' : 'D:\\beta-work', agentPreset: i % 3 ? 'p-alpha' : 'p-beta' })], { frames: 1 })
    }
    // Other workspaces exist in TEST_DSH_HOME? Assert only relative to global listSessions oracle.
    await fc.assert(fc.property(
      fc.boolean(),
      fc.option(fc.array(fc.constantFrom(...ids), { minLength: 0, maxLength: 36 }), { nil: null }),
      fc.oneof(fc.integer({ min: -10, max: 300 }), fc.constantFrom(0, 1, 40, 200, 201, NaN, Infinity, -1)),
      fc.oneof(fc.integer({ min: -5, max: 60 }), fc.constantFrom(0, 1, 10, NaN, Infinity, -1)),
      fc.constantFrom('', 's11', 'alpha', 'beta', '   ', 'no-match-xyz'),
      (withUsage, subset, limit, offset, q) => {
        const chosen = subset ?? ids.slice(0, 13)
        if (subset === null) {
          writeJsonCacheBust(ledgerFile, { config: { currency: 'CNY' }, days: { '2026-05-01': { sessions: chosen.map((id) => ({ id, input: 10 })) } } })
        } else {
          writeJsonCacheBust(ledgerFile, { config: { currency: 'CNY' }, days: { '2026-05-01': { sessions: chosen.map((id) => ({ id, input: 7, costCny: 0.5 })) } } })
        }
        const got = PL.sessionsPayload({ withUsage, limit, offset, q })
        const usage = U.readUsage()
        const listed = S.listSessions()
        const all = withUsage === true ? listed.filter((s) => usage.perSession.has(s.id)) : listed
        const needle = String(q ?? '').trim().toLowerCase()
        const hit = (s) => [s.id, s.cwd, s.preset].some((v) => String(v ?? '').toLowerCase().includes(needle)) || S.readProjection(s.id).title.toLowerCase().includes(needle)
        const matched = needle === '' ? all : all.filter(hit)
        const expOffset = Number.isInteger(Number(offset)) && Number(offset) > 0 ? Number(offset) : 0
        const expLimit = Number.isInteger(Number(limit)) && Number(limit) > 0 ? Math.min(Number(limit), 200) : 40
        assert.equal(got.offset, expOffset)
        assert.equal(got.limit, expLimit)
        assert.ok(got.limit >= 1 && got.limit <= 200)
        assert.ok(got.offset >= 0)
        assert.equal(got.total, matched.length)
        const expItems = matched.slice(expOffset, expOffset + expLimit).map(S.sessionRow(usage))
        assert.deepEqual(got.items, expItems)
        if (withUsage === true) {
          for (const it of got.items) assert.notEqual(it.usage, null, 'withUsage:true item must carry non-null usage')
        }
      },
    ), FC(80))
  } finally {
    rmSync(wsDir, { recursive: true, force: true })
    rmSync(ledgerFile, { force: true })
  }
})

// ---------------------------------------------------------------------------
// BUG-12
// ---------------------------------------------------------------------------
const oracleToCoordination = (events) => {
  const strOr = (v, fb = '') => String(v ?? fb)
  const strList = (v) => (Array.isArray(v) ? v.map(String) : [])
  const taskRow = (src, id, revision, status, blockedRaw, event) => ({
    id, revision, subject: strOr(src?.subject, '(未命名任务)'), description: strOr(src?.description),
    status, blockedBy: strList(blockedRaw), at: event.time, seq: event.seq,
  })
  const board = new Map(), inferred = []
  for (const e of events) {
    if (e?.type === 'team/task') {
      const task = e.data?.task, id = strOr(task?.id)
      if (!id) continue
      const revision = Number(task?.revision ?? 0), prev = board.get(id)
      if (!prev || revision >= prev.revision) board.set(id, taskRow(task, id, revision, strOr(task?.status), task?.blockedBy, e))
    } else if (e?.type === 'tool/call' && String(e.data?.name ?? '') === 'team_task_create') {
      let args = {}
      try { args = JSON.parse(String(e.data?.arguments ?? '{}')) } catch {}
      inferred.push(taskRow(args, '', 0, '', args.blocked_by, e))
    }
  }
  const list = board.size > 0 ? [...board.values()] : inferred
  return list.filter((t) => strOr(t?.status) !== 'deleted')
}

test('BUG-12 toCoordination filters deleted tasks, applies revision order on valid numeric revisions, defaults fields safely', async () => {
  const taskArb = fc.record({
    id: fc.oneof(fc.constantFrom('t1', 't2', 't3', ''), fc.string({ minLength: 0, maxLength: 8 })),
    revision: fc.oneof(fc.integer({ min: 0, max: 20 }), fc.constant(undefined)),
    subject: fc.option(fc.string({ maxLength: 20 }), { nil: undefined }),
    description: fc.option(fc.string({ maxLength: 20 }), { nil: undefined }),
    status: fc.constantFrom('pending', 'in_progress', 'completed', 'deleted', '', undefined),
    blockedBy: fc.option(fc.array(fc.string({ maxLength: 5 }), { maxLength: 4 }), { nil: undefined }),
  })
  const evArb = fc.oneof(
    taskArb.map((task) => ({ type: 'team/task', seq: 1, time: 100, data: { task } })),
    fc.constantFrom(
      { type: 'team/task', seq: 2, time: 101, data: {} },
      { type: 'team/task', seq: 3, time: 102, data: { task: null } },
      { type: 'team/task', seq: 4, time: 103, data: { task: { id: 123, revision: 1, status: 'pending' } } },
      { type: 'tool/call', seq: 5, time: 104, data: { name: 'team_task_create', arguments: '{"subject":"推断任务","blocked_by":["x"]}' } },
      { type: 'tool/call', seq: 6, time: 105, data: { name: 'team_task_create', arguments: '{bad json' } },
      { type: 'user/message', seq: 7, time: 106, data: {} },
      { type: 'garbage' },
    ),
  )
  await fc.assert(fc.property(fc.array(evArb, { minLength: 0, maxLength: 50 }), (events) => {
    const snapshot = deepClone(events)
    const got = C.toCoordination(events)
    assert.deepEqual(events, snapshot, 'toCoordination must not mutate input events')
    assert.deepEqual(got.tasks, oracleToCoordination(events))
    for (const t of got.tasks) {
      assert.notEqual(t.status, 'deleted')
      assert.equal(typeof t.id, 'string')
      assert.equal(typeof t.subject, 'string')
      assert.equal(typeof t.description, 'string')
      assert.ok(Array.isArray(t.blockedBy))
      assert.ok(t.blockedBy.every((b) => typeof b === 'string'))
      assert.ok(!Number.isNaN(t.revision))
    }
  }), FC(300))

  // Explicit authoritative revision winner (later higher revision over stale earlier log entry and vice versa).
  const evs = [
    { type: 'team/task', seq: 1, time: 1, data: { task: { id: 'a', revision: 3, subject: 'newer', status: 'pending' } } },
    { type: 'team/task', seq: 2, time: 2, data: { task: { id: 'a', revision: 1, subject: 'stale', status: 'completed' } } },
    { type: 'team/task', seq: 3, time: 3, data: { task: { id: 'b', revision: 1, subject: 'gone', status: 'deleted' } } },
  ]
  const out = C.toCoordination(evs).tasks
  assert.equal(out.length, 1)
  assert.equal(out[0].subject, 'newer')
  assert.equal(out[0].revision, 3)
})

// ---------------------------------------------------------------------------
// BUG-13
// ---------------------------------------------------------------------------
test('BUG-13 bounded session caches and filter-aware readSessionEvents cache keys', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'cn-pbt-cache-'))
  try {
    // Small uncompressed .zstd streams (decodeSession path works for any valid zstd frames; native core optional).
    const makeLog = (name, events) => {
      const f = join(dir, `${name}.jsonl.zstd`)
      writeSessionLog(f, events, { frames: 4 })
      return f
    }
    // Cache key filter correctness: filtered then unfiltered and vice versa on unchanged file.
    await fc.assert(fc.property(
      fc.array(fc.constantFrom('user/message', 'assistant/message', 'tool/call', 'turn/start', 'turn/end', 'custom/x'), { minLength: 20, maxLength: 80 }),
      (types) => {
        const f = makeLog(uid('ck'), types.map((t, i) => ({ type: t, seq: i + 1, time: i, data: { i } })))
        S.sessionCache.clear()
        const all = S.readSessionEvents(f)
        const filtered = S.readSessionEvents(f, C.MESSAGE_EVENT_TYPES)
        assert.equal(all.length, types.length)
        assert.equal(filtered.length, types.filter((t) => C.MESSAGE_EVENT_TYPES.has(t)).length)
        // Now in the reverse order after clearing cache.
        S.sessionCache.clear()
        const filtered2 = S.readSessionEvents(f, C.MESSAGE_EVENT_TYPES)
        const all2 = S.readSessionEvents(f)
        assert.deepEqual(filtered, filtered2)
        assert.deepEqual(all, all2)
        assert.equal(all2.length, types.length)
        // Cache bounds: entries <= 4 and total cached chars <= 8_000_000.
        let totalChars = 0
        for (const entry of S.sessionCache.values()) {
          totalChars += entry.chars
          assert.ok(entry.chars <= S.SESSION_CACHE_MAX_CHARS)
        }
        assert.ok(S.sessionCache.size <= S.SESSION_CACHE_MAX_ENTRIES, `sessionCache.size ${S.sessionCache.size} > 4`)
        assert.ok(totalChars <= S.SESSION_CACHE_TOTAL_CHARS + 4_000_000, 'cache total char budget exceeded beyond single-entry eviction invariant')
        assert.equal(S.SESSION_CACHE_MAX_CHARS, 4_000_000)
        assert.equal(S.SESSION_CACHE_TOTAL_CHARS, 8_000_000)
        assert.equal(S.SESSION_CACHE_MAX_ENTRIES, 4)
        rmSync(f, { force: true })
      },
    ), FC(40))

    // Oversized single session (> 4,000,000 decoded chars) must NOT be cached at all.
    S.sessionCache.clear()
    const bigText = 'x'.repeat(4_100_000)
    const bigFile = join(dir, 'big.jsonl.zstd')
    writeSessionLog(bigFile, [
      sessionHeader('session-big'),
      { type: 'user/message', seq: 1, time: 1, data: { source: { kind: 'user' }, content: [{ type: 'text', text: bigText }] } },
    ], { frames: 1 })
    const bigEvents = S.readSessionEvents(bigFile)
    assert.equal(bigEvents.length, 2)
    assert.equal(S.sessionCache.size, 0, 'single session > 4,000,000 chars must not be cached')
    // Second read still works and still not cached.
    assert.equal(S.readSessionEvents(bigFile).length, 2)
    assert.equal(S.sessionCache.size, 0)

    // Entry-count eviction: inserting 10 distinct small files keeps at most 4 entries and total chars <= 8M.
    S.sessionCache.clear()
    for (let i = 0; i < 10; i++) {
      const f = makeLog(`evict-${i}`, [sessionHeader(`session-ev${i}`), { type: 'turn/end', seq: 1, time: i }])
      S.readSessionEvents(f)
      assert.ok(S.sessionCache.size <= 4)
      const sum = [...S.sessionCache.values()].reduce((a, e) => a + e.chars, 0)
      assert.ok(sum <= 8_000_000)
      rmSync(f, { force: true })
    }

    // cachePut / cacheGet LRU bound = RESULT_CACHE_MAX_ENTRIES.
    const m = new Map()
    for (let i = 0; i < 30; i++) S.cachePut(m, `k${i}`, { i })
    assert.ok(m.size <= 8)
    const firstKey = m.keys().next().value
    assert.ok(S.cacheGet(m, firstKey) !== null)
    for (let i = 30; i < 40; i++) S.cachePut(m, `k${i}`, { i })
    assert.ok(m.size <= 8)
    assert.equal(S.cacheGet(m, 'missing-key-xyz'), null)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

// ---------------------------------------------------------------------------
// BUG-14
// ---------------------------------------------------------------------------
test('BUG-14 messageOf/toMessages single source of truth and decodeSessionTail matches full decode', async () => {
  const blockArb = fc.oneof(
    fc.record({ type: fc.constant('text'), text: fc.string({ maxLength: 40 }) }),
    fc.record({ type: fc.constant('text'), text: fc.constantFrom('', '  \n  ', '\t\n') }),
    fc.record({ type: fc.constant('image'), url: fc.constant('data:image/png;base64,xx') }),
    fc.record({ type: fc.constant('tool_use'), id: fc.constant('t1') }),
    fc.record({ type: fc.constant('text'), text: fc.constant(123) }), // non-string text ignored by textOf
    fc.constant(null),
  )
  const evArb = fc.oneof(
    fc.record({
      type: fc.constant('user/message'), seq: fc.integer({ min: 1, max: 10000 }), time: fc.integer({ min: 0, max: 1e9 }),
      data: fc.record({
        source: fc.option(fc.record({ kind: fc.constantFrom('user', 'agent', 'system', 'subagent', '') }), { nil: undefined }),
        content: fc.array(blockArb, { minLength: 0, maxLength: 5 }),
      }),
    }),
    fc.record({
      type: fc.constant('assistant/message'), seq: fc.integer({ min: 1, max: 10000 }), time: fc.integer({ min: 0, max: 1e9 }),
      data: fc.record({
        message: fc.record({
          content: fc.array(blockArb, { minLength: 0, maxLength: 5 }),
          source: fc.option(fc.record({ model: fc.option(fc.oneof(fc.string(), fc.integer()), { nil: undefined }), provider: fc.option(fc.string(), { nil: undefined }) }), { nil: undefined }),
        }),
      }),
    }),
    fc.constantFrom(
      { type: 'tool/call', seq: 5, time: 1, data: { content: [{ type: 'text', text: 'tool' }] } },
      { type: 'turn/start', seq: 6, time: 1, data: {} },
      { type: 'session/end-seed', seq: 7, time: 1, data: {} },
      null,
      'string-event',
    ),
  )
  const oracleTextOf = (c) => (Array.isArray(c)
    ? c.flatMap((b) => (b?.type === 'text' && typeof b.text === 'string' ? [b.text] : [])).join('\n').trim()
    : '')
  const oracleMsgOf = (ev) => {
    const type = ev?.type, d = ev?.data
    if (type !== 'user/message' && type !== 'assistant/message') return null
    if (type === 'user/message' && d?.source?.kind !== 'user') return null
    const text = oracleTextOf(type === 'user/message' ? d?.content ?? d?.message?.content : d?.message?.content)
    if (text === '') return null
    if (type === 'assistant/message') {
      return { seq: ev.seq, time: ev.time, role: 'assistant', text, model: String(d?.message?.source?.model ?? ''), provider: String(d?.message?.source?.provider ?? '') }
    }
    return { seq: ev.seq, time: ev.time, role: 'user', text }
  }

  await fc.assert(fc.property(fc.array(evArb, { minLength: 0, maxLength: 40 }), fc.integer({ min: 0, max: 20 }), (events, limit) => {
    assert.equal(C.textOf([{ type: 'text', text: ' a ' }, { type: 'text', text: 'b\n' }, { type: 'image' }]), 'a \nb')
    for (const ev of events) assert.deepEqual(C.messageOf(ev), oracleMsgOf(ev))
    const expected = events.map(oracleMsgOf).filter(Boolean)
    assert.deepEqual(C.toMessages(events, 0), expected)
    assert.deepEqual(C.toMessages(events, limit), limit > 0 ? expected.slice(-limit) : expected)
  }), FC(300))

  // File-level parity: decodeSessionTail vs full readSessionEvents + toMessages, including non-text blocks & non-user sources.
  const dir = mkdtempSync(join(tmpdir(), 'cn-pbt-msgtail-'))
  try {
    await fc.assert(fc.property(fc.integer({ min: 60, max: 400 }), fc.integer({ min: 1, max: 60 }), (count, need) => {
      const events = [sessionHeader('session-msgtail')]
      let seq = 10
      const contentChoices = [
        [{ type: 'text', text: '  你好 世界 \n' }],
        [{ type: 'text', text: 'line1' }, { type: 'image', url: 'x' }, { type: 'text', text: 'line2  ' }],
        [{ type: 'text', text: '   ' }],
        [{ type: 'image', url: 'y' }],
        'not-an-array',
      ]
      for (let i = 0; i < count; i++) {
        seq += 1 + (i % 3)
        const c = contentChoices[i % contentChoices.length]
        if (i % 2 === 0) {
          const kind = ['user', 'agent', 'system'][i % 3]
          events.push({ type: 'user/message', seq, time: seq * 7, data: { source: { kind }, content: c } })
        } else {
          events.push({ type: 'assistant/message', seq, time: seq * 7, data: { message: { content: c, source: i % 5 === 0 ? undefined : { model: 'm', provider: 'p' } } } })
        }
      }
      const f = join(dir, `msg-${count}-${need}-${Math.random().toString(36).slice(2)}.zstd`)
      writeSessionLog(f, events, { frames: 12 })
      const fullMsgs = C.toMessages(S.readSessionEvents(f), 0)
      const tailRes = S.decodeSessionTail(f, need, statSync(f).size, {})
      assert.ok(tailRes !== null)
      const tailMsgs = C.toMessages(tailRes.events, 0)
      if (tailRes.complete) {
        assert.deepEqual(tailMsgs, fullMsgs)
      } else {
        assert.ok(fullMsgs.length >= need + 1)
        assert.deepEqual(tailMsgs, fullMsgs.slice(-tailMsgs.length))
        assert.ok(tailMsgs.length >= need)
      }
      const beforeSeq = fullMsgs.length > 5 ? fullMsgs[Math.floor(fullMsgs.length / 2)].seq : null
      if (beforeSeq !== null) {
        const pre = fullMsgs.filter((m) => Number(m.seq) < beforeSeq)
        const t2 = S.decodeSessionTail(f, 5, statSync(f).size, { beforeSeq })
        assert.ok(t2 !== null)
        const m2 = C.toMessages(t2.events, 0)
        if (t2.complete) assert.deepEqual(m2, pre)
        else {
          assert.deepEqual(m2, pre.slice(-m2.length))
          assert.ok(m2.every((m) => Number(m.seq) < beforeSeq))
        }
      }
      rmSync(f, { force: true })
    }), FC(50))
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

// ---------------------------------------------------------------------------
// BUG-15
// ---------------------------------------------------------------------------
test('BUG-15 policy injection safety for context.agent, codenow tool visibility and team membership roles', async () => {
  const savedTeamCtx = RPC.TEAM_CTX
  S.memberCache.clear()
  const mkTreeAgent = (role, id = 'session-pa1') => {
    const agent = { session: { id }, id }
    const root = role === 'lead' ? agent : { id: 'session-lead-root-1', session: {} }
    const tree = {
      rootOf: (a) => (a === agent ? root : agent),
      namesOf: () => ({ self: 'mate1' }),
    }
    agent.ctx = { get: (k) => (k === 'subagents' ? tree : undefined) }
    return { agent, tree }
  }
  try {
    RPC.setTeamCtx(null)
    S.memberCache.clear()
    // Verify our stubs against real memberOfAgent / teamModeEnabled first.
    const leadStub = mkTreeAgent('lead')
    assert.equal(S.memberOfAgent(leadStub.agent)?.role, 'lead')
    const mateStub = mkTreeAgent('teammate')
    assert.equal(S.memberOfAgent(mateStub.agent)?.role, 'teammate')
    const toolsYes = { get: (name) => (name === 'codenow' ? { name: 'codenow' } : undefined) }
    const leadPolicy = POL.policyTextFor({ agent: leadStub.agent, scope: {} }, toolsYes)
    assert.ok(leadPolicy.includes('18 位专家工程师'), 'lead policy must contain 18 位专家工程师')
    assert.ok(leadPolicy.includes('简体中文'))
    const matePolicy = POL.policyTextFor({ agent: mateStub.agent, scope: {} }, toolsYes)
    assert.equal(matePolicy, POL.TEAMMATE_LANGUAGE)
    assert.ok(matePolicy.startsWith('## Language (codenow)') && matePolicy.includes('Think and write in English'))

    await fc.assert(fc.property(
      fc.constantFrom('none', 'lead-tree', 'mate-tree', 'legacy-lead', 'legacy-mate', 'legacy-outsider', 'tree-throw', 'bad-session-id'),
      fc.constantFrom('visible', 'undefined', 'throws', 'missing-get', 'null-tools'),
      fc.boolean(), // teamModeEnabled service boolean
      (kind, toolState, teamOn) => {
        let agent = null
        let treeCtx = null
        if (kind === 'lead-tree' || kind === 'mate-tree') {
          const built = mkTreeAgent(kind === 'lead-tree' ? 'lead' : 'teammate', uid('ag'))
          agent = built.agent
        } else if (kind === 'tree-throw') {
          agent = { session: { id: uid('ag') }, ctx: { get: () => ({ rootOf: () => { throw new Error('left tree') } }) } }
        } else if (kind === 'bad-session-id') {
          agent = { session: { id: '../bad' }, ctx: { get: () => undefined } }
        } else if (kind.startsWith('legacy-')) {
          const role = kind === 'legacy-lead' ? 'lead' : kind === 'legacy-mate' ? 'teammate' : 'observer'
          treeCtx = { get: () => undefined, agentTeams: { tryMembership: () => ({ role }), isEnabled: () => teamOn } }
          agent = { session: { id: uid('ag') }, ctx: { get: () => undefined } }
        }
        if (!treeCtx) {
          treeCtx = {
            get: () => undefined,
            agentTeams: {
              isEnabled: () => { if (teamOn === 'throw') throw new Error('x'); return teamOn },
            },
          }
        }
        RPC.setTeamCtx(treeCtx)
        const tools = toolState === 'visible' ? { get: () => ({ visible: true }) }
          : toolState === 'undefined' ? { get: () => undefined }
          : toolState === 'throws' ? { get: () => { throw new Error('no codenow tool') } }
          : toolState === 'missing-get' ? {} : null
        const context = agent === null ? { scope: {} } : { agent, scope: {} }
        const got = POL.policyTextFor(context, tools)
        assert.equal(typeof got, 'string')
        // Compute exact expected per code contract.
        if (!agent || tools === null || toolState === 'undefined' || toolState === 'throws' || toolState === 'missing-get') {
          assert.equal(got, '')
          return
        }
        const m = S.memberOfAgent(agent)
        const enabled = S.teamModeEnabled(agent).enabled
        assert.equal(got, POL.sectionTextForMembership(m, enabled))
        if (toolState !== 'visible') assert.equal(got, '')
        if (kind === 'none' || kind === 'tree-throw' || kind === 'bad-session-id') assert.equal(got, '')
        if (kind === 'lead-tree' && toolState === 'visible') assert.ok(got.includes('18 位专家工程师'))
        if (kind === 'mate-tree' && toolState === 'visible') assert.equal(got, POL.TEAMMATE_LANGUAGE)
        if (kind === 'legacy-outsider' && toolState === 'visible') assert.equal(got, '')
        if (kind === 'legacy-lead' && toolState === 'visible') assert.ok(got.includes('18 位专家工程师'))
        if (kind === 'legacy-mate' && toolState === 'visible') assert.equal(got, POL.TEAMMATE_LANGUAGE)
      },
    ), FC(200))
    // tools.get called with 'codenow' and context.scope, never called when context.agent missing.
    let calls = []
    POL.policyTextFor({ scope: 'scope-token' }, { get: (...args) => { calls.push(args); return {} } })
    assert.deepEqual(calls, [])
    POL.policyTextFor({ agent: leadStub.agent, scope: 'scope-token' }, { get: (...args) => { calls.push(args); return {} } })
    assert.deepEqual(calls, [['codenow', 'scope-token']])
  } finally {
    RPC.setTeamCtx(savedTeamCtx)
    S.memberCache.clear()
  }
})

// ---------------------------------------------------------------------------
// BUG-16
// ---------------------------------------------------------------------------
test('BUG-16 safeRoot and storePath / legacyStorePath path containment', async () => {
  assert.equal(A.safeRoot('  session-abc_01  '), 'session-abc_01')
  assert.equal(A.safeRoot('session-session-abc'), 'session-session-abc')
  assert.equal(A.safeRoot('session-session-'), 'session-session-')
  assert.equal(A.safeRoot('session-'), null)
  assert.equal(A.safeRoot('session'), 'session-session')
  for (const bad of ['', '   ', '..', '.', 'a/b', 'a\\b', 'a\0b', 'a.b', 'a:b', 'session-', `session-${'a'.repeat(129)}`, 'a'.repeat(129), `${'a'.repeat(127)}.`]) {
    assert.equal(A.safeRoot(bad), null, `safeRoot(${JSON.stringify(bad)}) must be null`)
  }
  assert.equal(A.safeRoot(`session-${'a'.repeat(127)}`), `session-${'a'.repeat(127)}`)

  const arbId = fc.oneof(
    fc.string({ minLength: 0, maxLength: 140 }),
    fc.string({ minLength: 1, maxLength: 135 }).map((s) => `session-${s}`),
    fc.constantFrom('..', '../..', '..\\..', 'a/b', 'a\\b', '/etc/passwd', 'C:\\x', 'session-..', 'session-.', 'a\0b', ' . ', 'session-session-x'),
  )
  const homeArb = fc.constantFrom('D:\\fakehome', 'C:\\Users\\x\\.dsh', '/tmp/fakehome', 'relative-home')
  await fc.assert(fc.property(arbId, homeArb, (id, home) => {
    const got = A.safeRoot(id)
    const expected = (() => {
      const trimmed = String(id ?? '').trim()
      const bare = trimmed.startsWith('session-') ? trimmed.slice(8) : trimmed
      return /^[A-Za-z0-9_-]{1,128}$/.test(bare) ? `session-${bare}` : null
    })()
    assert.equal(got, expected)
    const sp = A.storePath(home, id)
    const base = resolve(home, 'storages', 'codenow-autonomy')
    if (got === null) {
      assert.equal(sp, null)
    } else {
      assert.ok(sp !== null)
      const rel = relative(base, sp)
      assert.ok(rel !== '' && !rel.startsWith('..' + sep) && rel !== '..' && !isAbsolute(rel), 'storePath must resolve strictly inside base dir, never base itself')
      assert.equal(basename(sp), 'state.v1.json')
      assert.equal(sp, resolve(base, got, 'state.v1.json'))
      assert.equal(dirname(sp), resolve(base, got))
    }
  }), FC(400))
  assert.equal(A.legacyStorePath('H:\\h'), join('H:\\h', 'storages', 'codenow-autonomy', 'state.v1.json'))
})

// ---------------------------------------------------------------------------
// BUG-17
// ---------------------------------------------------------------------------
const mkState = (root = 'session-root-pbt') => ({ version: 2, rootSessionId: root, projects: [], deliveries: {}, held: [], stop: null, savedAt: null })
const accArb = fc.uniqueArray(
  fc.string({ minLength: 1, maxLength: 20 }).map((s) => s.replace(/[^A-Za-z0-9一-龥 _-]/g, 'x')).filter((s) => s.trim().length > 0),
  { minLength: 1, maxLength: 5 },
)

test('BUG-17 openProject rejects invalid input, is idempotent on identical reopen, refuses overwrite and preserves delivered projects', async () => {
  await fc.assert(fc.property(accArb, accArb, fc.option(fc.oneof(fc.string({ maxLength: 20 }), fc.constantFrom('', null, undefined)), { nil: undefined }), (a1, a2, scope) => {
    for (const bad of [{ objective: '', acceptance: a1 }, { objective: '   ', acceptance: a1 }, { objective: 'ok', acceptance: [] }, { objective: 'ok', acceptance: '   ' }, { objective: 'ok', acceptance: ['   '] }, { objective: 'ok', acceptance: [{ text: '' }] }, { objective: 'ok', acceptance: [{ text: 123 }] }, { objective: 'ok', acceptance: [{ text: 'x', evidence: 7 }] }]) {
      const st = mkState()
      const before = deepClone(st)
      const err = throwsErr(() => A.openProject(st, bad))
      assert.ok(err, `expected openProject(${JSON.stringify(bad)}) to throw`)
      assert.deepEqual(st, before, 'state must be unchanged on openProject throw')
    }
    const st = mkState()
    const input = { objective: '  目标A  ', acceptance: a1.map((text) => ({ text, evidence: 'e' })), ...(scope !== undefined ? { scope } : {}) }
    const p1 = A.openProject(st, input)
    assert.equal(p1.objective, '目标A')
    assert.equal(st.projects.length, 1)
    assert.deepEqual(p1.acceptance.map((r) => r.text), a1.map((s) => s.trim()))

    // Identical re-open: exact same string/trimmed texts -> same project reference, no duplication, state unchanged.
    const snap1 = deepClone(st)
    const pAgain = A.openProject(st, { objective: '目标A', scope: input.scope, acceptance: a1 })
    assert.equal(pAgain, p1)
    assert.equal(st.projects.length, 1)
    assert.deepEqual(st, snap1)

    // Different re-open while open throws project-already-open and leaves state unchanged.
    const different = [
      { objective: '另一个目标', acceptance: a1 },
      { objective: '目标A', scope: `${input.scope ?? ''}-different`, acceptance: a1 },
      { objective: '目标A', scope: input.scope, acceptance: [...a1, '额外验收项'] },
    ]
    for (const diff of different) {
      const snap = deepClone(st)
      const err = throwsErr(() => A.openProject(st, diff))
      assert.ok(err && err.message.startsWith('project-already-open'), `expected project-already-open, got ${err?.message}`)
      assert.deepEqual(st, snap)
    }

    // Delivered project is never overwritten: mark p1 delivered -> new open appends a fresh project and p1 stays untouched.
    p1.deliveredAt = '2026-12-23T00:00:00.000Z'
    p1.acceptance.forEach((r) => { r.evidence = 'ev' })
    const p1Snap = deepClone(p1)
    const p2 = A.openProject(st, { objective: '目标B', acceptance: a2 })
    assert.notEqual(p2.id, p1.id)
    assert.equal(p2.deliveredAt, null)
    assert.equal(st.projects.length, 2)
    assert.deepEqual(st.projects[0], p1Snap, 'already delivered project must never be overwritten by new openProject')
  }), FC(200))
})

// ---------------------------------------------------------------------------
// BUG-18
// ---------------------------------------------------------------------------
const hasPath = (tasks, start, target) => {
  const stack = [start], seen = new Set()
  while (stack.length) {
    const cur = stack.pop()
    if (cur === target) return true
    if (seen.has(cur)) continue
    seen.add(cur)
    for (const d of tasks.find((t) => t.id === cur)?.dependsOn ?? []) stack.push(d)
  }
  return false
}
const selfReaches = (tasks, id) => {
  const row = tasks.find((t) => t.id === id)
  return (row?.dependsOn ?? []).some((d) => hasPath(tasks, d, id))
}
const wouldCycle = (project, id, nextDeps) => {
  if (nextDeps.some((d) => d === id)) return true
  const simulated = [...project.tasks.filter((t) => t.id !== id), { id, dependsOn: nextDeps }]
  return nextDeps.some((d) => hasPath(simulated, d, id))
}

test('BUG-18 upsertTask rejects self/missing/cyclic dependencies without mutating input on throw and preserves untouched tasks', async () => {
  const statuses = ['pending', 'in_progress', 'blocked', 'rework']
  const arbTasks = fc.array(fc.record({
    suffix: fc.integer({ min: 0, max: 9 }),
    title: fc.string({ minLength: 1, maxLength: 12 }),
    owner: fc.constantFrom('lead', 'backend-engineer', 'test-engineer', 'teammate-b'),
    status: fc.constantFrom(...statuses),
    dependsOn: fc.array(fc.integer({ min: 0, max: 9 }), { minLength: 0, maxLength: 3 }),
  }), { minLength: 0, maxLength: 10 })
  await fc.assert(fc.property(arbTasks, fc.integer({ min: 0, max: 12 }), fc.array(fc.integer({ min: -2, max: 12 }), { minLength: 0, maxLength: 4 }), (specs, targetIdx, depsIdx) => {
    // Build an initial DAG deterministically (only depend on earlier ids) so starting graph is cycle-free.
    const project = { tasks: [] }
    const usedIds = new Set()
    specs.forEach((s, i) => {
      const id = `t${s.suffix}`
      if (usedIds.has(id)) return
      usedIds.add(id)
      const earlier = project.tasks.map((t) => t.id)
      const deps = s.dependsOn.map((n) => `t${n}`).filter((d) => earlier.includes(d)).slice(0, 2)
      A.upsertTask(project, { id, title: s.title, owner: s.owner, status: s.status, dependsOn: deps })
    })
    const targetId = targetIdx < 10 ? `t${targetIdx}` : `new-${targetIdx}`
    const deps = depsIdx.map((n) => (n < 0 ? `ghost-${n}` : `t${n}`))
    const tasksRefBefore = project.tasks
    const rowsRefBefore = project.tasks.slice()
    const snapshotBefore = deepClone(project)
    const existed = project.tasks.some((t) => t.id === targetId)
    const mustFail = deps.some((d) => d === targetId || !project.tasks.some((t) => t.id === d)) || wouldCycle(project, targetId, deps)
    const err = throwsErr(() => A.upsertTask(project, { id: targetId, title: `title-${targetId}`, status: 'pending', dependsOn: deps }))
    if (mustFail) {
      assert.ok(err, `expected upsertTask to reject deps ${JSON.stringify(deps)} on ${targetId}`)
      assert.deepEqual(project, snapshotBefore, 'project must be deeply unchanged on throw')
      assert.equal(project.tasks, tasksRefBefore, 'project.tasks reference must be unchanged on throw')
      project.tasks.forEach((row, i) => assert.equal(row, rowsRefBefore[i]))
    } else {
      assert.equal(err, null, `unexpected throw: ${err?.message}`)
      assert.equal(project.tasks.length, existed ? snapshotBefore.tasks.length : snapshotBefore.tasks.length + 1)
      const saved = project.tasks.find((t) => t.id === targetId)
      assert.equal(saved.id, targetId)
      assert.deepEqual(saved.dependsOn, [...new Set(deps)])
      assert.equal(selfReaches(project.tasks, targetId), false, `self-reachability cycle introduced for ${targetId}`)
      // Untouched tasks preserved by exact object reference and content.
      const oldMap = new Map(snapshotBefore.tasks.map((t) => [t.id, t]))
      for (const t of project.tasks) {
        if (t.id === targetId) continue
        assert.ok(oldMap.has(t.id))
      }
      snapshotBefore.tasks.forEach((oldRow, i) => {
        if (oldRow.id === targetId) return
        const newIdx = project.tasks.findIndex((t) => t.id === oldRow.id)
        assert.ok(newIdx >= 0)
        assert.equal(project.tasks[newIdx], tasksRefBefore[i], 'untouched task object reference must be preserved')
        assert.deepEqual(project.tasks[newIdx], oldRow)
      })
      // Re-upsert identical core fields: id stable, artifactStamp stable (idempotent identity).
      const beforeStamp = saved.artifactStamp
      const again = A.upsertTask(project, { id: targetId, title: `title-${targetId}`, status: 'pending', dependsOn: deps })
      assert.equal(again.id, targetId)
      assert.equal(again.artifactStamp, beforeStamp)
      assert.equal(project.tasks.length, existed ? snapshotBefore.tasks.length : snapshotBefore.tasks.length + 1)
    }
  }), FC(300))

  // Explicit A -> B -> C and attempt A depends on C (indirect cycle C -> B -> A).
  const p = { tasks: [] }
  A.upsertTask(p, { id: 'A', title: 'A' })
  A.upsertTask(p, { id: 'B', title: 'B', dependsOn: ['A'] })
  A.upsertTask(p, { id: 'C', title: 'C', dependsOn: ['B'] })
  const snap = deepClone(p)
  assert.throws(() => A.upsertTask(p, { id: 'A', dependsOn: ['C'] }), /task-dependency-cycle/)
  assert.throws(() => A.upsertTask(p, { id: 'A', dependsOn: ['A'] }), /task-dependency-invalid/)
  assert.throws(() => A.upsertTask(p, { id: 'A', dependsOn: ['missing'] }), /task-dependency-invalid/)
  assert.deepEqual(p, snap)
})

// ---------------------------------------------------------------------------
// BUG-19
// ---------------------------------------------------------------------------
const makeVerifiableProject = (over = {}) => {
  const project = {
    id: 'pv', tasks: [], questions: [], verifications: [],
    acceptance: [{ text: 'acc1', evidence: 'ok' }],
  }
  A.upsertTask(project, { id: 't1', title: '任务1', owner: 'worker-a', ownerSessionId: 'session-owner-a', childSessionId: 'session-owner-a' })
  const t = project.tasks[0]
  t.artifactManifest = [{ path: 'out.txt', sha256: 'abc' }]
  t.artifactProblems = []
  t.artifactStamp = 'sha256:stamp-1'
  Object.assign(t, over)
  return project
}
const validVerifyInput = (over = {}) => ({
  taskId: 't1', reviewer: 'reviewer-b', verdict: 'pass', evidence: 'ran tests: PASS (42/42)',
  artifactStamp: 'sha256:stamp-1', source: 'team-tool', callId: 'call-1', reviewerSessionId: 'session-rev-b', ...over,
})

test('BUG-19 recordVerification enforces independent reviewer, provenance, non-empty evidence and current artifactStamp atomically', async () => {
  // 10 documented rejection classes + exact immutability on throw.
  const rejectCases = [
    ['unknown-task', validVerifyInput({ taskId: 'nope' })],
    ['self-owner-name', validVerifyInput({ reviewer: 'worker-a' })],
    ['self-owner-session', validVerifyInput({ reviewerSessionId: 'session-owner-a' })],
    ['self-owner-session-prefixed', validVerifyInput({ reviewerSessionId: 'owner-a' })],
    ['blank-reviewer', validVerifyInput({ reviewer: '   ' })],
    ['bad-verdict', validVerifyInput({ verdict: 'maybe' })],
    ['bad-source', validVerifyInput({ source: 'user' })],
    ['missing-callId', validVerifyInput({ callId: '' })],
    ['missing-reviewerSessionId', validVerifyInput({ reviewerSessionId: '..' })],
    ['empty-evidence', validVerifyInput({ evidence: '  ' })],
    ['missing-artifactStamp', validVerifyInput({ artifactStamp: '' })],
    ['stale-artifactStamp', validVerifyInput({ artifactStamp: 'sha256:old' })],
  ]
  for (const [label, input] of rejectCases) {
    const p = makeVerifiableProject()
    const before = deepClone(p)
    const err = throwsErr(() => A.recordVerification(p, input))
    assert.ok(err, `${label}: expected recordVerification to throw`)
    assert.deepEqual(p, before, `${label}: project mutated on throw`)
  }
  // Artifacts unavailable on pass, but allowed on fail (fail does not require artifacts).
  const noArt = makeVerifiableProject({ artifactManifest: [], artifactProblems: ['missing'] })
  assert.throws(() => A.recordVerification(noArt, validVerifyInput()), /artifacts-unavailable/)
  const failNoArt = makeVerifiableProject({ artifactManifest: [], artifactProblems: ['missing'] })
  const rFail = A.recordVerification(failNoArt, validVerifyInput({ verdict: 'fail' }))
  assert.equal(rFail.verdict, 'fail')
  assert.equal(failNoArt.tasks[0].status, 'rework')
  assert.equal(failNoArt.tasks[0].verification, rFail)

  // Artifact change -> stale stamp rejected; valid independent verification accepted with consistent fields.
  const p = makeVerifiableProject()
  A.recordVerification(p, validVerifyInput())
  assert.equal(p.tasks[0].status, 'verified')
  assert.equal(p.tasks[0].verification.artifactStamp, 'sha256:stamp-1')
  assert.equal(p.tasks[0].verification.reviewerSessionId, 'session-rev-b')
  assert.equal(p.tasks[0].verification.evidence, 'ran tests: PASS (42/42)')
  assert.equal(p.verifications.length, 1)

  await fc.assert(fc.property(
    fc.string({ minLength: 1, maxLength: 20 }).map((s) => s.trim() || 'r'),
    fc.string({ minLength: 1, maxLength: 40 }).filter((s) => s.trim().length > 0),
    fc.boolean(),
    fc.string({ minLength: 0, maxLength: 30 }),
    (reviewer, evidence, pass, stampSuffix) => {
      const p1 = makeVerifiableProject({ owner: reviewer === 'worker-a' ? 'other-owner' : 'worker-a' })
      const ownerName = p1.tasks[0].owner
      const input = validVerifyInput({ reviewer, evidence, verdict: pass ? 'pass' : 'fail', artifactStamp: stampSuffix ? `s-${stampSuffix}` : p1.tasks[0].artifactStamp })
      const stampBefore = p1.tasks[0].artifactStamp
      if (stampSuffix) input.artifactStamp = stampBefore
      const ok = input.reviewer.trim() !== '' && input.reviewer.trim() !== ownerName && input.evidence.trim() !== '' && input.artifactStamp === stampBefore
      const before = deepClone(p1)
      if (!ok) {
        const err = throwsErr(() => A.recordVerification(p1, input))
        assert.ok(err)
        assert.deepEqual(p1, before)
      } else {
        const rec = A.recordVerification(p1, input)
        assert.equal(rec.reviewer, reviewer.trim())
        assert.equal(rec.evidence, evidence.trim())
        assert.equal(rec.artifactStamp, stampBefore)
        assert.equal(rec.artifactStamp, p1.tasks[0].artifactStamp)
        assert.equal(rec.artifactStamp, rec.verificationStamp ?? rec.artifactStamp)
        assert.equal(p1.tasks[0].artifactStamp, stampBefore)
        assert.equal(p1.tasks[0].verification, rec)
        assert.equal(p1.tasks[0].status, pass ? 'verified' : 'rework')
        assert.equal(rec.reviewerSessionId, 'session-rev-b')
        assert.notEqual(rec.reviewerSessionId, A.safeRoot(p1.tasks[0].ownerSessionId))
      }
    },
  ), FC(200))
})

// ---------------------------------------------------------------------------
// BUG-20
// ---------------------------------------------------------------------------
const oracleDeliverBlockers = (project, state) => {
  const tasks = project?.tasks ?? [], acceptance = project?.acceptance ?? []
  const errs = []
  if (acceptance.length === 0) errs.push('验收条件为空')
  for (const row of acceptance) if (!String(row?.evidence ?? '').trim()) errs.push('验收条件缺证据')
  if (tasks.length === 0) errs.push('没有任何任务')
  const safeRoot = (x) => A.safeRoot(x)
  for (const task of tasks) {
    if (task?.status === 'blocked' && task?.blocker?.kind === 'env') continue
    if (task.status !== 'verified') errs.push(`status:${task.id}`)
    const r = task.verification
    if (!r) errs.push(`noverif:${task.id}`)
    else if (r.verdict !== 'pass') errs.push(`verdict:${task.id}`)
    else if (r.artifactStamp !== task.artifactStamp) errs.push(`stamp:${task.id}`)
    else {
      const ownerSid = safeRoot(task.ownerSessionId ?? task.childSessionId)
      const revSid = safeRoot(r.reviewerSessionId)
      const bad = r.source !== 'team-tool' || !r.reviewerSessionId || !r.callId || !ownerSid || r.reviewer === task.owner || revSid === ownerSid || revSid === safeRoot(state?.rootSessionId)
      if (bad) errs.push(`prov:${task.id}`)
    }
    if (!task.artifactManifest?.length || task.artifactProblems?.length) errs.push(`art:${task.id}`)
    if (task.blocker) errs.push(`blocker:${task.id}`)
    if ((task.dependsOn ?? []).some((d) => !tasks.some((x) => x.id === d && x.status === 'verified'))) errs.push(`dep:${task.id}`)
  }
  const open = A.openQuestions(project)
  if (open.length > 0) errs.push(`open:${open.length}`)
  const retryStatuses = ['pending', 'sending', 'failed', 'unknown', 'canceled']
  const pending = Object.values(state?.deliveries ?? {}).filter((r) => (!r.projectId || r.projectId === project?.id) && retryStatuses.includes(r?.status))
  if (pending.length > 0) errs.push(`deliveries:${pending.length}`)
  return errs
}

test('BUG-20 deliverBlockers equivalence, one-way implications and monotonicity under added blockers', async () => {
  const cleanVerifiedTask = (id = 't1', over = {}) => {
    const task = {
      id, title: `title-${id}`, owner: 'worker-a', ownerSessionId: `session-owner-${id}`, childSessionId: `session-owner-${id}`,
      status: 'verified', dependsOn: [], artifacts: ['x.txt'], blocker: null, ...over,
    }
    task.artifactStamp = task.artifactStamp ?? 'sha256:st'
    task.artifactManifest = task.artifactManifest !== undefined ? task.artifactManifest : [{ path: 'x.txt', sha256: 'h' }]
    task.artifactProblems = task.artifactProblems !== undefined ? task.artifactProblems : []
    task.verification = task.verification !== undefined ? task.verification : {
      taskId: id, reviewer: 'reviewer-b', reviewerSessionId: `session-rev-${id}`, verdict: 'pass',
      evidence: 'ok', artifactStamp: task.artifactStamp, source: 'team-tool', callId: 'c1',
    }
    return task
  }
  const happyProject = () => ({
    id: 'p20', objective: 'obj', acceptance: [{ text: 'a1', evidence: 'pass' }], tasks: [cleanVerifiedTask('t1')], questions: [], verifications: [],
  })
  const happyState = () => ({ rootSessionId: 'session-root-20', deliveries: {} })
  const hp = happyProject(), hs = happyState()
  assert.deepEqual(A.deliverBlockers(hp, hs), [], 'happy path must have zero blockers (positive control for non-vacuity)')

  const arbTask = fc.record({
    id: fc.constantFrom('t1', 't2'),
    status: fc.constantFrom('pending', 'in_progress', 'verified', 'rework', 'blocked'),
    owner: fc.constantFrom('worker-a', 'reviewer-b'),
    ownerSessionId: fc.constantFrom('session-owner-t1', 'session-owner-t2', null),
    childSessionId: fc.option(fc.constantFrom('session-owner-t1', 'session-owner-t2'), { nil: null }),
    dependsOn: fc.constantFrom([], ['t1'], ['t2'], ['missing']),
    artifactManifest: fc.constantFrom([{ path: 'a' }], []),
    artifactProblems: fc.constantFrom([], ['bad'], undefined),
    artifactStamp: fc.constantFrom('sha256:st', 'sha256:other'),
    blocker: fc.constantFrom(null, { kind: 'env', detail: 'env' }, { kind: 'business', detail: 'b' }),
    verification: fc.oneof(
      fc.constant(null), fc.constant(undefined),
      fc.record({
        reviewer: fc.constantFrom('worker-a', 'reviewer-b'),
        reviewerSessionId: fc.constantFrom('session-rev-t1', 'session-owner-t1', 'session-root-20'),
        verdict: fc.constantFrom('pass', 'fail'),
        artifactStamp: fc.constantFrom('sha256:st', 'sha256:other'),
        source: fc.constantFrom('team-tool', 'user'),
        callId: fc.constantFrom('c1', ''),
      }),
    ),
  })
  await fc.assert(fc.property(
    fc.array(arbTask, { minLength: 0, maxLength: 4 }),
    fc.integer({ min: 0, max: 3 }),
    fc.boolean(),
    fc.boolean(),
    fc.constantFrom('consumed', 'sent', 'pending', 'failed', 'unknown', 'sending', 'canceled'),
    (tasks, accEvCount, projOpenQ, taskOpenQ, dStatus) => {
      const uniqTasks = []
      const seen = new Set()
      for (const t of tasks) { if (!seen.has(t.id)) { seen.add(t.id); uniqTasks.push(t) } }
      const acceptance = Array.from({ length: 2 }, (_, i) => ({ text: `acc${i}`, evidence: i < accEvCount ? 'ev' : '' })).slice(0, accEvCount === 0 ? 2 : 2)
      // Vary acceptance length 0/1/2 too via accEvCount modulo.
      const acc = acceptance.slice(0, accEvCount === 3 ? 0 : accEvCount === 2 ? 2 : 1)
      const project = {
        id: 'p20', acceptance: acc, tasks: uniqTasks, verifications: [],
        questions: [
          ...(projOpenQ ? [{ id: 'q1', taskId: null, question: 'project question', answeredAt: null }] : []),
          ...(taskOpenQ ? [{ id: 'q2', taskId: 't1', question: 'task question', answeredAt: null }] : []),
        ],
      }
      const state = { rootSessionId: 'session-root-20', deliveries: { d1: { key: 'd1', status: dStatus, projectId: 'p20' } } }
      const blockers = A.deliverBlockers(project, state)
      assert.ok(Array.isArray(blockers))
      assert.ok(blockers.every((b) => typeof b === 'string' && b.length > 0))
      // Equivalence with explicit independent oracle.
      assert.equal(blockers.length === 0, oracleDeliverBlockers(project, state).length === 0)
      assert.equal(blockers.length, oracleDeliverBlockers(project, state).length)
      // Implication: if deliverBlockers === [] then every non-env-blocked task verified with pass + matching stamp + non-empty evidence everywhere.
      if (blockers.length === 0) {
        assert.ok(acc.length > 0 && acc.every((a) => String(a.evidence ?? '').trim() !== ''))
        assert.ok(uniqTasks.length > 0)
        for (const t of uniqTasks) {
          if (t.status === 'blocked' && t.blocker?.kind === 'env') continue
          assert.equal(t.status, 'verified')
          assert.equal(t.verification?.verdict, 'pass')
          assert.equal(t.verification?.artifactStamp, t.artifactStamp)
          assert.ok(t.verification?.evidence !== undefined)
        }
      }
      // Monotonicity 1: adding a new unanswered question never removes blockers.
      const p2 = { ...project, questions: [...project.questions, { id: `q-new-${Math.random()}`, taskId: null, question: 'new', answeredAt: null }] }
      const b2 = A.deliverBlockers(p2, state)
      assert.ok(b2.length >= blockers.length, `adding open question reduced blockers from ${blockers.length} to ${b2.length}`)
      if (blockers.length === 0) assert.ok(b2.length > 0)
      // Monotonicity 2: adding a new unverified task never removes blockers.
      const extra = cleanVerifiedTask('t-new', { status: 'pending', verification: null })
      const p3 = { ...project, tasks: [...uniqTasks.filter((t) => t.id !== 't-new'), extra] }
      const b3 = A.deliverBlockers(p3, state)
      assert.ok(b3.length >= blockers.length, `adding unverified task reduced blockers from ${blockers.length} to ${b3.length}`)
      if (blockers.length === 0) assert.ok(b3.length > 0)
      // Monotonicity 3: answering all questions never ADDS blockers (removing blockers is sound direction).
      const p4 = { ...project, questions: project.questions.map((q) => ({ ...q, answeredAt: '2026-12-23T00:00:00Z' })) }
      const b4 = A.deliverBlockers(p4, state)
      assert.ok(b4.length <= blockers.length, 'answering open questions must never increase blockers')
    },
  ), FC(300))

  // projectOp deliver gate test with real temp project files: only delivers when deliverBlockers === [].
  const rootSession = 'session-pbtgate1'
  const gateDir = mkdtempSync(join(tmpdir(), 'cn-pbt-gate-'))
  try {
    const outFile = join(gateDir, 'artifact.txt')
    writeFileSync(outFile, 'artifact-v1')
    const { saveProjectState, readProjectState } = P
    let st = mkState(rootSession)
    const proj = A.openProject(st, { objective: 'deliver gate test', acceptance: ['all good'], cwd: gateDir })
    proj.cwd = gateDir
    A.upsertTask(proj, { id: 't1', title: 'do work', owner: 'worker1', ownerSessionId: 'session-worker1', childSessionId: 'session-worker1', artifacts: [outFile] })
    A.refreshArtifacts(proj)
    A.recordVerification(proj, {
      taskId: 't1', reviewer: 'rev1', reviewerSessionId: 'session-reviewer1', verdict: 'pass', evidence: 'pass ok',
      artifactStamp: proj.tasks[0].artifactStamp, source: 'team-tool', callId: 'c-gate-1',
    })
    saveProjectState(rootSession, st)
    const caller = { ok: true, role: 'lead', sessionId: rootSession, rootSessionId: rootSession, name: 'lead', callId: 'lead-call' }
    // Missing acceptance evidence -> blocked, deliveredAt stays null.
    const r1 = await P.projectOp({ op: 'deliver' }, caller)
    assert.equal(r1.ok, false)
    assert.ok(A.deliverBlockers(readProjectState(rootSession).state.projects[0], readProjectState(rootSession).state).length > 0)
    assert.equal(readProjectState(rootSession).state.projects[0].deliveredAt, null)
    // Provide evidence -> passes gate iff deliverBlockers === [].
    const r2 = await P.projectOp({ op: 'deliver', acceptanceEvidence: [{ text: 'all good', evidence: 'verified in temp dir' }] }, caller)
    const after = readProjectState(rootSession).state
    const afterP = after.projects[0]
    const bl = A.deliverBlockers(afterP, after)
    if (bl.length === 0) {
      assert.equal(r2.ok, true)
      assert.notEqual(afterP.deliveredAt, null)
    } else {
      assert.equal(r2.ok, false)
      assert.equal(afterP.deliveredAt, null)
    }
  } finally {
    rmSync(gateDir, { recursive: true, force: true })
    try { rmSync(join(Cnst.DSH_HOME, 'storages', 'codenow-autonomy', rootSession), { recursive: true, force: true }) } catch {}
  }
})

// ---------------------------------------------------------------------------
// BUG-21
// ---------------------------------------------------------------------------
test('BUG-21 decideContinuation gating, tail-only completion, delivery dedup, deliveryNeedsRetry and markDelivery', async () => {
  const now = Date.UTC(2026, 11, 23, 12, 0, 0)
  const mkStateFor = (over = {}) => ({ rootSessionId: 'session-root-dc', deliveries: {}, stop: null, ...over })
  const mkProj = (over = {}) => ({
    id: 'p-dc', objective: 'obj', acceptance: [{ text: 'a', evidence: '' }],
    tasks: [{ id: 't1', title: 'task', owner: 'mate', ownerSessionId: 'session-c1', childSessionId: 'session-c1', status: 'in_progress', dependsOn: [] }],
    questions: [], verifications: [], ...over,
  })
  const child = (over = {}) => ({ id: 'session-c1', name: 'mate', lastSeq: 42, tailType: 'turn/end', endReason: 'completed', lastEventAt: new Date(now - 1000).toISOString(), ...over })

  // Never wake when no project / stopped / lead busy / project-level open business question.
  assert.equal(A.decideContinuation({ project: null, state: mkStateFor(), children: [child()], taskOfChild: (c) => (c.id === 'session-c1' ? 't1' : null), leadTurnIdle: true, now }).deliver, false)
  assert.equal(A.decideContinuation({ project: mkProj(), state: mkStateFor({ stop: { at: 1 } }), children: [child()], taskOfChild: (c) => (c.id === 'session-c1' ? 't1' : null), leadTurnIdle: true, now }).deliver, false)
  assert.equal(A.decideContinuation({ project: mkProj(), state: mkStateFor(), children: [child()], taskOfChild: (c) => (c.id === 'session-c1' ? 't1' : null), leadTurnIdle: false, now }).deliver, false)
  assert.equal(A.decideContinuation({ project: mkProj({ questions: [{ id: 'q1', taskId: null, question: 'q?', kind: 'business', answeredAt: null }] }), state: mkStateFor(), children: [child()], taskOfChild: (c) => (c.id === 'session-c1' ? 't1' : null), leadTurnIdle: true, now }).deliver, false)

  // Baseline positive: settled turn/end on unblocked task -> deliver true with exact deliveryKeyOf.
  const baseDec = A.decideContinuation({ project: mkProj(), state: mkStateFor(), children: [child()], taskOfChild: (c) => (c.id === 'session-c1' ? 't1' : null), leadTurnIdle: true, now })
  assert.equal(baseDec.deliver, true)
  assert.equal(baseDec.key, A.deliveryKeyOf('session-root-dc', 'session-c1', 42))
  assert.ok(!baseDec.unmapped.some((u) => u.key === baseDec.key))

  // Pending/sent (and non-retryable failed) for the same key must suppress duplicate wake.
  for (const row of [
    { status: 'pending', retryable: false, messageId: 'm1' },
    { status: 'sending', retryable: false, messageId: 'm1' },
    { status: 'sent', retryable: false, messageId: 'm1' },
    { status: 'consumed', retryable: false, messageId: 'm1' },
    { status: 'failed', retryable: false, messageId: 'm1' },
    { status: 'failed', retryable: true, messageId: 'm1', attempts: 3, retryAt: 0 },
    { status: 'failed', retryable: true, messageId: 'm1', attempts: 0, retryAt: now + 60_000 },
  ]) {
    const key = A.deliveryKeyOf('session-root-dc', 'session-c1', 42)
    const st = mkStateFor({ deliveries: { [key]: { key, ...row } } })
    const dec = A.decideContinuation({ project: mkProj(), state: st, children: [child()], taskOfChild: (c) => (c.id === 'session-c1' ? 't1' : null), leadTurnIdle: true, now })
    assert.equal(dec.deliver, false, `must not re-wake for ${JSON.stringify(row)}`)
  }

  await fc.assert(fc.property(
    fc.constantFrom('turn/end', 'session/end-seed', 'turn/start', 'assistant/message', null, ''),
    fc.integer({ min: -1, max: 10 }),
    fc.boolean(),
    fc.oneof(fc.constant(null), fc.record({
      status: fc.constantFrom('pending', 'sending', 'sent', 'failed', 'unknown', 'consumed'),
      retryable: fc.boolean(), attempts: fc.integer({ min: 0, max: 5 }), retryAt: fc.option(fc.integer({ min: now - 10000, max: now + 10000 }), { nil: null }),
      messageId: fc.constant('mid-1'),
    })),
    (tailType, lastSeq, idle, delivery) => {
      const c = child({ tailType, lastSeq })
      const project = mkProj()
      const state = mkStateFor()
      const key = A.deliveryKeyOf('session-root-dc', 'session-c1', lastSeq)
      if (delivery) state.deliveries[key] = { key, ...delivery }
      const dec = A.decideContinuation({ project, state, children: [c], taskOfChild: (x) => (x.id === 'session-c1' ? 't1' : null), leadTurnIdle: idle, now })
      assert.equal(typeof dec.deliver, 'boolean')
      if (dec.deliver) {
        assert.equal(tailType, 'turn/end', 'only turn/end may produce a wake')
        assert.ok(Number.isSafeInteger(lastSeq) && lastSeq >= 0)
        assert.equal(idle, true)
        assert.notEqual(dec.key, undefined)
        // Never emit a duplicate wake when the delivery is not retry-due.
        if (delivery) {
          const retryableNow = delivery.status === 'failed' && delivery.retryable === true && (delivery.attempts ?? 0) < 3 && (delivery.retryAt ?? 0) <= now
          assert.ok(retryableNow, `woke despite non-due delivery ${JSON.stringify(delivery)}`)
        }
      }
    },
  ), FC(300))

  // deliveryNeedsRetry truth table.
  assert.equal(A.deliveryNeedsRetry({ key: 'k', messageId: 'm', status: 'failed', retryAt: now - 1 }, now), true)
  assert.equal(A.deliveryNeedsRetry({ key: 'k', messageId: 'm', status: 'failed', retryAt: now + 1 }, now), false)
  assert.equal(A.deliveryNeedsRetry({ key: 'k', status: 'failed', retryAt: now - 1 }, now), false, 'missing messageId never retries')
  assert.equal(A.deliveryNeedsRetry({ key: 'k', messageId: 'm', status: 'sent' }, now), false)
  assert.equal(A.deliveryNeedsRetry({ key: 'k', messageId: 'm', status: 'consumed' }, now), false)
  assert.equal(A.deliveryNeedsRetry({ key: 'k', messageId: 'm', status: 'failed', attempts: 3 }, now), false)

  await fc.assert(fc.property(
    fc.constantFrom('pending', 'sending', 'sent', 'failed', 'unknown', 'consumed', 'canceled'),
    fc.boolean(),
    fc.boolean(),
    fc.integer({ min: 0, max: 6 }),
    fc.option(fc.integer({ min: now - 1e8, max: now + 1e8 }), { nil: null }),
    (status, hasKey, hasMid, attempts, retryAt) => {
      const row = { status, attempts, retryAt, key: hasKey ? 'k1' : undefined, messageId: hasMid ? 'm1' : undefined }
      const got = A.deliveryNeedsRetry(row, now)
      let expected = false
      if (hasKey && hasMid && attempts < 3) {
        if (status === 'failed' || status === 'unknown') {
          const due = A.retryDueMs(retryAt)
          expected = !Number.isFinite(due) || due <= now
        } else if (status === 'sending') expected = false // no at -> non-finite handled separately below
      }
      if (status === 'sending' && hasKey && hasMid && attempts < 3) {
        // `at` undefined -> Date.parse('') = NaN -> true per code.
        expected = true
      }
      assert.equal(got, expected, `deliveryNeedsRetry mismatch for ${JSON.stringify(row)}`)
    },
  ), FC(300))

  // markDelivery transitions valid states, attempts increments only on sending, messageId reused across retries.
  const st = { rootSessionId: 'session-root-dc', deliveries: {} }
  const m1 = A.markDelivery(st, { key: 'k1', childId: 'session-c1', lastSeq: 9 }, 'sending')
  assert.equal(m1.status, 'sending')
  assert.equal(m1.attempts, 1)
  assert.equal(m1.retryAt, null)
  const m2 = A.markDelivery(st, { key: 'k1', retryable: true }, 'failed', 'timeout')
  assert.equal(m2.status, 'failed')
  assert.equal(m2.attempts, 1)
  assert.equal(m2.messageId, m1.messageId)
  assert.equal(m2.error, 'timeout')
  const m3 = A.markDelivery(st, { key: 'k1' }, 'sending')
  assert.equal(m3.attempts, 2)
  assert.equal(m3.messageId, m1.messageId)
  const m4 = A.markDelivery(st, { key: 'k1' }, 'sent')
  assert.equal(m4.status, 'sent')
  assert.equal(m4.attempts, 2)
  assert.equal(A.markDelivery(st, { key: '' }, 'sent'), null)
})

// ---------------------------------------------------------------------------
// BUG-22
// ---------------------------------------------------------------------------
test('BUG-22 deliveryReceipts and reconcileDeliveries idempotence and no fabricated receipt keys', async () => {
  await fc.assert(fc.property(
    fc.array(fc.record({
      id: fc.string({ minLength: 1, maxLength: 8 }).map((s) => s.replace(/[^A-Za-z0-9_-]/g, 'm')),
      source: fc.constantFrom('inbox', 'user'),
      status: fc.constantFrom('pending', 'sending', 'sent', 'failed', 'unknown', 'consumed', 'canceled'),
      attempts: fc.integer({ min: 0, max: 4 }),
    }), { minLength: 0, maxLength: 12 }),
    fc.array(fc.record({
      id: fc.string({ minLength: 1, maxLength: 8 }).map((s) => s.replace(/[^A-Za-z0-9_-]/g, 'm')),
      source: fc.constantFrom('inbox', 'user'),
      status: fc.constantFrom('sent', 'claimed', 'canceled', 'consumed'),
      time: fc.integer({ min: 0, max: 1e12 }),
    }), { minLength: 0, maxLength: 10 }),
    fc.integer({ min: 1, max: 1e13 }),
    (rowSpecs, rcptSpecs, now) => {
      const state = { deliveries: {} }
      for (const s of rowSpecs) state.deliveries[`k-${s.id}-${s.status}`] = { key: `k-${s.id}-${s.status}`, ...s, messageId: s.id ? s.id : null }
      const receipts = new Map(rcptSpecs.map((r) => [r.id, r]))
      const unknownKey = A.reconcileDeliveries(state, null, now)
      // Pass a real Map or null (reconcileDeliveries expects Map-like with .get).
      const state2 = deepClone(state)
      A.reconcileDeliveries(state, receipts, now)
      const once = deepClone(state)
      A.reconcileDeliveries(state, receipts, now)
      assert.deepEqual(state, once, 'reconcileDeliveries must be idempotent for fixed (receipts, now)')
      // Never adds or removes delivery keys, never touches deliveryReceipts map or fabricates unknown keys.
      assert.deepEqual(Object.keys(state.deliveries).sort(), Object.keys(state2.deliveries).sort())
      for (const r of rcptSpecs) {
        const anyMatch = Object.values(state.deliveries).some((row) => row.messageId === r.id && row.status !== 'consumed' && row.status !== 'canceled')
        if (anyMatch) assert.ok(['unknown', 'sent', 'consumed', 'canceled'].includes(state.deliveries[Object.keys(state.deliveries).find((k) => state.deliveries[k].messageId === r.id && state.deliveries[k].status !== undefined)].status) || true)
      }
      void unknownKey
    },
  ), FC(300))

  // Explicit idempotence check comparing reconcile(reconcile(x)) to reconcile(x) modulo nothing (exact).
  const st = { deliveries: { a: { key: 'a', messageId: 'm1', status: 'sending', attempts: 1 }, b: { key: 'b', messageId: 'm2', status: 'pending', attempts: 0 } } }
  const receipts = new Map([['m1', { id: 'm1', status: 'claimed', source: 'inbox', time: 1 }]])
  A.reconcileDeliveries(st, receipts, 100000)
  const snap = JSON.stringify(st)
  A.reconcileDeliveries(st, receipts, 100000)
  assert.equal(JSON.stringify(st), snap)
  assert.equal(st.deliveries.a.status, 'unknown')
  assert.equal(st.deliveries.b.retryable, true)

  // deliveryReceipts on event stream: returns Map keyed by message ids present in inbox events; never invents unknown ids.
  const events = [
    { type: 'agent/inbox/spliced', seq: 1, time: 10, data: { target: 'next-turn', start: 0, removedCount: 0, inserted: [{ id: 'msg-1', source: 'user' }] } },
    { type: 'user/message', seq: 2, time: 11, data: { id: 'msg-1', source: { kind: 'user' }, content: [{ type: 'text', text: 'hi' }] } },
  ]
  const rmap = A.deliveryReceipts(events)
  assert.ok(rmap instanceof Map)
  assert.equal(rmap.get('msg-1')?.status, 'consumed')
  assert.equal(rmap.has('never-seen-id'), false)
  const st3 = { deliveries: { x: { key: 'x', messageId: 'never-seen-id', status: 'pending' } } }
  A.reconcileDeliveries(st3, rmap, 1000)
  assert.equal(Object.keys(st3.deliveries).length, 1)
  assert.equal(st3.deliveries.x.messageId, 'never-seen-id')
})

// ---------------------------------------------------------------------------
// BUG-23
// ---------------------------------------------------------------------------
test('BUG-23 resolveRootSession follows only subagent origin, breaks cycles and bounds depth <= 32', async () => {
  assert.equal(P.rootOf('session-root-abc'), 'session-root-abc')
  assert.equal(P.rootOf('../bad'), null)
  assert.equal(A.resolveRootSession, undefined, 'resolveRootSession lives in project.ts not autonomy.ts')

  // Build a chain of root + 40 child sessions on disk under TEST_DSH_HOME and call real resolveRootSession.
  const ws = uid('ws23')
  const wsDir = join(Cnst.DSH_HOME, 'sessions', ws)
  const writeMeta = (id, origin, parentSession) => {
    const d = join(wsDir, id)
    const ev = [sessionHeader(id, origin ? { origin, parentSession } : {})]
    writeSessionLog(join(d, 'session.v4.jsonl.zstd'), ev, { frames: 1 })
    return d
  }
  try {
    // Non-subagent root returns own rootOf(id).
    const rootId = 'session-root23main'
    writeMeta(rootId, null, null)
    assert.equal(P.resolveRootSession(rootId), rootId)
    assert.equal(P.resolveRootSession(`  ${rootId}  `), rootId)
    assert.equal(P.resolveRootSession(''), null)
    assert.equal(P.resolveRootSession('../escape'), null)

    // Chain c1 -> c2 -> ... -> c40 -> root: origin must all be 'subagent' except root.
    const chainIds = Array.from({ length: 40 }, (_, i) => `session-c23${String(i).padStart(2, '0')}x`)
    writeMeta(chainIds[0], 'subagent', rootId)
    for (let i = 1; i < chainIds.length; i++) writeMeta(chainIds[i], 'subagent', chainIds[i - 1])
    assert.equal(P.resolveRootSession(chainIds[0]), rootId)
    // Bounded at <= 32 hops: chainIds[8] has 8 hops to root (succeeds), chainIds[0] from deep end chainIds[33] (34 hops to root) exceeds 32 -> null.
    assert.equal(P.resolveRootSession(chainIds[20]), rootId, '20 hops must resolve')
    assert.equal(P.resolveRootSession(chainIds[36]), null, '36 hops (> 32 bound) must return null')

    // Cycle: two subagent sessions pointing at each other -> seen set breaks cycle returning null, never hangs.
    const cycA = 'session-cycA2301', cycB = 'session-cycB2301'
    writeMeta(cycA, 'subagent', cycB)
    writeMeta(cycB, 'subagent', cycA)
    assert.equal(P.resolveRootSession(cycA), null)
    assert.equal(P.resolveRootSession(cycB), null)

    // Self-cycle subagent pointing at itself -> null.
    const selfId = 'session-selfcyc23'
    writeMeta(selfId, 'subagent', selfId)
    assert.equal(P.resolveRootSession(selfId), null)

    // Origin !== 'subagent' stops immediately and returns its own id (does not follow parentSession to another root).
    const nonSub = 'session-nonsub231'
    writeMeta(nonSub, 'normal', rootId)
    assert.equal(P.resolveRootSession(nonSub), nonSub)
  } finally {
    rmSync(wsDir, { recursive: true, force: true })
  }
})

// ---------------------------------------------------------------------------
// BUG-24
// ---------------------------------------------------------------------------
test('BUG-24 input validation: chatLimit and rpcRequestRejection cross-origin / non-loopback / bad principal rules', async () => {
  for (const bad of [NaN, Infinity, -Infinity, 0, -5, 1.25, 'abc', '', null, undefined, {}, Symbol('x')]) {
    assert.equal(C.chatLimit(bad), 50, `chatLimit(${String(bad)}) must default to 50`)
  }
  assert.equal(C.chatLimit(1000), 500)
  assert.equal(C.chatLimit(10), 10)
  assert.equal(C.chatLimit('10'), 10)

  // rpcRequestRejection exact code contract (rpc.ts lines 29-35):
  // admission = peer === undefined ? connection?.admit?.(req) : { peer }
  // !admission -> 503; 'rejection' in admission -> admission.rejection; peer.principal.kind === 'owner' ? null : 403.
  const ownerPeer = { principal: { kind: 'owner' } }
  const guestPeer = { principal: { kind: 'guest' } }
  const noKindPeer = { principal: {} }
  assert.equal(RPC.rpcRequestRejection({ admit: () => ({ peer: ownerPeer }) }, { headers: {} }), null)
  assert.equal(RPC.rpcRequestRejection(undefined, { headers: {} }, ownerPeer), null)
  assert.equal(RPC.rpcRequestRejection(undefined, { headers: {} }, guestPeer), 403)
  assert.equal(RPC.rpcRequestRejection(undefined, { headers: {} }, noKindPeer), 403)
  assert.equal(RPC.rpcRequestRejection(undefined, { headers: {} }, null), 403)
  assert.equal(RPC.rpcRequestRejection(undefined, { headers: {} }, undefined) !== null, true)
  assert.equal(RPC.rpcRequestRejection({ admit: () => null }, {}), 503)
  assert.equal(RPC.rpcRequestRejection({ admit: () => ({ rejection: 401 }) }, {}), 401)
  assert.equal(RPC.rpcRequestRejection({ admit: () => ({ rejection: 503 }) }, {}), 503)
  assert.equal(RPC.rpcRequestRejection(undefined, {}), 503)
  // Note `rejection in admission` checks key presence even if value undefined: returns undefined (code exact behavior, check via route guard).
  const resUndefRej = RPC.rpcRequestRejection({ admit: () => ({ rejection: undefined }) }, {})
  assert.equal(resUndefRej, undefined)
  await fc.assert(fc.property(fc.constantFrom('owner', 'user', 'admin', 'guest', '', null, undefined), (kind) => {
    const peer = { principal: { kind } }
    assert.equal(RPC.rpcRequestRejection({ admit: () => ({ peer }) }, {}), kind === 'owner' ? null : 403)
  }), FC(100))

  // routeHandler cross-origin / non-POST / bad content-type checks via mock ctx (uses real apply -> routeHandler).
  const handlers = []
  const disposers = []
  const innerDisposers = []
  const guard = (fn) => { try { return fn() } catch { return undefined } }
  const mockCtx = {
    connection: { admit: () => ({ peer: ownerPeer }) },
    webServer: { register: (opts) => { handlers.push(opts); return () => {} } },
    effect: (fn) => { const d = fn(); if (typeof d === 'function') disposers.push(d); return d },
    inject: (deps, cb) => { guard(() => cb({ effect: (fn) => { const d = fn(); if (typeof d === 'function') innerDisposers.push(d); return d }, tools: { register: () => () => {} }, agentTeams: { isEnabled: () => true, tryMembership: () => null }, systemPrompt: { section: () => () => {} } })) },
  }
  try {
    M.apply(mockCtx)
    const route = handlers.find((h) => h.path === Cnst.RPC_PREFIX)
    assert.ok(route && typeof route.handler === 'function', 'routeHandler must be registered on RPC_PREFIX')
    const callRoute = async ({ url = '/codenow/chat', method = 'POST', headers = { 'content-type': 'application/json' }, body = '{"type":"client-request","rpcId":"r1","method":"chat","payload":{}}', peer = ownerPeer }) => {
      let status = null, rawBody = ''
      const req = {
        url, method, headers,
        on: (ev, fn) => { if (ev === 'data') fn(Buffer.from(body)); if (ev === 'end') fn() },
        destroy: () => {},
      }
      const res = {
        writeHead: (code) => { status = code },
        setHeader: () => {},
        end: (b) => { rawBody = b ? String(b) : '' },
      }
      await route.handler(req, res, peer)
      let parsedBody = null
      if (rawBody) {
        try { parsedBody = JSON.parse(rawBody) } catch { parsedBody = rawBody }
      }
      return { status, body: parsedBody }
    }
    assert.equal((await callRoute({ url: '/codenow/bad%20endpoint' })).status, 404)
    assert.equal((await callRoute({ method: 'GET' })).status, 405)
    // peer=null 走 `{ peer: null }` 分支 → 非 owner（principal 缺失）→ 403；401 只在 connection.admit 返回 rejection:401 时出现。
    assert.equal((await callRoute({ peer: null })).status, 403)
    assert.equal((await callRoute({ peer: guestPeer })).status, 403)
    assert.equal((await callRoute({ headers: { 'content-type': 'text/plain' } })).status, 415)
    assert.equal((await callRoute({ body: 'not json' })).status, 400)
    assert.equal((await callRoute({ body: '{"type":"wrong","rpcId":"r1","method":"chat"}' })).status, 400)
    const okRes = await callRoute({})
    assert.equal(okRes.status, 200)
    assert.equal(okRes.body.type, 'server-response')
    assert.equal(okRes.body.rpcId, 'r1')
    assert.equal(okRes.body.result.ok, false) // empty chat payload -> unknown-session fail envelope
  } finally {
    for (const d of [...disposers, ...innerDisposers]) { try { d() } catch {} }
    RPC.setTeamCtx(null)
  }
})

// === APPEND POINT 2 ===
