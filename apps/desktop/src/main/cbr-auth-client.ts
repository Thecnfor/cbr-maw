import { type AuthWorkspace, ProductTokenResponseSchema, WorkspaceDirectorySchema } from '@cbr-maw/contracts';

export interface AuthClientOptions {
  authBaseUrl: string;
  fetch?: typeof fetch;
}

export type WorkspaceDirectory = {
  user: { id: string; email?: string; displayName?: string };
  workspaces: AuthWorkspace[];
};

export interface ProductToken {
  accessToken: string;
  expiresIn: number;
  tenantId: string;
  userId: string;
  scopes: string[];
}

export async function fetchWorkspaces(
  options: AuthClientOptions,
  hydraAccessToken: string,
): Promise<WorkspaceDirectory> {
  const body = await requestJson(options, '/auth/product/workspaces', {
    headers: { Authorization: `Bearer ${hydraAccessToken}` },
  });
  const parsed = WorkspaceDirectorySchema.safeParse(body);
  if (!parsed.success)
    throw new Error(
      `统一登录中心返回的 workspaces 目录格式不正确：${parsed.error.issues[0]?.path.join('.') || 'unknown'}`,
    );
  return { user: parsed.data.user, workspaces: parsed.data.workspaces };
}

export async function exchangeProductToken(
  options: AuthClientOptions,
  input: { hydraAccessToken: string; tenantId: string },
): Promise<ProductToken> {
  const body = await requestJson(options, '/auth/product/token', {
    method: 'POST',
    body: JSON.stringify({
      hydra_token: input.hydraAccessToken,
      product_code: 'cbr',
      tenant_id: input.tenantId,
      scope: 'cbr:read cbr:write cbr:execute',
    }),
  });
  const parsed = ProductTokenResponseSchema.safeParse(body);
  if (!parsed.success) throw new Error('统一登录中心返回的 CBR 业务凭证格式不正确（需要 expires_in）');
  if (parsed.data.tenant_id !== input.tenantId) throw new Error('业务凭证空间与所选空间不一致');
  return {
    accessToken: parsed.data.access_token,
    expiresIn: parsed.data.expires_in,
    tenantId: parsed.data.tenant_id,
    userId: parsed.data.user_id,
    scopes: parsed.data.scope.split(/\s+/).filter(Boolean),
  };
}

async function requestJson(
  options: AuthClientOptions,
  path: string,
  init: RequestInit = {},
): Promise<unknown> {
  const fetchImpl = options.fetch ?? fetch;
  const base = options.authBaseUrl.replace(/\/$/, '');
  const response = await fetchImpl(`${base}${path}`, {
    ...init,
    headers: {
      accept: 'application/json',
      ...(init.body ? { 'content-type': 'application/json' } : {}),
      ...init.headers,
    },
  });
  const body: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    const detail =
      body && typeof body === 'object' && 'detail' in body && typeof body.detail === 'string'
        ? body.detail
        : `认证请求失败（${response.status}）`;
    throw new Error(detail);
  }
  return body;
}
