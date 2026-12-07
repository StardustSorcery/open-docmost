import {
  BadRequestException,
  Inject,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import {
  createHash,
  randomBytes,
  randomUUID,
  timingSafeEqual,
} from 'node:crypto';
import * as jwt from 'jsonwebtoken';
import { User, Workspace } from '@docmost/db/types/entity.types';
import { UserRepo } from '@docmost/db/repos/user/user.repo';
import { WorkspaceRepo } from '@docmost/db/repos/workspace/workspace.repo';
import { EnvironmentService } from '../../../integrations/environment/environment.service';
import { DomainService } from '../../../integrations/environment/domain.service';
import {
  AUDIT_SERVICE,
  IAuditService,
} from '../../../integrations/audit/audit.service';
import { AuditEvent, AuditResource } from '../../../common/events/audit-events';
import { isUserDisabled } from '../../../common/helpers';
import { JwtOAuthPayload, JwtType } from '../../../core/auth/dto/jwt-payload';
import {
  IOpenOAuthValidator,
  MCP_SCOPES,
  McpScope,
  OAuthValidateContext,
  ValidatedOAuthResult,
} from '../../open-mcp.interfaces';
import { OpenOAuthRepo } from '../repos/open-oauth.repo';
import {
  ApproveAuthorizeDto,
  AuthorizeInfoDto,
  IOAuthAuthorizeInfoResponse,
  IOAuthGrantSummary,
  RegisterClientInput,
  RevokeTokenInput,
  TokenRequestInput,
} from '../dto/open-oauth.dto';

const AUTH_CODE_TTL_MS = 10 * 60 * 1000; // 10 minutes
const ACCESS_TOKEN_TTL_SECONDS = 3600; // 1 hour
const REFRESH_TOKEN_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days
const GRANT_INACTIVITY_LIMIT_MS = 30 * 24 * 60 * 60 * 1000; // 30 days
export const REFRESH_ROTATION_GRACE_MS = 30_000; // 30 seconds for multi-process concurrent refreshes

const PKCE_VERIFIER_REGEX = /^[A-Za-z0-9\-._~]{43,128}$/;
const CUSTOM_SCHEME_REGEX = /^[a-z][a-z0-9+.-]*:$/i;
const FORBIDDEN_REDIRECT_SCHEMES = new Set([
  'javascript:',
  'data:',
  'vbscript:',
  'file:',
  'blob:',
  'about:',
]);
const SUPPORTED_GRANT_TYPES = new Set(['authorization_code', 'refresh_token']);
const SUPPORTED_AUTH_METHODS = new Set([
  'none',
  'client_secret_post',
  'client_secret_basic',
]);

export class OAuthProtocolException extends Error {
  constructor(
    public readonly statusCode: number,
    public readonly oauthError: string,
    public readonly errorDescription?: string,
  ) {
    super(errorDescription || oauthError);
    this.name = 'OAuthProtocolException';
  }

  toJSON(): { error: string; error_description?: string } {
    return {
      error: this.oauthError,
      ...(this.errorDescription
        ? { error_description: this.errorDescription }
        : {}),
    };
  }
}

function sha256Hex(raw: string): string {
  return createHash('sha256').update(raw).digest('hex');
}

function constantTimeEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) {
    return false;
  }
  return timingSafeEqual(bufA, bufB);
}

function parseJsonStringArray(value: unknown): string[] {
  if (Array.isArray(value)) {
    return value.filter((item): item is string => typeof item === 'string');
  }
  if (typeof value === 'string') {
    try {
      const parsed = JSON.parse(value);
      if (Array.isArray(parsed)) {
        return parsed.filter(
          (item): item is string => typeof item === 'string',
        );
      }
    } catch {
      return [];
    }
  }
  return [];
}

function isValidMcpScope(scope: string): scope is McpScope {
  return (MCP_SCOPES as readonly string[]).includes(scope);
}

function normalizeBaseUrl(url: string): string {
  return url.replace(/\/+$/, '');
}

@Injectable()
export class OpenOAuthService implements IOpenOAuthValidator {
  constructor(
    private readonly openOAuthRepo: OpenOAuthRepo,
    private readonly userRepo: UserRepo,
    private readonly workspaceRepo: WorkspaceRepo,
    private readonly environmentService: EnvironmentService,
    private readonly domainService: DomainService,
    @Inject(AUDIT_SERVICE) private readonly auditService: IAuditService,
  ) {}

  resolveBaseUrl(workspace?: {
    hostname?: string | null;
    customDomain?: string | null;
  }): string {
    const raw = workspace
      ? this.domainService.getWorkspaceUrl(workspace)
      : this.environmentService.getAppUrl();
    return normalizeBaseUrl(raw);
  }

