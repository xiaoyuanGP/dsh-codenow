/**
 * dsh-codenow 构建脚本：把 src/ 下的 TypeScript 源码打包成宿主可直接加载的 index.js 与 client.js。
 *
 * 用法：node scripts/build.mjs
 * 产物：index.js（ESM，node22）、client.js（IIFE，browser es2020）
 */
import { build } from 'esbuild'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

const root = dirname(dirname(fileURLToPath(import.meta.url)))

const host = await build({
  entryPoints: [join(root, 'src/host/main.ts')],
  bundle: true,
  format: 'esm',
  platform: 'node',
  target: 'node22',
  outfile: join(root, 'index.js'),
  logLevel: 'info',
})

const client = await build({
  entryPoints: [join(root, 'src/client/index.ts')],
  bundle: true,
  format: 'iife',
  platform: 'browser',
  target: 'es2020',
  outfile: join(root, 'client.js'),
  logLevel: 'info',
})

if (host.errors?.length || client.errors?.length) process.exitCode = 1
