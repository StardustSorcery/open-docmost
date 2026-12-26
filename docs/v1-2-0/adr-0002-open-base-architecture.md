---
type: ADR
title: "ADR-0002: Clean-Room Open Base (Database Table) Full-Stack Architecture"
description: Architectural decisions for implementing a 100% clean-room GNU AGPL-3.0 Notion-like Database Table (Open Base) across server and client in open-docmost without touching proprietary EE or base-formula modules.
tags:
  - base
  - database-table
  - formula
  - realtime
  - architecture
  - clean-room
  - agpl-3.0
---

# ADR-0002: Clean-Room Open Base (Database Table) Full-Stack Architecture

- **Status**: Accepted
- **Issue**: `#18`
- **Target Baseline**: `open-docmost` `v1.2.0` (upstream `v0.97.0` schema & UI parity)
- **Related Documents**:
  - [Open Base Specification](./spec-open-base.md)
  - [Open Base User & Operational Guide](../guides/guide-open-base.md)
  - [ADR-0001: Clean-Room Open MCP Architecture](../v1-1-0/adr-0001-open-mcp-architecture.md)

---

## 1. Context and Problem Statement

Upstream Docmost (`v0.97.0`) restricts its Notion-like structured database feature (**"Bases"** / Database Table) to paid Enterprise Edition deployments. Specifically, three parts of the upstream repository are governed by the proprietary Docmost Enterprise License rather than GNU AGPL-3.0:
1. Backend implementation (`apps/server/src/ee/*`, uninitialized submodule excluded from open-source CI builds).
2. Frontend React UI & data hooks (`apps/client/src/ee/*`).
3. Formula evaluation package (`packages/base-formula/LICENSE` is explicitly licensed under **The Docmost Enterprise License**, NOT GNU AGPL-3.0).

At the same time, the AGPL-3.0 open-source core already includes foundational database schema and integration touchpoints:
1. **PostgreSQL Migration & Kysely Types** (`apps/server/src/database/migrations/20260529T125146-bases.ts`, `db.d.ts`, `entity.types.ts`):
   - `pages.is_base` (`boolean`) and `pages.base_schema_version` (`integer`).
   - `base_properties` (`(page_id, id)` composite PK, unique alive case-insensitive trimmed `name` index, fractional `position`, `type`, `type_options` JSONB, `is_primary`, `schema_version`, `deleted_at`).
   - `base_rows` (`id` UUIDv7, `page_id` FK `ON DELETE CASCADE`, `cells` JSONB, fractional `position`, `creator_id`, `last_updated_by_id`, `deleted_at`).
   - `base_views` (`id` UUIDv7, `page_id` FK `ON DELETE CASCADE`, `name`, `type`, fractional `position`, `config` JSONB).
   - Native SQL functions: `jsonb_set_many(target jsonb, patches jsonb)`, `base_cell_text`, `base_cell_numeric`, `base_cell_timestamptz`, `base_cell_bool`, and `base_cell_array`.
2. **Core Server Scaffolding**:
   - ID generators `generateBasePropertyId()` (`prp` + 9 chars) and `generateBaseChoiceId()` (`opt` + 9 chars) in `nanoid.utils.ts`.
   - `PageService.create(..., isBase = true)` and `PageRepo` sidebar/tree selection of `isBase`.
   - Socket.IO `BaseRealtimeBridge` (`apps/server/src/ws/base-realtime.bridge.ts`), `getBaseRoomName(pageId)` (`base-${pageId}`), and `BASE_INBOUND_EVENTS` (`base:subscribe`, `base:unsubscribe`, `base:presence`, `base:presence:leave`).
3. **AGPL-3.0 Editor & Client Touchpoints**:
   - TipTap `BaseEmbed` atom block extension (`packages/editor-ext/src/lib/base-embed/base-embed.ts`) serialized as `<div data-type="base-embed" data-page-id="...">` and pre-registered in Hocuspocus `collaboration.util.ts` and DOCX export (`prosemirror-docx/schema.ts`).
   - Slash command (`/base`, `/kanban`) and toolbar insert helpers (`insert-base-embed.ts` calling `POST /api/bases/create`).
   - Empty-page `"Get started with"` prompt (`empty-page-get-started.tsx` calling `useConvertPageToBaseMutation`), full-page mount (`pages/page/page.tsx`), inline NodeView (`base-embed-view.tsx`), standalone route (`/base/:pageId` in `App.tsx`), and Axios response-unwrap exemption for `/api/bases/export-csv` in `api-client.ts`.

