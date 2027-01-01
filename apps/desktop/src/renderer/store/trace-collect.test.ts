/**
 * 前端对话状态机 trace 收集（仅当设置 CBR_FORMAL_TRACE_OUT 时写盘）。
 * 由 `pnpm formal:trace` 调用；随后 trace_validate.mjs 用 Quint 逐条对账。
 */
import type { AgentMessage } from '@cbr-maw/contracts';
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

import { emitFormalTrace, type FormalTraceEvent, setFormalTraceSink } from '../lib/formal-trace';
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

const user = message('u1', 'user', '问题');
const assistant = message('a1', 'assistant', '回答');

let events: FormalTraceEvent[] = [];

function startCollect(): void {
  events = [];
  setFormalTraceSink((ev) => events.push(ev));
  emitFormalTrace('init');
}

async function stopCollect(name: string): Promise<FormalTraceEvent[]> {
  setFormalTraceSink(null);
  const env = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env;
  const outDir = env?.CBR_FORMAL_TRACE_OUT;
  if (outDir) {
    const fsSpec: string = 'node:fs';
    const pathSpec: string = 'node:path';
    const fs = (await import(/* @vite-ignore */ fsSpec)) as {
      mkdirSync: (dir: string, opts: { recursive: boolean }) => void;
      writeFileSync: (file: string, data: string, enc: string) => void;
    };
    const pathMod = (await import(/* @vite-ignore */ pathSpec)) as { join: (...parts: string[]) => string };
    fs.mkdirSync(outDir, { recursive: true });
    fs.writeFileSync(
      pathMod.join(outDir, `chat_${name}.jsonl`),
      `${events.map((e) => JSON.stringify(e)).join('\n')}\n`,
      'utf8',
    );
  }
  return [...events];
}

describe('chat store trace 收集', () => {
  beforeEach(() => {
    sessionsGet.mockReset();
    runsList.mockReset();
    streamAgentChat.mockReset();
    streamAgentInvestigation.mockReset();
    runsList.mockResolvedValue({ runs: [] });
    useChatStore.setState({ slices: {} });
  });

  it('正常终态轨迹可被规范逐步接受', async () => {
    sessionsGet.mockResolvedValue({ messages: [user, assistant], versions: {} });
    streamAgentChat.mockImplementation(async (params) => {
      params.onSession({ user_message: user, run_id: 'r1', assistant_id: assistant.id });
      params.onDone({ message: assistant, session: {} });
    });
    startCollect();
    useChatStore.getState().setDraft('s1', '问题');
    await useChatStore.getState().send('s1', '问题', {});
    await vi.waitFor(() => expect(useChatStore.getState().slices.s1?.running).toBe(false));
    const collected = await stopCollect('normal');
    expect(collected.map((e) => e.kind)).toEqual(
      expect.arrayContaining(['init', 'set_draft', 'send_idle', 'stream_event', 'terminal_event', 'reconcile_resolve']),
    );
  });

  it('running 中重发（草稿保留）轨迹可被规范逐步接受', async () => {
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
    startCollect();
    const sending = useChatStore.getState().send('s1', '第一问', {});
    await vi.waitFor(() => expect(streamAgentChat).toHaveBeenCalledTimes(1));
    useChatStore.getState().setDraft('s1', '未发出的草稿');
    await useChatStore.getState().send('s1', '第二问', {});
    releaseStream();
    await sending;
    await vi.waitFor(() => expect(useChatStore.getState().slices.s1?.running).toBe(false));
    const collected = await stopCollect('send_while_running');
    expect(collected.map((e) => e.kind)).toEqual(
      expect.arrayContaining(['set_draft', 'send_idle', 'send_while_running', 'reconcile_resolve']),
    );
  });

  it('investigation 过期回填被丢弃轨迹可被规范逐步接受', async () => {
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
      params.onFinished({ message: null });
    });
    let releaseStream: () => void = () => undefined;
    const streamGate = new Promise<void>((resolve) => {
      releaseStream = resolve;
    });
    streamAgentChat.mockImplementation(async () => {
      await streamGate;
    });
    startCollect();
    const starting = useChatStore.getState().startInvestigation('s1', {
      asOf: '2026-12-08',
      mode: 'collaborative',
    });
    await vi.waitFor(() => expect(sessionsGet).toHaveBeenCalledTimes(1));
    const sending = useChatStore.getState().send('s1', '新问题', {});
    await vi.waitFor(() => expect(streamAgentChat).toHaveBeenCalledTimes(1));
    resolveHistory({ messages: [user], versions: {} });
    await starting;
    releaseStream();
    await sending;
    await vi.waitFor(() => expect(useChatStore.getState().slices.s1?.running).toBe(false));
    const collected = await stopCollect('investigation_clobber');
    expect(collected.map((e) => e.kind)).toEqual(
      expect.arrayContaining(['investigation_start', 'investigation_finish', 'send_idle', 'reload_discarded']),
    );
  });
});
