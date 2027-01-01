// formal:trace 校验 — 把真实实现收集的 JSONL 事件流翻译成 Quint 转移序列，
// 逐条对账规范；同时做一次变异负例，确保校验器非空转。
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { formalDir, QUINT_BIN, repoRoot } from './tlc.mjs'

const traceDir = join(formalDir, 'trace')
const tmpDir = join(repoRoot, '.local-workspace', 'formal-tmp')
mkdirSync(tmpDir, { recursive: true })

const specs = {
  paper: {
    module: 'trace_paper',
    importPath: '../../formal/quint/trace_paper',
    finalAssert: 'checkInvariants',
    mutate: (events) => {
      const i = events.findIndex((e) => e.kind === 'role_ok')
      return i >= 0 ? [...events.slice(0, i), ...events.slice(i + 1)] : events.slice(1)
    },
  },
  chat: {
    module: 'trace_chat',
    importPath: '../../formal/quint/trace_chat',
    finalAssert: 'checkInvariants',
    mutate: (events) => events.filter((e) => e.kind !== 'send_idle'),
  },
}

function q(s) {
  return JSON.stringify(String(s))
}

function genModule(name, spec, events) {
  const lines = [
    `module trace_${name} {`,
    `  import ${spec.module}.* from ${q(spec.importPath)}`,
    '',
    '  run traceTest = {',
  ]
  events.forEach((ev, i) => {
    const call = `applyEvent(${q(ev.kind)}, ${q(ev.arg ?? '')})`
    lines.push(i === 0 ? `    ${call}` : `      .then(${call})`)
  })
  lines.push(`      .then(${spec.finalAssert})`)
  lines.push('  }')
  lines.push('}')
  const file = join(tmpDir, `trace_${name}.qnt`)
  writeFileSync(file, `${lines.join('\n')}\n`, 'utf8')
  return file
}

function runTrace(file) {
  const r = spawnSync(QUINT_BIN, ['test', '--max-samples=1', '--seed=1', file], {
    cwd: repoRoot,
    encoding: 'utf8',
    timeout: 120_000,
  })
  return { ok: r.status === 0, out: `${r.stdout}\n${r.stderr}`.trim() }
}

const failures = []
let checks = 0

if (!existsSync(traceDir)) {
  console.log('[formal:trace] 无 trace 夹具，跳过（先跑 pnpm formal:trace 收集）')
  process.exit(0)
}

const files = readdirSync(traceDir).filter((f) => f.endsWith('.jsonl')).sort()
if (files.length === 0) {
  console.log('[formal:trace] 无 trace 夹具，跳过（先跑 pnpm formal:trace 收集）')
  process.exit(0)
}

for (const file of files) {
  const raw = readFileSync(join(traceDir, file), 'utf8').trim()
  const events = raw.split('\n').filter(Boolean).map((l) => JSON.parse(l))
  const kind = file.startsWith('paper_') ? 'paper' : file.startsWith('chat_') ? 'chat' : null
  if (!kind) {
    console.log(`skip ${file}（未知前缀）`)
    continue
  }
  const spec = specs[kind]
  const name = file.replace(/\.jsonl$/, '').replace(/[^a-zA-Z0-9_]/g, '_')

  checks += 1
  const okRun = runTrace(genModule(name, spec, events))
  const ok = okRun.ok
  console.log(`${ok ? 'ok  ' : 'FAIL'} trace ${file}（${events.length} events）${ok ? '' : `\n${okRun.out.split('\n').slice(-8).join('\n')}`}`)
  if (!ok) failures.push(file)

  checks += 1
  const badRun = runTrace(genModule(`${name}_mutated`, spec, spec.mutate(events)))
  const rejected = !badRun.ok
  console.log(`${rejected ? 'ok  ' : 'FAIL'} trace-mutation ${file}（期望拒绝）`)
  if (!rejected) failures.push(`${file}#mutation`)
}

console.log(`\n[formal:trace] ${checks - failures.length}/${checks} passed`)
if (failures.length > 0) {
  console.error(`失败项：\n- ${failures.join('\n- ')}`)
  process.exit(1)
}