  async registerClient(
    workspaceId: string | undefined,
    input: RegisterClientInput,
  ) {
    if (!workspaceId) {
      throw new OAuthProtocolException(
        400,
        'invalid_request',
        'Workspace not found',
      );
    }

    const redirectUris = this.validateRedirectUris(input?.redirect_uris);
    const clientName = this.validateClientName(input?.client_name);
    const grantTypes = this.validateGrantTypes(input?.grant_types);
    const responseTypes = this.validateResponseTypes(input?.response_types);
    const authMethod = this.validateAuthMethod(
      input?.token_endpoint_auth_method,
    );
    const scopes = this.validateRegistrationScopes(input?.scope);
    const clientUri = this.validateOptionalHttpUrl(
      input?.client_uri,
      'client_uri',
    );
    const logoUri = this.validateOptionalHttpUrl(input?.logo_uri, 'logo_uri');

    let clientSecret: string | undefined;
    let secretHash: string | null = null;
    if (authMethod !== 'none') {
      clientSecret = randomBytes(32).toString('base64url');
      secretHash = sha256Hex(clientSecret);
    }

    const client = await this.openOAuthRepo.insertClient({
      name: clientName,
      redirectUris,
      clientUri,
      logoUri,
      grantTypes,
      scopes,
      tokenEndpointAuthMethod: authMethod,
      secretHash,
      isDynamic: true,
      workspaceId,
    });

    await this.auditService.log({
      event: AuditEvent.OAUTH_CLIENT_REGISTERED,
      resourceType: AuditResource.OAUTH_CLIENT,
      resourceId: client.id,
      metadata: {
        clientName: client.name,
        tokenEndpointAuthMethod: authMethod,
        isDynamic: true,
      },
    });

    const issuedAt = Math.floor(new Date(client.createdAt).getTime() / 1000);

    return {
      client_id: client.id,
      ...(clientSecret
        ? {
            client_secret: clientSecret,
            client_secret_expires_at: 0,
          }
        : {}),
      client_name: client.name,
      redirect_uris: redirectUris,
      grant_types: grantTypes,
      response_types: responseTypes,
      token_endpoint_auth_method: authMethod,
      scope: scopes.join(' '),
      ...(clientUri ? { client_uri: clientUri } : {}),
      ...(logoUri ? { logo_uri: logoUri } : {}),
      client_id_issued_at: issuedAt,
    };
  }

  async getAuthorizeInfo(
    workspace: Workspace,
    dto: AuthorizeInfoDto,
  ): Promise<IOAuthAuthorizeInfoResponse> {
    const client = await this.validateConsentClientAndRedirect(workspace, dto);

    if (
      dto.response_type !== undefined &&
      dto.response_type !== '' &&
      dto.response_type !== 'code'
    ) {
      this.throwConsentBadRequest('Unsupported response_type; must be "code"');
    }

    if (
      typeof dto.code_challenge !== 'string' ||
      dto.code_challenge.trim().length === 0 ||
      dto.code_challenge_method !== 'S256'
    ) {
      this.throwConsentBadRequest(
        'PKCE code_challenge with code_challenge_method=S256 is required',
      );
    }

    const scopes = this.parseConsentScopesOrThrow(dto.scope);

    return {
      clientName: client.name,
      redirectUri: dto.redirect_uri!,
      scopes,
      clientCreatedAt: new Date(client.createdAt).toISOString(),
      verified: !client.isDynamic,
    };
  }

  async authorize(
    user: User,
    workspace: Workspace,
    dto: ApproveAuthorizeDto,
  ): Promise<{ redirectUrl: string }> {
    // Security: ALWAYS verify client_id and exact redirect_uri before constructing any redirectUrl.
    const client = await this.validateConsentClientAndRedirect(workspace, dto);

    if (
      dto.response_type !== undefined &&
      dto.response_type !== '' &&
      dto.response_type !== 'code'
    ) {
      this.throwConsentBadRequest('Unsupported response_type; must be "code"');
    }

    if (dto.approved === false) {
      const denyUrl = new URL(dto.redirect_uri!);
      denyUrl.searchParams.set('error', 'access_denied');
      denyUrl.searchParams.set(
        'error_description',
        'The user denied the request',
      );
      if (dto.state) {
        denyUrl.searchParams.set('state', dto.state);
      }
      return { redirectUrl: denyUrl.toString() };
    }

    if (
      typeof dto.code_challenge !== 'string' ||
      dto.code_challenge.trim().length === 0 ||
      dto.code_challenge_method !== 'S256'
    ) {
      this.throwConsentBadRequest(
        'PKCE code_challenge with code_challenge_method=S256 is required',
      );
    }

    let candidateScopes: string[];
    if (dto.approvedScopes !== undefined) {
      if (!Array.isArray(dto.approvedScopes)) {
        this.throwConsentBadRequest('Invalid approvedScopes');
      }
      candidateScopes = dto.approvedScopes;
    } else {
      candidateScopes = this.parseConsentScopesOrThrow(dto.scope);
    }

    const grantedScopes = Array.from(
      new Set(candidateScopes.filter(isValidMcpScope)),
    );
    if (grantedScopes.length === 0) {
      this.throwConsentBadRequest('At least one scope must be approved');
    }

    const grant = await this.openOAuthRepo.upsertGrant({
      userId: user.id,
      clientId: client.id,
      workspaceId: workspace.id,
      scopes: grantedScopes,
    });

    const rawCode = randomBytes(32).toString('base64url');
    const codeHash = sha256Hex(rawCode);
    const expiresAt = new Date(Date.now() + AUTH_CODE_TTL_MS);

    await this.openOAuthRepo.insertAuthorizationCode({
      codeHash,
      clientId: client.id,
      userId: user.id,
      workspaceId: workspace.id,
      scopes: grantedScopes,
      redirectUri: dto.redirect_uri!,
      codeChallenge: dto.code_challenge.trim(),
      codeChallengeMethod: 'S256',
      expiresAt,
    });

    await this.auditService.log({
      event: AuditEvent.OAUTH_GRANT_CREATED,
      resourceType: AuditResource.OAUTH_GRANT,
      resourceId: grant.id,
      metadata: {
        clientId: client.id,
        clientName: client.name,
        scopes: grantedScopes,
      },
    });

    const redirectUrl = new URL(dto.redirect_uri!);
    redirectUrl.searchParams.set('code', rawCode);
    if (dto.state) {
      redirectUrl.searchParams.set('state', dto.state);
    }

    return { redirectUrl: redirectUrl.toString() };
  }

