import { Global, Module } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { GUARDS_METADATA } from '@nestjs/common/constants';
import { ThrottlerGuard } from '@nestjs/throttler';
import { UserRepo } from '@docmost/db/repos/user/user.repo';
import { WorkspaceRepo } from '@docmost/db/repos/workspace/workspace.repo';
import { IS_PUBLIC_KEY } from '../../../common/decorators/public.decorator';
import { REQUIRE_SESSION_AUTH_KEY } from '../../../common/decorators/require-session-auth.decorator';
import { SKIP_TRANSFORM_KEY } from '../../../common/decorators/skip-transform.decorator';
import { JwtAuthGuard } from '../../../common/guards/jwt-auth.guard';
import { EventName } from '../../../common/events/event.contants';
import { AUDIT_SERVICE } from '../../../integrations/audit/audit.service';
import { DomainService } from '../../../integrations/environment/domain.service';
import { EnvironmentService } from '../../../integrations/environment/environment.service';
import {
  ALL_NAMED_THROTTLERS_SKIPPED,
  OAUTH_AUTHORIZE_THROTTLER,
  OAUTH_REGISTER_THROTTLER,
  OAUTH_TOKEN_THROTTLER,
} from '../../../integrations/throttle/throttler-names';
import { OPEN_OAUTH_VALIDATOR } from '../../open-mcp.interfaces';
import { OpenOAuthModule } from '../open-oauth.module';
import { OpenOAuthRepo } from '../repos/open-oauth.repo';
import { OpenOAuthPasswordResetListener } from '../listeners/open-oauth-password-reset.listener';
import { OpenOAuthMetadataController } from './open-oauth-metadata.controller';
import { OpenOAuthProtocolController } from './open-oauth-protocol.controller';
import { OpenOAuthConsentController } from './open-oauth-consent.controller';
import {
  OAuthProtocolException,
  OpenOAuthService,
} from '../services/open-oauth.service';

