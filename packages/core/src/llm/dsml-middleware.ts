import type { LanguageModelMiddleware } from 'ai';

/**
 * DeepSeek 原生工具调用标记（DSML）解析中间件。
 *
 * 背景：部分内网兼容网关不解析模型输出的原生 DSML 标记，会把它当普通文本
 * 透传给客户端，导致前端出现 `<｜｜DSML｜｜...>` 残片。这里在 `wrapLanguageModel`
 * 中把这类文本块规整为标准 `tool-call`。
 *
 * 两个必须处理的真实暗坑（docs/architecture/fix.md #2）：
 * 1. 流式 chunk 会把标记劈成 `<｜DS` + `ML｜invoke...`，必须维护前缀状态机缓冲区，
 *    遇到疑似标记前缀先暂存，凑齐再判定，避免打字机流里闪现残缺标签；
 * 2. 标记内的参数是逐段到达的，必须先累积完整块再解析，不能按 chunk 解析。
 */

const MARK = '<\uff5c\uff5cDSML\uff5c\uff5c';
/** 标记的每一个真前缀（含 `<` 本身），用于流式暂存判断。 */
const MARK_PREFIXES = Array.from({ length: MARK.length }, (_, i) => MARK.slice(0, i + 1));

export interface DsmlToolCall {
  toolName: string;
  input: Record<string, unknown>;
}

export interface DsmlParseResult {
  /** 去掉 DSML 块后的可见文本。 */
  text: string;
  toolCalls: DsmlToolCall[];
}

/**
 * 判断文本尾部是否为「疑似标记前缀」，需要暂存等待后续 chunk。
 * 返回需要暂存的字符数（0 表示可以全部放行）。
 */
export function pendingPrefixLength(text: string): number {
  for (const prefix of MARK_PREFIXES) {
    if (text.endsWith(prefix)) return prefix.length;
  }
  return 0;
}

/** 解析一个完整的 DSML `invoke` 块，抽出工具名与参数。 */
function parseInvoke(block: string): DsmlToolCall | null {
  const nameMatch = block.match(/invoke\s+name="([^"]+)"/);
  if (!nameMatch) return null;
  const toolName = nameMatch[1];
  const input: Record<string, unknown> = {};

  const paramRe = new RegExp(`${escapeRe(MARK)}parameter\\s+name="([^"]+)"([^>]*)>([\\s\\S]*?)<\\/`, 'g');
  let m: RegExpExecArray | null = paramRe.exec(block);
  while (m) {
    const [, key, attrs, rawValue] = m;
    const value = rawValue.trim();
    // `string="false"` 表示按 JSON 解析；默认按字符串处理。
    const isString = !/string="false"/.test(attrs);
    if (isString) {
      input[key] = value;
    } else {
      try {
        input[key] = JSON.parse(value);
      } catch {
        input[key] = value;
      }
    }
    m = paramRe.exec(block);
  }
  return { toolName, input };
}

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * 从一段完整文本中抽取所有 DSML 工具调用，并返回清理后的可见文本。
 * 非流式路径与流式路径在「缓冲区已完整」时共用此函数。
 */
export function extractDsmlToolCalls(text: string): DsmlParseResult {
  const toolCalls: DsmlToolCall[] = [];
  const invokeRe = new RegExp(
    `${escapeRe(MARK)}invoke\\s+name="[^"]+"[\\s\\S]*?<\\/${escapeRe(MARK)}invoke>`,
    'g',
  );
  let m: RegExpExecArray | null = invokeRe.exec(text);
  while (m) {
    const call = parseInvoke(m[0]);
    if (call) toolCalls.push(call);
    m = invokeRe.exec(text);
  }
  const cleaned = text
    .replace(new RegExp(`${escapeRe(MARK)}tool_calls>[\\s\\S]*?<\\/${escapeRe(MARK)}tool_calls>`, 'g'), '')
    .replace(invokeRe, '')
    .trim();
  return { text: cleaned, toolCalls };
}

