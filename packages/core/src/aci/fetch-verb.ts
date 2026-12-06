import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { AciErr } from '@cbr-maw/contracts';
import { aciErr, aciOk } from './envelope.js';
import type { AciContext } from './gate.js';
import type { VerbDeps, VerbResult } from './verbs.js';

interface CrawlSidecarResult {
  status: 'ok' | 'not_modified' | 'need_render' | 'need_login';
  doc_id?: string;
  snap_id?: string;
  canonical_url?: string;
  final_url?: string;
  title?: string;
  publish_time?: string | null;
  available_at?: string;
  pit_grade?: 'strict' | 'derived' | 'unverified_publish_time';
  modality_origin?: 'digital_native' | 'hybrid_pdf' | 'ocr_derived' | 'transcript';
  summary_lead?: string;
  outline?: Array<{ section_id: string; heading: string; char_count: number }>;
  tables_meta?: Array<{
    table_id: string;
    caption: string;
    unit_hint: string | null;
    headers: string[];
    row_count: number;
    modality_origin: 'digital_native' | 'ocr_derived';
  }>;
  attachments?: Array<{ ref_id: string; url: string; anchor_text: string; mime_hint?: string }>;
  reason?: string;
}

function mapFetchSidecarError(err: unknown): AciErr {
  const e = err as { kind?: string; message?: string; retryable?: boolean };
  const msg = e?.message ?? String(err);
  switch (e?.kind) {
    case 'E_NOT_AUTHORIZED':
      return aciErr({
        kind: 'E_NEED_LOGIN',
        reason: msg,
        hint: '目标站点需要登录态，请调用 ask_human 触发隔离登录窗或改用公开源。',
      });
    case 'E_RATE_LIMITED':
      return aciErr({
        kind: 'E_RATE_LIMITED',
        reason: msg,
        hint: '目标站点限流，请延后重试或先检索已入库材料。',
        retryable: true,
      });
    case 'E_TIMEOUT':
      return aciErr({
        kind: 'E_TIMEOUT',
        reason: msg,
        hint: '抓取或渲染超时，请检查目标站点连通性或改用静态源。',
        retryable: true,
      });
    case 'E_PERMISSION_DENIED':
      return aciErr({
        kind: 'E_PERMISSION_DENIED',
        reason: msg,
        hint: '仅允许访问合规的公网 http/https URL，禁止访问内网或本地地址。',
      });
    case 'E_SOURCE_UNAVAILABLE':
      return aciErr({
        kind: 'E_NOT_FOUND',
        reason: msg,
        hint: '受反机器人门禁或来源分级限制已中止抓取，严禁绕过；请改查已入库材料或换公开备源。',
      });
    default:
      return aciErr({
        kind: 'E_DATA_MISSING',
        reason: msg,
        hint: '解析或预处理未通过门禁，建议核查原始格式或改用备源。',
      });
  }
}

