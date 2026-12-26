import {
  Inject,
  Injectable,
  Optional,
  UnauthorizedException,
} from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { FastifyRequest } from 'fastify';
import * as jwt from 'jsonwebtoken';
import { Feature } from '../../../common/features';
import {
  JwtApiKeyPayload,
  JwtOAuthPayload,
  JwtType,
} from '../../../core/auth/dto/jwt-payload';
import { WorkspaceRepo } from '@docmost/db/repos/workspace/workspace.repo';
import {
  AUDIT_SERVICE,
  IAuditService,
} from '../../../integrations/audit/audit.service';
import { DomainService } from '../../../integrations/environment/domain.service';
import { EnvironmentService } from '../../../integrations/environment/environment.service';
import { LicenseCheckService } from '../../../integrations/environment/license-check.service';
import {
  IOpenApiKeyValidator,
  IOpenOAuthValidator,
  McpAuthContext,
  McpScope,
  OPEN_API_KEY_VALIDATOR,
  OPEN_OAUTH_VALIDATOR,
} from '../../open-mcp.interfaces';

export interface McpAuthFailure {
  ok: false;
  status: number;
  headers?: Record<string, string>;
  body: {
    error: string;
    error_description: string;
  };
}

export interface McpAuthSuccess {
  ok: true;
  authContext: McpAuthContext;
}

export type McpAuthResult = McpAuthSuccess | McpAuthFailure;

export function isMcpAuthFailure(
  result: McpAuthResult,
): result is McpAuthFailure {
  return !result.ok;
}

export function isMcpAuthSuccess(
  result: McpAuthResult,
): result is McpAuthSuccess {
  return result.ok;
}

@Injectable()
export class OpenMcpAuthService {
  constructor(
    private readonly workspaceRepo: WorkspaceRepo,
    private readonly licenseCheckService: LicenseCheckService,
    private readonly domainService: DomainService,
    private readonly environmentService: EnvironmentService,
    private readonly moduleRef: ModuleRef,
    @Inject(AUDIT_SERVICE) private readonly auditService: IAuditService,
    @Optional()
    @Inject(OPEN_API_KEY_VALIDATOR)
    private readonly apiKeyValidator?: IOpenApiKeyValidator,
    @Optional()
    @Inject(OPEN_OAUTH_VALIDATOR)
    private readonly oauthValidator?: IOpenOAuthValidator,
  ) {}

