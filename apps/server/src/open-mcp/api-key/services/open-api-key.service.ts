import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { addDays } from 'date-fns';
import type { StringValue } from 'ms';
import { User, Workspace } from '@docmost/db/types/entity.types';
import { UserRepo } from '@docmost/db/repos/user/user.repo';
import { WorkspaceRepo } from '@docmost/db/repos/workspace/workspace.repo';
import { TokenService } from '../../../core/auth/services/token.service';
import { JwtApiKeyPayload, JwtType } from '../../../core/auth/dto/jwt-payload';
import WorkspaceAbilityFactory from '../../../core/casl/abilities/workspace-ability.factory';
import {
  WorkspaceCaslAction,
  WorkspaceCaslSubject,
} from '../../../core/casl/interfaces/workspace-ability.type';
import { isUserDisabled } from '../../../common/helpers';
import { AuditEvent, AuditResource } from '../../../common/events/audit-events';
import {
  AUDIT_SERVICE,
  IAuditService,
} from '../../../integrations/audit/audit.service';
import {
  IOpenApiKeyValidator,
  MCP_SCOPES,
  McpScope,
  ValidatedApiKeyResult,
} from '../../open-mcp.interfaces';
import { ApiKeySummary, OpenApiKeyRepo } from '../repos/open-api-key.repo';
import {
  CreateApiKeyDto,
  ListApiKeysDto,
  RevokeApiKeyDto,
  UpdateApiKeyDto,
} from '../dto/open-api-key.dto';

@Injectable()
export class OpenApiKeyService implements IOpenApiKeyValidator {
  constructor(
    private readonly apiKeyRepo: OpenApiKeyRepo,
    private readonly userRepo: UserRepo,
    private readonly workspaceRepo: WorkspaceRepo,
    private readonly tokenService: TokenService,
    private readonly workspaceAbility: WorkspaceAbilityFactory,
    @Inject(AUDIT_SERVICE) private readonly auditService: IAuditService,
  ) {}

  async listApiKeys(user: User, workspace: Workspace, dto: ListApiKeysDto) {
    const ability = this.workspaceAbility.createForUser(user, workspace);

    if (dto.adminView === true) {
      if (!ability.can(WorkspaceCaslAction.Manage, WorkspaceCaslSubject.API)) {
        throw new ForbiddenException();
      }

      return this.apiKeyRepo.findPaginated({
        workspaceId: workspace.id,
        adminView: true,
        pagination: dto,
      });
    }

    return this.apiKeyRepo.findPaginated({
      workspaceId: workspace.id,
      creatorId: user.id,
      adminView: dto.adminView,
      pagination: dto,
    });
  }

  async createApiKey(user: User, workspace: Workspace, dto: CreateApiKeyDto) {
    const restrictToAdmins = Boolean(
      (workspace.settings as Record<string, any>)?.api?.restrictToAdmins,
    );
    const ability = this.workspaceAbility.createForUser(user, workspace);

    if (restrictToAdmins) {
      if (!ability.can(WorkspaceCaslAction.Manage, WorkspaceCaslSubject.API)) {
        throw new ForbiddenException(
          'API key creation is restricted to workspace admins',
        );
      }
    } else if (
      !ability.can(WorkspaceCaslAction.Create, WorkspaceCaslSubject.API) &&
      !ability.can(WorkspaceCaslAction.Manage, WorkspaceCaslSubject.API)
    ) {
      throw new ForbiddenException();
    }

    const trimmedName = typeof dto.name === 'string' ? dto.name.trim() : '';
    if (!trimmedName || trimmedName.length > 100) {
      throw new BadRequestException('Invalid API key name');
    }

    let expiresAt: Date | null = null;
    let expiresIn: StringValue | number = '100y';

    if (dto.expiresAt !== undefined && dto.expiresAt !== null) {
      const now = new Date();
      const expiresDate = new Date(dto.expiresAt);
      const maxAllowed = addDays(now, 365 * 3 + 1);

      if (
        Number.isNaN(expiresDate.getTime()) ||
        expiresDate.getTime() <= now.getTime() ||
        expiresDate.getTime() > maxAllowed.getTime()
      ) {
        throw new BadRequestException('Invalid expiration date');
      }

      expiresAt = expiresDate;
      expiresIn = Math.max(
        1,
        Math.floor((expiresDate.getTime() - Date.now()) / 1000),
      );
    }

    let scopes: McpScope[] = ['read', 'write'];
    if (dto.scopes !== undefined) {
      const normalized = this.normalizeScopes(dto.scopes, false);
      if (normalized.length === 0) {
        throw new BadRequestException('Invalid API key scopes');
      }
      scopes = normalized;
    }

    const apiKey = await this.apiKeyRepo.insertApiKey({
      name: trimmedName,
      scopes: JSON.stringify(scopes) as any,
      creatorId: user.id,
      workspaceId: workspace.id,
      expiresAt,
    });

    const token = await this.tokenService.generateApiToken({
      apiKeyId: apiKey.id,
      user,
      workspaceId: workspace.id,
      expiresIn,
    });

    const resolvedScopes = this.normalizeScopes(apiKey.scopes ?? scopes, true);

    await this.auditService.log({
      event: AuditEvent.API_KEY_CREATED,
      resourceType: AuditResource.API_KEY,
      resourceId: apiKey.id,
      metadata: { name: apiKey.name, scopes: resolvedScopes },
    });

    return {
      id: apiKey.id,
      name: apiKey.name,
      scopes: resolvedScopes,
      token,
      creatorId: apiKey.creatorId,
      workspaceId: apiKey.workspaceId,
      expiresAt: apiKey.expiresAt ?? null,
      lastUsedAt: apiKey.lastUsedAt ?? null,
      createdAt: apiKey.createdAt,
      updatedAt: apiKey.updatedAt,
      creator: {
        id: user.id,
        name: user.name,
        avatarUrl: user.avatarUrl,
      },
    };
  }

