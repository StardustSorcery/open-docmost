---
type: Specification
title: "Open MCP Base (Database Table) Integration Specification"
description: Single Source of Truth specification for OpenMcpBaseToolsService, all 15 non-destructive Base MCP tools, ergonomic property/option resolution, and Base adaptations to existing MCP page tools.
tags:
  - mcp
  - base
  - database-table
  - specification
  - tdd
---

# Open MCP Base (Database Table) Integration Specification

- **Status**: Approved
- **Issue**: `#24`
- **Architecture Decision Record**: [ADR-0003: Clean-Room Open MCP Integration for Open Base](./adr-0003-open-mcp-base-integration.md)
- **Related Specifications**:
  - [Open MCP Specification](../v1-1-0/spec-open-mcp.md)
  - [Open Base Full-Stack Specification](../v1-2-0/spec-open-base.md)
- **License**: GNU AGPL-3.0 (Clean-Room — **NEVER** read, import, copy from, or modify `apps/client/src/ee/**`, `apps/server/src/ee/**`, `packages/ee/**`, or `packages/base-formula/**`)

---

## 1. Module Ownership & Service Wiring

All implementation files reside inside `apps/server/src/open-mcp/mcp/`:

```text
apps/server/src/open-mcp/mcp/
├── open-mcp-server.module.ts                   # Registers & exports OpenMcpBaseToolsService alongside OpenMcpToolsService
├── services/
│   ├── open-mcp-auth.service.ts                # Unchanged Bearer-only OAuth 2.1 / API key gate
│   ├── open-mcp-server.factory.ts              # Registers all 35 tools from OPEN_MCP_TOOL_DEFINITIONS
│   ├── open-mcp-tools.service.ts               # Core 20 tools (Base-aware) + delegation of 15 Base tools to OpenMcpBaseToolsService
│   └── open-mcp-base-tools.service.ts          # [NEW] All 15 Base tools + property/option resolution + Base page enrichments
└── tools/
    ├── open-mcp-tools.schemas.ts               # 35 tool definitions (15 read + 20 write) & Zod v4 schemas
    ├── open-mcp-tools.spec.ts                  # Unit & JSON-RPC protocol tests for core 20 tools & catalog
    └── open-mcp-base-tools.spec.ts             # [NEW] Unit & JSON-RPC protocol tests for 15 Base tools & Base-aware page tools
```

### 1.1 Decoupled Open Base Service Resolution

`OpenMcpBaseToolsService` resolves Open Base services via `@Optional()` constructor injection with lazy `ModuleRef.get(..., { strict: false })` fallback:
- `OpenBaseSchemaService` (`apps/server/src/open-base/schema-views/services/open-base-schema.service.ts`)
- `OpenBaseViewsService` (`apps/server/src/open-base/schema-views/services/open-base-views.service.ts`)
- `OpenBaseRowsService` (`apps/server/src/open-base/rows-export/services/open-base-rows.service.ts`)
- `OpenBaseExportService` (`apps/server/src/open-base/rows-export/services/open-base-export.service.ts`)

Note: `OpenBaseRowsExportModule` (`apps/server/src/open-base/rows-export/open-base-rows-export.module.ts`) is decorated with `@Global()` (matching `OpenBaseFormulaRealtimeModule` and `OpenBaseSchemaViewsModule`) so all four Open Base services are globally visible across `AppModule` without creating circular module imports, while standalone `OpenMcpModule` tests that omit `OpenBaseModule` continue to boot cleanly. If a Base tool is invoked when `OpenBaseModule` is not loaded in a stripped test container, `OpenMcpBaseToolsService` throws `BadRequestException('Open Base module is not available')` (mapped to `{ isError: true }`).

---

## 2. Ergonomic Property & Choice Resolution Rules

To make MCP tool calls natural and error-resistant for AI assistants:

1. **Property Identifier Resolution (`resolvePropertyOrThrow`)**:
   - Everywhere a Base tool accepts a property reference (`propertyId`, `afterPropertyId`, `beforePropertyId`, `groupByPropertyId`, `visiblePropertyIds`, `filters[].propertyId`, `sorts[].propertyId`, `view.config.*`, `cells` keys, `groupPatch` keys):
     1. Reject keys starting with `"__"` (`isReservedBaseCellKey(key)`) on cell/group patches with `BadRequestException('Reserved metadata cell key cannot be written directly')`.
     2. Match exact `property.id` (`prp...`) first.
     3. Otherwise match `property.name.trim().toLowerCase() === input.trim().toLowerCase()`.
     4. If unmatched, throw `BadRequestException(\`Unknown property "\${input}". Call get_base to inspect available properties.\`)`.
