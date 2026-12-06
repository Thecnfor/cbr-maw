import { describe, expect, it, vi } from 'vitest';
import { discoverUrls } from './search-provider.js';

describe('discoverUrls', () => {
  it('uses tavily when configured', async () => {
    const mockFetch = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          results: [{ url: 'https://example.com/a', title: 'A', content: 'snippet', published_date: '2026-01-01' }],
        }),
        { status: 200 },
      ),
    );
    const out = await discoverUrls('jpy carry', {
      env: { CBR_SEARCH_PROVIDER: 'auto', TAVILY_API_KEY: 'tvly-test' },
      fetchImpl: mockFetch as unknown as typeof fetch,
    });
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ url: 'https://example.com/a', provider: 'tavily' });
  });

  it('falls back to Go collector sources.list when no search key is set', async () => {
    const request = vi.fn().mockResolvedValue({
      sources: [
        { id: 'pboc_news', source_name: '央行新闻', url: 'https://www.pbc.gov.cn/news', modality: 'document' },
      ],
    });
    const out = await discoverUrls('央行', {
      env: { CBR_SEARCH_PROVIDER: 'auto' },
      collector: { request } as never,
    });
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ url: 'https://www.pbc.gov.cn/news', provider: 'ledger_only' });
  });
});
