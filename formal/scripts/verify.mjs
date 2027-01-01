// formal:verify — Apalache 有界验证（慢，手动/夜间跑）。
import { spawnSync } from 'node:child_process'
import { join } from 'node:path'
import { formalDir, QUINT_BIN, repoRoot, toolsDir } from './tlc.mjs'

const quintDir = join(formalDir, 'quint')

// 仅验证应恒成立的不变量；探针（预期反例）不在有界验证范围内。
const jobs = [
  {
    file: 'paper_graph.qnt',
    invariants: ['invFailedCleared', 'invRetryExecuted', 'invRecheckExecuted', 'invRecheckChannelScopedToR0'],
    maxSteps: 8,
  },
  {
    file: 'aci_gate.qnt',
    invariants: [
      'invPitFutureNeverKept',
      'invKnownRoleToolPolicy',
      'invUntrustedEgressNeedsHuman',
      'invReadRespectsInfoPermissions',
      'invRecallRespectsInfoPermissions',
      'invPitStrictRejectsUnknown',
    ],
    maxSteps: 8,
  },
  {
    file: 'chat_store.qnt',
    invariants: [
      'invNoOrphanOptimistic',
      'invAttachedImpliesRunning',
      'invDraftPreservedOnRejectedSend',
      'invReloadDoesNotClobberNewRun',
      'invPendingActionClearedOnIdle',
    ],
    maxSteps: 10,
  },
  {
    file: 'monitor_scheduler.qnt',
    invariants: ['invCountersMonotonic', 'invDailyCapRespected', 'invDailyBudgetRespected', 'invSingleInFlight'],
    maxSteps: 8,
  },
  {
    file: 'run_manager.qnt',
    invariants: ['invPendingActionOnlyWhileWaiting', 'invSingleActiveRunPerSession', 'invAbortWaitingRunReleases'],
    maxSteps: 8,
  },
  {
    file: 'thread_store.qnt',
    invariants: ['invLockEntriesReleased'],
    maxSteps: 8,
  },
]

const failures = []
let checks = 0

for (const job of jobs) {
  const path = join(quintDir, job.file)
  for (const inv of job.invariants) {
    checks += 1
    const r = spawnSync(
      QUINT_BIN,
      ['verify', `--max-steps=${job.maxSteps}`, `--invariant=${inv}`, path],
      { cwd: toolsDir, encoding: 'utf8', timeout: 600_000 },
    )
    const out = `${r.stdout}\n${r.stderr}`
    const ok = r.status === 0 && out.includes('No violation found')
    console.log(`${ok ? 'ok  ' : 'FAIL'} quint verify ${job.file} :: ${inv}`)
    if (!ok) failures.push(`${job.file}::${inv}`)
  }
}

console.log(`\n[formal:verify] ${checks - failures.length}/${checks} passed`)
if (failures.length > 0) {
  console.error(`失败项：\n- ${failures.join('\n- ')}`)
  process.exit(1)
}
