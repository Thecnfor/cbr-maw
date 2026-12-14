import { beforeEach, describe, expect, it } from 'vitest';
import { isChecklistVisible, isWelcomeVisible, shouldReplayTutorial, useUiStore } from './ui';

describe('欢迎向导与新手引导', () => {
  beforeEach(() => {
    useUiStore.setState(useUiStore.getInitialState(), true);
  });

  it('首次启动保留清单，重开向导后从态势第一步开始并保留进度', () => {
    const ui = useUiStore.getState();
    expect(shouldReplayTutorial(ui)).toBe(false);
    ui.completeOnboarding({ mode: 'checklist' });
    expect(useUiStore.getState().spotlightTaskId).toBeNull();
    ui.markChecklistIntroSeen();
    ui.markChecklistDone('situation');
    ui.dismissChecklist();
    ui.openWelcome();
    expect(isWelcomeVisible(useUiStore.getState())).toBe(true);
    expect(shouldReplayTutorial(useUiStore.getState())).toBe(true);
    ui.completeOnboarding({ mode: 'tutorial' });
    const state = useUiStore.getState();
    expect(isWelcomeVisible(state)).toBe(false);
    expect(shouldReplayTutorial(state)).toBe(false);
    expect(isChecklistVisible(state)).toBe(true);
    expect(state.checklistDismissed).toBe(false);
    expect(state.checklistCompleted.situation).toBe(true);
    expect(state.spotlightTaskId).toBe('situation');
    expect(state.spotlightStepIndex).toBe(0);
    ui.nextSpotlightStep(2);
    expect(useUiStore.getState().spotlightStepIndex).toBe(1);
    ui.nextSpotlightStep(2);
    expect(useUiStore.getState().spotlightTaskId).toBeNull();
  });

  it('运行时跳过引导时不重播', () => {
    useUiStore.setState({ checklistOverride: false });
    useUiStore.getState().openWelcome();
    expect(shouldReplayTutorial(useUiStore.getState())).toBe(false);
    useUiStore.getState().completeOnboarding({ mode: 'checklist' });
    expect(useUiStore.getState().spotlightTaskId).toBeNull();
    expect(isChecklistVisible(useUiStore.getState())).toBe(false);
  });
});
