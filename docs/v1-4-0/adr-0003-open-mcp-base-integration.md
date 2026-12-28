---
type: ADR
title: "ADR-0003: Clean-Room Open MCP Integration for Open Base (Database Tables)"
description: Architectural decisions for exposing Open Base (database tables, schemas, views, rows, rich-text row bodies, and CSV export) through Open MCP and adapting existing MCP page tools while preserving ADR-0001 non-destructive safety and clean-room boundaries.
tags:
  - mcp
  - base
  - database-table
  - architecture
  - clean-room
  - agpl-3.0
---

# ADR-0003: Clean-Room Open MCP Integration for Open Base (Database Tables)

- **Status**: Accepted
- **Issue**: `#24`
- **Target Baseline**: `open-docmost` `v1.4.0` (upstream `v0.98.2` schema & runtime)
- **Related Documents**:
  - [Open MCP Base Integration Specification](./spec-open-mcp-base.md)
  - [ADR-0001: Clean-Room Open MCP Architecture](../v1-1-0/adr-0001-open-mcp-architecture.md)
  - [ADR-0002: Clean-Room Open Base Architecture](../v1-2-0/adr-0002-open-base-architecture.md)
  - [Open MCP Operational Guide](../guides/guide-open-mcp.md)
  - [Open Base User & Operational Guide](../guides/guide-open-base.md)

---

## 1. Context and Problem Statement

`open-docmost` ships two 100% clean-room GNU AGPL-3.0 subsystems:
1. **Open MCP (`apps/server/src/open-mcp/`)** ([ADR-0001](../v1-1-0/adr-0001-open-mcp-architecture.md)) — Stateless Streamable HTTP `/mcp` server with OAuth 2.1 + PKCE + DCR, Personal API Keys, and 20 non-destructive workspace/space/page/comment/attachment tools.
2. **Open Base (`apps/server/src/open-base/` & `apps/client/src/open-base/`)** ([ADR-0002](../v1-2-0/adr-0002-open-base-architecture.md)) — Notion-like Database Tables supporting 17 property types, a clean-room formula engine, Table & Board views, real-time Socket.IO synchronization, RFC 4180 CSV export, and per-row collaborative rich-text Docmost pages (`cells["__pageId"]`).

Before this decision, Open MCP only exposed the 20 `v0.97.0` document/space/comment tools and had no awareness of Open Base:
- AI assistants connected over `/mcp` could not list Bases, inspect Base schemas/options/formulas/views, query/export rows, create Bases, manage columns/views, or create/update rows and per-row rich-text bodies.
- Existing page tools had blind spots around Base entities:
  - `get_page` on a Base page (`pages.is_base = true`) returned an empty Markdown body without schema or row context.
  - `get_page` on a host document containing an inline Base (`<div data-type="base-embed" data-page-id="...">`) dropped the empty HTML `<div>` during Turndown conversion, hiding embedded Bases from AI agents and risking accidental deletion on `update_page` (`operation: 'replace'`).
  - `get_page` on a Base row body page (`cells["__pageId"]`) omitted parent Base identity and structured row properties.
  - `update_page` on a Base page (`is_base = true`) did not guard against writing ProseMirror `content` onto a database record, and `duplicate_page` / `copy_page_to_space` did not guard against duplicating `is_base = true` pages via `PageService.duplicatePage` (which does not clone `base_properties`, `base_rows`, or `base_views`).

---

## 2. Decision Drivers

1. **Zero-Exception Clean-Room Compliance**: Continue strictly prohibiting reading, importing, copying from, or modifying any file under `apps/client/src/ee/**`, `apps/server/src/ee/**`, `packages/ee/**`, or `packages/base-formula/**`.
2. **Non-Destructive MCP Safety Policy ([ADR-0001 Decision 4](../v1-1-0/adr-0001-open-mcp-architecture.md))**: Expose zero destructive deletion tools (`delete_base_rows`, `delete_base_property`, and `delete_base_view` are intentionally excluded alongside `delete_page`, `delete_space`, `delete_comment`, and `delete_attachment`).
3. **Zero Core/Upstream Merge Friction**: Implement Base MCP tools and inline `<div data-type="base-embed">` Markdown round-tripping strictly within `apps/server/src/open-mcp/` without touching `packages/editor-ext/` or core services.
4. **Decoupled Module Resolution**: Keep `OpenMcpModule` and `OpenBaseModule` loosely coupled via NestJS `ModuleRef` / `@Optional()` provider resolution so standalone `OpenMcpModule` tests boot without requiring `OpenBaseModule`'s HTTP controllers, while full `AppModule` deployments resolve all `OpenBase*Service` providers seamlessly.
5. **LLM-Ergonomic Tool Contracts**: Accept either property IDs (`prp...`) or case-insensitive property names (and choice option IDs `opt...` or case-insensitive option names for `select`, `multi_select`, and `status`) across Base row, filter, sort, view, and property tools, and allow creating/updating per-row rich-text Markdown bodies directly from `create_base_row` / `update_base_row`.

