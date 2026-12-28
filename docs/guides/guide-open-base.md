---
type: Guide
title: "Open Base (Database Table) User and Operational Guide"
description: User and administrator guide for creating, configuring, querying, sharing, and exporting Notion-like Database Tables (Open Base) in self-hosted open-docmost.
tags:
  - base
  - database-table
  - formula
  - kanban
  - guide
  - operations
---

# Open Base (Database Table) User and Operational Guide

This guide explains how to create and manage **Database Tables ("Bases")** in a self-hosted `open-docmost` workspace — including full-page and inline databases, typed columns, clean-room formulas, filtered/sorted Table and Board views, real-time collaboration, public sharing, and CSV export.

- **Architecture Decision Record**: [ADR-0002: Clean-Room Open Base Architecture](../v1-2-0/adr-0002-open-base-architecture.md)
- **Technical Specification**: [Open Base Full-Stack Specification](../v1-2-0/spec-open-base.md)

---

## 1. Overview

In `open-docmost`, Database Tables (**Bases**) are available out of the box under the **GNU AGPL-3.0** license with no Enterprise license key required. Every Base is stored as a first-class page (`is_base = true`) inside a Space, meaning it automatically inherits Space permissions, page-level access restrictions, sidebar hierarchy, favorites, trash/restore, and public sharing.

```mermaid
flowchart LR
  subgraph Entry["Creation Entry Points"]
    EmptyPage["Empty Page\n'Get started with: Base / Kanban'"]
    SlashCmd["Editor Slash Menu\n'/base' or '/kanban'"]
    PasteLink["Paste Base URL\n'Paste as -> Inline base'"]
  end

  subgraph Views["Saved Views & Row Pages"]
    TableView["Table View\n(Grid, Resize, Multi-Sort, Filter, Group)"]
    BoardView["Board View\n(Kanban Cards Grouped by Status / Select)"]
    Drawer["Record Detail Drawer & Rich-Text Body\n(?row=<id> & Open as Full Page)"]
  end

  subgraph Features["Capabilities"]
    Props["17 Property Types\n(Text, Number, Status, Select, Date,\nPerson, Relation, Formula, System)"]
    Sync["Socket.IO Live Sync\n& Cell Presence"]
    Export["RFC 4180 CSV Export\n& Public Read-Only Share"]
  end

  EmptyPage --> TableView
  EmptyPage --> BoardView
  SlashCmd --> TableView
  SlashCmd --> BoardView
  PasteLink --> TableView

  TableView --> Drawer
  BoardView --> Drawer
  TableView --> Props
  TableView --> Sync
  TableView --> Export
```

---

## 2. Creating a Database Table

### 2.1 Full-Page Database (`Base` or `Kanban`)

1. Create a new empty page in any Space where you have **Writer** or **Admin** permissions.
2. Below the page title, locate the **Get started with** prompt:
   - Click **Base** to convert the page into a structured **Table View** seeded with `Title`, `Status`, and `Notes` columns.
   - Click **Kanban** to convert the page into a **Board View** grouped by workflow `Status` (`Not started`, `In progress`, `Done`) alongside a companion `Table` view tab.
3. Give your database a title (defaults to `Untitled base`).

### 2.2 Inline Database Inside a Document

1. Inside any rich-text page, type `/base` (**Base (Inline)**) or `/kanban` (**Kanban**), or use the top toolbar **More inserts (`+`)** menu.
2. An interactive database block is created as a child of the current page and embedded directly in the document, automatically expanding past the text margin for comfortable horizontal scrolling.
3. You can also paste a link to an existing Base page into the editor and choose **Paste as -> Inline base** to embed the same live database in multiple documents.

---

## 3. Property Types & Column Configuration

Click **`+`** at the right edge of the table header to add a property, or click any column header to rename, change type, configure options/formatting, resize, reorder, hide, or delete it.

> [!NOTE]
> Every Base has one primary `Title` column (`isPrimary: true`). The primary column can be renamed and resized, but its type remains `Text` and it cannot be deleted.

| Property Type | Description & Options |
|---|---|
| **Text** | Single-line or wrapped multi-line plain text. |
| **Number** | Numeric values with `plain`, `commas`, `percent`, or `currency` (`USD`, `JPY`, `EUR`, `GBP`, etc.) formatting and optional decimal precision. |
| **Select** | Single choice pill from custom colored options. |
| **Multi-select** | Multiple colored choice tags per cell. |
| **Status** | Workflow status pills organized into three fixed lifecycle groups: **To-do**, **In progress**, and **Complete**. |
| **Date** | Calendar date (`YYYY-MM-DD`) with optional time (`24h` / `12h`). |
| **Checkbox** | Boolean toggle (`true` / `false`). |
| **URL** | Validated clickable external link (`https://`, `http://`, `mailto:`). |
| **Email** | Clickable `mailto:` address. |
| **Person** | One or more workspace members with avatar badges. |
| **Page** | Reference links to pages within your workspace. |
| **Relation** | Links to rows in the same Base or another Base in the workspace (with optional bidirectional sync). |
| **Formula** | Computed read-only column evaluated from row properties (see §4). |
| **System Fields** | Read-only audit metadata: **Created time**, **Last edited time**, **Created by**, and **Last edited by**. |

