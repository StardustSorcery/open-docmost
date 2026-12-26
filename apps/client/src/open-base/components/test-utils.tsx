/* eslint-disable react-refresh/only-export-components */
import React, { type ReactNode } from "react";
import { MantineProvider } from "@mantine/core";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { render } from "@testing-library/react";
import { vi } from "vitest";
import {
  OpenBaseControllerContext,
  type IBaseInfoResponse,
  type IBaseProperty,
  type IBaseRow,
  type IBaseView,
  type IOpenBaseController,
} from "../types/open-base.types";

export function installDomMocks() {
  Object.defineProperty(window, "matchMedia", {
    configurable: true,
    writable: true,
    value: vi.fn().mockImplementation((query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      addListener: vi.fn(),
      removeListener: vi.fn(),
      dispatchEvent: vi.fn(),
    })),
  });

  if (typeof window.ResizeObserver === "undefined") {
    class MockResizeObserver {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
    Object.defineProperty(window, "ResizeObserver", {
      configurable: true,
      writable: true,
      value: MockResizeObserver,
    });
  }

  if (!HTMLElement.prototype.scrollIntoView) {
    HTMLElement.prototype.scrollIntoView = vi.fn();
  }
}

export function createSampleProperties(): IBaseProperty[] {
  const now = "2026-06-01T10:00:00.000Z";
  return [
    {
      id: "prpTitle",
      pageId: "page-base-1",
      name: "Title",
      type: "text",
      position: "a0",
      typeOptions: null,
      isPrimary: true,
      schemaVersion: 1,
      workspaceId: "ws-1",
      createdAt: now,
      updatedAt: now,
    },
    {
      id: "prpStatus",
      pageId: "page-base-1",
      name: "Status",
      type: "status",
      position: "a1",
      typeOptions: {
        options: [
          { id: "optTodo", name: "Not started", color: "gray" },
          { id: "optDoing", name: "In progress", color: "blue" },
          { id: "optDone", name: "Done", color: "green" },
        ],
        groups: [
          { key: "todo", name: "To-do", optionIds: ["optTodo"] },
          { key: "in_progress", name: "In progress", optionIds: ["optDoing"] },
          { key: "complete", name: "Complete", optionIds: ["optDone"] },
        ],
        defaultOptionId: "optTodo",
      },
      isPrimary: false,
      schemaVersion: 1,
      workspaceId: "ws-1",
      createdAt: now,
      updatedAt: now,
    },
    {
      id: "prpBudget",
      pageId: "page-base-1",
      name: "Budget",
      type: "number",
      position: "a2",
      typeOptions: { format: "currency", currencyCode: "USD", precision: 2 },
      isPrimary: false,
      schemaVersion: 1,
      workspaceId: "ws-1",
      createdAt: now,
      updatedAt: now,
    },
    {
      id: "prpTags",
      pageId: "page-base-1",
      name: "Tags",
      type: "multi_select",
      position: "a3",
      typeOptions: {
        options: [
          { id: "optUrgent", name: "Urgent", color: "red" },
          { id: "optBackend", name: "Backend", color: "indigo" },
        ],
      },
      isPrimary: false,
      schemaVersion: 1,
      workspaceId: "ws-1",
      createdAt: now,
      updatedAt: now,
    },
    {
      id: "prpDone",
      pageId: "page-base-1",
      name: "Approved",
      type: "checkbox",
      position: "a4",
      typeOptions: null,
      isPrimary: false,
      schemaVersion: 1,
      workspaceId: "ws-1",
      createdAt: now,
      updatedAt: now,
    },
    {
      id: "prpDue",
      pageId: "page-base-1",
      name: "Due Date",
      type: "date",
      position: "a5",
      typeOptions: { includeTime: false, dateFormat: "iso" },
      isPrimary: false,
      schemaVersion: 1,
      workspaceId: "ws-1",
      createdAt: now,
      updatedAt: now,
    },
    {
      id: "prpUrl",
      pageId: "page-base-1",
      name: "Website",
      type: "url",
      position: "a6",
      typeOptions: null,
      isPrimary: false,
      schemaVersion: 1,
      workspaceId: "ws-1",
      createdAt: now,
      updatedAt: now,
    },
    {
      id: "prpEmail",
      pageId: "page-base-1",
      name: "Contact",
      type: "email",
      position: "a7",
      typeOptions: null,
      isPrimary: false,
      schemaVersion: 1,
      workspaceId: "ws-1",
      createdAt: now,
      updatedAt: now,
    },
    {
      id: "prpOwner",
      pageId: "page-base-1",
      name: "Owner",
      type: "person",
      position: "a8",
      typeOptions: { allowMultiple: true },
      isPrimary: false,
      schemaVersion: 1,
      workspaceId: "ws-1",
      createdAt: now,
      updatedAt: now,
    },
    {
      id: "prpDoc",
      pageId: "page-base-1",
      name: "Spec Page",
      type: "page",
      position: "a9",
      typeOptions: { allowMultiple: false },
      isPrimary: false,
      schemaVersion: 1,
      workspaceId: "ws-1",
      createdAt: now,
      updatedAt: now,
    },
    {
      id: "prpRel",
      pageId: "page-base-1",
      name: "Related Tasks",
      type: "relation",
      position: "b0",
      typeOptions: { targetPageId: "page-base-2", allowMultiple: true },
      isPrimary: false,
      schemaVersion: 1,
      workspaceId: "ws-1",
      createdAt: now,
      updatedAt: now,
    },
    {
      id: "prpFormula",
      pageId: "page-base-1",
      name: "Summary Formula",
      type: "formula",
      position: "b1",
      typeOptions: {
        expression: 'concat(prop("Title"), "!")',
        resultFormat: "auto",
      },
      isPrimary: false,
      schemaVersion: 1,
      workspaceId: "ws-1",
      createdAt: now,
      updatedAt: now,
    },
    {
      id: "prpCreatedBy",
      pageId: "page-base-1",
      name: "Created By",
      type: "created_by",
      position: "b2",
      typeOptions: null,
      isPrimary: false,
      schemaVersion: 1,
      workspaceId: "ws-1",
      createdAt: now,
      updatedAt: now,
    },
  ];
}