  async exchangeToken(
    workspaceId: string | undefined,
    body: TokenRequestInput,
    authorizationHeader?: string,
  ) {
    if (!workspaceId) {
      throw new OAuthProtocolException(
        400,
        'invalid_request',
        'Workspace not found',
      );
    }

    const grantType =
      typeof body?.grant_type === 'string' ? body.grant_type : '';
    if (!grantType) {
      throw new OAuthProtocolException(
        400,
        'invalid_request',
        'grant_type is required',
      );
    }

    if (grantType !== 'authorization_code' && grantType !== 'refresh_token') {
      throw new OAuthProtocolException(
        400,
        'unsupported_grant_type',
        `Unsupported grant_type: ${grantType}`,
      );
    }

    const hasClientAuthInput =
      Boolean(authorizationHeader && authorizationHeader.trim().length > 0) ||
      (typeof body?.client_id === 'string' &&
        body.client_id.trim().length > 0) ||
      (typeof body?.client_secret === 'string' &&
        body.client_secret.length > 0);

    const client =
      grantType === 'refresh_token' && !hasClientAuthInput
        ? await this.resolvePublicClientFromRefreshToken(workspaceId, body)
        : await this.authenticateClient(
            workspaceId,
            body?.client_id,
            body?.client_secret,
            authorizationHeader,
          );

    const allowedGrants = parseJsonStringArray(client.grantTypes);
    if (allowedGrants.length > 0 && !allowedGrants.includes(grantType)) {
      throw new OAuthProtocolException(
        400,
        'invalid_grant',
        'Client is not authorized for this grant_type',
      );
    }

    if (grantType === 'authorization_code') {
      return this.handleAuthorizationCodeGrant(workspaceId, client.id, body);
    }

    return this.handleRefreshTokenGrant(workspaceId, client.id, body);
  }

  async revokeToken(
    workspaceId: string | undefined,
    body: RevokeTokenInput,
    authorizationHeader?: string,
  ): Promise<Record<string, never>> {
    if (!workspaceId) {
      throw new OAuthProtocolException(
        400,
        'invalid_request',
        'Workspace not found',
      );
    }

    if (authorizationHeader || body?.client_id !== undefined) {
      await this.authenticateClient(
        workspaceId,
        body?.client_id,
        body?.client_secret,
        authorizationHeader,
      );
    }

    const rawToken = typeof body?.token === 'string' ? body.token.trim() : '';
    if (!rawToken) {
      throw new OAuthProtocolException(
        400,
        'invalid_request',
        'token is required',
      );
    }

    const now = new Date();
    let revokedAsJwt = false;

    try {
      const decoded = jwt.verify(
        rawToken,
        this.environmentService.getAppSecret(),
        { ignoreExpiration: true },
      ) as Partial<JwtOAuthPayload> | string;

      if (
        typeof decoded === 'object' &&
        decoded !== null &&
        decoded.type === JwtType.OAUTH_ACCESS &&
        typeof decoded.jti === 'string' &&
        decoded.jti.length > 0
      ) {
        await this.openOAuthRepo.revokeTokenByJti(
          decoded.jti,
          workspaceId,
          now,
        );
        revokedAsJwt = true;
      }
    } catch {
      revokedAsJwt = false;
    }

    if (!revokedAsJwt) {
      const refreshHash = sha256Hex(rawToken);
      await this.openOAuthRepo.revokeTokenByRefreshHash(
        refreshHash,
        workspaceId,
        now,
      );
    }

    return {};
  }

  async listActiveGrants(
    userId: string,
    workspaceId: string,
  ): Promise<IOAuthGrantSummary[]> {
    const activeSince = new Date(Date.now() - GRANT_INACTIVITY_LIMIT_MS);
    const rows = await this.openOAuthRepo.listActiveGrantsForUser(
      userId,
      workspaceId,
      activeSince,
    );

    return rows.map((row) => ({
      id: row.id,
      clientName: row.clientName,
      redirectUris: parseJsonStringArray(row.redirectUris),
      scopes: parseJsonStringArray(row.scopes).filter(isValidMcpScope),
      createdAt: new Date(row.createdAt).toISOString(),
      lastUsedAt: row.lastUsedAt
        ? new Date(row.lastUsedAt).toISOString()
        : null,
    }));
  }

  async revokeUserGrant(
    userId: string,
    workspaceId: string,
    grantId: string,
  ): Promise<{ success: true }> {
    const grant = await this.openOAuthRepo.findGrantById(grantId, workspaceId);
    if (!grant || grant.userId !== userId || grant.revokedAt !== null) {
      throw new NotFoundException('Grant not found');
    }

    const now = new Date();
    await this.openOAuthRepo.revokeGrantAndTokens(grant.id, workspaceId, now);

    await this.auditService.log({
      event: AuditEvent.OAUTH_GRANT_REVOKED,
      resourceType: AuditResource.OAUTH_GRANT,
      resourceId: grant.id,
      metadata: {
        clientId: grant.clientId,
      },
    });

    return { success: true };
  }

