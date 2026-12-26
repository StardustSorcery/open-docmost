---
type: Specification
title: "Open Base (Database Table) Full-Stack Specification"
description: Single Source of Truth specification for apps/server/src/open-base/ and apps/client/src/open-base/ covering parallel TDD boundaries, property schemas, clean-room formula engine, REST endpoints, Socket.IO sync, and UI components.
tags:
  - base
  - database-table
  - formula
  - realtime
  - specification
  - tdd
---

# Open Base (Database Table) Full-Stack Specification

- **Status**: Approved
- **Issue**: `#18`
- **Architecture Decision Record**: [ADR-0002: Clean-Room Open Base Architecture](./adr-0002-open-base-architecture.md)
- **Operational Guide**: [Open Base User & Operational Guide](../guides/guide-open-base.md)
- **License**: GNU AGPL-3.0 (Clean-Room — **NEVER** read, import, copy from, or modify `apps/client/src/ee/**`, `apps/server/src/ee/**`, `packages/ee/**`, or `packages/base-formula/**`)

---

## 1. Module Layout & Parallel TDD Ownership Boundaries

To allow **five parallel TDD slices** (3 backend + 2 frontend) to execute `test-writer` -> `implementer` cycles concurrently with **zero file overlap** and **zero cross-slice file imports**, all files MUST adhere strictly to the directory ownership below.

### 1.1 Backend Directory Ownership (`apps/server/src/open-base/`)

```text
apps/server/src/open-base/
├── open-base.interfaces.ts                           # [FROZEN CONTRACT - Pre-created, read-only for TDD teams]
├── open-base.module.ts                               # [INTEGRATION STAGE ONLY] Aggregates the 3 sub-modules
│
├── formula-realtime/                                 # === SERVER TEAM 1 OWNED SCOPE ===
│   ├── open-base-formula-realtime.module.ts          # @Global() @Module: provides & exports OPEN_BASE_FORMULA_ENGINE, OPEN_BASE_CELL_COERCER, OPEN_BASE_WS_SERVICE, OPEN_BASE_REALTIME_PUBLISHER
│   ├── formula/
│   │   ├── formula-lexer.ts                          # Clean-room tokenizer (numbers, strings, identifiers, operators, parens, commas)
│   │   ├── formula-parser.ts                         # Clean-room recursive-descent AST parser (<=64 depth, <=512 nodes)
│   │   ├── formula-functions.ts                      # Built-in functions (if, ifs, empty, coalesce, string/math/date helpers)
│   │   ├── open-base-formula.service.ts              # Implements IOpenBaseFormulaEngine (prop() lookup, cycle detection, evaluation)
│   │   └── open-base-formula.service.spec.ts
│   ├── coercion/
│   │   ├── open-base-cell-coercer.service.ts         # Implements IOpenBaseCellCoercer (cell validation & column type conversion)
│   │   └── open-base-cell-coercer.service.spec.ts
│   └── realtime/
│       ├── open-base-ws.service.ts                   # Implements IOpenBaseWsService (all 6 BaseRealtimeBridge methods) + IOpenBaseRealtimePublisher
│       └── open-base-ws.service.spec.ts
│
├── schema-views/                                     # === SERVER TEAM 2 OWNED SCOPE ===
│   ├── open-base-schema-views.module.ts              # @Global() @Module: provides & exports OPEN_BASE_ACCESS_SERVICE + controllers/services
│   ├── guards/
│   │   ├── open-base-read-auth.guard.ts              # Optional JWT auth guard populating req.user when credentials exist or passing public share/space context
│   │   └── open-base-read-auth.guard.spec.ts
│   ├── services/
│   │   ├── open-base-access.service.ts               # Implements IOpenBaseAccessService (CASL/PageAccessService + public share/space verification)
│   │   ├── open-base-access.service.spec.ts
│   │   ├── open-base-schema.service.ts               # Base create/convert/info + property create/update/move/delete + template seeding
│   │   ├── open-base-schema.service.spec.ts
│   │   ├── open-base-views.service.ts                # View create/update/delete (blocks deleting last view)
│   │   └── open-base-views.service.spec.ts
│   ├── controllers/
│   │   ├── open-base-schema.controller.ts            # POST /api/bases/{create,convert,info}
│   │   ├── open-base-properties.controller.ts        # POST /api/bases/properties/{create,update,move,delete}
│   │   ├── open-base-views.controller.ts             # POST /api/bases/views/{create,update,delete}
│   │   └── open-base-schema-views.controller.spec.ts
│   ├── repos/
│   │   └── open-base-schema-views.repo.ts            # Kysely queries on `pages`, `baseProperties`, `baseViews`, `baseRows` (seed/scrub/coercion)
│   └── dto/
│       └── open-base-schema-views.dto.ts             # class-validator DTOs for create, convert, info, properties/*, views/*
│
└── rows-export/                                      # === SERVER TEAM 3 OWNED SCOPE ===
    ├── open-base-rows-export.module.ts               # @Module: injects OPEN_BASE_ACCESS_SERVICE, OPEN_BASE_FORMULA_ENGINE, OPEN_BASE_CELL_COERCER, OPEN_BASE_REALTIME_PUBLISHER
    ├── controllers/
    │   ├── open-base-rows.controller.ts              # POST /api/bases/rows/{query,create,update-cells,move,delete}
    │   ├── open-base-export.controller.ts            # POST /api/bases/export-csv (@SkipTransform())
    │   └── open-base-rows-export.controller.spec.ts
    ├── services/
    │   ├── open-base-rows.service.ts                 # Hybrid SQL pushdown + formula evaluation query, jsonb_set_many patch, relation sync, move, batch delete
    │   ├── open-base-rows.service.spec.ts
    │   ├── open-base-export.service.ts               # RFC 4180 CSV serializer honoring visible columns, filters, sorts, formulas, and human-readable labels
    │   └── open-base-export.service.spec.ts
    ├── repos/
    │   └── open-base-rows.repo.ts                    # Kysely queries on `baseRows`, `baseProperties`, `baseViews`, `base_cell_*`, `jsonb_set_many`
    └── dto/
        └── open-base-rows-export.dto.ts              # class-validator DTOs for rows/{query,create,update-cells,move,delete} & export-csv
```

> [!IMPORTANT]
> **Zero Cross-Slice Server Imports Rule**:
> - `formula-realtime/`, `schema-views/`, and `rows-export/` MUST NEVER import files from one another. They share types and DI tokens exclusively via `../open-base.interfaces`.
> - Because `OpenBaseFormulaRealtimeModule` and `OpenBaseSchemaViewsModule` are decorated with `@Global()`, NestJS automatically resolves `OPEN_BASE_FORMULA_ENGINE`, `OPEN_BASE_CELL_COERCER`, `OPEN_BASE_WS_SERVICE`, `OPEN_BASE_REALTIME_PUBLISHER`, and `OPEN_BASE_ACCESS_SERVICE` across all sub-modules once `OpenBaseModule` aggregates them in the Integration Stage.

### 1.2 Frontend Directory Ownership (`apps/client/src/open-base/`)

```text
apps/client/src/open-base/
├── types/
│   └── open-base.types.ts                            # [FROZEN CONTRACT - Pre-created, read-only for TDD teams]
├── index.ts                                          # [INTEGRATION STAGE ONLY] Imports `./data` (registering controller hook) & re-exports public hooks/components
│
├── data/                                             # === CLIENT TEAM 1 OWNED SCOPE ===
│   ├── index.ts                                      # Calls registerOpenBaseControllerHook(useOpenBaseDataController) & exports hooks/services
│   ├── base-api.service.ts                           # Axios API calls via `@/lib/api-client` + Blob download for `/bases/export-csv`
│   ├── base-api.service.test.ts
│   ├── base-query-keys.ts                            # Deterministic TanStack Query key factory (`['open-base', pageId, ...]`)
│   ├── base-queries.ts                               # useBaseQuery, useBaseRowsQuery, useCreateBaseMutation, useConvertPageToBaseMutation, property/row/view mutations
│   ├── base-queries.test.tsx
│   ├── public-context.ts                             # Auto-detects `{ shareId }` from `/share/...` or `{ spaceSlug }` from `/docs/...` when publicContext prop is omitted
│   ├── use-base-realtime-sync.ts                     # Subscribes to `base-<pageId>` via `socketAtom`, patches React Query cache on inbound delta events, manages presence
│   ├── use-base-realtime-sync.test.tsx
│   ├── use-open-base-data-controller.ts              # Implements UseOpenBaseControllerHook (`IOpenBaseController`) + URL `?view=` synchronization
│   └── formula/
│       ├── client-formula-validator.ts               # Lightweight clean-room syntax/prop() validator & live preview evaluator for formula editor popover
│       └── client-formula-validator.test.ts
│
├── components/                                       # === CLIENT TEAM 2 OWNED SCOPE (Part A) ===
│   ├── base-view.tsx                                 # Main `<BaseView />` orchestrator (`BaseViewProps`) using `useOpenBaseController`
│   ├── base-view.module.css
│   ├── base-view.test.tsx
│   ├── base-table-skeleton.tsx                       # `<BaseTableSkeleton />` (`BaseTableSkeletonProps`)
│   ├── toolbar/
│   │   ├── base-toolbar.tsx                          # View tabs, Filter popover, Sort popover, Hide/Order Columns popover, Group-by selector, Search input, CSV Export button, "+ New" row button
│   │   ├── base-filter-builder.tsx
│   │   ├── base-sort-builder.tsx
│   │   └── base-column-visibility-menu.tsx
│   ├── table/
│   │   ├── base-table.tsx                            # Accessible, resizable, draggable column/row grid + multi-row checkbox selection bar (batch delete) + "+ New row" footer
│   │   ├── base-table.module.css
│   │   ├── base-column-header.tsx                    # Type icon, rename, type switcher, options/format/formula config popover, sort/hide/delete actions, width resize handle
│   │   └── base-group-section.tsx                    # Collapsible group header with count badge & per-group "+ New" row action
│   ├── cells/
│   │   ├── base-cell-renderer.tsx                    # Dispatches by `property.type` (`editable` vs read-only, formula error badge, presence ring)
│   │   ├── text-cell.tsx                             # Single/multiline text, URL (safe `http:`/`https:`/`mailto:` validation), Email
│   │   ├── number-cell.tsx                           # Formatted number (`plain`, `commas`, `percent`, `currency`)
│   │   ├── choice-cell.tsx                           # `select`, `multi_select`, `status` (grouped To-do / In progress / Complete pills + inline option creation)
│   │   ├── date-cell.tsx                             # Date / datetime picker (`@mantine/dates` or native/Mantine popover)
│   │   ├── checkbox-cell.tsx                         # Immediate toggle checkbox
│   │   ├── entity-cell.tsx                           # `person` (workspace member picker), `page` (workspace page picker), `relation` (target base row picker)
│   │   └── computed-cell.tsx                         # Read-only `formula` (formatted result or `#CODE!` tooltip) & system metadata cells
│   ├── board/
│   │   └── base-board-view.tsx                       # Kanban/board view (`view.type === 'board'`), grouping cards by `status` / `select` column with drag/move between columns
│   └── drawer/
│       └── base-row-detail-drawer.tsx                # Slide-over record modal/drawer editing all properties vertically, deep-linked with `?row=<rowId>`
│
└── pages/                                            # === CLIENT TEAM 2 OWNED SCOPE (Part B) ===
    ├── base-page.tsx                                 # `<BasePage />` for `/base/:pageId` route in `App.tsx` (both default and named export)
    └── base-page.test.tsx
