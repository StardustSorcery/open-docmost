import { User, Workspace } from '@docmost/db/types/entity.types';
import {
  JwtApiKeyPayload,
  JwtOAuthPayload,
  JwtType,
} from '../core/auth/dto/jwt-payload';

/**
 * Dependency Injection token for the clean-room Personal API Key validator.
 * Provided by OpenApiKeyModule and consumed by JwtStrategy & OpenMcpAuthService.
 */
export const OPEN_API_KEY_VALIDATOR = Symbol('OPEN_API_KEY_VALIDATOR');

/**
 * Dependency Injection token for the clean-room OAuth 2.1 access token validator.
 * Provided by OpenOAuthModule and consumed by JwtStrategy & OpenMcpAuthService.
 */
export const OPEN_OAUTH_VALIDATOR = Symbol('OPEN_OAUTH_VALIDATOR');

/**
 * Supported OAuth 2.1 / MCP permission scopes.
 */
export const MCP_SCOPES = ['read', 'write'] as const;

export type McpScope = (typeof MCP_SCOPES)[number];

/**
 * Validated credential types accepted by the /mcp Streamable HTTP endpoint.
 * Interactive browser session cookies (JwtType.ACCESS) are intentionally excluded.
 */
export type McpAuthType = JwtType.API_KEY | JwtType.OAUTH_ACCESS;

/**
 * Result returned by IOpenApiKeyValidator.validateApiKey.
 * Compatible with JwtStrategy.validateApiKey (`{ user, workspace, ... }`).
 */
export interface ValidatedApiKeyResult {
  user: User;
  workspace: Workspace;
  apiKeyId: string;
  apiKey?: {
    id: string;
    scopes: McpScope[];
  };
}

/**
 * Contract implemented by OpenApiKeyService for runtime JWT API key verification.
 */
export interface IOpenApiKeyValidator {
  validateApiKey(payload: JwtApiKeyPayload): Promise<ValidatedApiKeyResult>;
}

/**
 * Optional request context passed to IOpenOAuthValidator.validateOAuthToken.
 */
export interface OAuthValidateContext {
  workspaceId?: string | null;
  host?: string;
}

/**
 * Result returned by IOpenOAuthValidator.validateOAuthToken.
 * Matches the `{ user, workspace, oauth: { grantId, scopes } }` shape expected by JwtAuthGuard.
 */
export interface ValidatedOAuthResult {
  user: User;
  workspace: Workspace;
  oauth: {
    grantId: string;
    clientId: string;
    scopes: McpScope[];
  };
}

/**
 * Contract implemented by OpenOAuthService for runtime OAuth 2.1 access token verification.
 */
export interface IOpenOAuthValidator {
  validateOAuthToken(
    payload: JwtOAuthPayload,
    context?: OAuthValidateContext,
  ): Promise<ValidatedOAuthResult>;
}

/**
 * Request-scoped authentication and authorization context passed into
 * OpenMcpServerFactory and OpenMcpToolsService on each /mcp invocation.
 */
export interface McpAuthContext {
  user: User;
  workspace: Workspace;
  authType: McpAuthType;
  scopes: McpScope[];
  token: string;
  expiresAt?: number;
  apiKeyId?: string;
  grantId?: string;
  clientId?: string;
}
