---
type: ADR
title: "ADR-0001: Clean-Room Open MCP Server, OAuth 2.1, and Personal API Keys Architecture"
description: Architectural decisions for implementing a self-hosted AGPL-3.0 Model Context Protocol (MCP) server, OAuth 2.1 provider, and Personal API Keys in open-docmost without touching proprietary EE modules.
tags:
  - mcp
  - oauth2
  - api-keys
  - architecture
  - clean-room
  - agpl-3.0
---

# ADR-0001: Clean-Room Open MCP Server, OAuth 2.1, and Personal API Keys Architecture

- **Status**: Accepted
- **Issue**: `#15`
- **Target Baseline**: `open-docmost` `v1.1.0` (upstream `v0.97.0` schema & UI parity; extended in `v1.4.0` by [ADR-0003](../v1-4-0/adr-0003-open-mcp-base-integration.md) with 15 non-destructive Open Base tools)
- **Related Documents**:
  - [Open MCP Specification](./spec-open-mcp.md)
  - [ADR-0003: Clean-Room Open MCP Integration for Open Base](../v1-4-0/adr-0003-open-mcp-base-integration.md)
  - [Open MCP Base Integration Specification](../v1-4-0/spec-open-mcp-base.md)

---

## 1. Context and Problem Statement

Upstream Docmost (`v0.97.0`) restricts its Model Context Protocol (MCP) server, OAuth 2.1 authorization server, and Personal API Keys backend to proprietary Enterprise Edition (`ee/`) modules governed by the Docmost Enterprise License.

However, the open-source AGPL-3.0 core repository already ships:
1. **Database Migrations & Kysely Types**:
   - `api_keys` (`20250912T101500-api-keys.ts`)
   - `oauth_clients`, `oauth_authorization_codes`, `oauth_grants`, `oauth_tokens` (`20260825T022612-oauth.ts`)
2. **Pre-Wired Routing, Guards & Tokens**:
   - Global `/api` prefix exclusions in `apps/server/src/main.ts` for `'mcp'`, `'.well-known/oauth-authorization-server'`, `'.well-known/oauth-protected-resource'`, and `'.well-known/oauth-protected-resource/mcp'`.
   - `TokenService.generateApiToken`, `JwtApiKeyPayload`, `JwtOAuthPayload`, `@RequireSessionAuth()`, and `@OAuthScope('read' | 'write')` across core REST controllers.
   - Named Redis throttlers (`oauth-register`, `oauth-token`, `oauth-authorize`) and `EventName.USER_PASSWORD_RESET`.
3. **Installed Open-Source Dependencies**:
   - `@modelcontextprotocol/server@2.3.1` (Apache-2.0) and `zod@4.6.7`.
4. **Frontend Settings & Consent SPA Views**:
   - Workspace MCP settings (`/settings/ai/mcp`), Personal & Workspace API Keys (`/settings/account/api-keys`, `/settings/api-keys`), OAuth Consent (`/oauth/consent`), and Authorized Apps (`/settings/account/api-keys/authorized-apps`).

`open-docmost` requires a **100% clean-room, GNU AGPL-3.0-licensed** backend implementation that unlocks MCP, OAuth 2.1, and Personal API Keys for self-hosted deployments while preserving strict license isolation and minimal upstream merge footprint.

---

## 2. Decision Drivers

1. **Strict Clean-Room License Compliance**: Never view, copy from, or modify any file under `apps/client/src/ee/*`, `apps/server/src/ee/*`, or `packages/ee/*`. Follow the `open-sso` precedent (`apps/server/src/open-sso/`).
2. **Zero-Friction Upstream Sync**: Keep touches to upstream core files minimal (`AppModule`, `LicenseCheckService`, `JwtStrategy`).
3. **Full Protocol & UI Compatibility**: Conform simultaneously to public IETF/MCP standards (MCP Streamable HTTP, RFC 9728, RFC 8414, RFC 7591, RFC 7636, RFC 7009, OAuth 2.1) and existing SPA API contracts.
4. **Defense-in-Depth Security**: Enforce Bearer-only authentication on `/mcp` (rejecting browser cookies to prevent CSRF), workspace/space/page CASL & `PageAccessService` permissions, PKCE `S256`, refresh token rotation, and omission of destructive delete tools.
5. **Parallelizable Modular Boundaries**: Partition the module into orthogonal sub-modules (`api-key/`, `oauth/`, `mcp/`) sharing a single frozen TypeScript contract file (`open-mcp.interfaces.ts`).