  async updateApiKey(
    user: User,
    workspace: Workspace,
    dto: UpdateApiKeyDto,
  ): Promise<ApiKeySummary> {
    const apiKey = await this.apiKeyRepo.findActiveById(
      dto.apiKeyId,
      workspace.id,
    );

    if (!apiKey) {
      throw new NotFoundException('API key not found');
    }

    const ability = this.workspaceAbility.createForUser(user, workspace);
    if (
      apiKey.creatorId !== user.id &&
      !ability.can(WorkspaceCaslAction.Manage, WorkspaceCaslSubject.API)
    ) {
      throw new ForbiddenException();
    }

    const trimmedName = typeof dto.name === 'string' ? dto.name.trim() : '';
    if (!trimmedName || trimmedName.length > 100) {
      throw new BadRequestException('Invalid API key name');
    }

    const updated = await this.apiKeyRepo.updateApiKey(
      dto.apiKeyId,
      workspace.id,
      { name: trimmedName },
    );

    if (!updated) {
      throw new NotFoundException('API key not found');
    }

    await this.auditService.log({
      event: AuditEvent.API_KEY_UPDATED,
      resourceType: AuditResource.API_KEY,
      resourceId: dto.apiKeyId,
      metadata: { name: trimmedName },
    });

    const {
      deletedAt: _deletedAt,
      token: _token,
      ...summary
    } = updated as ApiKeySummary & { deletedAt?: unknown; token?: unknown };

    return summary;
  }

  async revokeApiKey(user: User, workspace: Workspace, dto: RevokeApiKeyDto) {
    const apiKey = await this.apiKeyRepo.findActiveById(
      dto.apiKeyId,
      workspace.id,
    );

    if (!apiKey) {
      throw new NotFoundException('API key not found');
    }

    const ability = this.workspaceAbility.createForUser(user, workspace);
    if (
      apiKey.creatorId !== user.id &&
      !ability.can(WorkspaceCaslAction.Manage, WorkspaceCaslSubject.API)
    ) {
      throw new ForbiddenException();
    }

    await this.apiKeyRepo.softDeleteApiKey(dto.apiKeyId, workspace.id);

    await this.auditService.log({
      event: AuditEvent.API_KEY_DELETED,
      resourceType: AuditResource.API_KEY,
      resourceId: dto.apiKeyId,
      metadata: { name: apiKey.name },
    });

    return { success: true };
  }

  async validateApiKey(
    payload: JwtApiKeyPayload,
  ): Promise<ValidatedApiKeyResult> {
    if (
      !payload ||
      payload.type !== JwtType.API_KEY ||
      !payload.apiKeyId ||
      !payload.sub ||
      !payload.workspaceId
    ) {
      throw new UnauthorizedException('Invalid API key token');
    }

    const apiKey = await this.apiKeyRepo.findActiveById(
      payload.apiKeyId,
      payload.workspaceId,
    );

    if (!apiKey || apiKey.creatorId !== payload.sub) {
      throw new UnauthorizedException('Invalid or revoked API key');
    }

    if (
      apiKey.expiresAt &&
      new Date(apiKey.expiresAt).getTime() <= Date.now()
    ) {
      throw new UnauthorizedException('API key has expired');
    }

    const [workspace, user] = await Promise.all([
      this.workspaceRepo.findById(payload.workspaceId),
      this.userRepo.findById(payload.sub, payload.workspaceId),
    ]);

    if (!workspace || workspace.deletedAt || !user || isUserDisabled(user)) {
      throw new UnauthorizedException('User or workspace is inactive');
    }

    await this.apiKeyRepo.touchLastUsedAt(apiKey.id, payload.workspaceId);
    this.auditService.setActorType('api_key');

    const scopes = this.normalizeScopes(
      apiKey.scopes,
      apiKey.scopes === undefined || apiKey.scopes === null,
    );

    return {
      user,
      workspace,
      apiKeyId: apiKey.id,
      apiKey: {
        id: apiKey.id,
        scopes,
      },
    };
  }

  private normalizeScopes(
    rawScopes: unknown,
    defaultWhenUnset: boolean,
  ): McpScope[] {
    if (rawScopes === undefined || rawScopes === null) {
      return defaultWhenUnset ? ['read', 'write'] : [];
    }

    let parsed = rawScopes;
    if (typeof parsed === 'string') {
      try {
        parsed = JSON.parse(parsed);
      } catch {
        return [];
      }
    }

    if (!Array.isArray(parsed)) {
      return [];
    }

    const allowed = new Set<string>(MCP_SCOPES);
    const selected = new Set<McpScope>();
    for (const item of parsed) {
      if (typeof item === 'string' && allowed.has(item)) {
        selected.add(item as McpScope);
      }
    }
    return MCP_SCOPES.filter((scope) => selected.has(scope));
  }
}
