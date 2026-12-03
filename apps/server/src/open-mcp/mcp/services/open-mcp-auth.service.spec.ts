import { UnauthorizedException } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { Test, TestingModule } from '@nestjs/testing';
import { FastifyRequest } from 'fastify';
import * as jwt from 'jsonwebtoken';
import { Feature } from '../../../common/features';
import { JwtType } from '../../../core/auth/dto/jwt-payload';
import { WorkspaceRepo } from '@docmost/db/repos/workspace/workspace.repo';
import { AUDIT_SERVICE } from '../../../integrations/audit/audit.service';
import { DomainService } from '../../../integrations/environment/domain.service';
import { EnvironmentService } from '../../../integrations/environment/environment.service';
import { LicenseCheckService } from '../../../integrations/environment/license-check.service';
import {
  IOpenApiKeyValidator,
  IOpenOAuthValidator,
  OPEN_API_KEY_VALIDATOR,
  OPEN_OAUTH_VALIDATOR,
} from '../../open-mcp.interfaces';
import {
  isMcpAuthFailure,
  isMcpAuthSuccess,
  OpenMcpAuthService,
} from './open-mcp-auth.service';

const TEST_SECRET = 'mcp-unit-test-secret-key-at-least-32-chars';
const WORKSPACE_ID = '01950000-0000-7000-8000-000000000001';
const USER_ID = '01950000-0000-7000-8000-000000000002';
const API_KEY_ID = '01950000-0000-7000-8000-000000000003';
const GRANT_ID = '01950000-0000-7000-8000-000000000004';
const CLIENT_ID = '01950000-0000-7000-8000-000000000005';
const BASE_URL = 'https://docs.example.com';
const RESOURCE_METADATA_URL = `${BASE_URL}/.well-known/oauth-protected-resource/mcp`;

function buildMockWorkspace(overrides: Record<string, any> = {}): any {
  return {
    id: WORKSPACE_ID,
    name: 'Acme Docs',
    hostname: 'acme',
    customDomain: null,
    licenseKey: 'lic_test',
    plan: 'enterprise',
    deletedAt: null,
    settings: {
      ai: {
        mcp: true,
        enforceMcpOauth: false,
      },
    },
    ...overrides,
  };
}

function buildMockUser(overrides: Record<string, any> = {}): any {
  return {
    id: USER_ID,
    name: 'Ada Lovelace',
    email: 'ada@example.com',
    role: 'admin',
    workspaceId: WORKSPACE_ID,
    locale: 'en',
    timezone: 'UTC',
    deactivatedAt: null,
    deletedAt: null,
    ...overrides,
  };
}

function buildRequest(opts: {
  workspaceId?: string | null;
  authorization?: string;
  cookies?: Record<string, string>;
  host?: string;
}): FastifyRequest {
  return {
    headers: {
      ...(opts.authorization !== undefined
        ? { authorization: opts.authorization }
        : {}),
      host: opts.host ?? 'docs.example.com',
    },
    cookies: opts.cookies ?? {},
    raw: {
      workspaceId:
        opts.workspaceId === undefined ? WORKSPACE_ID : opts.workspaceId,
    },
  } as unknown as FastifyRequest;
}