2. **Choice Option Name Resolution (`normalizeCellPatchInputs`)**:
   - For `select` and `status` properties: if the caller supplies a non-empty `string` that does not match an existing `option.id` (`opt...`), match `option.name.trim().toLowerCase() === raw.trim().toLowerCase()` in `property.typeOptions.options` and map to `option.id` (leaving unmatched strings to `OpenBaseRowsService` / `OpenBaseCellCoercerService` validation so standard error messages apply).
   - For `multi_select` properties: if the caller supplies `string[]` (or a single `string` coerced to `[raw]`), map each element matching an option `id` or case-insensitive option `name` to `option.id`.

---

## 3. Base MCP Tool Catalog (Tools 21–35)

All 5 Read tools use `requiredScope: 'read'` and `READ_TOOL_ANNOTATIONS` (`{ readOnlyHint: true, destructiveHint: false, openWorldHint: false }`).
All 10 Write tools use `requiredScope: 'write'` and `WRITE_TOOL_ANNOTATIONS` (`{ readOnlyHint: false, destructiveHint: false, openWorldHint: false }`).

### 3.1 Base Read Tools (5 Tools)

#### Tool 21: `list_bases`
- **Scope**: `'read'`
- **Description**: `List database tables (Bases) across accessible spaces or within a specific space.`
- **Input Schema**:
  ```ts
  z.object({
    spaceId: z.string().uuid().optional().describe('Optional space UUID to scope results'),
    query: z.string().max(200).optional().describe('Optional filter by Base title'),
    includeInline: z.boolean().optional().default(true).describe('Include child/inline Bases nested under parent pages (default: true)'),
    limit: z.number().int().min(1).max(100).optional().default(50).describe('Maximum results (1-100)'),
  })
  ```
- **Permissions & Execution**:
  - If `spaceId` provided: verify active space in `workspace.id` + `spaceAbility` `can(SpaceCaslAction.Read, SpaceCaslSubject.Page)`.
  - Else: `allowedSpaceIds = await spaceMemberRepo.getUserSpaceIds(user.id)` (return `'No bases found.'` if empty).
  - Query `pages` joined with `spaces` where `pages.workspaceId = workspace.id`, `pages.isBase = true`, `pages.deletedAt IS NULL`, `spaces.deletedAt IS NULL`, `pages.spaceId IN allowedSpaceIds`, optional `pages.parentPageId IS NULL` when `includeInline === false`, and optional `f_unaccent(pages.title) ILIKE f_unaccent('%' || escapedQuery || '%')`, ordered by `pages.updatedAt DESC`, `limit(limit * 2)`.
  - Filter via `pagePermissionRepo.filterAccessiblePageIds({ pageIds, userId: user.id, spaceId })` and slice to `limit`.
- **Markdown Output**:
  - `# Bases (<N> found)` (or `No bases found.`)
  - Per Base: `### <title || 'Untitled base'>`, `- **Base Page ID**: \`<id>\` (Slug ID: \`<slugId>\`)`, `- **Space**: <spaceName> (\`<spaceId>\`)`, `- **Parent Page ID**: \`<parentPageId ?? 'none'}\``, `- **Placement**: <Standalone | Child / Inline>`, `- **Schema Version**: <baseSchemaVersion>`, `- **Updated At**: <ISO>`, `- **URL**: <pageUrl>`.

#### Tool 22: `get_base`
- **Scope**: `'read'`
- **Description**: `Get a Base's metadata, property schema (column IDs, types, choice options, formulas, relations), and saved views.`
- **Input Schema**:
  ```ts
  z.object({
    pageId: z.string().trim().min(1).describe('Base page UUID or slugId'),
  })
  ```
- **Permissions & Execution**:
  - Calls `info = await openBaseSchemaService.getBaseInfo(user, workspace, { pageId })`.