  async revokeAllUserGrants(
    userId: string,
    workspaceId: string,
  ): Promise<void> {
    if (!userId || !workspaceId) return;
    await this.openOAuthRepo.revokeAllUserGrantsAndTokens(
      userId,
      workspaceId,
      new Date(),
    );
  }

  async validateOAuthToken(
    payload: JwtOAuthPayload,
    context?: OAuthValidateContext,
  ): Promise<ValidatedOAuthResult> {
    if (
      !payload ||
      payload.type !== JwtType.OAUTH_ACCESS ||
      !payload.jti ||
      !payload.grantId ||
      !payload.sub ||
      !payload.workspaceId
    ) {
      throw new UnauthorizedException('Invalid OAuth token payload');
    }

    if (context?.workspaceId && context.workspaceId !== payload.workspaceId) {
      throw new UnauthorizedException('Workspace does not match');
    }

    const now = new Date();
    const tokenRow = await this.openOAuthRepo.findTokenByJti(
      payload.jti,
      payload.workspaceId,
    );

    if (
      !tokenRow ||
      tokenRow.revokedAt !== null ||
      new Date(tokenRow.accessExpiresAt).getTime() <= now.getTime()
    ) {
      throw new UnauthorizedException('Invalid or expired OAuth token');
    }

    const grant = await this.openOAuthRepo.findGrantById(
      payload.grantId,
      payload.workspaceId,
    );

    if (
      !grant ||
      grant.revokedAt !== null ||
      grant.userId !== payload.sub ||
      grant.id !== tokenRow.grantId
    ) {
      throw new UnauthorizedException('OAuth grant is invalid or revoked');
    }

    const lastActive = new Date(grant.lastUsedAt ?? grant.createdAt);
    if (now.getTime() - lastActive.getTime() > GRANT_INACTIVITY_LIMIT_MS) {
      await this.openOAuthRepo.revokeGrantAndTokens(
        grant.id,
        payload.workspaceId,
        now,
      );
      throw new UnauthorizedException('OAuth grant expired due to inactivity');
    }

    const [workspace, user] = await Promise.all([
      this.workspaceRepo.findById(payload.workspaceId),
      this.userRepo.findById(payload.sub, payload.workspaceId),
    ]);

    if (!workspace || workspace.deletedAt || !user || isUserDisabled(user)) {
      throw new UnauthorizedException('User or workspace is inactive');
    }

    await this.openOAuthRepo.touchGrantLastUsed(grant.id, now);

    const grantScopes = new Set(
      parseJsonStringArray(grant.scopes).filter(isValidMcpScope),
    );
    const scopes = parseJsonStringArray(tokenRow.scopes)
      .filter(isValidMcpScope)
      .filter((scope) => grantScopes.has(scope));

    return {
      user,
      workspace,
      oauth: {
        grantId: grant.id,
        clientId: grant.clientId,
        scopes,
      },
    };
  }

  private async handleAuthorizationCodeGrant(
    workspaceId: string,
    clientId: string,
    body: TokenRequestInput,
  ) {
    const code = typeof body?.code === 'string' ? body.code : '';
    const codeVerifier =
      typeof body?.code_verifier === 'string' ? body.code_verifier : '';

    if (!code || !codeVerifier) {
      throw new OAuthProtocolException(
        400,
        'invalid_request',
        'code and code_verifier are required',
      );
    }

    const now = new Date();
    const codeHash = sha256Hex(code);
    const authCode = await this.openOAuthRepo.findAuthorizationCodeByHash(
      codeHash,
      workspaceId,
    );

    if (!authCode) {
      throw new OAuthProtocolException(
        400,
        'invalid_grant',
        'Invalid authorization code',
      );
    }

    if (authCode.consumedAt !== null) {
      await this.openOAuthRepo.revokeGrantAndTokensByUserAndClient(
        authCode.userId,
        authCode.clientId,
        workspaceId,
        now,
      );
      throw new OAuthProtocolException(
        400,
        'invalid_grant',
        'Authorization code already used',
      );
    }

    const consumed = await this.openOAuthRepo.consumeAuthorizationCode(
      authCode.id,
      now,
    );
    if (!consumed) {
      await this.openOAuthRepo.revokeGrantAndTokensByUserAndClient(
        authCode.userId,
        authCode.clientId,
        workspaceId,
        now,
      );
      throw new OAuthProtocolException(
        400,
        'invalid_grant',
        'Authorization code already used',
      );
    }

    if (authCode.clientId !== clientId) {
      throw new OAuthProtocolException(
        400,
        'invalid_grant',
        'Authorization code was not issued to this client',
      );
    }

    if (new Date(authCode.expiresAt).getTime() <= now.getTime()) {
      throw new OAuthProtocolException(
        400,
        'invalid_grant',
        'Authorization code has expired',
      );
    }

    const redirectUri =
      typeof body?.redirect_uri === 'string' ? body.redirect_uri : undefined;
    if (!redirectUri || redirectUri !== authCode.redirectUri) {
      throw new OAuthProtocolException(
        400,
        'invalid_grant',
        'redirect_uri does not match authorization request',
      );
    }

    if (
      authCode.codeChallengeMethod !== 'S256' ||
      !authCode.codeChallenge ||
      !this.verifyPkceS256(codeVerifier, authCode.codeChallenge)
    ) {
      throw new OAuthProtocolException(
        400,
        'invalid_grant',
        'Invalid code_verifier',
      );
    }

    const [workspace, user, grant] = await Promise.all([
      this.workspaceRepo.findById(workspaceId),
      this.userRepo.findById(authCode.userId, workspaceId),
      this.openOAuthRepo.findActiveGrantByUserAndClient(
        authCode.userId,
        clientId,
        workspaceId,
      ),
    ]);

    if (!workspace || workspace.deletedAt || !user || isUserDisabled(user)) {
      throw new OAuthProtocolException(
        400,
        'invalid_grant',
        'User or workspace is inactive',
      );
    }

    if (!grant || grant.revokedAt !== null) {
      throw new OAuthProtocolException(
        400,
        'invalid_grant',
        'OAuth grant is inactive or revoked',
      );
    }

    const grantScopeSet = new Set(
      parseJsonStringArray(grant.scopes).filter(isValidMcpScope),
    );
    const scopes = parseJsonStringArray(authCode.scopes)
      .filter(isValidMcpScope)
      .filter((s) => grantScopeSet.has(s));

    if (scopes.length === 0) {
      throw new OAuthProtocolException(
        400,
        'invalid_scope',
        'No valid scopes available for grant',
      );
    }

    const { accessToken, accessTokenJti, refreshToken, refreshTokenHash } =
      this.mintTokenPair(user.id, workspace, grant.id, scopes);

    const accessExpiresAt = new Date(
      now.getTime() + ACCESS_TOKEN_TTL_SECONDS * 1000,
    );
    const refreshExpiresAt = new Date(now.getTime() + REFRESH_TOKEN_TTL_MS);

    await this.openOAuthRepo.insertToken({
      grantId: grant.id,
      workspaceId: workspace.id,
      accessTokenJti,
      refreshTokenHash,
      scopes,
      accessExpiresAt,
      refreshExpiresAt,
    });
    await this.openOAuthRepo.touchGrantLastUsed(grant.id, now);

    return {
      access_token: accessToken,
      token_type: 'Bearer',
      expires_in: ACCESS_TOKEN_TTL_SECONDS,
      refresh_token: refreshToken,
      scope: scopes.join(' '),
    };
  }

