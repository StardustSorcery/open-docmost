import React from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import { createStore, Provider as JotaiProvider } from "jotai";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { treeDataAtom } from "@/features/page/tree/atoms/tree-data-atom";
import type { SpaceTreeNode } from "@/features/page/tree/types";
import type {
  IBaseConvertResponse,
  IBaseInfoResponse,
  IBaseRowByBodyPageResponse,
  IBaseRowEnsurePageResponse,
  IBaseRowPageContentResponse,
  IBaseRowsQueryResponse,
} from "../types/open-base.types";
import { baseQueryKeys } from "./base-query-keys";
import {
  detectPublicContextFromPathname,
  resolvePublicAccessContext,
} from "./public-context";
import {
  useBaseQuery,
  useBaseRowByBodyPageQuery,
  useBaseRowPageContentQuery,
  useBaseRowsQuery,
  useConvertPageToBaseMutation,
  useDeleteBaseRowsMutation,
  useEnsureBaseRowPageMutation,
  useUpdateBasePropertyMutation,
  useUpdateBaseRowCellsMutation,
  useUpdateBaseViewMutation,
} from "./base-queries";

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
}));

vi.mock("./base-api.service", () => serviceMocks);

function createTestQueryClient() {
  return new QueryClient({
    defaultOptions: {
      queries: { retry: false, staleTime: 60_000 },
      mutations: { retry: false },
    },
  });
}

const sampleBaseInfo: IBaseInfoResponse = {
  page: {
    id: "page-uuid-1",
    slugId: "slug123456",
    title: "Engineering Tasks",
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
  ],
  views: [
    {
      id: "view-1",
      pageId: "page-uuid-1",
      name: "Table",
      type: "table",
      position: "a0",
      config: { columnOrder: ["prpTitle"] },
      workspaceId: "ws-1",
      creatorId: "user-1",
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
    },
  ],
  members: [],
  pages: [],
};

describe("public-context & base-query-keys", () => {
  it("detects shareId from /share/:shareId/... and spaceSlug from /docs/:spaceSlug/...", () => {
    expect(
      detectPublicContextFromPathname("/share/shr_abc123/p/tasks-slug123456"),
    ).toEqual({ shareId: "shr_abc123" });
    expect(
      detectPublicContextFromPathname("/share/p/tasks-slug123456"),
    ).toBeUndefined();
    expect(
      detectPublicContextFromPathname("/docs/engineering/tasks-slug123456"),
    ).toEqual({ spaceSlug: "engineering" });
    expect(detectPublicContextFromPathname("/docs/engineering")).toEqual({
      spaceSlug: "engineering",
    });
    expect(
      detectPublicContextFromPathname("/s/engineering/p/tasks-slug123456"),
    ).toBeUndefined();

    expect(
      resolvePublicAccessContext(
        { shareId: "explicit-share" },
        "/docs/engineering/tasks",
      ),
    ).toEqual({ shareId: "explicit-share" });
  });

  it("produces deterministic TanStack Query v5 keys across equivalent row query params", () => {
    const keyA = baseQueryKeys.rows("page-1", {});
    const keyB = baseQueryKeys.rows("page-1", {
      limit: 100,
      offset: 0,
      filterConjunction: "and",
      filters: [],
      sorts: [],
      search: "  ",
    });
    expect(keyA).toEqual(keyB);
    expect(keyA[0]).toBe("open-base");
  });
});