- **Markdown Output**:
  - `# <info.page.title || 'Untitled base'>`
  - Metadata bullets (`Base Page ID`, `Slug ID`, `Space ID`, `Parent Page ID`, `Schema Version`, `Can Edit`, `Updated At`, `URL`)
  - `## Properties (<N>)`: Ordered list with `Name`, `Property ID` (`prp...`), `Type`, `Primary`, and formatted `typeOptions` (select/multi_select options with IDs & colors, status options + groups + defaultOptionId, formula expression & format, number/date format, relation `targetPageId`/`allowMultiple`/`syncedPropertyId`).
  - `## Views (<M>)`: Ordered list with `Name`, `View ID`, `Type` (`table` | `board`), `Group By`, `Filters`, `Sorts`, `Hidden Properties`, `Column Order`.

#### Tool 23: `query_base_rows`
- **Scope**: `'read'`
- **Description**: `Query rows in a Base with optional view, filters, sorts, grouping, search, and pagination, including evaluated formulas and row body indicators.`
- **Input Schema**:
  ```ts
  z.object({
    pageId: z.string().trim().min(1).describe('Base page UUID or slugId'),
    viewId: z.string().uuid().optional().describe('Optional saved view UUID to inherit default filters/sorts/grouping'),
    filters: z.array(baseFilterConditionInputSchema).max(50).optional().describe('Optional filter conditions (propertyId accepts property ID or name)'),
    filterConjunction: z.enum(['and', 'or']).optional().describe("Filter conjunction: 'and' (default) or 'or'"),
    sorts: z.array(baseSortRuleInputSchema).max(10).optional().describe('Optional sort rules (propertyId accepts property ID or name)'),
    groupByPropertyId: z.string().trim().min(1).nullable().optional().describe('Optional property ID or name to group summary counts by'),
    search: z.string().max(200).optional().describe('Optional full-row text search'),
    limit: z.number().int().min(1).max(200).optional().default(50).describe('Rows per page (1-200, default: 50)'),
    offset: z.number().int().min(0).optional().default(0).describe('Pagination offset (default: 0)'),
  })
  ```
- **Permissions & Execution**:
  - Fetches `info = await openBaseSchemaService.getBaseInfo(user, workspace, { pageId })`.
  - Resolves property names/IDs in `filters`, `sorts`, and `groupByPropertyId` (auto-generating filter `id` if omitted in `baseFilterConditionInputSchema`, and resolving choice option names in `eq`/`neq`/`is_any_of`/`is_none_of` filter values for `select`/`status`/`multi_select`!).
  - Calls `result = await openBaseRowsService.queryRows(..., workspace, user)`.
- **Markdown Output**:
  - `# Rows in "<baseTitle>" (<returned> of <totalCount>)`
  - Pagination summary (`Total Count`, `Offset`, `Limit`, `Has More`, `Next Offset`)
  - Optional `## Groups` summary (`label`: `count`) when `result.groups` is present
  - Markdown table of visible columns + `## Row Details` listing each `Row ID`, `Body Page` (`id`, `slugId`, `hasContent`), and non-empty property values.

#### Tool 24: `get_base_row`
- **Scope**: `'read'`
- **Description**: `Get full details of a single Base row, including all typed/computed property values and its linked rich-text row body in Markdown.`
- **Input Schema**:
  ```ts
  z.object({
    pageId: z.string().trim().min(1).describe('Base page UUID or slugId'),
    rowId: z.string().uuid().describe('Row UUID'),
  })
  ```
- **Permissions & Execution**:
  - Fetches `info = await openBaseSchemaService.getBaseInfo(user, workspace, { pageId })`.
  - Fetches `queryResult = await openBaseRowsService.queryRows({ pageId: info.page.id, rowId, limit: 1, offset: 0 }, workspace, user)`; if `queryResult.rows.length === 0`, throws `NotFoundException('Row not found')`.
  - Fetches `bodyContent = await openBaseRowsService.getRowPageContent({ pageId: info.page.id, rowId }, workspace, user)`.
- **Markdown Output**:
  - `# <primaryTitle || 'Untitled row'>`
  - Metadata (`Row ID`, `Base`: `<title> (\`<id>\`)`, `Created At`, `Updated At`, `Creator`, `Last Updated By`, `Body Page ID` / `Slug ID` / `Has Content` / `URL`)
  - `## Properties`: All properties with name, `Property ID`, type, and formatted value
  - `## Row Body`: Rendered Markdown from `bodyContent.page?.content` (preserving inline `<div data-type="base-embed">` blocks) or `_No page content._`.

