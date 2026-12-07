import type { CbrEnv } from '@cbr-maw/contracts';
import pRetry from 'p-retry';
import type { SidecarSupervisor } from '../sidecar/supervisor.js';

export interface SearchResult {
  url: string;
  title: string;
  snippet: string;
  publishedAt?: string | null;
  provider: string;
}

export interface DiscoverUrlsOptions {
  maxResults?: number;
  collector?: SidecarSupervisor;
  env?: Partial<CbrEnv>;
  fetchImpl?: typeof fetch;
}

function resolveProvider(env: Partial<CbrEnv>): 'tavily' | 'brave' | 'exa' | 'searxng' | 'ledger_only' {
  const pref = env.CBR_SEARCH_PROVIDER ?? 'auto';
  if (pref !== 'auto') return pref;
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
