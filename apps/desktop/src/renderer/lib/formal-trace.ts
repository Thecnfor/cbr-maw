/**
 * 前端对话状态机的形式化 trace 插桩。
 * 仅在注册 sink 时记录事件（收集器/测试使用），业务运行零输出。
 * 事件语义见 formal/quint/trace_chat.qnt。
 */
export interface FormalTraceEvent {
  kind: string;
  arg: string;
}

type FormalTraceSink = (event: FormalTraceEvent) => void;

let sink: FormalTraceSink | null = null;

export function setFormalTraceSink(next: FormalTraceSink | null): void {
  sink = next;
}

export function emitFormalTrace(kind: string, arg = ''): void {
  if (!sink) return;
  try {
    sink({ kind, arg });
  } catch {
    /* 插桩失败不得影响业务路径 */
  }
}
