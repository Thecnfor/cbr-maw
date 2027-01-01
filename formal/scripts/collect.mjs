// formal:trace 收集 — 用真实实现跑场景，把插桩事件写入 formal/trace/*.jsonl。
import { spawnSync } from 'node:child_process'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { formalDir, repoRoot } from './tlc.mjs'

const traceDir = join(formalDir, 'trace')
mkdirSync(traceDir, { recursive: true })

const runs = [
  ['@cbr-maw/core', 'src/formal/trace-collect.test.ts'],
  ['@cbr-maw/desktop', 'src/renderer/store/trace-collect.test.ts'],
]

for (const [filter, file] of runs) {
  const r = spawnSync('pnpm', ['--filter', filter, 'exec', 'vitest', 'run', file], {
    cwd: repoRoot,
    stdio: 'inherit',
    env: { ...process.env, CBR_FORMAL_TRACE_OUT: traceDir },
  })
  if (r.status !== 0) {
    console.error(`[formal:trace] 收集失败：${filter} ${file}`)
    process.exit(r.status ?? 1)
  }
}
console.log(`[formal:trace] 已写入 ${traceDir}`)
