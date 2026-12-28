---
type: Specification
title: "Open MCP, OAuth 2.1, and Personal API Keys Specification"
description: Single Source of Truth specification for apps/server/src/open-mcp/ covering module boundaries, feature flags, Personal API Keys, OAuth 2.1 + PKCE + DCR, Streamable HTTP /mcp, and all 20 MCP tools.
tags:
  - mcp
  - oauth2
  - api-keys
  - specification
  - tdd
---

# Open MCP, OAuth 2.1, and Personal API Keys Specification

- **Status**: Approved
- **Issue**: `#15`
- **Architecture Decision Record**: [ADR-0001: Clean-Room Open MCP Architecture](./adr-0001-open-mcp-architecture.md) (extended in `v1.4.0` by [ADR-0003](../v1-4-0/adr-0003-open-mcp-base-integration.md) and [Open MCP Base Integration Specification](../v1-4-0/spec-open-mcp-base.md))
- **License**: GNU AGPL-3.0 (Clean-Room — **NEVER** read, copy from, or modify `apps/client/src/ee/*`, `apps/server/src/ee/*`, or `packages/ee/*`)

---

## 1. Module Layout & Parallel TDD Ownership Boundaries

To allow three parallel TDD teams (`api-key`, `oauth`, `mcp`) to execute `test-writer` -> `implementer` cycles with **zero file overlap**, all files must follow the exact directory ownership below:

```text
apps/server/src/open-mcp/
├── open-mcp.interfaces.ts                      # [FROZEN CONTRACT - Pre-created, read-only for TDD teams]
├── open-mcp.module.ts                          # [INTEGRATION STAGE ONLY] Aggregates the 3 sub-modules
│
├── api-key/                                    # === TEAM 1 OWNED SCOPE ===
│   ├── open-api-key.module.ts                  # Provides & exports OPEN_API_KEY_VALIDATOR, OpenApiKeyService
│   ├── controllers/
│   │   ├── open-api-key.controller.ts          # POST /api/api-keys, /create, /update, /revoke
│   │   └── open-api-key.controller.spec.ts
│   ├── services/
│   │   ├── open-api-key.service.ts             # Implements IOpenApiKeyValidator + CRUD
│   │   └── open-api-key.service.spec.ts
│   ├── repos/
│   │   └── open-api-key.repo.ts                # Kysely queries against `apiKeys` + `users`
│   └── dto/
│       └── open-api-key.dto.ts                 # ListApiKeysDto, CreateApiKeyDto, UpdateApiKeyDto, RevokeApiKeyDto
│
├── oauth/                                      # === TEAM 2 OWNED SCOPE ===
│   ├── open-oauth.module.ts                    # Provides & exports OPEN_OAUTH_VALIDATOR, OpenOAuthService
│   ├── controllers/
│   │   ├── open-oauth-metadata.controller.ts   # GET /.well-known/oauth-protected-resource(/mcp), /.well-known/oauth-authorization-server
│   │   ├── open-oauth-protocol.controller.ts   # GET /api/oauth/authorize, POST /api/oauth/{register,token,revoke}
│   │   ├── open-oauth-consent.controller.ts    # POST /api/oauth/{authorize-info,authorize,grants,grants/revoke}
│   │   └── open-oauth.controller.spec.ts
│   ├── services/
│   │   ├── open-oauth.service.ts               # Implements IOpenOAuthValidator + OAuth 2.1 / PKCE / DCR / grants
│   │   └── open-oauth.service.spec.ts
│   ├── listeners/
│   │   └── open-oauth-password-reset.listener.ts # @OnEvent(EventName.USER_PASSWORD_RESET)
│   ├── repos/
│   │   └── open-oauth.repo.ts                  # Kysely queries against `oauthClients`, `oauthAuthorizationCodes`, `oauthGrants`, `oauthTokens`
│   └── dto/
│       └── open-oauth.dto.ts                   # RegisterClientDto, AuthorizeInfoDto, ApproveAuthorizeDto, TokenRequestDto, RevokeTokenDto, RevokeGrantDto
│
└── mcp/                                        # === TEAM 3 OWNED SCOPE ===
    ├── open-mcp-server.module.ts               # Imports PageModule, SpaceModule, CommentModule, SearchModule, WorkspaceModule, TokenModule, OpenApiKeyModule, OpenOAuthModule
    ├── controllers/
    │   ├── open-mcp.controller.ts              # POST /mcp, GET /mcp, DELETE /mcp (@Public(), @SkipTransform())
    │   └── open-mcp.controller.spec.ts
    ├── services/
    │   ├── open-mcp-auth.service.ts            # Bearer-only auth, mcpEnabled & enforceMcpOauth checks, RFC 9728 challenges
    │   ├── open-mcp-auth.service.spec.ts
    │   ├── open-mcp-server.factory.ts          # Instantiates per-request McpServer & registers the 20 tools
    │   └── open-mcp-tools.service.ts           # Domain execution, permission checks & Markdown formatting for all 20 tools
    └── tools/
        ├── open-mcp-tools.schemas.ts           # Zod v4 schemas + tool metadata (name, description, requiredScope, annotations)
        └── open-mcp-tools.spec.ts              # Tool execution & MCP JSON-RPC protocol tests
```

### 1.1 Integration Stage Core Touchpoints (Post-Submodule TDD)

Only the integration stage modifies existing core files (plus their colocated `.spec.ts` files):

1. **`apps/server/src/integrations/environment/license-check.service.ts`**:
   - Define `OPEN_SOURCE_FEATURES = ['sso:custom', 'mcp', 'mcp:controls', 'api:keys', 'oauth', 'security:settings'] as const`.
   - `hasFeature(licenseKey, feature, plan)`: return `true` when `OPEN_SOURCE_FEATURES.includes(feature as any)`.
   - `getFeatures(licenseKey)` and `resolveFeatures(licenseKey, plan)`: include all `OPEN_SOURCE_FEATURES` in `baseFeatures`.
2. **`apps/server/src/core/auth/strategies/jwt.strategy.ts`**:
   - `validateApiKey(req, payload: JwtApiKeyPayload)`: after the `try { require('./../../../ee/api-key/api-key.service') }` check, resolve fallback `this.moduleRef.get<IOpenApiKeyValidator>(OPEN_API_KEY_VALIDATOR, { strict: false })` and return `validator.validateApiKey(payload)`.
   - `validateOAuthToken(req, payload: JwtOAuthPayload)`: after the `try { require('./../../../ee/oauth/services/oauth-strategy.service') }` check, resolve fallback `this.moduleRef.get<IOpenOAuthValidator>(OPEN_OAUTH_VALIDATOR, { strict: false })` and return `validator.validateOAuthToken(payload, { workspaceId: req.raw.workspaceId, host: req.raw.headers?.host ?? req.headers?.host })`.
3. **`apps/server/src/open-mcp/open-mcp.module.ts` & `apps/server/src/app.module.ts`**:
   - `OpenMcpModule` imports and exports `OpenApiKeyModule`, `OpenOAuthModule`, and `OpenMcpServerModule`.
   - `AppModule` imports `OpenMcpModule` right after `OpenSsoModule`.
   - Note: `apps/server/src/main.ts` already excludes `'mcp'`, `'.well-known/oauth-authorization-server'`, `'.well-known/oauth-protected-resource'`, and `'.well-known/oauth-protected-resource/mcp'` from the `/api` global prefix, and `@nestjs/platform-fastify`'s `registerParserMiddleware` already parses `application/x-www-form-urlencoded` into `req.body`. No `main.ts` edit is required.

### 1.2 Client Clean-Room Documentation Link Override (`apps/client/src/open-mcp/`)

To point workspace administrators and users from `/settings/ai/mcp` and `/settings/account/api-keys` to this repository's operational guide without touching any file under `apps/client/src/ee/*`:

1. **`apps/client/src/open-mcp/open-doc-link-mapper.tsx`** (tested by `open-doc-link-mapper.test.tsx`):
   - Renders `null` and uses an initial `useEffect` DOM scan, a `MutationObserver` on `document.body` (`childList` + `subtree` for lazy-loaded settings views), and a delegated capture-phase `click` safety fallback to rewrite `<a href="https://docmost.com/docs/user-guide/mcp">` and `<a href="https://docmost.com/docs/mcp">` (with or without trailing slash) to `https://github.com/StardustSorcery/open-docmost/blob/main/docs/guides/guide-open-mcp.md`.
   - Leaves all unrelated external and internal `<a>` elements untouched.
2. **`apps/client/src/App.tsx`**:
   - Mounts `<OpenDocLinkMapper />` at the root of `<App />` outside `src/ee/`.
3. **Locale Labels (`apps/client/public/locales/{en-US,ja-JP}/translation.json`)**:
   - Updates key `"View the <anchor>MCP documentation</anchor>."` to `"View the <anchor>open-docmost MCP documentation</anchor>."` (`en-US`) and `"<anchor>open-docmost の MCP ドキュメント</anchor>をご覧ください。"` (`ja-JP`), while `docs/guides/guide-open-mcp.md` cites upstream `https://docmost.com/docs/mcp` at the bottom explicitly as an external specification reference.

---

## 2. Shared Frozen Contract (`open-mcp.interfaces.ts`)

`apps/server/src/open-mcp/open-mcp.interfaces.ts` defines the frozen DI tokens and TypeScript interfaces shared across `JwtStrategy` and the three sub-modules:

- `OPEN_API_KEY_VALIDATOR = Symbol('OPEN_API_KEY_VALIDATOR')`
- `OPEN_OAUTH_VALIDATOR = Symbol('OPEN_OAUTH_VALIDATOR')`
- `MCP_SCOPES = ['read', 'write'] as const` and `type McpScope = 'read' | 'write'`
- `ValidatedApiKeyResult`: `{ user: User; workspace: Workspace; apiKeyId: string }`
- `IOpenApiKeyValidator`: `{ validateApiKey(payload: JwtApiKeyPayload): Promise<ValidatedApiKeyResult> }`
- `OAuthValidateContext`: `{ workspaceId?: string | null; host?: string }`
- `ValidatedOAuthResult`: `{ user: User; workspace: Workspace; oauth: { grantId: string; clientId: string; scopes: McpScope[] } }`
- `IOpenOAuthValidator`: `{ validateOAuthToken(payload: JwtOAuthPayload, context?: OAuthValidateContext): Promise<ValidatedOAuthResult> }`
- `McpAuthContext`: `{ user: User; workspace: Workspace; authType: JwtType.API_KEY | JwtType.OAUTH_ACCESS; scopes: McpScope[]; token: string; expiresAt?: number; apiKeyId?: string; grantId?: string; clientId?: string }`

