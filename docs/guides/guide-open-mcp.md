---
type: Guide
title: "Open MCP Server, OAuth 2.1, and Personal API Keys Operational Guide"
description: Step-by-step administrator and user guide for enabling the self-hosted Docmost MCP server, configuring OAuth 2.1 and API key policies, and connecting Claude Code, claude.ai, Cursor, and ChatGPT.
tags:
  - mcp
  - oauth2
  - api-keys
  - guide
  - operations
---

# Open MCP Server, OAuth 2.1, and Personal API Keys Operational Guide

This guide explains how workspace administrators and members configure and connect AI assistants to a self-hosted `open-docmost` instance using the built-in **Model Context Protocol (MCP)** Streamable HTTP server (`/mcp`), **OAuth 2.1 (PKCE + Dynamic Client Registration)**, and **Personal API Keys**.

- **Architecture Decision Record**: [ADR-0001: Clean-Room Open MCP Architecture](../v1-1-0/adr-0001-open-mcp-architecture.md) & [ADR-0003: Open MCP Integration for Open Base](../v1-4-0/adr-0003-open-mcp-base-integration.md)
- **Technical Specification**: [Open MCP Specification](../v1-1-0/spec-open-mcp.md) & [Open MCP Base Integration Specification](../v1-4-0/spec-open-mcp-base.md)

---

## 1. Architecture Overview

`open-docmost` exposes a stateless MCP Streamable HTTP endpoint at `<APP_URL>/mcp` backed by two authentication methods:

```mermaid
flowchart LR
  subgraph Clients["MCP Clients & Automation"]
    CC["Claude Code / claude.ai"]
    CU["Cursor / IDE Agents"]
    CG["ChatGPT Connectors"]
    CI["Headless Scripts / CI"]
  end

  subgraph Auth["Dual Bearer Authentication"]
    OA["OAuth 2.1 + PKCE (S256) + DCR\nScopes: read | read + write"]
    AK["Personal API Keys\n(When Enforce OAuth is off)"]
  end

  subgraph Docmost["open-docmost Server"]
    MCP["POST /mcp\n(35 Non-Destructive Tools)"]
    REST["REST /api/*\n(@OAuthScope & Bearer Auth)"]
    CASL["Workspace & Space CASL\n+ Page Permissions"]
  end

  CC --> OA
  CU --> OA
  CG --> OA
  CI --> AK
  CU -.->|"Optional"| AK

  OA --> MCP
  OA --> REST
  AK --> MCP
  AK --> REST
  MCP --> CASL
  REST --> CASL
```

Key security guarantees:
- **Disabled by Default**: `/mcp` returns `403 Forbidden` (`mcp_disabled`) until a workspace owner or admin explicitly enables MCP.
- **Bearer-Only Isolation**: `/mcp` ignores browser session cookies (`authToken`) to prevent cross-origin CSRF tool execution.
- **User-Scoped Permissions**: Every tool call enforces the authenticated user's exact Workspace CASL role, Space membership role, and page-level access restrictions.
- **Non-Destructive Tool Surface**: All 35 tools (20 core workspace/space/page/comment/attachment tools + 15 Open Base database tools) are read or non-destructive write operations — no page, space, comment, attachment, Base row, Base property, or Base view deletion tools are exposed.

---

## 2. Prerequisites

1. **Accurate `APP_URL`**: Ensure `APP_URL` in your server environment matches the public HTTPS URL of your Docmost workspace (for example, `https://docs.example.com`). RFC 9728 (`/.well-known/oauth-protected-resource/mcp`) and RFC 8414 (`/.well-known/oauth-authorization-server`) advertise endpoints derived from `APP_URL` / workspace domain.
2. **Strong `APP_SECRET`**: Must be at least 32 characters; used to sign and verify session, API key, and OAuth 2.1 access tokens.
3. **HTTPS in Production**: Remote cloud connectors (`claude.ai`, ChatGPT) require a publicly reachable HTTPS endpoint with a valid TLS certificate. Local CLI/IDE clients (Claude Code, Cursor) can connect to both `https://` and local `http://localhost` instances.

---

## 3. Workspace Administrator Setup

### 3.1 Enable the MCP Server & Configure OAuth Enforcement

1. Sign in as a workspace **Owner** or **Admin**.
2. Open **Settings** -> **AI & MCP** -> **MCP** (`/settings/ai/mcp`, also referred to as `Settings > AI settings > MCP`).
3. Enable **Model Context Protocol (MCP)**:
   - Toggles `workspace.settings.ai.mcp = true` and activates `<APP_URL>/mcp`.
   - Copy the displayed **MCP Server URL** (`https://<your-docmost-host>/mcp`).