  private async resolvePublicClientFromRefreshToken(
    workspaceId: string,
    body: TokenRequestInput,
  ) {
    const rawRefreshToken =
      typeof body?.refresh_token === 'string' ? body.refresh_token : '';
    if (!rawRefreshToken) {
      throw new OAuthProtocolException(
        400,
        'invalid_request',
        'refresh_token is required',
      );
    }

    const refreshHash = sha256Hex(rawRefreshToken);
    const tokenRow = await this.openOAuthRepo.findTokenByRefreshHash(
      refreshHash,
      workspaceId,
    );
    if (!tokenRow) {
      throw new OAuthProtocolException(
        400,
        'invalid_grant',
        'Invalid refresh token',
      );
    }

    const grant = await this.openOAuthRepo.findGrantById(
      tokenRow.grantId,
      workspaceId,
    );
    if (!grant) {
      throw new OAuthProtocolException(
        400,
        'invalid_grant',
        'OAuth grant is invalid or revoked',
      );
    }

    const client = await this.openOAuthRepo.findClientById(
      grant.clientId,
      workspaceId,
    );
    if (!client) {
      throw new OAuthProtocolException(
        401,
        'invalid_client',
        'Unknown OAuth client',
      );
    }

    if (client.tokenEndpointAuthMethod !== 'none') {
      throw new OAuthProtocolException(
        401,
        'invalid_client',
        'Client authentication is required',
      );
    }

    return client;
  }