`open-docmost` requires a **100% clean-room, full-stack GNU AGPL-3.0** implementation of Database Table ("Open Base") across server, formula engine, and client UI while strictly prohibiting any access to proprietary directories.

---

## 2. Decision Drivers

1. **Zero-Exception Clean-Room Compliance**: Never read, import, copy from, or modify any file under `apps/client/src/ee/**`, `apps/server/src/ee/**`, `packages/ee/**`, or `packages/base-formula/**`.
2. **Seamless Compatibility with Existing AGPL-3.0 Touchpoints**: Match existing PostgreSQL tables, SQL functions, Socket.IO `BaseRealtimeBridge` methods, Axios `/api/bases/export-csv` handling, and TipTap `BaseEmbed` / `Page` / `EmptyPageGetStarted` callers without schema migrations or breaking upstream conventions.
3. **Minimal Core Footprint**: Isolate all new server code in `apps/server/src/open-base/` and all new client code in `apps/client/src/open-base/`, touching core files only at narrow integration seams during the final wiring stage.
4. **Unified RBAC & Public Read Security**: Enforce `PageAccessService` (`validateCanViewWithPermissions`, `validateCanEdit`), Space CASL permissions, inherited page restrictions, and safe read-only access for shared pages (`/share/...`) and published public spaces (`/docs/...`) without leaking workspace member directories.
5. **Zero-Overlap Parallel TDD Scalability**: Partition backend and frontend modules behind frozen TypeScript contracts (`open-base.interfaces.ts` and `open-base.types.ts`) so five independent `test-writer` -> `implementer` slices can compile and pass tests concurrently with zero file contention.

---

## 3. Architectural Decisions

### Decision 1: Full-Stack Clean-Room Modules (`apps/server/src/open-base/` & `apps/client/src/open-base/`)

Following the precedent of `open-sso` and [ADR-0001 (`open-mcp`)](../v1-1-0/adr-0001-open-mcp-architecture.md), all new code is placed in dedicated top-level GNU AGPL-3.0 directories:

- **Backend (`apps/server/src/open-base/`)**:
  - `formula-realtime/` (`OpenBaseFormulaRealtimeModule`, `@Global()`): Clean-room formula parser/evaluator (`OPEN_BASE_FORMULA_ENGINE`), safe column type cell coercer (`OPEN_BASE_CELL_COERCER`), and Socket.IO room/presence/broadcast service (`OPEN_BASE_WS_SERVICE`, `OPEN_BASE_REALTIME_PUBLISHER`).
  - `schema-views/` (`OpenBaseSchemaViewsModule`, `@Global()`): Dual-mode authenticated + public-share/public-space access guard & service (`OPEN_BASE_ACCESS_SERVICE`), base lifecycle (`/api/bases/{create,convert,info}`), property CRUD (`/api/bases/properties/{create,update,move,delete}`), and saved view CRUD (`/api/bases/views/{create,update,delete}`).
  - `rows-export/` (`OpenBaseRowsExportModule`): Hybrid SQL + formula row querying, atomic `jsonb_set_many` cell patching, row ordering & batch soft-delete (`/api/bases/rows/{query,create,update-cells,move,delete}`), and RFC 4180 CSV export (`/api/bases/export-csv` with `@SkipTransform()`).
- **Frontend (`apps/client/src/open-base/`)**:
  - `data/`: Typed API client functions, TanStack Query hooks (`useBaseQuery`, `useConvertPageToBaseMutation`, row/property/view mutations), Socket.IO room subscription & cache synchronization (`useBaseRealtimeSync`), CSV Blob downloader, client-side formula preview validator, and view state controller registered into the frozen `OpenBaseControllerContext` bridge.
  - `components/` + `pages/`: `BaseView`, `BaseTable` (virtual-ready keyboard/mouse grid with column resize, drag-reorder, sticky headers, and row selection), 13+ typed inline cell renderers/editors, property schema popover, filter/sort/hide/group/search/CSV toolbar, record detail drawer (`?row=<id>`), grouped board view (`type: 'board'`), `BaseTableSkeleton`, and `BasePage` (`/base/:pageId`).

### Decision 2: DB-Authoritative Relational + JSONB Storage with Thin TipTap Pointer Nodes

