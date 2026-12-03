import { UnauthorizedException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { UserSessionRepo } from '@docmost/db/repos/session/user-session.repo';
import { UserRepo } from '@docmost/db/repos/user/user.repo';
import { WorkspaceRepo } from '@docmost/db/repos/workspace/workspace.repo';
import { EnvironmentService } from '../../../integrations/environment/environment.service';
import {
  IOpenApiKeyValidator,
  IOpenOAuthValidator,
  OPEN_API_KEY_VALIDATOR,
  OPEN_OAUTH_VALIDATOR,
} from '../../../open-mcp/open-mcp.interfaces';
import { SessionActivityService } from '../../session/session-activity.service';
import {
  JwtApiKeyPayload,
  JwtOAuthPayload,
  JwtPayload,
  JwtType,
} from '../dto/jwt-payload';
import { JwtStrategy } from './jwt.strategy';

describe('JwtStrategy', () => {
  const mockUser = {
    id: 'user-1',
    name: 'Alice',
    email: 'alice@example.com',
    role: 'admin',
    deactivatedAt: null,
    deletedAt: null,
  } as any;

  const mockWorkspace = {
    id: 'ws-1',
    name: 'Acme Docs',
  } as any;

  let userRepo: { findById: jest.Mock };
  let workspaceRepo: { findById: jest.Mock };
  let userSessionRepo: { findActiveById: jest.Mock };
  let sessionActivityService: { trackActivity: jest.Mock };
  let apiKeyValidator: jest.Mocked<IOpenApiKeyValidator>;
  let oauthValidator: jest.Mocked<IOpenOAuthValidator>;

  beforeEach(() => {
    userRepo = { findById: jest.fn().mockResolvedValue(mockUser) };
    workspaceRepo = { findById: jest.fn().mockResolvedValue(mockWorkspace) };
    userSessionRepo = {
      findActiveById: jest.fn().mockResolvedValue({
        id: 'sess-1',
        userId: 'user-1',
        workspaceId: 'ws-1',
      }),
    };
    sessionActivityService = { trackActivity: jest.fn() };
    apiKeyValidator = {
      validateApiKey: jest.fn().mockResolvedValue({
        user: mockUser,
        workspace: mockWorkspace,
        apiKeyId: 'apikey-1',
      }),
    };
    oauthValidator = {
      validateOAuthToken: jest.fn().mockResolvedValue({
        user: mockUser,
        workspace: mockWorkspace,
        oauth: {
          grantId: 'grant-1',
          clientId: 'client-1',
          scopes: ['read', 'write'],
        },
      }),
    };
  });

  async function buildModule(options?: {
    withValidators?: boolean;
  }): Promise<TestingModule> {
    const withValidators = options?.withValidators ?? true;

    return Test.createTestingModule({
      providers: [
        JwtStrategy,
        { provide: UserRepo, useValue: userRepo },
        { provide: WorkspaceRepo, useValue: workspaceRepo },
        { provide: UserSessionRepo, useValue: userSessionRepo },
        { provide: SessionActivityService, useValue: sessionActivityService },
        {
          provide: EnvironmentService,
          useValue: {
            getAppSecret: jest.fn().mockReturnValue('test-app-secret-12345678'),
          },
        },
        ...(withValidators
          ? [
              { provide: OPEN_API_KEY_VALIDATOR, useValue: apiKeyValidator },
              { provide: OPEN_OAUTH_VALIDATOR, useValue: oauthValidator },
            ]
          : []),
      ],
    }).compile();
  }

  describe('API key authentication fallback (OPEN_API_KEY_VALIDATOR)', () => {
    const apiKeyPayload: JwtApiKeyPayload = {
      sub: 'user-1',
      workspaceId: 'ws-1',
      apiKeyId: 'apikey-1',
      type: JwtType.API_KEY,
    };

    it('delegates JwtType.API_KEY validation to OPEN_API_KEY_VALIDATOR and attaches authType', async () => {
      const moduleRef = await buildModule();
      const strategy = moduleRef.get(JwtStrategy);

      const req = { raw: { workspaceId: 'ws-1', headers: {} }, headers: {} };
      const result = await strategy.validate(req, apiKeyPayload);

      expect(apiKeyValidator.validateApiKey).toHaveBeenCalledWith(
        apiKeyPayload,
      );
      expect(result).toEqual({
        user: mockUser,
        workspace: mockWorkspace,
        apiKeyId: 'apikey-1',
        authType: JwtType.API_KEY,
      });
    });

    it('propagates UnauthorizedException thrown by OPEN_API_KEY_VALIDATOR', async () => {
      apiKeyValidator.validateApiKey.mockRejectedValueOnce(
        new UnauthorizedException('Invalid or revoked API key'),
      );
      const moduleRef = await buildModule();
      const strategy = moduleRef.get(JwtStrategy);

      await expect(
        strategy.validate({ raw: { workspaceId: 'ws-1' } }, apiKeyPayload),
      ).rejects.toThrow('Invalid or revoked API key');
    });

    it('throws UnauthorizedException when neither EE nor OPEN_API_KEY_VALIDATOR is registered', async () => {
      const moduleRef = await buildModule({ withValidators: false });
      const strategy = moduleRef.get(JwtStrategy);

      await expect(
        strategy.validate({ raw: { workspaceId: 'ws-1' } }, apiKeyPayload),
      ).rejects.toThrow(UnauthorizedException);
    });
  });

  describe('OAuth access token authentication fallback (OPEN_OAUTH_VALIDATOR)', () => {
    const oauthPayload: JwtOAuthPayload = {
      sub: 'user-1',
      workspaceId: 'ws-1',
      grantId: 'grant-1',
      scope: 'read write',
      aud: 'https://docs.example.com/mcp',
      iss: 'https://docs.example.com',
      jti: 'jti-1',
      type: JwtType.OAUTH_ACCESS,
    };

    it('delegates JwtType.OAUTH_ACCESS validation to OPEN_OAUTH_VALIDATOR with workspaceId & host context', async () => {
      const moduleRef = await buildModule();
      const strategy = moduleRef.get(JwtStrategy);

      const req = {
        raw: {
          workspaceId: 'ws-1',
          headers: { host: 'docs.example.com' },
        },
        headers: {},
      };
      const result = await strategy.validate(req, oauthPayload);

      expect(oauthValidator.validateOAuthToken).toHaveBeenCalledWith(
        oauthPayload,
        {
          workspaceId: 'ws-1',
          host: 'docs.example.com',
        },
      );
      expect(result).toEqual({
        user: mockUser,
        workspace: mockWorkspace,
        oauth: {
          grantId: 'grant-1',
          clientId: 'client-1',
          scopes: ['read', 'write'],
        },
        authType: JwtType.OAUTH_ACCESS,
      });
    });

    it('falls back to req.headers.host when req.raw.headers is absent', async () => {
      const moduleRef = await buildModule();
      const strategy = moduleRef.get(JwtStrategy);

      const req = {
        raw: { workspaceId: 'ws-1' },
        headers: { host: 'fallback.example.com' },
      };
      await strategy.validate(req, oauthPayload);

      expect(oauthValidator.validateOAuthToken).toHaveBeenCalledWith(
        oauthPayload,
        {
          workspaceId: 'ws-1',
          host: 'fallback.example.com',
        },
      );
    });

    it('propagates UnauthorizedException thrown by OPEN_OAUTH_VALIDATOR', async () => {
      oauthValidator.validateOAuthToken.mockRejectedValueOnce(
        new UnauthorizedException('OAuth grant expired due to inactivity'),
      );
      const moduleRef = await buildModule();
      const strategy = moduleRef.get(JwtStrategy);

      await expect(
        strategy.validate(
          { raw: { workspaceId: 'ws-1', headers: {} }, headers: {} },
          oauthPayload,
        ),
      ).rejects.toThrow('OAuth grant expired due to inactivity');
    });

    it('throws UnauthorizedException when neither EE nor OPEN_OAUTH_VALIDATOR is registered', async () => {
      const moduleRef = await buildModule({ withValidators: false });
      const strategy = moduleRef.get(JwtStrategy);

      await expect(
        strategy.validate(
          { raw: { workspaceId: 'ws-1', headers: {} }, headers: {} },
          oauthPayload,
        ),
      ).rejects.toThrow(UnauthorizedException);
    });
  });

  describe('Workspace boundary and interactive session checks', () => {
    it('rejects cross-workspace tokens with UnauthorizedException', async () => {
      const moduleRef = await buildModule();
      const strategy = moduleRef.get(JwtStrategy);

      await expect(
        strategy.validate(
          { raw: { workspaceId: 'ws-other' } },
          {
            sub: 'user-1',
            workspaceId: 'ws-1',
            apiKeyId: 'apikey-1',
            type: JwtType.API_KEY,
          },
        ),
      ).rejects.toThrow('Workspace does not match');
    });

    it('continues validating interactive JwtType.ACCESS session tokens normally', async () => {
      const moduleRef = await buildModule();
      const strategy = moduleRef.get(JwtStrategy);

      const accessPayload: JwtPayload = {
        sub: 'user-1',
        email: 'alice@example.com',
        workspaceId: 'ws-1',
        type: 'access',
        sessionId: 'sess-1',
      };
      const req: any = { raw: { workspaceId: 'ws-1' } };
      const result = await strategy.validate(req, accessPayload);

      expect(result).toEqual({
        user: mockUser,
        workspace: mockWorkspace,
        authType: JwtType.ACCESS,
      });
      expect(req.raw.sessionId).toBe('sess-1');
      expect(sessionActivityService.trackActivity).toHaveBeenCalledWith(
        'sess-1',
        'user-1',
        'ws-1',
      );
    });
  });
});
