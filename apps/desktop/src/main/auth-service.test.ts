import { describe, expect, it, vi } from 'vitest';
import { AuthService, type OidcPort } from './auth-service.js';
import type { StoredAuthTokens } from '@cbr-maw/contracts';
import type { SecretStore } from '@cbr-maw/core';

const workspaces = [
  { id: 'personal-1', type: 'personal' as const, name: '个人空间', slug: 'p-1', role: 'owner' as const },
  { id: 'team-1', type: 'team' as const, name: '研究团队', slug: 'team-1', role: 'member' as const },
];

class MemorySecrets implements SecretStore {
  values = new Map<string, string>();
  async get(key: string) {
    return this.values.get(key) ?? null;
  }
  async set(key: string, value: string) {
    this.values.set(key, value);
  }
  async delete(key: string) {
    this.values.delete(key);
  }
}

function oidc(): OidcPort {
  return {
    beginLogin: vi.fn(async () => ({
      url: new URL('https://hydra.example/auth?state=s'),
      state: 'state-1',
      codeVerifier: 'verifier-1',
    })),
    completeLogin: vi.fn(async () => ({ accessToken: 'hydra-1', refreshToken: 'refresh-1' })),
    refresh: vi.fn(async () => ({ accessToken: 'hydra-2', refreshToken: 'refresh-2' })),
  };
}

function service(overrides?: {
  oidc?: OidcPort;
  exchange?: (input: { hydraAccessToken: string; tenantId: string }) => Promise<any>;
  stored?: StoredAuthTokens;
  storedRaw?: string;
}) {
  const secrets = new MemorySecrets();
  const states: unknown[] = [];
  if (overrides?.stored) secrets.values.set('cbr.auth.tokens', JSON.stringify(overrides.stored));
  if (overrides?.storedRaw !== undefined) {
    secrets.values.set('cbr.auth.tokens', overrides.storedRaw);
  }
  const exchange =
    overrides?.exchange ??
    vi.fn(async ({ tenantId }: { tenantId: string }) => ({
      accessToken: `cbr-${tenantId}`,
      expiresIn: 300,
      tenantId,
      userId: 'user-1',
      scopes: ['cbr:read'],
    }));
  const auth = new AuthService({
    oidc: overrides?.oidc ?? oidc(),
    secrets,
    exchange,
    loadWorkspaces: async () => ({
      user: { id: 'user-1', email: 'u@example.invalid', displayName: 'U' },
      workspaces,
    }),
    openAuthorizationUrl: vi.fn(),
    now: () => 1_000_000,
    onState: (state) => states.push(state),
  });
  return { auth, secrets, exchange, states };
}