---

## 3. Architectural Decisions

### Decision 1: Standalone `apps/server/src/open-mcp/` Module Hierarchy

All new backend code resides in `apps/server/src/open-mcp/` under GNU AGPL-3.0, decomposed into three isolated sub-modules aggregated by `OpenMcpModule`:

- **`api-key/` (`OpenApiKeyModule`)**: Personal & admin API key CRUD endpoints (`/api/api-keys/*`) and JWT API key validation (`OPEN_API_KEY_VALIDATOR`).
- **`oauth/` (`OpenOAuthModule`)**: RFC 9728/8414 metadata discovery (`/.well-known/*`), RFC 7591 Dynamic Client Registration, OAuth 2.1 authorization code + PKCE `S256` flow, refresh token rotation, RFC 7009 revocation, SPA consent/grants endpoints (`/api/oauth/*`), 30-day inactivity expiration, password-reset grant revocation, and JWT OAuth access token validation (`OPEN_OAUTH_VALIDATOR`).
- **`mcp/` (`OpenMcpServerModule`)**: Root `/mcp` Streamable HTTP endpoint (`POST`, `GET`, `DELETE`) and the 20 domain tools backed by Docmost core services.

Core upstream integration touches only three existing files:
1. `apps/server/src/app.module.ts` — imports `OpenMcpModule`.
2. `apps/server/src/integrations/environment/license-check.service.ts` — enables `'mcp'`, `'mcp:controls'`, `'api:keys'`, `'oauth'`, and `'security:settings'` in `baseFeatures` / `hasFeature()`.
3. `apps/server/src/core/auth/strategies/jwt.strategy.ts` — resolves `OPEN_API_KEY_VALIDATOR` and `OPEN_OAUTH_VALIDATOR` via `ModuleRef` when `ee/` modules are absent, automatically enabling Bearer API keys and OAuth tokens on both `/mcp` and REST `/api/*`.

### Decision 2: Stateless Per-Request Streamable HTTP via `@modelcontextprotocol/server` v2

`/mcp` uses `@modelcontextprotocol/server@2.3.1` (`McpServer` + `WebStandardStreamableHTTPServerTransport`) in **stateless per-request JSON-response mode**:
- `sessionIdGenerator: undefined` and `enableJsonResponse: true`.
- Each `POST /mcp` request authenticates the caller from `Authorization: Bearer <token>`, instantiates a request-scoped `McpServer` bound to `McpAuthContext`, processes the JSON-RPC message via `transport.handleRequest(webRequest, { parsedBody: req.body, authInfo })`, writes the status/headers/body to Fastify, and closes the server/transport in a `finally` block.
- `GET /mcp` and `DELETE /mcp` validate authentication & workspace MCP enablement first, then return `405 Method Not Allowed` (`Allow: POST`) with a JSON-RPC `-32000` error body per the MCP Streamable HTTP stateless server specification.
- **Rationale**: Stateless per-request handling eliminates sticky in-memory session affinity across multi-worker or horizontal deployments, prevents idle SSE keep-alive timer leaks, and guarantees every request re-verifies token revocation, user active status, and `mcpEnabled` / `enforceMcpOauth` workspace policies in real time.

### Decision 3: Dual Authentication with Strict Bearer Isolation & RFC 9728 Discovery