---

## 3. Architectural Decisions

### Decision 1: Dedicated `OpenMcpBaseToolsService` Inside `apps/server/src/open-mcp/mcp/`

To keep `OpenMcpToolsService` modular and maintainable, all Base tool handlers, schema/cell formatters, and Base-page enrichment helpers live in `apps/server/src/open-mcp/mcp/services/open-mcp-base-tools.service.ts` (`OpenMcpBaseToolsService`), registered in `OpenMcpServerModule`:

- `OpenMcpBaseToolsService` resolves `OpenBaseSchemaService`, `OpenBaseViewsService`, `OpenBaseRowsService`, and `OpenBaseExportService` via `@Optional()` constructor injection backed by lazy `ModuleRef.get(..., { strict: false })` lookup.
- Every mutation delegated through `OpenBaseSchemaService`, `OpenBaseViewsService`, and `OpenBaseRowsService` automatically enforces `OpenBaseAccessService` (`PageAccessService` + Space CASL permissions + locked-page checks), evaluates clean-room formulas, maintains bidirectional relations and row-body title sync, and broadcasts live Socket.IO `base:*` events to connected browser tabs.

### Decision 2: 15 Non-Destructive Base Tools (35 Total MCP Tools = 15 Read + 20 Write)

We extend `OPEN_MCP_TOOL_DEFINITIONS` from 20 tools to **35 non-destructive tools**:

- **5 New Base Read Tools** (`requiredScope: 'read'`, `readOnlyHint: true, destructiveHint: false, openWorldHint: false`):
  1. `list_bases`: Discover standalone and child/inline Bases across accessible spaces with page-level permission filtering.
  2. `get_base`: Inspect Base metadata, ordered property definitions (choice IDs, status groups, formula expressions, number/date formats, relation targets), and saved Table/Board views.
  3. `query_base_rows`: Filter, sort, group, search, and paginate rows (accepting property IDs or names) with evaluated `computedCells`, resolved `person`/`page`/`relation` labels, and `bodyPage` indicators.
  4. `get_base_row`: Retrieve a single row's complete typed/computed properties and its linked rich-text Docmost page body rendered as Markdown.
  5. `export_base_csv`: Generate RFC 4180 CSV output honoring view configuration, filters, sorts, search, and visible columns.
- **10 New Base Write Tools** (`requiredScope: 'write'`, `readOnlyHint: false, destructiveHint: false, openWorldHint: false`):
  6. `create_base`: Create a standalone space Base, a child Base under a parent page, or an inline embedded Base (`embedInParent: true` appends `<div data-type="base-embed" data-page-id="..."></div>` to the parent page).
  7. `convert_page_to_base`: Convert an existing empty page into a `'table'` or `'kanban'` Base.
  8. `create_base_property`: Add any of the 17 property types with normalized `typeOptions` and formula graph validation.
  9. `update_base_property`: Rename, reconfigure options/formulas/formatting, or convert column types with transactional cell coercion.
  10. `move_base_property`: Reorder columns via fractional indexing (and optional `viewId` column order).
  11. `create_base_view`: Create a saved `'table'` or `'board'` view with filters, sorts, grouping, hidden columns, and column order.
  12. `update_base_view`: Update an existing view's name, type, config, or tab position.
  13. `create_base_row`: Insert a new record (resolving property IDs/names and select/status option IDs/names) with optional initial Markdown `content` for the row's linked rich-text page.
  14. `update_base_row`: Patch row cells (`null` clears a cell) and/or create/update (`replace` | `append` | `prepend`) the row's linked rich-text Markdown body.
  15. `move_base_row`: Reorder rows or move Kanban cards across groups via atomic `groupPatch`.