/** 生成一个稳定的工具调用 ID（同一段文本重复解析得到相同 ID）。 */
function stableToolCallId(seed: string, index: number): string {
  let h = 0;
  for (let i = 0; i < seed.length; i++) h = (h * 31 + seed.charCodeAt(i)) | 0;
  return `dsml_${(h >>> 0).toString(16)}_${index}`;
}

/**
 * 流式前缀状态机：把 text-delta 累积到缓冲区，遇到疑似标记前缀就暂存，
 * 凑齐完整块后解析成 tool-call 流事件。
 */
class DsmlStreamState {
  private buffer = '';
  private index = 0;

  /** 喂入一段 delta，返回本次可安全放行的文本。 */
  push(delta: string): string {
    this.buffer += delta;
    // 标记内的内容一律不放行，等块闭合。
    const markIdx = this.buffer.indexOf(MARK);
    if (markIdx >= 0) {
      const head = this.buffer.slice(0, markIdx);
      const tail = this.buffer.slice(markIdx);
      // 已闭合的 invoke 块可以在 drain 阶段整体解析；未闭合则保留。
      if (tail.includes(`</${MARK}invoke>`) || tail.includes(`</${MARK}tool_calls>`)) {
        this.buffer = tail;
        return head;
      }
      this.buffer = tail;
      return head;
    }
    const pending = pendingPrefixLength(this.buffer);
    if (pending > 0) {
      const head = this.buffer.slice(0, this.buffer.length - pending);
      this.buffer = this.buffer.slice(this.buffer.length - pending);
      return head;
    }
    const out = this.buffer;
    this.buffer = '';
    return out;
  }

  /** 流结束时把残留内容全部放行，并解析出所有工具调用。 */
  drain(): { text: string; toolCalls: DsmlToolCall[] } {
    const rest = this.buffer;
    this.buffer = '';
    return extractDsmlToolCalls(rest);
  }

  nextId(seed: string): string {
    return stableToolCallId(seed, this.index++);
  }
}

export const dsmlToolCallMiddleware: LanguageModelMiddleware = {
  specificationVersion: 'v4',

  async wrapGenerate({ doGenerate }) {
    const result = await doGenerate();
    const nextContent: typeof result.content = [];
    const seen: string[] = [];
    for (const part of result.content) {
      if (part.type === 'text') {
        const { text, toolCalls } = extractDsmlToolCalls(part.text);
        seen.push(part.text);
        if (text) nextContent.push({ ...part, text });
        toolCalls.forEach((call, i) => {
          nextContent.push({
            type: 'tool-call',
            toolCallId: stableToolCallId(seen.join('|'), i),
            toolName: call.toolName,
            input: JSON.stringify(call.input),
          });
        });
      } else {
        nextContent.push(part);
      }
    }
    const hasToolCall = nextContent.some((p) => p.type === 'tool-call');
    return {
      ...result,
      content: nextContent,
      finishReason: hasToolCall ? { ...result.finishReason, unified: 'tool-calls' } : result.finishReason,
    };
  },

  async wrapStream({ doStream }) {
    const result = await doStream();
    const state = new DsmlStreamState();
    const seed = `s${Date.now()}`;

    const stream = result.stream.pipeThrough(
      new TransformStream({
        transform(part, controller) {
          if (part.type !== 'text-delta') {
            controller.enqueue(part);
            return;
          }
          const safe = state.push(part.delta);
          if (safe) controller.enqueue({ ...part, delta: safe });
        },
        flush(controller) {
          const { text, toolCalls } = state.drain();
          if (text) {
            controller.enqueue({ type: 'text-delta', id: `dsml_tail_${seed}`, delta: text });
          }
          for (const call of toolCalls) {
            const id = state.nextId(seed);
            controller.enqueue({ type: 'tool-input-start', id, toolName: call.toolName });
            controller.enqueue({
              type: 'tool-input-delta',
              id,
              delta: JSON.stringify(call.input),
            });
            controller.enqueue({ type: 'tool-input-end', id });
            controller.enqueue({
              type: 'tool-call',
              toolCallId: id,
              toolName: call.toolName,
              input: JSON.stringify(call.input),
            });
          }
        },
      }),
    );

    return { ...result, stream };
  },
};