describe('AuthService', () => {
  it('completes login, selects personal workspace and never puts tokens in public state', async () => {
    const { auth, secrets } = service();
    await auth.beginLogin();
    const state = await auth.handleCallback('cbr-maw://auth/callback?code=c&state=state-1');

    expect(state.status).toBe('ready');
    expect(state.workspace?.id).toBe('personal-1');
    expect(state.user?.email).toBe('u@example.invalid');
    expect(JSON.stringify(state)).not.toContain('cbr-personal-1');
    const stored = JSON.parse(secrets.values.get('cbr.auth.tokens') ?? '{}');
    expect(stored.hydraRefreshToken).toBe('refresh-1');
    expect(stored.cbrAccessToken).toBe('cbr-personal-1');
  });

  it('reuses the pending PKCE authorization when login is opened again', async () => {
    const oidcPort = oidc();
    const { auth } = service({ oidc: oidcPort });

    await auth.beginLogin();
    const firstState = auth.getState().status;
    await auth.beginLogin();
    const state = await auth.handleCallback('cbr-maw://auth/callback?code=c&state=state-1');

    expect(firstState).toBe('authenticating');
    expect(oidcPort.beginLogin).toHaveBeenCalledTimes(1);
    expect(state.status).toBe('ready');
  });

  it('re-exchanges a limited business token when switching workspace', async () => {
    const { auth, exchange } = service();
    await auth.beginLogin();
    await auth.handleCallback('cbr-maw://auth/callback?code=c&state=state-1');
    const state = await auth.selectWorkspace('team-1');
    expect(state.workspace?.id).toBe('team-1');
    expect(exchange).toHaveBeenLastCalledWith({ hydraAccessToken: 'hydra-1', tenantId: 'team-1' });
  });

  it('refreshes an expired Hydra token before switching workspace', async () => {
    const oidcPort = oidc();
    const stored: StoredAuthTokens = {
      hydraAccessToken: 'hydra-old',
      hydraRefreshToken: 'refresh-old',
      hydraExpiresAt: 1_000_000 - 1_000,
      cbrAccessToken: 'cbr-old',
      cbrExpiresAt: 1_000_000 + 120_000,
      userId: 'user-1',
      workspaceId: 'personal-1',
      workspaces,
    };
    const { auth, exchange } = service({ oidc: oidcPort, stored });
    await auth.restore();

    await auth.selectWorkspace('team-1');

    expect(oidcPort.refresh).toHaveBeenCalledWith('refresh-old');
    expect(exchange).toHaveBeenLastCalledWith({ hydraAccessToken: 'hydra-2', tenantId: 'team-1' });
  });

  it('publishes a restored session so the settings UI leaves signed-out state', async () => {
    const stored: StoredAuthTokens = {
      hydraAccessToken: 'hydra-old',
      cbrAccessToken: 'cbr-fresh',
      cbrExpiresAt: 1_000_000 + 120_000,
      userId: 'user-1',
      workspaceId: 'personal-1',
      workspaces,
    };
    const { auth, states } = service({ stored });

    const state = await auth.restore();

    expect(state.status).toBe('ready');
    expect(states.at(-1)).toMatchObject({ status: 'ready', workspace: { id: 'personal-1' } });
  });

  it('deletes a malformed persisted session instead of publishing empty identity', async () => {
    const { auth, secrets } = service({ storedRaw: JSON.stringify({ userId: 'user-1' }) });

    const state = await auth.restore();

    expect(state.status).toBe('expired');
    expect(state.user).toBeNull();
    expect(secrets.values.has('cbr.auth.tokens')).toBe(false);
  });

  it('refreshes Hydra token and re-exchanges expired CBR token', async () => {
    const oidcPort = oidc();
    const stored: StoredAuthTokens = {
      hydraAccessToken: 'hydra-old',
      hydraRefreshToken: 'refresh-old',
      cbrAccessToken: 'cbr-old',
      cbrExpiresAt: 1_000_000 + 10_000,
      userId: 'user-1',
      workspaceId: 'personal-1',
      workspaces,
    };
    const { auth } = service({ oidc: oidcPort, stored });
    await auth.restore();
    const token = await auth.getValidAccessToken();
    expect(token).toBe('cbr-personal-1');
    expect(oidcPort.refresh).toHaveBeenCalledWith('refresh-old');
  });

  it('marks exchange failure without a ready session and allows a fresh login', async () => {
    const oidcPort = oidc();
    const { auth } = service({
      oidc: oidcPort,
      exchange: async () => {
        throw new Error('产品未开通');
      },
    });
    await auth.beginLogin();
    const state = await auth.handleCallback('cbr-maw://auth/callback?code=c&state=state-1');
    expect(state.status).toBe('error');
    expect(state.error).toContain('产品未开通');

    await auth.beginLogin();
    expect(oidcPort.beginLogin).toHaveBeenCalledTimes(2);
  });

  it('allows a fresh login after the provider rejects authorization', async () => {
    const oidcPort = oidc();
    const { auth } = service({ oidc: oidcPort });
    await auth.beginLogin();

    const rejected = await auth.handleCallback(
      'cbr-maw://auth/callback?error=access_denied&state=state-1',
    );
    expect(rejected.status).toBe('error');

    await auth.beginLogin();
    expect(oidcPort.beginLogin).toHaveBeenCalledTimes(2);
  });

  it('deduplicates concurrent login starts before PKCE authorization is ready', async () => {
    const oidcPort = oidc();
    const { auth } = service({ oidc: oidcPort });

    await Promise.all([auth.beginLogin(), auth.beginLogin()]);

    expect(oidcPort.beginLogin).toHaveBeenCalledTimes(1);
  });
});
