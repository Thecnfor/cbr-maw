import type { CbrEnv } from '@cbr-maw/contracts';
import pRetry from 'p-retry';
import type { SidecarSupervisor } from '../sidecar/supervisor.js';

export interface SearchResult {
  url: string;
  title: string;
  snippet: string;
  publishedAt?: string | null;
  provider: string;
  /** DeepSeek 等后端返回的长摘要，适合直接给模型阅读。 */
  summary?: string;
  authority?: number;
  rerankScore?: number;
}

export interface WebFetchResult {
  url: string;
  title: string;
  content: string;
  provider: string;
}

interface DeepSeekSearchItem {
  title?: string;
  url?: string;
  snippet?: string;
  summary?: string;
  content?: string;
  date?: string | null;
  authority?: number;
  rerank_score?: number;
}

function deepSeekBaseUrl(env: Partial<CbrEnv>): string {
  return (env.DEEPSEEK_BASE_URL || 'https://api.deepseek.com').replace(/\/+$/, '');
}

/**
 * DeepSeek 官方 Search API：按成功请求计费，返回 rerank 分与权威度。
 * 文档：https://api-docs.deepseek.com/zh-cn/guides/search/
 */
export async function deepSeekSearch(
  query: string,
  opts: { count?: number; env?: Partial<CbrEnv>; fetchImpl?: typeof fetch; oriQuestion?: string } = {},
): Promise<SearchResult[]> {
  const env = opts.env ?? {};
  if (!env.DEEPSEEK_API_KEY) return [];
  const count = Math.min(Math.max(opts.count ?? 5, 1), 50);
  const fetchFn = opts.fetchImpl ?? fetch;
  const data = await fetchJson(fetchFn, `${deepSeekBaseUrl(env)}/v1/tools/search`, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${env.DEEPSEEK_API_KEY}`,
      'content-type': 'application/json',
    },
    body: JSON.stringify({
      query: query.slice(0, 128),
      count,
      need_content: false,
      ...(opts.oriQuestion ? { ori_question: opts.oriQuestion.slice(0, 128) } : {}),
    }),
  });
  const list = (Array.isArray(data.results) ? data.results : []) as DeepSeekSearchItem[];
  return list
    .filter((item) => typeof item.url === 'string' && item.url.startsWith('http'))
    .map((item) => ({
      url: String(item.url),
      title: String(item.title ?? ''),
      snippet: String(item.snippet ?? item.summary ?? '').slice(0, 500),
      summary: String(item.summary ?? item.content ?? item.snippet ?? '').slice(0, 4_000),
      publishedAt: item.date ?? null,
      authority: typeof item.authority === 'number' ? item.authority : undefined,
      rerankScore: typeof item.rerank_score === 'number' ? item.rerank_score : undefined,
      provider: 'deepseek',
    }));
}

/** DeepSeek Fetch API：把网页转成 Markdown，作为受控抓取通道之一。 */
export async function deepSeekFetch(
  url: string,
  opts: { env?: Partial<CbrEnv>; fetchImpl?: typeof fetch } = {},
): Promise<WebFetchResult | null> {
  const env = opts.env ?? {};
  if (!env.DEEPSEEK_API_KEY) return null;
  const fetchFn = opts.fetchImpl ?? fetch;
  const res = await fetchFn(`${deepSeekBaseUrl(env)}/v1/tools/fetch`, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${env.DEEPSEEK_API_KEY}`,
      'content-type': 'application/json',
    },
    body: JSON.stringify({ url }),
    signal: AbortSignal.timeout(60_000),
  });
  if (!res.ok) throw new Error(`DeepSeek Fetch HTTP ${res.status}`);
  const data = (await res.json()) as { title?: string; content?: string };
  if (!data.content?.trim()) return null;
  return { url, title: data.title ?? '', content: data.content, provider: 'deepseek' };
}

export interface DiscoverUrlsOptions {
  maxResults?: number;
  collector?: SidecarSupervisor;
  env?: Partial<CbrEnv>;
  fetchImpl?: typeof fetch;
}

function resolveProvider(
  env: Partial<CbrEnv>,
): 'deepseek' | 'tavily' | 'brave' | 'exa' | 'searxng' | 'ledger_only' {
  const pref = env.CBR_SEARCH_PROVIDER ?? 'auto';
  if (pref !== 'auto') return pref;
  if (env.DEEPSEEK_API_KEY) return 'deepseek';
  if (env.TAVILY_API_KEY) return 'tavily';
  if (env.BRAVE_API_KEY) return 'brave';
  if (env.EXA_API_KEY) return 'exa';
  if (env.SEARXNG_URL) return 'searxng';
  return 'ledger_only';
}

async function fetchJson(
  fetchFn: typeof fetch,
  url: string,
  init: RequestInit,
): Promise<Record<string, unknown>> {
  return pRetry(
    async () => {
      const res = await fetchFn(url, { ...init, signal: AbortSignal.timeout(12_000) });
      if (!res.ok) {
        throw new Error(`HTTP ${res.status}`);
      }
      return (await res.json()) as Record<string, unknown>;
    },
    { retries: 1 },
  );
}

/**
 * 可插拔实时 URL 发现器：按 `tavily -> brave -> exa -> searxng -> ledger_only` 降级。
 * 零外部密钥时自动回退 Go `sources.list` 台账中的启用文档源。
 */