describe('OpenOAuth Controllers (Metadata, Protocol, Consent)', () => {
  const WORKSPACE_ID = '01950000-0000-7000-8000-000000000001';
  const USER_ID = '01950000-0000-7000-8000-000000000002';
  const CLIENT_ID = '01950000-0000-7000-8000-000000000003';
  const GRANT_ID = '01950000-0000-7000-8000-000000000004';

  let metadataController: OpenOAuthMetadataController;
  let protocolController: OpenOAuthProtocolController;
  let consentController: OpenOAuthConsentController;
  let oauthService: jest.Mocked<OpenOAuthService>;
  let domainService: { getWorkspaceUrl: jest.Mock };
  let environmentService: { getAppUrl: jest.Mock };

  const mockWorkspace: any = {
    id: WORKSPACE_ID,
    hostname: 'acme',
    customDomain: null,
  };

  const mockUser: any = {
    id: USER_ID,
    email: 'alice@example.com',
  };

  beforeEach(() => {
    oauthService = {
      registerClient: jest.fn(),
      exchangeToken: jest.fn(),
      revokeToken: jest.fn(),
      getAuthorizeInfo: jest.fn(),
      authorize: jest.fn(),
      listActiveGrants: jest.fn(),
      revokeUserGrant: jest.fn(),
      resolveBaseUrl: jest.fn().mockReturnValue('https://acme.docmost.com'),
    } as any;

    domainService = {
      getWorkspaceUrl: jest.fn().mockReturnValue('https://acme.docmost.com'),
    };

    environmentService = {
      getAppUrl: jest.fn().mockReturnValue('http://localhost:3000'),
    };

    metadataController = new OpenOAuthMetadataController(
      domainService as any,
      environmentService as any,
    );
    protocolController = new OpenOAuthProtocolController(
      oauthService,
      domainService as any,
      environmentService as any,
    );
    consentController = new OpenOAuthConsentController(oauthService);
  });

  describe('Decorator & Guard Security Invariants', () => {
    it('marks metadata & protocol endpoints @Public() + @SkipTransform(), and consent endpoints @UseGuards(JwtAuthGuard) + @RequireSessionAuth()', () => {
      // Metadata controller
      expect(
        Reflect.getMetadata(IS_PUBLIC_KEY, OpenOAuthMetadataController),
      ).toBe(true);
      expect(
        Reflect.getMetadata(
          SKIP_TRANSFORM_KEY,
          OpenOAuthMetadataController.prototype.getProtectedResourceMetadata,
        ),
      ).toBe(true);
      expect(
        Reflect.getMetadata(
          SKIP_TRANSFORM_KEY,
          OpenOAuthMetadataController.prototype.getMcpProtectedResourceMetadata,
        ),
      ).toBe(true);
      expect(
        Reflect.getMetadata(
          SKIP_TRANSFORM_KEY,
          OpenOAuthMetadataController.prototype.getAuthorizationServerMetadata,
        ),
      ).toBe(true);

      // Protocol controller
      expect(
        Reflect.getMetadata(IS_PUBLIC_KEY, OpenOAuthProtocolController),
      ).toBe(true);
      for (const method of [
        protocolController.authorizeRedirect,
        protocolController.register,
        protocolController.token,
        protocolController.revoke,
      ]) {
        expect(Reflect.getMetadata(SKIP_TRANSFORM_KEY, method)).toBe(true);
      }

      // Consent controller: session-only, NOT public, NOT skip-transform
      expect(
        Reflect.getMetadata(IS_PUBLIC_KEY, OpenOAuthConsentController),
      ).toBeUndefined();
      expect(
        Reflect.getMetadata(
          REQUIRE_SESSION_AUTH_KEY,
          OpenOAuthConsentController,
        ),
      ).toBe(true);
      const consentGuards = Reflect.getMetadata(
        GUARDS_METADATA,
        OpenOAuthConsentController,
      );
      expect(consentGuards).toContain(JwtAuthGuard);
      for (const method of [
        consentController.authorizeInfo,
        consentController.authorize,
        consentController.listGrants,
        consentController.revokeGrant,
      ]) {
        expect(Reflect.getMetadata(SKIP_TRANSFORM_KEY, method)).toBeUndefined();
      }
    });

    it('pairs ThrottlerGuard with ALL_NAMED_THROTTLERS_SKIPPED on register, token, and consent authorize', () => {
      const checkNamedThrottler = (
        handler: (...args: any[]) => unknown,
        activeName: string,
      ) => {
        const guards = Reflect.getMetadata(GUARDS_METADATA, handler);
        expect(guards).toContain(ThrottlerGuard);
        for (const name of Object.keys(ALL_NAMED_THROTTLERS_SKIPPED)) {
          const skipped = Reflect.getMetadata(`THROTTLER:SKIP${name}`, handler);
          expect(skipped).toBe(name !== activeName);
        }
      };

      checkNamedThrottler(
        OpenOAuthProtocolController.prototype.register,
        OAUTH_REGISTER_THROTTLER,
      );
      checkNamedThrottler(
        OpenOAuthProtocolController.prototype.token,
        OAUTH_TOKEN_THROTTLER,
      );
      checkNamedThrottler(
        OpenOAuthConsentController.prototype.authorize,
        OAUTH_AUTHORIZE_THROTTLER,
      );
    });
  });

  describe('OpenOAuthMetadataController', () => {
    it('serves RFC 9728 root & /mcp protected resource metadata and RFC 8414 authorization server metadata', () => {
      const wsReq: any = { raw: { workspace: mockWorkspace } };
      expect(metadataController.getProtectedResourceMetadata(wsReq)).toEqual({
        resource: 'https://acme.docmost.com',
        authorization_servers: ['https://acme.docmost.com'],
        scopes_supported: ['read', 'write'],
        bearer_methods_supported: ['header'],
        resource_name: 'Docmost',
      });

      expect(metadataController.getMcpProtectedResourceMetadata(wsReq)).toEqual(
        {
          resource: 'https://acme.docmost.com/mcp',
          authorization_servers: ['https://acme.docmost.com'],
          scopes_supported: ['read', 'write'],
          bearer_methods_supported: ['header'],
          resource_name: 'Docmost MCP',
        },
      );

      const fallbackReq: any = { raw: {} };
      expect(
        metadataController.getAuthorizationServerMetadata(fallbackReq),
      ).toEqual({
        issuer: 'http://localhost:3000',
        authorization_endpoint: 'http://localhost:3000/api/oauth/authorize',
        token_endpoint: 'http://localhost:3000/api/oauth/token',
        registration_endpoint: 'http://localhost:3000/api/oauth/register',
        revocation_endpoint: 'http://localhost:3000/api/oauth/revoke',
        response_types_supported: ['code'],
        grant_types_supported: ['authorization_code', 'refresh_token'],
        token_endpoint_auth_methods_supported: [
          'none',
          'client_secret_post',
          'client_secret_basic',
        ],
        revocation_endpoint_auth_methods_supported: [
          'none',
          'client_secret_post',
          'client_secret_basic',
        ],
        code_challenge_methods_supported: ['S256'],
        scopes_supported: ['read', 'write'],
      });
    });
  });

  describe('OpenOAuthProtocolController', () => {
    const createMockReply = () => {
      const headers: Record<string, string> = {};
      const reply: any = {
        statusCode: 200,
        headers,
        header: jest.fn((k: string, v: string) => {
          headers[k.toLowerCase()] = v;
          return reply;
        }),
        status: jest.fn((code: number) => {
          reply.statusCode = code;
          return reply;
        }),
        redirect: jest.fn((url: string) => {
          headers['location'] = url;
          return reply;
        }),
        send: jest.fn((payload: any) => payload),
      };
      return reply;
    };

    it('redirects GET /api/oauth/authorize 302 to /oauth/consent preserving raw query string', () => {
      const req: any = {
        raw: {
          workspace: mockWorkspace,
          url: '/api/oauth/authorize?response_type=code&client_id=c1&redirect_uri=http%3A%2F%2F127.0.0.1%3A9999%2Fcb&state=s1&code_challenge=ch&code_challenge_method=S256',
        },
      };
      const reply = createMockReply();

      protocolController.authorizeRedirect(req, reply);

      expect(reply.status).toHaveBeenCalledWith(302);
      expect(reply.redirect).toHaveBeenCalledWith(
        'https://acme.docmost.com/oauth/consent?response_type=code&client_id=c1&redirect_uri=http%3A%2F%2F127.0.0.1%3A9999%2Fcb&state=s1&code_challenge=ch&code_challenge_method=S256',
      );
    });

    it('handles POST /api/oauth/register 201 and maps OAuthProtocolException to raw RFC JSON error', async () => {
      const createdPayload: any = {
        client_id: CLIENT_ID,
        client_name: 'MCP Client',
        redirect_uris: ['http://127.0.0.1:8080/cb'],
        grant_types: ['authorization_code', 'refresh_token'],
        response_types: ['code'],
        token_endpoint_auth_method: 'none',
        scope: 'read write',
        client_id_issued_at: 1700000000,
      };
      oauthService.registerClient.mockResolvedValueOnce(createdPayload);

      const req: any = {
        raw: { workspaceId: WORKSPACE_ID },
        body: { redirect_uris: ['http://127.0.0.1:8080/cb'] },
      };
      const replyOk = createMockReply();
      const bodyOk = await protocolController.register(req, replyOk);
      expect(replyOk.status).toHaveBeenCalledWith(201);
      expect(bodyOk).toEqual(createdPayload);

      oauthService.registerClient.mockRejectedValueOnce(
        new OAuthProtocolException(
          400,
          'invalid_redirect_uri',
          'Redirect URI invalid',
        ),
      );
      const replyErr = createMockReply();
      const bodyErr = await protocolController.register(req, replyErr);
      expect(replyErr.status).toHaveBeenCalledWith(400);
      expect(bodyErr).toEqual({
        error: 'invalid_redirect_uri',
        error_description: 'Redirect URI invalid',
      });
    });

    it('handles POST /api/oauth/token with Cache-Control: no-store for both form-urlencoded and JSON, including 401 invalid_client', async () => {
      oauthService.exchangeToken.mockResolvedValueOnce({
        access_token: 'jwt-123',
        token_type: 'Bearer',
        expires_in: 3600,
        refresh_token: 'ref-123',
        scope: 'read write',
      });

      const formReq: any = {
        raw: { workspaceId: WORKSPACE_ID },
        headers: { authorization: 'Basic YzE6czE=' },
        body: 'grant_type=authorization_code&code=abc&code_verifier=xyz',
      };
      const replyOk = createMockReply();
      const resOk = await protocolController.token(formReq, replyOk);

      expect(replyOk.headers['cache-control']).toBe('no-store');
      expect(replyOk.headers['pragma']).toBe('no-cache');
      expect(oauthService.exchangeToken).toHaveBeenCalledWith(
        WORKSPACE_ID,
        {
          grant_type: 'authorization_code',
          code: 'abc',
          code_verifier: 'xyz',
        },
        'Basic YzE6czE=',
      );
      expect(replyOk.status).toHaveBeenCalledWith(200);
      expect(resOk).toMatchObject({ access_token: 'jwt-123' });

      oauthService.exchangeToken.mockRejectedValueOnce(
        new OAuthProtocolException(401, 'invalid_client', 'Bad credentials'),
      );
      const replyErr = createMockReply();
      const resErr = await protocolController.token(formReq, replyErr);
      expect(replyErr.headers['cache-control']).toBe('no-store');
      expect(replyErr.status).toHaveBeenCalledWith(401);
      expect(resErr).toEqual({
        error: 'invalid_client',
        error_description: 'Bad credentials',
      });
    });

    it('handles POST /api/oauth/revoke returning 200 {}', async () => {
      oauthService.revokeToken.mockResolvedValueOnce({});
      const req: any = {
        raw: { workspaceId: WORKSPACE_ID },
        headers: {},
        body: { token: 'some-token' },
      };
      const reply = createMockReply();
      const res = await protocolController.revoke(req, reply);
      expect(reply.status).toHaveBeenCalledWith(200);
      expect(res).toEqual({});
    });
  });

  describe('OpenOAuthConsentController', () => {
    it('delegates authorize-info, authorize, grants, and grants/revoke to OpenOAuthService', async () => {
      oauthService.getAuthorizeInfo.mockResolvedValue({
        clientName: 'Claude Code',
        redirectUri: 'http://127.0.0.1:8080/cb',
        scopes: ['read', 'write'],
        clientCreatedAt: '2026-12-01T00:00:00.000Z',
        verified: false,
      });
      oauthService.authorize.mockResolvedValue({
        redirectUrl: 'http://127.0.0.1:8080/cb?code=123',
      });
      oauthService.listActiveGrants.mockResolvedValue([]);
      oauthService.revokeUserGrant.mockResolvedValue({ success: true });

      const info = await consentController.authorizeInfo(mockWorkspace, {
        client_id: CLIENT_ID,
        redirect_uri: 'http://127.0.0.1:8080/cb',
        code_challenge: 'ch',
        code_challenge_method: 'S256',
      });
      expect(info.clientName).toBe('Claude Code');

      const authRes = await consentController.authorize(
        mockUser,
        mockWorkspace,
        {
          client_id: CLIENT_ID,
          redirect_uri: 'http://127.0.0.1:8080/cb',
          code_challenge: 'ch',
          code_challenge_method: 'S256',
          approved: true,
        },
      );
      expect(authRes.redirectUrl).toBe('http://127.0.0.1:8080/cb?code=123');

      const grants = await consentController.listGrants(
        mockUser,
        mockWorkspace,
      );
      expect(grants).toEqual([]);

      const revoked = await consentController.revokeGrant(
        mockUser,
        mockWorkspace,
        { grantId: GRANT_ID },
      );
      expect(revoked).toEqual({ success: true });
    });
  });

  describe('OpenOAuthModule DI & Password Reset Event Metadata', () => {
    it('exports OpenOAuthService and aliases OPEN_OAUTH_VALIDATOR to OpenOAuthService', async () => {
      @Global()
      @Module({
        providers: [
          { provide: UserRepo, useValue: {} },
          { provide: WorkspaceRepo, useValue: {} },
          {
            provide: EnvironmentService,
            useValue: {
              getAppSecret: () => 'secret',
              getAppUrl: () => 'http://localhost:3000',
            },
          },
          {
            provide: DomainService,
            useValue: { getWorkspaceUrl: () => 'http://localhost:3000' },
          },
          { provide: AUDIT_SERVICE, useValue: { log: jest.fn() } },
        ],
        exports: [
          UserRepo,
          WorkspaceRepo,
          EnvironmentService,
          DomainService,
          AUDIT_SERVICE,
        ],
      })
      class MockGlobalsModule {}

      const moduleRef = await Test.createTestingModule({
        imports: [MockGlobalsModule, OpenOAuthModule],
      })
        .overrideProvider(OpenOAuthRepo)
        .useValue({})
        .overrideGuard(ThrottlerGuard)
        .useValue({ canActivate: () => true })
        .overrideGuard(JwtAuthGuard)
        .useValue({ canActivate: () => true })
        .compile();

      const service = moduleRef.get(OpenOAuthService);
      const validator = moduleRef.get(OPEN_OAUTH_VALIDATOR);
      expect(service).toBeDefined();
      expect(validator).toBe(service);

      const eventMeta = Reflect.getMetadata(
        'EVENT_LISTENER_METADATA',
        OpenOAuthPasswordResetListener.prototype.handleUserPasswordReset,
      );
      expect(eventMeta).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ event: EventName.USER_PASSWORD_RESET }),
        ]),
      );
    });
  });
});
