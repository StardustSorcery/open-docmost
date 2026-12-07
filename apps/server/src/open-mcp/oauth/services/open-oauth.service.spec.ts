import {
  BadRequestException,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { createHash } from 'node:crypto';
import * as jwt from 'jsonwebtoken';
import { OpenOAuthService, OAuthProtocolException } from './open-oauth.service';
import { OpenOAuthPasswordResetListener } from '../listeners/open-oauth-password-reset.listener';
import { OpenOAuthRepo } from '../repos/open-oauth.repo';
import { JwtOAuthPayload, JwtType } from '../../../core/auth/dto/jwt-payload';
import { AuditEvent, AuditResource } from '../../../common/events/audit-events';

function sha256Hex(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

function computeS256Challenge(verifier: string): string {
  return createHash('sha256').update(verifier, 'ascii').digest('base64url');
}

describe('OpenOAuthService & OpenOAuthPasswordResetListener', () => {
  const APP_SECRET = 'super-secret-test-key-for-oauth-21';
  const BASE_URL = 'https://docs.example.com';
  const WORKSPACE_ID = '01950000-0000-7000-8000-000000000001';
  const USER_ID = '01950000-0000-7000-8000-000000000002';
  const CLIENT_ID = '01950000-0000-7000-8000-000000000003';
  const GRANT_ID = '01950000-0000-7000-8000-000000000004';
  const VALID_VERIFIER =
    'dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk-valid-pkce-verifier';
  const VALID_CHALLENGE = computeS256Challenge(VALID_VERIFIER);

  let service: OpenOAuthService;
  let listener: OpenOAuthPasswordResetListener;
  let repo: jest.Mocked<OpenOAuthRepo>;
  const mockTrx: any = { __mockTrx: true };
  let userRepo: { findById: jest.Mock };
  let workspaceRepo: { findById: jest.Mock };
  let environmentService: { getAppSecret: jest.Mock; getAppUrl: jest.Mock };
  let domainService: { getWorkspaceUrl: jest.Mock };
  let auditService: {
    log: jest.Mock;
    setActorId: jest.Mock;
    setActorType: jest.Mock;
  };

  const mockWorkspace: any = {
    id: WORKSPACE_ID,
    name: 'Acme Docs',
    hostname: 'acme',
    customDomain: null,
    deletedAt: null,
  };

  const mockUser: any = {
    id: USER_ID,
    email: 'alice@example.com',
    name: 'Alice',
    workspaceId: WORKSPACE_ID,
    deactivatedAt: null,
    deletedAt: null,
  };

  const mockPublicClient: any = {
    id: CLIENT_ID,
    name: 'Claude Code',
    redirectUris: ['http://127.0.0.1:54321/callback', 'cursor://mcp/callback'],
    clientUri: null,
    logoUri: null,
    grantTypes: ['authorization_code', 'refresh_token'],
    scopes: ['read', 'write'],
    tokenEndpointAuthMethod: 'none',
    secretHash: null,
    isDynamic: true,
    workspaceId: WORKSPACE_ID,
    createdAt: new Date('2026-12-01T00:00:00.000Z'),
    updatedAt: new Date('2026-12-01T00:00:00.000Z'),
    deletedAt: null,
  };

  beforeEach(() => {
    repo = {
      insertClient: jest.fn(),
      findClientById: jest.fn(),
      upsertGrant: jest.fn(),
      findGrantById: jest.fn(),
      findActiveGrantByUserAndClient: jest.fn(),
      listActiveGrantsForUser: jest.fn(),
      touchGrantLastUsed: jest.fn(),
      revokeGrantAndTokens: jest.fn(),
      revokeGrantAndTokensByUserAndClient: jest.fn(),
      revokeAllUserGrantsAndTokens: jest.fn(),
      insertAuthorizationCode: jest.fn(),
      findAuthorizationCodeByHash: jest.fn(),
      consumeAuthorizationCode: jest.fn(),
      insertToken: jest.fn(),
      findTokenByJti: jest.fn(),
      findTokenByRefreshHash: jest.fn(),
      hasActiveSiblingTokenSince: jest.fn().mockResolvedValue(false),
      withGrantLock: jest
        .fn()
        .mockImplementation(async (grantId: string, wsId: string, fn: any) => {
          const lockedGrant = await repo.findGrantById(grantId, wsId);
          return fn(lockedGrant, mockTrx);
        }),
      rotateRefreshToken: jest.fn(),
      revokeTokenById: jest.fn(),
      revokeTokenByJti: jest.fn(),
      revokeTokenByRefreshHash: jest.fn(),
    } as any;

    userRepo = {
      findById: jest.fn().mockResolvedValue(mockUser),
    };

    workspaceRepo = {
      findById: jest.fn().mockResolvedValue(mockWorkspace),
    };

    environmentService = {
      getAppSecret: jest.fn().mockReturnValue(APP_SECRET),
      getAppUrl: jest.fn().mockReturnValue(BASE_URL),
    };

    domainService = {
      getWorkspaceUrl: jest.fn().mockReturnValue(BASE_URL),
    };

    auditService = {
      log: jest.fn(),
      setActorId: jest.fn(),
      setActorType: jest.fn(),
    };

    service = new OpenOAuthService(
      repo,
      userRepo as any,
      workspaceRepo as any,
      environmentService as any,
      domainService as any,
      auditService as any,
    );

    listener = new OpenOAuthPasswordResetListener(service);
  });

  describe('registerClient (RFC 7591)', () => {
    it('registers a dynamic public client with defaults and logs audit event', async () => {
      const createdAt = new Date('2026-12-03T10:00:00.000Z');
      repo.insertClient.mockResolvedValue({
        ...mockPublicClient,
        name: 'MCP Client',
        redirectUris: ['http://localhost:3333/oauth/callback'],
        createdAt,
      });

      const result = await service.registerClient(WORKSPACE_ID, {
        redirect_uris: ['http://localhost:3333/oauth/callback'],
      });

      expect(repo.insertClient).toHaveBeenCalledWith(
        expect.objectContaining({
          workspaceId: WORKSPACE_ID,
          name: 'MCP Client',
          redirectUris: ['http://localhost:3333/oauth/callback'],
          grantTypes: ['authorization_code', 'refresh_token'],
          scopes: ['read', 'write'],
          tokenEndpointAuthMethod: 'none',
          secretHash: null,
          isDynamic: true,
        }),
      );
      expect(auditService.log).toHaveBeenCalledWith(
        expect.objectContaining({
          event: AuditEvent.OAUTH_CLIENT_REGISTERED,
          resourceType: AuditResource.OAUTH_CLIENT,
          resourceId: CLIENT_ID,
        }),
      );
      expect(result).toEqual({
        client_id: CLIENT_ID,
        client_name: 'MCP Client',
        redirect_uris: ['http://localhost:3333/oauth/callback'],
        grant_types: ['authorization_code', 'refresh_token'],
        response_types: ['code'],
        token_endpoint_auth_method: 'none',
        scope: 'read write',
        client_id_issued_at: Math.floor(createdAt.getTime() / 1000),
      });
      expect(result).not.toHaveProperty('client_secret');
    });

    it('registers a confidential client and stores sha256 secretHash instead of raw secret', async () => {
      repo.insertClient.mockImplementation(async (input: any) => ({
        ...mockPublicClient,
        name: input.name,
        redirectUris: input.redirectUris,
        tokenEndpointAuthMethod: input.tokenEndpointAuthMethod,
        secretHash: input.secretHash,
        scopes: input.scopes,
      }));

      const result = await service.registerClient(WORKSPACE_ID, {
        client_name: 'Confidential Connector',
        redirect_uris: [
          'https://claude.ai/api/mcp/auth_callback',
          'http://[::1]:8080/cb',
          'cursor://anysphere.cursor/oauth',
        ],
        token_endpoint_auth_method: 'client_secret_basic',
        scope: 'read',
      });

      expect(result.client_secret).toEqual(expect.any(String));
      expect(result.client_secret!.length).toBeGreaterThanOrEqual(32);
      expect(result.client_secret_expires_at).toBe(0);
      expect(result.scope).toBe('read');

      const insertedArg = repo.insertClient.mock.calls[0][0];
      expect(insertedArg.secretHash).toBe(sha256Hex(result.client_secret!));
      expect(insertedArg.secretHash).not.toBe(result.client_secret);
    });

    it.each([
      ['empty array', []],
      ['non-loopback http', ['http://evil.example.com/callback']],
      ['javascript URI', ['javascript:alert(1)']],
      ['data URI', ['data:text/html,<script>alert(1)</script>']],
      ['vbscript URI', ['vbscript:msgbox(1)']],
      ['URI with fragment', ['https://app.example.com/cb#fragment']],
      ['malformed URI', ['not a valid uri']],
    ])(
      'rejects invalid redirect_uris (%s) with 400 invalid_redirect_uri',
      async (_label, uris) => {
        await expect(
          service.registerClient(WORKSPACE_ID, { redirect_uris: uris as any }),
        ).rejects.toMatchObject({
          statusCode: 400,
          oauthError: 'invalid_redirect_uri',
        });
        expect(repo.insertClient).not.toHaveBeenCalled();
      },
    );

    it('rejects unsupported grant_types, response_types, or auth method with 400 invalid_client_metadata', async () => {
      await expect(
        service.registerClient(WORKSPACE_ID, {
          redirect_uris: ['https://app.example.com/cb'],
          grant_types: ['implicit'],
        }),
      ).rejects.toMatchObject({
        statusCode: 400,
        oauthError: 'invalid_client_metadata',
      });

      await expect(
        service.registerClient(WORKSPACE_ID, {
          redirect_uris: ['https://app.example.com/cb'],
          response_types: ['token'],
        }),
      ).rejects.toMatchObject({
        statusCode: 400,
        oauthError: 'invalid_client_metadata',
      });

      await expect(
        service.registerClient(WORKSPACE_ID, {
          redirect_uris: ['https://app.example.com/cb'],
          token_endpoint_auth_method: 'private_key_jwt' as any,
        }),
      ).rejects.toMatchObject({
        statusCode: 400,
        oauthError: 'invalid_client_metadata',
      });
    });
  });

  describe('SPA Consent: getAuthorizeInfo & authorize', () => {
    it('returns consent info for valid S256 request and defaults scopes to read+write', async () => {
      repo.findClientById.mockResolvedValue(mockPublicClient);

      const info = await service.getAuthorizeInfo(mockWorkspace, {
        response_type: 'code',
        client_id: CLIENT_ID,
        redirect_uri: 'http://127.0.0.1:54321/callback',
        code_challenge: VALID_CHALLENGE,
        code_challenge_method: 'S256',
      });

      expect(info).toEqual({
        clientName: 'Claude Code',
        redirectUri: 'http://127.0.0.1:54321/callback',
        scopes: ['read', 'write'],
        clientCreatedAt: '2026-12-01T00:00:00.000Z',
        verified: false,
      });
    });

    it('rejects missing PKCE, plain PKCE, unknown client, or mismatched redirect_uri in getAuthorizeInfo', async () => {
      repo.findClientById.mockResolvedValue(mockPublicClient);

      await expect(
        service.getAuthorizeInfo(mockWorkspace, {
          client_id: CLIENT_ID,
          redirect_uri: 'http://127.0.0.1:54321/callback',
          code_challenge: VALID_CHALLENGE,
          code_challenge_method: 'plain',
        }),
      ).rejects.toThrow(BadRequestException);

      await expect(
        service.getAuthorizeInfo(mockWorkspace, {
          client_id: CLIENT_ID,
          redirect_uri: 'http://127.0.0.1:54321/callback',
        }),
      ).rejects.toThrow(BadRequestException);

      await expect(
        service.getAuthorizeInfo(mockWorkspace, {
          client_id: CLIENT_ID,
          redirect_uri: 'https://attacker.example.com/steal',
          code_challenge: VALID_CHALLENGE,
          code_challenge_method: 'S256',
        }),
      ).rejects.toThrow(BadRequestException);
    });

    it('prevents open redirect on authorize even when approved=false', async () => {
      repo.findClientById.mockResolvedValue(mockPublicClient);

      await expect(
        service.authorize(mockUser, mockWorkspace, {
          client_id: CLIENT_ID,
          redirect_uri: 'https://attacker.example.com/steal',
          approved: false,
          state: 'xyz',
        }),
      ).rejects.toThrow(BadRequestException);
    });

    it('returns access_denied redirectUrl when user denies consent for a valid client & redirect_uri', async () => {
      repo.findClientById.mockResolvedValue(mockPublicClient);

      const res = await service.authorize(mockUser, mockWorkspace, {
        client_id: CLIENT_ID,
        redirect_uri: 'http://127.0.0.1:54321/callback',
        approved: false,
        state: 'state-123',
      });

      const redirect = new URL(res.redirectUrl);
      expect(redirect.origin + redirect.pathname).toBe(
        'http://127.0.0.1:54321/callback',
      );
      expect(redirect.searchParams.get('error')).toBe('access_denied');
      expect(redirect.searchParams.get('error_description')).toBe(
        'The user denied the request',
      );
      expect(redirect.searchParams.get('state')).toBe('state-123');
      expect(repo.upsertGrant).not.toHaveBeenCalled();
    });

    it('upserts grant, stores hashed auth code with 10m TTL, logs audit, and returns code redirectUrl on approval', async () => {
      repo.findClientById.mockResolvedValue(mockPublicClient);
      repo.upsertGrant.mockResolvedValue({
        id: GRANT_ID,
        userId: USER_ID,
        clientId: CLIENT_ID,
        workspaceId: WORKSPACE_ID,
        scopes: ['read'],
        createdAt: new Date(),
        updatedAt: new Date(),
        lastUsedAt: new Date(),
        revokedAt: null,
      } as any);
      repo.insertAuthorizationCode.mockResolvedValue({} as any);

      const before = Date.now();
      const res = await service.authorize(mockUser, mockWorkspace, {
        response_type: 'code',
        client_id: CLIENT_ID,
        redirect_uri: 'http://127.0.0.1:54321/callback',
        state: 'abc-state',
        code_challenge: VALID_CHALLENGE,
        code_challenge_method: 'S256',
        scope: 'read write',
        approved: true,
        approvedScopes: ['read'],
      });

      const redirect = new URL(res.redirectUrl);
      const rawCode = redirect.searchParams.get('code');
      expect(rawCode).toEqual(expect.any(String));
      expect(redirect.searchParams.get('state')).toBe('abc-state');

      expect(repo.upsertGrant).toHaveBeenCalledWith(
        expect.objectContaining({
          userId: USER_ID,
          clientId: CLIENT_ID,
          workspaceId: WORKSPACE_ID,
          scopes: ['read'],
        }),
      );

      const insertedCode = repo.insertAuthorizationCode.mock.calls[0][0];
      expect(insertedCode.codeHash).toBe(sha256Hex(rawCode!));
      expect(insertedCode.scopes).toEqual(['read']);
      expect(insertedCode.codeChallenge).toBe(VALID_CHALLENGE);
      expect(insertedCode.codeChallengeMethod).toBe('S256');
      const ttlMs = insertedCode.expiresAt.getTime() - before;
      expect(ttlMs).toBeGreaterThanOrEqual(599_000);
      expect(ttlMs).toBeLessThanOrEqual(605_000);

      expect(auditService.log).toHaveBeenCalledWith(
        expect.objectContaining({
          event: AuditEvent.OAUTH_GRANT_CREATED,
          resourceType: AuditResource.OAUTH_GRANT,
          resourceId: GRANT_ID,
        }),
      );
    });
  });

  describe('exchangeToken (authorization_code & refresh_token)', () => {
    const rawCode = 'raw-auth-code-secret-value';
    const baseAuthCode: any = {
      id: '01950000-0000-7000-8000-000000000010',
      codeHash: sha256Hex(rawCode),
      clientId: CLIENT_ID,
      userId: USER_ID,
      workspaceId: WORKSPACE_ID,
      scopes: ['read', 'write'],
      redirectUri: 'http://127.0.0.1:54321/callback',
      codeChallenge: VALID_CHALLENGE,
      codeChallengeMethod: 'S256',
      expiresAt: new Date(Date.now() + 5 * 60 * 1000),
      consumedAt: null,
      createdAt: new Date(),
    };

    const activeGrant: any = {
      id: GRANT_ID,
      userId: USER_ID,
      clientId: CLIENT_ID,
      workspaceId: WORKSPACE_ID,
      scopes: ['read', 'write'],
      createdAt: new Date(),
      updatedAt: new Date(),
      lastUsedAt: new Date(),
      revokedAt: null,
    };

    it('exchanges valid authorization_code + S256 verifier for JWT access_token (with custom iss) and refresh_token', async () => {
      repo.findClientById.mockResolvedValue(mockPublicClient);
      repo.findAuthorizationCodeByHash.mockResolvedValue(baseAuthCode);
      repo.consumeAuthorizationCode.mockResolvedValue(true);
      repo.findActiveGrantByUserAndClient.mockResolvedValue(activeGrant);
      repo.insertToken.mockResolvedValue({} as any);
      repo.touchGrantLastUsed.mockResolvedValue(undefined);

      const tokenRes = await service.exchangeToken(WORKSPACE_ID, {
        grant_type: 'authorization_code',
        client_id: CLIENT_ID,
        code: rawCode,
        redirect_uri: 'http://127.0.0.1:54321/callback',
        code_verifier: VALID_VERIFIER,
      });

      expect(tokenRes).toEqual({
        access_token: expect.any(String),
        token_type: 'Bearer',
        expires_in: 3600,
        refresh_token: expect.any(String),
        scope: 'read write',
      });

      const decoded = jwt.verify(
        tokenRes.access_token,
        APP_SECRET,
      ) as JwtOAuthPayload & { iat: number; exp: number };
      expect(decoded).toMatchObject({
        sub: USER_ID,
        workspaceId: WORKSPACE_ID,
        grantId: GRANT_ID,
        scope: 'read write',
        aud: `${BASE_URL}/mcp`,
        iss: BASE_URL,
        type: JwtType.OAUTH_ACCESS,
      });
      expect(decoded.exp - decoded.iat).toBe(3600);

      const insertedToken = repo.insertToken.mock.calls[0][0];
      expect(insertedToken.accessTokenJti).toBe(decoded.jti);
      expect(insertedToken.refreshTokenHash).toBe(
        sha256Hex(tokenRes.refresh_token),
      );
      expect(repo.touchGrantLastUsed).toHaveBeenCalledWith(
        GRANT_ID,
        expect.any(Date),
      );
    });

    it('authenticates confidential clients via Basic header or body secret, and rejects bad secret with 401 invalid_client', async () => {
      const rawSecret = 'confidential-secret-xyz';
      const confidentialClient = {
        ...mockPublicClient,
        tokenEndpointAuthMethod: 'client_secret_basic',
        secretHash: sha256Hex(rawSecret),
      };
      repo.findClientById.mockResolvedValue(confidentialClient);
      repo.findAuthorizationCodeByHash.mockResolvedValue(baseAuthCode);
      repo.consumeAuthorizationCode.mockResolvedValue(true);
      repo.findActiveGrantByUserAndClient.mockResolvedValue(activeGrant);
      repo.insertToken.mockResolvedValue({} as any);

      await expect(
        service.exchangeToken(WORKSPACE_ID, {
          grant_type: 'authorization_code',
          client_id: CLIENT_ID,
          client_secret: 'wrong-secret',
          code: rawCode,
          redirect_uri: 'http://127.0.0.1:54321/callback',
          code_verifier: VALID_VERIFIER,
        }),
      ).rejects.toMatchObject({
        statusCode: 401,
        oauthError: 'invalid_client',
      });

      const basicHeader =
        'Basic ' +
        Buffer.from(
          `${encodeURIComponent(CLIENT_ID)}:${encodeURIComponent(rawSecret)}`,
        ).toString('base64');

      const ok = await service.exchangeToken(
        WORKSPACE_ID,
        {
          grant_type: 'authorization_code',
          code: rawCode,
          redirect_uri: 'http://127.0.0.1:54321/callback',
          code_verifier: VALID_VERIFIER,
        },
        basicHeader,
      );
      expect(ok.token_type).toBe('Bearer');
    });

    it('revokes user+client grant & tokens when a consumed authorization code is replayed', async () => {
      repo.findClientById.mockResolvedValue(mockPublicClient);
      repo.findAuthorizationCodeByHash.mockResolvedValue({
        ...baseAuthCode,
        consumedAt: new Date(Date.now() - 10_000),
      });

      await expect(
        service.exchangeToken(WORKSPACE_ID, {
          grant_type: 'authorization_code',
          client_id: CLIENT_ID,
          code: rawCode,
          redirect_uri: 'http://127.0.0.1:54321/callback',
          code_verifier: VALID_VERIFIER,
        }),
      ).rejects.toMatchObject({
        statusCode: 400,
        oauthError: 'invalid_grant',
        errorDescription: 'Authorization code already used',
      });

      expect(repo.revokeGrantAndTokensByUserAndClient).toHaveBeenCalledWith(
        USER_ID,
        CLIENT_ID,
        WORKSPACE_ID,
        expect.any(Date),
      );
    });

    it('rejects wrong PKCE code_verifier with 400 invalid_grant', async () => {
      repo.findClientById.mockResolvedValue(mockPublicClient);
      repo.findAuthorizationCodeByHash.mockResolvedValue(baseAuthCode);
      repo.consumeAuthorizationCode.mockResolvedValue(true);

      await expect(
        service.exchangeToken(WORKSPACE_ID, {
          grant_type: 'authorization_code',
          client_id: CLIENT_ID,
          code: rawCode,
          redirect_uri: 'http://127.0.0.1:54321/callback',
          code_verifier:
            'wrong-verifier-that-is-still-between-43-and-128-characters-long',
        }),
      ).rejects.toMatchObject({
        statusCode: 400,
        oauthError: 'invalid_grant',
      });
    });

    it('rotates refresh_token on grant_type=refresh_token and supports scope narrowing', async () => {
      const oldRefresh = 'old-refresh-token-value';
      repo.findClientById.mockResolvedValue(mockPublicClient);
      repo.findTokenByRefreshHash.mockResolvedValue({
        id: '01950000-0000-7000-8000-000000000020',
        grantId: GRANT_ID,
        workspaceId: WORKSPACE_ID,
        accessTokenJti: 'old-jti',
        refreshTokenHash: sha256Hex(oldRefresh),
        scopes: ['read', 'write'],
        accessExpiresAt: new Date(Date.now() - 1000),
        refreshExpiresAt: new Date(Date.now() + 86_400_000),
        revokedAt: null,
        createdAt: new Date(),
      } as any);
      repo.findGrantById.mockResolvedValue(activeGrant);
      repo.rotateRefreshToken.mockResolvedValue(true);

      const rotated = await service.exchangeToken(WORKSPACE_ID, {
        grant_type: 'refresh_token',
        client_id: CLIENT_ID,
        refresh_token: oldRefresh,
        scope: 'read',
      });

      expect(rotated.scope).toBe('read');
      expect(rotated.refresh_token).not.toBe(oldRefresh);
      expect(repo.rotateRefreshToken).toHaveBeenCalledWith(
        expect.objectContaining({
          oldTokenId: '01950000-0000-7000-8000-000000000020',
          grantId: GRANT_ID,
          workspaceId: WORKSPACE_ID,
          scopes: ['read'],
        }),
        mockTrx,
      );
    });

    it('allows multi-process refresh_token reuse within 30s grace window when an active post-rotation sibling exists, without revoking grant or overwriting revokedAt', async () => {
      const sharedRefresh = 'shared-multiprocess-refresh-token';
      const initialRotatedAt = new Date(Date.now() - 410);
      const tokenRow: any = {
        id: '01950000-0000-7000-8000-000000000030',
        grantId: GRANT_ID,
        workspaceId: WORKSPACE_ID,
        accessTokenJti: 'jti-30',
        refreshTokenHash: sha256Hex(sharedRefresh),
        scopes: ['read', 'write'],
        accessExpiresAt: new Date(Date.now() - 1000),
        refreshExpiresAt: new Date(Date.now() + 86_400_000),
        revokedAt: initialRotatedAt,
        createdAt: new Date(Date.now() - 3600_000),
      };

      repo.findClientById.mockResolvedValue(mockPublicClient);
      repo.findTokenByRefreshHash.mockResolvedValue(tokenRow);
      repo.findGrantById.mockResolvedValue(activeGrant);
      repo.hasActiveSiblingTokenSince.mockResolvedValue(true);
      repo.insertToken.mockResolvedValue({} as any);
      repo.touchGrantLastUsed.mockResolvedValue(undefined);

      const secondProcessRes = await service.exchangeToken(WORKSPACE_ID, {
        grant_type: 'refresh_token',
        client_id: CLIENT_ID,
        refresh_token: sharedRefresh,
      });

      expect(secondProcessRes).toEqual({
        access_token: expect.any(String),
        token_type: 'Bearer',
        expires_in: 3600,
        refresh_token: expect.any(String),
        scope: 'read write',
      });
      expect(secondProcessRes.refresh_token).not.toBe(sharedRefresh);
      expect(repo.withGrantLock).toHaveBeenCalledWith(
        GRANT_ID,
        WORKSPACE_ID,
        expect.any(Function),
      );
      expect(repo.hasActiveSiblingTokenSince).toHaveBeenCalledWith(
        GRANT_ID,
        WORKSPACE_ID,
        tokenRow.id,
        initialRotatedAt,
        mockTrx,
      );
      expect(repo.revokeGrantAndTokens).not.toHaveBeenCalled();
      expect(repo.rotateRefreshToken).not.toHaveBeenCalled();
      expect(tokenRow.revokedAt).toBe(initialRotatedAt);
      expect(repo.insertToken).toHaveBeenCalledWith(
        expect.objectContaining({
          grantId: GRANT_ID,
          workspaceId: WORKSPACE_ID,
          scopes: ['read', 'write'],
        }),
        mockTrx,
      );
    });

    it('revokes entire grant when a rotated refresh_token is reused after the 30s grace window even if a sibling exists', async () => {
      const expiredGraceRefresh = 'post-grace-reused-refresh-token';
      const rotated31sAgo = new Date(Date.now() - 31_000);
      repo.findClientById.mockResolvedValue(mockPublicClient);
      repo.findTokenByRefreshHash.mockResolvedValue({
        id: '01950000-0000-7000-8000-000000000031',
        grantId: GRANT_ID,
        workspaceId: WORKSPACE_ID,
        accessTokenJti: 'jti-31',
        refreshTokenHash: sha256Hex(expiredGraceRefresh),
        scopes: ['read', 'write'],
        accessExpiresAt: new Date(),
        refreshExpiresAt: new Date(Date.now() + 86_400_000),
        revokedAt: rotated31sAgo,
        createdAt: new Date(Date.now() - 3600_000),
      } as any);
      repo.findGrantById.mockResolvedValue(activeGrant);
      repo.hasActiveSiblingTokenSince.mockResolvedValue(true);

      await expect(
        service.exchangeToken(WORKSPACE_ID, {
          grant_type: 'refresh_token',
          client_id: CLIENT_ID,
          refresh_token: expiredGraceRefresh,
        }),
      ).rejects.toMatchObject({
        statusCode: 400,
        oauthError: 'invalid_grant',
        errorDescription: 'Refresh token revoked',
      });

      expect(repo.revokeGrantAndTokens).toHaveBeenCalledWith(
        GRANT_ID,
        WORKSPACE_ID,
        expect.any(Date),
        mockTrx,
      );
    });

    it('detects refresh_token reuse on an explicitly revoked token (<30s, no post-rotation sibling) and revokes the entire grant', async () => {
      const reusedRefresh = 'reused-refresh-token';
      repo.findClientById.mockResolvedValue(mockPublicClient);
      repo.findTokenByRefreshHash.mockResolvedValue({
        id: '01950000-0000-7000-8000-000000000021',
        grantId: GRANT_ID,
        workspaceId: WORKSPACE_ID,
        accessTokenJti: 'old-jti',
        refreshTokenHash: sha256Hex(reusedRefresh),
        scopes: ['read', 'write'],
        accessExpiresAt: new Date(),
        refreshExpiresAt: new Date(Date.now() + 86_400_000),
        revokedAt: new Date(Date.now() - 500),
        createdAt: new Date(Date.now() - 10_000),
      } as any);
      repo.findGrantById.mockResolvedValue(activeGrant);
      repo.hasActiveSiblingTokenSince.mockResolvedValue(false);

      await expect(
        service.exchangeToken(WORKSPACE_ID, {
          grant_type: 'refresh_token',
          client_id: CLIENT_ID,
          refresh_token: reusedRefresh,
        }),
      ).rejects.toMatchObject({
        statusCode: 400,
        oauthError: 'invalid_grant',
        errorDescription: 'Refresh token revoked',
      });

      expect(repo.revokeGrantAndTokens).toHaveBeenCalledWith(
        GRANT_ID,
        WORKSPACE_ID,
        expect.any(Date),
        mockTrx,
      );
    });

    it('allows RFC 6749 §6 public clients to refresh without client_id, while rejecting confidential clients that omit credentials', async () => {
      const publicRefresh = 'public-client-refresh-without-client-id';
      repo.findTokenByRefreshHash.mockResolvedValue({
        id: '01950000-0000-7000-8000-000000000032',
        grantId: GRANT_ID,
        workspaceId: WORKSPACE_ID,
        accessTokenJti: 'jti-32',
        refreshTokenHash: sha256Hex(publicRefresh),
        scopes: ['read', 'write'],
        accessExpiresAt: new Date(Date.now() - 1000),
        refreshExpiresAt: new Date(Date.now() + 86_400_000),
        revokedAt: null,
        createdAt: new Date(),
      } as any);
      repo.findGrantById.mockResolvedValue(activeGrant);
      repo.findClientById.mockResolvedValueOnce(mockPublicClient);
      repo.rotateRefreshToken.mockResolvedValue(true);

      const okRes = await service.exchangeToken(WORKSPACE_ID, {
        grant_type: 'refresh_token',
        refresh_token: publicRefresh,
      });

      expect(okRes.token_type).toBe('Bearer');
      expect(okRes.refresh_token).not.toBe(publicRefresh);

      // Confidential client omitting client_id & Basic header must fail with 401 invalid_client
      repo.findClientById.mockResolvedValueOnce({
        ...mockPublicClient,
        tokenEndpointAuthMethod: 'client_secret_basic',
        secretHash: sha256Hex('top-secret'),
      });

      await expect(
        service.exchangeToken(WORKSPACE_ID, {
          grant_type: 'refresh_token',
          refresh_token: publicRefresh,
        }),
      ).rejects.toMatchObject({
        statusCode: 401,
        oauthError: 'invalid_client',
      });
    });

    it('rejects refresh_token when grant exceeded 30-day inactivity limit and revokes grant', async () => {
      const staleRefresh = 'stale-refresh-token';
      const thirtyOneDaysAgo = new Date(Date.now() - 31 * 24 * 60 * 60 * 1000);
      repo.findClientById.mockResolvedValue(mockPublicClient);
      repo.findTokenByRefreshHash.mockResolvedValue({
        id: '01950000-0000-7000-8000-000000000022',
        grantId: GRANT_ID,
        workspaceId: WORKSPACE_ID,
        accessTokenJti: 'jti-22',
        refreshTokenHash: sha256Hex(staleRefresh),
        scopes: ['read'],
        accessExpiresAt: new Date(),
        refreshExpiresAt: new Date(Date.now() + 86_400_000),
        revokedAt: null,
        createdAt: thirtyOneDaysAgo,
      } as any);
      repo.findGrantById.mockResolvedValue({
        ...activeGrant,
        createdAt: thirtyOneDaysAgo,
        lastUsedAt: thirtyOneDaysAgo,
      });

      await expect(
        service.exchangeToken(WORKSPACE_ID, {
          grant_type: 'refresh_token',
          client_id: CLIENT_ID,
          refresh_token: staleRefresh,
        }),
      ).rejects.toMatchObject({
        statusCode: 400,
        oauthError: 'invalid_grant',
        errorDescription: 'Grant expired due to inactivity',
      });

      expect(repo.revokeGrantAndTokens).toHaveBeenCalledWith(
        GRANT_ID,
        WORKSPACE_ID,
        expect.any(Date),
        mockTrx,
      );
    });

    it('rejects expired code, mismatched redirect_uri, wrong client, or scope upscoping on refresh', async () => {
      repo.findClientById.mockResolvedValue(mockPublicClient);
      repo.consumeAuthorizationCode.mockResolvedValue(true);

      // Expired authorization code
      repo.findAuthorizationCodeByHash.mockResolvedValueOnce({
        ...baseAuthCode,
        expiresAt: new Date(Date.now() - 1000),
      });
      await expect(
        service.exchangeToken(WORKSPACE_ID, {
          grant_type: 'authorization_code',
          client_id: CLIENT_ID,
          code: rawCode,
          redirect_uri: 'http://127.0.0.1:54321/callback',
          code_verifier: VALID_VERIFIER,
        }),
      ).rejects.toMatchObject({ statusCode: 400, oauthError: 'invalid_grant' });

      // Mismatched redirect_uri
      repo.findAuthorizationCodeByHash.mockResolvedValueOnce(baseAuthCode);
      await expect(
        service.exchangeToken(WORKSPACE_ID, {
          grant_type: 'authorization_code',
          client_id: CLIENT_ID,
          code: rawCode,
          redirect_uri: 'cursor://mcp/callback',
          code_verifier: VALID_VERIFIER,
        }),
      ).rejects.toMatchObject({ statusCode: 400, oauthError: 'invalid_grant' });

      // Scope upscoping on refresh_token (grant has only ['read'], requesting 'read write')
      const readOnlyRefresh = 'readonly-refresh-token';
      repo.findTokenByRefreshHash.mockResolvedValueOnce({
        id: '01950000-0000-7000-8000-000000000025',
        grantId: GRANT_ID,
        workspaceId: WORKSPACE_ID,
        accessTokenJti: 'jti-25',
        refreshTokenHash: sha256Hex(readOnlyRefresh),
        scopes: ['read'],
        accessExpiresAt: new Date(),
        refreshExpiresAt: new Date(Date.now() + 86_400_000),
        revokedAt: null,
        createdAt: new Date(),
      } as any);
      repo.findGrantById.mockResolvedValueOnce({
        ...activeGrant,
        scopes: ['read'],
      });
      await expect(
        service.exchangeToken(WORKSPACE_ID, {
          grant_type: 'refresh_token',
          client_id: CLIENT_ID,
          refresh_token: readOnlyRefresh,
          scope: 'read write',
        }),
      ).rejects.toMatchObject({ statusCode: 400, oauthError: 'invalid_scope' });
    });

    it('rejects unsupported grant_type with 400 unsupported_grant_type', async () => {
      await expect(
        service.exchangeToken(WORKSPACE_ID, {
          grant_type: 'client_credentials',
          client_id: CLIENT_ID,
        }),
      ).rejects.toMatchObject({
        statusCode: 400,
        oauthError: 'unsupported_grant_type',
      });
    });
  });

  describe('revokeToken (RFC 7009)', () => {
    it('revokes access JWT by jti, refresh token by sha256 hash, and returns {} for unknown tokens', async () => {
      const accessJwt = jwt.sign(
        {
          sub: USER_ID,
          workspaceId: WORKSPACE_ID,
          grantId: GRANT_ID,
          scope: 'read',
          aud: `${BASE_URL}/mcp`,
          iss: BASE_URL,
          jti: 'jti-to-revoke',
          type: JwtType.OAUTH_ACCESS,
        } satisfies JwtOAuthPayload,
        APP_SECRET,
        { expiresIn: 3600 },
      );

      await expect(
        service.revokeToken(WORKSPACE_ID, { token: accessJwt }),
      ).resolves.toEqual({});
      expect(repo.revokeTokenByJti).toHaveBeenCalledWith(
        'jti-to-revoke',
        WORKSPACE_ID,
        expect.any(Date),
      );

      await expect(
        service.revokeToken(WORKSPACE_ID, { token: 'opaque-refresh-123' }),
      ).resolves.toEqual({});
      expect(repo.revokeTokenByRefreshHash).toHaveBeenCalledWith(
        sha256Hex('opaque-refresh-123'),
        WORKSPACE_ID,
        expect.any(Date),
      );
    });
  });

  describe('Grants management, Password Reset Listener, & validateOAuthToken', () => {
    it('lists active grants formatted for Authorized Apps UI and revokes user grant with audit', async () => {
      const createdAt = new Date('2026-12-01T12:00:00.000Z');
      const lastUsedAt = new Date('2026-12-02T15:30:00.000Z');
      repo.listActiveGrantsForUser.mockResolvedValue([
        {
          id: GRANT_ID,
          clientName: 'Claude Code',
          redirectUris: ['http://127.0.0.1:54321/callback'],
          scopes: ['read', 'write'],
          createdAt,
          lastUsedAt,
        },
      ]);

      const grants = await service.listActiveGrants(USER_ID, WORKSPACE_ID);
      expect(grants).toEqual([
        {
          id: GRANT_ID,
          clientName: 'Claude Code',
          redirectUris: ['http://127.0.0.1:54321/callback'],
          scopes: ['read', 'write'],
          createdAt: '2026-12-01T12:00:00.000Z',
          lastUsedAt: '2026-12-02T15:30:00.000Z',
        },
      ]);

      repo.findGrantById.mockResolvedValue({
        id: GRANT_ID,
        userId: USER_ID,
        clientId: CLIENT_ID,
        workspaceId: WORKSPACE_ID,
        scopes: ['read'],
        revokedAt: null,
        createdAt,
        updatedAt: createdAt,
        lastUsedAt,
      } as any);

      await expect(
        service.revokeUserGrant(USER_ID, WORKSPACE_ID, GRANT_ID),
      ).resolves.toEqual({ success: true });
      expect(repo.revokeGrantAndTokens).toHaveBeenCalledWith(
        GRANT_ID,
        WORKSPACE_ID,
        expect.any(Date),
      );
      expect(auditService.log).toHaveBeenCalledWith(
        expect.objectContaining({
          event: AuditEvent.OAUTH_GRANT_REVOKED,
          resourceType: AuditResource.OAUTH_GRANT,
          resourceId: GRANT_ID,
        }),
      );

      repo.findGrantById.mockResolvedValue(undefined);
      await expect(
        service.revokeUserGrant(USER_ID, WORKSPACE_ID, GRANT_ID),
      ).rejects.toThrow(NotFoundException);
    });

    it('revokes all user grants and tokens when EventName.USER_PASSWORD_RESET fires', async () => {
      await listener.handleUserPasswordReset({
        userId: USER_ID,
        workspaceId: WORKSPACE_ID,
      });

      expect(repo.revokeAllUserGrantsAndTokens).toHaveBeenCalledWith(
        USER_ID,
        WORKSPACE_ID,
        expect.any(Date),
      );
    });

    it('validates active OAuth access token via validateOAuthToken and enforces 30-day inactivity & workspace match', async () => {
      const payload: JwtOAuthPayload = {
        sub: USER_ID,
        workspaceId: WORKSPACE_ID,
        grantId: GRANT_ID,
        scope: 'read write',
        aud: `${BASE_URL}/mcp`,
        iss: BASE_URL,
        jti: 'valid-jti',
        type: JwtType.OAUTH_ACCESS,
      };

      repo.findTokenByJti.mockResolvedValue({
        id: 'tok-1',
        grantId: GRANT_ID,
        workspaceId: WORKSPACE_ID,
        accessTokenJti: 'valid-jti',
        scopes: ['read'],
        accessExpiresAt: new Date(Date.now() + 600_000),
        revokedAt: null,
      } as any);

      repo.findGrantById.mockResolvedValue({
        id: GRANT_ID,
        userId: USER_ID,
        clientId: CLIENT_ID,
        workspaceId: WORKSPACE_ID,
        scopes: ['read', 'write'],
        createdAt: new Date(),
        lastUsedAt: new Date(),
        revokedAt: null,
      } as any);

      const validated = await service.validateOAuthToken(payload, {
        workspaceId: WORKSPACE_ID,
      });
      expect(validated).toEqual({
        user: mockUser,
        workspace: mockWorkspace,
        oauth: {
          grantId: GRANT_ID,
          clientId: CLIENT_ID,
          scopes: ['read'],
        },
      });
      expect(repo.touchGrantLastUsed).toHaveBeenCalledWith(
        GRANT_ID,
        expect.any(Date),
      );

      // Mismatched workspaceId
      await expect(
        service.validateOAuthToken(payload, {
          workspaceId: '01950000-0000-7000-8000-999999999999',
        }),
      ).rejects.toThrow(UnauthorizedException);

      // 30-day inactivity check
      const inactiveDate = new Date(Date.now() - 31 * 24 * 60 * 60 * 1000);
      repo.findGrantById.mockResolvedValue({
        id: GRANT_ID,
        userId: USER_ID,
        clientId: CLIENT_ID,
        workspaceId: WORKSPACE_ID,
        scopes: ['read', 'write'],
        createdAt: inactiveDate,
        lastUsedAt: inactiveDate,
        revokedAt: null,
      } as any);

      await expect(
        service.validateOAuthToken(payload, { workspaceId: WORKSPACE_ID }),
      ).rejects.toThrow(
        new UnauthorizedException('OAuth grant expired due to inactivity'),
      );
      expect(repo.revokeGrantAndTokens).toHaveBeenCalledWith(
        GRANT_ID,
        WORKSPACE_ID,
        expect.any(Date),
      );
    });
  });
});
