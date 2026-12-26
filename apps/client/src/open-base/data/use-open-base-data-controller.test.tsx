import React from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import { MemoryRouter, useLocation } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  useOpenBaseController,
  type IBaseInfoResponse,
  type IBaseRowsQueryResponse,
} from "../types/open-base.types";
import {
  useOpenBaseRowBodyHasContentSync,
  useOpenBaseRowPageController,
} from "../types/open-base-row-bridge";
import { baseQueryKeys } from "./base-query-keys";
import "./index";

const serviceMocks = vi.hoisted(() => ({
  createBase: vi.fn(),
  convertPageToBase: vi.fn(),
  getBaseInfo: vi.fn(),
  createBaseProperty: vi.fn(),
  updateBaseProperty: vi.fn(),
  moveBaseProperty: vi.fn(),
  deleteBaseProperty: vi.fn(),
  queryBaseRows: vi.fn(),
  createBaseRow: vi.fn(),
  updateBaseRowCells: vi.fn(),
  moveBaseRow: vi.fn(),
  deleteBaseRows: vi.fn(),
  ensureBaseRowPage: vi.fn(),
  getBaseRowPageContent: vi.fn(),
  getBaseRowByBodyPage: vi.fn(),
  createBaseView: vi.fn(),
  updateBaseView: vi.fn(),
  deleteBaseView: vi.fn(),
  exportBaseCsv: vi.fn(),
  downloadBaseCsv: vi.fn(),
}));

vi.mock("./base-api.service", () => serviceMocks);

const baseInfoFixture: IBaseInfoResponse = {
  page: {
    id: "page-uuid-1",
    slugId: "slug123456",
    title: "Product Roadmap",
    icon: null,
    spaceId: "space-1",
    parentPageId: null,
    isBase: true,
    baseSchemaVersion: 1,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
  },
  permissions: { canView: true, canEdit: true },
  properties: [
    {
      id: "prpTitle",
      pageId: "page-uuid-1",
      name: "Title",
      type: "text",
      position: "a0",
      typeOptions: null,
      isPrimary: true,
      schemaVersion: 1,
      workspaceId: "ws-1",
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
    },
    {
      id: "prpStatus",
      pageId: "page-uuid-1",
      name: "Status",
      type: "status",
      position: "a1",
      typeOptions: null,
      isPrimary: false,
      schemaVersion: 1,
      workspaceId: "ws-1",
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
    },
  ],
  views: [
    {
      id: "view-table",
      pageId: "page-uuid-1",
      name: "Table",
      type: "table",
      position: "a0",
      config: {
        columnOrder: ["prpTitle", "prpStatus"],
        hiddenPropertyIds: ["prpStatus"],
      },
      workspaceId: "ws-1",
      creatorId: "user-1",
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
    },
    {
      id: "view-board",
      pageId: "page-uuid-1",
      name: "Board",
      type: "board",
      position: "a1",
      config: {
        groupByPropertyId: "prpStatus",
        filters: [
          {
            id: "f1",
            propertyId: "prpTitle",
            operator: "is_not_empty",
          },
        ],
      },
      workspaceId: "ws-1",
      creatorId: "user-1",
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
    },
  ],
  members: [],
  pages: [],
};

const rowsFixture: IBaseRowsQueryResponse = {
  rows: [
    {
      id: "row-1",
      pageId: "page-uuid-1",
      cells: { prpTitle: "Milestone 1" },
      computedCells: {},
      position: "a0",
      creatorId: "user-1",
      lastUpdatedById: "user-1",
      workspaceId: "ws-1",
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
    },
  ],
  totalCount: 1,
  limit: 100,
  offset: 0,
  hasMore: false,
  nextOffset: null,
};