1. **No Cookie Authentication on `/mcp`**: Even when a browser sends `Cookie: authToken=...`, `/mcp` reads **exclusively** `Authorization: Bearer <token>`. Accepting ambient session cookies on `/mcp` would expose workspaces to cross-origin/CSRF tool invocation.
2. **Primary Mode — OAuth 2.1 + PKCE (`S256`) + DCR**:
   - Unauthenticated requests or invalid tokens on `/mcp` receive HTTP `401 Unauthorized` with `WWW-Authenticate: Bearer resource_metadata="<baseUrl>/.well-known/oauth-protected-resource/mcp"` (RFC 9728), enabling MCP clients (Claude Code, Claude Desktop, claude.ai, Cursor, Windsurf, ChatGPT) to automatically discover `/.well-known/oauth-authorization-server`, dynamically register via `POST /api/oauth/register`, and launch the browser consent UI at `/oauth/consent`.
   - Two scopes are supported: `read` and `write`. Unchecking `Write` on the consent screen issues a read-only grant (`['read']`).
3. **Fallback Mode — Personal API Keys (`JwtType.API_KEY`)**:
   - Permitted on `/mcp` only when workspace setting `settings.ai.enforceMcpOauth` is `false` (default).
   - When `enforceMcpOauth === true`, `/mcp` rejects `JwtType.API_KEY` tokens with HTTP `401 Unauthorized` and an RFC 9728 `WWW-Authenticate` Bearer challenge so clients transition to OAuth 2.1.

### Decision 4: Exact 20-Tool `v0.97.0` Surface & Non-Destructive Safety Policy

- We expose the **exact 20 tools** matching the `v0.97.0` admin UI (`mcp-settings.tsx`):
  - **10 Read tools** (`readOnlyHint: true`): `search_pages`, `get_page`, `list_pages`, `list_child_pages`, `get_space`, `list_spaces`, `get_comments`, `search_attachments`, `list_workspace_members`, `get_current_user`.
  - **10 Write tools** (`readOnlyHint: false, destructiveHint: false`): `create_page`, `update_page`, `duplicate_page`, `copy_page_to_space`, `move_page`, `move_page_to_space`, `create_space`, `update_space`, `create_comment`, `update_comment`.
- **No Destructive Delete Tools**: `delete_page`, `delete_space`, `delete_comment`, and `delete_attachment` are intentionally omitted so prompt injection or agent mistakes cannot permanently destroy workspace content.
- **Markdown Wire Format**: Page and comment bodies are accepted and returned as **Markdown**, converting to/from Docmost's internal Tiptap/ProseMirror JSON and Yjs `ydoc` state via core utilities (`PageService`, `markdownToHtml`, `htmlToJson`, `jsonToMarkdown`).
- **Read-Only Scope Enforcement**: When an OAuth token lacks the `'write'` scope, invoking any of the 10 Write tools returns an MCP tool error result (`isError: true`) with an explicit `insufficient_scope` message indicating the connection is in read-only mode, avoiding disruptive browser re-auth loops while strictly blocking mutations.

---

## 4. Architecture & Protocol Diagrams

### 4.1 Module Dependency Architecture

```mermaid
flowchart TD
  AppModule["AppModule"] --> OpenMcpModule["OpenMcpModule (src/open-mcp/)"]
  AppModule --> CoreModule["CoreModule"]

  OpenMcpModule --> ApiKeyMod["OpenApiKeyModule (api-key/)"]
  OpenMcpModule --> OAuthMod["OpenOAuthModule (oauth/)"]
  OpenMcpModule --> McpMod["OpenMcpServerModule (mcp/)"]

  Contracts["open-mcp.interfaces.ts (Frozen DI Tokens & Types)"]
  ApiKeyMod -.->|"provides OPEN_API_KEY_VALIDATOR"| Contracts
  OAuthMod -.->|"provides OPEN_OAUTH_VALIDATOR"| Contracts
  McpMod -->|"injects validators"| Contracts
  JwtStrategy["JwtStrategy (core/auth)"] -->|"ModuleRef fallback"| Contracts

  McpMod --> PageMod["PageService / PageAccessService"]
  McpMod --> SpaceMod["SpaceService / SpaceMemberService"]
  McpMod --> CommentMod["CommentService"]
  McpMod --> SearchMod["SearchService / Attachment FTS"]
  McpMod --> WorkspaceMod["WorkspaceService"]
  McpMod --> CaslMod["WorkspaceAbilityFactory / SpaceAbilityFactory"]
```