#### Tool 25: `export_base_csv`
- **Scope**: `'read'`
- **Description**: `Export rows of a Base as RFC 4180 CSV honoring an optional view, filters, sorts, search, and visible columns.`
- **Input Schema**:
  ```ts
  z.object({
    pageId: z.string().trim().min(1).describe('Base page UUID or slugId'),
    viewId: z.string().uuid().optional().describe('Optional view UUID'),
    filters: z.array(baseFilterConditionInputSchema).max(50).optional().describe('Optional filter conditions'),
    filterConjunction: z.enum(['and', 'or']).optional().describe("Filter conjunction: 'and' or 'or'"),
    sorts: z.array(baseSortRuleInputSchema).max(10).optional().describe('Optional sort rules'),
    search: z.string().max(200).optional().describe('Optional search term'),
    visiblePropertyIds: z.array(z.string().trim().min(1)).optional().describe('Optional ordered list of property IDs or names to include'),
  })
  ```
- **Permissions & Execution**:
  - Resolves property names/IDs when `filters`, `sorts`, or `visiblePropertyIds` are provided.
  - Calls `exported = await openBaseExportService.exportCsv(..., workspace, user)` and logs `AuditEvent.PAGE_EXPORTED` (`format: 'csv'`).
- **Markdown Output**:
  - `# CSV Export: <exported.fileName>` + fenced ```` ```csv ```` block containing `exported.csv`.

---

### 3.2 Base Write Tools (10 Tools)

#### Tool 26: `create_base`
- **Scope**: `'write'`
- **Description**: `Create a new Base (database table) in a space or under a parent page, optionally embedding it inline into the parent page's body.`
- **Input Schema**:
  ```ts
  z.object({
    spaceId: z.string().uuid().optional().describe('Target space UUID (required when parentPageId is omitted)'),
    parentPageId: z.string().trim().min(1).optional().describe('Optional parent page UUID or slugId'),
    title: z.string().max(500).optional().describe('Optional Base title'),
    icon: z.string().max(100).optional().describe('Optional emoji or icon'),
    template: z.enum(['table', 'kanban']).optional().default('table').describe("Seed template: 'table' (default) or 'kanban'"),
    embedInParent: z.boolean().optional().default(false).describe('When true (requires parentPageId), appends an inline Base embed block to the parent page content'),
  })
  ```
- **Permissions & Execution**:
  - Require at least one of `spaceId` or `parentPageId` (`BadRequestException('Either spaceId or parentPageId must be provided')`).
  - If `embedInParent === true`:
    - Require `parentPageId` (`BadRequestException('embedInParent requires parentPageId')`).
    - Load `parentPage = await pageRepo.findById(parentPageId)`; verify `parentPage && !parentPage.deletedAt && parentPage.workspaceId === workspace.id` (`NotFoundException('Parent page not found')`), `!parentPage.isBase` (`BadRequestException('Cannot embed an inline base inside another base page')`), and `await pageAccessService.validateCanEdit(parentPage, user)`.
  - Call `created = await openBaseSchemaService.createBase(user, workspace, { spaceId, parentPageId, title, icon, template })`.
  - If `embedInParent === true`:
    - Append `<div data-type="base-embed" data-page-id="${created.id}"></div>` to `parentPage` via `pageService.update(parentPage, { pageId: parentPage.id, content: \`<div data-type="base-embed" data-page-id="\${created.id}"></div>\`, operation: 'append', format: 'markdown' } as UpdatePageDto, user)`.
  - Log `AuditEvent.PAGE_CREATED`.
- **Markdown Output**: `# Base Created` with `Base Page ID`, `Slug ID`, `Title`, `Space ID`, `Parent Page ID`, `Template`, `Default View ID`, `Embedded Inline`, `URL`, seeded `Properties`, and `Views`.