- **Standalone vs Inline Bases Share One Data Model**:
  - Every Base is a row in `pages` with `is_base = true`. Full-page bases live directly in the space page tree (`pages/page/page.tsx` bypasses Hocuspocus `FullEditor` and mounts `<BaseView>`). Inline bases are created with `parentPageId = hostPage.id`, while the host document's Yjs/ProseMirror content stores only the lightweight pointer `<div data-type="base-embed" data-page-id="<uuid>">`.
- **Atomic Per-Property JSONB Cell Patching**:
  - Row updates execute `UPDATE base_rows SET cells = jsonb_set_many(cells, $patches::jsonb)` inside PostgreSQL. Setting a property patch to JSON `null` deletes the key from `cells` rather than storing `"null"`, keeping sparse rows compact and compatible with `base_cell_*` extraction helpers.
- **Fractional Indexing (`fractional-indexing-jittered`)**:
  - Properties (`base_properties.position`), rows (`base_rows.position`), and views (`base_views.position`) use lexicographical ASCII (`COLLATE "C"`) fractional keys so reordering a single column, row, or view updates `O(1)` rows without renumbering siblings.

### Decision 3: Clean-Room Deterministic Formula Engine (Zero `@docmost/base-formula` Dependency)

Because `packages/base-formula` carries an Enterprise license, Open Base implements an independent, pure-TypeScript recursive-descent lexer, AST parser, dependency analyzer, and evaluator under GNU AGPL-3.0:
- Resolves `prop("Name")` case-insensitively (`name.trim().toLowerCase()`), matching PostgreSQL's `base_properties_page_name_alive_unique` constraint.
- Maps `'select'` and `'status'` properties in formulas to their human-readable option `name` (and `'multi_select'` to `string[]` of option names) so expressions like `if(prop("Status") == "Done", 100, 0)` behave intuitively.
- Evaluates formula-to-formula references via topological memoization with active-set cycle detection, returning structured `FormulaErrorValue` sentinels (`#SYNTAX!`, `#REF!`, `#CYCLE!`, `#DIV/0!`, `#TYPE!`, `#ERROR!`) instead of throwing runtime exceptions.
- Enforces hard complexity bounds (`<= 4096` chars, `<= 64` AST depth, `<= 512` AST nodes) and literal-only string replacement (`replace`/`replaceAll`) to eliminate ReDoS and CPU exhaustion vectors.

### Decision 4: Hybrid SQL Pushdown + Formula Evaluation Query Pipeline

`POST /api/bases/rows/query` combines PostgreSQL index efficiency with full formula support:
1. **Pure Stored/System Query Path**: When active filters, sorts, and search reference only stored (`text`, `number`, `select`, `multi_select`, `status`, `date`, `checkbox`, `url`, `email`, `person`, `page`, `relation`) or system (`created_time`, `last_edited_time`, `created_by`, `last_edited_by`) columns, predicates and `ORDER BY` clauses compile directly to Kysely SQL expressions using `base_cell_text`, `base_cell_numeric`, `base_cell_timestamptz`, `base_cell_bool`, and `base_cell_array`, paginating in PostgreSQL before evaluating formulas solely for the returned page.
2. **Formula-Dependent Query Path**: When any filter, sort, or search targets a `'formula'` column, non-formula SQL filters run in PostgreSQL first, formulas evaluate across candidate alive rows in memory (bounded per base), and remaining formula predicates, multi-column sorts, grouping counts, and `[offset, offset + limit)` pagination execute deterministically in TypeScript.

### Decision 5: Optional-Auth Read Guard & Scoped Public Share / Public Space Access

- Standard `@Public()` in Docmost's `JwtAuthGuard` short-circuits Passport before populating `request.user`. Open Base introduces `OpenBaseReadAuthGuard` on `/api/bases/info`, `/api/bases/rows/query`, and `/api/bases/export-csv` (plus `/api/bases/rows/page-content` and `/api/bases/rows/by-body-page`):
  - When a session cookie, Personal API Key, or `read`-scoped OAuth Bearer token is present, Passport authenticates `request.user` and `PageAccessService.validateCanViewWithPermissions` computes `{ canView: true, canEdit }`.
  - When unauthenticated (or when a guest views `/share/...` or `/docs/...` supplying `shareId` or `spaceSlug`), `OpenBaseAccessService` verifies that public sharing/publishing is enabled, the base has no restricted ancestors, and the base is either directly shared/published or a child/embedded base of the shared host page — granting strictly `{ canView: true, canEdit: false }` and scrubbing unreferenced workspace members from `/api/bases/info` and `/api/bases/rows/by-body-page`.