```

> [!IMPORTANT]
> **Zero Cross-Slice Client Imports Rule**:
> - `data/` MUST NEVER import from `components/` or `pages/`.
> - `components/` and `pages/` MUST NEVER import directly from `../data`. Instead, `<BaseView />` and `<BasePage />` call `useOpenBaseController(params, props.controller)` from `../types/open-base.types`. During Client Team 2 unit tests, tests pass `controller={mockController}` or `<OpenBaseControllerContext.Provider value={mockController}>`. During Integration Stage, `apps/client/src/open-base/index.ts` imports `'./data'` (binding `registerOpenBaseControllerHook`) before exporting UI components.

### 1.3 Integration Stage Core Touchpoints (Post-Submodule TDD Only)

Only the Integration Stage modifies existing core files:

1. **Server Integration Touchpoints**:
   - `apps/server/src/open-base/open-base.module.ts`: Aggregates `OpenBaseFormulaRealtimeModule`, `OpenBaseSchemaViewsModule`, and `OpenBaseRowsExportModule`.
   - `apps/server/src/app.module.ts`: Imports `OpenBaseModule` right after `OpenMcpModule`.
   - `apps/server/src/integrations/environment/license-check.service.ts` (+ `license-check.service.spec.ts`): Adds `'bases'` (`Feature.BASES`) to `OPEN_SOURCE_FEATURES`.
   - `apps/server/src/core/public-space/public-space.controller.ts`: Adds `Feature.BASES` to `PUBLIC_SPACE_FEATURES` (`[Feature.PUBLIC_SPACE_APPEARANCE, Feature.BASES]`) so published public spaces expose `'bases'` in `features`.
   - `apps/server/src/ws/base-realtime.bridge.ts`: In `resolve()`, when `this.loadServiceClass()` returns `null`, resolves fallback `this.moduleRef.get<IOpenBaseWsService>(OPEN_BASE_WS_SERVICE, { strict: false }) ?? null`.
2. **Client Integration Touchpoints**:
   - `apps/client/src/open-base/index.ts`: Side-effect imports `'./data'` and re-exports `BaseView`, `BaseTableSkeleton`, `BasePage`, `useBaseQuery`, `useConvertPageToBaseMutation`, `useCreateBaseMutation`, and types.
   - `apps/client/src/App.tsx`: Rewires `BasePage` lazy import from `@/ee/base/pages/base-page.tsx` to `@/open-base/pages/base-page.tsx` (and imports `@/open-base/data` or via `open-base/index.ts`).
   - `apps/client/src/pages/page/page.tsx`: Rewires `BaseView` import from `@/ee/base/components/base-view` to `@/open-base`.
   - `apps/client/src/features/editor/components/base-embed/base-embed-view.tsx`: Rewires `BaseView`, `BaseTableSkeleton`, and `useBaseQuery` imports from `@/ee/base/...` to `@/open-base`.
   - `apps/client/src/features/editor/components/empty-page/empty-page-get-started.tsx`: Rewires `useConvertPageToBaseMutation` import from `@/ee/base/queries/base-query` to `@/open-base`.
   - `apps/client/src/pages/share/shared-page.tsx` & `apps/client/src/pages/public-space/public-space-page.tsx`: When `data.page.isBase === true`, renders read-only `<BaseView pageId={data.page.id} editable={false} publicContext={{ shareId: data.share.key }} />` (or `{ spaceSlug }`) with static page title instead of `<ReadonlyPageEditor />`.
   - `apps/client/src/open-mcp/open-doc-link-mapper.tsx`: Extends doc-link remapping so any anchor pointing to `https://docmost.com/docs/bases` or `https://docmost.com/docs/user-guide/bases` rewrites cleanly to `https://github.com/StardustSorcery/open-docmost/blob/main/docs/guides/guide-open-base.md`.

### 1.4 Part 2 (Per-Row Linked Rich-Text Docmost Pages) Parallel TDD Ownership Boundaries

Issue `#18` Part 2 (Plan A: Per-Row Linked Rich-Text Docmost Pages) partitions implementation into **two zero-overlap full-slice TDD boundaries** built against the frozen contracts in `apps/server/src/open-base/open-base.interfaces.ts` and `apps/client/src/open-base/types/open-base.types.ts`:

1. **`row-backend` Owned Scope (`apps/server/src/open-base/**`, excluding frozen `open-base.interfaces.ts`)**:
   - `apps/server/src/open-base/rows-export/open-base-rows-export.module.ts` (imports `PageModule` for `PageService` / `PageAccessService`; `DatabaseModule` and `EventEmitterModule` are `@Global()`)
   - `apps/server/src/open-base/rows-export/controllers/open-base-rows.controller.ts` (+ `open-base-rows-export.controller.spec.ts`): adds `POST /api/bases/rows/ensure-page`, `POST /api/bases/rows/page-content`, and `POST /api/bases/rows/by-body-page`
   - `apps/server/src/open-base/rows-export/dto/open-base-rows-export.dto.ts`: DTO validation for `EnsureBaseRowPageDto`, `GetBaseRowPageContentDto`, and `GetBaseRowByBodyPageDto`
   - `apps/server/src/open-base/rows-export/repos/open-base-rows.repo.ts`: `FOR UPDATE` row lock (`findAliveRowByIdForUpdate`), batch alive body-page indicator lookup (`findAliveBodyPageIndicatorsByIds`), full body-page lookup (`findAliveBodyPageById`), reverse row lookup (`findAliveRowByBodyPageId`), primary title sync on `pages`, and child page restriction checks
   - `apps/server/src/open-base/rows-export/services/open-base-rows.service.ts` (+ `open-base-rows.service.spec.ts` & optional `open-base-rows-page-sync.listener.ts`): `"__"` reserved key write rejection, `bodyPage` indicator enrichment across `queryRows`/`createRow`/`updateCells`/`moveRow`, `ensureRowPage`, `getRowPageContent`, `findRowByBodyPage`, bidirectional title sync (`updateCells` <-> `@OnEvent(EventName.PAGE_UPDATED)` + read-time reconciliation), and soft-delete cascade (`deleteRows` -> `PageRepo.removePage` + `@OnEvent(EventName.PAGE_SOFT_DELETED)`)
   - `apps/server/src/open-base/schema-views/**`: guard `POST /api/bases/convert` (`OpenBaseSchemaService.convertPageToBase`) so a child page currently linked as a row's `cells["__pageId"]` cannot be converted into a Base (`BadRequestException`)
   - `apps/server/src/open-base/formula-realtime/**` & `apps/server/src/open-base/open-base.integration.spec.ts`: unit & integration tests verifying `"__pageId"` preservation across column type coercion, property deletion, formula evaluation, and full row-page lifecycle
2. **`row-frontend` Owned Scope (`apps/client/**`, excluding frozen `open-base.types.ts`)**:
   - `apps/client/src/open-base/data/**` (`base-api.service.ts`, `base-query-keys.ts`, `base-queries.ts`, `use-open-base-data-controller.ts`, and `*.test.ts(x)`): API functions & TanStack Query hooks for `ensure-page`, `page-content`, and `by-body-page`, plus `ensureRowBodyPage` & `getRowBodyPageContent` on `IOpenBaseController`
   - `apps/client/src/open-base/components/drawer/base-row-body-editor.tsx` (+ tests): clean-room collaborative TipTap + Hocuspocus & read-only body editor wrapped in a scoped Jotai `<Provider store={drawerStore}>`
   - `apps/client/src/open-base/components/drawer/base-row-detail-drawer.tsx` (+ tests): **`フルページで開く` (`Open as full page`)** header button and **`本文` (`Row body`)** rich-text section below properties
   - `apps/client/src/open-base/components/row-page/base-row-page-header.tsx` (+ `base-row-page-header.module.css` & tests): parent Base back-link + collapsible typed Row Properties editor panel for full-page row views
   - `apps/client/src/open-base/components/table/base-table.tsx`, `apps/client/src/open-base/components/board/base-board-view.tsx`, `apps/client/src/open-base/components/base-view.tsx`, `apps/client/src/open-base/components/test-utils.tsx`, and `apps/client/src/open-base/index.ts` (exporting `BaseRowPageHeader` and row-body hooks; rendering subtle `IconFileText` `"ページ本文あり"` indicator when `row.bodyPage?.hasContent === true`)
   - `apps/client/public/locales/en-US/translation.json` & `apps/client/public/locales/ja-JP/translation.json`
   - `apps/client/src/pages/page/page.tsx`, `apps/client/src/pages/share/shared-page.tsx`, and `apps/client/src/pages/public-space/public-space-page.tsx`: mounting `<BaseRowPageHeader />` when `page.parentPageId` is non-null

