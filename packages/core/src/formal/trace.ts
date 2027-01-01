/**
 * 形式化 trace 插桩：仅在注册了 sink 时记录决策事件（测试/收集器使用），
 * 业务运行默认零开销、零输出。事件语义见 formal/quint/trace_*.qnt。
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