When converting an existing column to a new type (for example `Text` -> `Number` or `Select` -> `Multi-select`), compatible cell values are automatically coerced in a transaction while incompatible values are safely cleared.

---

## 4. Writing Formulas

Formula columns evaluate expressions per row using `prop("Property Name")` (case-insensitive).

### 4.1 Supported Operators & Functions

- **Arithmetic & String Operators**: `+` (numeric addition or string concatenation), `-`, `*`, `/`, `%`, unary `-`.
- **Comparisons & Logic**: `==`, `!=`, `<`, `<=`, `>`, `>=`, `and` / `&&`, `or` / `||`, `not` / `!`.
- **Conditionals & Null Checks**:
  - `if(condition, thenValue, elseValue)` — lazy branch evaluation
  - `ifs(cond1, val1, cond2, val2, defaultVal)`
  - `empty(value)`, `coalesce(a, b, ...)`
- **Math Functions**: `round(n, [precision])`, `floor(n)`, `ceil(n)`, `abs(n)`, `min(...)`, `max(...)`, `sum(...)`, `pow(base, exp)`, `sqrt(n)`, `mod(a, b)`, `toNumber(x)`.
- **Text & List Functions**: `concat(...)`, `join(sep, ...)`, `length(x)`, `lower(s)`, `upper(s)`, `trim(s)`, `contains(haystack, needle)`, `startsWith(s, prefix)`, `endsWith(s, suffix)`, `replace(s, old, new)`, `replaceAll(s, old, new)`, `slice(s, start, [end])`, `toString(x)`.
- **Date Functions**: `now()`, `today()`, `dateBetween(d1, d2, unit)`, `dateAdd(d, amount, unit)`, `dateSubtract(d, amount, unit)`, `formatDate(d, "YYYY-MM-DD")`, `year(d)`, `month(d)`, `day(d)`.

### 4.2 Formula Examples

```text
# Discounted price when subtotal exceeds 100
if(prop("Price") > 100, round(prop("Price") * 0.9, 2), prop("Price"))

# Status completion badge (Select & Status columns resolve to their option name)
if(prop("Status") == "Done", "Completed", concat("Pending: ", prop("Title")))

# Days elapsed since row creation
dateBetween(now(), prop("Created time"), "days")
```

### 4.3 Formula Error Codes

| Error Code | Cause | Resolution |
|---|---|---|
| `#SYNTAX!` | Unclosed parenthesis/quote or invalid syntax | Check parentheses, quotes, and function arguments |
| `#REF!` | `prop("...")` names a non-existent or deleted column | Update `prop("...")` to match the current column name |
| `#CYCLE!` | Formula references itself directly or through another formula | Break the circular dependency between formula columns |
| `#DIV/0!` | Division or modulo by `0` | Guard denominator with `if(prop("Count") != 0, ..., 0)` |
| `#TYPE!` | Incompatible operand types (e.g., `"abc" - 5`) | Convert strings with `toNumber(...)` or check column types |
| `#ERROR!` | Domain error (e.g., `sqrt(-1)` or invalid date unit) | Validate input ranges and date unit strings |

---

## 5. Views, Filtering, Sorting, Grouping & Row Drawer

- **Multiple Saved Views**: Create multiple **Table** and **Board** view tabs on the same Base. Each view independently persists its visible columns, column widths/order, filters, sorts, grouping, and cell wrapping. Deep-link directly to a view via `?view=<viewId>`.
- **Filtering**: Combine multiple filter rules with `AND` or `OR` conjunctions (`is`, `is not`, `contains`, `does not contain`, `>`, `>=`, `<`, `<=`, `is any of`, `is none of`, `is empty`, `is not empty`, and relative date filters such as `today`, `past`, `future`, `within past N days`).
- **Sorting & Grouping**: Stack multi-column sort rules (`Ascending` / `Descending`) and group rows by `Status`, `Select`, `Checkbox`, or `Person`.
- **Batch Selection & Record Detail Drawer**:
  - Select multiple rows via the left row checkboxes to delete records in batch.
  - Click the expand button on any row (or click a card in Board view) to open the **Record Detail Drawer** (`?row=<rowId>`) and edit all properties in a clean vertical form.

