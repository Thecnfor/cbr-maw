import type {
  AgentMessage,
  AgentMessagePart,
  ChatAttachment,
  ChatQuote,
  ChatQuoteInput,
  DecisionCard,
  PendingAction,
  StageSnapshot,
  ViewContext,
} from '@cbr-maw/contracts';
import type { ChatRetryProgress } from '../lib/types';

export type ChatPhase =
  | 'idle'
  | 'thinking'
  | 'tool'
  | 'answering'
  | 'retry'
  | 'waiting'
  | 'done'
  | 'stopped'
  | 'failed';

export interface ChatSlice {
  sessionId: string;
  messages: AgentMessage[];
  versions: Record<string, string[]>;
  loaded: boolean;
  running: boolean;
  attached: boolean;
  runId: string | null;
  assistantId: string | null;
  optimisticUserId: string | null;
  parts: AgentMessagePart[];
  content: string;
  phase: ChatPhase;
  statusText: string;
  retry: ChatRetryProgress | null;
  error: string | null;
  draft: string;
  /** 待发送附件，按会话保存；发送成功后清空。 */
  attachments: DraftAttachment[];
  /** 待发送的原文引用，按会话保存；发送成功后清空。 */
  quotes: ChatQuote[];
  stopReason: 'done' | 'stopped' | 'failed';
  lastEventAt: number;
  pendingAction: PendingAction | null;
}

/** 输入框附件包含本地暂存状态；只有 ready 的附件允许随消息发送。 */
export type DraftAttachment = ChatAttachment & {
  localId: string;
  status: 'saving' | 'ready' | 'error';
  error?: string;
  /** 仅当前渲染进程用于失败重试，不进入消息契约。 */
  file?: File;
};

/** 只把服务端已保存的附件元数据送入消息；File 与本地状态不跨 RPC。 */
export function readyAttachmentMeta(files: DraftAttachment[]): ChatAttachment[] {
  return files
    .filter((file) => file.status === 'ready')
    .map(({ localId: _localId, status: _status, error: _error, file: _file, ...meta }) => meta);
}

/** 已就绪附件随消息发送；保存失败或保存中的项留在草稿里继续处理。 */
export function composerAfterSend(current: ChatSlice): Partial<ChatSlice> {
  return {
    draft: '',
    quotes: [],
    attachments: current.attachments.filter((file) => file.status !== 'ready'),
  };
}

export interface ChatRequestContext {
  contextCard?: DecisionCard | null;
  asOf?: string;
  pageContext?: { space: string; title: string; facts: Array<{ label: string; value: string }> };
  viewContext?: ViewContext;
}

export interface ChatState {
  slices: Record<string, ChatSlice>;
  ensure: (id: string) => ChatSlice;
  setDraft: (id: string, text: string) => void;
  addAttachments: (id: string, files: DraftAttachment[]) => void;
  updateAttachment: (id: string, clientId: string, patch: Partial<Omit<DraftAttachment, 'localId'>>) => void;
  removeAttachment: (id: string, clientId: string) => void;
  addQuotes: (id: string, quotes: ChatQuoteInput[]) => void;
  setQuotes: (id: string, quotes: ChatQuote[]) => void;
  removeQuote: (id: string, quoteId: string) => void;
  load: (id: string) => Promise<void>;
  syncRun: (id: string) => Promise<void>;
  send: (id: string, text: string, ctx: ChatRequestContext) => Promise<void>;
  interject: (id: string, text: string) => Promise<void>;
  startInvestigation: (
    id: string,
    params: { asOf: string; mode: string; weakEvidence?: boolean },
  ) => Promise<void>;
  editUser: (
    id: string,
    userId: string,
    text: string,
    ctx: ChatRequestContext,
    quotes?: ChatQuote[],
  ) => Promise<void>;
  regenerate: (id: string, assistantId: string, ctx: ChatRequestContext) => Promise<void>;
  stop: (id: string) => Promise<void>;
  switchVersion: (id: string, messageId: string) => Promise<void>;
  clearError: (id: string) => void;
  appendNote: (id: string, content: string) => void;
  setPendingAction: (id: string, pending: PendingAction | null) => void;
}

export type InvestigationPart = Extract<AgentMessagePart, { type: 'investigation' }>;

export function emptyInvestigationBlock(): InvestigationPart {
  return {
    type: 'investigation',
    step: 0,
    run_id: '',
    status: 'running',
    snapshots: [],
    streams: [],
    card: null,
  };
}

export function mergeSnapshot(list: StageSnapshot[], snap: StageSnapshot): StageSnapshot[] {
  const next = [...list];
  const index = next.findIndex((item) => item.stage === snap.stage);
  if (index >= 0) next[index] = snap;
  else next.push(snap);
  return next;
}

export function blankChatSlice(sessionId: string): ChatSlice {
  return {
    sessionId,
    messages: [],
    versions: {},
    loaded: false,
    running: false,
    attached: false,
    runId: null,
    assistantId: null,
    optimisticUserId: null,
    parts: [],
    content: '',
    phase: 'idle',
    statusText: '',
    retry: null,
    error: null,
    draft: '',
    attachments: [],
    quotes: [],
    stopReason: 'done',
    lastEventAt: 0,
    pendingAction: null,
  };
}