#### Tool 27: `convert_page_to_base`
- **Scope**: `'write'`
- **Description**: `Convert an existing empty page into a Base ('table' or 'kanban' template).`
- **Input Schema**:
  ```ts
  z.object({
    pageId: z.string().trim().min(1).describe('Empty page UUID or slugId to convert'),
    template: z.enum(['table', 'kanban']).optional().default('table').describe("Seed template: 'table' (default) or 'kanban'"),
  })
  ```
- **Permissions & Execution**:
  - Calls `converted = await openBaseSchemaService.convertPageToBase(user, workspace, { pageId, template })`.
- **Markdown Output**: `# Page Converted to Base` with `Base Page ID`, `Slug ID`, `Title`, `Space ID`, `Template`, `Default View ID`, `URL`, seeded `Properties`, and `Views`.

#### Tool 28: `create_base_property`
- **Scope**: `'write'`
- **Description**: `Add a new typed property (column) to a Base.`
- **Input Schema**:
  ```ts
  z.object({
    pageId: z.string().trim().min(1).describe('Base page UUID or slugId'),
    name: z.string().trim().min(1).max(120).optional().describe('Property name (auto-generated if omitted)'),
    type: z.enum(BASE_PROPERTY_TYPES).describe('Property type'),
    typeOptions: z.record(z.string(), z.unknown()).nullable().optional().describe('Optional type-specific configuration (options, expression, format, targetPageId, etc.)'),
    afterPropertyId: z.string().trim().min(1).nullable().optional().describe('Place after this property ID or name (null for first position)'),
    beforePropertyId: z.string().trim().min(1).nullable().optional().describe('Place before this property ID or name'),
  })
  ```
- **Permissions & Execution**:
  - Resolves `afterPropertyId` / `beforePropertyId` if non-`prp...` names are passed, then calls `openBaseSchemaService.createProperty(user, workspace, dto)`.

#### Tool 29: `update_base_property`
- **Scope**: `'write'`
- **Description**: `Update an existing Base property's name, type (coercing compatible row cell values), or typeOptions.`
- **Input Schema**:
  ```ts
  z.object({
    pageId: z.string().trim().min(1).describe('Base page UUID or slugId'),
    propertyId: z.string().trim().min(1).describe('Property ID (prp...) or current property name'),
    name: z.string().trim().min(1).max(120).optional().describe('Updated property name'),
    type: z.enum(BASE_PROPERTY_TYPES).optional().describe('Updated property type (primary property must stay text)'),
    typeOptions: z.record(z.string(), z.unknown()).nullable().optional().describe('Updated typeOptions'),
  })
  ```
- **Permissions & Execution**:
  - Requires at least one of `name !== undefined`, `type !== undefined`, or `typeOptions !== undefined` (`BadRequestException('At least one of name, type, or typeOptions must be provided')`).
  - Resolves `propertyId` (by ID or name) and calls `openBaseSchemaService.updateProperty(user, workspace, ...)`.

#### Tool 30: `move_base_property`
- **Scope**: `'write'`
- **Description**: `Reorder a property (column) within a Base schema and optional view.`
- **Input Schema**:
  ```ts
  z.object({
    pageId: z.string().trim().min(1).describe('Base page UUID or slugId'),
    propertyId: z.string().trim().min(1).describe('Property ID (prp...) or property name to move'),
    afterPropertyId: z.string().trim().min(1).nullable().optional().describe('Place after this property ID/name, or null to move to first position'),
    beforePropertyId: z.string().trim().min(1).nullable().optional().describe('Place before this property ID/name'),
    viewId: z.string().uuid().optional().describe('Optional view UUID whose columnOrder should also be updated'),
  })
  ```
- **Permissions & Execution**:
  - Resolves `propertyId`, `afterPropertyId`, `beforePropertyId` and calls `openBaseSchemaService.moveProperty(user, workspace, ...)`.

#### Tool 31: `create_base_view`
- **Scope**: `'write'`
- **Description**: `Create a new saved Table or Board (Kanban) view on a Base.`
- **Input Schema**:
  ```ts
  z.object({
    pageId: z.string().trim().min(1).describe('Base page UUID or slugId'),
    name: z.string().trim().min(1).max(120).optional().describe('Optional view name'),
    type: z.enum(['table', 'board']).optional().default('table').describe("View type: 'table' (default) or 'board'"),
    config: baseViewConfigInputSchema.optional().describe('Optional view configuration (filters, sorts, groupByPropertyId, hiddenPropertyIds, columnOrder, wrapCells)'),
    afterViewId: z.string().uuid().nullable().optional().describe('Optional view UUID to place after (null for first)'),
  })
  ```
