import { z } from 'zod';

export const AUTH_SCOPES = ['cbr:read', 'cbr:write', 'cbr:execute'] as const;

export const AuthWorkspaceTypeSchema = z.enum(['personal', 'team']);
export const AuthWorkspaceRoleSchema = z.enum(['owner', 'admin', 'member']);
export const AuthSessionStatusSchema = z.enum(['signed-out', 'authenticating', 'ready', 'expired', 'error']);

export const AuthUserSchema = z.object({
  id: z.string().min(1),
  email: z.string().optional(),
  displayName: z.string().optional(),
});

export const AuthWorkspaceSchema = z.object({
  id: z.string().min(1),
  type: AuthWorkspaceTypeSchema,
  name: z.string().min(1),
  slug: z.string().min(1),
  role: AuthWorkspaceRoleSchema,
});

export const WorkspaceDirectorySchema = z.object({
  user: AuthUserSchema,
  personal_tenant_id: z.string().optional(),
  workspaces: z.array(AuthWorkspaceSchema),
});

export const ProductTokenResponseSchema = z.object({
  access_token: z.string().min(1),
  token_type: z.string().min(1),
  expires_in: z.number().int().positive(),
  tenant_id: z.string().min(1),
  user_id: z.string().min(1),
  scope: z.string(),
});

export const AuthSessionStateSchema = z.object({
  status: AuthSessionStatusSchema,
  user: AuthUserSchema.nullable(),
  workspace: AuthWorkspaceSchema.nullable(),
  workspaces: z.array(AuthWorkspaceSchema),
  expiresAt: z.number().int().nullable(),
  error: z.string().nullable(),
});

export const StoredAuthTokensSchema = z.object({
  hydraAccessToken: z.string().min(1),
  hydraRefreshToken: z.string().optional(),
  hydraExpiresAt: z.number().int().optional(),
  cbrAccessToken: z.string().min(1),
  cbrExpiresAt: z.number().int(),
  userId: z.string().min(1),
  email: z.string().optional(),
  displayName: z.string().optional(),
  workspaceId: z.string().min(1),
  workspaces: z.array(AuthWorkspaceSchema),
});

export type AuthUser = z.infer<typeof AuthUserSchema>;
export type AuthWorkspace = z.infer<typeof AuthWorkspaceSchema>;
export type AuthSessionState = z.infer<typeof AuthSessionStateSchema>;
export type StoredAuthTokens = z.infer<typeof StoredAuthTokensSchema>;