---

## 3. Feature Flags & Workspace Settings Contract

| Feature Constant (`common/features.ts`) | Key | Unlocked Behavior |
|---|---|---|
| `Feature.MCP` | `'mcp'` | Master workspace toggle `mcpEnabled` (`workspace.settings.ai.mcp`) and `/settings/ai/mcp` UI |
| `Feature.MCP_CONTROLS` | `'mcp:controls'` | Workspace toggle `enforceMcpOauth` (`workspace.settings.ai.enforceMcpOauth`) |
| `Feature.API_KEYS` | `'api:keys'` | Personal API keys (`/settings/account/api-keys`) and admin API management (`/settings/api-keys`) |
| `Feature.OAUTH` | `'oauth'` | OAuth consent (`/oauth/consent`) and Authorized Apps (`/settings/account/api-keys/authorized-apps`) |
| `Feature.SECURITY_SETTINGS` | `'security:settings'` | Workspace toggle `restrictApiToAdmins` (`workspace.settings.api.restrictToAdmins`) |

**Workspace JSONB Settings Paths** (persisted by `WorkspaceService.update`):
- `mcpEnabled`: `Boolean((workspace.settings as any)?.ai?.mcp)` — defaults to `false` when unset!
- `enforceMcpOauth`: `Boolean((workspace.settings as any)?.ai?.enforceMcpOauth)` — defaults to `false` when unset.
- `restrictApiToAdmins`: `Boolean((workspace.settings as any)?.api?.restrictToAdmins)` — defaults to `false` when unset.

---

## 4. Sub-Module 1 Specification: Personal API Keys (`api-key/`)

### 4.1 Database & Token Model
- **Table**: `api_keys` (`ApiKeys` in `apps/server/src/database/types/db.d.ts`)
  - Columns: `id` (`uuid`, PK), `name` (`text`), `creatorId` (`uuid`), `workspaceId` (`uuid`), `expiresAt` (`timestamptz | null`), `lastUsedAt` (`timestamptz | null`), `createdAt` (`timestamptz`), `updatedAt` (`timestamptz`), `deletedAt` (`timestamptz | null`).
- **JWT Signing**:
  - Uses `TokenService.generateApiToken({ apiKeyId, user, workspaceId, expiresIn })` (`JwtApiKeyPayload`: `{ sub: user.id, apiKeyId, workspaceId, type: JwtType.API_KEY }`).
  - **IMPORTANT (`expiresIn` calculation)**: `TokenModule` configures a default `signOptions.expiresIn` (`'90d'`). Therefore:
    - When `expiresAt` is provided: validate `expiresDate > now` and `expiresDate <= addDays(now, 365 * 3 + 1)` (max 3 years; otherwise throw `BadRequestException`). Compute `expiresInSeconds = Math.max(1, Math.floor((expiresDate.getTime() - Date.now()) / 1000))` and pass `expiresIn: expiresInSeconds`.
    - When `expiresAt` is omitted/`null` ("Never" expiration): pass `expiresIn: '100y'` so `TokenModule`'s `'90d'` default does not prematurely expire non-expiring keys.

### 4.2 Controller & Endpoints (`OpenApiKeyController`)
- Decorators on controller: `@Controller('api-keys')` (resolves to `/api/api-keys`), `@UseGuards(JwtAuthGuard)`, `@RequireSessionAuth()`.
- All endpoints use standard NestJS return values wrapped by global `TransformHttpResponseInterceptor` into `{ data, success: true, status: 200 }`.

#### 1. `POST /api/api-keys` — List API Keys
- **Request Body** (`ListApiKeysDto` extending `PaginationOptions`):
  `{ cursor?: string; beforeCursor?: string; limit?: number; query?: string; adminView?: boolean }` (default `limit = 20`, `1..100`).
- **Authorization & Filtering**:
  - Build ability via `workspaceAbility.createForUser(user, workspace)`.
  - If `adminView === true`:
    - Require `ability.can(WorkspaceCaslAction.Manage, WorkspaceCaslSubject.API)` (only `owner` and `admin`); otherwise throw `ForbiddenException()`.
    - Filter `apiKeys.workspaceId = workspace.id` AND `apiKeys.deletedAt IS NULL`.
  - If `!adminView`:
    - Filter `apiKeys.workspaceId = workspace.id` AND `apiKeys.creatorId = user.id` AND `apiKeys.deletedAt IS NULL`.
  - Join/subquery `creator: { id, name, avatarUrl }` from `users` (`jsonObjectFrom`).
  - If `query` is non-empty: case-insensitive `f_unaccent` `ILIKE` match against `apiKeys.name` (and in `adminView`, also `users.name` or `users.email`).
- **Pagination**:
  - `executeWithCursorPagination` sorted by `createdAt DESC`, `id DESC` (`parseCursor: (c) => ({ createdAt: new Date(c.createdAt), id: c.id })`).
- **Response `data`**: `CursorPaginationResult<IApiKeySummary>` (`{ items, meta }`). `token` is **never** returned on list.

#### 2. `POST /api/api-keys/create` — Create API Key
- **Request Body** (`CreateApiKeyDto`):
  - `name`: `@IsString() @Transform(({ value }) => value?.trim()) @IsNotEmpty() @MaxLength(100)`
  - `expiresAt?`: `@IsOptional() @IsISO8601()`
- **Authorization (`restrictToAdmins` enforcement)**:
  - Check `restrictToAdmins = Boolean((workspace.settings as any)?.api?.restrictToAdmins)`.
  - Build `ability = workspaceAbility.createForUser(user, workspace)`.
  - If `restrictToAdmins === true`: require `ability.can(WorkspaceCaslAction.Manage, WorkspaceCaslSubject.API)`; else throw `ForbiddenException('API key creation is restricted to workspace admins')`.
  - Else: require `ability.can(WorkspaceCaslAction.Create, WorkspaceCaslSubject.API)`; else throw `ForbiddenException()`.
- **Behavior**:
  - Insert row into `apiKeys`, generate JWT `token` via `TokenService.generateApiToken`, emit `auditService.log({ event: AuditEvent.API_KEY_CREATED, resourceType: AuditResource.API_KEY, resourceId: apiKey.id, metadata: { name: apiKey.name } })`.
- **Response `data`**: `{ id, name, token, creatorId, workspaceId, expiresAt, lastUsedAt, createdAt, updatedAt, creator: { id: user.id, name: user.name, avatarUrl: user.avatarUrl } }`.

#### 3. `POST /api/api-keys/update` — Rename API Key
- **Request Body** (`UpdateApiKeyDto`):
  - `apiKeyId`: `@IsUUID()`
  - `name`: `@IsString() @Transform(({ value }) => value?.trim()) @IsNotEmpty() @MaxLength(100)`
- **Authorization**:
  - Find active key (`id = apiKeyId`, `workspaceId = workspace.id`, `deletedAt IS NULL`); if absent, throw `NotFoundException('API key not found')`.
  - Allowed if `apiKey.creatorId === user.id` OR `ability.can(WorkspaceCaslAction.Manage, WorkspaceCaslSubject.API)`; else throw `ForbiddenException()`.
- **Behavior**:
  - Update `name` and `updatedAt = new Date()`, log `AuditEvent.API_KEY_UPDATED`, return updated key object (without `token`).

#### 4. `POST /api/api-keys/revoke` — Revoke API Key
- **Request Body** (`RevokeApiKeyDto`): `{ apiKeyId: string }` (`@IsUUID()`).
- **Authorization**:
  - Find active key (`id = apiKeyId`, `workspaceId = workspace.id`, `deletedAt IS NULL`); if absent, throw `NotFoundException('API key not found')`.
  - Allowed if `apiKey.creatorId === user.id` OR `ability.can(WorkspaceCaslAction.Manage, WorkspaceCaslSubject.API)`; else throw `ForbiddenException()`.
- **Behavior**:
  - Soft-delete by setting `deletedAt = new Date()`, `updatedAt = new Date()`, log `AuditEvent.API_KEY_DELETED`, return `{ success: true }`.

### 4.3 Runtime Validation (`IOpenApiKeyValidator.validateApiKey`)
1. Verify `payload.type === JwtType.API_KEY`, `payload.apiKeyId`, `payload.sub`, `payload.workspaceId` (throw `UnauthorizedException` if missing/invalid).
2. Fetch active key from `apiKeys` (`id = payload.apiKeyId`, `workspaceId = payload.workspaceId`, `deletedAt IS NULL`). If not found or `apiKey.creatorId !== payload.sub`, throw `UnauthorizedException('Invalid or revoked API key')`.
3. If `apiKey.expiresAt && new Date(apiKey.expiresAt).getTime() <= Date.now()`, throw `UnauthorizedException('API key has expired')`.
4. Fetch `workspace = await workspaceRepo.findById(payload.workspaceId)` and `user = await userRepo.findById(payload.sub, payload.workspaceId)`. If `!workspace || !user || isUserDisabled(user)`, throw `UnauthorizedException('User or workspace is inactive')`.
5. **Note**: `restrictToAdmins` does **not** invalidate existing member keys at runtime; only `/create` is restricted.
6. Update `apiKeys.lastUsedAt = new Date()` and call `auditService.setActorType('api_key')`.
7. Return `{ user, workspace, apiKeyId: apiKey.id }`.

---

## 5. Sub-Module 2 Specification: OAuth 2.1 Provider (`oauth/`)

### 5.1 Cryptographic & TTL Constants
- **Supported Scopes**: `['read', 'write']` (default when `scope` parameter omitted: `'read write'`).
- **PKCE Requirement**: Mandatory on all `authorization_code` requests; **only `S256` is accepted** (`plain` and missing `code_challenge` are rejected per OAuth 2.1).
  - Verification formula (RFC 7636): `base64url(sha256(ascii(code_verifier))) === stored.codeChallenge` using constant-time comparison (`crypto.timingSafeEqual`), with `code_verifier` matching `/^[A-Za-z0-9\-._~]{43,128}$/`.
