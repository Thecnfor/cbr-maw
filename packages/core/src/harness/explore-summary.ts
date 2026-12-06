const EVIDENCE_SUMMARY_LIMIT = 4000;
const TOOL_OUTPUT_SLICE = 600;

function safeStringify(value: unknown): string {
  if (typeof value === 'string') return value;
  try {
    const text = JSON.stringify(value);
    return text ?? String(value);
  } catch {
    return String(value);
  }
}

/** 把已完成步骤的工具返回压缩成决策层可读的证据摘要。 */
export function buildEvidenceSummary(steps: Array<{ toolResults?: Array<{ output?: unknown }> }>): string {
  const parts: string[] = [];
  let length = 0;
  for (const step of steps) {
    for (const res of step.toolResults ?? []) {
      const text = safeStringify(res.output);
      if (!text) continue;
      const slice = text.slice(0, TOOL_OUTPUT_SLICE);
      parts.push(slice);
      length += slice.length;
      if (length >= EVIDENCE_SUMMARY_LIMIT) break;
    }
    if (length >= EVIDENCE_SUMMARY_LIMIT) break;
  }
  const summary = parts.join('\n').slice(0, EVIDENCE_SUMMARY_LIMIT);
  return summary.length > 0 ? summary : '暂无工具证据。';
}
