import 'reflect-metadata';
import {
  Global,
  HttpStatus,
  Inject,
  Injectable,
  Module,
  RequestMethod,
} from '@nestjs/common';
import {
  GUARDS_METADATA,
  HTTP_CODE_METADATA,
  METHOD_METADATA,
  PATH_METADATA,
} from '@nestjs/common/constants';
import { Test } from '@nestjs/testing';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { KYSELY_MODULE_CONNECTION_TOKEN } from 'nestjs-kysely';
import { User, Workspace } from '@docmost/db/types/entity.types';
import { UserRepo } from '@docmost/db/repos/user/user.repo';
import { WorkspaceRepo } from '@docmost/db/repos/workspace/workspace.repo';
import { JwtAuthGuard } from '../../../common/guards/jwt-auth.guard';
import { REQUIRE_SESSION_AUTH_KEY } from '../../../common/decorators/require-session-auth.decorator';
import { UserRole } from '../../../common/helpers/types/permission';
import WorkspaceAbilityFactory from '../../../core/casl/abilities/workspace-ability.factory';
import { TokenService } from '../../../core/auth/services/token.service';
import { EnvironmentService } from '../../../integrations/environment/environment.service';
import { AUDIT_SERVICE } from '../../../integrations/audit/audit.service';
import {
  IOpenApiKeyValidator,
  OPEN_API_KEY_VALIDATOR,
} from '../../open-mcp.interfaces';
import { OpenApiKeyController } from '../controllers/open-api-key.controller';
import { OpenApiKeyService } from '../services/open-api-key.service';
import { OpenApiKeyRepo } from '../repos/open-api-key.repo';
import {
  CreateApiKeyDto,
  ListApiKeysDto,
  RevokeApiKeyDto,
  UpdateApiKeyDto,
} from '../dto/open-api-key.dto';
import { OpenApiKeyModule } from '../open-api-key.module';

