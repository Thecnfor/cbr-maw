import type { AppRouter } from '@cbr-maw/core/rpc';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import type { RouterClient } from '@orpc/server';
import { z } from 'zod';
import { type CbrConnection, connectCbr } from './client.js';
import { listTraces, readTrace } from './trace-reader.js';

function jsonContent(data: unknown) {
  return {
    content: [{ type: 'text' as const, text: JSON.stringify(data, null, 2) }],
  };
}

async function ensureSessionId(client: RouterClient<AppRouter>): Promise<string> {
  const sessions = await client.agent.sessionsList();
  if (sessions.length > 0 && sessions[0]?.id) return sessions[0].id;
  const created = await client.agent.sessionsCreate({ title: 'CLI / MCP 会话' });
  return created.id;
}

/** 创建暴露 CBR-MAW 核心能力与活桌面联动的 MCP Server（9 个高内聚工具 + URI Resources）。 */
export function createCbrMcpServer(conn: CbrConnection): McpServer {
  const server = new McpServer({
    name: 'cbr-maw',
    version: '1.0.0',
  });
  const { client } = conn;

  server.registerTool(
    'cbr_status',
    {
      description:
        '读取 CBR-MAW 运行模式（live-desktop / headless）、内核就绪状态、脱敏环境变量诊断与 UDS 连接信息。',
      inputSchema: {},
    },
    async () => {
      const [init, envDiag] = await Promise.all([client.system.initStatus(), client.system.envDiagnostics()]);
      return jsonContent({
        mode: conn.mode,
        dataHome: conn.dataHome,
        socketPath: conn.socketPath,
        init,
        envDiag,
      });
    },
  );

  server.registerTool(
    'cbr_situation',
    {
      description: '读取指定时点（asOf）的金融市场危机态势快照与 6 维度 CFSI 指标。',
      inputSchema: { asOf: z.string().optional().describe('ISO 日期或时间戳，例如 2024-08-05') },
    },
    async ({ asOf }) => jsonContent(await client.situation.overview(asOf ? { asOf } : undefined)),
  );

  server.registerTool(
    'cbr_find',
    {
      description: '在本地知识库、PIT 时点记忆、序列目录、黑板、Wiki 中执行混合检索。',
      inputSchema: {
        query: z.string().min(1),
        asOf: z.string().optional(),
        sources: z
          .array(z.enum(['session', 'memory', 'kb', 'wiki', 'skills', 'blackboard', 'situation', 'series']))
          .optional(),
        limit: z.number().int().min(1).max(50).optional(),
        pitStrict: z.boolean().optional(),
      },
    },
    async ({ query, asOf, sources, limit, pitStrict }) =>
      jsonContent(
        await client.knowledge.recall({
          query,
          as_of: asOf,
          sources,
          limit,
          pit_strict: pitStrict,
        }),
      ),
  );

  server.registerTool(
    'cbr_read',
    {
      description:
        '按统一 ACI URI 读取实体（series://<id>、ev://<id>、kb://<chunk>、mem://<id>、run://<id>、bb://<id>、wiki://<id>、view://current）。',
      inputSchema: {
        uri: z.string().min(1),
        offset: z.number().int().nonnegative().optional(),
        limit: z.number().int().min(1).max(200).optional(),
      },
    },
    async ({ uri, offset, limit }) => {
      if (uri === 'view://current') {
        const uiState = await client.system.uiStateGet();
        return jsonContent({ mode: conn.mode, uri, uiState });
      }
      const session_id = await ensureSessionId(client);
      const res = await client.knowledge.aciInvoke({
        verb: 'read',
        session_id,
        input: { uri, offset, limit },
      });
      return jsonContent(res);
    },
  );

  server.registerTool(
    'cbr_investigate',
    {
      description:
        '查看已有研判（传 runId）、列举近期研判（都不传），或在无头/桌面模式下触发一次 R0–R5 研判。',
      inputSchema: {
        runId: z.string().optional().describe('查询指定 run_id 的完整决策卡'),
        run: z.boolean().optional().describe('设为 true 时启动新一次研判'),
        asOf: z.string().optional(),
        mode: z.enum(['collaborative', 'independent', 'single']).optional(),
        campaignId: z.string().optional(),
      },
    },
    async ({ runId, run, asOf, mode, campaignId }) => {
      if (runId) {
        return jsonContent(await client.investigations.get({ id: runId }));
      }
      if (!run) {
        return jsonContent(await client.investigations.list());
      }
      const iter = await client.investigations.run({
        asOf: asOf ?? new Date().toISOString().slice(0, 10),
        mode: mode ?? 'collaborative',
        campaignId,
        weak_evidence: false,
      });
      let card: unknown = null;
      const stages: string[] = [];
      let error: unknown = null;
      for await (const pkt of iter) {
        if (pkt.event === 'run_event') {
          const ev = pkt.data as { stage?: string };
          if (ev?.stage) stages.push(ev.stage);
        } else if (pkt.event === 'decision_card') {
          card = pkt.data;
        } else if (pkt.event === 'error') {
          error = pkt.data;
        }
      }
      return jsonContent({ stages, card, error });
    },
  );

  server.registerTool(
    'cbr_ui_state',
    {
      description:
        '读取活着的桌面窗口当前视图上下文（view://current：空间、标题、时点、当前卡片 ID 与选中资源）。',
      inputSchema: {},
    },
    async () => jsonContent({ mode: conn.mode, state: await client.system.uiStateGet() }),
  );

  server.registerTool(
    'cbr_ui_control',
    {
      description:
        '当桌面端在线时，联动控制窗口视图（切换空间、设定时点、开关欢迎页/AI 停靠栏、聚焦某个研判卡片或证据）。受 CBR_AGENT_UI_BRIDGE=1 约束。',
      inputSchema: {
        action: z.enum([
          'navigate',
          'set_as_of',
          'open_welcome',
          'toggle_ai_dock',
          'inspect_run',
          'inspect_evidence',
          'focus_session',
        ]),
        space: z
          .enum([
            'ai',
            'situation',
            'investigation',
            'experiments',
            'library',
            'brainstorm',
            'doctor',
            'settings',
          ])
          .optional(),
        asOf: z.string().optional(),
        runId: z.string().optional(),
        evidenceId: z.string().optional(),
        sessionId: z.string().optional(),
        open: z.boolean().optional(),
      },
    },
    async (input) => jsonContent(await client.system.uiCommand(input)),
  );

  server.registerTool(
    'cbr_inbox_list',
    {
      description: '查看共享黑板/Wiki/Skill 候选提案箱（受状态与目标域筛选）。',
      inputSchema: {
        status: z.enum(['candidate', 'promoted', 'conflict_kept', 'rejected']).optional(),
        target: z.enum(['blackboard', 'wiki', 'skill']).optional(),
      },
    },
    async (input) => jsonContent(await client.collab.inboxList(input)),
  );

  server.registerTool(
    'cbr_inbox_submit',
    {
      description: '向本地提案箱提交一条 candidate 知识/黑板提案（L2 HITL 门卫：只入待审队列，不自动晋升）。',
      inputSchema: {
        target: z.enum(['blackboard', 'wiki', 'skill']),
        kind: z.string().min(1),
        content: z.string().min(1),
        evidenceUris: z.array(z.string()).default([]),
        maxSourceAsOf: z.string().optional(),
      },
    },
    async ({ target, kind, content, evidenceUris, maxSourceAsOf }) => {
      const session_id = await ensureSessionId(client);
      const res = await client.knowledge.aciInvoke({
        verb: 'propose',
        session_id,
        input: {
          target,
          kind,
          content,
          evidence_uris: evidenceUris,
          max_source_as_of: maxSourceAsOf ?? new Date().toISOString(),
        },
      });
      return jsonContent(res);
    },
  );

  server.registerTool(
    'cbr_chat',
    {
      description: '在 AI 工作台发起一轮对话，返回 sessionId、runId、步骤数、工具调用与完整回答。',
      inputSchema: {
        question: z.string().min(1),
        sessionId: z.string().optional(),
        asOf: z.string().optional(),
        pitStrict: z.boolean().optional(),
        reasoningEffort: z.enum(['low', 'medium', 'high']).optional(),
        focusUi: z.boolean().optional(),
      },
    },
    async ({ question, sessionId, asOf, pitStrict, reasoningEffort, focusUi }) => {
      let sid = sessionId;
      if (!sid) {
        sid = (await client.agent.sessionsCreate({ title: question.slice(0, 28) || 'MCP 对话' })).id;
      }
      if (asOf || pitStrict !== undefined) {
        await client.agent.researchUnitUpdate({
          id: sid,
          ...(asOf ? { as_of: asOf } : {}),
          ...(pitStrict !== undefined ? { pit_strict: pitStrict } : {}),
        });
      }
      if (focusUi && conn.mode === 'live-desktop') {
        await client.system.uiCommand({ action: 'focus_session', sessionId: sid }).catch(() => undefined);
      }
      const iter = await client.agent.chat({ sessionId: sid, question, asOf, reasoningEffort });
      let runId = '';
      let text = '';
      let steps = 0;
      let error: string | null = null;
      let usage: unknown = null;
      const tools: Array<{ name: string; status: string; summary?: string }> = [];
      for await (const pkt of iter) {
        if (pkt.event === 'session') runId = String((pkt.data as { run_id?: string })?.run_id ?? '');
        else if (pkt.event === 'step_start') steps += 1;
        else if (pkt.event === 'text_delta') text += String((pkt.data as { delta?: string })?.delta ?? '');
        else if (pkt.event === 'tool') {
          const t = pkt.data as { name: string; status: string; summary?: string };
          if (t.status !== 'running') tools.push({ name: t.name, status: t.status, summary: t.summary });
        } else if (pkt.event === 'done') {
          usage = (pkt.data as { message?: { usage?: unknown } })?.message?.usage ?? null;
        } else if (pkt.event === 'error') {
          error = String((pkt.data as { message?: string })?.message ?? '对话失败');
        }
      }
      return jsonContent({ mode: conn.mode, sessionId: sid, runId, steps, tools, text, usage, error });
    },
  );

  server.registerTool(
    'cbr_trace',
    {
      description: '列出或读取 OTel 思维链（.trace.jsonl）、决策卡（run_*.json）与轨迹日志。',
      inputSchema: {
        target: z.string().optional().describe('传入 trace ID 或文件路径则读取详情；省略则列出近期 trace'),
        limit: z.number().int().min(1).max(100).optional(),
        expandBlobs: z.boolean().optional(),
      },
    },
    async ({ target, limit, expandBlobs }) => {
      if (!target) {
        return jsonContent(listTraces(conn.dataHome, limit ?? 30));
      }
      return jsonContent(readTrace(conn.dataHome, target, { expandBlobs: Boolean(expandBlobs) }));
    },
  );

  server.registerResource('view-current', 'view://current', { mimeType: 'application/json' }, async () => {
    const state = await client.system.uiStateGet();
    return {
      contents: [{ uri: 'view://current', text: JSON.stringify({ mode: conn.mode, state }, null, 2) }],
    };
  });

  server.registerResource('env-diagnostics', 'cbr://env', { mimeType: 'application/json' }, async () => {
    const diag = await client.system.envDiagnostics();
    return {
      contents: [{ uri: 'cbr://env', text: JSON.stringify(diag, null, 2) }],
    };
  });

  server.registerResource('campaigns-list', 'cbr://campaigns', { mimeType: 'application/json' }, async () => {
    const list = await client.campaigns.list();
    return {
      contents: [{ uri: 'cbr://campaigns', text: JSON.stringify(list, null, 2) }],
    };
  });

  return server;
}

export async function runMcpStdioServer(opts: { dataHome?: string; headless?: boolean } = {}): Promise<void> {
  const conn = await connectCbr({ dataHome: opts.dataHome, forceHeadless: opts.headless });
  const server = createCbrMcpServer(conn);
  const transport = new StdioServerTransport();
  await server.connect(transport);
  const cleanup = async () => {
    await server.close();
    await conn.close();
    process.exit(0);
  };
  process.once('SIGINT', () => void cleanup());
  process.once('SIGTERM', () => void cleanup());
}