export async function discoverUrls(query: string, opts: DiscoverUrlsOptions = {}): Promise<SearchResult[]> {
  const env = opts.env ?? {};
  const maxResults = Math.min(Math.max(opts.maxResults ?? 5, 1), 10);
  const fetchFn = opts.fetchImpl ?? fetch;
  const provider = resolveProvider(env);

  if (provider === 'deepseek' && env.DEEPSEEK_API_KEY) {
    const results = await deepSeekSearch(query, {
      count: maxResults,
      env,
      fetchImpl: fetchFn,
      oriQuestion: query,
    });
    if (results.length > 0) return results;
  }

  if (provider === 'tavily' && env.TAVILY_API_KEY) {
    const data = await fetchJson(fetchFn, 'https://api.tavily.com/search', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ api_key: env.TAVILY_API_KEY, query, max_results: maxResults }),
    });
    const list = (Array.isArray(data.results) ? data.results : []) as Array<Record<string, unknown>>;
    return list
      .slice(0, maxResults)
      .map((r) => ({
        url: String(r.url ?? ''),
        title: String(r.title ?? ''),
        snippet: String(r.content ?? ''),
        publishedAt: typeof r.published_date === 'string' ? r.published_date : null,
        provider: 'tavily',
      }))
      .filter((r) => r.url.startsWith('http'));
  }

  if (provider === 'brave' && env.BRAVE_API_KEY) {
    const u = `https://api.search.brave.com/res/v1/web/search?q=${encodeURIComponent(query)}&count=${maxResults}`;
    const data = await fetchJson(fetchFn, u, {
      headers: { 'X-Subscription-Token': env.BRAVE_API_KEY, accept: 'application/json' },
    });
    const web = (data.web ?? {}) as Record<string, unknown>;
    const list = (Array.isArray(web.results) ? web.results : []) as Array<Record<string, unknown>>;
    return list
      .slice(0, maxResults)
      .map((r) => ({
        url: String(r.url ?? ''),
        title: String(r.title ?? ''),
        snippet: String(r.description ?? ''),
        publishedAt: null,
        provider: 'brave',
      }))
      .filter((r) => r.url.startsWith('http'));
  }

  if (provider === 'exa' && env.EXA_API_KEY) {
    const data = await fetchJson(fetchFn, 'https://api.exa.ai/search', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-api-key': env.EXA_API_KEY },
      body: JSON.stringify({ query, numResults: maxResults }),
    });
    const list = (Array.isArray(data.results) ? data.results : []) as Array<Record<string, unknown>>;
    return list
      .slice(0, maxResults)
      .map((r) => ({
        url: String(r.url ?? ''),
        title: String(r.title ?? ''),
        snippet: String(r.text ?? ''),
        publishedAt: typeof r.publishedDate === 'string' ? r.publishedDate : null,
        provider: 'exa',
      }))
      .filter((r) => r.url.startsWith('http'));
  }

  if (provider === 'searxng' && env.SEARXNG_URL) {
    const base = env.SEARXNG_URL.replace(/\/+$/, '');
    const data = await fetchJson(fetchFn, `${base}/search?format=json&q=${encodeURIComponent(query)}`, {});
    const list = (Array.isArray(data.results) ? data.results : []) as Array<Record<string, unknown>>;
    return list
      .slice(0, maxResults)
      .map((r) => ({
        url: String(r.url ?? ''),
        title: String(r.title ?? ''),
        snippet: String(r.content ?? ''),
        publishedAt: typeof r.publishedDate === 'string' ? r.publishedDate : null,
        provider: 'searxng',
      }))
      .filter((r) => r.url.startsWith('http'));
  }

  if (!opts.collector) return [];
  const res = (await opts.collector.request('sources.list', { include_disabled: false })) as {
    sources?: Array<{ id?: string; source_name?: string; url?: string; modality?: string }>;
  };
  const tokens = query.toLowerCase().split(/\s+/).filter(Boolean);
  const CN_SYNONYMS: Record<string, string[]> = {
    央行: ['pbc', 'fed', 'ecb', 'boj', 'bis', 'boe', 'rba'],
    利率: ['fed', 'ecb', 'boj', 'cgb', 'us10y', 'shibor', 'fred'],
    汇率: ['safe', 'fx', 'cny', 'jpy', 'fred'],
    流动性: ['pbc', 'shibor', 'fred', 'em_724', 'sina'],
    宏观: ['stats', 'gov', 'cpi', 'pmi', 'em_macro', 'sina'],
    风险: ['vix', 'cboe', 'em_724', 'sina', 'stcn'],
    市场: ['em_', 'sina', 'stcn', 'tencent', 'marketwatch'],
    政策: ['gov_cn', 'pbc', 'csrc', 'safe'],
  };
  const expandedTokens = tokens.flatMap((t) => {
    const extra = Object.entries(CN_SYNONYMS)
      .filter(([zh]) => t.includes(zh))
      .flatMap(([, en]) => en);
    return [t, ...extra];
  });
  const sources = Array.isArray(res?.sources) ? res.sources : [];
  const matched = sources
    .filter((s) => typeof s.url === 'string' && s.url.startsWith('http'))
    .filter((s) => {
      if (expandedTokens.length === 0) return true;
      const hay = `${s.id ?? ''} ${s.source_name ?? ''} ${s.modality ?? ''}`.toLowerCase();
      return expandedTokens.some((t) => hay.includes(t));
    });
  const picked =
    matched.length > 0
      ? matched
      : sources.filter((s) => typeof s.url === 'string' && s.url.startsWith('http'));
  return picked.slice(0, maxResults).map((s) => ({
    url: s.url as string,
    title: s.source_name ?? s.id ?? 'ledger_source',
    snippet: `台账启用源 (${s.id ?? 'unknown'})`,
    publishedAt: null,
    provider: 'ledger_only',
  }));
}
