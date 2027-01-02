import { beforeEach, describe, expect, it } from 'vitest';
import { useCaseStore } from './case';
import { useRunStore } from './run';

/**
 * 会话隔离验收：
 * 两个不同会话切换时，研判卡、时点与流式事件互不串台。
 */

function resetStores() {
  useCaseStore.setState({
    activeKey: '__default__',
    byKey: {},
    analysisMode: 'collaborative',
    asOf: '2024-01-01',
    currentCard: null,
    inspectedEvidence: null,
  });
  useRunStore.setState({
    activeKey: '__default__',
    byKey: {
      __default__: {
        isRunning: false,
        interrupted: false,
        runEvents: [],
        snapshots: [],
        roleStreams: [],
        topologyNodes: [],
        topologyEdges: [],
        activeThreadId: null,
        activeRunId: null,
        pendingInterrupt: null,
        ablationFlags: {},
        comparisonCard: null,
        hoverRole: null,
        focusRole: null,
      },
    },
    isRunning: false,
    interrupted: false,
    runEvents: [],
    snapshots: [],
    roleStreams: [],
    topologyNodes: [],
    topologyEdges: [],
    activeThreadId: null,
    activeRunId: null,
    pendingInterrupt: null,
    ablationFlags: {},
    comparisonCard: null,
    hoverRole: null,
    focusRole: null,
  });
}

describe('session-scoped state isolation', () => {
  beforeEach(() => {
    resetStores();
  });

  it('keeps case context separate per session', () => {
    const caseStore = useCaseStore.getState();

    caseStore.bindSession('s1');
    useCaseStore.getState().setAsOf('2020-03-20');
    useCaseStore.getState().setCurrentCard({ run_id: 'run_s1' } as never);

    caseStore.bindSession('s2');
    // 新会话不继承 s1 的卡片与时点。
    expect(useCaseStore.getState().currentCard).toBeNull();
    expect(useCaseStore.getState().asOf).not.toBe('2020-03-20');
    useCaseStore.getState().setAsOf('2024-08-05');
    useCaseStore.getState().setCurrentCard({ run_id: 'run_s2' } as never);

    // 切回 s1：恢复它自己的时点与卡片，未被 s2 覆盖。
    useCaseStore.getState().bindSession('s1');
    expect(useCaseStore.getState().asOf).toBe('2020-03-20');
    expect(useCaseStore.getState().currentCard?.run_id).toBe('run_s1');

    // 再切回 s2：恢复 s2 的内容。
    useCaseStore.getState().bindSession('s2');
    expect(useCaseStore.getState().asOf).toBe('2024-08-05');
    expect(useCaseStore.getState().currentCard?.run_id).toBe('run_s2');
  });

  it('keeps run events separate per session', () => {
    useRunStore.getState().bindSession('s1');
    useRunStore.getState().setRunEvents([
      { ts: 't', run_id: 'run_s1', stage: 'R0', kind: 'stage_start', message: 'x' } as never,
    ]);

    useRunStore.getState().bindSession('s2');
    expect(useRunStore.getState().runEvents).toHaveLength(0);
    useRunStore.getState().setRunEvents([
      { ts: 't', run_id: 'run_s2', stage: 'R0', kind: 'stage_start', message: 'y' } as never,
    ]);

    useRunStore.getState().bindSession('s1');
    expect(useRunStore.getState().runEvents).toHaveLength(1);
    expect(useRunStore.getState().runEvents[0]?.run_id).toBe('run_s1');

    useRunStore.getState().bindSession('s2');
    expect(useRunStore.getState().runEvents[0]?.run_id).toBe('run_s2');
  });

  it('binds the default slice for a null session without inheriting the previous one', () => {
    useCaseStore.getState().bindSession('s1');
    useCaseStore.getState().setCurrentCard({ run_id: 'run_s1' } as never);
    useCaseStore.getState().bindSession(null);
    expect(useCaseStore.getState().currentCard).toBeNull();
  });
});

it('以案卷交付结果判定完成，后续对话结束不会误报中断', () => {
  resetStores();
  const run = useRunStore.getState();
  run.setIsRunning(true);
  run.setIsRunning(false, true);
  run.setIsRunning(false);
  expect(useRunStore.getState().interrupted).toBe(false);
  run.setIsRunning(true);
  run.setIsRunning(false, false);
  expect(useRunStore.getState().interrupted).toBe(true);
  run.bindSession('other');
  expect(useRunStore.getState().interrupted).toBe(false);
  run.bindSession(null);
  expect(useRunStore.getState().interrupted).toBe(true);
});
