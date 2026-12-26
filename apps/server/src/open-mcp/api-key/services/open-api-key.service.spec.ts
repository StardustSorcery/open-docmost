import {
  BadRequestException,
  ForbiddenException,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { addDays } from 'date-fns';
import {
  CamelCasePlugin,
  CompiledQuery,
  DatabaseConnection,
  Driver,
  Kysely,
  PostgresAdapter,
  PostgresIntrospector,
  PostgresQueryCompiler,
  QueryResult,
} from 'kysely';
import { DB } from '@docmost/db/types/db';
import { KyselyDB } from '@docmost/db/types/kysely.types';
import { User, Workspace } from '@docmost/db/types/entity.types';
import { UserRepo } from '@docmost/db/repos/user/user.repo';
import { WorkspaceRepo } from '@docmost/db/repos/workspace/workspace.repo';
import { TokenService } from '../../../core/auth/services/token.service';
import { JwtApiKeyPayload, JwtType } from '../../../core/auth/dto/jwt-payload';
import WorkspaceAbilityFactory from '../../../core/casl/abilities/workspace-ability.factory';
import { UserRole } from '../../../common/helpers/types/permission';
import { AuditEvent, AuditResource } from '../../../common/events/audit-events';
import { IAuditService } from '../../../integrations/audit/audit.service';
import { IOpenApiKeyValidator } from '../../open-mcp.interfaces';
import { OpenApiKeyService } from '../services/open-api-key.service';
import { OpenApiKeyRepo } from '../repos/open-api-key.repo';
import {
  CreateApiKeyDto,
  ListApiKeysDto,
  RevokeApiKeyDto,
  UpdateApiKeyDto,
} from '../dto/open-api-key.dto';

describe('OpenApiKeyService', () => {
  let service: OpenApiKeyService;
  let apiKeyRepo: jest.Mocked<OpenApiKeyRepo>;
  let userRepo: jest.Mocked<UserRepo>;
  let workspaceRepo: jest.Mocked<WorkspaceRepo>;
  let tokenService: jest.Mocked<TokenService>;
  let workspaceAbility: WorkspaceAbilityFactory;
  let auditService: jest.Mocked<IAuditService>;

  const workspaceId = '0195f3a0-0000-7000-8000-000000000010';
  const fixedNow = new Date('2026-06-01T12:00:00.000Z');

  const buildWorkspace = (overrides: Partial<Workspace> = {}): Workspace =>
    ({
      id: workspaceId,
      name: 'Acme Workspace',
      settings: {},
      deletedAt: null,
      createdAt: fixedNow,
      updatedAt: fixedNow,
      ...overrides,
    }) as unknown as Workspace;

  const buildUser = (overrides: Partial<User> = {}): User =>
    ({
      id: '0195f3a0-0000-7000-8000-000000000001',
      name: 'Alice Member',
      email: 'alice@example.com',
      avatarUrl: 'https://example.com/alice.png',
      role: UserRole.MEMBER,
      workspaceId,
      deactivatedAt: null,
      deletedAt: null,
      createdAt: fixedNow,
      updatedAt: fixedNow,
      ...overrides,
    }) as unknown as User;

  const ownerUser = buildUser({
    id: '0195f3a0-0000-7000-8000-000000000002',
    name: 'Olivia Owner',
    email: 'olivia@example.com',
    role: UserRole.OWNER,
  });

  const adminUser = buildUser({
    id: '0195f3a0-0000-7000-8000-000000000003',
    name: 'Adam Admin',
    email: 'adam@example.com',
    role: UserRole.ADMIN,
  });

  const memberUser = buildUser();

  const otherMemberUser = buildUser({
    id: '0195f3a0-0000-7000-8000-000000000004',
    name: 'Bob Member',
    email: 'bob@example.com',
    role: UserRole.MEMBER,
  });

  beforeEach(() => {
    apiKeyRepo = {
      findPaginated: jest.fn(),
      findActiveById: jest.fn(),
      insertApiKey: jest.fn(),
      updateApiKey: jest.fn(),
      softDeleteApiKey: jest.fn(),
      touchLastUsedAt: jest.fn(),
    } as unknown as jest.Mocked<OpenApiKeyRepo>;

    userRepo = {
      findById: jest.fn(),
    } as unknown as jest.Mocked<UserRepo>;

    workspaceRepo = {
      findById: jest.fn(),
    } as unknown as jest.Mocked<WorkspaceRepo>;

    tokenService = {
      generateApiToken: jest.fn(),
    } as unknown as jest.Mocked<TokenService>;

    // Real WorkspaceAbilityFactory to test actual CASL rules for owner/admin/member
    workspaceAbility = new WorkspaceAbilityFactory();

    auditService = {
      log: jest.fn(),
      logWithContext: jest.fn(),
      logBatchWithContext: jest.fn(),
      setActorId: jest.fn(),
      setActorType: jest.fn(),
      updateRetention: jest.fn(),
    };

    service = new OpenApiKeyService(
      apiKeyRepo,
      userRepo,
      workspaceRepo,
      tokenService,
      workspaceAbility,
      auditService,
    );
  });

  afterEach(() => {
    jest.useRealTimers();
    jest.clearAllMocks();
  });

  it('implements the IOpenApiKeyValidator contract', () => {
    const validator: IOpenApiKeyValidator = service;
    expect(typeof validator.validateApiKey).toBe('function');
  });

  describe('listApiKeys', () => {
    it('scopes personal view (!adminView) to creatorId = user.id and never includes token', async () => {
      // Arrange
      const workspace = buildWorkspace();
      const dto: ListApiKeysDto = {
        limit: 20,
        query: '',
        adminView: false,
      };
      const paginatedResponse = {
        items: [
          {
            id: '0195f3a0-1111-7000-8000-000000000001',
            name: 'CLI Key',
            creatorId: memberUser.id,
            workspaceId: workspace.id,
            expiresAt: null,
            lastUsedAt: null,
            createdAt: fixedNow,
            updatedAt: fixedNow,
            creator: {
              id: memberUser.id,
              name: memberUser.name,
              avatarUrl: memberUser.avatarUrl,
            },
          },
        ],
        meta: {
          limit: 20,
          hasNextPage: false,
          hasPrevPage: false,
          nextCursor: null,
          prevCursor: null,
        },
      };
      apiKeyRepo.findPaginated.mockResolvedValue(paginatedResponse as any);

      // Act
      const result = await service.listApiKeys(memberUser, workspace, dto);

      // Assert
      expect(apiKeyRepo.findPaginated).toHaveBeenCalledTimes(1);
      const callArg = apiKeyRepo.findPaginated.mock.calls[0][0];
      expect(callArg.workspaceId).toBe(workspace.id);
      expect(callArg.creatorId).toBe(memberUser.id);
      expect(callArg.adminView).toBeFalsy();
      expect(callArg.pagination).toBe(dto);
      expect(result.items).toHaveLength(1);
      for (const item of result.items) {
        expect(item).not.toHaveProperty('token');
      }
    });

    it('allows owner to list workspace keys with adminView: true without creatorId filter', async () => {
      // Arrange
      const workspace = buildWorkspace();
      const dto: ListApiKeysDto = {
        limit: 20,
        query: 'cli',
        adminView: true,
      };
      apiKeyRepo.findPaginated.mockResolvedValue({
        items: [],
        meta: {
          limit: 20,
          hasNextPage: false,
          hasPrevPage: false,
          nextCursor: null,
          prevCursor: null,
        },
      } as any);

      // Act
      const result = await service.listApiKeys(ownerUser, workspace, dto);

      // Assert
      expect(result.items).toEqual([]);
      expect(apiKeyRepo.findPaginated).toHaveBeenCalledTimes(1);
      const callArg = apiKeyRepo.findPaginated.mock.calls[0][0];
      expect(callArg.workspaceId).toBe(workspace.id);
      expect(callArg.adminView).toBe(true);
      expect(callArg.creatorId).toBeUndefined();
      expect(callArg.pagination).toBe(dto);
    });

    it('allows admin to list workspace keys with adminView: true without creatorId filter', async () => {
      // Arrange
      const workspace = buildWorkspace();
      const dto: ListApiKeysDto = {
        limit: 20,
        query: '',
        adminView: true,
      };
      apiKeyRepo.findPaginated.mockResolvedValue({
        items: [],
        meta: {
          limit: 20,
          hasNextPage: false,
          hasPrevPage: false,
          nextCursor: null,
          prevCursor: null,
        },
      } as any);

      // Act
      await service.listApiKeys(adminUser, workspace, dto);

      // Assert
      expect(apiKeyRepo.findPaginated).toHaveBeenCalledTimes(1);
      const callArg = apiKeyRepo.findPaginated.mock.calls[0][0];
      expect(callArg.workspaceId).toBe(workspace.id);
      expect(callArg.adminView).toBe(true);
      expect(callArg.creatorId).toBeUndefined();
    });

    it('throws ForbiddenException when a member requests adminView: true', async () => {
      // Arrange
      const workspace = buildWorkspace();
      const dto: ListApiKeysDto = {
        limit: 20,
        query: '',
        adminView: true,
      };

      // Act & Assert
      await expect(
        service.listApiKeys(memberUser, workspace, dto),
      ).rejects.toThrow(ForbiddenException);
      expect(apiKeyRepo.findPaginated).not.toHaveBeenCalled();
    });
  });

  describe('createApiKey', () => {
    it('inserts expiresAt: null, signs with expiresIn: "100y", logs API_KEY_CREATED, and returns full payload with token when expiresAt is omitted', async () => {
      // Arrange
      const workspace = buildWorkspace();
      const dto: CreateApiKeyDto = { name: 'MCP Desktop Key' };
      const apiKeyId = '0195f3a0-2222-7000-8000-000000000001';
      const signedJwt = 'eyJhbGciOiJIUzI1NiJ9.signed-api-key';

      apiKeyRepo.insertApiKey.mockResolvedValue({
        id: apiKeyId,
        name: 'MCP Desktop Key',
        creatorId: memberUser.id,
        workspaceId: workspace.id,
        expiresAt: null,
        lastUsedAt: null,
        createdAt: fixedNow,
        updatedAt: fixedNow,
        deletedAt: null,
      } as any);
      tokenService.generateApiToken.mockResolvedValue(signedJwt);

      // Act
      const result = await service.createApiKey(memberUser, workspace, dto);

      // Assert
      expect(apiKeyRepo.insertApiKey).toHaveBeenCalledWith(
        expect.objectContaining({
          name: 'MCP Desktop Key',
          creatorId: memberUser.id,
          workspaceId: workspace.id,
          expiresAt: null,
        }),
      );
      expect(tokenService.generateApiToken).toHaveBeenCalledWith({
        apiKeyId,
        user: memberUser,
        workspaceId: workspace.id,
        expiresIn: '100y',
      });
      expect(auditService.log).toHaveBeenCalledWith(
        expect.objectContaining({
          event: AuditEvent.API_KEY_CREATED,
          resourceType: AuditResource.API_KEY,
          resourceId: apiKeyId,
          metadata: { name: 'MCP Desktop Key', scopes: ['read', 'write'] },
        }),
      );
      expect(result).toEqual({
        id: apiKeyId,
        name: 'MCP Desktop Key',
        scopes: ['read', 'write'],
        token: signedJwt,
        creatorId: memberUser.id,
        workspaceId: workspace.id,
        expiresAt: null,
        lastUsedAt: null,
        createdAt: fixedNow,
        updatedAt: fixedNow,
        creator: {
          id: memberUser.id,
          name: memberUser.name,
          avatarUrl: memberUser.avatarUrl,
        },
      });
    });

    it('computes integer expiresIn seconds (>= 1) and passes Date to repo for a valid future expiresAt', async () => {
      // Arrange
      jest.useFakeTimers();
      jest.setSystemTime(fixedNow);

      const workspace = buildWorkspace();
      const futureDate = new Date(fixedNow.getTime() + 3600 * 1000); // +1 hour
      const dto: CreateApiKeyDto = {
        name: 'Expiring Key',
        expiresAt: futureDate.toISOString(),
      };
      const apiKeyId = '0195f3a0-2222-7000-8000-000000000002';

      apiKeyRepo.insertApiKey.mockResolvedValue({
        id: apiKeyId,
        name: 'Expiring Key',
        creatorId: memberUser.id,
        workspaceId: workspace.id,
        expiresAt: futureDate,
        lastUsedAt: null,
        createdAt: fixedNow,
        updatedAt: fixedNow,
        deletedAt: null,
      } as any);
      tokenService.generateApiToken.mockResolvedValue('jwt-expiring');

      // Act
      const result = await service.createApiKey(memberUser, workspace, dto);

      // Assert
      const insertArg = apiKeyRepo.insertApiKey.mock.calls[0][0];
      expect(insertArg.expiresAt).toBeInstanceOf(Date);
      expect((insertArg.expiresAt as Date).getTime()).toBe(
        futureDate.getTime(),
      );

      const tokenArg = tokenService.generateApiToken.mock.calls[0][0];
      expect(typeof tokenArg.expiresIn).toBe('number');
      expect(Number.isInteger(tokenArg.expiresIn)).toBe(true);
      expect(tokenArg.expiresIn).toBe(3600);
      expect(result.expiresAt).toEqual(futureDate);
    });

    it('clamps sub-second future expiresAt to at least 1 integer second', async () => {
      // Arrange
      jest.useFakeTimers();
      jest.setSystemTime(fixedNow);

      const workspace = buildWorkspace();
      const subSecondFuture = new Date(fixedNow.getTime() + 400); // +0.4s
      const dto: CreateApiKeyDto = {
        name: 'Short Key',
        expiresAt: subSecondFuture.toISOString(),
      };
      const apiKeyId = '0195f3a0-2222-7000-8000-000000000003';

      apiKeyRepo.insertApiKey.mockResolvedValue({
        id: apiKeyId,
        name: 'Short Key',
        creatorId: memberUser.id,
        workspaceId: workspace.id,
        expiresAt: subSecondFuture,
        lastUsedAt: null,
        createdAt: fixedNow,
        updatedAt: fixedNow,
        deletedAt: null,
      } as any);
      tokenService.generateApiToken.mockResolvedValue('jwt-short');

      // Act
      await service.createApiKey(memberUser, workspace, dto);

      // Assert
      const tokenArg = tokenService.generateApiToken.mock.calls[0][0];
      expect(Number.isInteger(tokenArg.expiresIn)).toBe(true);
      expect(tokenArg.expiresIn).toBeGreaterThanOrEqual(1);
    });

    it('throws BadRequestException when expiresAt is in the past or equal to now', async () => {
      // Arrange
      jest.useFakeTimers();
      jest.setSystemTime(fixedNow);

      const workspace = buildWorkspace();
      const pastDate = new Date(fixedNow.getTime() - 60_000).toISOString();
      const exactNow = fixedNow.toISOString();

      // Act & Assert
      await expect(
        service.createApiKey(memberUser, workspace, {
          name: 'Past Key',
          expiresAt: pastDate,
        }),
      ).rejects.toThrow(BadRequestException);

      await expect(
        service.createApiKey(memberUser, workspace, {
          name: 'Now Key',
          expiresAt: exactNow,
        }),
      ).rejects.toThrow(BadRequestException);

      expect(apiKeyRepo.insertApiKey).not.toHaveBeenCalled();
      expect(tokenService.generateApiToken).not.toHaveBeenCalled();
    });

    it('throws BadRequestException when expiresAt exceeds 3 years + 1 day', async () => {
      // Arrange
      jest.useFakeTimers();
      jest.setSystemTime(fixedNow);

      const workspace = buildWorkspace();
      const maxAllowed = addDays(fixedNow, 365 * 3 + 1);
      const beyondMax = new Date(maxAllowed.getTime() + 1000).toISOString();

      // Act & Assert
      await expect(
        service.createApiKey(memberUser, workspace, {
          name: 'Too Far Future Key',
          expiresAt: beyondMax,
        }),
      ).rejects.toThrow(BadRequestException);

      expect(apiKeyRepo.insertApiKey).not.toHaveBeenCalled();
      expect(tokenService.generateApiToken).not.toHaveBeenCalled();
    });

    it('allows member creation when workspace.settings.api.restrictToAdmins is false or unset', async () => {
      // Arrange
      const workspaceExplicitFalse = buildWorkspace({
        settings: { api: { restrictToAdmins: false } } as any,
      });
      const apiKeyId = '0195f3a0-2222-7000-8000-000000000004';
      apiKeyRepo.insertApiKey.mockResolvedValue({
        id: apiKeyId,
        name: 'Member Key',
        creatorId: memberUser.id,
        workspaceId: workspaceExplicitFalse.id,
        expiresAt: null,
        lastUsedAt: null,
        createdAt: fixedNow,
        updatedAt: fixedNow,
        deletedAt: null,
      } as any);
      tokenService.generateApiToken.mockResolvedValue('jwt-member');

      // Act
      const result = await service.createApiKey(
        memberUser,
        workspaceExplicitFalse,
        { name: 'Member Key' },
      );

      // Assert
      expect(result.id).toBe(apiKeyId);
      expect(result.token).toBe('jwt-member');
    });

    it('throws ForbiddenException("API key creation is restricted to workspace admins") for member when restrictToAdmins is true, while admin and owner succeed', async () => {
      // Arrange
      const restrictedWorkspace = buildWorkspace({
        settings: { api: { restrictToAdmins: true } } as any,
      });

      // Act & Assert (member rejected)
      await expect(
        service.createApiKey(memberUser, restrictedWorkspace, {
          name: 'Blocked Member Key',
        }),
      ).rejects.toThrow(
        new ForbiddenException(
          'API key creation is restricted to workspace admins',
        ),
      );
      expect(apiKeyRepo.insertApiKey).not.toHaveBeenCalled();

      // Arrange for admin & owner
      apiKeyRepo.insertApiKey.mockImplementation(
        async (data) =>
          ({
            id: '0195f3a0-2222-7000-8000-000000000005',
            name: data.name,
            creatorId: data.creatorId,
            workspaceId: data.workspaceId,
            expiresAt: null,
            lastUsedAt: null,
            createdAt: fixedNow,
            updatedAt: fixedNow,
            deletedAt: null,
          }) as any,
      );
      tokenService.generateApiToken.mockResolvedValue('jwt-privileged');

      // Act & Assert (admin succeeds)
      const adminResult = await service.createApiKey(
        adminUser,
        restrictedWorkspace,
        { name: 'Admin Key' },
      );
      expect(adminResult.token).toBe('jwt-privileged');

      // Act & Assert (owner succeeds)
      const ownerResult = await service.createApiKey(
        ownerUser,
        restrictedWorkspace,
        { name: 'Owner Key' },
      );
      expect(ownerResult.token).toBe('jwt-privileged');
    });
  });

  describe('updateApiKey', () => {
    const activeKeyId = '0195f3a0-3333-7000-8000-000000000001';

    const buildActiveKey = () => ({
      id: activeKeyId,
      name: 'Original Name',
      creatorId: memberUser.id,
      workspaceId,
      expiresAt: null,
      lastUsedAt: null,
      createdAt: fixedNow,
      updatedAt: fixedNow,
      deletedAt: null,
      creator: {
        id: memberUser.id,
        name: memberUser.name,
        avatarUrl: memberUser.avatarUrl,
      },
    });

    it('allows the creator to rename an active key, logs API_KEY_UPDATED, and returns summary WITHOUT token', async () => {
      // Arrange
      const workspace = buildWorkspace();
      const dto: UpdateApiKeyDto = {
        apiKeyId: activeKeyId,
        name: 'Updated Name',
      };
      apiKeyRepo.findActiveById.mockResolvedValue(buildActiveKey() as any);
      apiKeyRepo.updateApiKey.mockResolvedValue({
        ...buildActiveKey(),
        name: 'Updated Name',
      } as any);

      // Act
      const result = await service.updateApiKey(memberUser, workspace, dto);

      // Assert
      expect(apiKeyRepo.findActiveById).toHaveBeenCalledWith(
        activeKeyId,
        workspace.id,
      );
      expect(apiKeyRepo.updateApiKey).toHaveBeenCalledWith(
        activeKeyId,
        workspace.id,
        expect.objectContaining({ name: 'Updated Name' }),
      );
      expect(auditService.log).toHaveBeenCalledWith(
        expect.objectContaining({
          event: AuditEvent.API_KEY_UPDATED,
          resourceType: AuditResource.API_KEY,
          resourceId: activeKeyId,
        }),
      );
      expect(result.name).toBe('Updated Name');
      expect(result).not.toHaveProperty('token');
    });

    it('allows admin and owner to rename another user’s active key without returning token', async () => {
      // Arrange
      const workspace = buildWorkspace();
      const dto: UpdateApiKeyDto = {
        apiKeyId: activeKeyId,
        name: 'Admin Renamed',
      };
      apiKeyRepo.findActiveById.mockResolvedValue(buildActiveKey() as any);
      apiKeyRepo.updateApiKey.mockResolvedValue({
        ...buildActiveKey(),
        name: 'Admin Renamed',
      } as any);

      // Act
      const adminRes = await service.updateApiKey(adminUser, workspace, dto);
      const ownerRes = await service.updateApiKey(ownerUser, workspace, dto);

      // Assert
      expect(adminRes.name).toBe('Admin Renamed');
      expect(adminRes).not.toHaveProperty('token');
      expect(ownerRes.name).toBe('Admin Renamed');
      expect(ownerRes).not.toHaveProperty('token');
      expect(auditService.log).toHaveBeenCalledTimes(2);
    });

    it('throws ForbiddenException when another member attempts to rename the key', async () => {
      // Arrange
      const workspace = buildWorkspace();
      const dto: UpdateApiKeyDto = {
        apiKeyId: activeKeyId,
        name: 'Unauthorized Rename',
      };
      apiKeyRepo.findActiveById.mockResolvedValue(buildActiveKey() as any);

      // Act & Assert
      await expect(
        service.updateApiKey(otherMemberUser, workspace, dto),
      ).rejects.toThrow(ForbiddenException);
      expect(apiKeyRepo.updateApiKey).not.toHaveBeenCalled();
      expect(auditService.log).not.toHaveBeenCalled();
    });

    it('throws NotFoundException("API key not found") when key does not exist or is revoked', async () => {
      // Arrange
      const workspace = buildWorkspace();
      const dto: UpdateApiKeyDto = {
        apiKeyId: activeKeyId,
        name: 'Ghost Key',
      };
      apiKeyRepo.findActiveById.mockResolvedValue(undefined);

      // Act & Assert
      await expect(
        service.updateApiKey(memberUser, workspace, dto),
      ).rejects.toThrow(new NotFoundException('API key not found'));
      expect(apiKeyRepo.updateApiKey).not.toHaveBeenCalled();
    });
  });

  describe('revokeApiKey', () => {
    const activeKeyId = '0195f3a0-4444-7000-8000-000000000001';

    const buildActiveKey = () => ({
      id: activeKeyId,
      name: 'Key To Revoke',
      creatorId: memberUser.id,
      workspaceId,
      expiresAt: null,
      lastUsedAt: null,
      createdAt: fixedNow,
      updatedAt: fixedNow,
      deletedAt: null,
    });

    it('allows creator to soft-delete active key, logs API_KEY_DELETED, and returns { success: true }', async () => {
      // Arrange
      const workspace = buildWorkspace();
      const dto: RevokeApiKeyDto = { apiKeyId: activeKeyId };
      apiKeyRepo.findActiveById.mockResolvedValue(buildActiveKey() as any);
      apiKeyRepo.softDeleteApiKey.mockResolvedValue(undefined as any);

      // Act
      const result = await service.revokeApiKey(memberUser, workspace, dto);

      // Assert
      expect(apiKeyRepo.findActiveById).toHaveBeenCalledWith(
        activeKeyId,
        workspace.id,
      );
      expect(apiKeyRepo.softDeleteApiKey).toHaveBeenCalledWith(
        activeKeyId,
        workspace.id,
      );
      expect(auditService.log).toHaveBeenCalledWith(
        expect.objectContaining({
          event: AuditEvent.API_KEY_DELETED,
          resourceType: AuditResource.API_KEY,
          resourceId: activeKeyId,
        }),
      );
      expect(result).toEqual({ success: true });
    });

    it('allows admin and owner to soft-delete another user’s active key', async () => {
      // Arrange
      const workspace = buildWorkspace();
      const dto: RevokeApiKeyDto = { apiKeyId: activeKeyId };
      apiKeyRepo.findActiveById.mockResolvedValue(buildActiveKey() as any);
      apiKeyRepo.softDeleteApiKey.mockResolvedValue(undefined as any);

      // Act
      const adminRes = await service.revokeApiKey(adminUser, workspace, dto);
      const ownerRes = await service.revokeApiKey(ownerUser, workspace, dto);

      // Assert
      expect(adminRes).toEqual({ success: true });
      expect(ownerRes).toEqual({ success: true });
      expect(apiKeyRepo.softDeleteApiKey).toHaveBeenCalledTimes(2);
      expect(auditService.log).toHaveBeenCalledTimes(2);
    });

    it('throws ForbiddenException when another member tries to revoke the key', async () => {
      // Arrange
      const workspace = buildWorkspace();
      const dto: RevokeApiKeyDto = { apiKeyId: activeKeyId };
      apiKeyRepo.findActiveById.mockResolvedValue(buildActiveKey() as any);

      // Act & Assert
      await expect(
        service.revokeApiKey(otherMemberUser, workspace, dto),
      ).rejects.toThrow(ForbiddenException);
      expect(apiKeyRepo.softDeleteApiKey).not.toHaveBeenCalled();
      expect(auditService.log).not.toHaveBeenCalled();
    });

    it('throws NotFoundException("API key not found") when key is missing', async () => {
      // Arrange
      const workspace = buildWorkspace();
      const dto: RevokeApiKeyDto = { apiKeyId: activeKeyId };
      apiKeyRepo.findActiveById.mockResolvedValue(undefined);

      // Act & Assert
      await expect(
        service.revokeApiKey(memberUser, workspace, dto),
      ).rejects.toThrow(new NotFoundException('API key not found'));
      expect(apiKeyRepo.softDeleteApiKey).not.toHaveBeenCalled();
    });
  });

  describe('validateApiKey', () => {
    const apiKeyId = '0195f3a0-5555-7000-8000-000000000001';

    const validPayload: JwtApiKeyPayload = {
      sub: memberUser.id,
      workspaceId,
      apiKeyId,
      type: JwtType.API_KEY,
    };

    const buildActiveKey = (overrides: Record<string, unknown> = {}) => ({
      id: apiKeyId,
      name: 'Runtime Key',
      creatorId: memberUser.id,
      workspaceId,
      expiresAt: null,
      lastUsedAt: null,
      createdAt: fixedNow,
      updatedAt: fixedNow,
      deletedAt: null,
      ...overrides,
    });

    it('returns { user, workspace, apiKeyId }, calls touchLastUsedAt, and sets audit actorType to "api_key" for a valid active key', async () => {
      // Arrange
      const workspace = buildWorkspace();
      apiKeyRepo.findActiveById.mockResolvedValue(buildActiveKey() as any);
      workspaceRepo.findById.mockResolvedValue(workspace);
      userRepo.findById.mockResolvedValue(memberUser);
      apiKeyRepo.touchLastUsedAt.mockResolvedValue(undefined as any);

      // Act
      const result = await service.validateApiKey(validPayload);

      // Assert
      expect(apiKeyRepo.findActiveById).toHaveBeenCalledWith(
        apiKeyId,
        workspaceId,
      );
      expect(workspaceRepo.findById).toHaveBeenCalledWith(workspaceId);
      expect(userRepo.findById).toHaveBeenCalledWith(
        memberUser.id,
        workspaceId,
      );
      expect(apiKeyRepo.touchLastUsedAt).toHaveBeenCalledWith(
        apiKeyId,
        workspaceId,
      );
      expect(auditService.setActorType).toHaveBeenCalledWith('api_key');
      expect(result).toEqual({
        user: memberUser,
        workspace,
        apiKeyId,
        apiKey: {
          id: apiKeyId,
          scopes: ['read', 'write'],
        },
      });
    });

    it('preserves read-only scopes on apiKey in validateApiKey for JwtAuthGuard enforcement', async () => {
      const workspace = buildWorkspace();
      apiKeyRepo.findActiveById.mockResolvedValue(
        buildActiveKey({ scopes: ['read'] }) as any,
      );
      workspaceRepo.findById.mockResolvedValue(workspace);
      userRepo.findById.mockResolvedValue(memberUser);
      apiKeyRepo.touchLastUsedAt.mockResolvedValue(undefined as any);

      const result = await service.validateApiKey(validPayload);

      expect(result).toEqual({
        user: memberUser,
        workspace,
        apiKeyId,
        apiKey: {
          id: apiKeyId,
          scopes: ['read'],
        },
      });
    });

    it('still validates an existing member key when workspace.settings.api.restrictToAdmins === true', async () => {
      // Arrange
      const restrictedWorkspace = buildWorkspace({
        settings: { api: { restrictToAdmins: true } } as any,
      });
      apiKeyRepo.findActiveById.mockResolvedValue(buildActiveKey() as any);
      workspaceRepo.findById.mockResolvedValue(restrictedWorkspace);
      userRepo.findById.mockResolvedValue(memberUser);
      apiKeyRepo.touchLastUsedAt.mockResolvedValue(undefined as any);

      // Act
      const result = await service.validateApiKey(validPayload);

      // Assert
      expect(result).toEqual({
        user: memberUser,
        workspace: restrictedWorkspace,
        apiKeyId,
        apiKey: {
          id: apiKeyId,
          scopes: ['read', 'write'],
        },
      });
      expect(apiKeyRepo.touchLastUsedAt).toHaveBeenCalledWith(
        apiKeyId,
        workspaceId,
      );
      expect(auditService.setActorType).toHaveBeenCalledWith('api_key');
    });

    it('throws UnauthorizedException when payload.type is wrong or required fields are missing', async () => {
      // Arrange
      const invalidPayloads: unknown[] = [
        { ...validPayload, type: JwtType.ACCESS },
        { ...validPayload, apiKeyId: '' },
        { ...validPayload, sub: '' },
        { ...validPayload, workspaceId: '' },
      ];

      // Act & Assert
      for (const badPayload of invalidPayloads) {
        await expect(
          service.validateApiKey(badPayload as JwtApiKeyPayload),
        ).rejects.toThrow(UnauthorizedException);
      }
      expect(apiKeyRepo.findActiveById).not.toHaveBeenCalled();
      expect(apiKeyRepo.touchLastUsedAt).not.toHaveBeenCalled();
    });

    it('throws UnauthorizedException("Invalid or revoked API key") when key is missing/revoked or creatorId !== payload.sub', async () => {
      // Arrange: missing/revoked key
      apiKeyRepo.findActiveById.mockResolvedValueOnce(undefined);

      // Act & Assert
      await expect(service.validateApiKey(validPayload)).rejects.toThrow(
        new UnauthorizedException('Invalid or revoked API key'),
      );

      // Arrange: mismatched creatorId
      apiKeyRepo.findActiveById.mockResolvedValueOnce(
        buildActiveKey({ creatorId: otherMemberUser.id }) as any,
      );

      // Act & Assert
      await expect(service.validateApiKey(validPayload)).rejects.toThrow(
        new UnauthorizedException('Invalid or revoked API key'),
      );
      expect(apiKeyRepo.touchLastUsedAt).not.toHaveBeenCalled();
    });

    it('throws UnauthorizedException("API key has expired") when expiresAt <= now', async () => {
      // Arrange
      jest.useFakeTimers();
      jest.setSystemTime(fixedNow);

      apiKeyRepo.findActiveById
        .mockResolvedValueOnce(
          buildActiveKey({
            expiresAt: new Date(fixedNow.getTime() - 1000),
          }) as any,
        )
        .mockResolvedValueOnce(
          buildActiveKey({
            expiresAt: fixedNow,
          }) as any,
        );

      // Act & Assert (past)
      await expect(service.validateApiKey(validPayload)).rejects.toThrow(
        new UnauthorizedException('API key has expired'),
      );

      // Act & Assert (exact now)
      await expect(service.validateApiKey(validPayload)).rejects.toThrow(
        new UnauthorizedException('API key has expired'),
      );

      expect(apiKeyRepo.touchLastUsedAt).not.toHaveBeenCalled();
    });

    it('throws UnauthorizedException("User or workspace is inactive") for missing workspace, missing user, or disabled user', async () => {
      // Arrange 1: missing workspace
      apiKeyRepo.findActiveById.mockResolvedValue(buildActiveKey() as any);
      workspaceRepo.findById.mockResolvedValueOnce(undefined);
      userRepo.findById.mockResolvedValueOnce(memberUser);

      // Act & Assert 1
      await expect(service.validateApiKey(validPayload)).rejects.toThrow(
        new UnauthorizedException('User or workspace is inactive'),
      );

      // Arrange 2: missing user
      workspaceRepo.findById.mockResolvedValueOnce(buildWorkspace());
      userRepo.findById.mockResolvedValueOnce(undefined);

      // Act & Assert 2
      await expect(service.validateApiKey(validPayload)).rejects.toThrow(
        new UnauthorizedException('User or workspace is inactive'),
      );

      // Arrange 3: deactivated user
      workspaceRepo.findById.mockResolvedValueOnce(buildWorkspace());
      userRepo.findById.mockResolvedValueOnce(
        buildUser({ deactivatedAt: fixedNow }),
      );

      // Act & Assert 3
      await expect(service.validateApiKey(validPayload)).rejects.toThrow(
        new UnauthorizedException('User or workspace is inactive'),
      );

      // Arrange 4: soft-deleted user
      workspaceRepo.findById.mockResolvedValueOnce(buildWorkspace());
      userRepo.findById.mockResolvedValueOnce(
        buildUser({ deletedAt: fixedNow }),
      );

      // Act & Assert 4
      await expect(service.validateApiKey(validPayload)).rejects.toThrow(
        new UnauthorizedException('User or workspace is inactive'),
      );

      expect(apiKeyRepo.touchLastUsedAt).not.toHaveBeenCalled();
    });
  });
});

describe('OpenApiKeyRepo (Kysely SQL & Cursor Pagination)', () => {
  interface CapturedQuery {
    sql: string;
    parameters: readonly unknown[];
  }

  function createTestRepo(responder?: (q: CapturedQuery) => unknown[]) {
    const queries: CapturedQuery[] = [];
    const connection: DatabaseConnection = {
      async executeQuery<R>(
        compiledQuery: CompiledQuery,
      ): Promise<QueryResult<R>> {
        const entry: CapturedQuery = {
          sql: compiledQuery.sql,
          parameters: compiledQuery.parameters,
        };
        queries.push(entry);
        const rows = (responder ? responder(entry) : []) as R[];
        return { rows };
      },
      async *streamQuery() {
        /* unused */
      },
    };
    const driver: Driver = {
      async init() {},
      async acquireConnection() {
        return connection;
      },
      async beginTransaction() {},
      async commitTransaction() {},
      async rollbackTransaction() {},
      async releaseConnection() {},
      async destroy() {},
    };
    const db = new Kysely<DB>({
      dialect: {
        createAdapter: () => new PostgresAdapter(),
        createDriver: () => driver,
        createIntrospector: (k) => new PostgresIntrospector(k),
        createQueryCompiler: () => new PostgresQueryCompiler(),
      },
      plugins: [new CamelCasePlugin()],
    }) as unknown as KyselyDB;

    return { repo: new OpenApiKeyRepo(db), queries };
  }

  it('compiles personal findPaginated query with creator_id, deleted_at IS NULL, f_unaccent search, and created_at DESC, id DESC cursor pagination', async () => {
    const t1 = new Date('2026-06-02T00:00:00.000Z');
    const t2 = new Date('2026-06-01T00:00:00.000Z');
    const { repo, queries } = createTestRepo(() => [
      {
        id: '0195f3a0-0000-7000-8000-0000000000a2',
        name: 'Key 2',
        creatorId: 'user-1',
        workspaceId: 'ws-1',
        expiresAt: null,
        lastUsedAt: null,
        createdAt: t1,
        updatedAt: t1,
        creator: { id: 'user-1', name: 'Alice', avatarUrl: null },
      },
      {
        id: '0195f3a0-0000-7000-8000-0000000000a1',
        name: 'Key 1',
        creatorId: 'user-1',
        workspaceId: 'ws-1',
        expiresAt: null,
        lastUsedAt: null,
        createdAt: t2,
        updatedAt: t2,
        creator: { id: 'user-1', name: 'Alice', avatarUrl: null },
      },
    ]);

    const page1 = await repo.findPaginated({
      workspaceId: 'ws-1',
      creatorId: 'user-1',
      adminView: false,
      pagination: { limit: 1, query: 'Key', adminView: false },
    });

    expect(page1.items).toHaveLength(1);
    expect(page1.meta.hasNextPage).toBe(true);
    expect(page1.meta.nextCursor).toEqual(expect.any(String));
    expect(queries[0].sql).toContain('"workspace_id" = $1');
    expect(queries[0].sql).toContain('"deleted_at" is null');
    expect(queries[0].sql).toContain('"creator_id" = $2');
    expect(queries[0].sql).toContain('f_unaccent(api_keys.name)');
    expect(queries[0].sql).not.toContain('users.email');
    expect(queries[0].sql).toContain(
      'order by "created_at" desc, "id" desc limit $4',
    );

    await repo.findPaginated({
      workspaceId: 'ws-1',
      creatorId: 'user-1',
      adminView: false,
      pagination: {
        limit: 1,
        cursor: page1.meta.nextCursor ?? undefined,
        adminView: false,
      },
    });
    expect(queries[1].parameters).toEqual(
      expect.arrayContaining([t1, '0195f3a0-0000-7000-8000-0000000000a2']),
    );
  });

  it('compiles adminView findPaginated query without creator_id filter and searches users.name and users.email via f_unaccent', async () => {
    const { repo, queries } = createTestRepo(() => []);

    const res = await repo.findPaginated({
      workspaceId: 'ws-1',
      adminView: true,
      pagination: { limit: 20, query: 'alice', adminView: true },
    });

    expect(res.items).toEqual([]);
    expect(queries[0].sql).not.toContain('"api_keys"."creator_id" = $');
    expect(queries[0].sql).toContain('f_unaccent(api_keys.name)');
    expect(queries[0].sql).toContain('f_unaccent(users.name)');
    expect(queries[0].sql).toContain('f_unaccent(users.email)');
  });

  it('compiles findActiveById, insertApiKey, updateApiKey, softDeleteApiKey, and touchLastUsedAt without exposing deleted_at in summary selects', async () => {
    const now = new Date('2026-06-01T12:00:00.000Z');
    const row = {
      id: 'k1',
      name: 'Key',
      creatorId: 'u1',
      workspaceId: 'w1',
      expiresAt: null,
      lastUsedAt: null,
      createdAt: now,
      updatedAt: now,
      creator: { id: 'u1', name: 'Alice', avatarUrl: null },
    };
    const { repo, queries } = createTestRepo(() => [row]);

    await repo.findActiveById('k1', 'w1');
    await repo.insertApiKey({
      name: 'Key',
      creatorId: 'u1',
      workspaceId: 'w1',
      expiresAt: null,
    });
    await repo.updateApiKey('k1', 'w1', { name: 'Renamed' });
    await repo.softDeleteApiKey('k1', 'w1');
    await repo.touchLastUsedAt('k1', 'w1');

    expect(queries).toHaveLength(5);
    expect(queries[0].sql).toContain('from "api_keys"');
    expect(queries[0].sql).toContain('"deleted_at" is null');
    expect(queries[1].sql).toContain('insert into "api_keys"');
    expect(queries[2].sql).toContain('update "api_keys" set "name" =');
    expect(queries[3].sql).toContain('update "api_keys" set "deleted_at" =');
    expect(queries[4].sql).toContain('update "api_keys" set "last_used_at" =');
  });
});