- **Permissions & Execution**:
  - Resolves property names/IDs inside `config` and calls `openBaseViewsService.createView(user, workspace, ...)`.

#### Tool 32: `update_base_view`
- **Scope**: `'write'`
- **Description**: `Update an existing Base view's name, type, configuration (filters, sorts, grouping, hidden columns, column order), or tab position.`
- **Input Schema**:
  ```ts
  z.object({
    pageId: z.string().trim().min(1).describe('Base page UUID or slugId'),
    viewId: z.string().uuid().describe('View UUID to update'),
    name: z.string().trim().min(1).max(120).optional().describe('Updated view name'),
    type: z.enum(['table', 'board']).optional().describe("Updated view type ('table' or 'board')"),
    config: baseViewConfigInputSchema.optional().describe('Partial view configuration patch'),
    afterViewId: z.string().uuid().nullable().optional().describe('Place after this view UUID (null for first)'),
    beforeViewId: z.string().uuid().nullable().optional().describe('Place before this view UUID'),
  })
  ```
- **Permissions & Execution**:
  - Requires at least one of `name`, `type`, `config`, `afterViewId`, or `beforeViewId` (`BadRequestException`).
  - Resolves property names/IDs inside `config` and calls `openBaseViewsService.updateView(user, workspace, ...)`.

#### Tool 33: `create_base_row`
- **Scope**: `'write'`
- **Description**: `Create a new row (record) in a Base with typed cell values (keyed by property ID or property name) and optional Markdown rich-text row body content.`
- **Input Schema**:
  ```ts
  z.object({
    pageId: z.string().trim().min(1).describe('Base page UUID or slugId'),
    cells: z.record(z.string(), baseCellPatchValueSchema).optional().describe('Optional initial cell values keyed by property ID (prp...) or property name'),
    content: z.string().optional().describe('Optional initial rich-text row body in Markdown format'),
    afterRowId: z.string().uuid().nullable().optional().describe('Optional row UUID to insert after (null for top)'),
    beforeRowId: z.string().uuid().nullable().optional().describe('Optional row UUID to insert before'),
  })
  ```
- **Permissions & Execution**:
  - Resolves `cells` keys (property ID or name) and choice option names (`select`, `status`, `multi_select`), then calls `created = await openBaseRowsService.createRow({ pageId, cells: resolvedCells, afterRowId, beforeRowId }, workspace, user)`.
  - If `content !== undefined`:
    - Calls `ensured = await openBaseRowsService.ensureRowPage({ pageId, rowId: created.row.id }, workspace, user)`.
    - If `content.trim().length > 0`, loads `bodyPage = await pageRepo.findById(ensured.page.id)` and calls `pageService.update(bodyPage, { pageId: bodyPage.id, content, operation: 'replace', format: 'markdown' } as UpdatePageDto, user)`.
- **Markdown Output**: `# Base Row Created` with `Row ID`, `Base Page ID`, `Body Page ID` / `URL` (when initialized), and formatted property values (including evaluated formulas).

#### Tool 34: `update_base_row`
- **Scope**: `'write'`
- **Description**: `Update cell values on an existing Base row (keyed by property ID or property name; null clears a cell) and/or create or update its linked rich-text row body in Markdown.`
- **Input Schema**:
  ```ts
  z.object({
    pageId: z.string().trim().min(1).describe('Base page UUID or slugId'),
    rowId: z.string().uuid().describe('Row UUID to update'),
    cells: z.record(z.string(), baseCellPatchValueSchema).optional().describe('Cell patches keyed by property ID (prp...) or property name (pass null to clear a cell)'),
    content: z.string().optional().describe('Optional Markdown content to write to the row body page (lazily creates the linked child page if needed)'),
    operation: z.enum(['replace', 'append', 'prepend']).optional().default('replace').describe("Row body content update mode (default: 'replace')"),
  })
  ```