export function createSampleViews(): IBaseView[] {
  const now = "2026-06-01T10:00:00.000Z";
  return [
    {
      id: "view-table-1",
      pageId: "page-base-1",
      name: "All Tasks",
      type: "table",
      position: "a0",
      config: {},
      workspaceId: "ws-1",
      creatorId: "user-1",
      createdAt: now,
      updatedAt: now,
    },
    {
      id: "view-board-1",
      pageId: "page-base-1",
      name: "Kanban Board",
      type: "board",
      position: "a1",
      config: {
        groupByPropertyId: "prpStatus",
      },
      workspaceId: "ws-1",
      creatorId: "user-1",
      createdAt: now,
      updatedAt: now,
    },
  ];
}

export function createSampleRows(): IBaseRow[] {
  return [
    {
      id: "row-1",
      pageId: "page-base-1",
      cells: {
        prpTitle: "Launch Alpha",
        prpStatus: "optDoing",
        prpBudget: 1250.5,
        prpTags: ["optUrgent"],
        prpDone: true,
        prpDue: "2026-07-15",
        prpUrl: "https://example.com/alpha",
        prpEmail: "alpha@example.com",
        prpOwner: ["user-1"],
        prpDoc: ["page-doc-1"],
        prpRel: ["rel-row-99"],
      },
      computedCells: {
        prpFormula: "Launch Alpha!",
      },
      position: "a0",
      creatorId: "user-1",
      lastUpdatedById: "user-1",
      creator: { id: "user-1", name: "Alice Rivera", avatarUrl: null },
      lastUpdatedBy: { id: "user-1", name: "Alice Rivera", avatarUrl: null },
      workspaceId: "ws-1",
      createdAt: "2026-06-01T10:00:00.000Z",
      updatedAt: "2026-06-02T12:00:00.000Z",
    },
    {
      id: "row-2",
      pageId: "page-base-1",
      cells: {
        prpTitle: "Unsafe Link Row",
        prpStatus: "optTodo",
        prpBudget: 400,
        prpDone: false,
        prpUrl: "javascript:alert(1)",
        prpEmail: "bob@example.com",
      },
      computedCells: {
        prpFormula: {
          __formulaError: true,
          code: "#DIV/0!",
          message: "Division by zero",
        },
      },
      position: "a1",
      creatorId: "user-2",
      lastUpdatedById: "user-2",
      creator: { id: "user-2", name: "Bob Chen", avatarUrl: null },
      lastUpdatedBy: { id: "user-2", name: "Bob Chen", avatarUrl: null },
      workspaceId: "ws-1",
      createdAt: "2026-06-03T08:00:00.000Z",
      updatedAt: "2026-06-03T09:30:00.000Z",
    },
  ];
}