- **Hash Storage**: Authorization codes (`oauth_authorization_codes.code_hash`), refresh tokens (`oauth_tokens.refresh_token_hash`), and optional client secrets (`oauth_clients.secret_hash`) are stored as lowercase hex SHA-256 digests (`crypto.createHash('sha256').update(raw).digest('hex')`).
- **Lifetimes**:
  - Authorization Code TTL: **10 minutes** (`600` seconds), single-use (`consumed_at`).
  - Access Token TTL: **1 hour** (`3600` seconds), signed JWT with `JwtType.OAUTH_ACCESS`:
    ```ts
    const payload: JwtOAuthPayload = {
      sub: user.id,
      workspaceId: workspace.id,
      grantId: grant.id,
      scope: scopes.join(' '),
      aud: `${baseUrl}/mcp`,
      iss: baseUrl,
      jti: accessTokenJti, // UUIDv7 / randomUUID stored in oauth_tokens.access_token_jti
      type: JwtType.OAUTH_ACCESS,
    };
    ```
    Signed with `APP_SECRET` (`expiresIn: 3600` — note: do **not** hardcode `issuer: 'Docmost'` in `signOptions` if `payload.iss` is already set, or omit `issuer` option when calling `jwtService.sign` since `jsonwebtoken` rejects having both `payload.iss` and `options.issuer`! Specifically, sign without `issuer` override or pass `{ secret: appSecret, expiresIn: 3600 }` on a dedicated `JwtService` / `jsonwebtoken.sign` so `iss: baseUrl` is preserved cleanly!).
  - Refresh Token TTL: **30 days** (`2_592_000` seconds), rotated on `grant_type=refresh_token` exchange, with a **30-second multi-process rotation grace window** (`REFRESH_ROTATION_GRACE_MS = 30_000`) serialized under a per-grant `FOR UPDATE` transaction lock so concurrent processes sharing an OAuth token store can refresh simultaneously without triggering false-positive replay revocation.
  - Grant Inactivity Limit: **30 days** — if `const lastActive = grant.lastUsedAt ?? grant.createdAt` is older than `now - 30 days`, the grant is treated as expired/inactive (revoking the grant & rejecting token validation/refresh).

> [!IMPORTANT]
> **`jsonwebtoken` `iss` Claim Caution**: `TokenModule` configures `JwtModule` with `signOptions: { issuer: 'Docmost', expiresIn: '90d' }`. Calling `jwtService.sign(payload)` when `payload` already contains `iss` throws `Bad "options.issuer" option. The payload already has an "iss" property.` in `jsonwebtoken@9`! In `OpenOAuthService`, sign and verify OAuth access JWTs using `jsonwebtoken` (already a direct dependency in `apps/server/package.json`) or a local `JwtService` configured with `{ secret: environmentService.getAppSecret() }` and no default `issuer`! Note `JwtStrategy` (`passport-jwt`) does **not** set `issuer` in `super({...})`, so `passport-jwt` verifies any `APP_SECRET`-signed JWT regardless of `iss`.

> [!IMPORTANT]
> **Named Throttler Decorator Rule**: Whenever `@UseGuards(ThrottlerGuard)` is applied to an OAuth endpoint, you **MUST** include `@SkipThrottle({ ...ALL_NAMED_THROTTLERS_SKIPPED, [<TARGET_THROTTLER>]: false })` from `src/integrations/throttle/throttler-names.ts` so unrelated named throttlers (`cloud-email`, `auth`, etc.) are skipped.

### 5.2 Discovery Endpoints (`OpenOAuthMetadataController`)
- Controller: `@Controller('.well-known')` (`@Public()`, `@SkipTransform()`).
- Resolve `baseUrl`: `req.raw?.workspace ? domainService.getWorkspaceUrl(req.raw.workspace) : environmentService.getAppUrl()`.

1. **`GET /.well-known/oauth-protected-resource`** (RFC 9728 root metadata):
   ```json
   {
     "resource": "<baseUrl>",
     "authorization_servers": ["<baseUrl>"],
     "scopes_supported": ["read", "write"],
     "bearer_methods_supported": ["header"],
     "resource_name": "Docmost"
   }
   ```
2. **`GET /.well-known/oauth-protected-resource/mcp`** (RFC 9728 path-scoped MCP metadata):
   ```json
   {
     "resource": "<baseUrl>/mcp",
     "authorization_servers": ["<baseUrl>"],
     "scopes_supported": ["read", "write"],
     "bearer_methods_supported": ["header"],
     "resource_name": "Docmost MCP"
   }
   ```
3. **`GET /.well-known/oauth-authorization-server`** (RFC 8414 Authorization Server metadata):
   ```json
   {
     "issuer": "<baseUrl>",
     "authorization_endpoint": "<baseUrl>/api/oauth/authorize",
     "token_endpoint": "<baseUrl>/api/oauth/token",
     "registration_endpoint": "<baseUrl>/api/oauth/register",
     "revocation_endpoint": "<baseUrl>/api/oauth/revoke",
     "response_types_supported": ["code"],
     "grant_types_supported": ["authorization_code", "refresh_token"],
     "token_endpoint_auth_methods_supported": ["none", "client_secret_post", "client_secret_basic"],
     "revocation_endpoint_auth_methods_supported": ["none", "client_secret_post", "client_secret_basic"],
     "code_challenge_methods_supported": ["S256"],
     "scopes_supported": ["read", "write"]
   }
   ```

### 5.3 RFC Protocol Endpoints (`OpenOAuthProtocolController`)
- Controller: `@Controller('oauth')` (resolves to `/api/oauth`), `@Public()`, `@SkipTransform()`.
- Workspace resolution: `req.raw.workspaceId` / `req.raw.workspace` (populated by `DomainMiddleware`).
- **RFC Error Format**: Protocol errors on `/api/oauth/{register,token,revoke}` MUST return standard OAuth JSON `{ error: string, error_description?: string }` with HTTP `400` (`invalid_request`, `invalid_grant`, `unsupported_grant_type`, `invalid_scope`, `invalid_redirect_uri`, `invalid_client_metadata`) or HTTP `401` (`invalid_client`), with `Cache-Control: no-store` on `/api/oauth/token`.

#### 1. `GET /api/oauth/authorize` — Browser Entry Redirect
- Preserves raw query string (`response_type`, `client_id`, `redirect_uri`, `state`, `code_challenge`, `code_challenge_method`, `scope`, `resource`) and responds `302 Found` with `Location: ${baseUrl}/oauth/consent${querySuffix}`.

#### 2. `POST /api/oauth/register` — Dynamic Client Registration (RFC 7591)
- Throttler: `@UseGuards(ThrottlerGuard)`, `@SkipThrottle({ ...ALL_NAMED_THROTTLERS_SKIPPED, [OAUTH_REGISTER_THROTTLER]: false })`.
- HTTP status on success: **`201 Created`**.
- **Validation**:
  - `redirect_uris`: non-empty array of valid redirect URIs (`https://` URLs, `http://localhost(:port)/...`, `http://127.0.0.1(:port)/...`, `http://[::1](:port)/...`, or custom native app schemes like `cursor://...` — reject `javascript:`, `data:`, `vbscript:`, fragments `#`, or malformed URLs with `400 { error: 'invalid_redirect_uri', error_description }`).
  - `client_name`: optional string (default `'MCP Client'`, max 200 chars).
  - `grant_types`: optional string[] (default `['authorization_code', 'refresh_token']`; reject unsupported grant types).
  - `response_types`: optional string[] (default `['code']`; must only contain `'code'`).
  - `token_endpoint_auth_method`: optional `'none' | 'client_secret_post' | 'client_secret_basic'` (default `'none'`). If `'client_secret_post'` or `'client_secret_basic'`, generate a random `client_secret` (`crypto.randomBytes(32).toString('base64url')`) and store `secretHash = sha256Hex(client_secret)`.
  - `scope`: optional space-delimited string (filter/validate against `['read', 'write']`, default `['read', 'write']`).
  - `client_uri`, `logo_uri`: optional valid `http:`/`https:` URLs.
- **Persistence & Audit**:
  - Insert into `oauthClients` (`isDynamic: true`, `workspaceId`).
  - Log `AuditEvent.OAUTH_CLIENT_REGISTERED` (`AuditResource.OAUTH_CLIENT`).
- **Response (`201`)**:
  ```json
  {
    "client_id": "<uuid>",
    "client_secret": "<only if confidential client>",
    "client_secret_expires_at": 0,
    "client_name": "...",
    "redirect_uris": ["..."],
    "grant_types": ["authorization_code", "refresh_token"],
    "response_types": ["code"],
    "token_endpoint_auth_method": "none",
    "scope": "read write",
    "client_id_issued_at": 1700000000
  }
  ```

