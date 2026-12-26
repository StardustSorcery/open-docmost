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