describe("base-queries hooks", () => {
  beforeEach(() => {
    Object.values(serviceMocks).forEach((fn) => fn.mockReset());
    window.history.replaceState(null, "", "/");
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("disables useBaseQuery when pageId is empty (BaseEmbedView pendingKey contract) and auto-detects public route context", async () => {
    const queryClient = createTestQueryClient();
    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <MemoryRouter initialEntries={["/share/shr_999/p/host-page-1122334455"]}>
        <QueryClientProvider client={queryClient}>
          {children}
        </QueryClientProvider>
      </MemoryRouter>
    );

    const { result: emptyResult } = renderHook(() => useBaseQuery(""), {
      wrapper,
    });
    expect(emptyResult.current.fetchStatus).toBe("idle");
    expect(serviceMocks.getBaseInfo).not.toHaveBeenCalled();

    serviceMocks.getBaseInfo.mockResolvedValueOnce({
      ...sampleBaseInfo,
      permissions: { canView: true, canEdit: false },
    });

    const { result } = renderHook(() => useBaseQuery("page-uuid-1"), {
      wrapper,
    });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(serviceMocks.getBaseInfo).toHaveBeenCalledWith({
      pageId: "page-uuid-1",
      shareId: "shr_999",
    });
    expect(result.current.data?.permissions.canEdit).toBe(false);
  });

  it("patches cached page isBase=true, updates treeDataAtom, and invalidates page & space tree queries on useConvertPageToBaseMutation", async () => {
    const queryClient = createTestQueryClient();
    const jotaiStore = createStore();

    queryClient.setQueryData(["pages", "page-uuid-1"], {
      id: "page-uuid-1",
      slugId: "slug123456",
      spaceId: "space-1",
      title: "Empty doc",
      isBase: false,
    });
    queryClient.setQueryData(["pages", "slug123456"], {
      id: "page-uuid-1",
      slugId: "slug123456",
      spaceId: "space-1",
      title: "Empty doc",
      isBase: false,
    });

    const initialTree: SpaceTreeNode[] = [
      {
        id: "page-uuid-1",
        slugId: "slug123456",
        name: "Empty doc",
        position: "a0",
        spaceId: "space-1",
        parentPageId: null,
        hasChildren: false,
        isBase: false,
        children: [],
      },
    ];
    jotaiStore.set(treeDataAtom, initialTree);

    const invalidateSpy = vi.spyOn(queryClient, "invalidateQueries");

    const convertResponse: IBaseConvertResponse = {
      id: "page-uuid-1",
      slugId: "slug123456",
      spaceId: "space-1",
      parentPageId: null,
      title: "Empty doc",
      icon: null,
      isBase: true,
      baseSchemaVersion: 1,
      defaultViewId: "view-1",
      properties: sampleBaseInfo.properties,
      views: sampleBaseInfo.views,
    };
    serviceMocks.convertPageToBase.mockResolvedValueOnce(convertResponse);

    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <JotaiProvider store={jotaiStore}>
        <QueryClientProvider client={queryClient}>
          {children}
        </QueryClientProvider>
      </JotaiProvider>
    );

    const { result } = renderHook(() => useConvertPageToBaseMutation(), {
      wrapper,
    });

    await act(async () => {
      await result.current.mutateAsync({
        pageId: "page-uuid-1",
        template: "kanban",
      });
    });

    expect(serviceMocks.convertPageToBase).toHaveBeenCalledWith({
      pageId: "page-uuid-1",
      template: "kanban",
    });

    expect(
      queryClient.getQueryData<{ isBase: boolean }>(["pages", "page-uuid-1"])
        ?.isBase,
    ).toBe(true);
    expect(
      queryClient.getQueryData<{ isBase: boolean }>(["pages", "slug123456"])
        ?.isBase,
    ).toBe(true);
    expect(jotaiStore.get(treeDataAtom)[0].isBase).toBe(true);
    expect(invalidateSpy).toHaveBeenCalled();
  });

  it("applies optimistic cell patches immediately, deletes null-patched keys, and rolls back cleanly on error", async () => {
    const queryClient = createTestQueryClient();
    const initialRows: IBaseRowsQueryResponse = {
      rows: [
        {
          id: "row-1",
          pageId: "page-uuid-1",
          cells: { prpTitle: "Old Title", prpNotes: "Keep or clear" },
          computedCells: { prpFormula: "OLD" },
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

    const rowsKey = baseQueryKeys.rows("page-uuid-1", { viewId: "view-1" });
    queryClient.setQueryData(rowsKey, initialRows);

    let rejectRequest!: (err: Error) => void;
    serviceMocks.updateBaseRowCells.mockImplementationOnce(
      () =>
        new Promise((_resolve, reject) => {
          rejectRequest = reject;
        }),
    );

    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    );

    const { result } = renderHook(() => useUpdateBaseRowCellsMutation(), {
      wrapper,
    });

    let pendingPromise!: Promise<unknown>;
    act(() => {
      pendingPromise = result.current
        .mutateAsync({
          pageId: "page-uuid-1",
          rowId: "row-1",
          cells: { prpTitle: "Optimistic Title", prpNotes: null },
        })
        .catch(() => undefined);
    });

    await waitFor(() => {
      const cached = queryClient.getQueryData<IBaseRowsQueryResponse>(rowsKey);
      expect(cached?.rows[0].cells).toEqual({ prpTitle: "Optimistic Title" });
      expect("prpNotes" in (cached?.rows[0].cells ?? {})).toBe(false);
    });

    // Reject and confirm rollback to original snapshot
    await act(async () => {
      rejectRequest(new Error("Validation failed"));
      await pendingPromise;
    });

    const rolledBack =
      queryClient.getQueryData<IBaseRowsQueryResponse>(rowsKey);
    expect(rolledBack?.rows[0].cells).toEqual({
      prpTitle: "Old Title",
      prpNotes: "Keep or clear",
    });

    // Now test successful cell update settling server computedCells
    serviceMocks.updateBaseRowCells.mockResolvedValueOnce({
      row: {
        ...initialRows.rows[0],
        cells: { prpTitle: "Server Confirmed" },
        computedCells: { prpFormula: "NEW_COMPUTED" },
      },
    });

    await act(async () => {
      await result.current.mutateAsync({
        pageId: "page-uuid-1",
        rowId: "row-1",
        cells: { prpTitle: "Server Confirmed", prpNotes: null },
      });
    });

    const settled = queryClient.getQueryData<IBaseRowsQueryResponse>(rowsKey);
    expect(settled?.rows[0].cells).toEqual({ prpTitle: "Server Confirmed" });
    expect(settled?.rows[0].computedCells).toEqual({
      prpFormula: "NEW_COMPUTED",
    });
  });

  it("supports useBaseRowsQuery, optimistic view config updates, and optimistic row batch deletion", async () => {
    const queryClient = createTestQueryClient();
    const infoKey = baseQueryKeys.info("page-uuid-1");
    queryClient.setQueryData(infoKey, sampleBaseInfo);

    const rowsPayload: IBaseRowsQueryResponse = {
      rows: [
        {
          id: "row-1",
          pageId: "page-uuid-1",
          cells: { prpTitle: "Row 1" },
          computedCells: {},
          position: "a0",
          creatorId: null,
          lastUpdatedById: null,
          workspaceId: "ws-1",
          createdAt: "2026-01-01T00:00:00.000Z",
          updatedAt: "2026-01-01T00:00:00.000Z",
        },
        {
          id: "row-2",
          pageId: "page-uuid-1",
          cells: { prpTitle: "Row 2" },
          computedCells: {},
          position: "a1",
          creatorId: null,
          lastUpdatedById: null,
          workspaceId: "ws-1",
          createdAt: "2026-01-01T00:00:00.000Z",
          updatedAt: "2026-01-01T00:00:00.000Z",
        },
      ],
      totalCount: 2,
      limit: 100,
      offset: 0,
      hasMore: false,
      nextOffset: null,
    };
    serviceMocks.queryBaseRows.mockResolvedValueOnce(rowsPayload);

    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    );

    const { result: rowsHook } = renderHook(
      () => useBaseRowsQuery({ pageId: "page-uuid-1", viewId: "view-1" }),
      { wrapper },
    );
    await waitFor(() => expect(rowsHook.current.isSuccess).toBe(true));
    expect(rowsHook.current.data?.rows).toHaveLength(2);

    serviceMocks.updateBaseView.mockResolvedValueOnce({
      view: {
        ...sampleBaseInfo.views[0],
        config: { columnOrder: ["prpTitle"], wrapCells: true },
      },
    });
    const { result: viewMut } = renderHook(() => useUpdateBaseViewMutation(), {
      wrapper,
    });
    await act(async () => {
      await viewMut.current.mutateAsync({
        pageId: "page-uuid-1",
        viewId: "view-1",
        config: { wrapCells: true },
      });
    });
    expect(
      queryClient.getQueryData<IBaseInfoResponse>(infoKey)?.views[0].config
        .wrapCells,
    ).toBe(true);

    serviceMocks.deleteBaseRows.mockResolvedValueOnce({
      deletedRowIds: ["row-1"],
      deletedCount: 1,
    });
    const { result: deleteMut } = renderHook(
      () => useDeleteBaseRowsMutation(),
      { wrapper },
    );
    await act(async () => {
      await deleteMut.current.mutateAsync({
        pageId: "page-uuid-1",
        rowIds: ["row-1"],
      });
    });

    const afterDelete = queryClient.getQueryData<IBaseRowsQueryResponse>(
      baseQueryKeys.rows("page-uuid-1", { viewId: "view-1" }),
    );
    expect(afterDelete?.rows.map((r) => r.id)).toEqual(["row-2"]);
    expect(afterDelete?.totalCount).toBe(1);
  });

  it("resolves /share/p/:pageSlug public shareId fallback from cached share query", () => {
    const queryClient = createTestQueryClient();
    queryClient.setQueryData(["shares", { pageId: "slug123456" }], {
      share: { id: "share-uuid-1", key: "shr_from_cache" },
    });

    expect(
      resolvePublicAccessContext(
        undefined,
        "/share/p/my-shared-doc-slug123456",
        queryClient,
      ),
    ).toEqual({ shareId: "shr_from_cache" });
  });

  it("supports useEnsureBaseRowPageMutation, useBaseRowPageContentQuery, useBaseRowByBodyPageQuery (disabled when !bodyPageId), and cross-cache + space tree synchronization", async () => {
    const queryClient = createTestQueryClient();
    const jotaiStore = createStore();

    // Seed base info, rows, space tree, and child page cache
    queryClient.setQueryData(baseQueryKeys.info("page-uuid-1"), sampleBaseInfo);
    const rowsKey = baseQueryKeys.rows("page-uuid-1", { viewId: "view-1" });
    queryClient.setQueryData<IBaseRowsQueryResponse>(rowsKey, {
      rows: [
        {
          id: "row-1",
          pageId: "page-uuid-1",
          cells: { prpTitle: "Initial Row Title" },
          computedCells: {},
          position: "a0",
          creatorId: "user-1",
          lastUpdatedById: "user-1",
          bodyPage: null,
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
    });

    jotaiStore.set(treeDataAtom, [
      {
        id: "page-uuid-1",
        slugId: "slug123456",
        name: "Engineering Tasks",
        position: "a0",
        spaceId: "space-1",
        parentPageId: null,
        hasChildren: false,
        isBase: true,
        children: [],
      },
    ]);

    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <MemoryRouter initialEntries={["/s/eng/p/engineering-tasks-slug123456"]}>
        <JotaiProvider store={jotaiStore}>
          <QueryClientProvider client={queryClient}>
            {children}
          </QueryClientProvider>
        </JotaiProvider>
      </MemoryRouter>
    );

    // 1. useBaseRowByBodyPageQuery is disabled when bodyPageId is empty
    const { result: disabledByBody } = renderHook(
      () => useBaseRowByBodyPageQuery({ bodyPageId: "" }),
      { wrapper },
    );
    expect(disabledByBody.current.fetchStatus).toBe("idle");
    expect(serviceMocks.getBaseRowByBodyPage).not.toHaveBeenCalled();

    // 2. useEnsureBaseRowPageMutation patches rows cache, rowPageContent cache, and marks parent Base hasChildren=true on created=true
    const ensurePayload: IBaseRowEnsurePageResponse = {
      created: true,
      page: {
        id: "body-uuid-1",
        slugId: "body123456",
        title: "Initial Row Title",
        icon: null,
        spaceId: "space-1",
        spaceSlug: "eng",
        hasContent: false,
        content: null,
        canOpenFullPage: true,
      },
      row: {
        id: "row-1",
        pageId: "page-uuid-1",
        cells: { prpTitle: "Initial Row Title", __pageId: "body-uuid-1" },
        computedCells: {},
        position: "a0",
        creatorId: "user-1",
        lastUpdatedById: "user-1",
        bodyPage: {
          id: "body-uuid-1",
          slugId: "body123456",
          hasContent: false,
        },
        workspaceId: "ws-1",
        createdAt: "2026-01-01T00:00:00.000Z",
        updatedAt: "2026-01-01T00:00:00.000Z",
      },
    };
    serviceMocks.ensureBaseRowPage.mockResolvedValueOnce(ensurePayload);

    const { result: ensureMut } = renderHook(
      () => useEnsureBaseRowPageMutation(),
      { wrapper },
    );
    await act(async () => {
      await ensureMut.current.mutateAsync({
        pageId: "page-uuid-1",
        rowId: "row-1",
      });
    });

    expect(
      queryClient.getQueryData<IBaseRowsQueryResponse>(rowsKey)?.rows[0]
        .bodyPage,
    ).toEqual({
      id: "body-uuid-1",
      slugId: "body123456",
      hasContent: false,
    });
    expect(jotaiStore.get(treeDataAtom)[0].hasChildren).toBe(true);

    // Seed child node into treeDataAtom and ["pages", ...] cache to verify title sync on cell update
    jotaiStore.set(treeDataAtom, [
      {
        ...jotaiStore.get(treeDataAtom)[0],
        children: [
          {
            id: "body-uuid-1",
            slugId: "body123456",
            name: "Initial Row Title",
            position: "a0",
            spaceId: "space-1",
            parentPageId: "page-uuid-1",
            hasChildren: false,
            isBase: false,
            children: [],
          },
        ],
      },
    ]);
    queryClient.setQueryData(["pages", "body123456"], {
      id: "body-uuid-1",
      slugId: "body123456",
      title: "Initial Row Title",
    });

    // 3. useBaseRowByBodyPageQuery loads row context when bodyPageId is present
    const byBodyPayload: IBaseRowByBodyPageResponse = {
      found: true,
      basePage: sampleBaseInfo.page,
      row: ensurePayload.row,
      properties: sampleBaseInfo.properties,
      permissions: { canView: true, canEdit: true },
    };
    serviceMocks.getBaseRowByBodyPage.mockResolvedValueOnce(byBodyPayload);

    const { result: byBodyHook } = renderHook(
      () => useBaseRowByBodyPageQuery({ bodyPageId: "body-uuid-1" }),
      { wrapper },
    );
    await waitFor(() => expect(byBodyHook.current.isSuccess).toBe(true));
    expect(byBodyHook.current.data?.found).toBe(true);

    // 4. Updating primary cell via useUpdateBaseRowCellsMutation syncs rows, byBodyPage, ["pages", slugId], and treeDataAtom!
    serviceMocks.updateBaseRowCells.mockResolvedValueOnce({
      row: {
        ...ensurePayload.row,
        cells: { prpTitle: "Renamed From Header", __pageId: "body-uuid-1" },
      },
    });
    const { result: updateCellsMut } = renderHook(
      () => useUpdateBaseRowCellsMutation(),
      { wrapper },
    );
    await act(async () => {
      await updateCellsMut.current.mutateAsync({
        pageId: "page-uuid-1",
        rowId: "row-1",
        cells: { prpTitle: "Renamed From Header" },
      });
    });

    expect(
      queryClient.getQueryData<IBaseRowByBodyPageResponse>(
        baseQueryKeys.byBodyPage("body-uuid-1"),
      )?.row?.cells.prpTitle,
    ).toBe("Renamed From Header");
    expect(
      queryClient.getQueryData<{ title: string }>(["pages", "body123456"])
        ?.title,
    ).toBe("Renamed From Header");
    expect(jotaiStore.get(treeDataAtom)[0].children?.[0].name).toBe(
      "Renamed From Header",
    );

    // 5. Updating a property via useUpdateBasePropertyMutation syncs byBodyPage properties too
    serviceMocks.updateBaseProperty.mockResolvedValueOnce({
      property: {
        ...sampleBaseInfo.properties[0],
        name: "Task Title",
      },
      baseSchemaVersion: 2,
    });
    const { result: updatePropMut } = renderHook(
      () => useUpdateBasePropertyMutation(),
      { wrapper },
    );
    await act(async () => {
      await updatePropMut.current.mutateAsync({
        pageId: "page-uuid-1",
        propertyId: "prpTitle",
        name: "Task Title",
      });
    });
    expect(
      queryClient.getQueryData<IBaseRowByBodyPageResponse>(
        baseQueryKeys.byBodyPage("body-uuid-1"),
      )?.properties?.[0].name,
    ).toBe("Task Title");

    // 6. useBaseRowPageContentQuery fetches zero-write content when enabled
    const contentResponse: IBaseRowPageContentResponse = {
      page: {
        ...ensurePayload.page,
        hasContent: true,
        content: { type: "doc", content: [] },
      },
    };
    serviceMocks.getBaseRowPageContent.mockResolvedValueOnce(contentResponse);
    const { result: contentHook } = renderHook(
      () =>
        useBaseRowPageContentQuery({
          pageId: "page-uuid-1",
          rowId: "row-1",
        }),
      { wrapper },
    );
    await waitFor(() => expect(contentHook.current.isSuccess).toBe(true));
    expect(contentHook.current.data?.page?.hasContent).toBe(true);
  });
});