4. *(Optional — Recommended for Organizations)* Enable **Enforce OAuth**:
   - Toggles `workspace.settings.ai.enforceMcpOauth = true`.
   - Requires all MCP clients to authenticate interactively through OAuth 2.1 + PKCE (`S256`).
   - Rejects Personal API Keys on `/mcp` with `401 Unauthorized` and an RFC 9728 `WWW-Authenticate` discovery header so clients automatically initiate OAuth login.

### 3.2 Configure Personal API Key Creation Policy

1. Open **Settings** -> **API keys** (`/settings/api-keys`).
2. Review active API keys across workspace members (admins can audit `lastUsedAt` timestamps and revoke any key).
3. *(Optional)* Enable **Restrict API key creation to admins** (`Restrict API to admins`):
   - Toggles `workspace.settings.api.restrictToAdmins = true`.
   - Prevents standard workspace members from minting new Personal API Keys while allowing existing keys to continue functioning until revoked or expired.

---

## 4. Connecting MCP Clients

### 4.1 Method A: OAuth 2.1 + PKCE (Recommended)

When connecting via OAuth 2.1, MCP clients automatically discover `/.well-known/oauth-protected-resource/mcp` and `/.well-known/oauth-authorization-server`, register dynamically via `POST /api/oauth/register` (RFC 7591), and open your browser to `<APP_URL>/oauth/consent`.

On the **OAuth Consent** screen:
- Keep both **Read** and **Write** checked for full assistant collaboration, **or**
- Uncheck **Write** to grant **read-only mode** (`scope: "read"`), blocking all 20 mutation tools with an `insufficient_scope` tool error.

#### Claude Code (CLI)

```bash
claude mcp add --transport http docmost https://docs.example.com/mcp
```

Then run `/mcp` inside Claude Code and select **Authenticate** to complete browser consent.

#### claude.ai (Web & Claude Desktop)

1. Navigate to **Settings** -> **Connectors** (or **Integrations**) -> **Add Custom Connector**.
2. Enter:
   - **Name**: `Docmost`
   - **Remote MCP Server URL**: `https://docs.example.com/mcp`
3. Click **Connect** and approve the requested scopes on your Docmost consent screen.

#### Cursor

Add your Docmost MCP URL to `.cursor/mcp.json` (project) or `~/.cursor/mcp.json` (global):

```json
{
  "mcpServers": {
    "docmost": {
      "url": "https://docs.example.com/mcp"
    }
  }
}
```

Open **Cursor Settings** -> **MCP** and click **Login / Needs authentication** to complete the browser OAuth flow.

#### ChatGPT (Connectors / Deep Research)

1. Open **Settings** -> **Connectors** -> **Create / Add Custom MCP Server**.
2. Set the **MCP Server URL** to `https://docs.example.com/mcp` with **Authentication** set to **OAuth** (Dynamic Client Registration is automatic).
3. Approve access on the Docmost consent screen.

#### Managing & Revoking Authorized OAuth Apps

Users can inspect or revoke any OAuth 2.1 client grant at any time under **Settings** -> **My Account** -> **API keys** -> **Authorized apps** (`/settings/account/api-keys/authorized-apps`).

---

### 4.2 Method B: Personal API Keys (Headless & Automation)

> [!NOTE]
> Personal API Keys work on `/mcp` only when **Enforce OAuth** is disabled in **Settings > AI & MCP > MCP**. Personal API Keys always carry full user-equivalent read/write access on `/mcp` and non-session REST `/api/*` routes.

#### Creating a Personal API Key

1. Open **Settings** -> **My Account** -> **API keys** (`/settings/account/api-keys`).
2. Click **Create API key**, enter a descriptive name (e.g., `CI Docs Bot`), and select an expiration date (up to 3 years, or **Never**).
3. Copy the generated Bearer JWT immediately — the raw token is shown **only once**.

#### Claude Code with API Key Header

```bash
claude mcp add --transport http docmost https://docs.example.com/mcp \
  --header "Authorization: Bearer <YOUR_API_KEY>"
```

#### Cursor with API Key Header

```json
{
  "mcpServers": {
    "docmost": {
      "url": "https://docs.example.com/mcp",
      "headers": {
        "Authorization": "Bearer <YOUR_API_KEY>"
      }
    }
  }
}
```

---