> [!IMPORTANT]
> **Zero Server/Client File Overlap**: `row-backend` touches only `apps/server/src/open-base/**` and `row-frontend` touches only `apps/client/**`. Neither team modifies `open-base.interfaces.ts` or `open-base.types.ts`.

---

## 2. Database Schema & Seeding Contract

Open Base reuses the existing PostgreSQL tables and functions from `apps/server/src/database/migrations/20260529T125146-bases.ts` without creating new database migrations:

| Table / Function | Key Columns / Signature | Usage in Open Base |
|---|---|---|
| `pages` | `is_base` (`boolean`), `base_schema_version` (`integer`) | Marks base pages (`is_base = true`); increments `base_schema_version` on property schema mutations |
| `base_properties` | PK `(page_id, id)` (`prp...`), `name`, `type`, `position`, `type_options` (`jsonb`), `is_primary`, `schema_version`, `deleted_at` | Stores ordered schema columns; alive unique index on `(page_id, lower(trim(name)))` |
| `base_rows` | PK `id` (`gen_uuid_v7()`), `page_id`, `cells` (`jsonb`), `position`, `creator_id`, `last_updated_by_id`, `deleted_at` | Stores records; sparse `cells` map keyed by `property.id` (`prp...`) |
| `base_views` | PK `id` (`gen_uuid_v7()`), `page_id`, `name`, `type`, `position`, `config` (`jsonb`) | Stores saved Table & Board view configurations |
| `jsonb_set_many(target, patches)` | `(jsonb, jsonb) -> jsonb` | Atomically patches multiple cell keys; patch value `'null'::jsonb` deletes the key |
| `base_cell_text(cells, prop)` | `(jsonb, text) -> text` | SQL extraction for `text`, `url`, `email`, `select`, `status` filtering & sorting |
| `base_cell_numeric(cells, prop)` | `(jsonb, text) -> numeric` | Safe SQL numeric cast for `number` filtering & sorting |
| `base_cell_timestamptz(cells, prop)` | `(jsonb, text) -> timestamptz` | Exception-safe `plpgsql` timestamp cast for `date` filtering & sorting |
| `base_cell_bool(cells, prop)` | `(jsonb, text) -> boolean` | Safe SQL boolean cast for `checkbox` filtering & sorting |
| `base_cell_array(cells, prop)` | `(jsonb, text) -> jsonb` | Extracts JSONB array for `multi_select`, `person`, `page`, `relation` containment checks |

### 2.1 Default Template Seeding (`create` & `convert`)

1. **Default Status Options Helper**:
   - Generates 3 choice IDs via `generateBaseChoiceId()`:
     - `optTodo`: `{ id: optTodo, name: 'Not started', color: 'gray' }`
     - `optDoing`: `{ id: optDoing, name: 'In progress', color: 'blue' }`
     - `optDone`: `{ id: optDone, name: 'Done', color: 'green' }`
   - Groups:
     - `{ key: 'todo', name: 'To-do', optionIds: [optTodo] }`
     - `{ key: 'in_progress', name: 'In progress', optionIds: [optDoing] }`
     - `{ key: 'complete', name: 'Complete', optionIds: [optDone] }`
   - `defaultOptionId: optTodo`.
2. **Template `'table'` (Default when `template` is omitted or `'table'`)**:
   - **3 Properties** (matching `<BaseTableSkeleton rows={1} columns={3} />` in `base-embed-view.tsx`):
     1. `Title` (`type: 'text'`, `isPrimary: true`)
     2. `Status` (`type: 'status'`, `typeOptions`: default status options above)
     3. `Notes` (`type: 'text'`, `isPrimary: false`)
   - **1 Initial Empty Row**: `cells: {}` (positioned with initial `fractional-indexing-jittered` key).
   - **1 Default View**: `name: 'Table'`, `type: 'table'`, `config: { columnOrder: [p1.id, p2.id, p3.id] }`.
3. **Template `'kanban'`**:
   - **3 Properties**:
     1. `Title` (`type: 'text'`, `isPrimary: true`)
     2. `Status` (`type: 'status'`, `typeOptions`: default status options above)
     3. `Assignee` (`type: 'person'`, `typeOptions: { allowMultiple: true }`)
   - **1 Initial Row**: `cells: { [statusProp.id]: optTodo }`.
   - **2 Views**:
     1. `name: 'Board'`, `type: 'board'`, `config: { groupByPropertyId: statusProp.id, columnOrder: [p1.id, p2.id, p3.id] }`
     2. `name: 'Table'`, `type: 'table'`, `config: { columnOrder: [p1.id, p2.id, p3.id] }`

### 2.2 Per-Row Linked Rich-Text Page Storage (`cells["__pageId"]`) & Metadata Hygiene

1. **Zero-Migration Link Structure**:
   - A row's optional rich-text Docmost page UUID is stored in `base_rows.cells["__pageId"]` (`BASE_ROW_PAGE_ID_CELL_KEY = '__pageId'`).
   - The linked `pages` record MUST satisfy all four relational invariants:
     - `pages.parent_page_id = basePage.id`
     - `pages.space_id = basePage.spaceId`
     - `pages.workspace_id = basePage.workspaceId`
     - `pages.is_base = false`
   - Rows created via `bases/create`, `bases/convert`, or `rows/create` do **not** eagerly insert `pages` rows; the child `pages` row is created lazily on first `POST /api/bases/rows/ensure-page` call.
2. **Strict `"__"` Metadata Key Hygiene**:
   - **Client Mutation Rejection**: Any key starting with `BASE_RESERVED_CELL_KEY_PREFIX` (`"__"`, tested via `isReservedBaseCellKey(key)`) submitted in `CreateBaseRowRequest.cells`, `UpdateBaseRowCellsRequest.cells`, or `MoveBaseRowRequest.groupPatch` MUST throw `BadRequestException('Reserved metadata cell key cannot be written directly')`.
   - **Coercion & Property-Delete Preservation**:
     - `OpenBaseCellCoercerService.coerceColumnCells` reads and emits patches exclusively for `previousProperty.id` (`prp...`), leaving `cells["__pageId"]` untouched.
     - `OpenBaseSchemaViewsRepo.scrubPropertyFromRows` patches `jsonb_set_many(cells, { [propertyId]: null })`, leaving `cells["__pageId"]` untouched.
   - **Iterator Isolation**: Formula evaluation (`OpenBaseFormulaService`), SQL and in-memory filtering/sorting, full-row search (`filterAndSearchRows`), and CSV export (`OpenBaseExportService`) iterate strictly over `IBaseProperty` definitions (`prp...`) and MUST ignore any key starting with `"__"`.
   - **Cross-Page Integrity Guard**: Every server read, title update, or delete cascade following `row.cells["__pageId"]` MUST filter by `pages.workspace_id = workspace.id AND pages.parent_page_id = basePage.id AND pages.is_base = false`. Furthermore, `POST /api/bases/convert` MUST reject converting `page` into a Base (`BadRequestException('Cannot convert a base row body page into a base')`) if `page.parentPageId` is non-null and an alive `base_rows` record in `page.parentPageId` has `cells->>'__pageId' = page.id`.
3. **Deterministic `hasContent` Predicate (`computeBodyPageHasContent`)**:
   - A linked row body page has `hasContent = true` if and only if:
     1. `btrim(coalesce(pages.text_content, '')) <> ''` (non-whitespace plain text exists), **OR**
     2. `pages.content` (`jsonb`) contains meaningful non-empty ProseMirror block content (for example images, tables, attachments, callouts, dividers, code blocks, drawings, or multiple paragraphs) rather than `NULL` or a single empty paragraph/heading (`{ "type": "doc", "content": [{ "type": "paragraph" }] }`).
   - In SQL (`findAliveBodyPageIndicatorsByIds`), this is computed directly inside PostgreSQL without transferring `pages.ydoc` or `pages.content` blobs over the wire:
     ```sql
     (
       length(btrim(coalesce(p.text_content, ''))) > 0
       OR (
         jsonb_typeof(p.content->'content') = 'array'
         AND (
           jsonb_array_length(p.content->'content') > 1
           OR (
             jsonb_array_length(p.content->'content') = 1
             AND (
               coalesce(p.content->'content'->0->>'type', 'paragraph') <> 'paragraph'
               OR (
                 jsonb_typeof(p.content->'content'->0->'content') = 'array'
                 AND jsonb_array_length(p.content->'content'->0->'content') > 0
               )
             )
           )
         )
       )
     ) AS has_content
     ```
4. **Sidebar Tree, Breadcrumbs & Subtree Inheritance**:
   - Because linked row pages are standard child `pages` (`parent_page_id = basePage.id`, `is_base = false`), `PageService.getSidebarPages` (`PageRepo.withHasChildren`) automatically marks the parent Base node expandable in `SpaceTree`. Expanding the Base node lists its linked row pages (`<IconFileDescription />` or custom emoji) in fractional `position` order, `PageHeader` / `DocsBreadcrumbs` renders `Parent Base / Row Title`, trashing/restoring or moving the parent Base cascades across all row pages automatically, and public space / subtree share (`includeSubPages: true`) recursive CTEs include unrestricted row pages natively.

---

## 3. Property Types, Cell Validation & Coercion Rules

### 3.1 Property Type Catalog (`17` Types = `12` Editable + `1` Formula + `4` System)

