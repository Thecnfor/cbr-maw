import type { AgentMessage } from '@cbr-maw/contracts';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { sessionsGet, runsList, streamAgentChat } = vi.hoisted(() => ({
  sessionsGet: vi.fn(),
  runsList: vi.fn(),
  streamAgentChat: vi.fn(),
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
  streamAgentInvestigation: vi.fn(),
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
    parts:
      role === 'assistant'
        ? [
            { type: 'reasoning', step: 0, text: '思考过程' },
            { type: 'text', step: 0, text: content },
          ]
        : [],
    parent_id: null,
    stop_reason: 'done',
  };
}

const user = message('u1', 'user', '问题');
const assistant = message('a1', 'assistant', '完整回答');

describe('chat completion history', () => {
  beforeEach(() => {
    sessionsGet.mockReset();
    runsList.mockReset();
    streamAgentChat.mockReset();
    runsList.mockResolvedValue({ runs: [] });
    useChatStore.setState({ slices: {} });
  });

  it('keeps the completed answer and reasoning when history read is stale', async () => {
    sessionsGet.mockResolvedValue({ messages: [user], versions: {} });
    streamAgentChat.mockImplementation(async (params) => {
      params.onSession({ user_message: user, run_id: 'r1', assistant_id: assistant.id });
      params.onReasoning('思考过程', 0);
      params.onDelta('完整回答', 0);
      params.onDone({
        message: { ...assistant, parts: assistant.parts?.filter((part) => part.type !== 'reasoning') },
        session: {},
      });
    });

    await useChatStore.getState().send('s1', '问题', {});
    await vi.waitFor(() => expect(sessionsGet).toHaveBeenCalled());

    expect(useChatStore.getState().slices.s1?.messages.map((item) => item.id)).toEqual([
      user.id,
      assistant.id,
    ]);
    expect(useChatStore.getState().slices.s1?.messages[1]?.parts).toHaveLength(2);
    expect(useChatStore.getState().slices.s1?.running).toBe(false);
  });

  it('replaces local messages with history when no run has started', async () => {
    sessionsGet.mockResolvedValue({ messages: [user, assistant], versions: {} });

    await useChatStore.getState().load('s1');

    expect(useChatStore.getState().slices.s1?.messages.map((item) => item.id)).toEqual([
      user.id,
      assistant.id,
    ]);
    expect(useChatStore.getState().slices.s1?.loaded).toBe(true);
  });

  it('does not let a history read started during the run replace the finished answer', async () => {
    let releaseStream: () => void = () => undefined;
    let resolveHistory: (value: unknown) => void = () => undefined;
    const streamGate = new Promise<void>((resolve) => {
      releaseStream = resolve;
    });
    sessionsGet
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveHistory = resolve;
          }),
      )
      .mockResolvedValue({ messages: [user, assistant], versions: {} });
    streamAgentChat.mockImplementation(async (params) => {
      params.onSession({ user_message: user, run_id: 'r1', assistant_id: assistant.id });
      await streamGate;
      params.onDone({ message: assistant, session: {} });
    });

    const sending = useChatStore.getState().send('s1', '问题', {});
    await vi.waitFor(() => expect(streamAgentChat).toHaveBeenCalled());
    const loading = useChatStore.getState().load('s1');
    releaseStream();
    await sending;
    await vi.waitFor(() => expect(useChatStore.getState().slices.s1?.running).toBe(false));

    resolveHistory({ messages: [], versions: {} });
    await loading;

    expect(useChatStore.getState().slices.s1?.messages.map((item) => item.id)).toEqual([
      user.id,
      assistant.id,
    ]);
  });

  it('discards a history read started before the current run', async () => {
    let resolveOldHistory: (value: unknown) => void = () => undefined;
    sessionsGet
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveOldHistory = resolve;
          }),
      )
      .mockResolvedValue({ messages: [user, assistant], versions: {} });
    streamAgentChat.mockImplementation(async (params) => {
      params.onSession({ user_message: user, run_id: 'r1', assistant_id: assistant.id });
      params.onDone({ message: assistant, session: {} });
    });

    const loading = useChatStore.getState().load('s1');
    await useChatStore.getState().send('s1', '问题', {});
    resolveOldHistory({ messages: [], versions: {} });
    await loading;

    expect(useChatStore.getState().slices.s1?.messages.map((item) => item.id)).toEqual([
      user.id,
      assistant.id,
    ]);
  });
});