### Decision 6: Zero-Migration Per-Row Linked Rich-Text Docmost Pages (`cells["__pageId"]`) & Scoped Jotai Editor Isolation

To give every database record a Notion-like collaborative rich-text body (editable inside `BaseRowDetailDrawer` AND navigable as a standalone Docmost page at `/s/:spaceSlug/p/:slug`) without altering PostgreSQL migrations:

1. **Zero-Migration JSONB Link (`cells["__pageId"]`) & Lazy Creation**:
   - Each linked row stores its backing `pages.id` UUID under reserved metadata key `"__pageId"` (`BASE_ROW_PAGE_ID_CELL_KEY`) inside `base_rows.cells` (`jsonb`), while the backing `pages` row is created as a standard child document of the Base (`pages.parent_page_id = basePage.id`, `pages.space_id = basePage.spaceId`, `pages.is_base = false`).
   - Rows remain lightweight (`cells: {}`) until an editor opens a row in `BaseRowDetailDrawer` or clicks **Open as full page** (`フルページで開く`), which calls `POST /api/bases/rows/ensure-page`. `ensure-page` acquires a row-level PostgreSQL `SELECT ... FOR UPDATE` lock on `base_rows` inside a Kysely transaction so concurrent requests never create duplicate child pages.
   - Strict `"__"` metadata hygiene rejects client attempts to write `"__*"` keys via `rows/create`, `rows/update-cells`, or `rows/move`, preserves `"__pageId"` across column type coercions and property deletions, blocks `bases/convert` on linked row body pages, and ignores `"__*"` keys in formula, filter, sort, search, and CSV iterators.
2. **Native Tree, Permission, Trash & Public-Share Inheritance**:
   - Because `pages.parent_page_id = basePage.id`, linked row pages automatically appear nested under the parent Base (`<IconTable />`) in the Space sidebar tree (`SpaceTree` via `withHasChildren`), display full ancestor breadcrumbs (`Parent Base / Row Title`), inherit Space/page permissions, cascade on parent Base trash/restore and space moves, and resolve cleanly in published public spaces (`/docs/:spaceSlug/p/:slug`) and subtree shares (`includeSubPages: true`).
   - For read-only drawer viewing (including single-page shares with `includeSubPages: false` and inline `/base` embeds on shared documents), `POST /api/bases/rows/page-content` (`OpenBaseRowsReadAuthGuard`) serves the linked page's ProseMirror JSON with zero database writes.
   - Deleting rows via `POST /api/bases/rows/delete` cascades soft-deletion (`PageRepo.removePage` / `EventName.PAGE_SOFT_DELETED`) to alive linked child pages (`parent_page_id = basePage.id`, `is_base = false`) so trashed rows never leave orphaned documents in search or the sidebar.
3. **Bidirectional Title & Content Indicator Synchronization**:
   - `updateCells` (and `moveRow` `groupPatch`) updates `pages.title` whenever a row's primary property (`isPrimary === true`) changes.
   - Conversely, an `@OnEvent(EventName.PAGE_UPDATED)` listener in `rows-export/` watches updates to child pages of alive Bases (accounting for `PageService.update` emitting `{ pageIds, workspaceId: undefined }`), patches `base_rows.cells[primaryProp.id]` only when the normalized title differs (preventing ping-pong loops), refreshes `row.bodyPage.hasContent` when Hocuspocus `PersistenceExtension` flushes document edits, and broadcasts `base:row:updated` to `base-${basePage.id}` — complemented by read-time reconciliation when `pages.updated_at >= base_rows.updated_at`.
4. **Scoped Jotai Store Isolation (`<BaseRowBodyEditor />`) for Inline `/base` Embeds**:
   - Mounting the core `<PageEditor />` directly inside `BaseRowDetailDrawer` would overwrite global Jotai singletons (`pageEditorAtom`, `yjsSyncedAtom`, `yjsConnectionStatusAtom`, `readOnlyEditorAtom`) in the app's default store and corrupt `queryClient.setQueryData(["pages", hostSlugId])` via `useParams().pageSlug` whenever a user opens a row drawer from an **Inline `/base` embed** inside an active host `FullEditor`.
   - Open Base solves this with `<BaseRowBodyEditor />`, which creates an isolated Jotai store (`createStore()` + `<Provider store={drawerStore}>`) hydrated with `currentUserAtom` from the outer store, mounts TipTap + Hocuspocus (`HocuspocusRoom` `page.${bodyPage.id}` via ref-counted `acquireCollabSocket()` / `releaseCollabSocket()`) without touching `useParams().pageSlug`, and leaves the host document's `pageEditorAtom`, `FixedToolbar`, `TitleEditor`, and `yjsSyncedAtom` 100% untouched.

