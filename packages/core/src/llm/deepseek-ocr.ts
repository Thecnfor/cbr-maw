import fs from 'node:fs';
import type { CbrEnv } from '@cbr-maw/contracts';
import pRetry, { AbortError } from 'p-retry';
import { proxyAwareFetch } from './proxy-fetch.js';

/**
 * DeepSeek 文档能力：OCR 与 Files API。
 * 仅在本地解析不可用时由 agent 触发，调用前文件已落在工作区。
 */

function baseUrl(env: Partial<CbrEnv>): string {
  return (env.DEEPSEEK_BASE_URL || 'https://api.deepseek.com').replace(/\/+$/, '');
}

function apiKey(env: Partial<CbrEnv>): string {
  if (!env.DEEPSEEK_API_KEY) throw new Error('未配置 DEEPSEEK_API_KEY，无法使用 DeepSeek 文档识别');
  return env.DEEPSEEK_API_KEY;
}

export interface OcrPage {
  index: number;
  text: string;
  finish_reason?: string;
}

export async function deepSeekOcr(params: {
  filePath: string;
  purpose?: 'text_recognition' | 'rich_layout_recognition';
  env: Partial<CbrEnv>;
}): Promise<{ pages: OcrPage[]; text: string; pageCount: number }> {
  const key = apiKey(params.env);
  const buffer = fs.readFileSync(params.filePath);
  const fileName = params.filePath.split(/[\\/]/).pop() ?? 'document';

  const run = async () => {
    const form = new FormData();
    // 文档要求 purpose 字段必须在 file 之前。
    form.append('purpose', params.purpose ?? 'text_recognition');
    form.append('file', new Blob([buffer]), fileName);
    const res = await proxyAwareFetch(`${baseUrl(params.env)}/v1/tools/ocr`, {
      method: 'POST',
      headers: { authorization: `Bearer ${key}` },
      body: form,
      signal: AbortSignal.timeout(180_000),
    });
    if (!res.ok) {
      const body = await res.text().catch(() => '');
      // 4xx 中除 408/429 外重试无意义，直接失败。
      const retryable = res.status === 408 || res.status === 429 || res.status >= 500;
      const error = new Error(`DeepSeek OCR HTTP ${res.status}: ${body.slice(0, 300)}`);
      if (!retryable) throw new AbortError(error);
      throw error;
    }
    const data = (await res.json()) as { pages?: OcrPage[]; error?: { message?: string } };
    if (data.error) throw new Error(`DeepSeek OCR：${data.error.message ?? '识别失败'}`);
    const pages = Array.isArray(data.pages) ? data.pages : [];
    return {
      pages,
      pageCount: pages.length,
      text: pages.map((page) => page.text ?? '').join('\n\n'),
    };
  };

  return pRetry(run, { retries: 2, minTimeout: 1_500, maxTimeout: 8_000 });
}

/** Files API：上传并解析文档，返回 file_id（解析完成后才返回）。 */
export async function deepSeekUploadFile(params: {
  filePath: string;
  purpose?: 'text_recognition' | 'rich_layout_recognition' | 'user_data';
  env: Partial<CbrEnv>;
}): Promise<{ fileId: string; filename: string }> {
  const key = apiKey(params.env);
  const buffer = fs.readFileSync(params.filePath);
  const fileName = params.filePath.split(/[\\/]/).pop() ?? 'document';
  const form = new FormData();
  form.append('purpose', params.purpose ?? 'text_recognition');
  form.append('file', new Blob([buffer]), fileName);
  const res = await proxyAwareFetch(`${baseUrl(params.env)}/files`, {
    method: 'POST',
    headers: { authorization: `Bearer ${key}` },
    body: form,
    signal: AbortSignal.timeout(180_000),
  });
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw new Error(`DeepSeek Files HTTP ${res.status}: ${body.slice(0, 300)}`);
  }
  const data = (await res.json()) as { id?: string; filename?: string };
  if (!data.id) throw new Error('DeepSeek Files 未返回 file_id');
  return { fileId: data.id, filename: data.filename ?? fileName };
}

/**
 * 基于 Files API 的文档问答：适合需要结合图表/版式回答的问题。
 * 文档内容在服务端解析，不把全文拉回本地；答案由模型生成，数值类结论仍需回内核核验。
 */
export async function deepSeekDocumentQa(params: {
  filePath: string;
  question: string;
  env: Partial<CbrEnv>;
  richLayout?: boolean;
}): Promise<{ answer: string; fileId: string }> {
  const key = apiKey(params.env);
  const uploaded = await deepSeekUploadFile({
    filePath: params.filePath,
    purpose: params.richLayout ? 'rich_layout_recognition' : 'text_recognition',
    env: params.env,
  });
  const res = await proxyAwareFetch(`${baseUrl(params.env)}/chat/completions`, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${key}`,
      'content-type': 'application/json',
    },
    body: JSON.stringify({
      model: 'deepseek-flash',
      messages: [
        {
          role: 'user',
          content: [
            { type: 'file', file_id: uploaded.fileId },
            { type: 'text', text: params.question },
          ],
        },
      ],
      stream: false,
    }),
    signal: AbortSignal.timeout(180_000),
  });
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw new Error(`DeepSeek 文件问答 HTTP ${res.status}: ${body.slice(0, 300)}`);
  }
  const data = (await res.json()) as {
    choices?: Array<{ message?: { content?: string } }>;
    error?: { message?: string };
  };
  if (data.error) throw new Error(data.error.message ?? '文件问答失败');
  return {
    fileId: uploaded.fileId,
    answer: String(data.choices?.[0]?.message?.content ?? '').trim(),
  };
}