| Type | Stored `cells[propId]` JSON Type | Validation & Normalization Rules (`IOpenBaseCellCoercer`) |
|---|---|---|
| `text` | `string` (omitted when `""` or `null`) | `typeof v === 'string'`; `""` or `null` -> `null` (deletes key); max `50_000` chars |
| `number` | `number` | Finite number (`Number.isFinite(v)`); numeric string coerced if unambiguous; `null` or `""` -> `null` |
| `select` | `string` (`opt...`) | Must match an existing `option.id` (or exact option `name`, normalized to `option.id`) in `typeOptions.options`; `null` or `""` -> `null` |
| `multi_select` | `string[]` (`opt...[]`) | Array of valid `option.id` values (deduplicated, preserving order); `[]` or `null` -> `null` |
| `status` | `string` (`opt...`) | Must match an existing `option.id` in `typeOptions.options`; `null` or `""` -> `null` |
| `date` | `string` (ISO date `YYYY-MM-DD` or ISO datetime) | Valid calendar date parseable by `Date.parse` & matching `/^\d{4}-\d{2}-\d{2}(T.*)?$/` (reject invalid dates like `2024-02-31`); `null` or `""` -> `null` |
| `checkbox` | `boolean` | `true` or `false`; `null` -> `null` (treated as `false` when read) |
| `url` | `string` | Trimmed string (max `2048` chars); **reject** dangerous schemes (`javascript:`, `data:`, `vbscript:`) with `BadRequestException`; `""` or `null` -> `null` |
| `email` | `string` | Trimmed string (max `320` chars); `""` or `null` -> `null` |
| `person` | `string[]` (UUIDs) | Deduplicated UUID array (if `allowMultiple === false`, max length `1`); `[]` or `null` -> `null` |
| `page` | `string[]` (UUIDs) | Deduplicated UUID array (if `allowMultiple === false`, max length `1`); `[]` or `null` -> `null` |
| `relation` | `string[]` (UUIDs) | Deduplicated `base_rows.id` UUID array (if `allowMultiple === false`, max length `1`); `[]` or `null` -> `null` |
| `formula` | *(not stored in `cells`)* | Direct writes via `rows/create` or `rows/update-cells` throw `BadRequestException` |
| `created_time` | *(derived from `row.createdAt`)* | Direct writes throw `BadRequestException` |
| `last_edited_time` | *(derived from `row.updatedAt`)* | Direct writes throw `BadRequestException` |
| `created_by` | *(derived from `row.creatorId`)* | Direct writes throw `BadRequestException` |
| `last_edited_by` | *(derived from `row.lastUpdatedById`)* | Direct writes throw `BadRequestException` |

### 3.2 Safe Type Conversion Coercion Matrix (`coerceColumnCells`)

When `POST /api/bases/properties/update` changes `property.type`:
1. Primary column guard: if `property.isPrimary === true` and `nextType !== 'text'`, throw `BadRequestException('Primary property type cannot be changed')`.
2. Target is computed/system (`formula`, `created_time`, `last_edited_time`, `created_by`, `last_edited_by`): emit `{ rowId, patch: null }` for every row containing `cells[property.id]`.
3. Target is `text`, `url`, or `email`:
   - `number` / `boolean` -> `String(val)` (for `url`, clear if scheme is invalid/dangerous).
   - `select` / `status` -> lookup `option.name` from `previousProperty.typeOptions.options` (else `null`).
   - `multi_select` -> join matched `option.name` values with `", "` (else `null`).
   - `date` -> keep ISO string.
   - `person` / `page` / `relation` -> `null`.
4. Target is `number`:
   - `number` -> keep.
   - `checkbox` -> `true ? 1 : 0`.
   - `text` -> strip commas/currency/percent symbols cleanly (`val.trim().replace(/[,$%\s]/g, '')`), parse via `Number(...)`; keep if non-empty & `Number.isFinite`, else `null`.
   - Any other type -> `null`.
5. Target is `checkbox`:
   - `checkbox` -> keep.
   - `number` -> `val !== 0`.
   - `text` -> `'true' | '1' | 'yes' | 'y' | 'on'` (case-insensitive) -> `true`; `'false' | '0' | 'no' | 'n' | 'off'` -> `false`; else `null`.
   - Any other type -> `null`.
6. Target is `date`:
   - `date` -> keep.
   - `text` -> if valid ISO calendar date/timestamp, keep normalized ISO string; else `null`.
   - Any other type -> `null`.
7. Target is `select` or `multi_select`:
   - From `select` / `status` / `multi_select`: carry over existing `options` when `nextTypeOptions?.options` is not explicitly supplied; wrap scalar `[optId]` for `multi_select` or pick `optIds[0] ?? null` for `select`.
   - From `text`: split comma-separated tokens (for `multi_select`) or take whole trimmed string (for `select`), match case-insensitively against `options` or auto-create up to `100` new `BaseSelectOption` entries (`generateBaseChoiceId()`, rotating `BASE_OPTION_COLORS`), and map to `option.id` / `option.id[]`.
   - Any other type -> `null`.
8. Target is `status`:
   - Ensure `updatedTypeOptions` has valid `options` and 3 canonical `groups` (`todo`, `in_progress`, `complete`), seeding defaults if missing. Match existing option names case-insensitively where possible; otherwise clear incompatible cell values to `null`.

---

## 4. Clean-Room Formula Engine Specification (`formula-realtime/formula/`)

### 4.1 Grammar & Operator Precedence

```text
Expression   := OrExpr
OrExpr       := AndExpr ( ('||' | 'or') AndExpr )*
AndExpr      := EqualityExpr ( ('&&' | 'and') EqualityExpr )*
EqualityExpr := RelExpr ( ('==' | '!=') RelExpr )*
RelExpr      := AddExpr ( ('<' | '<=' | '>' | '>=') AddExpr )*
AddExpr      := MulExpr ( ('+' | '-') MulExpr )*
MulExpr      := UnaryExpr ( ('*' | '/' | '%') UnaryExpr )*
UnaryExpr    := ('-' | '+' | '!' | 'not') UnaryExpr | PrimaryExpr
PrimaryExpr  := NumberLiteral
              | StringLiteral
              | BooleanLiteral ('true' | 'false')
              | NullLiteral ('null')
              | Identifier '(' ArgList? ')'
              | '(' Expression ')'
```

### 4.2 Evaluation Semantics & Built-in Functions

1. **Complexity Limits**:
   - Expression length `> 4096` chars, recursion depth `> 64`, or AST node count `> 512` returns `{ __formulaError: true, code: '#SYNTAX!', message: 'Formula exceeds complexity limit' }`.
   - Empty or whitespace-only expression evaluates to `null`.
2. **`prop("Property Name")`**:
   - Requires 1 string literal (or string-evaluated) argument; lookup against alive `properties` using `p.name.trim().toLowerCase() === arg.trim().toLowerCase()`.
   - Missing property -> `{ __formulaError: true, code: '#REF!', message: 'Unknown property: <name>' }`.
   - Cycle detection: track active evaluation stack `visitingIds: Set<string>`. Re-entering an in-progress formula ID immediately returns `{ __formulaError: true, code: '#CYCLE!', message: 'Circular reference detected' }`.
   - Value mapping:
     - `select` / `status` -> resolved `option.name` (`string | null`)
     - `multi_select` -> `string[]` of resolved `option.name`s (`[]` when unset)
     - `checkbox` -> `Boolean(cells[p.id])`
     - `number` -> `typeof cells[p.id] === 'number' ? cells[p.id] : null`
     - `text` / `url` / `email` / `date` -> `typeof cells[p.id] === 'string' ? cells[p.id] : null`
     - `person` -> `string[]` of user display names (if `context.userNamesById` has entries) or user IDs (`[]` when unset)
     - `page` -> `string[]` of page titles (if `context.pageTitlesById` has entries) or page IDs
     - `relation` -> `string[]` of target row titles (if `context.relationTitlesByRowId` has entries) or row IDs
     - `created_time` -> ISO string of `row.createdAt`
     - `last_edited_time` -> ISO string of `row.updatedAt`
     - `created_by` -> `context.userNamesById?.get(row.creatorId) ?? row.creatorId ?? null`
     - `last_edited_by` -> `context.userNamesById?.get(row.lastUpdatedById) ?? row.lastUpdatedById ?? null`
3. **Error Propagation**:
   - Any operator or eager function receiving a `FormulaErrorValue` propagates the first error unchanged.
   - `if(cond, thenBranch, elseBranch)` and `ifs(...)` evaluate branches **lazily**: if `cond` is truthy, `elseBranch` is NOT evaluated (so `if(prop("Count") > 0, prop("Total") / prop("Count"), 0)` never triggers `#DIV/0!` when `Count` is `0` or `null`).
   - Short-circuit `&&`/`and` and `||`/`or` also evaluate their right operand lazily.
4. **Built-in Functions (Case-Insensitive Names)**:
   - **Logic & Null**: `if(cond, a, b)`, `ifs(c1, v1, ..., [default])`, `and(a, b, ...)`, `or(a, b, ...)`, `not(x)`, `empty(x)` (`true` iff `x === null || x === '' || (Array.isArray(x) && x.length === 0)`), `coalesce(a, b, ...)`.
   - **Math**: `round(n, [precision=0])`, `floor(n)`, `ceil(n)`, `abs(n)`, `min(a, ...)`, `max(a, ...)`, `sum(a, ...)`, `pow(base, exp)`, `sqrt(n)` (`n < 0` -> `#ERROR!`), `mod(a, b)` (`b === 0` -> `#DIV/0!`), `toNumber(x)`, `pi()`, `e()`.
   - **String & List**: `concat(a, ...)`, `join(sep, ...)` (flattens `string[]` arguments), `length(x)` (string length or array length; `0` for `null`), `lower(s)`, `upper(s)`, `trim(s)`, `contains(haystack, needle)` (substring check on string OR element check on `string[]`), `startsWith(s, prefix)`, `endsWith(s, suffix)`, `replace(s, search, replacement)` (first literal match), `replaceAll(s, search, replacement)` (all literal matches via `split(search).join(replacement)` — no RegExp), `slice(s, start, [end])`, `toString(x)` / `format(x)`.
   - **Date**: `now()`, `today()`, `dateBetween(d1, d2, unit)` (`unit` in `'years' | 'months' | 'days' | 'hours' | 'minutes' | 'seconds'`), `dateAdd(d, amount, unit)`, `dateSubtract(d, amount, unit)`, `formatDate(d, pattern)` (`YYYY`, `MM`, `DD`, `HH`, `mm`, `ss`), `year(d)`, `month(d)`, `day(d)`.