  private async handleRefreshTokenGrant(
    workspaceId: string,
    clientId: string,
    body: TokenRequestInput,
  ) {
    const rawRefreshToken =
      typeof body?.refresh_token === 'string' ? body.refresh_token : '';
    if (!rawRefreshToken) {
      throw new OAuthProtocolException(
        400,
        'invalid_request',
        'refresh_token is required',
      );
    }

    const refreshHash = sha256Hex(rawRefreshToken);
    const initialTokenRow = await this.openOAuthRepo.findTokenByRefreshHash(
      refreshHash,
      workspaceId,
    );

    if (!initialTokenRow) {
      throw new OAuthProtocolException(
        400,
        'invalid_grant',
        'Invalid refresh token',
      );
    }

    type RefreshOutcome =
      | {
          ok: true;
          data: {
            access_token: string;
            token_type: 'Bearer';
            expires_in: number;
            refresh_token: string;
            scope: string;
          };
        }
      | {
          ok: false;
          error: OAuthProtocolException;
        };

    const outcome = await this.openOAuthRepo.withGrantLock<RefreshOutcome>(
      initialTokenRow.grantId,
      workspaceId,
      async (grant, trx) => {
        const now = new Date();
        const tokenRow =
          (await this.openOAuthRepo.findTokenByRefreshHash(
            refreshHash,
            workspaceId,
            trx,
          )) ?? initialTokenRow;

        let isConcurrentGraceRotation = false;
        if (tokenRow.revokedAt !== null) {
          const revokedAtDate = new Date(tokenRow.revokedAt);
          const elapsedMs = now.getTime() - revokedAtDate.getTime();
          const withinGraceWindow = Boolean(
            grant &&
            grant.revokedAt === null &&
            grant.clientId === clientId &&
            elapsedMs >= 0 &&
            elapsedMs <= REFRESH_ROTATION_GRACE_MS,
          );

          if (withinGraceWindow) {
            isConcurrentGraceRotation =
              await this.openOAuthRepo.hasActiveSiblingTokenSince(
                grant!.id,
                workspaceId,
                tokenRow.id,
                revokedAtDate,
                trx,
              );
          }

          if (!isConcurrentGraceRotation) {
            await this.openOAuthRepo.revokeGrantAndTokens(
              tokenRow.grantId,
              workspaceId,
              now,
              trx,
            );
            return {
              ok: false,
              error: new OAuthProtocolException(
                400,
                'invalid_grant',
                'Refresh token revoked',
              ),
            };
          }
        }

        if (
          !tokenRow.refreshExpiresAt ||
          new Date(tokenRow.refreshExpiresAt).getTime() <= now.getTime()
        ) {
          return {
            ok: false,
            error: new OAuthProtocolException(
              400,
              'invalid_grant',
              'Refresh token expired',
            ),
          };
        }

        if (!grant || grant.revokedAt !== null || grant.clientId !== clientId) {
          return {
            ok: false,
            error: new OAuthProtocolException(
              400,
              'invalid_grant',
              'OAuth grant is invalid or revoked',
            ),
          };
        }

        const lastActive = new Date(grant.lastUsedAt ?? grant.createdAt);
        if (now.getTime() - lastActive.getTime() > GRANT_INACTIVITY_LIMIT_MS) {
          await this.openOAuthRepo.revokeGrantAndTokens(
            grant.id,
            workspaceId,
            now,
            trx,
          );
          return {
            ok: false,
            error: new OAuthProtocolException(
              400,
              'invalid_grant',
              'Grant expired due to inactivity',
            ),
          };
        }

        const [workspace, user] = await Promise.all([
          this.workspaceRepo.findById(workspaceId),
          this.userRepo.findById(grant.userId, workspaceId),
        ]);

        if (
          !workspace ||
          workspace.deletedAt ||
          !user ||
          isUserDisabled(user)
        ) {
          return {
            ok: false,
            error: new OAuthProtocolException(
              400,
              'invalid_grant',
              'User or workspace is inactive',
            ),
          };
        }

        const grantScopes = parseJsonStringArray(grant.scopes).filter(
          isValidMcpScope,
        );
        const grantScopeSet = new Set<McpScope>(grantScopes);
        const currentTokenScopes = parseJsonStringArray(tokenRow.scopes)
          .filter(isValidMcpScope)
          .filter((s) => grantScopeSet.has(s));

        let nextScopes: McpScope[];
        if (body?.scope !== undefined) {
          if (
            typeof body.scope !== 'string' ||
            body.scope.trim().length === 0
          ) {
            return {
              ok: false,
              error: new OAuthProtocolException(
                400,
                'invalid_scope',
                'Requested scope must not be empty',
              ),
            };
          }
          const requested = body.scope.trim().split(/\s+/).filter(Boolean);
          const invalidOrEscalated = requested.some(
            (s) => !isValidMcpScope(s) || !grantScopeSet.has(s),
          );
          if (requested.length === 0 || invalidOrEscalated) {
            return {
              ok: false,
              error: new OAuthProtocolException(
                400,
                'invalid_scope',
                'Requested scope exceeds granted scope',
              ),
            };
          }
          nextScopes = Array.from(new Set(requested as McpScope[]));
        } else {
          nextScopes = currentTokenScopes;
        }

        if (nextScopes.length === 0) {
          return {
            ok: false,
            error: new OAuthProtocolException(
              400,
              'invalid_scope',
              'No valid scopes on grant',
            ),
          };
        }

        const { accessToken, accessTokenJti, refreshToken, refreshTokenHash } =
          this.mintTokenPair(user.id, workspace, grant.id, nextScopes);

        const accessExpiresAt = new Date(
          now.getTime() + ACCESS_TOKEN_TTL_SECONDS * 1000,
        );
        const refreshExpiresAt = new Date(now.getTime() + REFRESH_TOKEN_TTL_MS);

        if (isConcurrentGraceRotation) {
          await this.openOAuthRepo.insertToken(
            {
              grantId: grant.id,
              workspaceId: workspace.id,
              accessTokenJti,
              refreshTokenHash,
              scopes: nextScopes,
              accessExpiresAt,
              refreshExpiresAt,
              createdAt: now,
            },
            trx,
          );
          await this.openOAuthRepo.touchGrantLastUsed(grant.id, now, trx);
        } else {
          const rotated = await this.openOAuthRepo.rotateRefreshToken(
            {
              oldTokenId: tokenRow.id,
              grantId: grant.id,
              workspaceId: workspace.id,
              accessTokenJti,
              refreshTokenHash,
              scopes: nextScopes,
              accessExpiresAt,
              refreshExpiresAt,
              now,
            },
            trx,
          );

          if (!rotated) {
            await this.openOAuthRepo.revokeGrantAndTokens(
              grant.id,
              workspaceId,
              now,
              trx,
            );
            return {
              ok: false,
              error: new OAuthProtocolException(
                400,
                'invalid_grant',
                'Refresh token revoked',
              ),
            };
          }
        }

        return {
          ok: true,
          data: {
            access_token: accessToken,
            token_type: 'Bearer',
            expires_in: ACCESS_TOKEN_TTL_SECONDS,
            refresh_token: refreshToken,
            scope: nextScopes.join(' '),
          },
        };
      },
    );

    if ('error' in outcome) {
      throw outcome.error;
    }

    return outcome.data;
  }