describe('OpenApiKeyController, DTOs & Module DI', () => {
  const mockUser = {
    id: '0195f3a0-0000-7000-8000-000000000001',
    name: 'Alice Member',
    email: 'alice@example.com',
    avatarUrl: null,
    role: UserRole.MEMBER,
    workspaceId: '0195f3a0-0000-7000-8000-000000000010',
  } as unknown as User;

  const mockWorkspace = {
    id: '0195f3a0-0000-7000-8000-000000000010',
    name: 'Acme Workspace',
    settings: {},
  } as unknown as Workspace;

  describe('Decorator & Route Metadata', () => {
    it('configures @Controller("api-keys"), @UseGuards(JwtAuthGuard), and @RequireSessionAuth() on the class', () => {
      // Arrange & Act
      const controllerPath = Reflect.getMetadata(
        PATH_METADATA,
        OpenApiKeyController,
      );
      const requireSessionAuth = Reflect.getMetadata(
        REQUIRE_SESSION_AUTH_KEY,
        OpenApiKeyController,
      );
      const guards = Reflect.getMetadata(GUARDS_METADATA, OpenApiKeyController);

      // Assert
      expect(controllerPath).toBe('api-keys');
      expect(requireSessionAuth).toBe(true);
      expect(guards).toEqual(expect.arrayContaining([JwtAuthGuard]));
    });

    it.each([
      ['listApiKeys', '/'],
      ['createApiKey', 'create'],
      ['updateApiKey', 'update'],
      ['revokeApiKey', 'revoke'],
    ] as const)(
      'configures %s with @Post("%s") and @HttpCode(HttpStatus.OK)',
      (handlerName, expectedPath) => {
        // Arrange
        const handler = OpenApiKeyController.prototype[handlerName];

        // Act
        const method = Reflect.getMetadata(METHOD_METADATA, handler);
        const httpCode = Reflect.getMetadata(HTTP_CODE_METADATA, handler);
        const path = Reflect.getMetadata(PATH_METADATA, handler);

        // Assert
        expect(method).toBe(RequestMethod.POST);
        expect(httpCode).toBe(HttpStatus.OK);
        expect(path).toBe(expectedPath);
      },
    );
  });

  describe('Controller Delegation & Token Exposure', () => {
    let controller: OpenApiKeyController;
    let openApiKeyService: jest.Mocked<OpenApiKeyService>;

    beforeEach(() => {
      openApiKeyService = {
        listApiKeys: jest.fn(),
        createApiKey: jest.fn(),
        updateApiKey: jest.fn(),
        revokeApiKey: jest.fn(),
        validateApiKey: jest.fn(),
      } as unknown as jest.Mocked<OpenApiKeyService>;

      controller = new OpenApiKeyController(openApiKeyService);
    });

    it('delegates listApiKeys(dto, user, workspace) -> service.listApiKeys(user, workspace, dto) without returning token', async () => {
      // Arrange
      const dto: ListApiKeysDto = { limit: 20, query: '', adminView: false };
      const listResponse = {
        items: [
          {
            id: '0195f3a0-1111-7000-8000-000000000001',
            name: 'My Key',
            creatorId: mockUser.id,
            workspaceId: mockWorkspace.id,
            expiresAt: null,
            lastUsedAt: null,
            createdAt: new Date(),
            updatedAt: new Date(),
            creator: { id: mockUser.id, name: mockUser.name, avatarUrl: null },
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
      openApiKeyService.listApiKeys.mockResolvedValue(listResponse as any);

      // Act
      const result = await controller.listApiKeys(dto, mockUser, mockWorkspace);

      // Assert
      expect(openApiKeyService.listApiKeys).toHaveBeenCalledWith(
        mockUser,
        mockWorkspace,
        dto,
      );
      expect(result).toEqual(listResponse);
      expect(result.items[0]).not.toHaveProperty('token');
    });

    it('delegates createApiKey(dto, user, workspace) -> service.createApiKey(user, workspace, dto) and returns token', async () => {
      // Arrange
      const dto: CreateApiKeyDto = { name: 'CLI Token' };
      const createdResponse = {
        id: '0195f3a0-1111-7000-8000-000000000002',
        name: 'CLI Token',
        token: 'signed.jwt.secret',
        creatorId: mockUser.id,
        workspaceId: mockWorkspace.id,
        expiresAt: null,
        lastUsedAt: null,
        createdAt: new Date(),
        updatedAt: new Date(),
        creator: { id: mockUser.id, name: mockUser.name, avatarUrl: null },
      };
      openApiKeyService.createApiKey.mockResolvedValue(createdResponse as any);

      // Act
      const result = await controller.createApiKey(
        dto,
        mockUser,
        mockWorkspace,
      );

      // Assert
      expect(openApiKeyService.createApiKey).toHaveBeenCalledWith(
        mockUser,
        mockWorkspace,
        dto,
      );
      expect(result).toEqual(createdResponse);
      expect(result.token).toBe('signed.jwt.secret');
    });

    it('delegates updateApiKey(dto, user, workspace) -> service.updateApiKey(user, workspace, dto) without returning token', async () => {
      // Arrange
      const dto: UpdateApiKeyDto = {
        apiKeyId: '0195f3a0-1111-7000-8000-000000000002',
        name: 'Renamed Key',
      };
      const updatedResponse = {
        id: dto.apiKeyId,
        name: 'Renamed Key',
        creatorId: mockUser.id,
        workspaceId: mockWorkspace.id,
        expiresAt: null,
        lastUsedAt: null,
        createdAt: new Date(),
        updatedAt: new Date(),
      };
      openApiKeyService.updateApiKey.mockResolvedValue(updatedResponse as any);

      // Act
      const result = await controller.updateApiKey(
        dto,
        mockUser,
        mockWorkspace,
      );

      // Assert
      expect(openApiKeyService.updateApiKey).toHaveBeenCalledWith(
        mockUser,
        mockWorkspace,
        dto,
      );
      expect(result).toEqual(updatedResponse);
      expect(result).not.toHaveProperty('token');
    });

    it('delegates revokeApiKey(dto, user, workspace) -> service.revokeApiKey(user, workspace, dto) without returning token', async () => {
      // Arrange
      const dto: RevokeApiKeyDto = {
        apiKeyId: '0195f3a0-1111-7000-8000-000000000002',
      };
      openApiKeyService.revokeApiKey.mockResolvedValue({ success: true });

      // Act
      const result = await controller.revokeApiKey(
        dto,
        mockUser,
        mockWorkspace,
      );

      // Assert
      expect(openApiKeyService.revokeApiKey).toHaveBeenCalledWith(
        mockUser,
        mockWorkspace,
        dto,
      );
      expect(result).toEqual({ success: true });
      expect(result).not.toHaveProperty('token');
    });
  });

  describe('DTO Validation', () => {
    const uuidV4 = '550e8400-e29b-41d4-a716-446655440000';
    const uuidV7 = '0195f3a0-1234-7000-8000-000000000001';

    describe('CreateApiKeyDto', () => {
      it('trims surrounding whitespace on name and accepts valid optional ISO 8601 expiresAt', async () => {
        // Arrange
        const dto = plainToInstance(CreateApiKeyDto, {
          name: '  Production MCP Key  ',
          expiresAt: '2027-01-15T00:00:00.000Z',
        });

        // Act
        const errors = await validate(dto);

        // Assert
        expect(errors).toHaveLength(0);
        expect(dto.name).toBe('Production MCP Key');
      });

      it('rejects whitespace-only name, >100 character name, and invalid ISO date', async () => {
        // Arrange
        const whitespaceDto = plainToInstance(CreateApiKeyDto, {
          name: '    ',
        });
        const tooLongDto = plainToInstance(CreateApiKeyDto, {
          name: 'k'.repeat(101),
        });
        const badDateDto = plainToInstance(CreateApiKeyDto, {
          name: 'Valid Name',
          expiresAt: 'not-an-iso-date',
        });

        // Act
        const [whitespaceErrors, tooLongErrors, badDateErrors] =
          await Promise.all([
            validate(whitespaceDto),
            validate(tooLongDto),
            validate(badDateDto),
          ]);

        // Assert
        expect(whitespaceErrors.length).toBeGreaterThan(0);
        expect(tooLongErrors.length).toBeGreaterThan(0);
        expect(badDateErrors.length).toBeGreaterThan(0);
      });
    });

    describe('UpdateApiKeyDto & RevokeApiKeyDto', () => {
      it('accepts both UUID v4 and UUID v7 for apiKeyId', async () => {
        // Arrange
        const updateV4 = plainToInstance(UpdateApiKeyDto, {
          apiKeyId: uuidV4,
          name: '  Trimmed Update  ',
        });
        const updateV7 = plainToInstance(UpdateApiKeyDto, {
          apiKeyId: uuidV7,
          name: 'Valid V7 Update',
        });
        const revokeV4 = plainToInstance(RevokeApiKeyDto, { apiKeyId: uuidV4 });
        const revokeV7 = plainToInstance(RevokeApiKeyDto, { apiKeyId: uuidV7 });

        // Act
        const results = await Promise.all([
          validate(updateV4),
          validate(updateV7),
          validate(revokeV4),
          validate(revokeV7),
        ]);

        // Assert
        expect(results.every((errs) => errs.length === 0)).toBe(true);
        expect(updateV4.name).toBe('Trimmed Update');
      });

      it('rejects invalid apiKeyId on UpdateApiKeyDto and RevokeApiKeyDto', async () => {
        // Arrange
        const badUpdate = plainToInstance(UpdateApiKeyDto, {
          apiKeyId: 'not-a-uuid',
          name: 'Valid Name',
        });
        const badRevoke = plainToInstance(RevokeApiKeyDto, {
          apiKeyId: 'not-a-uuid',
        });

        // Act
        const [updateErrors, revokeErrors] = await Promise.all([
          validate(badUpdate),
          validate(badRevoke),
        ]);

        // Assert
        expect(updateErrors.length).toBeGreaterThan(0);
        expect(revokeErrors.length).toBeGreaterThan(0);
      });
    });

    describe('ListApiKeysDto', () => {
      it('defaults limit = 20 and enforces bounds 1..100', async () => {
        // Arrange
        const defaultDto = plainToInstance(ListApiKeysDto, {});
        const minDto = plainToInstance(ListApiKeysDto, { limit: 1 });
        const maxDto = plainToInstance(ListApiKeysDto, { limit: 100 });
        const zeroDto = plainToInstance(ListApiKeysDto, { limit: 0 });
        const overMaxDto = plainToInstance(ListApiKeysDto, { limit: 101 });

        // Act
        const [defaultErrs, minErrs, maxErrs, zeroErrs, overMaxErrs] =
          await Promise.all([
            validate(defaultDto),
            validate(minDto),
            validate(maxDto),
            validate(zeroDto),
            validate(overMaxDto),
          ]);

        // Assert
        expect(defaultDto.limit).toBe(20);
        expect(defaultErrs).toHaveLength(0);
        expect(minErrs).toHaveLength(0);
        expect(maxErrs).toHaveLength(0);
        expect(zeroErrs.length).toBeGreaterThan(0);
        expect(overMaxErrs.length).toBeGreaterThan(0);
      });
    });
  });

  describe('OpenApiKeyModule Dependency Injection', () => {
    @Global()
    @Module({
      providers: [
        { provide: KYSELY_MODULE_CONNECTION_TOKEN(), useValue: {} },
        { provide: UserRepo, useValue: { findById: jest.fn() } },
        { provide: WorkspaceRepo, useValue: { findById: jest.fn() } },
        {
          provide: EnvironmentService,
          useValue: {
            getAppSecret: () => 'test-app-secret',
            getJwtTokenExpiresIn: () => '90d',
            isCloud: () => false,
            isHttps: () => false,
            getSubdomainHost: () => 'localhost',
          },
        },
        WorkspaceAbilityFactory,
        {
          provide: AUDIT_SERVICE,
          useValue: {
            log: jest.fn(),
            logWithContext: jest.fn(),
            logBatchWithContext: jest.fn(),
            setActorId: jest.fn(),
            setActorType: jest.fn(),
            updateRetention: jest.fn(),
          },
        },
        {
          provide: TokenService,
          useValue: { generateApiToken: jest.fn() },
        },
      ],
      exports: [
        KYSELY_MODULE_CONNECTION_TOKEN(),
        UserRepo,
        WorkspaceRepo,
        EnvironmentService,
        WorkspaceAbilityFactory,
        AUDIT_SERVICE,
        TokenService,
      ],
    })
    class TestGlobalDepsModule {}

    @Injectable()
    class ExportingCheckConsumer {
      constructor(
        public readonly service: OpenApiKeyService,
        @Inject(OPEN_API_KEY_VALIDATOR)
        public readonly validator: IOpenApiKeyValidator,
      ) {}
    }

    @Module({
      imports: [OpenApiKeyModule],
      providers: [ExportingCheckConsumer],
    })
    class ConsumerModule {}

    it('provides and exports OPEN_API_KEY_VALIDATOR bound to the OpenApiKeyService instance', async () => {
      // Arrange & Act
      const moduleRef = await Test.createTestingModule({
        imports: [TestGlobalDepsModule, OpenApiKeyModule, ConsumerModule],
      })
        .overrideProvider(OpenApiKeyRepo)
        .useValue({
          findPaginated: jest.fn(),
          findActiveById: jest.fn(),
          insertApiKey: jest.fn(),
          updateApiKey: jest.fn(),
          softDeleteApiKey: jest.fn(),
          touchLastUsedAt: jest.fn(),
        })
        .overrideGuard(JwtAuthGuard)
        .useValue({ canActivate: () => true })
        .compile();

      const service = moduleRef.get(OpenApiKeyService);
      const validator = moduleRef.get<IOpenApiKeyValidator>(
        OPEN_API_KEY_VALIDATOR,
      );
      const controller = moduleRef.get(OpenApiKeyController);
      const consumer = moduleRef.get(ExportingCheckConsumer);

      // Assert
      expect(service).toBeInstanceOf(OpenApiKeyService);
      expect(validator).toBe(service);
      expect(controller).toBeInstanceOf(OpenApiKeyController);
      expect(consumer.service).toBe(service);
      expect(consumer.validator).toBe(service);
    });
  });
});