  async authenticate(req: FastifyRequest): Promise<McpAuthResult> {
    const workspaceId = (req.raw as any)?.workspaceId as
      | string
      | null
      | undefined;
    if (!workspaceId) {
      return {
        ok: false,
        status: 404,
        body: {
          error: 'not_found',
          error_description: 'Workspace not found',
        },
      };
    }

    const workspace = await this.workspaceRepo.findById(workspaceId, {
      withLicenseKey: true,
    });
    if (!workspace || workspace.deletedAt) {
      return {
        ok: false,
        status: 404,
        body: {
          error: 'not_found',
          error_description: 'Workspace not found',
        },
      };
    }

    const mcpSettingEnabled = Boolean((workspace.settings as any)?.ai?.mcp);
    const hasMcpFeature = this.licenseCheckService.hasFeature(
      workspace.licenseKey,
      Feature.MCP,
      workspace.plan,
    );
    if (!mcpSettingEnabled || !hasMcpFeature) {
      return {
        ok: false,
        status: 403,
        body: {
          error: 'mcp_disabled',
          error_description: 'MCP server is disabled for this workspace',
        },
      };
    }

    const baseUrl = this.domainService
      .getWorkspaceUrl(workspace)
      .replace(/\/+$/, '');
    const resourceMetadataUrl = `${baseUrl}/.well-known/oauth-protected-resource/mcp`;

    // Strictly Bearer-only extraction — never inspect cookies!
    const rawAuthHeader = req.headers?.authorization;
    const bearerMatch =
      typeof rawAuthHeader === 'string'
        ? rawAuthHeader.match(/^Bearer\s+(.+)$/i)
        : null;
    const token = bearerMatch?.[1]?.trim();

    if (!token) {
      return {
        ok: false,
        status: 401,
        headers: {
          'WWW-Authenticate': `Bearer resource_metadata="${resourceMetadataUrl}"`,
        },
        body: {
          error: 'unauthorized',
          error_description: 'Bearer token required',
        },
      };
    }

    let decoded: Record<string, any>;
    try {
      const verified = jwt.verify(
        token,
        this.environmentService.getAppSecret(),
      );
      if (!verified || typeof verified !== 'object') {
        return this.buildInvalidTokenFailure(
          resourceMetadataUrl,
          'Invalid or expired token',
        );
      }
      decoded = verified as Record<string, any>;
    } catch {
      return this.buildInvalidTokenFailure(
        resourceMetadataUrl,
        'Invalid or expired token',
      );
    }

    if (decoded.workspaceId !== workspace.id) {
      return this.buildInvalidTokenFailure(
        resourceMetadataUrl,
        'Invalid or expired token',
      );
    }

    const expiresAt = typeof decoded.exp === 'number' ? decoded.exp : undefined;

    if (decoded.type === JwtType.API_KEY) {
      const enforceMcpOauth = Boolean(
        (workspace.settings as any)?.ai?.enforceMcpOauth,
      );
      if (enforceMcpOauth) {
        return this.buildInvalidTokenFailure(
          resourceMetadataUrl,
          'OAuth authentication is enforced for MCP in this workspace',
        );
      }

      const validator =
        this.apiKeyValidator ??
        this.resolveOptional<IOpenApiKeyValidator>(OPEN_API_KEY_VALIDATOR);
      if (!validator) {
        return this.buildInvalidTokenFailure(
          resourceMetadataUrl,
          'Invalid or expired token',
        );
      }

      try {
        const validated = await validator.validateApiKey(
          decoded as JwtApiKeyPayload,
        );
        const resolvedScopes: McpScope[] = validated.apiKey
          ? (validated.apiKey.scopes ?? []).filter(
              (scope): scope is McpScope =>
                scope === 'read' || scope === 'write',
            )
          : ['read', 'write'];

        if (resolvedScopes.length === 0) {
          return {
            ok: false,
            status: 403,
            headers: {
              'WWW-Authenticate': `Bearer error="insufficient_scope", scope="read", resource_metadata="${resourceMetadataUrl}"`,
            },
            body: {
              error: 'insufficient_scope',
              error_description: 'At least read scope is required',
            },
          };
        }

        this.auditService?.setActorId(validated.user.id);
        this.auditService?.setActorType('api_key');

        return {
          ok: true,
          authContext: {
            user: validated.user,
            workspace,
            authType: JwtType.API_KEY,
            scopes: resolvedScopes,
            token,
            expiresAt,
            apiKeyId: validated.apiKeyId,
          },
        };
      } catch (err) {
        if (err instanceof UnauthorizedException) {
          return this.buildInvalidTokenFailure(
            resourceMetadataUrl,
            err.message || 'Invalid or expired token',
          );
        }
        throw err;
      }
    }

    if (decoded.type === JwtType.OAUTH_ACCESS) {
      const validator =
        this.oauthValidator ??
        this.resolveOptional<IOpenOAuthValidator>(OPEN_OAUTH_VALIDATOR);
      if (!validator) {
        return this.buildInvalidTokenFailure(
          resourceMetadataUrl,
          'Invalid or expired token',
        );
      }

      try {
        const validated = await validator.validateOAuthToken(
          decoded as JwtOAuthPayload,
          {
            workspaceId: workspace.id,
            host: req.headers?.host,
          },
        );

        const validScopes = (validated.oauth?.scopes ?? []).filter(
          (scope): scope is McpScope => scope === 'read' || scope === 'write',
        );
        if (validScopes.length === 0) {
          return {
            ok: false,
            status: 403,
            headers: {
              'WWW-Authenticate': `Bearer error="insufficient_scope", scope="read", resource_metadata="${resourceMetadataUrl}"`,
            },
            body: {
              error: 'insufficient_scope',
              error_description: 'At least read scope is required',
            },
          };
        }

        this.auditService?.setActorId(validated.user.id);
        this.auditService?.setActorType('user');

        return {
          ok: true,
          authContext: {
            user: validated.user,
            workspace,
            authType: JwtType.OAUTH_ACCESS,
            scopes: validScopes,
            token,
            expiresAt,
            grantId: validated.oauth.grantId,
            clientId: validated.oauth.clientId,
          },
        };
      } catch (err) {
        if (err instanceof UnauthorizedException) {
          return this.buildInvalidTokenFailure(
            resourceMetadataUrl,
            err.message || 'Invalid or expired token',
          );
        }
        throw err;
      }
    }

    // Reject JwtType.ACCESS interactive session tokens and any other token types
    return this.buildInvalidTokenFailure(
      resourceMetadataUrl,
      'Invalid or expired token',
    );
  }

  private resolveOptional<T>(token: symbol): T | undefined {
    try {
      return this.moduleRef?.get<T>(token, { strict: false });
    } catch {
      return undefined;
    }
  }

  private buildInvalidTokenFailure(
    resourceMetadataUrl: string,
    description: string,
  ): McpAuthFailure {
    const safeHeaderDesc = description.replace(/["\\\r\n]/g, '');
    return {
      ok: false,
      status: 401,
      headers: {
        'WWW-Authenticate': `Bearer error="invalid_token", error_description="${safeHeaderDesc}", resource_metadata="${resourceMetadataUrl}"`,
      },
      body: {
        error: 'invalid_token',
        error_description: description,
      },
    };
  }
}