describe('OpenMcpAuthService', () => {
  let service: OpenMcpAuthService;
  let workspaceRepo: { findById: jest.Mock };
  let licenseCheckService: { hasFeature: jest.Mock };
  let domainService: { getWorkspaceUrl: jest.Mock };
  let environmentService: { getAppSecret: jest.Mock };
  let auditService: { setActorId: jest.Mock; setActorType: jest.Mock };
  let apiKeyValidator: jest.Mocked<IOpenApiKeyValidator>;
  let oauthValidator: jest.Mocked<IOpenOAuthValidator>;

  beforeEach(async () => {
    workspaceRepo = {
      findById: jest.fn().mockResolvedValue(buildMockWorkspace()),
    };
    licenseCheckService = {
      hasFeature: jest.fn().mockReturnValue(true),
    };
    domainService = {
      getWorkspaceUrl: jest.fn().mockReturnValue(BASE_URL),
    };
    environmentService = {
      getAppSecret: jest.fn().mockReturnValue(TEST_SECRET),
    };
    auditService = {
      setActorId: jest.fn(),
      setActorType: jest.fn(),
    };
    apiKeyValidator = {
      validateApiKey: jest.fn().mockResolvedValue({
        user: buildMockUser(),
        workspace: buildMockWorkspace(),
        apiKeyId: API_KEY_ID,
      }),
    };
    oauthValidator = {
      validateOAuthToken: jest.fn().mockResolvedValue({
        user: buildMockUser(),
        workspace: buildMockWorkspace(),
        oauth: {
          grantId: GRANT_ID,
          clientId: CLIENT_ID,
          scopes: ['read', 'write'],
        },
      }),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        OpenMcpAuthService,
        { provide: WorkspaceRepo, useValue: workspaceRepo },
        { provide: LicenseCheckService, useValue: licenseCheckService },
        { provide: DomainService, useValue: domainService },
        { provide: EnvironmentService, useValue: environmentService },
        { provide: AUDIT_SERVICE, useValue: auditService },
        { provide: OPEN_API_KEY_VALIDATOR, useValue: apiKeyValidator },
        { provide: OPEN_OAUTH_VALIDATOR, useValue: oauthValidator },
      ],
    }).compile();

    service = module.get(OpenMcpAuthService);
  });

  describe('1. Workspace resolution & mcpEnabled master switch', () => {
    it('returns 404 when req.raw.workspaceId is missing', async () => {
      const result = await service.authenticate(
        buildRequest({ workspaceId: null }),
      );

      expect(result).toEqual({
        ok: false,
        status: 404,
        body: {
          error: 'not_found',
          error_description: 'Workspace not found',
        },
      });
      expect(workspaceRepo.findById).not.toHaveBeenCalled();
    });

    it('returns 404 when workspace does not exist in DB', async () => {
      workspaceRepo.findById.mockResolvedValueOnce(undefined);

      const result = await service.authenticate(buildRequest({}));

      expect(workspaceRepo.findById).toHaveBeenCalledWith(WORKSPACE_ID, {
        withLicenseKey: true,
      });
      expect(result).toEqual({
        ok: false,
        status: 404,
        body: {
          error: 'not_found',
          error_description: 'Workspace not found',
        },
      });
    });

    it('returns 403 mcp_disabled when workspace.settings.ai.mcp is false or unset', async () => {
      workspaceRepo.findById.mockResolvedValueOnce(
        buildMockWorkspace({ settings: { ai: { mcp: false } } }),
      );

      const result = await service.authenticate(buildRequest({}));

      expect(result).toEqual({
        ok: false,
        status: 403,
        body: {
          error: 'mcp_disabled',
          error_description: 'MCP server is disabled for this workspace',
        },
      });
    });

    it('returns 403 mcp_disabled when Feature.MCP entitlement is false', async () => {
      licenseCheckService.hasFeature.mockReturnValueOnce(false);

      const result = await service.authenticate(buildRequest({}));

      expect(licenseCheckService.hasFeature).toHaveBeenCalledWith(
        'lic_test',
        Feature.MCP,
        'enterprise',
      );
      expect(result).toEqual({
        ok: false,
        status: 403,
        body: {
          error: 'mcp_disabled',
          error_description: 'MCP server is disabled for this workspace',
        },
      });
    });
  });

  describe('2. Bearer-only token extraction & RFC 9728 WWW-Authenticate', () => {
    it('returns 401 with RFC 9728 resource_metadata challenge when Authorization header is missing', async () => {
      const result = await service.authenticate(buildRequest({}));

      expect(result).toEqual({
        ok: false,
        status: 401,
        headers: {
          'WWW-Authenticate': `Bearer resource_metadata="${RESOURCE_METADATA_URL}"`,
        },
        body: {
          error: 'unauthorized',
          error_description: 'Bearer token required',
        },
      });
    });

    it('strictly ignores authToken session cookies when Bearer header is absent (401)', async () => {
      const sessionCookieJwt = jwt.sign(
        {
          sub: USER_ID,
          email: 'ada@example.com',
          workspaceId: WORKSPACE_ID,
          type: JwtType.ACCESS,
        },
        TEST_SECRET,
        { expiresIn: 3600 },
      );

      const result = await service.authenticate(
        buildRequest({ cookies: { authToken: sessionCookieJwt } }),
      );

      expect(result.ok).toBe(false);
      if (isMcpAuthFailure(result)) {
        expect(result.status).toBe(401);
        expect(result.body.error).toBe('unauthorized');
        expect(result.headers?.['WWW-Authenticate']).toBe(
          `Bearer resource_metadata="${RESOURCE_METADATA_URL}"`,
        );
      }
    });

    it('rejects non-Bearer Authorization schemes with 401', async () => {
      const result = await service.authenticate(
        buildRequest({ authorization: 'Basic dXNlcjpwYXNz' }),
      );

      expect(result.ok).toBe(false);
      if (isMcpAuthFailure(result)) {
        expect(result.status).toBe(401);
        expect(result.body.error).toBe('unauthorized');
      }
    });
  });

  describe('3. JWT verification & interactive session token rejection', () => {
    it('returns 401 invalid_token when JWT signature is invalid or expired', async () => {
      const wrongSecretJwt = jwt.sign(
        {
          sub: USER_ID,
          workspaceId: WORKSPACE_ID,
          apiKeyId: API_KEY_ID,
          type: JwtType.API_KEY,
        },
        'wrong-secret',
        { expiresIn: 3600 },
      );

      const result = await service.authenticate(
        buildRequest({ authorization: `Bearer ${wrongSecretJwt}` }),
      );

      expect(result).toEqual({
        ok: false,
        status: 401,
        headers: {
          'WWW-Authenticate': `Bearer error="invalid_token", error_description="Invalid or expired token", resource_metadata="${RESOURCE_METADATA_URL}"`,
        },
        body: {
          error: 'invalid_token',
          error_description: 'Invalid or expired token',
        },
      });
    });

    it('returns 401 invalid_token when JWT exp claim has expired', async () => {
      const expiredJwt = jwt.sign(
        {
          sub: USER_ID,
          workspaceId: WORKSPACE_ID,
          apiKeyId: API_KEY_ID,
          type: JwtType.API_KEY,
        },
        TEST_SECRET,
        { expiresIn: -60 },
      );

      const result = await service.authenticate(
        buildRequest({ authorization: `Bearer ${expiredJwt}` }),
      );

      expect(result.ok).toBe(false);
      if (isMcpAuthFailure(result)) {
        expect(result.status).toBe(401);
        expect(result.body.error).toBe('invalid_token');
      }
    });

    it('rejects JwtType.ACCESS interactive session tokens sent as Bearer with 401', async () => {
      const accessJwt = jwt.sign(
        {
          sub: USER_ID,
          email: 'ada@example.com',
          workspaceId: WORKSPACE_ID,
          type: JwtType.ACCESS,
        },
        TEST_SECRET,
        { expiresIn: 3600 },
      );

      const result = await service.authenticate(
        buildRequest({ authorization: `Bearer ${accessJwt}` }),
      );

      expect(result.ok).toBe(false);
      if (isMcpAuthFailure(result)) {
        expect(result.status).toBe(401);
        expect(result.body.error).toBe('invalid_token');
        expect(result.headers?.['WWW-Authenticate']).toContain(
          'error="invalid_token"',
        );
      }
      expect(apiKeyValidator.validateApiKey).not.toHaveBeenCalled();
      expect(oauthValidator.validateOAuthToken).not.toHaveBeenCalled();
    });

    it('rejects tokens whose payload.workspaceId does not match the request workspace', async () => {
      const crossWorkspaceJwt = jwt.sign(
        {
          sub: USER_ID,
          workspaceId: '01950000-0000-7000-8000-999999999999',
          apiKeyId: API_KEY_ID,
          type: JwtType.API_KEY,
        },
        TEST_SECRET,
        { expiresIn: 3600 },
      );

      const result = await service.authenticate(
        buildRequest({ authorization: `Bearer ${crossWorkspaceJwt}` }),
      );

      expect(result.ok).toBe(false);
      if (isMcpAuthFailure(result)) {
        expect(result.status).toBe(401);
        expect(result.body.error).toBe('invalid_token');
      }
    });
  });

  describe('4. API key authentication & enforceMcpOauth policy', () => {
    it('rejects API keys with 401 when enforceMcpOauth is enabled on the workspace', async () => {
      workspaceRepo.findById.mockResolvedValueOnce(
        buildMockWorkspace({
          settings: { ai: { mcp: true, enforceMcpOauth: true } },
        }),
      );
      const apiKeyJwt = jwt.sign(
        {
          sub: USER_ID,
          workspaceId: WORKSPACE_ID,
          apiKeyId: API_KEY_ID,
          type: JwtType.API_KEY,
        },
        TEST_SECRET,
        { expiresIn: 3600 },
      );

      const result = await service.authenticate(
        buildRequest({ authorization: `Bearer ${apiKeyJwt}` }),
      );

      expect(result).toEqual({
        ok: false,
        status: 401,
        headers: {
          'WWW-Authenticate': `Bearer error="invalid_token", error_description="OAuth authentication is enforced for MCP in this workspace", resource_metadata="${RESOURCE_METADATA_URL}"`,
        },
        body: {
          error: 'invalid_token',
          error_description:
            'OAuth authentication is enforced for MCP in this workspace',
        },
      });
      expect(apiKeyValidator.validateApiKey).not.toHaveBeenCalled();
    });

    it('authenticates valid API keys with read+write scopes when enforceMcpOauth is false', async () => {
      const apiKeyJwt = jwt.sign(
        {
          sub: USER_ID,
          workspaceId: WORKSPACE_ID,
          apiKeyId: API_KEY_ID,
          type: JwtType.API_KEY,
        },
        TEST_SECRET,
        { expiresIn: 3600 },
      );

      const result = await service.authenticate(
        buildRequest({ authorization: `Bearer ${apiKeyJwt}` }),
      );

      expect(result.ok).toBe(true);
      if (isMcpAuthSuccess(result)) {
        expect(result.authContext.authType).toBe(JwtType.API_KEY);
        expect(result.authContext.scopes).toEqual(['read', 'write']);
        expect(result.authContext.apiKeyId).toBe(API_KEY_ID);
        expect(result.authContext.user.id).toBe(USER_ID);
        expect(result.authContext.token).toBe(apiKeyJwt);
        expect(typeof result.authContext.expiresAt).toBe('number');
      }
    });

    it('maps UnauthorizedException from apiKeyValidator into 401 invalid_token + WWW-Authenticate', async () => {
      apiKeyValidator.validateApiKey.mockRejectedValueOnce(
        new UnauthorizedException('API key has expired'),
      );
      const apiKeyJwt = jwt.sign(
        {
          sub: USER_ID,
          workspaceId: WORKSPACE_ID,
          apiKeyId: API_KEY_ID,
          type: JwtType.API_KEY,
        },
        TEST_SECRET,
        { expiresIn: 3600 },
      );

      const result = await service.authenticate(
        buildRequest({ authorization: `Bearer ${apiKeyJwt}` }),
      );

      expect(result.ok).toBe(false);
      if (isMcpAuthFailure(result)) {
        expect(result.status).toBe(401);
        expect(result.body.error).toBe('invalid_token');
        expect(result.headers?.['WWW-Authenticate']).toContain(
          `resource_metadata="${RESOURCE_METADATA_URL}"`,
        );
      }
    });

    it('resolves validators via ModuleRef.get(..., { strict: false }) when optional @Inject tokens are omitted', async () => {
      const mockModuleRef = {
        get: jest.fn((token: unknown) => {
          if (token === OPEN_API_KEY_VALIDATOR) return apiKeyValidator;
          if (token === OPEN_OAUTH_VALIDATOR) return oauthValidator;
          return undefined;
        }),
      } as unknown as ModuleRef;

      const standaloneService = new OpenMcpAuthService(
        workspaceRepo as any,
        licenseCheckService as any,
        domainService as any,
        environmentService as any,
        mockModuleRef,
        auditService as any,
        undefined,
        undefined,
      );

      const apiKeyJwt = jwt.sign(
        {
          sub: USER_ID,
          workspaceId: WORKSPACE_ID,
          apiKeyId: API_KEY_ID,
          type: JwtType.API_KEY,
        },
        TEST_SECRET,
        { expiresIn: 3600 },
      );

      const result = await standaloneService.authenticate(
        buildRequest({ authorization: `Bearer ${apiKeyJwt}` }),
      );

      expect(result.ok).toBe(true);
      expect(mockModuleRef.get).toHaveBeenCalledWith(OPEN_API_KEY_VALIDATOR, {
        strict: false,
      });
    });
  });

  describe('5. OAuth 2.1 access token authentication & scope validation', () => {
    it('authenticates OAuth access tokens (including when enforceMcpOauth is true) and preserves granted scopes', async () => {
      workspaceRepo.findById.mockResolvedValueOnce(
        buildMockWorkspace({
          settings: { ai: { mcp: true, enforceMcpOauth: true } },
        }),
      );
      oauthValidator.validateOAuthToken.mockResolvedValueOnce({
        user: buildMockUser(),
        workspace: buildMockWorkspace(),
        oauth: {
          grantId: GRANT_ID,
          clientId: CLIENT_ID,
          scopes: ['read'],
        },
      });

      const oauthJwt = jwt.sign(
        {
          sub: USER_ID,
          workspaceId: WORKSPACE_ID,
          grantId: GRANT_ID,
          scope: 'read',
          aud: `${BASE_URL}/mcp`,
          iss: BASE_URL,
          jti: '01950000-0000-7000-8000-000000000099',
          type: JwtType.OAUTH_ACCESS,
        },
        TEST_SECRET,
        { expiresIn: 3600 },
      );

      const result = await service.authenticate(
        buildRequest({
          authorization: `Bearer ${oauthJwt}`,
          host: 'docs.example.com',
        }),
      );

      expect(oauthValidator.validateOAuthToken).toHaveBeenCalledWith(
        expect.objectContaining({
          sub: USER_ID,
          grantId: GRANT_ID,
          type: JwtType.OAUTH_ACCESS,
        }),
        { workspaceId: WORKSPACE_ID, host: 'docs.example.com' },
      );
      expect(result.ok).toBe(true);
      if (isMcpAuthSuccess(result)) {
        expect(result.authContext.authType).toBe(JwtType.OAUTH_ACCESS);
        expect(result.authContext.scopes).toEqual(['read']);
        expect(result.authContext.grantId).toBe(GRANT_ID);
        expect(result.authContext.clientId).toBe(CLIENT_ID);
      }
    });

    it('returns 403 insufficient_scope with WWW-Authenticate when OAuth token has empty scopes', async () => {
      oauthValidator.validateOAuthToken.mockResolvedValueOnce({
        user: buildMockUser(),
        workspace: buildMockWorkspace(),
        oauth: {
          grantId: GRANT_ID,
          clientId: CLIENT_ID,
          scopes: [],
        },
      });

      const oauthJwt = jwt.sign(
        {
          sub: USER_ID,
          workspaceId: WORKSPACE_ID,
          grantId: GRANT_ID,
          scope: '',
          aud: `${BASE_URL}/mcp`,
          iss: BASE_URL,
          jti: '01950000-0000-7000-8000-000000000098',
          type: JwtType.OAUTH_ACCESS,
        },
        TEST_SECRET,
        { expiresIn: 3600 },
      );

      const result = await service.authenticate(
        buildRequest({ authorization: `Bearer ${oauthJwt}` }),
      );

      expect(result).toEqual({
        ok: false,
        status: 403,
        headers: {
          'WWW-Authenticate': `Bearer error="insufficient_scope", scope="read", resource_metadata="${RESOURCE_METADATA_URL}"`,
        },
        body: {
          error: 'insufficient_scope',
          error_description: 'At least read scope is required',
        },
      });
    });

    it('maps UnauthorizedException from oauthValidator into 401 invalid_token', async () => {
      oauthValidator.validateOAuthToken.mockRejectedValueOnce(
        new UnauthorizedException('OAuth grant expired due to inactivity'),
      );

      const oauthJwt = jwt.sign(
        {
          sub: USER_ID,
          workspaceId: WORKSPACE_ID,
          grantId: GRANT_ID,
          scope: 'read write',
          aud: `${BASE_URL}/mcp`,
          iss: BASE_URL,
          jti: '01950000-0000-7000-8000-000000000097',
          type: JwtType.OAUTH_ACCESS,
        },
        TEST_SECRET,
        { expiresIn: 3600 },
      );

      const result = await service.authenticate(
        buildRequest({ authorization: `Bearer ${oauthJwt}` }),
      );

      expect(result.ok).toBe(false);
      if (isMcpAuthFailure(result)) {
        expect(result.status).toBe(401);
        expect(result.body.error).toBe('invalid_token');
      }
    });
  });
});