- **Permissions & Execution**:
  - Requires `(cells && Object.keys(cells).length > 0) || content !== undefined` (else `BadRequestException('At least one of cells or content must be provided')`).
  - When `cells` has entries: resolves property IDs/names & choice option names -> `openBaseRowsService.updateCells({ pageId, rowId, cells: resolvedCells }, workspace, user)`.
  - When `content !== undefined`: `ensured = await openBaseRowsService.ensureRowPage({ pageId, rowId }, workspace, user)`, loads `bodyPage = await pageRepo.findById(ensured.page.id)`, `await pageAccessService.validateCanEdit(bodyPage, user)`, and calls `pageService.update(bodyPage, { pageId: bodyPage.id, content, operation, format: 'markdown' } as UpdatePageDto, user)`.
- **Markdown Output**: `# Base Row Updated` with `Row ID`, `Base Page ID`, `Body Page ID` / `Operation` / `URL` (when `content` updated), and formatted property values.

#### Tool 35: `move_base_row`
- **Scope**: `'write'`
- **Description**: `Reorder a row within a Base or move a card across Board/grouped columns with an optional cell patch.`
- **Input Schema**:
  ```ts
  z.object({
    pageId: z.string().trim().min(1).describe('Base page UUID or slugId'),
    rowId: z.string().uuid().describe('Row UUID to move'),
    afterRowId: z.string().uuid().nullable().optional().describe('Place after this row UUID, or null to move to top'),
    beforeRowId: z.string().uuid().nullable().optional().describe('Place before this row UUID'),
    groupPatch: z.record(z.string(), baseCellPatchValueSchema).optional().describe('Optional cell patch applied atomically during move (e.g. changing Status column)'),
  })
  ```
- **Permissions & Execution**:
  - Requires `afterRowId !== undefined || beforeRowId !== undefined || (groupPatch && Object.keys(groupPatch).length > 0)` (`BadRequestException`).
  - Resolves `groupPatch` property IDs/names & option names and calls `openBaseRowsService.moveRow(..., workspace, user)`.

---

## 4. Base Adaptations to Existing Page Tools (Tools 1–8)

1. **`get_page`**:
   - **Case A — Base Page (`page.isBase === true`)**:
     - Emits `- **Type**: Base` and `- **Is Base**: true` in metadata.
     - Renders Base schema properties, saved views, and a preview of up to `20` rows via `OpenMcpBaseToolsService.renderBasePageOverview(page, authContext)` (falling back gracefully if `OpenBaseModule` is absent in isolated unit tests).
   - **Case B — Document Containing Inline Base Embeds (`{ type: 'base', attrs: { pageId } }`)**:
     - Preserves `<div data-type="base-embed" data-page-id="<pageId>"></div>` in the Markdown body via alphanumeric placeholder token substitution around `jsonToMarkdown`, and lists `- **Embedded Base IDs**: \`<id1>\`, ...` in metadata.
   - **Case C — Linked Base Row Body Page (`!page.isBase && page.parentPageId`)**:
     - Queries `openBaseRowsService.findRowByBodyPage({ bodyPageId: page.id }, workspace, user)`. When `found === true`, adds `- **Parent Base**: <title> (\`<baseId>\`, Slug ID: \`<baseSlugId>\`)` and `- **Base Row ID**: \`<row.id>\`` to metadata and renders `## Row Properties` above `---` and the Markdown body.
2. **`update_page`**:
   - When `page.isBase === true` and `content !== undefined`: throws `BadRequestException('Cannot update Markdown content on a Base page; use create_base_row, update_base_row, or update_base_property to modify Base data, or omit content to update only title/icon.')`.
   - Updating `title` and/or `icon` (with `content === undefined`) on `page.isBase === true` remains permitted.
   - Updating `content` on documents containing `<div data-type="base-embed" data-page-id="..."></div>` round-trips the inline Base atom node cleanly through `markdownToHtml` -> `htmlToJson`.
3. **`list_pages`, `list_child_pages`, `search_pages`**:
   - Includes `- **Type**: Base` (`- **Is Base**: true`) when an item has `isBase === true` (with `search_pages` batch-checking `pages.is_base` for matched page IDs when `item.isBase` is not pre-populated).
4. **`duplicate_page` & `copy_page_to_space`**:
   - When `page.isBase === true`: throws `BadRequestException('Duplicating a Base page directly is not supported; use create_base to create a new Base.')` so `PageService.duplicatePage` never creates an incomplete non-base copy.