async function upgradeToBrowserSandbox(
  deps: VerbDeps,
  url: string,
  captureXhr: boolean,
  reqId: string,
  sink: 'rust_uds' | 'spool_only',
): Promise<CrawlSidecarResult> {
  if (!deps.osint?.renderBundle) {
    throw aciErr({
      kind: 'E_NOT_FOUND',
      reason: '桌面端受控浏览器沙箱未就绪',
      hint: '请在桌面端运行，或先用 find 检索已入库材料。',
    });
  }
  const spoolDir = path.join(deps.dataHome ?? deps.workspaceDir, 'spool', `osint_${reqId}`);
  let cap =
    !captureXhr && deps.osint.sessionFetch
      ? await deps.osint.sessionFetch({
          request_id: reqId,
          url,
          timeout_ms: 20_000,
          spool_dir: spoolDir,
        })
      : await deps.osint.renderBundle({
          request_id: reqId,
          url,
          timeout_ms: 20_000,
          capture_xhr: captureXhr,
          spool_dir: spoolDir,
        });

  if (cap.status === 'ok' && !cap.raw_body_path) {
    cap = await deps.osint.renderBundle({
      request_id: `${reqId}_r`,
      url,
      timeout_ms: 20_000,
      capture_xhr: captureXhr,
      spool_dir: spoolDir,
    });
  }

  if (cap.status === 'need_login') {
    throw aciErr({
      kind: 'E_NEED_LOGIN',
      reason: cap.reason ?? '页面需要人工登录',
      hint: '调用 ask_human 申请打开隔离登录窗完成登录后再重试。',
    });
  }
  if (cap.status === 'restricted') {
    throw aciErr({
      kind: 'E_NOT_FOUND',
      reason: cap.reason ?? '命中反机器人挑战门禁，已按合规红线中止',
      hint: '严禁尝试绕过验证码；请改查已入库材料或换用公开备源。',
    });
  }
  if (cap.status === 'blocked_navigation') {
    throw aciErr({
      kind: 'E_PERMISSION_DENIED',
      reason: cap.reason ?? '导航违反安全白名单',
      hint: '仅允许访问合规的公网 http/https 页面。',
    });
  }
  if (cap.status === 'timeout') {
    throw aciErr({
      kind: 'E_TIMEOUT',
      reason: cap.reason ?? '受控浏览器渲染超时',
      hint: '可稍后重试或改用静态源。',
      retryable: true,
    });
  }
  if (cap.status !== 'ok' || !cap.raw_body_path) {
    throw aciErr({
      kind: 'E_DATA_MISSING',
      reason: cap.reason ?? '受控浏览器未导出有效页面内容',
      hint: '确认目标 URL 可正常访问。',
    });
  }

  if (!deps.collector) {
    throw aciErr({
      kind: 'E_NOT_FOUND',
      reason: '采集编译服务未就绪',
      hint: '确认 cbr-collector 已编译就绪。',
    });
  }

  const transformed = (await deps.collector.request(
    'crawl.transform',
    {
      input_kind: 'browser_capture',
      url: cap.final_url ?? url,
      raw_path: cap.raw_body_path,
      xhr_json_path: cap.xhr_json_path ?? null,
      fetched_at: new Date().toISOString(),
      retention_tier: 'ephemeral_snap',
      sink,
      idempotency_key: `xform_${reqId}`,
    },
    60_000,
  )) as CrawlSidecarResult;

  if (transformed.status === 'need_login') {
    throw aciErr({
      kind: 'E_NEED_LOGIN',
      reason: transformed.reason ?? '页面内容指示仍需登录',
      hint: '请在隔离登录窗完成登录后重试。',
    });
  }
  return transformed;
}