---

## 4. Architecture & Sequence Diagrams

### 4.1 Full-Stack Clean-Room Module Architecture

```mermaid
flowchart TD
  subgraph Client["AGPL-3.0 Client (apps/client/src/)"]
    CorePages["Existing OSS Mounts\n(App.tsx, page.tsx, base-embed-view.tsx,\nempty-page-get-started.tsx,\nshared-page.tsx, public-space-page.tsx)"]
    ClientTypes["open-base/types/open-base.types.ts\n(Frozen Client Types & Controller Context)"]
    ClientData["open-base/data/\n(API Service, React Query Hooks,\nSocket.IO Sync, CSV Export, Formula Preview)"]
    ClientUI["open-base/components/ & pages/\n(BaseView, BaseTable, Cell Editors,\nToolbar, Row Drawer, BoardView, BasePage)"]

    CorePages --> ClientUI
    CorePages --> ClientData
    ClientData -->|"registers hook"| ClientTypes
    ClientUI -->|"consumes contract"| ClientTypes
  end

  subgraph Server["AGPL-3.0 Server (apps/server/src/)"]
    AppMod["AppModule & Core Touchpoints\n(LicenseCheckService, PublicSpaceController,\nBaseRealtimeBridge)"]
    OpenBaseMod["OpenBaseModule\n(open-base/open-base.module.ts)"]
    ServerContracts["open-base/open-base.interfaces.ts\n(Frozen DI Tokens & DTO Contracts)"]

    Slice1["formula-realtime/\n(Formula Engine, Cell Coercer,\nOpenBaseWsService)"]
    Slice2["schema-views/\n(Access Guard/Service, Base Info/Create/Convert,\nProperties CRUD, Views CRUD)"]
    Slice3["rows-export/\n(Hybrid SQL+Formula Row Query,\njsonb_set_many Cell Patch, CSV Export)"]

    PG[("PostgreSQL 18\npages, base_properties,\nbase_rows, base_views,\njsonb_set_many, base_cell_*")]

    AppMod --> OpenBaseMod
    OpenBaseMod --> Slice1
    OpenBaseMod --> Slice2
    OpenBaseMod --> Slice3

    Slice1 -.->|"provides FORMULA, COERCER, WS"| ServerContracts
    Slice2 -.->|"provides ACCESS_SERVICE"| ServerContracts
    Slice3 -->|"injects DI tokens"| ServerContracts
    AppMod -->|"ModuleRef OPEN_BASE_WS_SERVICE"| ServerContracts

    Slice2 --> PG
    Slice3 --> PG
  end

  ClientData <-->|"POST /api/bases/* & Socket.IO base-pageId"| Server
```

### 4.2 Inline Cell Edit, Formula Recompute & Real-Time Collaboration Sequence

```mermaid
sequenceDiagram
  autonumber
  participant UserA as Editor Browser (User A)
  participant UserB as Collaborator Browser (User B)
  participant RowsCtrl as OpenBaseRowsController
  participant Access as OpenBaseAccessService
  participant PG as PostgreSQL (base_rows)
  participant Formula as OpenBaseFormulaEngine
  participant WS as OpenBaseWsService (Socket.IO)

  UserA->>WS: emit("message", { event: "base:subscribe", pageId })
  WS->>Access: validateCanView(page, userA)
  WS-->>UserA: join room "base-<pageId>"
  UserB->>WS: emit("message", { event: "base:subscribe", pageId })
  WS-->>UserB: join room "base-<pageId>"

  UserA->>RowsCtrl: POST /api/bases/rows/update-cells { pageId, rowId, cells: { prpPrice: 120 } }
  RowsCtrl->>Access: validateCanEdit(page, userA)
  RowsCtrl->>PG: UPDATE base_rows SET cells = jsonb_set_many(cells, '{"prpPrice":120}') RETURNING *
  PG-->>RowsCtrl: Updated BaseRow
  RowsCtrl->>Formula: evaluateRowFormulas(properties, updatedRow, context)
  Formula-->>RowsCtrl: computedCells { prpDiscounted: 108 }
  RowsCtrl->>WS: publishBaseEvent("base:row:updated", { pageId, row })
  WS-->>UserB: emit("message", { event: "base:row:updated", pageId, payload: { row } })
  RowsCtrl-->>UserA: 200 { data: { row }, success: true, status: 200 }
  UserB->>UserB: Patch React Query row cache without full table reload
```

