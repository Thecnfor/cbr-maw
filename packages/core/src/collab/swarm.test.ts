import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { ProposalInbox } from './inbox.js';
import { runSwarms, type SwarmProposal, type SwarmTask } from './swarm.js';

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function makeInbox(): ProposalInbox {
  const dataHome = fs.mkdtempSync(path.join(os.tmpdir(), 'cbr-swarm-'));
  return new ProposalInbox({ dataHome });
}

function deps(inbox: ProposalInbox, overrides: Partial<Parameters<typeof runSwarms>[0]> = {}) {
  return {
    inbox,
    as_of: '2024-08-05',
    pit_strict: false,
    session_id: 's1',
    role: 'researcher',
    ...overrides,
  };
}

function task(id: string, content: string): SwarmTask<{ content: string }> {
  return { id, swarm: 'alpha', input: { content } };
}

function worker(label: string, delay = 0) {
  return async (t: SwarmTask<{ content: string }>): Promise<SwarmProposal> => {
    if (delay) await sleep(delay);
    return {
      task_id: t.id,
      swarm: t.swarm,
      target: 'blackboard',
      kind: 'finding',
      content: t.input.content,
      evidence_uris: [`ev://${label}_${t.id}`],
      max_source_as_of: '2024-08-01',
    };
  };
}

describe('multi-swarm blackboard scheduler', () => {
  it('submits proposals in deterministic task-id order regardless of completion order', async () => {
    const inbox = makeInbox();
    // 完成顺序与 id 顺序相反：短 id 慢、长 id 快。
    const tasks = [task('a', '甲'), task('b', '乙'), task('c', '丙')];
    const w = async (t: SwarmTask<{ content: string }>): Promise<SwarmProposal> => {
      await sleep(t.id === 'a' ? 30 : t.id === 'b' ? 15 : 0);
      return {
        task_id: t.id,
        swarm: t.swarm,
        target: 'blackboard',
        kind: 'finding',
        content: t.input.content,
        evidence_uris: [`ev://${t.id}`],
        max_source_as_of: '2024-08-01',
      };
    };

    const result = await runSwarms(deps(inbox), tasks, w, { concurrency: 3 });
    const contents = result.submitted.map(
      (id) => (inbox.get(id)?.payload as { content?: string })?.content ?? '',
    );
    expect(contents).toEqual(['甲', '乙', '丙']);
  });

  it('respects the concurrency limit', async () => {
    const inbox = makeInbox();
    const tasks = Array.from({ length: 6 }, (_, i) => task(`t${i}`, `content-${i}`));
    let inFlight = 0;
    let maxInFlight = 0;
    const w = async (t: SwarmTask<{ content: string }>): Promise<SwarmProposal> => {
      inFlight++;
      maxInFlight = Math.max(maxInFlight, inFlight);
      await sleep(10);
      inFlight--;
      return {
        task_id: t.id,
        swarm: t.swarm,
        target: 'blackboard',
        kind: 'finding',
        content: t.input.content,
        evidence_uris: [`ev://${t.id}`],
        max_source_as_of: '2024-08-01',
      };
    };

    const result = await runSwarms(deps(inbox), tasks, w, { concurrency: 2 });
    expect(maxInFlight).toBeLessThanOrEqual(2);
    expect(result.submitted).toHaveLength(6);
  });

  it('keeps conflicting proposals side by side instead of overwriting', async () => {
    const inbox = makeInbox();
    const tasks = [task('a', '监管口径收紧'), task('b', '监管口径未收紧')];
    const result = await runSwarms(deps(inbox), tasks, worker('x'));

    expect(result.conflicts).toBeGreaterThanOrEqual(1);
    expect(result.submitted).toHaveLength(2);
    const flagged = inbox.list().filter((p) => (p.payload as { conflict?: boolean })?.conflict);
    expect(flagged).toHaveLength(1);
  });

  it('dedupes identical proposals across swarms', async () => {
    const inbox = makeInbox();
    const tasks = [task('a', '同一结论'), task('b', '同一结论')];
    const result = await runSwarms(deps(inbox), tasks, worker('y'));

    expect(result.deduped).toBeGreaterThanOrEqual(1);
    expect(result.submitted).toHaveLength(1);
  });

  it('isolates a single task failure without dropping the batch', async () => {
    const inbox = makeInbox();
    const tasks = [task('a', '甲'), task('b', '乙')];
    const w = async (t: SwarmTask<{ content: string }>): Promise<SwarmProposal> => {
      if (t.id === 'a') throw new Error('worker exploded');
      return {
        task_id: t.id,
        swarm: t.swarm,
        target: 'blackboard',
        kind: 'finding',
        content: t.input.content,
        evidence_uris: [`ev://${t.id}`],
        max_source_as_of: '2024-08-01',
      };
    };

    const result = await runSwarms(deps(inbox), tasks, w);
    expect(result.errors).toHaveLength(1);
    expect(result.errors[0]?.task_id).toBe('a');
    expect(result.submitted).toHaveLength(1);
  });

  it('skips proposals that violate the PIT boundary', async () => {
    const inbox = makeInbox();
    const result = await runSwarms(
      deps(inbox, { pit_strict: true, as_of: '2024-08-05' }),
      [task('a', '未来结论')],
      async (t) => ({
        task_id: t.id,
        swarm: t.swarm,
        target: 'blackboard',
        kind: 'finding',
        content: t.input.content,
        evidence_uris: ['ev://future'],
        // 晚于会话时点 → 严格模式必须拒绝。
        max_source_as_of: '2024-12-31',
      }),
    );

    expect(result.skipped_pit).toBe(1);
    expect(result.submitted).toHaveLength(0);
  });
});