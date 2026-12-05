import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * 内网网关 Function Calling 闭环冒烟。
 *
 * 四个必过用例（对应 docs/architecture/fix.md 暗坑 2）：
 *   1. 单工具触发；
 *   2. 两个不同工具并行；
 *   3. 流式工具调用；
 *   4. Turn1 触发工具 → Turn2 回传 role:"tool" + tool_call_id 继续推理。
 *
 * 网关真实行为差异（本仓实测）：
 *   - 原生 tool_calls 可用；
 *   - 「同一工具并行多次」会被网关拒绝（invalid_request_error），因此用例 2 用两个不同工具；
 *   - 网关会在多模型间路由，因此只断言「出现 tool_calls」，不断言具体模型。
 *
 * 任一用例失败即 exit 1；不写入任何业务数据。
 */

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function loadEnv() {
  const envFile = path.join(ROOT, '.env');
  if (!fs.existsSync(envFile)) return;
  for (const raw of fs.readFileSync(envFile, 'utf8').split('\n')) {
    const line = raw.replace(/\r$/, '');
    const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2].trim();
  }
}

loadEnv();

const BASE = (process.env.DEEPSEEK_BASE_URL || '').replace(/\/$/, '');
const KEY = process.env.DEEPSEEK_API_KEY || '';
const MODEL = process.env.DEEPSEEK_MODEL || 'deepseek-chat';

if (!BASE || !KEY) {
  console.error('缺少 DEEPSEEK_BASE_URL / DEEPSEEK_API_KEY，无法做网关冒烟。');
  process.exit(2);
}

const WEATHER_TOOL = {
  type: 'function',
  function: {
    name: 'get_weather',
    description: '查询指定城市天气',
    parameters: {
      type: 'object',
      properties: { city: { type: 'string' } },
      required: ['city'],
    },
  },
};

const NEWS_TOOL = {
  type: 'function',
  function: {
    name: 'search_news',
    description: '搜索指定关键词的新闻',
    parameters: {
      type: 'object',
      properties: { q: { type: 'string' } },
      required: ['q'],
    },
  },
};

function hasDsmlLeak(text) {
  return typeof text === 'string' && (text.includes('DSML') || text.includes('<｜'));
}

async function post(body, stream = false) {
  const res = await fetch(`${BASE}/chat/completions`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(90_000),
  });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`HTTP ${res.status}: ${text.slice(0, 300)}`);
  }
  if (!stream) return res.json();

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  const chunks = [];
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split('\n');
    buffer = lines.pop() ?? '';
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed.startsWith('data:')) continue;
      const payload = trimmed.slice(5).trim();
      if (payload === '[DONE]') continue;
      try {
        chunks.push(JSON.parse(payload));
      } catch {
        /* 忽略无法解析的心跳行 */
      }
    }
  }
  return chunks;
}

function collectToolCalls(message) {
  return Array.isArray(message?.tool_calls) ? message.tool_calls : [];
}

const results = [];

function record(name, ok, detail) {
  results.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
}

// 用例 1：单工具触发
async function caseSingleTool() {
  const data = await post({
    model: MODEL,
    stream: false,
    messages: [{ role: 'user', content: '北京今天天气如何？必须调用工具。' }],
    tools: [WEATHER_TOOL],
    tool_choice: 'auto',
  });
  const msg = data?.choices?.[0]?.message ?? {};
  const calls = collectToolCalls(msg);
  const ok = calls.length >= 1 && calls[0]?.function?.name === 'get_weather';
  record('single-tool', ok, `tool_calls=${calls.length}`);
  return { ok, message: msg, calls };
}

// 用例 2：两个不同工具并行
async function caseParallelTools() {
  const data = await post({
    model: MODEL,
    stream: false,
    messages: [{ role: 'user', content: '查询北京天气，同时搜索北京相关新闻。两个工具都要用。' }],
    tools: [WEATHER_TOOL, NEWS_TOOL],
  });
  const msg = data?.choices?.[0]?.message ?? {};
  const calls = collectToolCalls(msg);
  const names = new Set(calls.map((c) => c?.function?.name));
  const ok = names.has('get_weather') && names.has('search_news');
  record('parallel-tools', ok, `names=${[...names].join(',') || 'none'}`);
  return { ok, message: msg, calls };
}

// 用例 3：流式工具调用
async function caseStreamingTool() {
  const chunks = await post(
    {
      model: MODEL,
      stream: true,
      messages: [{ role: 'user', content: '北京天气如何？必须调用工具。' }],
      tools: [WEATHER_TOOL],
    },
    true,
  );
  let sawToolCall = false;
  let leaked = '';
  for (const chunk of chunks) {
    const delta = chunk?.choices?.[0]?.delta ?? {};
    if (Array.isArray(delta.tool_calls) && delta.tool_calls.length > 0) sawToolCall = true;
    if (typeof delta.content === 'string') leaked += delta.content;
  }
  const ok = sawToolCall && !hasDsmlLeak(leaked);
  record('streaming-tool', ok, `saw_tool_call=${sawToolCall} dsml_leak=${hasDsmlLeak(leaked)}`);
  return { ok };
}

// 用例 4：Turn1 触发工具 → Turn2 回传结果继续推理
async function caseToolRoundTrip() {
  const first = await post({
    model: MODEL,
    stream: false,
    messages: [{ role: 'user', content: '北京天气如何？必须调用工具。' }],
    tools: [WEATHER_TOOL],
  });
  const firstMsg = first?.choices?.[0]?.message ?? {};
  const calls = collectToolCalls(firstMsg);
  if (calls.length === 0) {
    record('tool-round-trip', false, 'Turn1 未触发工具');
    return { ok: false };
  }
  const call = calls[0];
  const second = await post({
    model: MODEL,
    stream: false,
    messages: [
      { role: 'user', content: '北京天气如何？必须调用工具。' },
      {
        role: 'assistant',
        content: firstMsg.content ?? '',
        tool_calls: calls,
      },
      {
        role: 'tool',
        tool_call_id: call.id,
        content: JSON.stringify({ city: 'Beijing', temp_c: 12, condition: 'sunny' }),
      },
    ],
    tools: [WEATHER_TOOL],
  });
  const text = second?.choices?.[0]?.message?.content ?? '';
  const ok = typeof text === 'string' && text.trim().length > 0 && !hasDsmlLeak(text);
  record('tool-round-trip', ok, `turn2_chars=${text.length}`);
  return { ok };
}

async function main() {
  console.log(`网关：${BASE}  模型：${MODEL}`);
  const runners = [caseSingleTool, caseParallelTools, caseStreamingTool, caseToolRoundTrip];
  for (const run of runners) {
    try {
      await run();
    } catch (err) {
      record(run.name, false, err instanceof Error ? err.message : String(err));
    }
  }

  const failed = results.filter((r) => !r.ok);
  console.log(`\n汇总：${results.length - failed.length}/${results.length} 通过`);
  console.log(JSON.stringify({ gateway: BASE, model: MODEL, results }, null, 2));
  if (failed.length > 0) process.exit(1);
}

await main();