describe("useOpenBaseDataController & registerOpenBaseControllerHook", () => {
  beforeEach(() => {
    Object.values(serviceMocks).forEach((fn) => fn.mockReset());
  });

  it("registers with useOpenBaseController and syncs ?view= in URL when full-page (!embedded) while preserving other params", async () => {
    serviceMocks.getBaseInfo.mockResolvedValue(baseInfoFixture);
    serviceMocks.queryBaseRows.mockResolvedValue(rowsFixture);
    serviceMocks.downloadBaseCsv.mockResolvedValue({
      blob: new Blob(["Title\r\nMilestone 1\r\n"]),
      fileName: "Product Roadmap.csv",
    });

    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });

    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <MemoryRouter
        initialEntries={[
          "/s/eng/p/product-roadmap-slug123456?row=row-1&view=view-board#top",
        ]}
      >
        <QueryClientProvider client={queryClient}>
          {children}
        </QueryClientProvider>
      </MemoryRouter>
    );

    const { result } = renderHook(
      () => ({
        controller: useOpenBaseController({
          pageId: "slug123456",
          embedded: false,
          editable: true,
        }),
        location: useLocation(),
      }),
      { wrapper },
    );

    await waitFor(() =>
      expect(result.current.controller.base?.page.id).toBe("page-uuid-1"),
    );
    await waitFor(() => expect(result.current.controller.rows).toHaveLength(1));

    // Selected view-board from ?view=view-board URL param!
    expect(result.current.controller.activeViewId).toBe("view-board");
    expect(result.current.controller.groupByPropertyId).toBe("prpStatus");
    expect(result.current.controller.filters).toHaveLength(1);

    // Switch to view-table -> updates ?view=view-table while preserving ?row=row-1 and #top
    act(() => {
      result.current.controller.setActiveViewId("view-table");
    });

    await waitFor(() => {
      expect(result.current.controller.activeViewId).toBe("view-table");
    });
    const params = new URLSearchParams(result.current.location.search);
    expect(params.get("view")).toBe("view-table");
    expect(params.get("row")).toBe("row-1");
    expect(result.current.location.hash).toBe("#top");

    // Export CSV uses canonical page UUID and visible non-hidden columns of view-table
    await act(async () => {
      await result.current.controller.exportCsv();
    });
    expect(serviceMocks.downloadBaseCsv).toHaveBeenCalledWith(
      expect.objectContaining({
        pageId: "page-uuid-1",
        viewId: "view-table",
        visiblePropertyIds: ["prpTitle"],
      }),
      "Product Roadmap.csv",
    );
  });

  it("keeps view selection purely in local state without mutating URL when embedded=true", async () => {
    serviceMocks.getBaseInfo.mockResolvedValue(baseInfoFixture);
    serviceMocks.queryBaseRows.mockResolvedValue(rowsFixture);

    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });

    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <MemoryRouter initialEntries={["/s/eng/p/host-doc-1111111111?foo=bar"]}>
        <QueryClientProvider client={queryClient}>
          {children}
        </QueryClientProvider>
      </MemoryRouter>
    );

    const { result } = renderHook(
      () => ({
        controller: useOpenBaseController({
          pageId: "page-uuid-1",
          embedded: true,
          editable: true,
        }),
        location: useLocation(),
      }),
      { wrapper },
    );

    await waitFor(() =>
      expect(result.current.controller.activeViewId).toBe("view-table"),
    );

    act(() => {
      result.current.controller.setActiveViewId("view-board");
    });

    expect(result.current.controller.activeViewId).toBe("view-board");
    expect(result.current.location.search).toBe("?foo=bar");
  });

  it("supports search, loadMoreRows pagination, CRUD controller actions, and explicitOverride zero-fetch mode", async () => {
    serviceMocks.getBaseInfo.mockResolvedValue(baseInfoFixture);
    serviceMocks.queryBaseRows
      .mockResolvedValueOnce({
        ...rowsFixture,
        hasMore: true,
        nextOffset: 100,
        totalCount: 120,
      })
      .mockResolvedValue({
        rows: [
          ...rowsFixture.rows,
          {
            ...rowsFixture.rows[0],
            id: "row-2",
            cells: { prpTitle: "Milestone 2" },
            position: "a1",
          },
        ],
        totalCount: 120,
        limit: 200,
        offset: 0,
        hasMore: false,
        nextOffset: null,
      });

    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });

    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <MemoryRouter initialEntries={["/s/eng/p/product-roadmap-slug123456"]}>
        <QueryClientProvider client={queryClient}>
          {children}
        </QueryClientProvider>
      </MemoryRouter>
    );

    const { result } = renderHook(
      () =>
        useOpenBaseController({
          pageId: "page-uuid-1",
          embedded: false,
          editable: true,
        }),
      { wrapper },
    );

    await waitFor(() => expect(result.current.rows).toHaveLength(1));
    expect(result.current.hasMore).toBe(true);

    await act(async () => {
      await result.current.loadMoreRows();
    });

    await waitFor(() => expect(result.current.rows).toHaveLength(2));
    expect(serviceMocks.queryBaseRows).toHaveBeenCalledWith(
      expect.objectContaining({
        pageId: "page-uuid-1",
        limit: 200,
        offset: 0,
      }),
    );

    act(() => {
      result.current.setSearch("Milestone");
    });
    expect(result.current.search).toBe("Milestone");

    // Verify explicitOverride disables internal queries (`enabled: false`)
    serviceMocks.getBaseInfo.mockClear();
    serviceMocks.queryBaseRows.mockClear();

    const mockOverride = {
      ...result.current,
      search: "overridden",
    };

    const { result: overridden } = renderHook(
      () => useOpenBaseController({ pageId: "other-page-id" }, mockOverride),
      { wrapper },
    );
    expect(overridden.current.search).toBe("overridden");
    expect(serviceMocks.getBaseInfo).not.toHaveBeenCalled();
    expect(serviceMocks.queryBaseRows).not.toHaveBeenCalled();
  });

  it("wires ensureRowBodyPage and getRowBodyPageContent onto IOpenBaseController using canonicalPageId and resolved publicContext", async () => {
    serviceMocks.getBaseInfo.mockResolvedValue(baseInfoFixture);
    serviceMocks.queryBaseRows.mockResolvedValue(rowsFixture);
    serviceMocks.ensureBaseRowPage.mockResolvedValue({
      created: true,
      page: {
        id: "body-page-1",
        slugId: "body123456",
        title: "Milestone 1",
        icon: null,
        spaceId: "space-1",
        spaceSlug: "eng",
        hasContent: false,
        content: null,
        canOpenFullPage: true,
      },
      row: {
        ...rowsFixture.rows[0],
        bodyPage: {
          id: "body-page-1",
          slugId: "body123456",
          hasContent: false,
        },
      },
    });
    serviceMocks.getBaseRowPageContent.mockResolvedValue({
      page: {
        id: "body-page-1",
        slugId: "body123456",
        title: "Milestone 1",
        icon: null,
        spaceId: "space-1",
        spaceSlug: "eng",
        hasContent: true,
        content: { type: "doc", content: [] },
        canOpenFullPage: true,
      },
    });

    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });

    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <MemoryRouter initialEntries={["/share/shr_pub_1/p/roadmap-slug123456"]}>
        <QueryClientProvider client={queryClient}>
          {children}
        </QueryClientProvider>
      </MemoryRouter>
    );

    const { result } = renderHook(
      () =>
        useOpenBaseController({
          pageId: "slug123456",
          embedded: false,
          editable: true,
        }),
      { wrapper },
    );

    await waitFor(() =>
      expect(result.current.base?.page.id).toBe("page-uuid-1"),
    );

    expect(typeof result.current.ensureRowBodyPage).toBe("function");
    expect(typeof result.current.getRowBodyPageContent).toBe("function");

    const ensured = await act(async () =>
      result.current.ensureRowBodyPage!("row-1"),
    );
    expect(serviceMocks.ensureBaseRowPage).toHaveBeenCalledWith({
      pageId: "page-uuid-1",
      rowId: "row-1",
    });
    expect(ensured.page.slugId).toBe("body123456");

    const content = await act(async () =>
      result.current.getRowBodyPageContent!("row-1"),
    );
    expect(serviceMocks.getBaseRowPageContent).toHaveBeenCalledWith({
      pageId: "page-uuid-1",
      rowId: "row-1",
      shareId: "shr_pub_1",
    });
    expect(content.page?.hasContent).toBe(true);
  });

  it("registers useOpenBaseRowPageController and useOpenBaseRowBodyHasContentSync to coordinate full-page row header and optimistic hasContent updates", async () => {
    serviceMocks.getBaseRowByBodyPage.mockResolvedValue({
      found: true,
      basePage: baseInfoFixture.page,
      row: {
        ...rowsFixture.rows[0],
        bodyPage: {
          id: "body-page-1",
          slugId: "body123456",
          hasContent: false,
        },
      },
      properties: baseInfoFixture.properties,
      permissions: { canView: true, canEdit: true },
    });
    serviceMocks.updateBaseRowCells.mockResolvedValue({
      row: {
        ...rowsFixture.rows[0],
        cells: { prpTitle: "Updated Milestone" },
        bodyPage: {
          id: "body-page-1",
          slugId: "body123456",
          hasContent: false,
        },
      },
    });

    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    const rowsKey = baseQueryKeys.rows("page-uuid-1", {});
    queryClient.setQueryData<IBaseRowsQueryResponse>(rowsKey, {
      ...rowsFixture,
      rows: [
        {
          ...rowsFixture.rows[0],
          bodyPage: {
            id: "body-page-1",
            slugId: "body123456",
            hasContent: false,
          },
        },
      ],
    });

    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <MemoryRouter initialEntries={["/s/eng/p/milestone-1-body123456"]}>
        <QueryClientProvider client={queryClient}>
          {children}
        </QueryClientProvider>
      </MemoryRouter>
    );

    const { result } = renderHook(
      () => ({
        rowPageCtrl: useOpenBaseRowPageController({
          bodyPageId: "body-page-1",
          editable: true,
        }),
        syncHasContent: useOpenBaseRowBodyHasContentSync(),
      }),
      { wrapper },
    );

    await waitFor(() =>
      expect(result.current.rowPageCtrl.data?.found).toBe(true),
    );
    expect(serviceMocks.getBaseRowByBodyPage).toHaveBeenCalledWith({
      bodyPageId: "body-page-1",
    });

    // Optimistic hasContent sync updates both rows cache and byBodyPage cache
    act(() => {
      result.current.syncHasContent({
        basePageId: "page-uuid-1",
        rowId: "row-1",
        bodyPageId: "body-page-1",
        hasContent: true,
      });
    });

    expect(
      queryClient.getQueryData<IBaseRowsQueryResponse>(rowsKey)?.rows[0]
        .bodyPage?.hasContent,
    ).toBe(true);
    await waitFor(() => {
      expect(result.current.rowPageCtrl.data?.row?.bodyPage?.hasContent).toBe(
        true,
      );
    });

    await act(async () => {
      await result.current.rowPageCtrl.updateRowCells("page-uuid-1", "row-1", {
        prpTitle: "Updated Milestone",
      });
    });
    expect(serviceMocks.updateBaseRowCells).toHaveBeenCalledWith({
      pageId: "page-uuid-1",
      rowId: "row-1",
      cells: { prpTitle: "Updated Milestone" },
    });
  });
});
