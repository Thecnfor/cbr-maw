import { parseArgs } from 'node:util';
import { getCbrEnv } from '@cbr-maw/core';
import { connectCbr } from './client.js';
import { runMcpStdioServer } from './mcp.js';

const HELP = `CBR-MAW CLI & MCP 入口

用法:
  cbr <command> [options]

命令:
  status | doctor             检查内核、采集器、密钥与桌面 UDS 连接状态
  env                         打印脱敏后的环境变量清单与当前生效开关
  situation                   获取金融市场危机态势快照与 CFSI 指标
  find <query>                检索 KB / 记忆 / 序列目录
  read <uri>                  读取 ACI URI（series://, ev://, kb://, web://snap/, run://, view://current）
  fetch <url>                 受控抓取外部网页并编译结构化文档快照
  docs                        列出已入库文档摘要
  investigate [runId]         查看/列举研判，或加 --run 发起一次研判
  ui state                    读取桌面当前画面上下文 (view://current)
  ui navigate <space>         联动切换桌面当前空间 (ai/situation/investigation/...)
  ui welcome <force|close>    联动打开或关闭欢迎向导
  ui dock <open|close>        联动展开或收起右侧 AI 停靠栏
  inbox list                  查看候选提案箱
  inbox approve|reject <id>   人工审批/驳回候选提案
  mcp                         启动 stdio MCP Server（供 Antigravity / Claude Code 接入）

全局参数:
  --data-home <path>          显式指定数据目录（默认读取 CBR_DATA_HOME 或 ~/.cbr）
  --as-of <iso>               指定历史时点（例如 2024-08-05）
  --headless                  强制直连 CoreRuntime，不尝试连入活着的桌面端
  --json                      以紧凑 JSON 输出（便于脚本/Agent 解析）
  -h, --help                  显示此帮助
`;

function printOut(data: unknown, asJson: boolean) {
  console.log(asJson ? JSON.stringify(data) : JSON.stringify(data, null, 2));
}

