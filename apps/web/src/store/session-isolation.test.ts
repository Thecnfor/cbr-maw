import { beforeEach, describe, expect, it } from 'vitest';
import { useCaseStore } from './case';
import { useRunStore } from './run';

/**
 * 会话隔离验收（harness-redesign §5.2 / Phase 1A）：
 * 两个不同会话切换时，研判卡、时点、对话与流式事件互不串台。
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
    byKey: { __default__: { isRunning: false, runEvents: [], chatTurns: [] } },
    isRunning: false,
    runEvents: [],
    chatTurns: [],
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

  it('keeps chat turns and run events separate per session', () => {
    useRunStore.getState().bindSession('s1');
    useRunStore.getState().addChatTurn({ id: 'm1', role: 'user', content: '会话一的问题' });
    useRunStore.getState().setRunEvents([
      { ts: 't', run_id: 'run_s1', stage: 'R0', kind: 'stage_start', message: 'x' } as never,
    ]);

    useRunStore.getState().bindSession('s2');
    // 新会话对话为空，不串入 s1 的内容。
    expect(useRunStore.getState().chatTurns).toHaveLength(0);
    expect(useRunStore.getState().runEvents).toHaveLength(0);
    useRunStore.getState().addChatTurn({ id: 'm2', role: 'user', content: '会话二的问题' });

    useRunStore.getState().bindSession('s1');
    expect(useRunStore.getState().chatTurns.map((t) => t.content)).toEqual(['会话一的问题']);
    expect(useRunStore.getState().runEvents).toHaveLength(1);

    useRunStore.getState().bindSession('s2');
    expect(useRunStore.getState().chatTurns.map((t) => t.content)).toEqual(['会话二的问题']);
  });

  it('binds the default slice for a null session without inheriting the previous one', () => {
    useCaseStore.getState().bindSession('s1');
    useCaseStore.getState().setCurrentCard({ run_id: 'run_s1' } as never);
    useCaseStore.getState().bindSession(null);
    expect(useCaseStore.getState().currentCard).toBeNull();
  });
});