---

## 5. REST Endpoints Contract (`/api/bases/*`)

All endpoints use `@Post(...)` and `@HttpCode(HttpStatus.OK)` (`200`).
- **Mutation endpoints** require `@UseGuards(JwtAuthGuard)` and `@OAuthScope('write')`.
- **Read endpoints** (`/api/bases/info`, `/api/bases/rows/query`, `/api/bases/export-csv`) use `@UseGuards(OpenBaseReadAuthGuard)` and `@OAuthScope('read')`.

### 5.1 Base Lifecycle & Schema (`schema-views/`)

1. **`POST /api/bases/create`** (`CreateBaseRequest -> IBaseCreateResponse`):
   - Requires at least one of `parentPageId` or `spaceId` (else `BadRequestException`).
   - If `parentPageId` is provided: loads parent page (`!deletedAt`, `workspaceId === workspace.id`), checks `pageAccessService.validateCanEdit(parentPage, user)`, and sets `spaceId = parentPage.spaceId`.
   - Else (`spaceId` root creation): loads space (`!deletedAt`, `workspaceId === workspace.id`) and checks `pageAccessService.validateCanCreate(spaceId, user)`.
   - Inside `executeTx`: calls `pageService.create(user.id, workspace.id, { spaceId, parentPageId, title: dto.title ?? '', icon: dto.icon }, trx, true)`, sets `base_schema_version = 1`, seeds template properties/row/views (`dto.template ?? 'table'`).
   - Publishes `base:updated` / `EventName.BASE_CREATED` and returns `IBaseCreateResponse` (`{ id, slugId, spaceId, parentPageId, title, icon, isBase: true, baseSchemaVersion: 1, defaultViewId, properties, views }`).
2. **`POST /api/bases/convert`** (`ConvertPageToBaseRequest -> IBaseConvertResponse`):
   - Validates `page` exists (`!deletedAt`, `workspaceId === workspace.id`) and `pageAccessService.validateCanEdit(page, user)`.
   - Rejects if `page.isBase === true` (`BadRequestException('Page is already a base')`) or if `page.textContent?.trim()` is non-empty (`BadRequestException('Only empty pages can be converted to a base')`).
   - Inside `executeTx`: updates `pages` (`is_base = true`, `base_schema_version = 1`, `content = null`, `text_content = null`, `ydoc = null`), seeds template properties/row/views (`dto.template ?? 'table'`), publishes realtime event, returns `IBaseConvertResponse`.
3. **`POST /api/bases/info`** (`GetBaseInfoRequest -> IBaseInfoResponse`):
   - Resolves base `page` by UUID `pages.id` or 10-char `pages.slugId` (`is_base = true`, `deleted_at IS NULL`, else `NotFoundException('Base not found')`).
   - Calls `openBaseAccessService.resolveReadAccess(page.id, workspace, reqUser, { shareId: dto.shareId, spaceSlug: dto.spaceSlug })`.
   - Loads alive `base_properties` (`ORDER BY position COLLATE "C" ASC, id ASC`) and `base_views` (`ORDER BY position COLLATE "C" ASC, id ASC`).
   - Resolves `members` and `pages`:
     - Authenticated workspace access: active space/workspace members (`{ id, name, avatarUrl, email }`) and accessible pages in `page.spaceId` (`{ id, slugId, title, icon, spaceId, isBase }`, up to `200`).
     - Public share / public space access (`isPublicAccess === true`): `permissions: { canView: true, canEdit: false }`, `members` restricted strictly to `{ id, name, avatarUrl }` (no `email`) for user IDs actually referenced in this base's rows, and `pages` restricted to pages within the same share/public space.
4. **`POST /api/bases/properties/create`** (`CreateBasePropertyRequest -> IBasePropertyMutationResponse`):
   - Requires `canEdit`. Generates `id = generateBasePropertyId()`.
   - Validates unique trimmed case-insensitive `name` (`ConflictException` if explicit `name` collides; auto-generates unique `<TypeLabel> <N>` when `name` is omitted).
   - Normalizes choice IDs (`generateBaseChoiceId()`) on `select`/`multi_select`/`status`; validates formula syntax via `OPEN_BASE_FORMULA_ENGINE.parseAndValidate` when `type === 'formula'` (`BadRequestException` on `#SYNTAX!`).
   - Computes `position` via `fractional-indexing-jittered`, inserts `base_properties`, increments `pages.base_schema_version`, broadcasts `base:property:created`, returns `{ property, baseSchemaVersion }`.
5. **`POST /api/bases/properties/update`** (`UpdateBasePropertyRequest -> IBasePropertyMutationResponse`):
   - Requires `canEdit`. Finds alive property `(pageId, propertyId)` (`NotFoundException` if absent).
   - Checks unique case-insensitive `name` (`ConflictException` on duplicate).
   - Blocks changing `type` of `isPrimary === true` property away from `'text'`.
   - When `type === 'formula'` (or converting to `'formula'`), validates syntax & checks that the property graph has no `#CYCLE!` (`BadRequestException` on syntax error or self/mutual cycle).
   - When `type` changes, runs `OPEN_BASE_CELL_COERCER.coerceColumnCells` across alive rows in transaction and applies resulting patches via `jsonb_set_many`.
   - Increments `property.schemaVersion` and `pages.base_schema_version`, broadcasts `base:property:updated`, returns `{ property, baseSchemaVersion, coercedRowCount }`.
6. **`POST /api/bases/properties/move`** (`MoveBasePropertyRequest -> IBasePropertyMoveResponse`):
   - Requires `canEdit`. Updates `base_properties.position` between `beforePropertyId` and `afterPropertyId` (and updates `view.config.columnOrder` if `viewId` is provided), broadcasts `base:property:reordered`, returns `{ property, position }`.
7. **`POST /api/bases/properties/delete`** (`DeleteBasePropertyRequest -> IBasePropertyDeleteResponse`):
   - Requires `canEdit`. Rejects deleting `isPrimary === true` (`BadRequestException('Primary property cannot be deleted')`).
   - Soft-deletes `base_properties` (`deleted_at = now()`), removes key `propertyId` from alive `base_rows.cells` (`cells - $propertyId`), cleans stale `propertyId` references from `base_views.config` (`columnOrder`, `hiddenPropertyIds`, `filters`, `sorts`, `groupByPropertyId`), increments `pages.base_schema_version`, broadcasts `base:property:deleted`, returns `{ deletedPropertyId, baseSchemaVersion }`.

### 5.2 Views CRUD (`schema-views/`)

8. **`POST /api/bases/views/create`** (`CreateBaseViewRequest -> IBaseViewMutationResponse`):
   - Requires `canEdit`. Defaults `type = 'table'`, `name = type === 'board' ? 'Board' : 'Table'` (with numeric suffix if needed), computes fractional `position`, inserts `base_views`, broadcasts `base:view:created`, returns `{ view }`.
9. **`POST /api/bases/views/update`** (`UpdateBaseViewRequest -> IBaseViewMutationResponse`):
   - Requires `canEdit`. Updates `name`, `type`, shallow-merged `config` (validating column widths `80..800`, valid filter operators, sort directions `'asc' | 'desc'`), and optional fractional move (`afterViewId` / `beforeViewId`), broadcasts `base:view:updated`, returns `{ view }`.
10. **`POST /api/bases/views/delete`** (`DeleteBaseViewRequest -> IBaseViewDeleteResponse`):
    - Requires `canEdit`. Counts existing views for `pageId`; if `count <= 1`, throws `BadRequestException('Cannot delete the last view of a base')`. Deletes `base_views` row, broadcasts `base:view:deleted`, returns `{ deletedViewId }`.

### 5.3 Rows, Cell Patching & CSV Export (`rows-export/`)

11. **`POST /api/bases/rows/query`** (`QueryBaseRowsRequest -> IBaseRowsQueryResponse`):
    - Resolves read access via `OPEN_BASE_ACCESS_SERVICE.resolveReadAccess`.
    - Effective query state: uses request `filters` / `filterConjunction` / `sorts` / `groupByPropertyId` when provided; otherwise falls back to `view.config` when `viewId` is provided.
    - Pagination defaults: `limit = 100` (clamped `1..1000`), `offset = 0` (`>= 0`). If `rowId` is specified, filters to that single alive row (`id = rowId`).
    - Evaluates `computedCells` for every returned row via `OPEN_BASE_FORMULA_ENGINE.evaluateRowFormulas`.
    - Resolves `creator` and `lastUpdatedBy` user summaries (`{ id, name, avatarUrl }`) and `relationTitles` (`Record<rowId, { id, pageId, title }>`) for any `'relation'` cell values in the returned page (filtering target bases by workspace & access).
    - Computes `groups: IBaseRowGroupSummary[]` whenever `groupByPropertyId` references an alive property.
12. **`POST /api/bases/rows/create`** (`CreateBaseRowRequest -> IBaseRowMutationResponse`):
    - Requires `canEdit`. Validates each entry in `dto.cells` via `OPEN_BASE_CELL_COERCER.normalizeAndValidateCellPatch` against alive editable `base_properties` (unknown/deleted/computed property ID -> `BadRequestException`).
    - Computes fractional `position` (appending at end when `afterRowId` & `beforeRowId` omitted), inserts into `base_rows` (`creatorId: user.id`, `lastUpdatedById: user.id`), syncs bidirectional `'relation'` links if `syncedPropertyId` is set, evaluates `computedCells`, broadcasts `base:row:created`, returns `{ row }`.
