import {
  type AuthSessionState,
  type AuthWorkspace,
  type StoredAuthTokens,
  StoredAuthTokensSchema,
} from '@cbr-maw/contracts';
import type { SecretStore } from '@cbr-maw/core';
import { isBusinessTokenFresh, parseAuthCallback } from './auth-state.js';
import { type AuthClientOptions, exchangeProductToken, fetchWorkspaces } from './cbr-auth-client.js';
import type { OidcAuthorization, OidcTokens } from './oidc-client.js';

const TOKEN_KEY = 'cbr.auth.tokens';

function initialAuthState(): AuthSessionState {
  return {
    status: 'signed-out',
    user: null,
    workspace: null,
    workspaces: [],
    expiresAt: null,
    error: null,
  };
}

export interface OidcPort {
  beginLogin(): Promise<OidcAuthorization>;
  completeLogin(callbackUrl: string, expected: OidcAuthorization): Promise<OidcTokens>;
  refresh(refreshToken: string): Promise<OidcTokens>;
}

export interface AuthServiceOptions {
  oidc: OidcPort;
  secrets: SecretStore;
  authClient?: AuthClientOptions;
  exchange?: (input: {
    hydraAccessToken: string;
    tenantId: string;
  }) => ReturnType<typeof exchangeProductToken>;
  loadWorkspaces?: (hydraAccessToken: string) => ReturnType<typeof fetchWorkspaces>;
  openAuthorizationUrl(url: URL): Promise<void> | void;
  now?: () => number;
  onState?: (state: AuthSessionState) => void;
}

export class AuthService {
  private state = initialAuthState();
  private pending: OidcAuthorization | null = null;
  private loginPromise: Promise<AuthSessionState> | null = null;
  private tokens: StoredAuthTokens | null = null;
  private refreshPromise: Promise<string> | null = null;
  private readonly now: () => number;

  constructor(private readonly options: AuthServiceOptions) {
    this.now = options.now ?? Date.now;
  }

  getState(): AuthSessionState {
    return this.state;
  }

  async restore(): Promise<AuthSessionState> {
    const raw = await this.options.secrets.get(TOKEN_KEY);
    if (!raw) return this.publish(initialAuthState());
    try {
      const parsed = StoredAuthTokensSchema.safeParse(JSON.parse(raw));
      if (!parsed.success) throw new Error('保存的登录会话已损坏，请重新登录');
      this.tokens = parsed.data;
      const workspace = this.tokens.workspaces.find((item) => item.id === this.tokens?.workspaceId) ?? null;
      this.publish({
        status: 'ready',
        user: {
          id: this.tokens.userId,
          email: this.tokens.email,
          displayName: this.tokens.displayName,
        },
        workspace,
        workspaces: this.tokens.workspaces,
        expiresAt: this.tokens.cbrExpiresAt,
        error: null,
      });
      if (!isBusinessTokenFresh(this.tokens.cbrExpiresAt, this.now())) {
        await this.getValidAccessToken();
      }
      return this.state;
    } catch (error) {
      await this.options.secrets.delete(TOKEN_KEY);
      this.tokens = null;
      return this.publish({ ...initialAuthState(), status: 'expired', error: errorMessage(error) });
    }
  }

  beginLogin(): Promise<AuthSessionState> {
    if (this.loginPromise) return this.loginPromise;
    if (this.pending) return Promise.resolve(this.state);
    this.loginPromise = this.startLogin().finally(() => {
      this.loginPromise = null;
    });
    return this.loginPromise;
  }

  private async startLogin(): Promise<AuthSessionState> {
    this.publish({ ...initialAuthState(), status: 'authenticating' });
    try {
      this.pending = await this.options.oidc.beginLogin();
      await this.options.openAuthorizationUrl(this.pending.url);
      return this.state;
    } catch (error) {
      this.pending = null;
      return this.fail(error);
    }
  }

  async handleCallback(callbackUrl: string): Promise<AuthSessionState> {
    if (!this.pending) return this.fail(new Error('登录流程已过期，请重新发起登录'));
    let expected: OidcAuthorization;
    try {
      parseAuthCallback(callbackUrl, this.pending.state);
      expected = this.pending;
    } catch (error) {
      this.pending = null;
      return this.fail(error);
    }

    try {
      const oidcTokens = await this.options.oidc.completeLogin(callbackUrl, expected);
      const directory = await this.loadDirectory(oidcTokens.accessToken);
      const preferred =
        directory.workspaces.find((item) => item.type === 'personal') ?? directory.workspaces[0];
      if (!preferred) throw new Error('账号没有可用空间');
      await this.establishSession(oidcTokens, directory.user, directory.workspaces, preferred);
      this.pending = null;
      return this.state;
    } catch (error) {
      this.pending = null;
      return this.fail(error);
    }
  }

