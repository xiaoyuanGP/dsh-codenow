/**
 * 可复现的产品代码规模指标（防止「压成一行」「删注释冒充删减」「把代码挪进测试」作弊）。
 *
 * 主口径：src 下所有 .ts 文件去掉注释后按统一 Prettier 配置格式化，再数非空行（NLOC）。
 * 交叉口径：ESTree 语句节点数（语句不可靠并行拼接压缩）、去注释字节数、gzip 字节数。
 * 测试、基准、构建脚本、生成产物、Rust 原生层、第三方 Blender Python 与 Markdown 资产单列，不计入主口径分母。
 */
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { gzipSync } from 'node:zlib'
import prettier from 'prettier'

const root = resolve(fileURLToPath(new URL('..', import.meta.url)))
const formatOptions = { parser: 'typescript', printWidth: 100, singleQuote: true, semi: false, trailingComma: 'all' }

function walk(dir, suffix) {
  const out = []
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) out.push(...walk(full, suffix))
    else if (entry.name.endsWith(suffix)) out.push(full)
  }
  return out.sort()
}

function countStatements(node, counter = { n: 0 }) {
  if (!node || typeof node !== 'object') return counter
  if (Array.isArray(node)) {
    for (const child of node) countStatements(child, counter)
    return counter
  }
  const type = node.type
  if (
    (typeof type === 'string' && type.endsWith('Statement')) ||
    type === 'VariableDeclaration' ||
    type === 'FunctionDeclaration' ||
    type === 'ClassDeclaration'
  ) {
    counter.n += 1
  }
  for (const [key, value] of Object.entries(node)) {
    if (key !== 'comments' && key !== 'tokens' && key !== 'loc') countStatements(value, counter)
  }
  return counter
}

export async function measureFile(file) {
  const source = readFileSync(file, 'utf8')
  const parsed = await prettier.__debug.parse(source, formatOptions)
  const normalized = parsed.text
  const comments = [...(parsed.ast.comments ?? [])].sort((a, b) => b.range[0] - a.range[0])
  let stripped = normalized
  for (const c of comments) {
    const [start, end] = c.range
    stripped = stripped.slice(0, start) + stripped.slice(start, end).replace(/[^\r\n]/g, ' ') + stripped.slice(end)
  }
  const formatted = await prettier.format(stripped, formatOptions)
  const nloc = formatted.split(/\r?\n/).filter((line) => line.trim().length > 0).length
  const bytes = Buffer.byteLength(formatted)
  const statements = countStatements(parsed.ast).n
  const gzipBytes = gzipSync(Buffer.from(formatted)).length
  return { file: relative(root, file).replace(/\\/g, '/'), nloc, bytes, statements, gzipBytes, sourceLines: source.split(/\r?\n/).length }
}

export async function measureAll() {
  const files = walk(join(root, 'src'), '.ts')
  const rows = []
  for (const file of files) rows.push(await measureFile(file))
  const totals = rows.reduce(
    (acc, r) => ({
      files: acc.files + 1,
      nloc: acc.nloc + r.nloc,
      bytes: acc.bytes + r.bytes,
      statements: acc.statements + r.statements,
      gzipBytes: acc.gzipBytes + r.gzipBytes,
      sourceLines: acc.sourceLines + r.sourceLines,
    }),
    { files: 0, nloc: 0, bytes: 0, statements: 0, gzipBytes: 0, sourceLines: 0 },
  )
  return { scope: 'src 下全部 .ts（去注释 + Prettier printWidth=100 semi=false singleQuote=true）', totals, rows }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const result = await measureAll()
  if (process.argv.includes('--json')) console.log(JSON.stringify(result, null, 2))
  else {
    console.log(result.scope)
    for (const r of result.rows) {
      console.log(`${r.file.padEnd(30)} NLOC=${String(r.nloc).padStart(5)}  stmts=${String(r.statements).padStart(4)}  bytes=${String(r.bytes).padStart(7)}`)
    }
    console.log('TOTAL', JSON.stringify(result.totals))
  }
}