13. **`POST /api/bases/rows/update-cells`** (`UpdateBaseRowCellsRequest -> IBaseRowMutationResponse`):
    - Requires `canEdit`. Validates alive row `(dto.rowId, dto.pageId)` (`NotFoundException` if absent) and validates all patch entries via `OPEN_BASE_CELL_COERCER.normalizeAndValidateCellPatch`.
    - Executes atomic PostgreSQL update:
      `UPDATE base_rows SET cells = jsonb_set_many(cells, $patches::jsonb), last_updated_by_id = $userId, updated_at = now() WHERE id = $rowId AND page_id = $pageId AND deleted_at IS NULL RETURNING *`.
    - Syncs bidirectional `'relation'` updates if any patched property has `syncedPropertyId`.
    - Evaluates `computedCells`, broadcasts `base:row:updated`, returns `{ row }`.
14. **`POST /api/bases/rows/move`** (`MoveBaseRowRequest -> IBaseRowMutationResponse`):
    - Requires `canEdit`. Computes new fractional `position` between `beforeRowId` and `afterRowId` (and atomically applies optional `groupPatch` via `jsonb_set_many` when dragging a row across grouped/board columns), evaluates `computedCells`, broadcasts `base:row:reordered`, returns `{ row }`.
15. **`POST /api/bases/rows/delete`** (`DeleteBaseRowsRequest -> IBaseRowsDeleteResponse`):
    - Requires `canEdit`. Normalizes target IDs from `dto.rowIds ?? (dto.rowId ? [dto.rowId] : [])` (`BadRequestException` if empty or `> 500` IDs).
    - Soft-deletes matching alive rows (`deleted_at = now()`, `last_updated_by_id = user.id`, `updated_at = now()`) scoped to `page_id = dto.pageId`, cleans reciprocal `syncedPropertyId` relation arrays if applicable, broadcasts `base:rows:deleted`, returns `{ deletedRowIds, deletedCount }`.
16. **`POST /api/bases/export-csv`** (`ExportBaseCsvRequest -> raw text/csv`):
    - Decorated with **`@SkipTransform()`** (matching `exemptEndpoints` in `apps/client/src/lib/api-client.ts:17`).
    - Resolves read access via `OPEN_BASE_ACCESS_SERVICE.resolveReadAccess`.
    - Determines ordered columns (`visiblePropertyIds` if provided, else `view.config.columnOrder` minus `view.config.hiddenPropertyIds`, else all alive properties in `position` order).
    - Queries all matching alive rows honoring `filters`, `filterConjunction`, `sorts`, and `search`, evaluates formulas, and formats RFC 4180 CSV (`\r\n` line endings, header row of property `name`s, `"..."` quoting with `""` escaping whenever a value contains `,`, `"`, `\r`, `\n`, or leading/trailing whitespace).
    - Sets response headers matching `ExportController`:
      - `Content-Type: text/csv; charset=utf-8`
      - `Content-Disposition: attachment; filename="${encodeURIComponent(sanitizeFileName(page.title || 'untitled-base', { preserveSpaces: true }) + '.csv')}"`
    - Logs `AuditEvent.PAGE_EXPORTED` when exported by an authenticated user.

### 5.4 Per-Row Rich-Text Body Endpoints, Sync & Delete Cascade (`rows-export/`)

#### Row Enrichment (`IBaseRow.bodyPage`) Across Queries & Mutations
- `hydrateRow` / `buildBaseRowResponse` in `OpenBaseRowsService` MUST enrich **every** returned and Socket.IO-broadcast `IBaseRow` (in `queryRows`, `createRow`, `updateCells`, `moveRow`, `ensureRowPage`, and `@OnEvent` broadcasts) with `bodyPage: IBaseRowBodyPageIndicator | null` (`{ id: string; slugId: string; hasContent: boolean } | null`).
- Enrichment extracts candidate `cells["__pageId"]` strings matching UUID syntax (`isUuid`), batch-queries `pages` (`WHERE workspace_id = $workspaceId AND parent_page_id = $basePageId AND is_base = false AND deleted_at IS NULL AND id = ANY($ids::uuid[])`) computing `has_content` in SQL without fetching `ydoc`/`content`, and sets `bodyPage = null` when unlinked or when the child page is soft-deleted (or restricted from the caller). Ensuring `updateCells` and `moveRow` also attach `bodyPage` guarantees client React Query cache updates never clobber `row.bodyPage` to `undefined`.

#### Endpoints
17. **`POST /api/bases/rows/ensure-page`** (`EnsureBaseRowPageRequest -> IBaseRowEnsurePageResponse`):
    - Guards: `@UseGuards(JwtAuthGuard)` and `@OAuthScope('write')`.
    - Validates edit access on `basePage` via `OPEN_BASE_ACCESS_SERVICE.requireEditAccess(dto.pageId, workspace, user)` (rejects locked bases and read-only users).
    - Loads alive `properties` (locating `primaryProp = properties.find((p) => p.isPrimary)`) and space `slug`.
    - Executes inside a Kysely transaction (`executeTx`):
      1. Acquires a row-level lock on `base_rows`: `SELECT * FROM base_rows WHERE page_id = $basePageId AND id = $rowId AND deleted_at IS NULL FOR UPDATE` (`NotFoundException('Row not found')` if absent).
      2. Reads `existingPageId = lockedRow.cells['__pageId']`. If `isUuid(existingPageId)`, queries `pages` (`id = existingPageId`, `workspace_id = workspace.id`, `parent_page_id = basePage.id`, `is_base = false`, `deleted_at IS NULL`, selecting `id, slug_id, title, icon, space_id, content, text_content`).
      3. If an alive child page exists, returns `{ page: summary, row, created: false }` without creating a duplicate page.
      4. Otherwise (unlinked, or previous child page was trashed), determines initial title `initialTitle = primaryProp && typeof lockedRow.cells[primaryProp.id] === 'string' ? lockedRow.cells[primaryProp.id] : ''`, calls `pageService.create(user.id, workspace.id, { spaceId: basePage.spaceId, parentPageId: basePage.id, title: initialTitle }, trx, false)`, and atomically patches `base_rows.cells` inside `trx` via `jsonb_set_many(cells, '{"__pageId":"<newPage.id>"}')` (`last_updated_by_id = user.id`, `updated_at = now()`).
    - Hydrates `row` (`computedCells` + `bodyPage: { id, slugId, hasContent }`). When `created === true`, broadcasts `base:row:updated` (`{ row, rowId: row.id, cellsPatch: { __pageId: createdPage.id } }`) to `base-${basePage.id}` and returns `{ page: summary, row, created: true }`.
18. **`POST /api/bases/rows/page-content`** (`GetBaseRowPageContentRequest -> IBaseRowPageContentResponse`):
    - Guards: `@UseGuards(OpenBaseRowsReadAuthGuard)` and `@OAuthScope('read')` (supports authenticated session/token, `shareId`, and `spaceSlug`).
    - Performs **zero database writes**.
    - Calls `OPEN_BASE_ACCESS_SERVICE.resolveReadAccess(dto.pageId, workspace, user, { shareId: dto.shareId, spaceSlug: dto.spaceSlug })`.
    - Loads alive row `(access.page.id, dto.rowId)` (`NotFoundException('Row not found')` if absent). If `cells["__pageId"]` is unset or not a valid UUID, returns `{ page: null }`.
    - Loads alive child page (`id = linkedPageId`, `workspace_id = workspace.id`, `parent_page_id = access.page.id`, `is_base = false`, `deleted_at IS NULL`) including `content`, `textContent`, and `spaceSlug`. If missing, or if child page has a `page_access` restriction denying the caller (or any restriction when `access.isPublicAccess === true`), returns `{ page: null }`.
    - Computes `canOpenFullPage`: `false` only when `access.isPublicAccess && Boolean(access.share) && !access.share.includeSubPages`; otherwise `true`.
    - Returns `{ page: { id, slugId, title, icon, spaceId, spaceSlug, hasContent, content, canOpenFullPage } }`.
19. **`POST /api/bases/rows/by-body-page`** (`GetBaseRowByBodyPageRequest -> IBaseRowByBodyPageResponse`):
    - Guards: `@UseGuards(OpenBaseRowsReadAuthGuard)` and `@OAuthScope('read')`.
    - Resolves `bodyPage` by UUID `id` or 10-char `slugId` in `workspace.id` (`deleted_at IS NULL`).
    - Returns `{ found: false }` (`200 OK`) whenever:
      - `bodyPage` does not exist, `bodyPage.isBase === true`, or `bodyPage.parentPageId === null`;
      - `parentPage` (`id = bodyPage.parentPageId`) does not exist, is soft-deleted, or `parentPage.isBase !== true`;
      - Caller lacks read access to `parentPage` (`resolveReadAccess` throws `ForbiddenException` / `NotFoundException`) or lacks view access to `bodyPage`;
      - No alive `base_rows` record in `parentPage.id` matches `cells->>'__pageId' = bodyPage.id` (e.g., an ordinary subpage created under a Base via the sidebar `+` action or a page whose row was deleted).
    - When matched:
      - Loads alive `properties` of `parentPage.id`; reconciles `row.cells[primaryProp.id]` with `bodyPage.title` if `bodyPage.updatedAt >= row.updatedAt` and normalized titles differ.
      - Hydrates `row`, `relationTitles`, `basePage` (`IBasePageMetadata` including `spaceSlug`), `permissions` (`{ canView: true, canEdit: access.canEdit && canEditBodyPage, hasRestriction: access.hasRestriction }`), `workspaceMembers` (active space members for authenticated users; strictly referenced-only `{ id, name, avatarUrl }` with **no `email`** when `access.isPublicAccess === true`), and `candidatePages` (accessible space pages or public-scoped pages).
      - Returns `{ found: true, basePage, row, properties, relationTitles, workspaceMembers, candidatePages, permissions }`.

#### Bidirectional Title Synchronization & Live `hasContent` Broadcast
1. **Row Primary Cell -> Linked `pages.title`**:
   - In `OpenBaseRowsService.updateCells` (and `moveRow` when `groupPatch` is present), if the Base's primary property (`isPrimary === true`) is included in the normalized patches and the updated row has a valid UUID in `cells["__pageId"]`:
     - Compute `nextPageTitle = typeof normalizedPatches[primaryProp.id] === 'string' ? normalizedPatches[primaryProp.id] : ''`.
     - Update `pages` (`SET title = nextPageTitle, last_updated_by_id = user.id, updated_at = now() WHERE id = linkedPageId AND parent_page_id = basePage.id AND workspace_id = workspace.id AND is_base = false AND deleted_at IS NULL`) only if `pages.title !== nextPageTitle`, and emit `EventName.PAGE_UPDATED` (`{ pageIds: [linkedPageId], workspaceId: workspace.id }`).