### 4.3 Per-Row Rich-Text Body Lifecycle & Bidirectional Sync Sequence

```mermaid
sequenceDiagram
  autonumber
  participant Drawer as BaseRowDetailDrawer (Scoped Jotai Store)
  participant FullPage as Full-Page Row View (page.tsx)
  participant RowsCtrl as OpenBaseRowsController
  participant PageSvc as PageService / Hocuspocus
  participant PG as PostgreSQL (base_rows + pages)
  participant WS as OpenBaseWsService (Socket.IO)

  Drawer->>RowsCtrl: POST /api/bases/rows/ensure-page { pageId, rowId }
  RowsCtrl->>PG: SELECT * FROM base_rows WHERE id = rowId FOR UPDATE
  RowsCtrl->>PageSvc: create(parentPageId = basePage.id, title = primaryCell, isBase = false)
  PageSvc->>PG: INSERT INTO pages (...) RETURNING *
  RowsCtrl->>PG: UPDATE base_rows SET cells = jsonb_set_many(cells, '{"__pageId": bodyPage.id}')
  RowsCtrl->>WS: publishBaseEvent("base:row:updated", { row with bodyPage })
  RowsCtrl-->>Drawer: 200 { page: IBaseRowBodyPageSummary, row, created: true }

  Drawer->>PageSvc: HocuspocusRoom("page.<bodyPage.id>") Yjs sync & edit
  PageSvc->>PG: PersistenceExtension updates pages.content & pages.text_content (emits page.updated)
  PageSvc-->>RowsCtrl: @OnEvent("page.updated") refreshes bodyPage.hasContent = true
  RowsCtrl->>WS: publishBaseEvent("base:row:updated", { row with bodyPage.hasContent: true })

  FullPage->>RowsCtrl: POST /api/bases/rows/by-body-page { bodyPageId }
  RowsCtrl-->>FullPage: 200 { found: true, basePage, row, properties, permissions }
  FullPage->>PageSvc: TitleEditor POST /api/pages/update { pageId: bodyPageId, title: "New Title" }
  PageSvc-->>RowsCtrl: @OnEvent("page.updated") patches base_rows.cells[primaryPropId] = "New Title"
  RowsCtrl->>WS: publishBaseEvent("base:row:updated", { row })
```

---

## 5. Consequences

### Positive
- **100% Free & Open-Source (GNU AGPL-3.0)**: Self-hosted `open-docmost` users get full Notion-like full-page and inline database tables, formulas, views, filters, sorts, Kanban/board grouping, real-time sync, public sharing, and CSV export with zero proprietary dependencies and full CI compatibility (`submodules: false`).
- **Zero-Conflict Parallel Development**: Using `@Global()` NestJS sub-modules with Symbol DI tokens on the backend and `OpenBaseControllerContext` hook registration on the frontend enables all 5 TDD slices to compile (`tsc --noEmit`) and run unit tests (`jest` / `vitest`) completely independently before final integration.
- **High-Integrity Storage**: Reusing `20260529T125146-bases.ts` preserves 100% database schema compatibility with upstream migrations and leverages native PostgreSQL `jsonb_set_many` and `base_cell_*` functions for concurrent cell edits.

### Trade-offs & Mitigations
- **Per-Cell Last-Write-Wins (LWW) vs Character-Level CRDT**: Cell values are patched atomically per `(rowId, propertyId)` via `jsonb_set_many` rather than Yjs character-level CRDTs. This avoids `pages.ydoc` binary bloat on multi-thousand-row tables while still allowing two users editing *different* columns of the *same* row simultaneously to merge without data loss.
- **Formula Column Filtering/Sorting Cost on Very Large Bases**: Because formula results depend on dynamic expressions (`now()`, cross-column arithmetic) rather than persisted index columns, queries that filter or sort by a `'formula'` column evaluate candidate rows in Node.js memory (bounded to `10,000` rows per base), whereas standard column filters/sorts execute directly in PostgreSQL.