  async selectWorkspace(workspaceId: string): Promise<AuthSessionState> {
    if (!this.tokens) return this.fail(new Error('请先登录'));
    const workspace = this.tokens.workspaces.find((item) => item.id === workspaceId);
    if (!workspace) return this.fail(new Error('无权选择该空间'));
    try {
      const hydraAccessToken = await this.validHydraToken();
      const exchanged = await this.exchange(hydraAccessToken, workspace);
      this.tokens = { ...this.tokens, ...exchanged, workspaceId };
      await this.persist();
      return this.publish({ ...this.state, workspace, expiresAt: exchanged.cbrExpiresAt, error: null });
    } catch (error) {
      return this.fail(error);
    }
  }

  async getValidAccessToken(): Promise<string> {
    if (!this.tokens) throw new Error('尚未登录');
    if (isBusinessTokenFresh(this.tokens.cbrExpiresAt, this.now())) {
      return this.tokens.cbrAccessToken;
    }
    if (this.refreshPromise) return this.refreshPromise;
    this.refreshPromise = this.refreshBusinessToken().finally(() => {
      this.refreshPromise = null;
    });
    return this.refreshPromise;
  }

  async logout(): Promise<AuthSessionState> {
    this.tokens = null;
    this.pending = null;
    await this.options.secrets.delete(TOKEN_KEY);
    return this.publish(initialAuthState());
  }

  private async refreshBusinessToken(): Promise<string> {
    if (!this.tokens) throw new Error('尚未登录');
    const hydraAccessToken = await this.validHydraToken(true);
    const workspace = this.tokens.workspaces.find((item) => item.id === this.tokens?.workspaceId);
    if (!workspace) throw new Error('登录空间已失效，请重新登录');
    const exchanged = await this.exchange(hydraAccessToken, workspace);
    this.tokens = { ...this.tokens, ...exchanged };
    await this.persist();
    this.publish({ ...this.state, expiresAt: exchanged.cbrExpiresAt, error: null });
    return exchanged.cbrAccessToken;
  }

  private async validHydraToken(forceRefresh = false): Promise<string> {
    if (!this.tokens) throw new Error('尚未登录');
    const expiresAt = this.tokens.hydraExpiresAt;
    const fresh = typeof expiresAt !== 'number' || isBusinessTokenFresh(expiresAt, this.now());
    if ((!forceRefresh && fresh) || !this.tokens.hydraRefreshToken) return this.tokens.hydraAccessToken;
    try {
      const refreshed = await this.options.oidc.refresh(this.tokens.hydraRefreshToken);
      this.tokens.hydraAccessToken = refreshed.accessToken;
      this.tokens.hydraRefreshToken = refreshed.refreshToken ?? this.tokens.hydraRefreshToken;
      if (refreshed.expiresIn) this.tokens.hydraExpiresAt = this.now() + refreshed.expiresIn * 1000;
      await this.persist();
      return refreshed.accessToken;
    } catch {
      // 仍尝试一次现有 access token；兑换端点会明确判定它是否有效。
      return this.tokens.hydraAccessToken;
    }
  }

  private async establishSession(
    oidcTokens: OidcTokens,
    user: { id: string; email?: string; displayName?: string },
    workspaces: AuthWorkspace[],
    workspace: AuthWorkspace,
  ): Promise<void> {
    const exchanged = await this.exchange(oidcTokens.accessToken, workspace);
    this.tokens = {
      hydraAccessToken: oidcTokens.accessToken,
      hydraRefreshToken: oidcTokens.refreshToken,
      hydraExpiresAt: oidcTokens.expiresIn ? this.now() + oidcTokens.expiresIn * 1000 : undefined,
      ...exchanged,
      userId: user.id,
      email: user.email,
      displayName: user.displayName,
      workspaceId: workspace.id,
      workspaces,
    };
    await this.persist();
    this.publish({
      status: 'ready',
      user,
      workspace,
      workspaces,
      expiresAt: exchanged.cbrExpiresAt,
      error: null,
    });
  }

  private async exchange(hydraAccessToken: string, workspace: AuthWorkspace) {
    const exchange = this.options.exchange ?? ((input) => exchangeProductToken(this.authClient(), input));
    const result = await exchange({
      hydraAccessToken,
      tenantId: workspace.id,
    });
    return {
      cbrAccessToken: result.accessToken,
      cbrExpiresAt: this.now() + result.expiresIn * 1000,
    };
  }

  private async loadDirectory(hydraAccessToken: string) {
    if (this.options.loadWorkspaces) return this.options.loadWorkspaces(hydraAccessToken);
    return fetchWorkspaces(this.authClient(), hydraAccessToken);
  }

  private authClient(): AuthClientOptions {
    if (!this.options.authClient) throw new Error('统一登录中心地址未配置');
    return this.options.authClient;
  }

  private async persist(): Promise<void> {
    if (this.tokens) await this.options.secrets.set(TOKEN_KEY, JSON.stringify(this.tokens));
  }

  private fail(error: unknown): AuthSessionState {
    return this.publish({ ...this.state, status: 'error', error: errorMessage(error) });
  }

  private setState(state: AuthSessionState): void {
    this.state = state;
  }

  private publish(state: AuthSessionState): AuthSessionState {
    this.setState(state);
    this.options.onState?.(state);
    return state;
  }
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