2. **Linked `pages.title` & Body Edits -> `base_rows.cells[primaryPropId]` + `base:row:updated`**:
   - `rows-export/` registers an `@OnEvent(EventName.PAGE_UPDATED)` handler receiving `{ pageIds?: string[]; workspaceId?: string }` (note: `PageService.update` calls `pageRepo.updatePage` without `workspaceId`, so the handler MUST look up `pages` by `id`/`slugId` without requiring `payload.workspaceId` to be defined).
   - For each updated alive page where `is_base = false` and `parent_page_id` points to an alive Base (`parent.is_base = true`, `parent.deleted_at IS NULL`), locate any alive `base_rows` row on `parent.id` with `cells->>'__pageId' = bodyPage.id`:
     - Let `desiredCell: string | null = (bodyPage.title ?? '').length === 0 ? null : bodyPage.title!`.
     - Let `currentCell: string | null = primaryProp && typeof row.cells[primaryProp.id] === 'string' && row.cells[primaryProp.id].length > 0 ? (row.cells[primaryProp.id] as string) : null`.
     - If `primaryProp && desiredCell !== currentCell`, atomically patch `base_rows.cells` via `jsonb_set_many(cells, { [primaryProp.id]: desiredCell })` (`last_updated_by_id = bodyPage.lastUpdatedById ?? row.lastUpdatedById`). Because no DB write occurs when `desiredCell === currentCell`, there is zero cyclic loop with `updateCells`.
     - Hydrate the row (re-evaluating `computedCells` and recomputing `bodyPage.hasContent`, which also captures Hocuspocus `PersistenceExtension.onStoreDocument` flushes!) and publish `base:row:updated` to `base-${parent.id}`.
3. **Read-Time Reconciliation**:
   - In `by-body-page` (and `queryRows` when `bodyPage.updatedAt > row.updatedAt` and normalized `bodyPage.title` differs from `row.cells[primaryProp.id]`), reconcile the primary cell value with `bodyPage.title` so out-of-band updates never leave stale titles.

#### Row Delete Cascade & Direct Page Trash Handling
- **Row Soft-Delete -> Child Page Soft-Delete**:
  - In `OpenBaseRowsService.deleteRows`, collect all valid UUIDs from `aliveRowsToDelete.map((r) => r.cells['__pageId'])`, filter to alive child pages verified to belong to `(workspace_id = workspace.id, parent_page_id = page.id, is_base = false, deleted_at IS NULL)`, and soft-delete each via `PageRepo.removePage(bodyPageId, user.id, workspace.id)` (which recursively soft-deletes descendants, removes `shares`, and emits `EventName.PAGE_SOFT_DELETED`).
- **Direct Child Page Trash -> Row Indicator Refresh**:
  - An `@OnEvent(EventName.PAGE_SOFT_DELETED)` listener checks if any soft-deleted `pageIds` were linked by alive `base_rows` rows (`cells->>'__pageId' = ANY(pageIds)`) and broadcasts `base:row:updated` with `bodyPage: null` so open Base tabs immediately clear the `IconFileText` indicator.

---

## 6. Real-Time Collaboration Protocol (`formula-realtime/realtime/`)

`OpenBaseWsService` implements all 6 methods of `IOpenBaseWsService` (`BaseRealtimeBridge`) using `getBaseRoomName(pageId)` (`base-${pageId}`) and `BASE_INBOUND_EVENTS` from `apps/server/src/ws/ws.utils.ts`:

1. **Inbound Client -> Server Messages (`socket.emit('message', payload)`)**:
   - `{ event: 'base:subscribe', operation: 'base:subscribe', pageId }`: Verifies `client.data.userId` & `client.data.workspaceId`, checks `PageAccessService.validateCanView(page, user)` (emitting `base:error` with `code: 'FORBIDDEN'` on denial without joining room), joins `base-${pageId}`, records `(socketId -> pageId)` and `(pageId -> spaceId)` in memory, and sends `base:presence:snapshot` to `client`.
   - `{ event: 'base:unsubscribe', operation: 'base:unsubscribe', pageId }`: Leaves `base-${pageId}`, clears presence for `(client.id, pageId)`, broadcasts `base:presence:leave`.
   - `{ event: 'base:presence', operation: 'base:presence', pageId, rowId, propertyId }`: If `client.rooms.has(getBaseRoomName(pageId))`, updates active cell presence and broadcasts `base:presence` to `client.to(getBaseRoomName(pageId))`.
   - `{ event: 'base:presence:leave', operation: 'base:presence:leave', pageId }`: Clears active cell presence and broadcasts `base:presence:leave`.
2. **Access Revocation & Disconnect Cleanup**:
   - `handleDisconnect(client)`: Removes socket from all tracked `pageId` presence maps and broadcasts `base:presence:leave` to each room.
   - `removeUsersFromSpaceBases(userIds, spaceId)`: Evicts all sockets belonging to `userIds` from every tracked `base-${pageId}` room in `spaceId`, emits `base:access_revoked`, and clears presence.
   - `removeSubscribersWithoutAccess(pageIds)`: Re-verifies `pagePermissionRepo.getUserIdsWithPageAccess` for sockets currently in each `base-${pageId}` room and evicts any socket that lost view access.
3. **Client Cache Patching (`useBaseRealtimeSync`)**:
   - Subscribes on mount when `socket` (`socketAtom`) is connected and `!isPublicView`, unsubscribes on unmount or `pageId` change, and patches/invalidates TanStack Query caches (`baseInfo` and `baseRows`) upon receiving `base:row:*`, `base:property:*`, `base:view:*`, or `base:updated` events.

---

## 7. Client UI, Accessibility, Dark Mode & Security Requirements

1. **Theme & Dark Mode**:
   - Built with `@mantine/core@9` + `@tabler/icons-react` + CSS Modules (`*.module.css`) using semantic Mantine tokens and `light-dark(var(--mantine-color-...), var(--mantine-color-dark-...))` so both Light and Dark themes have crisp grid borders, sticky headers, and colored option pills.
2. **Inline vs Full-Page Ergonomics**:
   - Full-page (`embedded = false` in `page.tsx` and `BasePage`): renders `titleSlot` above the view tabs/toolbar, fills available viewport height with sticky column headers, and syncs `?view=<viewId>` and `?row=<rowId>` in URL query parameters without breaking `TitleEditor` slug canonicalization.
   - Inline (`embedded = true` in `base-embed-view.tsx`): omits `titleSlot` (or shows compact inline base title link to `/s/:spaceSlug/p/:slug-:slugId`), respects `--sticky-band-top` and `--embed-grid-pad-left/right` CSS variables published by `BaseEmbedView`.
3. **XSS & Rendering Safety**:
   - Never use `dangerouslySetInnerHTML` for cell values, property names, option labels, or formula errors.
   - `url` cells validate protocol (`/^https?:\/\//i` or `/^mailto:/i`) before rendering clickable `<a target="_blank" rel="noopener noreferrer">`; unsafe schemes render strictly as inert plain text.
   - Read-only mode (`editable = false` for Space `READER` role, locked pages, `/share/...`, `/docs/...`): disables all cell editing, column creation/rename/delete, row creation/deletion, drag handles, and view persistence mutations while allowing local search/inspection and CSV export.
4. **IME-Safe Inline Keyboard Handling**:
   - All custom `onKeyDown` handlers acting on `Enter` or `Escape` across inline cell editors (`TextCell` `<input>` / `<textarea>`, `NumberCell`, `ChoiceCell` option search/create, `DateCell`), `BaseRowDetailDrawer` record title, `BaseColumnHeader` / `BaseAddPropertyHeader` property & option inputs, and `BaseToolbar` view rename guard active Input Method Editor (IME) composition via `isImeComposing(event)` (`nativeEvent.isComposing || keyCode === 229`, covering Safari WebKit bug 165004 where `compositionend` precedes the confirming `Enter` `keydown`).
   - Confirming IME conversion with `Enter` (or dismissing IME candidate popups with `Escape`) preserves focus and keeps the inline editor or popover active without premature commit, newline insertion, or cancellation.

### 7.4 Per-Row Rich-Text UX, Scoped Jotai Atom Isolation & Localization (`row-frontend`)

#### 1. `BaseRowDetailDrawer` Rich-Text Body & Full-Page Action
- **Header Actions**:
  - Renders **`フルページで開く` (`t("Open as full page")`, `IconArrowsMaximize` / `IconExternalLink`)** in the drawer header:
    - When `editable === true`: clicking uses the row's existing `bodyPage` (or awaits `controller.ensureRowBodyPage(row.id)` if not yet linked) and navigates via React Router to `buildPageUrl(spaceSlug, bodyPage.slugId, bodyPage.title)` (`/s/${spaceSlug}/p/${slug}`).
    - When `editable === false`: shown only when `row.bodyPage` exists and `canOpenFullPage !== false`, navigating to `/share/${shareId}/p/${slug}` (public share with `includeSubPages: true`), `/docs/${spaceSlug}/p/${slug}` (public space), or `/s/${spaceSlug}/p/${slug}` (authenticated reader).
- **Rich-Text **`本文` (`t("Row body")`)** Section Below Properties**:
  - Separated from the vertical Properties form by a `<Divider />` and section label `t("Row body")`.
  - When `editable === true`: opening the drawer for `row.id` calls `controller.ensureRowBodyPage(row.id)` (guarded against stale responses when switching rows) and mounts `<BaseRowBodyEditor editable={true} bodyPage={ensuredPage} ... />`.
  - When `editable === false`: never calls `ensure-page` (zero DB writes). If `row.bodyPage` exists, fetches `controller.getRowBodyPageContent(row.id)` (`POST /api/bases/rows/page-content` with `publicContext`); renders `<BaseRowBodyEditor editable={false} bodyPage={loadedPage} publicContext={publicContext} />` when `loadedPage?.hasContent` is `true`, or muted placeholder `t("No page content")` (`"本文はありません"`) otherwise.