### 5.1 Per-Row Rich-Text Pages (Drawer Body & Full-Page View)

Every record in an Open Base can hold a full collaborative Docmost rich-text document alongside its structured properties:

- **Collaborative Rich-Text Body in the Drawer**:
  - Below the property list inside the **Record Detail Drawer**, the **Page content** (`本文`) section mounts a live collaborative editor supporting headings, checklists, tables, callouts, code blocks, images, file attachments, diagrams, and slash commands — safely isolated from any host document even when the Base is embedded inline via `/base`.
  - Rows with non-empty rich-text content display a subtle document badge (**Has page content** / `ページ本文あり`) in both **Table** and **Board** views.
- **Open as Full Page & Row Properties Header**:
  - Click **Open as full page** (`フルページで開く`) in the drawer header to open the record at its own canonical page URL (`/s/:spaceSlug/p/:slug`).
  - When viewing a row as a full page, a **Row Properties** header appears above the document title with a one-click back-link to the parent Base and a collapsible panel where all typed row properties remain directly editable.
- **Bidirectional Title Sync, Sidebar Hierarchy & Trash Cascade**:
  - Editing a row's primary `Title` cell updates the linked page's title, and renaming the page from its full-page header automatically updates the row's primary cell and dependent formulas in real time.
  - Initialized row pages appear nested beneath their parent Base in the Space sidebar tree and breadcrumbs, inherit Space/page permissions and public sharing, and move to Trash automatically when their row is deleted.

---

## 6. Permissions, Public Sharing & CSV Export

- **Role-Based Access Control**:
  - **Space Admins & Writers** (and users granted page-level edit permission) can modify schema columns, views, and rows in real time with live Socket.IO synchronization across open browser tabs.
  - **Space Readers** (and viewers of locked pages) get a strictly read-only interface where all mutation controls are disabled.
- **Public Shares & Published Public Spaces**:
  - Sharing a Base page via **Share to web** (`/share/...`), embedding an inline Base inside a shared page, or publishing a Space (`/docs/:spaceSlug/...`) automatically renders the Base in read-only mode for anonymous visitors without exposing private workspace member emails or unshared pages.
- **CSV Export**:
  - Click **Export CSV** in the Base toolbar to download an RFC 4180 `.csv` file reflecting the active view's visible columns, filters, sort order, and evaluated formula values.

---

## 7. AI Assistant & MCP Integration

When **Model Context Protocol (MCP)** is enabled for the workspace (**Settings > AI & MCP > MCP**), AI assistants such as Claude Code, claude.ai, Cursor, and ChatGPT can inspect and manage Open Base tables directly over `<APP_URL>/mcp`:

- **Read & Query (`read` or `write` scope)**: `list_bases`, `get_base`, `query_base_rows`, `get_base_row` (including per-row rich-text Markdown bodies), and `export_base_csv`.
- **Create & Update (`write` scope)**: `create_base` (including `embedInParent: true` for inline `/base` blocks), `convert_page_to_base`, `create_base_property`, `update_base_property`, `move_base_property`, `create_base_view`, `update_base_view`, `create_base_row`, `update_base_row` (accepting property names, choice option names, and rich-text row body Markdown), and `move_base_row`.
- **Non-Destructive Safety**: Destructive delete operations (deleting rows, columns, or views) are intentionally omitted from MCP tools.

See the [Open MCP Operational Guide](./guide-open-mcp.md) and [ADR-0003](../v1-4-0/adr-0003-open-mcp-base-integration.md) for setup and tool contracts.

---

## 参考リンク (References)

- **参考仕様（本家 Docmost Enterprise 版ドキュメント）**: [Docmost Bases Documentation (`https://docmost.com/docs/bases`)](https://docmost.com/docs/bases)
  - ※ 上記リンクは本家 Docmost Enterprise 版における公開ユーザーガイドの参考引用です。`open-docmost` の Database Table（Open Base）機能および数式エンジンは、プロプライエタリな `ee/` および `packages/base-formula/` のコードを一切参照・改変せず、公開仕様および既存の AGPL-3.0 データベースマイグレーション定義のみから独自にクリーンルーム実装された **GNU AGPL-3.0** 実装です（詳細は [ADR-0002](../v1-2-0/adr-0002-open-base-architecture.md) を参照）。
  - *Note: Upstream Docmost's public Bases documentation is cited strictly as an external functional reference. `open-docmost` provides an independent, 100% clean-room GNU AGPL-3.0 server, formula engine, and client implementation built without reading, importing, copying, or modifying any `ee/` or `packages/base-formula/` files.*