export function createSampleBaseInfo(
  overrides: Partial<IBaseInfoResponse> = {},
): IBaseInfoResponse {
  return {
    page: {
      id: "page-base-1",
      slugId: "base123456",
      title: "Product Roadmap",
      icon: null,
      spaceId: "space-1",
      spaceSlug: "engineering",
      parentPageId: null,
      isBase: true,
      baseSchemaVersion: 1,
      createdAt: "2026-06-01T10:00:00.000Z",
      updatedAt: "2026-06-01T10:00:00.000Z",
    },
    permissions: {
      canView: true,
      canEdit: true,
    },
    properties: createSampleProperties(),
    views: createSampleViews(),
    members: [
      {
        id: "user-1",
        name: "Alice Rivera",
        avatarUrl: null,
        email: "alice@example.com",
      },
      {
        id: "user-2",
        name: "Bob Chen",
        avatarUrl: null,
        email: "bob@example.com",
      },
    ],
    pages: [
      {
        id: "page-doc-1",
        slugId: "doc1234567",
        title: "Architecture Spec",
        icon: null,
        spaceId: "space-1",
        isBase: false,
      },
      {
        id: "page-base-2",
        slugId: "relbase123",
        title: "Sprint Backlog",
        icon: null,
        spaceId: "space-1",
        isBase: true,
      },
    ],
    ...overrides,
  };
}

export function createMockController(
  overrides: Partial<IOpenBaseController> = {},
): IOpenBaseController {
  const base =
    overrides.base !== undefined ? overrides.base : createSampleBaseInfo();
  const views = base?.views ?? [];
  const activeView =
    overrides.activeView !== undefined
      ? overrides.activeView
      : (views[0] ?? null);
  const rows = overrides.rows ?? createSampleRows();

  return {
    base,
    isLoadingBase: false,
    isBaseError: false,
    baseError: null,

    activeView,
    activeViewId: activeView?.id ?? null,
    setActiveViewId: vi.fn(),

    filters: activeView?.config?.filters ?? [],
    filterConjunction: activeView?.config?.filterConjunction ?? "and",
    sorts: activeView?.config?.sorts ?? [],
    groupByPropertyId: activeView?.config?.groupByPropertyId ?? null,
    search: "",
    setSearch: vi.fn(),

    rows,
    totalCount: rows.length,
    hasMore: false,
    isLoadingRows: false,
    isFetchingRows: false,
    relationTitles: {
      "rel-row-99": {
        id: "rel-row-99",
        pageId: "page-base-2",
        title: "Backend API Task",
      },
    },
    groups: [],
    presencePeers: [],

    loadMoreRows: vi.fn().mockResolvedValue(undefined),
    refetchAll: vi.fn().mockResolvedValue(undefined),

    createProperty: vi.fn().mockImplementation(async (input) => ({
      property: {
        id: "prpNew",
        pageId: base?.page.id ?? "page-base-1",
        name: input.name ?? "New Property",
        type: input.type,
        position: "z0",
        typeOptions: input.typeOptions ?? null,
        isPrimary: false,
        schemaVersion: 1,
        workspaceId: "ws-1",
        createdAt: "2026-06-01T10:00:00.000Z",
        updatedAt: "2026-06-01T10:00:00.000Z",
      },
      baseSchemaVersion: 2,
    })),
    updateProperty: vi.fn().mockImplementation(async (input) => ({
      property: {
        ...(base?.properties.find((p) => p.id === input.propertyId) ??
          createSampleProperties()[0]),
        ...(input.name !== undefined ? { name: input.name } : {}),
        ...(input.type !== undefined ? { type: input.type } : {}),
        ...(input.typeOptions !== undefined
          ? { typeOptions: input.typeOptions }
          : {}),
      },
      baseSchemaVersion: 2,
    })),
    moveProperty: vi.fn().mockImplementation(async (input) => ({
      property:
        base?.properties.find((p) => p.id === input.propertyId) ??
        createSampleProperties()[0],
      position: "a05",
    })),
    deleteProperty: vi.fn().mockImplementation(async (propertyId) => ({
      deletedPropertyId: propertyId,
      baseSchemaVersion: 2,
    })),

    createRow: vi.fn().mockImplementation(async (input) => ({
      row: {
        id: "row-new",
        pageId: base?.page.id ?? "page-base-1",
        cells: (input?.cells ?? {}) as Record<string, string>,
        computedCells: {},
        position: "z0",
        creatorId: "user-1",
        lastUpdatedById: "user-1",
        workspaceId: "ws-1",
        createdAt: "2026-06-01T10:00:00.000Z",
        updatedAt: "2026-06-01T10:00:00.000Z",
      },
    })),
    updateRowCells: vi.fn().mockImplementation(async (rowId) => ({
      row: rows.find((r) => r.id === rowId) ?? rows[0],
    })),
    moveRow: vi.fn().mockImplementation(async (input) => ({
      row: rows.find((r) => r.id === input.rowId) ?? rows[0],
    })),
    deleteRows: vi.fn().mockImplementation(async (rowIds) => ({
      deletedRowIds: rowIds,
      deletedCount: rowIds.length,
    })),

    createView: vi.fn().mockImplementation(async (input) => ({
      view: {
        id: "view-created",
        pageId: base?.page.id ?? "page-base-1",
        name: input.name ?? "New View",
        type: input.type ?? "table",
        position: "z0",
        config: input.config ?? {},
        workspaceId: "ws-1",
        creatorId: "user-1",
        createdAt: "2026-06-01T10:00:00.000Z",
        updatedAt: "2026-06-01T10:00:00.000Z",
      },
    })),
    updateView: vi.fn().mockImplementation(async (input) => ({
      view: {
        ...(activeView ?? createSampleViews()[0]),
        ...(input.name !== undefined ? { name: input.name } : {}),
        ...(input.type !== undefined ? { type: input.type } : {}),
        config: {
          ...(activeView?.config ?? {}),
          ...(input.config ?? {}),
        },
      },
    })),
    deleteView: vi.fn().mockImplementation(async (viewId) => ({
      deletedViewId: viewId,
    })),

    exportCsv: vi.fn().mockResolvedValue(undefined),
    broadcastPresence: vi.fn(),

    ensureRowBodyPage: vi.fn().mockImplementation(async (rowId: string) => {
      const targetRow = rows.find((r) => r.id === rowId) ?? rows[0];
      const title =
        typeof targetRow?.cells?.prpTitle === "string"
          ? targetRow.cells.prpTitle
          : "";
      return {
        created: false,
        page: {
          id: targetRow?.bodyPage?.id ?? `body-${rowId}`,
          slugId: targetRow?.bodyPage?.slugId ?? "body123456",
          title,
          icon: null,
          spaceId: base?.page.spaceId ?? "space-1",
          spaceSlug: base?.page.spaceSlug ?? "engineering",
          hasContent: targetRow?.bodyPage?.hasContent ?? false,
          content: null,
          canOpenFullPage: true,
        },
        row: {
          ...targetRow,
          bodyPage: {
            id: targetRow?.bodyPage?.id ?? `body-${rowId}`,
            slugId: targetRow?.bodyPage?.slugId ?? "body123456",
            hasContent: targetRow?.bodyPage?.hasContent ?? false,
          },
        },
      };
    }),
    getRowBodyPageContent: vi.fn().mockImplementation(async (rowId: string) => {
      const targetRow = rows.find((r) => r.id === rowId);
      if (!targetRow?.bodyPage) {
        return { page: null };
      }
      return {
        page: {
          id: targetRow.bodyPage.id,
          slugId: targetRow.bodyPage.slugId,
          title:
            typeof targetRow.cells?.prpTitle === "string"
              ? targetRow.cells.prpTitle
              : null,
          icon: null,
          spaceId: base?.page.spaceId ?? "space-1",
          spaceSlug: base?.page.spaceSlug ?? "engineering",
          hasContent: targetRow.bodyPage.hasContent,
          content: targetRow.bodyPage.hasContent
            ? {
                type: "doc",
                content: [
                  {
                    type: "paragraph",
                    content: [{ type: "text", text: "Read-only body text" }],
                  },
                ],
              }
            : null,
          canOpenFullPage: true,
        },
      };
    }),

    ...overrides,
  };
}