## 5. Available MCP Tools (35 Tools)

### 5.1 Read Tools (15 Tools — Require `read` or `write` Scope)

All Read tools carry MCP annotations `{ readOnlyHint: true, destructiveHint: false, openWorldHint: false }`.

#### Pages, Spaces, Comments, Attachments & Workspace (10 Tools)

| Tool Name | Description | Key Parameters |
|---|---|---|
| `search_pages` | Full-text keyword search across accessible spaces or a single space (marks Base entries) | `query`, `spaceId?`, `titleOnly?`, `limit?` |
| `get_page` | Retrieve full Markdown content and metadata of a page (or Base overview / inline Base embeds / row properties) | `pageId` (UUID or `slugId`) |
| `list_pages` | List recently updated pages and Bases within a space | `spaceId`, `limit?`, `cursor?` |
| `list_child_pages` | List direct child subpages and child/inline Bases in sidebar order | `parentPageId`, `limit?`, `cursor?` |
| `get_space` | Get space details, visibility, member count, and your role | `spaceId` (UUID or `slug`) |
| `list_spaces` | List all spaces accessible to the current user | `query?`, `limit?`, `cursor?` |
| `get_comments` | List page comments rendered as Markdown | `pageId`, `limit?`, `cursor?` |
| `search_attachments` | Search file attachments by filename or indexed text across accessible pages | `query`, `spaceId?`, `limit?` |
| `list_workspace_members` | List workspace members (name, email, role, active status) | `query?`, `limit?`, `cursor?` |
| `get_current_user` | Inspect the authenticated user, workspace URL, auth type, and granted scopes | *(none)* |

#### Open Base / Database Tables (5 Tools)

| Tool Name | Description | Key Parameters |
|---|---|---|
| `list_bases` | List standalone and child/inline Bases across accessible spaces or a single space | `spaceId?`, `query?`, `includeInline?`, `limit?` |
| `get_base` | Get a Base's metadata, property schema (options, status groups, formulas, relations), and saved views | `pageId` (UUID or `slugId`) |
| `query_base_rows` | Filter, sort, group, search, and paginate Base rows with evaluated formulas and row body indicators | `pageId`, `viewId?`, `filters?`, `filterConjunction?`, `sorts?`, `groupByPropertyId?`, `search?`, `limit?`, `offset?` |
| `get_base_row` | Get a single Base row's typed/computed properties and its linked rich-text row body in Markdown | `pageId`, `rowId` |
| `export_base_csv` | Export Base rows as RFC 4180 CSV honoring view, filters, sorts, search, and visible columns | `pageId`, `viewId?`, `filters?`, `sorts?`, `search?`, `visiblePropertyIds?` |

### 5.2 Write Tools (20 Tools — Require `write` Scope)

All Write tools carry MCP annotations `{ readOnlyHint: false, destructiveHint: false, openWorldHint: false }`.

#### Pages, Spaces & Comments (10 Tools)

| Tool Name | Description | Key Parameters |
|---|---|---|
| `create_page` | Create a new page in a space from Markdown content | `spaceId`, `title?`, `content?`, `parentPageId?`, `icon?` |
| `update_page` | Update a page's title, icon, or Markdown body (`replace`, `append`, `prepend`) | `pageId`, `title?`, `content?`, `operation?`, `icon?` |
| `duplicate_page` | Duplicate a document page and its accessible subpages within the same space | `pageId` |
| `copy_page_to_space` | Copy a document page and its accessible subpages to another space | `pageId`, `targetSpaceId` |
| `move_page` | Reorder or reparent a page or Base within its current space | `pageId`, `parentPageId?`, `position?`, `afterPageId?` |
| `move_page_to_space` | Move a page or Base and its subpages into a different space | `pageId`, `targetSpaceId` |
| `create_space` | Create a new space (requires workspace space management permission) | `name`, `slug?`, `description?` |
| `update_space` | Update an existing space's name, slug, or description (requires space admin) | `spaceId`, `name?`, `slug?`, `description?` |
| `create_comment` | Post a Markdown comment or reply on a page | `pageId`, `content`, `parentCommentId?`, `selection?` |
| `update_comment` | Edit an existing comment authored by the current user | `commentId`, `content` |

#### Open Base / Database Tables (10 Tools)