  private mintTokenPair(
    userId: string,
    workspace: Workspace,
    grantId: string,
    scopes: McpScope[],
  ) {
    const baseUrl = this.resolveBaseUrl(workspace);
    const accessTokenJti = randomUUID();
    const payload: JwtOAuthPayload = {
      sub: userId,
      workspaceId: workspace.id,
      grantId,
      scope: scopes.join(' '),
      aud: `${baseUrl}/mcp`,
      iss: baseUrl,
      jti: accessTokenJti,
      type: JwtType.OAUTH_ACCESS,
    };

    const accessToken = jwt.sign(
      payload,
      this.environmentService.getAppSecret(),
      { expiresIn: ACCESS_TOKEN_TTL_SECONDS },
    );

    const refreshToken = randomBytes(32).toString('base64url');
    const refreshTokenHash = sha256Hex(refreshToken);

    return {
      accessToken,
      accessTokenJti,
      refreshToken,
      refreshTokenHash,
    };
  }

  private verifyPkceS256(
    codeVerifier: string,
    expectedChallenge: string,
  ): boolean {
    if (!PKCE_VERIFIER_REGEX.test(codeVerifier)) {
      return false;
    }
    const computed = createHash('sha256')
      .update(codeVerifier, 'ascii')
      .digest('base64url');
    return constantTimeEqual(computed, expectedChallenge);
  }

  private async authenticateClient(
    workspaceId: string,
    bodyClientId: unknown,
    bodyClientSecret: unknown,
    authorizationHeader?: string,
  ) {
    let clientId =
      typeof bodyClientId === 'string' ? bodyClientId.trim() : undefined;
    let clientSecret =
      typeof bodyClientSecret === 'string' ? bodyClientSecret : undefined;

    if (authorizationHeader) {
      const basicMatch = /^Basic\s+(.+)$/i.exec(authorizationHeader.trim());
      if (basicMatch) {
        const decoded = Buffer.from(basicMatch[1], 'base64').toString('utf8');
        const colonIdx = decoded.indexOf(':');
        if (colonIdx === -1) {
          throw new OAuthProtocolException(
            401,
            'invalid_client',
            'Malformed Basic credentials',
          );
        }
        let basicId: string;
        let basicSecret: string;
        try {
          basicId = decodeURIComponent(decoded.slice(0, colonIdx));
          basicSecret = decodeURIComponent(decoded.slice(colonIdx + 1));
        } catch {
          throw new OAuthProtocolException(
            401,
            'invalid_client',
            'Malformed URL-encoded Basic credentials',
          );
        }

        if (clientId && clientId !== basicId) {
          throw new OAuthProtocolException(
            400,
            'invalid_request',
            'Conflicting client_id in Authorization header and body',
          );
        }
        clientId = basicId;
        clientSecret = basicSecret;
      }
    }

    if (!clientId) {
      throw new OAuthProtocolException(
        401,
        'invalid_client',
        'client_id is required',
      );
    }

    const client = await this.openOAuthRepo.findClientById(
      clientId,
      workspaceId,
    );
    if (!client) {
      throw new OAuthProtocolException(
        401,
        'invalid_client',
        'Unknown OAuth client',
      );
    }

    if (client.tokenEndpointAuthMethod !== 'none') {
      if (
        !clientSecret ||
        !client.secretHash ||
        !constantTimeEqual(sha256Hex(clientSecret), client.secretHash)
      ) {
        throw new OAuthProtocolException(
          401,
          'invalid_client',
          'Invalid client credentials',
        );
      }
    }

    return client;
  }

  private async validateConsentClientAndRedirect(
    workspace: Workspace,
    dto: AuthorizeInfoDto,
  ) {
    const clientId =
      typeof dto.client_id === 'string' ? dto.client_id.trim() : '';
    const redirectUri =
      typeof dto.redirect_uri === 'string' ? dto.redirect_uri.trim() : '';

    if (!clientId) {
      this.throwConsentBadRequest('client_id is required');
    }
    if (!redirectUri) {
      this.throwConsentBadRequest('redirect_uri is required');
    }

    const client = await this.openOAuthRepo.findClientById(
      clientId,
      workspace.id,
    );
    if (!client) {
      this.throwConsentBadRequest('Invalid OAuth client');
    }

    const registeredUris = parseJsonStringArray(client.redirectUris);
    if (!registeredUris.includes(redirectUri)) {
      this.throwConsentBadRequest('redirect_uri is not registered for client');
    }

    return client;
  }

  private parseConsentScopesOrThrow(rawScope?: string): McpScope[] {
    if (rawScope === undefined || rawScope.trim().length === 0) {
      return [...MCP_SCOPES];
    }
    const tokens = rawScope.trim().split(/\s+/).filter(Boolean);
    if (tokens.some((token) => !isValidMcpScope(token))) {
      this.throwConsentBadRequest(
        'Invalid scope requested; supported scopes are "read" and "write"',
      );
    }
    return Array.from(new Set(tokens as McpScope[]));
  }

  private throwConsentBadRequest(reason: string): never {
    throw new BadRequestException({
      message: reason,
      error: 'invalid_request',
      error_description: reason,
    });
  }