export function LocationProbe() {
  const location = useLocation();
  return (
    <output data-testid="router-location">
      {location.pathname}
      {location.search}
    </output>
  );
}

export function renderWithBaseProviders(
  ui: ReactNode,
  options: {
    initialEntries?: string[];
    controller?: IOpenBaseController | null;
    routePath?: string;
  } = {},
) {
  const {
    initialEntries = ["/s/engineering/p/product-roadmap-base123456"],
    controller = null,
    routePath,
  } = options;

  const content = routePath ? (
    <Routes>
      <Route
        path={routePath}
        element={
          <>
            {ui}
            <LocationProbe />
          </>
        }
      />
    </Routes>
  ) : (
    <>
      {ui}
      <LocationProbe />
    </>
  );

  const testQueryClient = new QueryClient({
    defaultOptions: {
      queries: {
        retry: false,
        staleTime: Infinity,
        refetchOnMount: false,
      },
      mutations: {
        retry: false,
      },
    },
  });
  testQueryClient.setQueryData(["collab-token"], { token: "" });

  return render(
    <QueryClientProvider client={testQueryClient}>
      <MantineProvider>
        <MemoryRouter initialEntries={initialEntries}>
          {controller ? (
            <OpenBaseControllerContext.Provider value={controller}>
              {content}
            </OpenBaseControllerContext.Provider>
          ) : (
            content
          )}
        </MemoryRouter>
      </MantineProvider>
    </QueryClientProvider>,
  );
}