### 4.2 OAuth 2.1 + MCP Streamable HTTP Sequence

```mermaid
sequenceDiagram
  autonumber
  participant Client as MCP Client (Claude / Cursor)
  participant Browser as User Browser (Docmost SPA)
  participant MCP as OpenMcpController (/mcp)
  participant OAuth as OpenOAuthControllers (/.well-known & /api/oauth)
  participant Core as Core Domain Services

  Client->>MCP: POST /mcp (no Authorization header)
  MCP-->>Client: 401 Unauthorized + WWW-Authenticate: Bearer resource_metadata=".../.well-known/oauth-protected-resource/mcp"
  Client->>OAuth: GET /.well-known/oauth-protected-resource/mcp
  OAuth-->>Client: 200 { resource, authorization_servers, scopes_supported }
  Client->>OAuth: GET /.well-known/oauth-authorization-server
  OAuth-->>Client: 200 { issuer, authorization_endpoint, token_endpoint, registration_endpoint, ... }
  Client->>OAuth: POST /api/oauth/register (DCR)
  OAuth-->>Client: 201 { client_id, redirect_uris, grant_types, token_endpoint_auth_method }
  Client->>Browser: Open GET /api/oauth/authorize?client_id=...&code_challenge=...&code_challenge_method=S256
  Browser->>OAuth: GET /api/oauth/authorize?...
  OAuth-->>Browser: 302 Redirect -> /oauth/consent?...
  Browser->>OAuth: POST /api/oauth/authorize-info (Session Cookie)
  OAuth-->>Browser: 200 { data: { clientName, scopes, verified } }
  Browser->>OAuth: POST /api/oauth/authorize { approved: true, approvedScopes: ["read", "write"] }
  OAuth-->>Browser: 200 { data: { redirectUrl: "<redirect_uri>?code=...&state=..." } }
  Browser->>Client: Redirect with authorization code
  Client->>OAuth: POST /api/oauth/token (grant_type=authorization_code + code_verifier)
  OAuth-->>Client: 200 { access_token, refresh_token, token_type: "Bearer", expires_in, scope }
  Client->>MCP: POST /mcp (Authorization: Bearer <access_token>, tools/call)
  MCP->>Core: Execute domain service with user CASL & PageAccess checks
  Core-->>MCP: Domain entity / Markdown content
  MCP-->>Client: 200 application/json { jsonrpc: "2.0", id, result: { content: [{ type: "text", text }] } }
```

---

## 5. Consequences

### Positive
- **100% AGPL-3.0 Clean-Room**: Zero dependency on proprietary `ee/` code while unlocking existing frontend pages and REST `@OAuthScope` routes out of the box.
- **Horizontal Scalability**: Stateless `/mcp` transport requires no sticky sessions or Redis pub/sub state for MCP requests.
- **Zero File Contention for TDD**: Separating `api-key/`, `oauth/`, and `mcp/` behind `open-mcp.interfaces.ts` allows three independent `test-writer` -> `implementer` teams to work in parallel without merge conflicts.

### Trade-offs & Mitigations
- **No Server-Initiated SSE Push Notifications on `GET /mcp`**: Stateless mode returns `405 Method Not Allowed` on `GET /mcp`. Since Docmost MCP exposes pure request/response tools (no MCP resources or server-push subscriptions), all standard MCP Streamable HTTP clients operate seamlessly via `POST /mcp`.
- **Template Tools (`list_templates`, `get_template`) Deferred**: Upstream added template tools in `v0.98.0`, whereas `open-docmost` currently tracks `v0.97.0` where Templates is not enabled in `LicenseCheckService` and `mcp-settings.tsx` displays the 20-tool catalog. Template tools can be added in a future milestone alongside open-source Templates support.