export async function runCli(argv: string[]): Promise<void> {
  const parsed = parseArgs({
    args: argv,
    allowPositionals: true,
    strict: false,
    options: {
      'data-home': { type: 'string' },
      'as-of': { type: 'string' },
      mode: { type: 'string' },
      campaign: { type: 'string' },
      run: { type: 'boolean', default: false },
      headless: { type: 'boolean', default: false },
      json: { type: 'boolean', default: false },
      help: { type: 'boolean', short: 'h', default: false },
    },
  });

  const pos = parsed.positionals;
  const cmd = pos[0];
  if (parsed.values.help || !cmd) {
    console.log(HELP);
    return;
  }

  const dataHome = typeof parsed.values['data-home'] === 'string' ? parsed.values['data-home'] : undefined;
  const asOf = typeof parsed.values['as-of'] === 'string' ? parsed.values['as-of'] : undefined;
  const headless = Boolean(parsed.values.headless);
  const asJson = Boolean(parsed.values.json);

  if (cmd === 'mcp') {
    await runMcpStdioServer({ dataHome, headless });
    return;
  }

  const conn = await connectCbr({ dataHome, forceHeadless: headless });
  try {
    const { client } = conn;
    if (cmd === 'status' || cmd === 'doctor') {
      const [init, diag] = await Promise.all([client.system.initStatus(), client.system.diagnostics()]);
      printOut({ mode: conn.mode, dataHome: conn.dataHome, socketPath: conn.socketPath, init, diag }, asJson);
      return;
    }

    if (cmd === 'env') {
      const envDiag = await client.system.envDiagnostics();
      printOut({ mode: conn.mode, dataHome: conn.dataHome, envDiag }, asJson);
      return;
    }

    if (cmd === 'situation') {
      const overview = await client.situation.overview(asOf ? { asOf } : undefined);
      printOut(overview, asJson);
      return;
    }

    if (cmd === 'find') {
      const query = pos.slice(1).join(' ').trim();
      if (!query) throw new Error('请提供检索关键词：cbr find <query>');
      const res = await client.knowledge.recall({ query, as_of: asOf });
      printOut(res, asJson);
      return;
    }

    if (cmd === 'fetch') {
      const url = pos[1];
      if (!url) throw new Error('请提供 URL：cbr fetch <url>');
      const fetchMode = (parsed.values.mode as 'auto' | 'static' | 'browser' | undefined) ?? 'auto';
      const res = await client.knowledge.fetchUrl({ url, mode: fetchMode, asOf });
      printOut(res, asJson);
      return;
    }

    if (cmd === 'docs') {
      const res = await client.knowledge.documents({ asOf, limit: 50 });
      printOut(res, asJson);
      return;
    }

    if (cmd === 'read') {
      const uri = pos[1];
      if (!uri) throw new Error('请提供 URI：cbr read <uri>');
      if (uri === 'view://current') {
        printOut({ mode: conn.mode, uri, state: await client.system.uiStateGet() }, asJson);
        return;
      }
      const sessions = await client.agent.sessionsList();
      const sessionId = sessions[0]?.id ?? (await client.agent.sessionsCreate({ title: 'CLI 会话' })).id;
      const res = await client.knowledge.aciInvoke({
        verb: 'read',
        session_id: sessionId,
        input: { uri },
      });
      printOut(res, asJson);
      return;
    }

    if (cmd === 'fetch') {
      const url = pos[1];
      if (!url) throw new Error('请提供 URL：cbr fetch <url>');
      const fetchMode = (parsed.values.mode as 'auto' | 'static' | 'browser' | undefined) ?? 'auto';
      const res = await client.knowledge.fetchUrl({ url, mode: fetchMode, asOf });
      printOut(res, asJson);
      return;
    }

    if (cmd === 'docs') {
      const res = await client.knowledge.documents({ asOf, limit: 50 });
      printOut(res, asJson);
      return;
    }

    if (cmd === 'investigate') {
      if (pos[1]) {
        printOut(await client.investigations.get({ id: pos[1] }), asJson);
        return;
      }
      if (!parsed.values.run) {
        printOut(await client.investigations.list(), asJson);
        return;
      }
      const modeVal =
        (parsed.values.mode as 'collaborative' | 'independent' | 'single' | undefined) ?? 'collaborative';
      const campaignId = typeof parsed.values.campaign === 'string' ? parsed.values.campaign : undefined;
      const iter = await client.investigations.run({
        asOf: asOf ?? getCbrEnv().CBR_AS_OF ?? new Date().toISOString().slice(0, 10),
        mode: modeVal,
        campaignId,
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
      printOut({ stages, card }, asJson);
      return;
    }

    if (cmd === 'ui') {
      const sub = pos[1];
      if (!sub || sub === 'state') {
        printOut({ mode: conn.mode, state: await client.system.uiStateGet() }, asJson);
        return;
      }
      if (sub === 'navigate' && pos[2]) {
        printOut(await client.system.uiCommand({ action: 'navigate', space: pos[2] }), asJson);
        return;
      }
      if (sub === 'welcome') {
        const open = pos[2] !== 'close';
        printOut(await client.system.uiCommand({ action: 'open_welcome', open }), asJson);
        return;
      }
      if (sub === 'dock') {
        const open = pos[2] !== 'close';
        printOut(await client.system.uiCommand({ action: 'toggle_ai_dock', open }), asJson);
        return;
      }
      if (sub === 'inspect-run' && pos[2]) {
        printOut(await client.system.uiCommand({ action: 'inspect_run', runId: pos[2] }), asJson);
        return;
      }
      throw new Error(`未知 ui 子命令：${sub}`);
    }

    if (cmd === 'inbox') {
      const sub = pos[1] ?? 'list';
      if (sub === 'list') {
        printOut(await client.collab.inboxList(), asJson);
        return;
      }
      if ((sub === 'approve' || sub === 'reject') && pos[2]) {
        printOut(
          await client.collab.inboxAction({
            action: sub,
            ids: [pos[2]],
            actor: 'cli-operator',
          }),
          asJson,
        );
        return;
      }
      throw new Error(`未知 inbox 子命令：${sub}`);
    }

    throw new Error(`未知命令：${cmd}；运行 cbr --help 查看用法`);
  } finally {
    await conn.close();
  }
}