#### 3. `POST /api/oauth/token` — Token Exchange & Refresh Rotation (RFC 6749 / RFC 7636)
- Throttler: `@UseGuards(ThrottlerGuard)`, `@SkipThrottle({ ...ALL_NAMED_THROTTLERS_SKIPPED, [OAUTH_TOKEN_THROTTLER]: false })`.
- Accepts **both** `application/x-www-form-urlencoded` and `application/json` (Fastify's parser populates `req.body` as a key-value object for both). Also supports `Authorization: Basic base64(urlEncode(client_id):urlEncode(client_secret))` for `client_secret_basic` client authentication.
- Sets header `Cache-Control: no-store` and `Pragma: no-cache`.
- **Client Authentication**:
  - When `client_id`, `client_secret`, or `Authorization: Basic ...` is provided (and always on `grant_type=authorization_code`): look up `oauthClients` by `client_id` (`workspaceId`, `deletedAt IS NULL`); if missing, `401 { error: 'invalid_client' }`. If `client.tokenEndpointAuthMethod !== 'none'`, verify `client_secret` digest against `client.secretHash` via `timingSafeEqual`; if invalid/missing, `401 { error: 'invalid_client' }`.
  - **RFC 6749 §6 Public-Client Refresh Without `client_id`**: When `grant_type === 'refresh_token'` and neither `client_id`, `client_secret`, nor `Authorization` header is supplied, resolve `tokenRow` (`sha256Hex(refresh_token)` + `workspaceId`) -> `grant` -> `client`, and permit client resolution **only** when `client.tokenEndpointAuthMethod === 'none'` (confidential clients omitting credentials still fail with `401 { error: 'invalid_client' }`).
- **Branch A: `grant_type === 'authorization_code'`**:
  1. Require `code` and `code_verifier` (else `400 { error: 'invalid_request' }`).
  2. Look up `oauthAuthorizationCodes` by `codeHash = sha256Hex(code)` and `workspaceId`.
  3. If missing -> `400 { error: 'invalid_grant' }`.
  4. **Replay Protection**: If `authCode.consumedAt !== null`, revoke any tokens issued for `(userId, clientId)` grant as a precaution and return `400 { error: 'invalid_grant', error_description: 'Authorization code already used' }`.
  5. Atomically mark `consumedAt = now` (`WHERE id = authCode.id AND consumed_at IS NULL`; if 0 rows updated, return `400 { error: 'invalid_grant' }`).
  6. Verify `authCode.clientId === client.id`, `new Date(authCode.expiresAt) > now`, and `redirect_uri` exact-matches `authCode.redirectUri` (if `redirect_uri` was sent or always require matching `authCode.redirectUri`).
  7. Verify PKCE `S256`: `authCode.codeChallengeMethod === 'S256'` and `base64url(sha256(code_verifier)) === authCode.codeChallenge`; if mismatch, `400 { error: 'invalid_grant', error_description: 'Invalid code_verifier' }`.
  8. Verify `user` is active (`!isUserDisabled(user)`) and active `oauthGrants` row exists (`revokedAt IS NULL`).
  9. Mint `accessTokenJti`, signed JWT `access_token` (`expires_in: 3600`), and random `refresh_token` (`refreshExpiresAt = now + 30d`), insert into `oauthTokens`, touch `oauthGrants.lastUsedAt = now`.
  10. Return `200`:
      ```json
      {
        "access_token": "<jwt>",
        "token_type": "Bearer",
        "expires_in": 3600,
        "refresh_token": "<opaque_token>",
        "scope": "read write"
      }
      ```
- **Branch B: `grant_type === 'refresh_token'`**:
  1. Require `refresh_token` (else `400 { error: 'invalid_request' }`).
  2. Look up `oauthTokens` by `refreshTokenHash = sha256Hex(refresh_token)` and `workspaceId`; if missing -> `400 { error: 'invalid_grant' }`.
  3. **Per-Grant Serialization (`FOR UPDATE`)**: Open a DB transaction (`OpenOAuthRepo.withGrantLock`) locking the parent `oauthGrants` row (`SELECT ... FROM oauth_grants WHERE id = $1 AND workspace_id = $2 FOR UPDATE`) and re-read `tokenRow` inside the transaction so concurrent multi-process refreshes on the same grant execute serially.
  4. **Refresh Token Reuse Detection & 30s Multi-Process Rotation Grace Window (`REFRESH_ROTATION_GRACE_MS = 30_000`)**:
     - When `tokenRow.revokedAt !== null`:
       - Check whether `grant` is active (`!grant.revokedAt && grant.clientId === client.id`), `0 <= now - tokenRow.revokedAt <= 30_000`, **and** an active sibling token exists on `grant.id` with `revokedAt IS NULL` and `createdAt >= tokenRow.revokedAt` (proving `tokenRow` was rotated rather than explicitly revoked via `/api/oauth/revoke` or grant revocation).
       - If all conditions hold (**concurrent rotation grace hit**): do **not** call `revokeGrantAndTokens`, do **not** overwrite `tokenRow.revokedAt` (so the 30s grace window strictly expires 30s after the initial rotation), and do **not** revoke the sibling token minted moments earlier; proceed to normal validation and mint a fresh `oauthTokens` row for the concurrent process.
       - Otherwise (reused **after** `30s`, or explicitly revoked via `/api/oauth/revoke` with no active post-rotation sibling, or grant inactive/revoked): commit `revokeGrantAndTokens` (`oauthGrants.revokedAt = now` and all `oauthTokens` for `grantId`) and return `400 { error: 'invalid_grant', error_description: 'Refresh token revoked' }`.
  5. Check `tokenRow.refreshExpiresAt && new Date(tokenRow.refreshExpiresAt) > now`.
  6. Verify `grant` (`id = tokenRow.grantId`, `revokedAt IS NULL`, `clientId === client.id`) and enforce **30-day inactivity check** (`now - (grant.lastUsedAt ?? grant.createdAt) <= 30d`; if exceeded, commit `revokeGrantAndTokens` and return `400 { error: 'invalid_grant', error_description: 'Grant expired due to inactivity' }`).
  7. Verify `user` and `workspace` are active (`!isUserDisabled(user)`).
  8. If optional `scope` parameter is provided: requested scopes must be a non-empty subset of `grant.scopes` (else `400 { error: 'invalid_scope' }`); default to `tokenRow.scopes`.
  9. **Rotate / Mint**: Inside the same transaction, for an unrotated token (`tokenRow.revokedAt === null`) atomically set `revokedAt = now` on the old `oauthTokens` row, insert a new `oauthTokens` row (`createdAt = now`) with a fresh `accessTokenJti` and fresh `refresh_token`, and update `oauthGrants.lastUsedAt = now` (or for a verified `<30s` concurrent rotation grace hit, insert the new `oauthTokens` row and touch `oauthGrants.lastUsedAt = now` without mutating the already-rotated row's `revokedAt`), returning `200` with the new `access_token` and `refresh_token`.
- **Any other `grant_type`**: return `400 { error: 'unsupported_grant_type' }`.

#### 4. `POST /api/oauth/revoke` — Token Revocation (RFC 7009)
- Accepts `application/x-www-form-urlencoded` or `application/json`: `{ token: string; token_type_hint?: 'access_token' | 'refresh_token'; client_id?: string; client_secret?: string }`.
- Per RFC 7009 §2.2, invalid/unknown tokens still return **`200 OK`** (`{}`).
- If `token` decodes/verifies as `JwtOAuthPayload` (`jti`), set `revokedAt = now` on matching `oauthTokens` (`accessTokenJti = payload.jti`, `workspaceId`). Otherwise compute `sha256Hex(token)` and set `revokedAt = now` on matching `oauthTokens` (`refreshTokenHash = hash`, `workspaceId`).

### 5.4 SPA Consent & Authorized Apps Endpoints (`OpenOAuthConsentController`)
- Controller: `@Controller('oauth')` (resolves to `/api/oauth`), `@UseGuards(JwtAuthGuard)`, `@RequireSessionAuth()`.
- Uses standard NestJS responses wrapped by `TransformHttpResponseInterceptor` into `{ data, success: true, status: 200 }`.

1. **`POST /api/oauth/authorize-info`**:
   - **Body**: `{ response_type?: string; client_id: string; redirect_uri: string; state?: string; code_challenge?: string; code_challenge_method?: string; scope?: string; resource?: string }`.
   - **Validation**:
     - `client_id` exists in `oauthClients` (`workspaceId = workspace.id`, `deletedAt IS NULL`).
     - `redirect_uri` exact-matches an entry in `client.redirectUris`.
     - `response_type` (if provided) === `'code'`.
     - `code_challenge` is non-empty and `code_challenge_method === 'S256'`.
     - Parse `scope` (default `['read', 'write']` if empty/omitted; reject unknown scopes outside `['read', 'write']`).
     - On validation failure, throw `BadRequestException({ message: reason, error: 'invalid_request', error_description: reason })` so `oauth-consent.tsx` displays `error_description` / `message`.
   - **Response `data`**:
     ```ts
     {
       clientName: client.name,
       redirectUri: dto.redirect_uri,
       scopes, // e.g. ['read', 'write']
       clientCreatedAt: new Date(client.createdAt).toISOString(),
       verified: !client.isDynamic,
     }
     ```

2. **`POST /api/oauth/authorize`**:
   - Throttler: `@UseGuards(JwtAuthGuard, ThrottlerGuard)`, `@SkipThrottle({ ...ALL_NAMED_THROTTLERS_SKIPPED, [OAUTH_AUTHORIZE_THROTTLER]: false })`.
   - **Body**: `{ response_type?: string; client_id: string; redirect_uri: string; state?: string; code_challenge?: string; code_challenge_method?: string; scope?: string; resource?: string; approved: boolean; approvedScopes?: string[] }`.
   - **Security Check**: Always validate `client_id` and exact `redirect_uri` membership in `client.redirectUris` **before** building any `redirectUrl` (prevents open redirect).
   - **If `approved === false`**:
     - Construct `url = new URL(dto.redirect_uri)`, set `error=access_denied`, `error_description=The user denied the request`, and `state` (if provided). Return `{ redirectUrl: url.toString() }`.
   - **If `approved === true`**:
     - Require `code_challenge` and `code_challenge_method === 'S256'`.
     - Determine `grantedScopes`: filter `dto.approvedScopes ?? parseScopes(dto.scope)` to valid `McpScope` values (`'read' | 'write'`), deduplicated. Must have `grantedScopes.length >= 1` (else throw `BadRequestException('At least one scope must be approved')`).
     - **Upsert `oauthGrants`** on conflict `(userId, clientId)` updating `{ scopes: JSON.stringify(grantedScopes), revokedAt: null, updatedAt: now, lastUsedAt: now }` so re-authorizing a previously authorized/revoked client never violates `oauth_grants_user_client_unique`.
     - Generate raw authorization code (`crypto.randomBytes(32).toString('base64url')`), insert `oauthAuthorizationCodes` with `codeHash = sha256Hex(code)`, `expiresAt = addMinutes(now, 10)`.
     - Log `AuditEvent.OAUTH_GRANT_CREATED` (`AuditResource.OAUTH_GRANT`).
     - Construct `url = new URL(dto.redirect_uri)`, set `code` and `state` (if provided). Return `{ redirectUrl: url.toString() }`.

3. **`POST /api/oauth/grants`**:
   - **Body**: `{}`.
   - Query active grants for `(user.id, workspace.id)` where `oauthGrants.revokedAt IS NULL` AND `(COALESCE(oauthGrants.lastUsedAt, oauthGrants.createdAt) > now - 30 days)`, joined with `oauthClients` (`deletedAt IS NULL`), ordered by `createdAt DESC`.
   - **Response `data`** (direct array `IOAuthGrant[]`, **not** cursor-paginated):
     ```ts
     Array<{
       id: string;
       clientName: string;
       redirectUris: string[];
       scopes: McpScope[];
       createdAt: string; // ISO string
       lastUsedAt: string | null; // ISO string or null
     }>
     ```

4. **`POST /api/oauth/grants/revoke`**:
   - **Body**: `{ grantId: string }` (`@IsUUID()`).
   - Verify `grant` exists with `id = grantId`, `userId = user.id`, `workspaceId = workspace.id`, `revokedAt IS NULL` (else `NotFoundException('Grant not found')`).
   - In a transaction: set `revokedAt = now, updatedAt = now` on `oauthGrants` and `revokedAt = now` on all non-revoked `oauthTokens` for `grantId`.
   - Log `AuditEvent.OAUTH_GRANT_REVOKED` (`AuditResource.OAUTH_GRANT`).
   - Return `{ success: true }`.

### 5.5 Password Reset Event Listener & Runtime Validation
- **`OpenOAuthPasswordResetListener`**:
  - `@OnEvent(EventName.USER_PASSWORD_RESET)` handler accepting `{ userId: string; workspaceId: string }`.
  - Revokes all active `oauthGrants` (`revokedAt = now`) and `oauthTokens` (`revokedAt = now`) belonging to `(userId, workspaceId)`.
- **`IOpenOAuthValidator.validateOAuthToken(payload: JwtOAuthPayload, context?: OAuthValidateContext)`**:
  1. Verify `payload.type === JwtType.OAUTH_ACCESS`, `payload.jti`, `payload.grantId`, `payload.sub`, `payload.workspaceId`.
  2. If `context?.workspaceId && context.workspaceId !== payload.workspaceId`, throw `UnauthorizedException('Workspace does not match')`.
  3. Look up `oauthTokens` where `workspaceId = payload.workspaceId` and `accessTokenJti = payload.jti`. Verify `tokenRow && !tokenRow.revokedAt && new Date(tokenRow.accessExpiresAt) > now`.
  4. Look up `oauthGrants` where `id = payload.grantId`, `workspaceId = payload.workspaceId`, `userId = payload.sub`. Verify `grant && !grant.revokedAt`.
  5. **30-Day Inactivity Check**: Let `lastActive = new Date(grant.lastUsedAt ?? grant.createdAt)`. If `Date.now() - lastActive.getTime() > 30 * 24 * 60 * 60 * 1000`, mark `grant.revokedAt = now` & `tokenRow.revokedAt = now` and throw `UnauthorizedException('OAuth grant expired due to inactivity')`.
  6. Fetch `workspace` and `user`; verify `workspace && user && !isUserDisabled(user)`.
  7. Update `oauthGrants.lastUsedAt = now` (throttled or direct update).
  8. Parse `scopes` from `tokenRow.scopes` (intersected with `grant.scopes`, typed as `McpScope[]`).
  9. Return `{ user, workspace, oauth: { grantId: grant.id, clientId: grant.clientId, scopes } }`.

---

## 6. Sub-Module 3 Specification: `/mcp` Streamable HTTP & 20 Tools (`mcp/`)

### 6.1 Endpoint & Transport Contract (`OpenMcpController` & `OpenMcpAuthService`)
- **Controller**: `@Controller('mcp')` (mounted at root `/mcp` via `main.ts` prefix exclusion), `@Public()`, `@SkipTransform()`.
- **Routes**:
  - `@Post()` -> `handlePost(@Req() req: FastifyRequest, @Res() reply: FastifyReply)`
  - `@Get()` -> `handleGet(@Req() req: FastifyRequest, @Res() reply: FastifyReply)`
  - `@Delete()` -> `handleDelete(@Req() req: FastifyRequest, @Res() reply: FastifyReply)`

#### Authentication & Workspace Policy Gate (`OpenMcpAuthService`)
Executed on **every** `POST /mcp`, `GET /mcp`, and `DELETE /mcp` request in this exact order:

1. **Workspace Resolution**:
   - Load workspace from `req.raw.workspaceId` via `workspaceRepo.findById(req.raw.workspaceId)` (fresh DB lookup so admin toggles take effect immediately). If missing, return `404` JSON `{ error: 'not_found', error_description: 'Workspace not found' }`.
2. **Master MCP Switch (`mcpEnabled`)**:
   - Check `Boolean((workspace.settings as any)?.ai?.mcp) === true` AND `licenseCheckService.hasFeature(workspace.licenseKey, Feature.MCP, workspace.plan)`.
   - If disabled: return **`403 Forbidden`** JSON `{ error: 'mcp_disabled', error_description: 'MCP server is disabled for this workspace' }`.
3. **Bearer-Only Extraction (NEVER Cookie Auth!)**:
   - Inspect **only** `req.headers.authorization` (`/^Bearer\s+(.+)$/i`). Ignore `req.cookies?.authToken` completely!
   - Build `resourceMetadataUrl = "${domainService.getWorkspaceUrl(workspace)}/.well-known/oauth-protected-resource/mcp"`.
   - If `Authorization: Bearer <token>` is missing or empty:
     - Return **`401 Unauthorized`** with header:
       `WWW-Authenticate: Bearer resource_metadata="<resourceMetadataUrl>"`
       and body `{ error: 'unauthorized', error_description: 'Bearer token required' }`.
4. **JWT Verification & Dual-Auth Dispatch**:
   - Verify JWT signature & `exp` against `environmentService.getAppSecret()`. On failure/expiry, return **`401 Unauthorized`** with:
     `WWW-Authenticate: Bearer error="invalid_token", error_description="Invalid or expired token", resource_metadata="<resourceMetadataUrl>"`
     and body `{ error: 'invalid_token', error_description: 'Invalid or expired token' }`.
   - Verify `payload.workspaceId === workspace.id`.
   - **Reject Interactive Session Tokens**: If `payload.type === JwtType.ACCESS` (or anything other than `JwtType.API_KEY` or `JwtType.OAUTH_ACCESS`), reject with **`401 Unauthorized`** + `WWW-Authenticate` (`invalid_token`).
   - **If `payload.type === JwtType.API_KEY`**:
     - Check `enforceMcpOauth = Boolean((workspace.settings as any)?.ai?.enforceMcpOauth)`.
     - If `enforceMcpOauth === true`: reject with **`401 Unauthorized`** + `WWW-Authenticate: Bearer error="invalid_token", error_description="OAuth authentication is enforced for MCP in this workspace", resource_metadata="<resourceMetadataUrl>"` and matching JSON body.
     - Otherwise validate via `@Inject(OPEN_API_KEY_VALIDATOR) apiKeyValidator.validateApiKey(payload)` (catching `UnauthorizedException` -> `401` + `WWW-Authenticate` `invalid_token`).
     - Construct `McpAuthContext` with `authType: JwtType.API_KEY`, `scopes: ['read', 'write']`, `apiKeyId`.
   - **If `payload.type === JwtType.OAUTH_ACCESS`**:
     - Validate via `@Inject(OPEN_OAUTH_VALIDATOR) oauthValidator.validateOAuthToken(payload, { workspaceId: workspace.id, host: req.headers.host })` (catching `UnauthorizedException` -> `401` + `WWW-Authenticate` `invalid_token`).
     - Verify `scopes` contains `'read'` or `'write'`. If empty, return **`403 Forbidden`** with:
       `WWW-Authenticate: Bearer error="insufficient_scope", scope="read", resource_metadata="<resourceMetadataUrl>"`
       and JSON `{ error: 'insufficient_scope', error_description: 'At least read scope is required' }`.
     - Construct `McpAuthContext` with `authType: JwtType.OAUTH_ACCESS`, `scopes: result.oauth.scopes`, `grantId: result.oauth.grantId`, `clientId: result.oauth.clientId`.

#### Streamable HTTP Handling (`@modelcontextprotocol/server@2.3.1`)
- **`GET /mcp` and `DELETE /mcp`**:
  - After passing `OpenMcpAuthService`, return **`405 Method Not Allowed`** with headers `Allow: POST`, `Content-Type: application/json`, and body:
    `{"jsonrpc":"2.0","error":{"code":-32000,"message":"Method not allowed."},"id":null}`.
- **`POST /mcp`** (Dual-Era MCP `2026-07-28` + `2025-*` Stateless Serving):
  - Convert incoming Fastify request headers/URL into a Web Standard `Request` (`new Request(fullUrl, { method: 'POST', headers, body: JSON.stringify(req.body) })`) and build `authInfo`:
    ```ts
    const authInfo = {
      token: authContext.token,
      clientId: authContext.clientId ?? authContext.apiKeyId ?? authContext.user.id,
      scopes: authContext.scopes,
      expiresAt: authContext.expiresAt ?? Math.floor(Date.now() / 1000) + 3600,
    };
    ```
  - Classify the inbound request via `await isLegacyRequest(webRequest, req.body)`:
    - **Modern `2026-07-28` Era (`!legacy`)**: Serve via `createMcpHandler(() => openMcpServerFactory.createServer(authContext), { legacy: 'reject' })` (`handler.fetch(webRequest, { parsedBody: req.body, authInfo })`), answering `server/discover`, `tools/list`, `tools/call`, and modern notifications directly in a single stateless POST (`200 application/json` / `202`), then closing `handler` and `modernServer` in `finally`.
    - **Legacy `2025-11-25` / `2025-06-18` / `2025-03-26` / `2024-11-05` Era (`legacy`)**: Instantiate `server = openMcpServerFactory.createServer(authContext)` and `transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true })`, `await server.connect(transport)`, and call `transport.handleRequest(webRequest, { parsedBody: req.body, authInfo })` so legacy JSON-RPC `initialize`, `notifications/initialized` (`202` empty body), `tools/list`, and `tools/call` continue returning `application/json` (and `406` when required `Accept: application/json, text/event-stream` media types are omitted).
  - Copy status and headers from `webResponse` to Fastify `reply`, send `await webResponse.text()`, and close handler/transport + `McpServer` in `finally`.

### 6.2 Scope Enforcement & Error Handling Rules for Tools
1. **Read vs Write Scope Enforcement**:
   - Every tool metadata entry declares `requiredScope: 'read' | 'write'`:
     - `'read'` tools are satisfied when `authContext.scopes.includes('read') || authContext.scopes.includes('write')`.
     - `'write'` tools are satisfied **only** when `authContext.scopes.includes('write')`.
   - When `requiredScope === 'write'` and `!authContext.scopes.includes('write')`:
     - Do **not** execute the domain service. Immediately return MCP tool error result:
       ```json
       {
         "isError": true,
         "content": [
           {
             "type": "text",
             "text": "Error (insufficient_scope): Tool '<toolName>' requires the 'write' scope, but this connection is authorized in read-only mode."
           }
         ]
       }
       ```
2. **Domain Exception Mapping**:
   - Wrap every tool handler in a `try / catch` converting NestJS HTTP exceptions (`NotFoundException`, `ForbiddenException`, `BadRequestException`, `ConflictException`) into clean MCP tool error responses (`{ isError: true, content: [{ type: 'text', text: 'Error: <message>' }] }`) rather than crashing the JSON-RPC transport with `-32603` internal server errors.
3. **Tool Annotations**:
   - Read tools (`10`): `{ readOnlyHint: true, destructiveHint: false, openWorldHint: false }`
   - Write tools (`10`): `{ readOnlyHint: false, destructiveHint: false, openWorldHint: false }`

---

### 6.3 Complete 20-Tool Catalog & Domain Contracts

Helper conventions used across tools in `OpenMcpToolsService`:
- `baseUrl = domainService.getWorkspaceUrl(authContext.workspace)`
- Page URL builder: `${baseUrl}/s/${spaceSlug}/p/${slugify((page.title || 'untitled').substring(0, 70))}-${page.slugId}` (or `${baseUrl}/p/${page.slugId}` if `spaceSlug` unavailable).
- ProseMirror -> Markdown: `jsonToMarkdown(getProsemirrorContent(content))` (`src/collaboration/collaboration.util.ts` + `src/common/helpers/prosemirror/utils.ts`).
- Markdown -> ProseMirror JSON string (for comments): `JSON.stringify(htmlToJson(await markdownToHtml(markdown)))` (`@docmost/editor-ext` + `collaboration.util.ts`).

---

#### Tool 1: `search_pages`
- **Scope**: `'read'`
- **Description**: `Search for pages by keyword across accessible spaces or within a specific space.`
- **Zod Input Schema**:
  ```ts
  z.object({
    query: z.string().trim().min(1).max(200).describe('Search keywords'),
    spaceId: z.string().uuid().optional().describe('Optional space UUID to scope search'),
    titleOnly: z.boolean().optional().describe('Search page titles only'),
    limit: z.number().int().min(1).max(50).optional().default(20).describe('Maximum results (1-50)'),
  })
  ```
- **Permissions & Service Call**:
  - If `spaceId` is provided: verify space belongs to `workspace.id` (`spaceService.getSpaceInfo(spaceId, workspace.id)`), then `ability = await spaceAbility.createForUser(user, spaceId)` -> `if (ability.cannot(SpaceCaslAction.Read, SpaceCaslSubject.Page)) throw new ForbiddenException()`.
  - Call `searchService.searchPage({ query, spaceId, titleOnly, limit } as SearchDTO, { userId: user.id, workspaceId: workspace.id })`.
- **Markdown Output**:
  - Header `# Search Results for "<query>" (<N> found)` (or `No pages found matching "<query>".`).
  - For each item: `### <title || 'Untitled'>`, `- **Page ID**: \`<id>\` (Slug ID: \`<slugId>\`)`, `- **Space**: <space.name> (\`<space.id>\`)`, `- **URL**: <pageUrl>`, `- **Updated**: <ISO>`, and `- **Snippet**: <highlight with <b> tags converted to **bold**>`.

---

#### Tool 2: `get_page`
- **Scope**: `'read'`
- **Description**: `Get the full Markdown content and metadata of a specific page by ID or slugId.`
- **Zod Input Schema**:
  ```ts
  z.object({
    pageId: z.string().trim().min(1).describe('Page UUID or slugId'),
  })
  ```
- **Permissions & Service Call**:
  - `page = await pageRepo.findById(pageId, { includeSpace: true, includeContent: true, includeCreator: true, includeLastUpdatedBy: true })`.
  - Verify `page && !page.deletedAt && page.workspaceId === workspace.id` (else `NotFoundException('Page not found')`).
  - `const { canEdit } = await pageAccessService.validateCanViewWithPermissions(page, user)`.
  - Render body via `jsonToMarkdown(getProsemirrorContent(page.content))`.
- **Markdown Output**:
  ```markdown
  # <title || 'Untitled'>

  - **Page ID**: `<page.id>`
  - **Slug ID**: `<page.slugId>`
  - **Space**: <page.space.name> (`<page.spaceId>`)
  - **Parent Page ID**: `<page.parentPageId ?? 'none'>`
  - **URL**: <pageUrl>
  - **Can Edit**: <true|false>
  - **Updated At**: <ISO>

  ---

  <markdownBody>
  ```

---

#### Tool 3: `create_page`
- **Scope**: `'write'`
- **Description**: `Create a new page in a space with optional Markdown content and optional parent page.`
- **Zod Input Schema**:
  ```ts
  z.object({
    spaceId: z.string().uuid().describe('Target space UUID'),
    title: z.string().max(500).optional().describe('Page title'),
    content: z.string().optional().describe('Initial page content in Markdown format'),
    parentPageId: z.string().trim().min(1).optional().describe('Optional parent page UUID or slugId'),
    icon: z.string().max(100).optional().describe('Optional page emoji or icon'),
  })
  ```
- **Permissions & Service Call**:
  - Verify `space = await spaceService.getSpaceInfo(spaceId, workspace.id)` (`!space.deletedAt`).
  - If `parentPageId`:
    - `parentPage = await pageRepo.findById(parentPageId)`.
    - If `!parentPage || parentPage.deletedAt || parentPage.spaceId !== space.id`, throw `NotFoundException('Parent page not found')`.
    - `await pageAccessService.validateCanEdit(parentPage, user)`.
  - Else:
    - `ability = await spaceAbility.createForUser(user, space.id)`.
    - If `ability.cannot(SpaceCaslAction.Create, SpaceCaslSubject.Page)`, throw `ForbiddenException()`.
  - Call `pageService.create(user.id, workspace.id, { spaceId: space.id, title: title ?? 'Untitled', content, format: content !== undefined ? 'markdown' : undefined, parentPageId: parentPage?.id, icon })`.
  - Log `AuditEvent.PAGE_CREATED`.
- **Markdown Output**: Confirmation heading + `Page ID`, `Slug ID`, `Title`, `Space ID`, `Parent Page ID`, `URL`.

---

#### Tool 4: `update_page`
- **Scope**: `'write'`
- **Description**: `Update an existing page's title, icon, or Markdown content (replace, append, or prepend).`
- **Zod Input Schema**:
  ```ts
  z.object({
    pageId: z.string().trim().min(1).describe('Page UUID or slugId'),
    title: z.string().max(500).optional().describe('Updated page title'),
    content: z.string().optional().describe('Markdown content to apply'),
    operation: z.enum(['replace', 'append', 'prepend']).optional().default('replace').describe('Content update mode (default: replace)'),
    icon: z.string().max(100).optional().describe('Updated emoji or icon'),
  })
  ```
- **Permissions & Service Call**:
  - Require at least one of `title !== undefined`, `content !== undefined`, or `icon !== undefined` (else `BadRequestException('At least one of title, content, or icon must be provided')`).
  - `page = await pageRepo.findById(pageId)` -> verify `page && !page.deletedAt && page.workspaceId === workspace.id` (else `NotFoundException('Page not found')`).
  - `await pageAccessService.validateCanEdit(page, user)`.
  - Call `updated = await pageService.update(page, { pageId: page.id, ...(title !== undefined ? { title } : {}), ...(icon !== undefined ? { icon } : {}), ...(content !== undefined ? { content, operation: operation ?? 'replace', format: 'markdown' } : {}) } as UpdatePageDto, user)`.
- **Markdown Output**: Updated page metadata (`Page ID`, `Slug ID`, `Title`, `Space ID`, `Operation`, `Updated At`, `URL`).

---

#### Tool 5: `list_pages`
- **Scope**: `'read'`
- **Description**: `List recent pages in a space.`
- **Zod Input Schema**:
  ```ts
  z.object({
    spaceId: z.string().uuid().describe('Space UUID'),
    limit: z.number().int().min(1).max(100).optional().default(20).describe('Items per page (1-100)'),
    cursor: z.string().optional().describe('Pagination cursor for next page'),
  })
  ```
- **Permissions & Service Call**:
  - Verify `space = await spaceService.getSpaceInfo(spaceId, workspace.id)` (`!space.deletedAt`).
  - `ability = await spaceAbility.createForUser(user, space.id)` -> `if (ability.cannot(SpaceCaslAction.Read, SpaceCaslSubject.Page)) throw new ForbiddenException()`.
  - Call `pageService.getRecentSpacePages(space.id, user.id, { limit, cursor } as PaginationOptions)`.
- **Markdown Output**: Space header + list of pages (`Title`, `Page ID`, `Slug ID`, `Parent Page ID`, `Updated At`, `URL`) + pagination footer (`Has Next Page`, `Next Cursor`).

---

#### Tool 6: `list_child_pages`
- **Scope**: `'read'`
- **Description**: `List direct child pages of a specific parent page in sidebar order.`
- **Zod Input Schema**:
  ```ts
  z.object({
    parentPageId: z.string().trim().min(1).describe('Parent page UUID or slugId'),
    limit: z.number().int().min(1).max(100).optional().default(50).describe('Items per page (1-100)'),
    cursor: z.string().optional().describe('Pagination cursor for next page'),
  })
  ```
- **Permissions & Service Call**:
  - `parentPage = await pageRepo.findById(parentPageId)` -> verify `parentPage && !parentPage.deletedAt && parentPage.workspaceId === workspace.id` (else `NotFoundException('Parent page not found')`).
  - `await pageAccessService.validateCanView(parentPage, user)`.
  - `ability = await spaceAbility.createForUser(user, parentPage.spaceId)`.
  - `spaceCanEdit = ability.can(SpaceCaslAction.Edit, SpaceCaslSubject.Page)`.
  - Call `pageService.getSidebarPages(parentPage.spaceId, { limit, cursor } as PaginationOptions, parentPage.id, user.id, spaceCanEdit)`.
- **Markdown Output**: Parent page heading + ordered list of child pages (`Title`, `Page ID`, `Slug ID`, `Has Children`, `Updated At`) + pagination footer (`Has Next Page`, `Next Cursor`).

---

#### Tool 7: `duplicate_page`
- **Scope**: `'write'`
- **Description**: `Duplicate a page (and its accessible subpages) within the same space.`
- **Zod Input Schema**:
  ```ts
  z.object({
    pageId: z.string().trim().min(1).describe('Page UUID or slugId to duplicate'),
  })
  ```
- **Permissions & Service Call**:
  - `page = await pageRepo.findById(pageId)` -> verify `page && !page.deletedAt && page.workspaceId === workspace.id` (else `NotFoundException('Page not found')`).
  - `await pageAccessService.validateCanView(page, user)`.
  - `ability = await spaceAbility.createForUser(user, page.spaceId)` -> `if (ability.cannot(SpaceCaslAction.Edit, SpaceCaslSubject.Page)) throw new ForbiddenException()`.
  - Call `result = await pageService.duplicatePage(page, undefined, user)` + log `AuditEvent.PAGE_DUPLICATED`.
- **Markdown Output**: Duplicated page details (`New Page ID`, `Slug ID`, `Title`, `Space ID`, `Copied Subpages Count`, `URL`).

---

#### Tool 8: `copy_page_to_space`
- **Scope**: `'write'`
- **Description**: `Copy a page (and its accessible subpages) to a different space.`
- **Zod Input Schema**:
  ```ts
  z.object({
    pageId: z.string().trim().min(1).describe('Source page UUID or slugId'),
    targetSpaceId: z.string().uuid().describe('Destination space UUID'),
  })
  ```
- **Permissions & Service Call** (matching `PageController.duplicatePage`):
  - `page = await pageRepo.findById(pageId)` -> verify `page && !page.deletedAt && page.workspaceId === workspace.id` (else `NotFoundException('Page not found')`).
  - Verify `targetSpace = await spaceService.getSpaceInfo(targetSpaceId, workspace.id)` (`!targetSpace.deletedAt`).
  - `await pageAccessService.validateCanView(page, user)`.
  - Verify `spaceAbility` `can(SpaceCaslAction.Edit, SpaceCaslSubject.Page)` on **both** `page.spaceId` and `targetSpace.id` (else `ForbiddenException()`).
  - Call `result = await pageService.duplicatePage(page, targetSpace.id, user)` + log `AuditEvent.PAGE_DUPLICATED`.
- **Markdown Output**: Copied page details (`New Page ID`, `Slug ID`, `Title`, `Source Space ID`, `Target Space ID`, `Copied Subpages Count`, `URL`).

---

#### Tool 9: `move_page`
- **Scope**: `'write'`
- **Description**: `Move a page to a different position or parent page within its current space.`
- **Zod Input Schema**:
  ```ts
  z.object({
    pageId: z.string().trim().min(1).describe('Page UUID or slugId to move'),
    parentPageId: z.string().trim().min(1).nullable().optional().describe('Target parent page UUID/slugId, null to move to space root, or omit to keep current parent'),
    position: z.string().min(1).max(20).optional().describe("Placement: 'first', 'last' (default), or an explicit fractional-indexing key"),
    afterPageId: z.string().trim().min(1).optional().describe('Optional sibling page UUID/slugId to place this page immediately after'),
  })
  ```
- **Permissions & Position Computation**:
  - `movedPage = await pageRepo.findById(pageId)` -> verify `movedPage && !movedPage.deletedAt && movedPage.workspaceId === workspace.id` (else `NotFoundException('Page not found')`).
  - `ability = await spaceAbility.createForUser(user, movedPage.spaceId)` -> `if (ability.cannot(SpaceCaslAction.Edit, SpaceCaslSubject.Page)) throw new ForbiddenException()`.
  - `await pageAccessService.validateCanEdit(movedPage, user)`.
  - Resolve `effectiveParentId`:
    - If `parentPageId === undefined`: `movedPage.parentPageId`.
    - If `parentPageId === null`: `null`.
    - If `typeof parentPageId === 'string'`: fetch `targetParent = await pageRepo.findById(parentPageId)`, verify `targetParent && !targetParent.deletedAt && targetParent.spaceId === movedPage.spaceId` (else `NotFoundException('Target parent page not found')`), verify `targetParent.id !== movedPage.id`, and `await pageAccessService.validateCanEdit(targetParent, user)`. Use `targetParent.id`.
  - Resolve fractional `computedPosition`:
    - If `afterPageId` is provided: look up `afterSibling = await pageRepo.findById(afterPageId)`, verify same `spaceId` and `parentPageId === effectiveParentId`, query next sibling where `position collate "C" > afterSibling.position` (`id != movedPage.id`), and compute `generateJitteredKeyBetween(afterSibling.position, nextSibling?.position ?? null)`.
    - Else if `!position || position === 'last'`: call `pageService.nextPagePosition(movedPage.spaceId, effectiveParentId ?? undefined)`.
    - Else if `position === 'first'`: query first sibling in `(movedPage.spaceId, effectiveParentId)` (`orderBy('position', ob => ob.collate('C').asc()).limit(1)`) and compute `generateJitteredKeyBetween(null, firstSibling?.position ?? null)`.
    - Else: use `position` directly (validated by `pageService.movePage`).
  - Call `await pageService.movePage({ pageId: movedPage.id, position: computedPosition, parentPageId: effectiveParentId }, movedPage)`.
- **Markdown Output**: Confirmation with `Page ID`, `Title`, `Space ID`, `New Parent Page ID`, `Position`.

---

#### Tool 10: `move_page_to_space`
- **Scope**: `'write'`
- **Description**: `Move a page (and its accessible subpages) to a different space.`
- **Zod Input Schema**:
  ```ts
  z.object({
    pageId: z.string().trim().min(1).describe('Page UUID or slugId to move'),
    targetSpaceId: z.string().uuid().describe('Destination space UUID'),
  })
  ```
- **Permissions & Service Call** (matching `PageController.movePageToSpace`):
  - `movedPage = await pageRepo.findById(pageId)` -> verify `movedPage && !movedPage.deletedAt && movedPage.workspaceId === workspace.id` (else `NotFoundException('Page not found')`).
  - Verify `targetSpace = await spaceService.getSpaceInfo(targetSpaceId, workspace.id)` (`!targetSpace.deletedAt`).
  - If `movedPage.spaceId === targetSpace.id`, throw `BadRequestException('Page is already in this space')`.
  - Verify `spaceAbility` `can(SpaceCaslAction.Edit, SpaceCaslSubject.Page)` on **both** `movedPage.spaceId` and `targetSpace.id`.
  - `await pageAccessService.validateCanEdit(movedPage, user)`.
  - Call `const { childPageIds } = await pageService.movePageToSpace(movedPage, targetSpace.id, user.id)` + log `AuditEvent.PAGE_MOVED_TO_SPACE`.
- **Markdown Output**: Confirmation with `Page ID`, `Title`, `From Space ID`, `To Space ID`, `Moved Subpages Count`.

---

#### Tool 11: `get_space`
- **Scope**: `'read'`
- **Description**: `Get details and your membership role for a specific space by UUID or slug.`
- **Zod Input Schema**:
  ```ts
  z.object({
    spaceId: z.string().trim().min(1).describe('Space UUID or slug'),
  })
  ```
- **Permissions & Service Call**:
  - `space = await spaceService.getSpaceInfo(spaceId, workspace.id)` -> verify `space && !space.deletedAt` (else `NotFoundException('Space not found')`).
  - `ability = await spaceAbility.createForUser(user, space.id)` -> `if (ability.cannot(SpaceCaslAction.Read, SpaceCaslSubject.Settings)) throw new ForbiddenException()`.
  - Resolve user role via `spaceMemberRepo.getUserSpaceRoles(user.id, space.id)` + `findHighestUserSpaceRole`.
- **Markdown Output**: Space heading + `Space ID`, `Slug`, `Description`, `Visibility`, `Member Count`, `Your Role`, `URL` (`${baseUrl}/s/${space.slug}`).

---

#### Tool 12: `list_spaces`
- **Scope**: `'read'`
- **Description**: `List all spaces you have access to in the workspace.`
- **Zod Input Schema**:
  ```ts
  z.object({
    query: z.string().max(200).optional().describe('Optional filter by space name or description'),
    limit: z.number().int().min(1).max(100).optional().default(50).describe('Items per page (1-100)'),
    cursor: z.string().optional().describe('Pagination cursor'),
  })
  ```
- **Permissions & Service Call**:
  - Call `result = await spaceMemberService.getUserSpaces(user.id, { query, limit, cursor } as PaginationOptions)`.
  - Filter out any soft-deleted spaces (`!s.deletedAt`) and enrich each space with the user's highest role via `spaceMemberRepo.getUserRolesForSpaces(user.id, spaceIds)` + `findHighestUserSpaceRole`.
- **Markdown Output**: List of spaces (`Name`, `Space ID`, `Slug`, `Description`, `Role`, `Member Count`, `URL`) + pagination footer.

---

#### Tool 13: `create_space`
- **Scope**: `'write'`
- **Description**: `Create a new space in the workspace.`
- **Zod Input Schema**:
  ```ts
  z.object({
    name: z.string().trim().min(2).max(100).describe('Space name (2-100 characters)'),
    slug: z.string().trim().min(2).max(100).regex(/^[a-zA-Z0-9][a-zA-Z0-9_-]*$/).optional().describe('Optional unique URL slug (auto-generated from name if omitted)'),
    description: z.string().max(500).optional().describe('Optional space description'),
  })
  ```
- **Permissions & Service Call**:
  - `ability = workspaceAbility.createForUser(user, workspace)` -> `if (ability.cannot(WorkspaceCaslAction.Manage, WorkspaceCaslSubject.Space)) throw new ForbiddenException()`.
  - If `slug` is omitted: derive via `slugify(name, { lowercase: true })` sanitized to `/^[a-zA-Z0-9][a-zA-Z0-9_-]*$/` (fallback `'space-' + generateRandomSuffixNumbers(4)` if shorter than 2 chars; if `spaceRepo.slugExists(candidate, workspace.id)`, append `'-' + generateRandomSuffixNumbers(4)`).
  - Call `space = await spaceService.createSpace(user, workspace.id, { name, slug: resolvedSlug, description })`.
- **Markdown Output**: Created space metadata (`Space ID`, `Name`, `Slug`, `Description`, `URL`).

---

#### Tool 14: `update_space`
- **Scope**: `'write'`
- **Description**: `Update an existing space's name, description, or slug.`
- **Zod Input Schema**:
  ```ts
  z.object({
    spaceId: z.string().uuid().describe('Space UUID to update'),
    name: z.string().trim().min(2).max(100).optional().describe('Updated space name'),
    description: z.string().max(500).optional().describe('Updated space description'),
    slug: z.string().trim().min(2).max(100).regex(/^[a-zA-Z0-9][a-zA-Z0-9_-]*$/).optional().describe('Updated unique space slug'),
  })
  ```
- **Permissions & Service Call**:
  - Require at least one of `name !== undefined`, `description !== undefined`, or `slug !== undefined` (else `BadRequestException`).
  - Verify `space = await spaceService.getSpaceInfo(spaceId, workspace.id)` (`!space.deletedAt`).
  - `ability = await spaceAbility.createForUser(user, space.id)` -> `if (ability.cannot(SpaceCaslAction.Manage, SpaceCaslSubject.Settings)) throw new ForbiddenException()`.
  - Call `updated = await spaceService.updateSpace({ spaceId: space.id, name, description, slug } as UpdateSpaceDto, workspace.id)`.
- **Markdown Output**: Updated space metadata (`Space ID`, `Name`, `Slug`, `Description`, `Updated At`).

---

#### Tool 15: `get_comments`
- **Scope**: `'read'`
- **Description**: `Get comments on a page as Markdown.`
- **Zod Input Schema**:
  ```ts
  z.object({
    pageId: z.string().trim().min(1).describe('Page UUID or slugId'),
    limit: z.number().int().min(1).max(100).optional().default(50).describe('Items per page (1-100)'),
    cursor: z.string().optional().describe('Pagination cursor'),
  })
  ```
- **Permissions & Service Call**:
  - `page = await pageRepo.findById(pageId)` -> verify `page && !page.deletedAt && page.workspaceId === workspace.id` (else `NotFoundException('Page not found')`).
  - `await pageAccessService.validateCanView(page, user)`.
  - Call `result = await commentService.findByPageId(page.id, { limit, cursor } as PaginationOptions)`.
  - Convert each non-deleted comment's `content` via `jsonToMarkdown(getProsemirrorContent(comment.content))`.
- **Markdown Output**: Page comments list (`Comment ID`, `Author`, `Parent Comment ID`, `Selection`, `Resolved`, `Created At`, Markdown body) + pagination footer.

---

#### Tool 16: `create_comment`
- **Scope**: `'write'`
- **Description**: `Add a Markdown comment (or reply to a top-level comment) on a page.`
- **Zod Input Schema**:
  ```ts
  z.object({
    pageId: z.string().trim().min(1).describe('Page UUID or slugId'),
    content: z.string().trim().min(1).describe('Comment body in Markdown format'),
    parentCommentId: z.string().uuid().optional().describe('Optional top-level comment UUID to reply to'),
    selection: z.string().max(250).optional().describe('Optional quoted text selection'),
  })
  ```
- **Permissions & Service Call**:
  - `page = await pageRepo.findById(pageId)` -> verify `page && !page.deletedAt && page.workspaceId === workspace.id` (else `NotFoundException('Page not found')`).
  - `await pageAccessService.validateCanComment(page, user, workspace.id)`.
  - Convert Markdown `content` -> `html = await markdownToHtml(content)` -> `pmJson = htmlToJson(html)` -> `contentJson = JSON.stringify(pmJson)`.
  - Call `comment = await commentService.create({ page, workspaceId: workspace.id, user }, { pageId: page.id, content: contentJson, parentCommentId, selection, type: 'page' } as CreateCommentDto)` + log `AuditEvent.COMMENT_CREATED`.
- **Markdown Output**: Created comment details (`Comment ID`, `Page ID`, `Parent Comment ID`, `Created At`, rendered Markdown).

---

#### Tool 17: `update_comment`
- **Scope**: `'write'`
- **Description**: `Update an existing comment that you authored.`
- **Zod Input Schema**:
  ```ts
  z.object({
    commentId: z.string().uuid().describe('Comment UUID to update'),
    content: z.string().trim().min(1).describe('Updated comment body in Markdown format'),
  })
  ```
- **Permissions & Service Call**:
  - `comment = await commentRepo.findById(commentId, { includeCreator: true, includeResolvedBy: true })` -> verify `comment && !comment.deletedAt` (else `NotFoundException('Comment not found')`).
  - `page = await pageRepo.findById(comment.pageId)` -> verify `page && !page.deletedAt && page.workspaceId === workspace.id` (else `NotFoundException('Page not found')`).
  - `await pageAccessService.validateCanComment(page, user, workspace.id)`.
  - Convert Markdown `content` -> `markdownToHtml` -> `htmlToJson` -> `JSON.stringify(pmJson)`.
  - Call `updated = await commentService.update(comment, { commentId, content: contentJson }, user)` (which also enforces `comment.creatorId === user.id`) + log `AuditEvent.COMMENT_UPDATED`.
- **Markdown Output**: Updated comment details (`Comment ID`, `Page ID`, `Edited At`, rendered Markdown).

---

#### Tool 18: `search_attachments`
- **Scope**: `'read'`
- **Description**: `Search for file attachments by filename or extracted text content across accessible pages.`
- **Zod Input Schema**:
  ```ts
  z.object({
    query: z.string().trim().min(1).max(200).describe('Filename or full-text search query'),
    spaceId: z.string().uuid().optional().describe('Optional space UUID to scope search'),
    limit: z.number().int().min(1).max(50).optional().default(20).describe('Maximum results (1-50)'),
  })
  ```
- **Permissions & Query Contract**:
  - If `spaceId` is provided:
    - Verify `space = await spaceService.getSpaceInfo(spaceId, workspace.id)` (`!space.deletedAt`).
    - `ability = await spaceAbility.createForUser(user, space.id)` -> `if (ability.cannot(SpaceCaslAction.Read, SpaceCaslSubject.Page)) throw new ForbiddenException()`.
    - Scope to `allowedSpaceIds = [space.id]`.
  - Else:
    - `allowedSpaceIds = await spaceMemberRepo.getUserSpaceIds(user.id)`.
    - If `allowedSpaceIds.length === 0`, return empty results immediately.
  - Query `attachments` inner-joined with `pages` (`pages.id = attachments.pageId`) and `spaces` (`spaces.id = attachments.spaceId`):
    - `attachments.workspaceId = workspace.id`
    - `attachments.type = AttachmentType.File` (`'file'`)
    - `attachments.deletedAt IS NULL`, `pages.deletedAt IS NULL`, `spaces.deletedAt IS NULL`
    - `attachments.spaceId IN allowedSpaceIds`
    - Match condition: `(f_unaccent(attachments.file_name) ILIKE f_unaccent('%' || escapedLikeQuery || '%'))` OR `(tsQueryString.length > 0 AND attachments.tsv @@ to_tsquery('english', f_unaccent(tsQueryString)))`
    - Order by `attachments.updatedAt DESC`, fetch up to `limit * 2` candidates.
  - **Page-Level Permission Filter**:
    - Extract unique `pageIds` from candidates, call `accessibleIds = await pagePermissionRepo.filterAccessiblePageIds({ pageIds, userId: user.id, spaceId })`, filter candidates to `accessibleSet.has(row.pageId)`, and slice to `limit`.
- **Markdown Output**: Matching attachments (`File Name`, `Attachment ID`, `MIME Type`, `Size (bytes)`, `Download URL` `${baseUrl}/api/files/${id}/${encodeURIComponent(fileName)}`, `Page`: `<pageTitle> (<pageId>)`, `Space`: `<spaceName> (<spaceId>)`).

---

#### Tool 19: `list_workspace_members`
- **Scope**: `'read'`
- **Description**: `List members of the workspace.`
- **Zod Input Schema**:
  ```ts
  z.object({
    query: z.string().max(200).optional().describe('Optional filter by member name or email'),
    limit: z.number().int().min(1).max(100).optional().default(50).describe('Items per page (1-100)'),
    cursor: z.string().optional().describe('Pagination cursor'),
  })
  ```
- **Permissions & Service Call**:
  - `ability = workspaceAbility.createForUser(user, workspace)` -> `if (ability.cannot(WorkspaceCaslAction.Read, WorkspaceCaslSubject.Member)) throw new ForbiddenException()`.
  - Call `result = await workspaceService.getWorkspaceUsers(workspace.id, { query, limit, cursor } as PaginationOptions)`.
- **Markdown Output**: Sanitized member entries (`Name`, `Email`, `User ID`, `Role`, `Status`: `active` vs `deactivated`) + pagination footer. Never expose sensitive user fields.

---

#### Tool 20: `get_current_user`
- **Scope**: `'read'`
- **Description**: `Get details of the currently authenticated user, workspace, and MCP authorization scopes.`
- **Zod Input Schema**:
  ```ts
  z.object({})
  ```
- **Service Call**:
  - Uses `authContext.user`, `authContext.workspace`, `authContext.authType`, `authContext.scopes`, and `domainService.getWorkspaceUrl(authContext.workspace)`.
- **Markdown Output**:
  - Authenticated User (`User ID`, `Name`, `Email`, `Role`, `Locale`, `Timezone`), Workspace (`Workspace ID`, `Name`, `URL`), and Connection (`Auth Type`, `Scopes`).