#### 2. Scoped Jotai Store Isolation in `<BaseRowBodyEditor />` (Inline `/base` Safety)
- **Why Direct `<PageEditor />` Mounting Is Prohibited in the Drawer**:
  1. `apps/client/src/main.tsx` uses Jotai's global default store. `PageEditor` writes `pageEditorAtom`, `yjsSyncedAtom`, and `yjsConnectionStatusAtom` in that store (and resets `yjsSyncedAtom` to `false` on unmount without restoring `pageEditorAtom`), while `ReadonlyPageEditor` overwrites `readOnlyEditorAtom` (used by `DocsToc` / `DocsCopyPage`). Opening a row drawer from an **Inline `/base` embed** inside an active host `FullEditor` would hijack the host document's `FixedToolbar`, `TitleEditor` (`Enter` / `ArrowDown` focus transfer), `PageDetailsAside`, and `EmptyPageGetStarted`, leaving a destroyed `Editor` reference in `pageEditorAtom` after closing the drawer.
  2. `PageEditor` reads `const { pageSlug } = useParams()` and writes `editor.getJSON()` into `queryClient.setQueryData(["pages", extractPageSlugId(pageSlug)], ...)`, which would overwrite the **host page's** cached content with the row's body JSON.
- **Required Clean-Room `<BaseRowBodyEditor />` Design (`components/drawer/base-row-body-editor.tsx`)**:
  1. **Outer-to-Scoped Jotai Bridge**:
     - Reads `outerCurrentUser = useAtomValue(currentUserAtom)` from the outer Jotai store, creates a per-instance isolated store `const drawerStore = useMemo(() => createStore(), [])`, and syncs `drawerStore.set(currentUserAtom, outerCurrentUser)` and `drawerStore.set(currentPageEditModeAtom, PageEditMode.Edit)` before rendering `<Provider store={drawerStore}>...</Provider>`.
     - Inside `<Provider store={drawerStore}>`, all editor atoms (`pageEditorAtom`, `titleEditorAtom`, `readOnlyEditorAtom`, `yjsSyncedAtom`, `yjsConnectionStatusAtom`, `showLinkMenuAtom`, `lightboxRequestAtom`) are 100% isolated from the host page's default Jotai store.
  2. **Collaborative Mode (`editable === true`)**:
     - Uses `useCollabToken()` and ref-counted `acquireCollabSocket()` / `getCollabSocket()` / `releaseCollabSocket()` from `@/features/editor/collab-socket` (so closing the drawer decrements `editorCount` without disconnecting an active host `FullEditor`).
     - Mounts `<TransclusionLookupProvider>` -> `<HocuspocusProviderWebsocketComponent websocketProvider={socket}>` -> `<HocuspocusRoom name={`page.${bodyPage.id}`} token={collabToken} flushDelay={500}>` with `IndexeddbPersistence`, `useEditor` (`mainExtensions` + `collabExtensions(provider, currentUser.user)`), `handlePaste` / `handleFileDrop` bound strictly to `bodyPage.id`, and open-source TipTap menus (`EditorBubbleMenu`, `EditorLinkMenu`, `TableMenu`, `TableHandlesLayer`, `ImageMenu`, `VideoMenu`, `PdfMenu`, `CalloutMenu`, `ColumnsMenu`, `ExcalidrawMenu`, `DrawioMenu`, `LightboxView`) — with **zero** imports from proprietary directories and **zero** writes to `["pages", useParams().pageSlug]`.
     - Updates the Base rows React Query cache `row.bodyPage.hasContent` optimistically when editor content transitions between empty and non-empty (`!editor.isEmpty`).
  3. **Read-Only Mode (`editable === false`)**:
     - Inside `<Provider store={drawerStore}>` + `<TransclusionLookupProvider shareId={publicContext?.shareId} spaceSlug={publicContext?.spaceSlug}>`, mounts a body-only read-only TipTap `EditorProvider` (`editable={false}`, `content={bodyPage.content}`, `LightboxView` support) without duplicating the `<h1>` title header already rendered at the top of `BaseRowDetailDrawer`.

#### 3. Full-Page Row View (`<BaseRowPageHeader />` in `page.tsx`, `shared-page.tsx`, `public-space-page.tsx`)
- When `page.isBase` is `false` and `Boolean(page.parentPageId)` is `true`:
  - `apps/client/src/pages/page/page.tsx` renders `<BaseRowPageHeader bodyPageId={page.id} editable={hasBases && canEdit} variant="app" />` above `<MemoizedFullEditor />`.
  - `apps/client/src/pages/share/shared-page.tsx` renders `<BaseRowPageHeader bodyPageId={data.page.id} editable={false} publicContext={{ shareId: data.share.key }} variant="public" />` above `<ReadonlyPageEditor />`.
  - `apps/client/src/pages/public-space/public-space-page.tsx` renders `<BaseRowPageHeader bodyPageId={data.page.id} editable={false} publicContext={spaceSlug ? { spaceSlug } : undefined} variant="public" />` above `<ReadonlyPageEditor />`.
- `<BaseRowPageHeader />` calls `useBaseRowByBodyPageQuery({ bodyPageId, ...publicContext })`:
  - While loading or when `data?.found !== true`, returns `null` so normal subpages experience zero layout shift.
  - When `data?.found === true`:
    - Renders a top bar with:
      1. Parent Base back-link (`IconTable` / `basePage.icon` + `t("Back to {{baseTitle}}", { baseTitle })`) navigating to `/s/${basePage.spaceSlug}/p/${slug}` (or `/share/${shareId}/p/${slug}` / `/docs/${spaceSlug}/p/${slug}`).
      2. Collapsible toggle button (`t("Properties")` / `t("Hide properties")` / `t("Show properties")` with property count badge), expanded by default.
    - Renders all non-primary properties of the row using `<BaseCellRenderer inDrawer wrapCells editable={effectiveEditable} ... />`, dispatching mutations through `useUpdateBaseRowCellsMutation` (and inline option creation through `useUpdateBasePropertyMutation`) and subscribing to `useBaseRealtimeSync` on `basePage.id` when authenticated so concurrent cell updates reflect live.
    - **Layout & `FixedToolbar` Clearance (`variant="app"`)**: Matches `FullEditor`'s `<Container fluid={fullPageWidth} size={!fullPageWidth && 900}>` width, clears the fixed `PageHeader` (`calc(var(--page-header-height, 45px) + 16px)`) plus an extra `45px` when `user?.settings?.preferences?.editorToolbar && editable && currentPageEditMode === PageEditMode.Edit` is active, and suppresses the empty-page `"Get started with: Base / Kanban"` conversion chips while keeping the document body (`FullEditor`) seamlessly positioned underneath.

#### 4. Table & Kanban Row Body Content Indicator
- In `BaseTable` (primary column cell) and `BaseBoardView` (card header), whenever `row.bodyPage?.hasContent === true`, render a subtle muted `IconFileText` (`size={14}`, `aria-label={t("Has page content")}`) with `<Tooltip label={t("Has page content")}>` (`"ページ本文あり"` in `ja-JP`) beside the row title.

#### 5. Required `en-US` & `ja-JP` Localization Keys
All new user-facing strings MUST be added to both `apps/client/public/locales/en-US/translation.json` and `apps/client/public/locales/ja-JP/translation.json` (in addition to existing keys `"Properties"` / `"プロパティ"`, `"Hide properties"` / `"プロパティを非表示"`, and `"Page content"` / `"ページ内容"`):

| i18n Key | `en-US` | `ja-JP` |
|---|---|---|
| `"Open as full page"` | `"Open as full page"` | `"フルページで開く"` |
| `"Row body"` | `"Page content"` | `"本文"` |
| `"Has page content"` | `"Has page content"` | `"ページ本文あり"` |
| `"No page content"` | `"No page content"` | `"本文はありません"` |
| `"Preparing page content..."` | `"Preparing page content..."` | `"ページ本文を準備中..."` |
| `"Failed to load page content"` | `"Failed to load page content"` | `"ページ本文を読み込めませんでした"` |
| `"Back to {{baseTitle}}"` | `"Back to {{baseTitle}}"` | `"{{baseTitle}} に戻る"` |
| `"Show properties"` | `"Show properties"` | `"プロパティを表示"` |
| `"Row properties"` | `"Row properties"` | `"行のプロパティ"` |

---

## 8. Verification & Acceptance Checklist

1. **Clean-Room Audit**:
   - `git status` and `git diff origin/main` show **zero** files read, imported, or modified under `apps/client/src/ee/**`, `apps/server/src/ee/**`, `packages/ee/**`, or `packages/base-formula/**`.
   - Zero imports of `@docmost/base-formula` or `@/ee/base/...` anywhere in `apps/server/src/open-base/**` or `apps/client/src/open-base/**`.
2. **Typecheck, Lint, Unit & Integration Tests**:
   - `pnpm --filter server exec tsc -p tsconfig.build.json --noEmit` -> `0` errors (note: bare `tsc --noEmit` also checks `src/core/workspace/services/workspace.service.spec.ts:35`, which has a pre-existing upstream constructor argument count mismatch on `origin/main`; `src/open-base/**` must produce `0` diagnostics under both)
   - `pnpm --filter client exec tsc --noEmit` -> `0` errors
   - `pnpm --filter server run test` -> `0` failures
   - `pnpm --filter client run test` -> `0` failures
   - `pnpm --filter server exec eslint "{src,test}/**/*.ts"` & `pnpm --filter client run lint` -> `0` errors
3. **Full Monorepo Build**:
   - `pnpm run build` (`@docmost/editor-ext`, `@docmost/base-formula`, `client`, `server`) completes with `0` errors.