| Tool Name | Description | Key Parameters |
|---|---|---|
| `create_base` | Create a standalone, child, or inline-embedded (`embedInParent`) Base (`table` or `kanban` template) | `spaceId?`, `parentPageId?`, `title?`, `icon?`, `template?`, `embedInParent?` |
| `convert_page_to_base` | Convert an existing empty page into a Base (`table` or `kanban`) | `pageId`, `template?` |
| `create_base_property` | Add a typed column (`text`, `number`, `select`, `status`, `date`, `formula`, `relation`, etc.) | `pageId`, `type`, `name?`, `typeOptions?`, `afterPropertyId?`, `beforePropertyId?` |
| `update_base_property` | Rename a column, update options/formula/format, or change column type with safe cell coercion | `pageId`, `propertyId` (ID or name), `name?`, `type?`, `typeOptions?` |
| `move_base_property` | Reorder a column in the Base schema (and optional view `columnOrder`) | `pageId`, `propertyId`, `afterPropertyId?`, `beforePropertyId?`, `viewId?` |
| `create_base_view` | Create a saved `table` or `board` (Kanban) view with filters, sorts, and grouping | `pageId`, `name?`, `type?`, `config?`, `afterViewId?` |
| `update_base_view` | Update a saved view's name, type, filters/sorts/grouping/column order, or tab position | `pageId`, `viewId`, `name?`, `type?`, `config?`, `afterViewId?`, `beforeViewId?` |
| `create_base_row` | Insert a row using property IDs or names (and option names) + optional Markdown row body `content` | `pageId`, `cells?`, `content?`, `afterRowId?`, `beforeRowId?` |
| `update_base_row` | Patch row cell values (`null` clears a cell) and/or create or update its Markdown row body (`replace`, `append`, `prepend`) | `pageId`, `rowId`, `cells?`, `content?`, `operation?` |
| `move_base_row` | Reorder a row or move a Kanban card across groups via `groupPatch` | `pageId`, `rowId`, `afterRowId?`, `beforeRowId?`, `groupPatch?` |

---

## 6. Token Lifecycles & Troubleshooting

### Token & Grant Security Rules

| Credential | Lifetime / Rotation | Automatic Revocation Triggers |
|---|---|---|
| OAuth Authorization Code | 10 minutes (single-use) | Replaying a consumed code revokes the `(user, client)` grant |
| OAuth Access Token (JWT) | 1 hour (`3600s`) | Grant revocation, `/api/oauth/revoke`, or user password reset |
| OAuth Refresh Token | 30 days (rotated on each refresh) | Replaying an already-rotated refresh token revokes the entire grant |
| OAuth Grant Inactivity | 30 days since `lastUsedAt` | Automatically expires and revokes tokens after 30 days of inactivity |
| Personal API Key | Optional (`<= 3 years`) or non-expiring | Manual user/admin revocation or user deactivation |

### Common Troubleshooting

- **`403 Forbidden` (`mcp_disabled`)**: Enable **Model Context Protocol (MCP)** in **Settings > AI & MCP > MCP**.
- **`401 Unauthorized` (`OAuth authentication is enforced for MCP in this workspace`)**: Your workspace admin enabled **Enforce OAuth**. Remove the static `Authorization: Bearer <API_KEY>` header and authenticate via OAuth 2.1 instead.
- **`Error (insufficient_scope)` when calling `create_page` / `update_page`**: Your OAuth connection was authorized in read-only mode (`scope: "read"`). Revoke the app under **Settings > My Account > API keys > Authorized apps** and reconnect with **Write** enabled.
- **`406 Not Acceptable` on manual `curl` tests against `/mcp`**: Per the MCP Streamable HTTP specification, requests to `POST /mcp` must include `Accept: application/json, text/event-stream` and `Content-Type: application/json`.

---

## 参考リンク (References)

- **参考仕様（本家 Docmost Enterprise 版ドキュメント）**: [Docmost MCP Documentation (`https://docmost.com/docs/mcp`)](https://docmost.com/docs/mcp)
  - ※ 上記リンクは本家 Docmost Enterprise 版における公開仕様の参考引用です。`open-docmost` の MCP サーバー・OAuth 2.1・個人 API キー機能は、プロプライエタリな `ee/` コードを一切参照・改変せず公開仕様および標準 RFC のみから独自にクリーンルーム実装された **GNU AGPL-3.0** 実装です（詳細は [ADR-0001](../v1-1-0/adr-0001-open-mcp-architecture.md) を参照）。
  - *Note: Upstream Docmost's public MCP documentation is cited strictly as an external specification reference. `open-docmost` provides an independent, clean-room GNU AGPL-3.0 implementation built without reading, copying, or modifying any `ee/` source files.*
