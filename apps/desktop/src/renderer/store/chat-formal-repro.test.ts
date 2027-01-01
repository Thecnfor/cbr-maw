/**
 * 前端对话状态机形式化反例的最小真实实现回放。
 * 对应规范：formal/quint/chat_store.qnt、formal/tla/ChatLifecycle.tla。
 * 本文件断言修复后的正确行为（原缺陷反例已翻转）。
 */
import type { AgentMessage, ChatQuote, PendingAction } from '@cbr-maw/contracts';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { sessionsGet, runsList, streamAgentChat, streamAgentInvestigation } = vi.hoisted(() => ({
  sessionsGet: vi.fn(),
  runsList: vi.fn(),
  streamAgentChat: vi.fn(),
  streamAgentInvestigation: vi.fn(),
}));

vi.mock('../lib/orpc', () => ({
  orpcClient: {
    agent: {
      sessionsGet,
      runsList,
      interject: vi.fn(),
      sessionStop: vi.fn(),
      sessionsBranch: vi.fn(),
    },
  },
}));

vi.mock('../lib/streams', () => ({
  streamAgentChat,
  streamAgentInvestigation,
}));

import { useChatStore } from './chat';

function message(id: string, role: AgentMessage['role'], content: string): AgentMessage {
  return {
    id,
    session_id: 's1',
    role,
    content,
    created_at: '2026-12-08T00:00:00.000Z',
    citations: [],
    tools: [],
    surface_ids: [],
    parts: [],
    parent_id: null,
    stop_reason: 'done',
  };
}

const user = message('u1', 'user', '旧问题');
const assistant = message('a1', 'assistant', '旧回答');

describe('形式化反例回放：前端对话状态机', () => {
  beforeEach(() => {
    sessionsGet.mockReset();
    runsList.mockReset();
    streamAgentChat.mockReset();
    streamAgentInvestigation.mockReset();
    runsList.mockResolvedValue({ runs: [] });
    useChatStore.setState({ slices: {} });
  });

  it('running 时再次发送被丢弃且保留草稿/引用', async () => {
    let releaseStream: () => void = () => undefined;
    const streamGate = new Promise<void>((resolve) => {
      releaseStream = resolve;
    });
    sessionsGet.mockResolvedValue({ messages: [user, assistant], versions: {} });
    streamAgentChat.mockImplementation(async (params) => {
      params.onSession({ user_message: user, run_id: 'r1', assistant_id: assistant.id });
      await streamGate;
      params.onDone({ message: assistant, session: {} });
    });

    const sending = useChatStore.getState().send('s1', '第一问', {});
    await vi.waitFor(() => expect(streamAgentChat).toHaveBeenCalledTimes(1));

    useChatStore.getState().setDraft('s1', '尚未发出的草稿');
    const quote = {
      id: 'q1',
      message_id: assistant.id,
      role: 'assistant',
      text: '被引用的片段',
      source_title: '旧回答',
    } as ChatQuote;
    useChatStore.getState().setQuotes('s1', [quote]);

    await useChatStore.getState().send('s1', '第二问', {});
    // 修复：第二问因 running=true 未发送，草稿与引用必须原样保留。
    expect(useChatStore.getState().slices.s1?.draft).toBe('尚未发出的草稿');
    expect(useChatStore.getState().slices.s1?.quotes).toEqual([quote]);
    expect(streamAgentChat).toHaveBeenCalledTimes(1);

    releaseStream();
    await sending;
    await vi.waitFor(() => expect(sessionsGet).toHaveBeenCalled());
  });

  it('startInvestigation 的历史回填校验 epoch，不覆盖新 run 的乐观消息', async () => {
    let resolveHistory: (value: unknown) => void = () => undefined;
    sessionsGet
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveHistory = resolve;
          }),
      )
      .mockResolvedValue({ messages: [user, assistant], versions: {} });
    streamAgentInvestigation.mockImplementation(async (params) => {
      params.onSession({ user_message: user, run_id: 'inv1', assistant_id: assistant.id });
      params.onBlockDone({ status: 'done', runId: 'inv1' });
      params.onFinished({ message: null });
    });

    const starting = useChatStore.getState().startInvestigation('s1', {
      asOf: '2026-12-08',
      mode: 'collaborative',
    });
    await vi.waitFor(() => expect(sessionsGet).toHaveBeenCalledTimes(1));

    let releaseStream: () => void = () => undefined;
    const streamGate = new Promise<void>((resolve) => {
      releaseStream = resolve;
    });
    streamAgentChat.mockImplementation(async () => {
      await streamGate;
    });

    const sending = useChatStore.getState().send('s1', '新问题', {});
    await vi.waitFor(() => expect(streamAgentChat).toHaveBeenCalledTimes(1));
    const optimisticId = useChatStore.getState().slices.s1?.optimisticUserId;
    expect(optimisticId).toBeTruthy();
    expect(useChatStore.getState().slices.s1?.messages.some((m) => m.id === optimisticId)).toBe(true);

    resolveHistory({ messages: [user], versions: {} });
    await starting;
    // 修复：旧 investigation 的回填因 epoch 过期被丢弃，新 run 的乐观用户消息保留。
    const ids = useChatStore.getState().slices.s1?.messages.map((m) => m.id) ?? [];
    expect(ids).toContain(optimisticId);
    expect(useChatStore.getState().slices.s1?.running).toBe(true);

    releaseStream();
    await sending;
    await vi.waitFor(() => expect(useChatStore.getState().slices.s1?.running).toBe(false));
  });

  it('investigation 结束清理残留 pendingAction', async () => {
    sessionsGet.mockResolvedValue({ messages: [], versions: {} });
    streamAgentInvestigation.mockImplementation(async (params) => {
      params.onFinished({ message: null });
    });
    const pending: PendingAction = {
      request_id: 'req1',
      session_id: 's1',
      run_id: 'r0',
      action_id: 'act1',
      label: '动作',
      risk: 'L1',
      reason: '原因',
      action_preview: '预览',
      created_at: '2026-12-08T00:00:00.000Z',
      status: 'pending',
    };
    useChatStore.getState().setPendingAction('s1', pending);

    await useChatStore.getState().startInvestigation('s1', { asOf: '2026-12-08', mode: 'collaborative' });
    // 修复：investigation finally 清理 pendingAction，空闲态不残留等待动作。
    expect(useChatStore.getState().slices.s1?.pendingAction).toBeNull();
    expect(useChatStore.getState().slices.s1?.running).toBe(false);
  });
});
