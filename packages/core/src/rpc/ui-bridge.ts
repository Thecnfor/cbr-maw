export interface LiveUiSnapshot {
  space: string;
  title: string;
  asOf?: string;
  currentRunId?: string | null;
  facts: Array<{ label: string; value: string }>;
  resources: string[];
  selection: unknown;
  updatedAt: string;
}

export interface UiCommandPayload {
  action:
    | 'navigate'
    | 'set_as_of'
    | 'open_welcome'
    | 'toggle_ai_dock'
    | 'inspect_run'
    | 'inspect_evidence'
    | 'focus_session';
  space?: string;
  asOf?: string;
  runId?: string;
  evidenceId?: string;
  sessionId?: string;
  open?: boolean;
}

export interface UiBridgeAdapter {
  getState: () => LiveUiSnapshot | null;
  reportState: (state: LiveUiSnapshot) => void;
  dispatchCommand: (cmd: UiCommandPayload) => Promise<{ ok: boolean; error?: string }>;
}

export function createInMemoryUiBridge(
  dispatcher?: (cmd: UiCommandPayload) => Promise<{ ok: boolean; error?: string }>,
): UiBridgeAdapter {
  let latest: LiveUiSnapshot | null = null;
  return {
    getState: () => latest,
    reportState: (state) => {
      latest = state;
    },
    dispatchCommand: async (cmd) => {
      if (!dispatcher) {
        return { ok: false, error: '当前运行在无头 CLI/MCP 模式，未连接桌面 UI 窗口。' };
      }
      return dispatcher(cmd);
    },
  };
}