  private validateRedirectUris(raw: unknown): string[] {
    if (!Array.isArray(raw) || raw.length === 0) {
      throw new OAuthProtocolException(
        400,
        'invalid_redirect_uri',
        'redirect_uris must be a non-empty array',
      );
    }

    const validated: string[] = [];
    for (const item of raw) {
      if (typeof item !== 'string' || item.trim().length === 0) {
        throw new OAuthProtocolException(
          400,
          'invalid_redirect_uri',
          'Each redirect_uri must be a non-empty string',
        );
      }

      const uri = item.trim();
      if (uri.includes('#')) {
        throw new OAuthProtocolException(
          400,
          'invalid_redirect_uri',
          'Redirect URI must not contain a fragment',
        );
      }

      let parsed: URL;
      try {
        parsed = new URL(uri);
      } catch {
        throw new OAuthProtocolException(
          400,
          'invalid_redirect_uri',
          `Malformed redirect_uri: ${uri}`,
        );
      }

      const protocol = parsed.protocol.toLowerCase();
      if (FORBIDDEN_REDIRECT_SCHEMES.has(protocol)) {
        throw new OAuthProtocolException(
          400,
          'invalid_redirect_uri',
          `Disallowed redirect_uri scheme: ${protocol}`,
        );
      }

      if (protocol === 'https:') {
        if (!parsed.hostname) {
          throw new OAuthProtocolException(
            400,
            'invalid_redirect_uri',
            'HTTPS redirect_uri must include a hostname',
          );
        }
      } else if (protocol === 'http:') {
        const host = parsed.hostname.toLowerCase();
        const isLoopback =
          host === 'localhost' ||
          host === '127.0.0.1' ||
          host === '[::1]' ||
          host === '::1';
        if (!isLoopback) {
          throw new OAuthProtocolException(
            400,
            'invalid_redirect_uri',
            'HTTP redirect_uris are restricted to loopback addresses',
          );
        }
      } else if (!CUSTOM_SCHEME_REGEX.test(protocol)) {
        throw new OAuthProtocolException(
          400,
          'invalid_redirect_uri',
          `Invalid redirect_uri scheme: ${protocol}`,
        );
      }

      validated.push(uri);
    }

    return Array.from(new Set(validated));
  }

  private validateClientName(raw: unknown): string {
    if (raw === undefined || raw === null) {
      return 'MCP Client';
    }
    if (typeof raw !== 'string') {
      throw new OAuthProtocolException(
        400,
        'invalid_client_metadata',
        'client_name must be a string',
      );
    }
    const trimmed = raw.trim();
    if (trimmed.length === 0) {
      return 'MCP Client';
    }
    if (trimmed.length > 200) {
      throw new OAuthProtocolException(
        400,
        'invalid_client_metadata',
        'client_name must not exceed 200 characters',
      );
    }
    return trimmed;
  }

  private validateGrantTypes(raw: unknown): string[] {
    if (raw === undefined || raw === null) {
      return ['authorization_code', 'refresh_token'];
    }
    if (!Array.isArray(raw) || raw.length === 0) {
      throw new OAuthProtocolException(
        400,
        'invalid_client_metadata',
        'grant_types must be a non-empty array',
      );
    }
    for (const gt of raw) {
      if (typeof gt !== 'string' || !SUPPORTED_GRANT_TYPES.has(gt)) {
        throw new OAuthProtocolException(
          400,
          'invalid_client_metadata',
          `Unsupported grant_type: ${String(gt)}`,
        );
      }
    }
    return Array.from(new Set(raw as string[]));
  }

  private validateResponseTypes(raw: unknown): string[] {
    if (raw === undefined || raw === null) {
      return ['code'];
    }
    if (
      !Array.isArray(raw) ||
      raw.length === 0 ||
      raw.some((rt) => rt !== 'code')
    ) {
      throw new OAuthProtocolException(
        400,
        'invalid_client_metadata',
        'response_types must only contain "code"',
      );
    }
    return ['code'];
  }

  private validateAuthMethod(raw: unknown): string {
    if (raw === undefined || raw === null) {
      return 'none';
    }
    if (typeof raw !== 'string' || !SUPPORTED_AUTH_METHODS.has(raw)) {
      throw new OAuthProtocolException(
        400,
        'invalid_client_metadata',
        'Unsupported token_endpoint_auth_method',
      );
    }
    return raw;
  }

  private validateRegistrationScopes(raw: unknown): McpScope[] {
    if (raw === undefined || raw === null) {
      return [...MCP_SCOPES];
    }
    if (typeof raw !== 'string') {
      throw new OAuthProtocolException(
        400,
        'invalid_client_metadata',
        'scope must be a space-delimited string',
      );
    }
    if (raw.trim().length === 0) {
      return [...MCP_SCOPES];
    }
    const tokens = raw.trim().split(/\s+/).filter(Boolean);
    if (tokens.some((t) => !isValidMcpScope(t))) {
      throw new OAuthProtocolException(
        400,
        'invalid_client_metadata',
        'Unsupported scope in client metadata',
      );
    }
    return Array.from(new Set(tokens as McpScope[]));
  }

  private validateOptionalHttpUrl(
    raw: unknown,
    fieldName: string,
  ): string | null {
    if (raw === undefined || raw === null || raw === '') {
      return null;
    }
    if (typeof raw !== 'string') {
      throw new OAuthProtocolException(
        400,
        'invalid_client_metadata',
        `${fieldName} must be a valid URL string`,
      );
    }
    try {
      const parsed = new URL(raw);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        throw new Error('Invalid scheme');
      }
      return raw;
    } catch {
      throw new OAuthProtocolException(
        400,
        'invalid_client_metadata',
        `${fieldName} must be a valid http or https URL`,
      );
    }
  }
}