### Decision 3: Base-Aware Existing Page Tools & Lossless Inline `base-embed` Round-Tripping

1. **Lossless `<div data-type="base-embed">` Serialization in `OpenMcpToolsService`**:
   - Before passing ProseMirror JSON to `jsonToMarkdown`, `OpenMcpToolsService` replaces `{ type: 'base', attrs: { pageId } }` nodes with collision-free alphanumeric tokens (`OPENMCPBASEEMBEDTOKEN<N>END`) that Turndown never escapes or strips, then restores `<div data-type="base-embed" data-page-id="<pageId>"></div>` in the resulting Markdown.
   - When that Markdown is sent back to `update_page` (`markdownToHtml` -> `htmlToJson`), `marked` preserves the raw HTML block and TipTap's `BaseEmbed` extension parses it back into `{ type: 'base', attrs: { pageId } }` with zero touches to `packages/editor-ext/`.
2. **Context-Rich `get_page` Output**:
   - On `page.isBase === true`: emits `- **Type**: Base` (`- **Is Base**: true`) and renders the Base's schema properties, saved views, and a preview of up to 20 rows.
   - On regular pages containing inline Base embeds: emits `- **Embedded Base IDs**: ...` in metadata alongside the preserved `<div data-type="base-embed" data-page-id="..."></div>` blocks.
   - On linked Base row body pages (`findRowByBodyPage` `found === true`): emits `- **Parent Base**: ...`, `- **Base Row ID**: ...`, and a `## Row Properties` summary above `---` and the Markdown document body.
3. **Mutation Guards & Type Indicators**:
   - `update_page` rejects `content` updates when `page.isBase === true` (`BadRequestException`) while still permitting `title` and `icon` updates.
   - `duplicate_page` and `copy_page_to_space` reject `page.isBase === true` with an explicit `BadRequestException` rather than creating an incomplete non-base copy.
   - `list_pages`, `list_child_pages`, and `search_pages` include `- **Type**: Base` (`- **Is Base**: true`) on Base entries.

---

## 4. Architecture & Tool Dispatch Diagrams

```mermaid
flowchart TD
  Client["MCP Client (Claude / Cursor / ChatGPT)"] -->|"POST /mcp (Bearer OAuth 2.1 or API Key)"| Ctrl["OpenMcpController & OpenMcpAuthService"]
  Ctrl --> Factory["OpenMcpServerFactory (35 Non-Destructive Tools)"]
  Factory --> ToolsSvc["OpenMcpToolsService\n(Scope Gate + 20 Core Tools + Base-Aware Page Tools)"]
  ToolsSvc --> BaseToolsSvc["OpenMcpBaseToolsService\n(15 Base Tools + Name/Option Resolver + Markdown Formatters)"]

  BaseToolsSvc -.->|"ModuleRef / @Optional DI"| SchemaSvc["OpenBaseSchemaService\n(create/convert/info + properties CRUD)"]
  BaseToolsSvc -.->|"ModuleRef / @Optional DI"| ViewsSvc["OpenBaseViewsService\n(views create/update)"]
  BaseToolsSvc -.->|"ModuleRef / @Optional DI"| RowsSvc["OpenBaseRowsService\n(query/create/updateCells/move + row body pages)"]
  BaseToolsSvc -.->|"ModuleRef / @Optional DI"| ExportSvc["OpenBaseExportService\n(RFC 4180 CSV)"]
  BaseToolsSvc --> CorePageSvc["PageService / PageRepo / PagePermissionRepo"]
```

---

## 5. Consequences

### Positive
- **Complete AI Assistant Support for Open Base**: Agents can design schemas, configure formulas and Kanban views, populate/query structured records, author rich-text row bodies in Markdown, embed inline Bases in docs, and export CSVs over `/mcp`.
- **Preserved Safety & Permissions**: Read-only OAuth grants (`scope: "read"`) and read-only Personal API Keys automatically block all 10 Base write tools (`insufficient_scope`), and destructive deletions remain impossible over MCP.
- **Zero Upstream Conflict Surface**: Zero files modified in `packages/editor-ext/` or core domain modules; all changes reside cleanly inside `apps/server/src/open-mcp/` and `docs/`.
