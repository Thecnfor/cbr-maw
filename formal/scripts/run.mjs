// formal:check — Quint typecheck/test/run + TLC 穷举（快，目标 1–2 分钟）。
import { spawnSync } from 'node:child_process'
import { existsSync, readdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { ensureTlc, formalDir, JAVA_BIN, QUINT_BIN, repoRoot, tlcJar, tlcStatesDir } from './tlc.mjs'

const quintDir = join(formalDir, 'quint')
const tlaDir = join(formalDir, 'tla')

// 每个规范：应恒成立的不变量（必须通过）与探针（预期反例，必须被证伪）。
const quintSpecs = {
  'paper_graph.qnt': {
    hold: [
      'invFailedCleared',
      'invRecheckChannelScopedToR0',
      'invRetryExecuted',
      'invRecheckExecuted',
    ],
    probes: [],
    maxSteps: 25,
  },
  'aci_gate.qnt': {
    hold: [
      'invPitFutureNeverKept',
      'invKnownRoleToolPolicy',
      'invUntrustedEgressNeedsHuman',
      'invReadRespectsInfoPermissions',
      'invRecallRespectsInfoPermissions',
      'invPitStrictRejectsUnknown',
    ],
    probes: [],
    maxSteps: 15,
  },
  'chat_store.qnt': {
    hold: [
      'invNoOrphanOptimistic',
      'invAttachedImpliesRunning',
      'invDraftPreservedOnRejectedSend',
      'invReloadDoesNotClobberNewRun',
      'invPendingActionClearedOnIdle',
    ],
    probes: [],
    maxSteps: 20,
  },
  'monitor_scheduler.qnt': {
    hold: [
      'invCountersMonotonic',
      'invInFlightConsistent',
      'invDailyCapRespected',
      'invDailyBudgetRespected',
      'invSingleInFlight',
    ],
    probes: [],
    maxSteps: 15,
  },
  'run_manager.qnt': {
    hold: [
      'invPendingActionOnlyWhileWaiting',
      'invSingleActiveRunPerSession',
      'invAbortWaitingRunReleases',
    ],
    probes: [],
    maxSteps: 15,
  },
  'thread_store.qnt': {
    hold: ['invLockEntriesReleased'],
    probes: [],
    maxSteps: 10,
  },
}

// TLC：expect=pass 必须 No error；expect=violated 必须找到反例；expect=liveness 必须时序反例。
const tlcRuns = [
  { spec: 'PaperGraph.tla', cfg: 'PaperGraph_hold.cfg', expect: 'pass' },
  { spec: 'PaperGraph.tla', cfg: 'PaperGraph_hold_recheck.cfg', expect: 'pass' },
  { spec: 'ChatLifecycle.tla', cfg: 'ChatLifecycle_hold.cfg', expect: 'pass' },
  { spec: 'ChatLifecycle.tla', cfg: 'ChatLifecycle_live.cfg', expect: 'pass' },
  { spec: 'Scheduler.tla', cfg: 'Scheduler_hold.cfg', expect: 'pass' },
  { spec: 'RunManager.tla', cfg: 'RunManager_hold.cfg', expect: 'pass' },
]

const failures = []
let checks = 0

function record(name, ok, detail) {
  checks += 1
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`)
  if (!ok) failures.push(name)
}

function runQuint(args, timeout = 120_000) {
  return spawnSync(QUINT_BIN, args, { cwd: repoRoot, encoding: 'utf8', timeout })
}

// 1. Quint
for (const [file, cfg] of Object.entries(quintSpecs)) {
  const path = join(quintDir, file)
  const tc = runQuint(['typecheck', path])
  record(`quint typecheck ${file}`, tc.status === 0, tc.status === 0 ? '' : (tc.stderr || tc.stdout).trim().split('\n').slice(-3).join(' | '))
  if (tc.status !== 0) continue

  const t = runQuint(['test', '--max-samples=200', path])
  record(`quint test ${file}`, t.status === 0, t.status === 0 ? '' : (t.stderr || t.stdout).trim().split('\n').slice(-3).join(' | '))

  for (const inv of cfg.hold) {
    const r = runQuint(['run', `--invariant=${inv}`, `--max-steps=${cfg.maxSteps}`, '--max-samples=2000', '--seed=42', path])
    const out = `${r.stdout}\n${r.stderr}`
    const violated = /violation found|Invariant violated|Error/i.test(out) && !/No violation/i.test(out)
    record(`quint hold ${file} :: ${inv}`, r.status === 0 && !violated, violated ? 'unexpected violation' : '')
  }
  for (const inv of cfg.probes) {
    const r = runQuint(['run', `--invariant=${inv}`, `--max-steps=${cfg.maxSteps}`, '--max-samples=2000', '--seed=42', path])
    const out = `${r.stdout}\n${r.stderr}`
    const violated = r.status !== 0 || /violation/i.test(out)
    record(`quint probe ${file} :: ${inv}`, violated, violated ? 'counterexample confirmed' : 'expected violation, none found')
  }
}

// 2. TLC
ensureTlc()
for (const run of tlcRuns) {
  const stateDir = join(tlcStatesDir, run.cfg.replace(/\.cfg$/, ''))
  rmSync(stateDir, { recursive: true, force: true })
  const r = spawnSync(
    JAVA_BIN,
    ['-cp', tlcJar, 'tlc2.TLC', '-config', run.cfg, '-metadir', stateDir, '-noTE', run.spec],
    { cwd: tlaDir, encoding: 'utf8', timeout: 180_000 },
  )
  const out = `${r.stdout}\n${r.stderr}`
  const noError = out.includes('No error has been found')
  const invViolated = /Invariant \w+ is violated/.test(out)
  const liveViolated = /Temporal property \w+ was violated/.test(out)
  let ok = false
  if (run.expect === 'pass') ok = noError
  else if (run.expect === 'violated') ok = invViolated
  else if (run.expect === 'liveness') ok = liveViolated
  const detail = noError ? 'no error' : invViolated ? 'invariant counterexample' : liveViolated ? 'liveness counterexample' : 'unexpected result'
  record(`tlc ${run.cfg} (${run.expect})`, ok, detail)
}

// 3. 真实实现 trace 对账（有夹具时）
const traceDir = join(formalDir, 'trace')
if (existsSync(traceDir) && readdirSync(traceDir).some((f) => f.endsWith('.jsonl'))) {
  const r = spawnSync('node', [join(formalDir, 'scripts', 'trace_validate.mjs')], { cwd: repoRoot, encoding: 'utf8', timeout: 180_000 })
  record('trace validate', r.status === 0, r.status === 0 ? '真实实现轨迹与规范一致' : 'trace 校验失败')
  if (r.status !== 0) console.error(r.stdout, r.stderr)
}

console.log(`\n[formal:check] ${checks - failures.length}/${checks} passed`)
if (failures.length > 0) {
  console.error(`失败项：\n- ${failures.join('\n- ')}`)
  process.exit(1)
}
