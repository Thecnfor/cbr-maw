import { getCbrEnv } from '@cbr-maw/core';
import { Command } from 'commander';
import { type CbrConnection, connectCbr } from './client.js';
import { runMcpStdioServer } from './mcp.js';
import { listTraces, readTrace } from './trace-reader.js';

interface GlobalOpts {
  dataHome?: string;
  asOf?: string;
  headless?: boolean;
  json?: boolean;
}

function printOut(data: unknown, asJson: boolean) {
  console.log(asJson ? JSON.stringify(data) : JSON.stringify(data, null, 2));
}

async function withConn<T>(opts: GlobalOpts, fn: (conn: CbrConnection) => Promise<T>): Promise<T> {
  const conn = await connectCbr({ dataHome: opts.dataHome, forceHeadless: Boolean(opts.headless) });
  try {
    return await fn(conn);
  } finally {
    await conn.close();
  }
}

export async function runCli(argv: string[]): Promise<void> {
  const program = new Command();
  program
    .name('cbr')
    .description('CBR-MAW CLI & MCP 入口')
    .option('--data-home <path>', '显式指定数据目录（默认读取 CBR_DATA_HOME 或 ~/.cbr）')
    .option('--as-of <iso>', '指定历史时点（例如 2024-08-05）')
    .option('--headless', '强制直连 CoreRuntime，不尝试连入活着的桌面端', false)
    .option('--json', '以紧凑 JSON 输出（便于脚本/Agent 解析）', false);

  const g = (): GlobalOpts => program.opts<GlobalOpts>();

  const handleStatus = async () => {
    const opts = g();
    await withConn(opts, async (conn) => {
      const [init, diag] = await Promise.all([
        conn.client.system.initStatus(),
        conn.client.system.diagnostics(),
      ]);
      printOut(
        { mode: conn.mode, dataHome: conn.dataHome, socketPath: conn.socketPath, init, diag },
        Boolean(opts.json),
      );
    });
  };

  program.command('status').description('检查内核、采集器、密钥与桌面 UDS 连接状态').action(handleStatus);
  program.command('doctor').description('同 status').action(handleStatus);

  program
    .command('env')
    .description('打印脱敏后的环境变量清单与当前生效开关')
    .action(async () => {
      const opts = g();
      await withConn(opts, async (conn) => {
        const envDiag = await conn.client.system.envDiagnostics();
        printOut({ mode: conn.mode, dataHome: conn.dataHome, envDiag }, Boolean(opts.json));
      });
    });

  program
    .command('situation')
    .description('获取金融市场危机态势快照与 CFSI 指标')
    .action(async () => {
      const opts = g();
      await withConn(opts, async (conn) => {
        printOut(
          await conn.client.situation.overview(opts.asOf ? { asOf: opts.asOf } : undefined),
          Boolean(opts.json),
        );
      });
    });

  program
    .command('find <query...>')
    .description('检索 KB / 记忆 / 序列目录')
    .action(async (queryParts: string[]) => {
      const opts = g();
      const query = queryParts.join(' ').trim();
      await withConn(opts, async (conn) => {
        printOut(await conn.client.knowledge.recall({ query, as_of: opts.asOf }), Boolean(opts.json));
      });
    });

  program
    .command('read <uri>')
    .description('读取 ACI URI（series://, ev://, kb://, web://snap/, run://, view://current）')
    .action(async (uri: string) => {
      const opts = g();
      await withConn(opts, async (conn) => {
        if (uri === 'view://current') {
          printOut(
            { mode: conn.mode, uri, state: await conn.client.system.uiStateGet() },
            Boolean(opts.json),
          );
          return;
        }
        const sessions = await conn.client.agent.sessionsList();
        const sessionId =
          sessions[0]?.id ?? (await conn.client.agent.sessionsCreate({ title: 'CLI 会话' })).id;
        printOut(
          await conn.client.knowledge.aciInvoke({ verb: 'read', session_id: sessionId, input: { uri } }),
          Boolean(opts.json),
        );
      });
    });

  program
    .command('fetch <url>')
    .description('受控抓取外部网页并编译结构化文档快照')
    .option('--mode <mode>', '抓取模式 (auto|static|browser)', 'auto')
    .action(async (url: string, cmdOpts: { mode: 'auto' | 'static' | 'browser' }) => {
      const opts = g();
      await withConn(opts, async (conn) => {
        printOut(
          await conn.client.knowledge.fetchUrl({ url, mode: cmdOpts.mode, asOf: opts.asOf }),
          Boolean(opts.json),
        );
      });
    });

  program
    .command('docs')
    .description('列出已入库文档摘要')
    .action(async () => {
      const opts = g();
      await withConn(opts, async (conn) => {
        printOut(await conn.client.knowledge.documents({ asOf: opts.asOf, limit: 50 }), Boolean(opts.json));
      });
    });

  program
    .command('chat <question...>')
    .description('在 AI 工作台发起一轮对话并流式输出思维链/工具/回答')
    .option('--session <id>', '复用已有会话 ID')
    .option('--pit-strict', '锁定为严格 PIT 模式', false)
    .option('--effort <level>', '思考强度 (low|medium|high)')
    .option('--focus-ui', '若桌面端在线，切换界面到该会话', false)
    .action(
      async (
        questionParts: string[],
        cmdOpts: {
          session?: string;
          pitStrict?: boolean;
          effort?: 'low' | 'medium' | 'high';
          focusUi?: boolean;
        },
      ) => {
        const opts = g();
        const question = questionParts.join(' ').trim();
        await withConn(opts, async (conn) => {
          let sessionId = cmdOpts.session;
          if (!sessionId) {
            const created = await conn.client.agent.sessionsCreate({
              title: question.slice(0, 28) || 'CLI 对话',
            });
            sessionId = created.id;
          }
          if (opts.asOf || cmdOpts.pitStrict) {
            await conn.client.agent.researchUnitUpdate({
              id: sessionId,
              ...(opts.asOf ? { as_of: opts.asOf } : {}),
              ...(cmdOpts.pitStrict ? { pit_strict: true } : {}),
            });
          }
          if (cmdOpts.focusUi && conn.mode === 'live-desktop') {
            await conn.client.system.uiCommand({ action: 'focus_session', sessionId }).catch(() => undefined);
          }
          const iter = await conn.client.agent.chat({
            sessionId,
            question,
            asOf: opts.asOf,
            reasoningEffort: cmdOpts.effort,
          });
          let runId = '';
          let text = '';
          let reasoning = '';
          let steps = 0;
          let error: string | null = null;
          let usage: unknown = null;
          const tools: Array<{ name: string; status: string; summary?: string }> = [];
          for await (const pkt of iter) {
            if (pkt.event === 'session') {
              runId = String((pkt.data as { run_id?: string })?.run_id ?? '');
            } else if (pkt.event === 'step_start') {
              steps += 1;
            } else if (pkt.event === 'reasoning_delta') {
              const d = String((pkt.data as { delta?: string })?.delta ?? '');
              reasoning += d;
              if (!opts.json) process.stdout.write(d);
            } else if (pkt.event === 'text_delta') {
              const d = String((pkt.data as { delta?: string })?.delta ?? '');
              text += d;
              if (!opts.json) process.stdout.write(d);
            } else if (pkt.event === 'tool') {
              const t = pkt.data as { name: string; status: string; summary?: string };
              if (t.status !== 'running') {
                tools.push({ name: t.name, status: t.status, summary: t.summary });
                if (!opts.json) console.log(`\n[tool:${t.name}:${t.status}] ${t.summary ?? ''}`);
              }
            } else if (pkt.event === 'done') {
              const msg = (pkt.data as { message?: { usage?: unknown } })?.message;
              usage = msg?.usage ?? null;
            } else if (pkt.event === 'error') {
              error = String((pkt.data as { message?: string })?.message ?? '对话失败');
            }
          }
          if (!opts.json) {
            console.log('');
            return;
          }
          printOut({ mode: conn.mode, sessionId, runId, steps, reasoning, tools, text, usage, error }, true);
        });
      },
    );

  const sessionCmd = program.command('session').description('管理研究单元会话');
  sessionCmd.command('list').action(async () => {
    const opts = g();
    await withConn(opts, async (conn) =>
      printOut(await conn.client.agent.sessionsList(), Boolean(opts.json)),
    );
  });
  sessionCmd.command('create [title]').action(async (title?: string) => {
    const opts = g();
    await withConn(opts, async (conn) =>
      printOut(await conn.client.agent.sessionsCreate({ title }), Boolean(opts.json)),
    );
  });
  sessionCmd.command('get <id>').action(async (id: string) => {
    const opts = g();
    await withConn(opts, async (conn) =>
      printOut(await conn.client.agent.sessionsGet({ id }), Boolean(opts.json)),
    );
  });
  sessionCmd
    .command('update <id>')
    .option('--as-of <iso>', '设定时点')
    .option('--pit-strict <bool>', '设定 pit_strict (true|false)')
    .option('--recall-scope <scope>', '设定 recall_scope (session|domain|global)')
    .action(
      async (
        id: string,
        cmdOpts: { asOf?: string; pitStrict?: string; recallScope?: 'session' | 'domain' | 'global' },
      ) => {
        const opts = g();
        await withConn(opts, async (conn) => {
          printOut(
            await conn.client.agent.researchUnitUpdate({
              id,
              ...(cmdOpts.asOf ? { as_of: cmdOpts.asOf } : {}),
              ...(cmdOpts.pitStrict !== undefined ? { pit_strict: cmdOpts.pitStrict === 'true' } : {}),
              ...(cmdOpts.recallScope ? { recall_scope: cmdOpts.recallScope } : {}),
            }),
            Boolean(opts.json),
          );
        });
      },
    );

  const traceCmd = program.command('trace').description('查看 OTel 思维链与研判轨迹');
  traceCmd
    .command('list')
    .option('--limit <n>', '最多列出条数', '30')
    .action(async (cmdOpts: { limit: string }) => {
      const opts = g();
      await withConn(opts, async (conn) => {
        printOut(listTraces(conn.dataHome, Number(cmdOpts.limit) || 30), Boolean(opts.json));
      });
    });
  traceCmd
    .command('show <target>')
    .option('--expand-blobs', '展开 blob://<sha256> 外置载荷', false)
    .action(async (target: string, cmdOpts: { expandBlobs?: boolean }) => {
      const opts = g();
      await withConn(opts, async (conn) => {
        printOut(
          readTrace(conn.dataHome, target, { expandBlobs: Boolean(cmdOpts.expandBlobs) }),
          Boolean(opts.json),
        );
      });
    });

  program
    .command('investigate [runId]')
    .description('查看/列举研判，或加 --run 发起一次研判')
    .option('--run', '启动新一次研判', false)
    .option('--mode <mode>', '协作模式 (collaborative|independent|single)', 'collaborative')
    .option('--campaign <id>', '指定危机档案 ID')
    .action(
      async (
        runId: string | undefined,
        cmdOpts: { run?: boolean; mode: 'collaborative' | 'independent' | 'single'; campaign?: string },
      ) => {
        const opts = g();
        await withConn(opts, async (conn) => {
          if (runId) {
            printOut(await conn.client.investigations.get({ id: runId }), Boolean(opts.json));
            return;
          }
          if (!cmdOpts.run) {
            printOut(await conn.client.investigations.list(), Boolean(opts.json));
            return;
          }
          const iter = await conn.client.investigations.run({
            asOf: opts.asOf ?? getCbrEnv().CBR_AS_OF ?? new Date().toISOString().slice(0, 10),
            mode: cmdOpts.mode,
            campaignId: cmdOpts.campaign,
            weak_evidence: false,
          });
          let card: unknown = null;
          const stages: string[] = [];
          for await (const pkt of iter) {
            if (pkt.event === 'run_event') {
              const ev = pkt.data as { stage?: string };
              if (ev?.stage) stages.push(ev.stage);
            } else if (pkt.event === 'decision_card') {
              card = pkt.data;
            } else if (pkt.event === 'error') {
              throw new Error(String((pkt.data as { message?: string })?.message ?? '研判失败'));
            }
          }
          printOut({ stages, card }, Boolean(opts.json));
        });
      },
    );

  const uiCmd = program.command('ui').description('桌面 UI 状态与联动控制');
  uiCmd.command('state').action(async () => {
    const opts = g();
    await withConn(opts, async (conn) =>
      printOut({ mode: conn.mode, state: await conn.client.system.uiStateGet() }, Boolean(opts.json)),
    );
  });
  uiCmd.command('navigate <space>').action(async (space: string) => {
    const opts = g();
    await withConn(opts, async (conn) =>
      printOut(await conn.client.system.uiCommand({ action: 'navigate', space }), Boolean(opts.json)),
    );
  });
  uiCmd.command('welcome <state>').action(async (state: string) => {
    const opts = g();
    await withConn(opts, async (conn) =>
      printOut(
        await conn.client.system.uiCommand({ action: 'open_welcome', open: state !== 'close' }),
        Boolean(opts.json),
      ),
    );
  });
  uiCmd.command('dock <state>').action(async (state: string) => {
    const opts = g();
    await withConn(opts, async (conn) =>
      printOut(
        await conn.client.system.uiCommand({ action: 'toggle_ai_dock', open: state !== 'close' }),
        Boolean(opts.json),
      ),
    );
  });
  uiCmd.command('inspect-run <runId>').action(async (runId: string) => {
    const opts = g();
    await withConn(opts, async (conn) =>
      printOut(await conn.client.system.uiCommand({ action: 'inspect_run', runId }), Boolean(opts.json)),
    );
  });
  uiCmd.command('focus-session <sessionId>').action(async (sessionId: string) => {
    const opts = g();
    await withConn(opts, async (conn) =>
      printOut(
        await conn.client.system.uiCommand({ action: 'focus_session', sessionId }),
        Boolean(opts.json),
      ),
    );
  });

  const inboxCmd = program.command('inbox').description('管理候选提案箱');
  inboxCmd.command('list').action(async () => {
    const opts = g();
    await withConn(opts, async (conn) => printOut(await conn.client.collab.inboxList(), Boolean(opts.json)));
  });
  inboxCmd.command('approve <id>').action(async (id: string) => {
    const opts = g();
    await withConn(opts, async (conn) =>
      printOut(
        await conn.client.collab.inboxAction({ action: 'approve', ids: [id], actor: 'cli-operator' }),
        Boolean(opts.json),
      ),
    );
  });
  inboxCmd.command('reject <id>').action(async (id: string) => {
    const opts = g();
    await withConn(opts, async (conn) =>
      printOut(
        await conn.client.collab.inboxAction({ action: 'reject', ids: [id], actor: 'cli-operator' }),
        Boolean(opts.json),
      ),
    );
  });

  program
    .command('mcp')
    .description('启动 stdio MCP Server（供 Antigravity / Claude Code 接入）')
    .action(async () => {
      const opts = g();
      await runMcpStdioServer({ dataHome: opts.dataHome, headless: Boolean(opts.headless) });
    });

  await program.parseAsync(['node', 'cbr', ...argv]);
}
