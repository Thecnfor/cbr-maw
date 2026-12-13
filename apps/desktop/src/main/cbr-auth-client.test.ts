import { describe, expect, it, vi } from 'vitest';
import { exchangeProductToken, fetchWorkspaces } from './cbr-auth-client.js';

function response(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

describe('CBR auth API client', () => {
  it('posts Hydra token and selected workspace, returns limited scopes', async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () =>
      response(200, {
        access_token: 'cbr.jwt',
        token_type: 'Bearer',
        expires_in: 300,
        tenant_id: 'tenant-1',
        user_id: 'user-1',
        scope: 'cbr:read cbr:write',
      }),
    );

    const result = await exchangeProductToken(
      { authBaseUrl: 'https://auth.example', fetch: fetchImpl as typeof fetch },
      { hydraAccessToken: 'hydra.opaque', tenantId: 'tenant-1' },
    );

    expect(result.accessToken).toBe('cbr.jwt');
    expect(result.scopes).toEqual(['cbr:read', 'cbr:write']);
    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toBe('https://auth.example/auth/product/token');
    expect(init?.method).toBe('POST');
    expect(JSON.parse(String(init?.body))).toMatchObject({
      hydra_token: 'hydra.opaque',
      product_code: 'cbr',
      tenant_id: 'tenant-1',
    });
  });

  it('rejects a token response without expires_in instead of inventing a lifetime', async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () =>
      response(200, {
        access_token: 'cbr.jwt',
        token_type: 'Bearer',
        tenant_id: 'tenant-1',
        user_id: 'user-1',
        scope: 'cbr:read',
      }),
    );

    await expect(
      exchangeProductToken(
        { authBaseUrl: 'https://auth.example', fetch: fetchImpl as typeof fetch },
        { hydraAccessToken: 'hydra.opaque', tenantId: 'tenant-1' },
      ),
    ).rejects.toThrow(/expires_in/);
  });

  it('rejects malformed workspace entries instead of silently dropping them', async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () =>
      response(200, {
        user: { id: 'user-1' },
        workspaces: [{ id: 'tenant-1', type: 'unexpected', name: '空间' }],
      }),
    );

    await expect(
      fetchWorkspaces(
        { authBaseUrl: 'https://auth.example', fetch: fetchImpl as typeof fetch },
        'hydra.opaque',
      ),
    ).rejects.toThrow(/workspaces/);
  });

  it('surfaces server rejection without creating a session', async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () =>
      response(403, { code: 'forbidden', detail: '产品未开通' }),
    );
    await expect(
      exchangeProductToken(
        { authBaseUrl: 'https://auth.example', fetch: fetchImpl as typeof fetch },
        { hydraAccessToken: 'bad', tenantId: 'tenant-1' },
      ),
    ).rejects.toThrow('产品未开通');
  });

  it('loads workspaces with the Hydra access token', async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () =>
      response(200, {
        user: { id: 'user-1', email: 'u@example.invalid', displayName: 'U' },
        workspaces: [
          { id: 'tenant-1', type: 'personal', name: '个人', slug: 'p-1', role: 'owner' },
        ],
      }),
    );
    const result = await fetchWorkspaces(
      { authBaseUrl: 'https://auth.example', fetch: fetchImpl as typeof fetch },
      'hydra.opaque',
    );
    expect(result.user.id).toBe('user-1');
    expect(result.workspaces).toHaveLength(1);
    const init = fetchImpl.mock.calls[0][1];
    expect(init?.headers).toMatchObject({
      Authorization: 'Bearer hydra.opaque',
    });
  });
});
