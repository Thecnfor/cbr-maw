import * as client from 'openid-client';

export interface OidcConfig {
  issuerUrl: string;
  clientId: string;
  redirectUri: string;
}

export interface OidcAuthorization {
  url: URL;
  state: string;
  codeVerifier: string;
}

export interface OidcTokens {
  accessToken: string;
  refreshToken?: string;
  expiresIn?: number;
  idToken?: string;
}

export class OidcClient {
  private configuration: client.Configuration | null = null;

  constructor(private readonly config: OidcConfig) {}

  private async discovery(): Promise<client.Configuration> {
    if (!this.configuration) {
      const issuer = new URL(this.config.issuerUrl);
      const localHttp = issuer.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(issuer.hostname);
      this.configuration = await client.discovery(
        issuer,
        this.config.clientId,
        undefined,
        undefined,
        localHttp ? { execute: [client.allowInsecureRequests] } : undefined,
      );
    }
    return this.configuration;
  }

  async beginLogin(): Promise<OidcAuthorization> {
    const config = await this.discovery();
    const codeVerifier = client.randomPKCECodeVerifier();
    const codeChallenge = await client.calculatePKCECodeChallenge(codeVerifier);
    const state = client.randomState();
    const url = client.buildAuthorizationUrl(config, {
      redirect_uri: this.config.redirectUri,
      response_type: 'code',
      scope: 'openid offline_access profile email',
      audience: 'cbr-api',
      state,
      code_challenge: codeChallenge,
      code_challenge_method: 'S256',
    });
    return { url, state, codeVerifier };
  }

  async completeLogin(callbackUrl: string, expected: OidcAuthorization): Promise<OidcTokens> {
    const config = await this.discovery();
    const tokens = await client.authorizationCodeGrant(config, new URL(callbackUrl), {
      expectedState: expected.state,
      pkceCodeVerifier: expected.codeVerifier,
    });
    return normalizeTokens(tokens);
  }

  async refresh(refreshToken: string): Promise<OidcTokens> {
    const config = await this.discovery();
    const tokens = await client.refreshTokenGrant(config, refreshToken);
    return normalizeTokens(tokens);
  }
}

function normalizeTokens(tokens: client.TokenEndpointResponse): OidcTokens {
  return {
    accessToken: tokens.access_token,
    refreshToken: tokens.refresh_token,
    expiresIn: tokens.expires_in,
    idToken: tokens.id_token,
  };
}
