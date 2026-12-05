import { describe, expect, it } from 'vitest';
import {
  dsmlToolCallMiddleware,
  extractDsmlToolCalls,
  pendingPrefixLength,
} from './dsml-middleware.js';

const M = '<\uff5c\uff5cDSML\uff5c\uff5c';

const singleBlock = `${M}tool_calls>\n${M}invoke name="get_weather">\n${M}parameter name="city" string="true">Beijing</${M}parameter>\n</${M}invoke>\n</${M}tool_calls>`;

describe('dsml middleware', () => {
  it('extracts a single tool call and strips the block from text', () => {
    const { text, toolCalls } = extractDsmlToolCalls(`好的。${singleBlock}稍等。`);
    expect(toolCalls).toHaveLength(1);
    expect(toolCalls[0].toolName).toBe('get_weather');
    expect(toolCalls[0].input).toEqual({ city: 'Beijing' });
    expect(text).not.toContain('DSML');
    expect(text).toContain('好的。');
  });

  it('extracts multiple tool calls from one block', () => {
    const two = `${M}tool_calls>
${M}invoke name="get_weather">
${M}parameter name="city" string="true">Beijing</${M}parameter>
</${M}invoke>
${M}invoke name="search_news">
${M}parameter name="q" string="true">汇率</${M}parameter>
</${M}invoke>
</${M}tool_calls>`;
    const { toolCalls } = extractDsmlToolCalls(two);
    expect(toolCalls.map((c) => c.toolName)).toEqual(['get_weather', 'search_news']);
  });

  it('parses string="false" parameters as JSON', () => {
    const block = `${M}invoke name="compute">
${M}parameter name="top_k" string="false">5</${M}parameter>
</${M}invoke>`;
    const { toolCalls } = extractDsmlToolCalls(block);
    expect(toolCalls[0].input).toEqual({ top_k: 5 });
  });

  it('reports pending prefix for a partially arrived marker', () => {
    expect(pendingPrefixLength('hello<')).toBe(1);
    expect(pendingPrefixLength(`hello${M.slice(0, 4)}`)).toBe(4);
    expect(pendingPrefixLength('hello world')).toBe(0);
    // 完整标记不应被当作前缀暂存（它会被块解析逻辑消费）。
    expect(pendingPrefixLength(M)).toBe(M.length);
  });

  it('does not swallow ordinary text ending with "<"', () => {
    const { text, toolCalls } = extractDsmlToolCalls('a < b and c > d');
    expect(toolCalls).toHaveLength(0);
    expect(text).toBe('a < b and c > d');
  });

  it('wrapGenerate converts text DSML into tool-call content parts', async () => {
    // 夹具只需覆盖中间件读取的字段（content / finishReason），
    // 完整 provider 类型（usage 的嵌套结构等）由 SDK 自身保证，这里不做复制。
    const fixture = {
      content: [{ type: 'text' as const, text: `我先查一下。${singleBlock}` }],
      finishReason: { unified: 'stop' as const, raw: 'stop' },
      usage: { inputTokens: 10, outputTokens: 5, totalTokens: 15 },
      warnings: [],
    };
    const result = await dsmlToolCallMiddleware.wrapGenerate?.({
      doGenerate: async () => fixture as never,
      doStream: async () => {
        throw new Error('not used');
      },
      params: {} as never,
      model: {} as never,
    });
    expect(result?.content.some((p) => p.type === 'tool-call')).toBe(true);
    expect(result?.finishReason.unified).toBe('tool-calls');
  });
});