export async function handleVerbFetch(
  deps: VerbDeps,
  ctx: AciContext,
  input: {
    url: string;
    mode?: 'auto' | 'static' | 'browser';
    extract?: string;
    follow_attachments?: boolean;
    capture_xhr?: boolean;
  },
): Promise<VerbResult> {
  const human = deps.gate.requiresHumanForEgress(ctx, { url: input.url });
  if (human) {
    return {
      payload: aciErr({
        kind: 'E_NEED_LOGIN',
        reason: human,
        hint: '调用 ask_human 触发审批卡，由用户确认后再抓取。',
      }),
    };
  }

  let parsedUrl: URL;
  try {
    parsedUrl = new URL(input.url);
  } catch {
    return {
      payload: aciErr({
        kind: 'E_INVALID_PARAMS',
        reason: `非法 URL：${input.url}`,
        hint: '请提供合法的 http:// 或 https:// 链接。',
      }),
    };
  }
  if (parsedUrl.protocol !== 'http:' && parsedUrl.protocol !== 'https:') {
    return {
      payload: aciErr({
        kind: 'E_PERMISSION_DENIED',
        reason: `禁止抓取非 http/https 协议：${parsedUrl.protocol}`,
        hint: '外部抓取仅支持 http:// 与 https://。',
      }),
    };
  }

  const mode = input.mode ?? 'auto';

  // 轻量单元测试兼容：当未注入 collector 但注入了 osint.capturePage 时走直捕快照。
  if (!deps.collector && mode === 'browser' && deps.osint) {
    try {
      const cap = await deps.osint.capturePage(input.url);
      if (cap.need_login) {
        return {
          payload: aciErr({
            kind: 'E_NEED_LOGIN',
            reason: `目标站点需要登录：${cap.url}`,
            hint: '调用 ask_human 触发登录确认，用户登录后重试抓取。',
          }),
        };
      }
      const snapId = `web_${Date.now().toString(36)}`;
      const relPath = `artifacts/${snapId}.json`;
      const absPath = path.join(deps.workspaceDir, relPath);
      fs.mkdirSync(path.dirname(absPath), { recursive: true });
      fs.writeFileSync(absPath, JSON.stringify(cap, null, 2), 'utf8');
      return {
        tainted: true,
        payload: {
          ok: true,
          handle: `web://snap/${snapId}`,
          as_of: ctx.asOf,
          summary: `已抓取 ${cap.title || cap.url}（${cap.text.length} 字符，已保存 ${relPath}）`,
          preview: cap.text.slice(0, 1200),
          provenance: { source: cap.url, untrusted: true },
        },
      };
    } catch (err) {
      return {
        payload: aciErr({
          kind: 'E_TIMEOUT',
          reason: err instanceof Error ? err.message : String(err),
          hint: '检查目标 URL 是否可达或稍后重试。',
          retryable: true,
        }),
      };
    }
  }

  if (!deps.collector) {
    return {
      payload: aciErr({
        kind: 'E_NOT_FOUND',
        reason: '采集引擎未就绪，无法执行外部抓取',
        hint: '确认 cbr-collector 已编译并注入运行时，或改用 find 检索已入库材料。',
      }),
    };
  }

  const reqId = `fetch_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`;
  let kernelReady = false;
  try {
    await deps.kernel.ensureStarted();
    kernelReady = deps.kernel.isReady;
  } catch {
    kernelReady = false;
  }
  const sink = kernelReady ? 'rust_uds' : 'spool_only';

  let res: CrawlSidecarResult;
  try {
    if (mode !== 'browser') {
      res = (await deps.collector.request(
        'crawl.fetch',
        {
          url: input.url,
          follow_attachments: input.follow_attachments ?? false,
          retention_tier: 'ephemeral_snap',
          sink,
          idempotency_key: reqId,
        },
        60_000,
      )) as CrawlSidecarResult;

      if (res.status === 'need_login') {
        return {
          payload: aciErr({
            kind: 'E_NEED_LOGIN',
            reason: res.reason ?? '目标页面需要登录态',
            hint: '调用 ask_human 申请打开隔离登录窗完成登录后再重试。',
          }),
        };
      }
      if (res.status === 'need_render') {
        if (mode === 'static') {
          return {
            payload: aciErr({
              kind: 'E_NOT_FOUND',
              reason: res.reason ?? '目标页面为动态页面，静态模式无法提取正文',
              hint: '改用 mode="auto" 或 mode="browser"。',
            }),
          };
        }
        res = await upgradeToBrowserSandbox(deps, input.url, input.capture_xhr ?? true, reqId, sink);
      }
    } else {
      res = await upgradeToBrowserSandbox(deps, input.url, input.capture_xhr ?? true, reqId, sink);
    }
  } catch (err) {
    if (err && typeof err === 'object' && 'ok' in err && (err as { ok?: unknown }).ok === false) {
      return { payload: err };
    }
    return { payload: mapFetchSidecarError(err) };
  }

  const snapId = res.snap_id ?? reqId;
  const snapUri = `web://snap/${snapId}`;
  const preview = {
    doc_id: res.doc_id ?? snapId,
    title: res.title ?? res.final_url ?? input.url,
    canonical_url: res.canonical_url ?? res.final_url ?? input.url,
    publish_time: res.publish_time ?? null,
    pit_grade: res.pit_grade ?? 'unverified_publish_time',
    modality_origin: res.modality_origin ?? 'digital_native',
    summary_lead: res.summary_lead ?? '',
    outline: (res.outline ?? []).map((sec) => ({
      uri: `${snapUri}/sec/${sec.section_id}`,
      heading: sec.heading,
      char_count: sec.char_count,
    })),
    tables: (res.tables_meta ?? []).map((tbl) => ({
      uri: `${snapUri}/tbl/${tbl.table_id}`,
      caption: tbl.caption,
      unit_hint: tbl.unit_hint ?? null,
      headers: tbl.headers,
      row_count: tbl.row_count,
      modality_origin: tbl.modality_origin,
    })),
    attachments: res.attachments ?? [],
  };

  return {
    payload: aciOk({
      handle: snapUri,
      summary: `已抓取「${preview.title}」（${preview.pit_grade}，${preview.outline.length} 节，${preview.tables.length} 表）。请用 read 按章节或表格链接读取。`,
      preview,
      asOf: ctx.asOf,
      provenance: {
        source: parsedUrl.hostname,
        available_at: res.available_at,
        untrusted: true,
      },
    }),
    tainted: true,
  };
}
