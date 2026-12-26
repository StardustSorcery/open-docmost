import { useCallback, useContext, useMemo, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import {
  UNSAFE_LocationContext,
  UNSAFE_NavigationContext,
} from "react-router-dom";
import type {
  IOpenBaseRowPageController,
  OpenBaseRowPageControllerParams,
} from "../types/open-base-row-bridge";
import type {
  BaseCellPatchMap,
  CreateBasePropertyInput,
  CreateBaseRowInput,
  CreateBaseViewInput,
  ExportBaseCsvInput,
  IBaseProperty,
  IBaseView,
  IOpenBaseController,
  MoveBasePropertyInput,
  MoveBaseRowInput,
  OpenBaseControllerParams,
  UpdateBasePropertyInput,
  UpdateBaseViewInput,
} from "../types/open-base.types";
import {
  downloadBaseCsv,
  getBaseRowPageContent,
  queryBaseRows,
} from "./base-api.service";
import {
  useBaseQuery,
  useBaseRowByBodyPageQuery,
  useBaseRowsQuery,
  useCreateBasePropertyMutation,
  useCreateBaseRowMutation,
  useCreateBaseViewMutation,
  useDeleteBasePropertyMutation,
  useDeleteBaseRowsMutation,
  useDeleteBaseViewMutation,
  useEnsureBaseRowPageMutation,
  useMoveBasePropertyMutation,
  useMoveBaseRowMutation,
  useUpdateBasePropertyMutation,
  useUpdateBaseRowCellsMutation,
  useUpdateBaseViewMutation,
} from "./base-queries";
import { baseQueryKeys, DEFAULT_BASE_ROWS_LIMIT } from "./base-query-keys";
import {
  isPublicAccessContext,
  useResolvedPublicContext,
} from "./public-context";
import { useBaseRealtimeSync } from "./use-base-realtime-sync";

const MAX_SERVER_ROWS_LIMIT = 1000;

function sanitizeCsvTitle(rawTitle?: string | null): string {
  const cleaned = (rawTitle ?? "")
    .trim()
    .replace(/[<>:"/\\|?*]/g, "-")
    .replace(/\s+/g, " ")
    .trim();
  return `${cleaned || "untitled-base"}.csv`;
}

function computeVisiblePropertyIds(
  properties: readonly IBaseProperty[],
  activeView: IBaseView | null,
): string[] {
  if (properties.length === 0) {
    return [];
  }

  const byId = new Map(properties.map((p) => [p.id, p]));
  const hiddenSet = new Set(activeView?.config?.hiddenPropertyIds ?? []);
  const orderedIds: string[] = [];
  const seen = new Set<string>();

  for (const id of activeView?.config?.columnOrder ?? []) {
    if (byId.has(id) && !seen.has(id)) {
      orderedIds.push(id);
      seen.add(id);
    }
  }

  for (const prop of properties) {
    if (!seen.has(prop.id)) {
      orderedIds.push(prop.id);
      seen.add(prop.id);
    }
  }

  return orderedIds.filter((id) => {
    const prop = byId.get(id);
    if (!prop) return false;
    return prop.isPrimary || !hiddenSet.has(id);
  });
}

function readViewParamFromSearch(searchStr: string): string | null {
  if (!searchStr) return null;
  const params = new URLSearchParams(searchStr);
  const val = params.get("view")?.trim();
  return val || null;
}

/**
 * Production implementation of `UseOpenBaseControllerHook` (`IOpenBaseController`).
 * Registered into `open-base.types.ts` via `registerOpenBaseControllerHook` in `data/index.ts`.
 */
export function useOpenBaseDataController(
  params: OpenBaseControllerParams,
): IOpenBaseController {
  const {
    pageId,
    embedded = false,
    publicContext: explicitPublicContext,
    initialViewId = null,
    enabled = true,
  } = params;

  const queryClient = useQueryClient();
  const locationCtx = useContext(UNSAFE_LocationContext);
  const navigationCtx = useContext(UNSAFE_NavigationContext);

  const normalizedInputPageId = pageId?.trim() ?? "";
  const isEnabled = enabled && Boolean(normalizedInputPageId);

  const resolvedPublicContext = useResolvedPublicContext(explicitPublicContext);
  const isPublicView = isPublicAccessContext(resolvedPublicContext);

  const currentSearch =
    locationCtx?.location?.search ??
    (typeof window !== "undefined" ? window.location.search : "");
  const currentPathname =
    locationCtx?.location?.pathname ??
    (typeof window !== "undefined" ? window.location.pathname : "/");
  const currentHash =
    locationCtx?.location?.hash ??
    (typeof window !== "undefined" ? window.location.hash : "");

  const urlViewId = !embedded ? readViewParamFromSearch(currentSearch) : null;

  const [localViewId, setLocalViewId] = useState<string | null>(
    () => urlViewId ?? initialViewId ?? null,
  );
  const [search, setSearchState] = useState<string>("");
  const [paginationState, setPaginationState] = useState<{
    scopeKey: string;
    limit: number;
  }>({
    scopeKey: "",
    limit: DEFAULT_BASE_ROWS_LIMIT,
  });

  const setActiveViewId = useCallback(
    (nextViewId: string) => {
      setLocalViewId(nextViewId);
      setPaginationState({
        scopeKey: "",
        limit: DEFAULT_BASE_ROWS_LIMIT,
      });

      if (embedded || !isEnabled) {
        return;
      }

      const nextParams = new URLSearchParams(currentSearch);
      if (nextViewId) {
        nextParams.set("view", nextViewId);
      } else {
        nextParams.delete("view");
      }
      const queryStr = nextParams.toString();
      const nextSearch = queryStr ? `?${queryStr}` : "";

      if (navigationCtx?.navigator) {
        navigationCtx.navigator.replace({
          pathname: currentPathname,
          search: nextSearch,
          hash: currentHash,
        });
      } else if (typeof window !== "undefined") {
        window.history.replaceState(
          window.history.state,
          "",
          `${window.location.pathname}${nextSearch}${window.location.hash}`,
        );
      }
    },
    [
      embedded,
      isEnabled,
      currentSearch,
      currentPathname,
      currentHash,
      navigationCtx,
    ],
  );

  const setSearch = useCallback((nextSearch: string) => {
    setSearchState(nextSearch);
    setPaginationState({
      scopeKey: "",
      limit: DEFAULT_BASE_ROWS_LIMIT,
    });
  }, []);

  const baseQuery = useBaseQuery(normalizedInputPageId, resolvedPublicContext, {
    enabled: isEnabled,
  });

  const base = baseQuery.data ?? null;
  const canonicalPageId = base?.page.id ?? normalizedInputPageId;

  const requestedViewId =
    (!embedded ? urlViewId : null) ?? localViewId ?? initialViewId;

  const activeView = useMemo<IBaseView | null>(() => {
    if (!base || base.views.length === 0) {
      return null;
    }
    if (requestedViewId) {
      const matched = base.views.find((v) => v.id === requestedViewId);
      if (matched) return matched;
    }
    return base.views[0];
  }, [base, requestedViewId]);

  const activeViewId = activeView?.id ?? requestedViewId ?? null;

  const filters = useMemo(
    () => activeView?.config?.filters ?? [],
    [activeView?.config?.filters],
  );
  const filterConjunction = activeView?.config?.filterConjunction ?? "and";
  const sorts = useMemo(
    () => activeView?.config?.sorts ?? [],
    [activeView?.config?.sorts],
  );
  const groupByPropertyId = activeView?.config?.groupByPropertyId ?? null;

  const paginationScopeKey = `${canonicalPageId}::${activeViewId ?? ""}::${search}`;
  const limit =
    paginationState.scopeKey === paginationScopeKey
      ? paginationState.limit
      : DEFAULT_BASE_ROWS_LIMIT;

  const rowsQuery = useBaseRowsQuery(
    {
      pageId: canonicalPageId,
      viewId: activeView?.id,
      filters,
      filterConjunction,
      sorts,
      groupByPropertyId,
      search: search.trim() || undefined,
      limit,
      offset: 0,
      ...resolvedPublicContext,
    },
    {
      enabled: isEnabled && Boolean(base),
    },
  );

  const { presencePeers, broadcastPresence } = useBaseRealtimeSync({
    pageId: canonicalPageId,
    enabled: isEnabled && Boolean(base),
    isPublicView,
  });

  const { mutateAsync: createPropertyMutateAsync } =
    useCreateBasePropertyMutation();
  const { mutateAsync: updatePropertyMutateAsync } =
    useUpdateBasePropertyMutation();
  const { mutateAsync: movePropertyMutateAsync } =
    useMoveBasePropertyMutation();
  const { mutateAsync: deletePropertyMutateAsync } =
    useDeleteBasePropertyMutation();

  const { mutateAsync: createRowMutateAsync } = useCreateBaseRowMutation();
  const { mutateAsync: updateRowCellsMutateAsync } =
    useUpdateBaseRowCellsMutation();
  const { mutateAsync: moveRowMutateAsync } = useMoveBaseRowMutation();
  const { mutateAsync: deleteRowsMutateAsync } = useDeleteBaseRowsMutation();
  const { mutateAsync: ensureRowPageMutateAsync } =
    useEnsureBaseRowPageMutation();

  const { mutateAsync: createViewMutateAsync } = useCreateBaseViewMutation();
  const { mutateAsync: updateViewMutateAsync } = useUpdateBaseViewMutation();
  const { mutateAsync: deleteViewMutateAsync } = useDeleteBaseViewMutation();

  const loadMoreRows = useCallback(async () => {
    if (
      !isEnabled ||
      !base ||
      !rowsQuery.data?.hasMore ||
      rowsQuery.isFetching
    ) {
      return;
    }

    const nextLimit = Math.min(
      MAX_SERVER_ROWS_LIMIT,
      Math.max(limit, rowsQuery.data.rows.length) + DEFAULT_BASE_ROWS_LIMIT,
    );
    if (nextLimit <= limit) {
      return;
    }

    const nextParams = {
      viewId: activeView?.id,
      filters,
      filterConjunction,
      sorts,
      groupByPropertyId,
      search: search.trim() || undefined,
      limit: nextLimit,
      offset: 0,
      ...resolvedPublicContext,
    };

    setPaginationState({
      scopeKey: paginationScopeKey,
      limit: nextLimit,
    });
    await queryClient.fetchQuery({
      queryKey: baseQueryKeys.rows(canonicalPageId, nextParams),
      queryFn: () =>
        queryBaseRows({
          pageId: canonicalPageId,
          ...nextParams,
        }),
    });
  }, [
    isEnabled,
    base,
    rowsQuery.data,
    rowsQuery.isFetching,
    limit,
    paginationScopeKey,
    activeView?.id,
    filters,
    filterConjunction,
    sorts,
    groupByPropertyId,
    search,
    resolvedPublicContext,
    queryClient,
    canonicalPageId,
  ]);

  const refetchBase = baseQuery.refetch;
  const refetchRows = rowsQuery.refetch;

  const refetchAll = useCallback(async () => {
    if (!isEnabled) return;
    await Promise.all([refetchBase(), refetchRows()]);
  }, [isEnabled, refetchBase, refetchRows]);

  const createProperty = useCallback(
    (input: Omit<CreateBasePropertyInput, "pageId">) =>
      createPropertyMutateAsync({
        ...input,
        pageId: canonicalPageId,
      }),
    [createPropertyMutateAsync, canonicalPageId],
  );

  const updateProperty = useCallback(
    (input: Omit<UpdateBasePropertyInput, "pageId">) =>
      updatePropertyMutateAsync({
        ...input,
        pageId: canonicalPageId,
      }),
    [updatePropertyMutateAsync, canonicalPageId],
  );

  const moveProperty = useCallback(
    (input: Omit<MoveBasePropertyInput, "pageId">) =>
      movePropertyMutateAsync({
        ...input,
        pageId: canonicalPageId,
      }),
    [movePropertyMutateAsync, canonicalPageId],
  );

  const deleteProperty = useCallback(
    (propertyId: string) =>
      deletePropertyMutateAsync({
        pageId: canonicalPageId,
        propertyId,
      }),
    [deletePropertyMutateAsync, canonicalPageId],
  );

  const createRow = useCallback(
    (input?: Omit<CreateBaseRowInput, "pageId">) =>
      createRowMutateAsync({
        ...(input ?? {}),
        pageId: canonicalPageId,
      }),
    [createRowMutateAsync, canonicalPageId],
  );

  const updateRowCells = useCallback(
    (rowId: string, cells: BaseCellPatchMap) =>
      updateRowCellsMutateAsync({
        pageId: canonicalPageId,
        rowId,
        cells,
      }),
    [updateRowCellsMutateAsync, canonicalPageId],
  );

  const moveRow = useCallback(
    (input: Omit<MoveBaseRowInput, "pageId">) =>
      moveRowMutateAsync({
        ...input,
        pageId: canonicalPageId,
      }),
    [moveRowMutateAsync, canonicalPageId],
  );

  const deleteRows = useCallback(
    (rowIds: string[]) =>
      deleteRowsMutateAsync({
        pageId: canonicalPageId,
        rowIds,
      }),
    [deleteRowsMutateAsync, canonicalPageId],
  );

  const ensureRowBodyPage = useCallback(
    (rowId: string) =>
      ensureRowPageMutateAsync({
        pageId: canonicalPageId,
        rowId,
      }),
    [ensureRowPageMutateAsync, canonicalPageId],
  );

  const getRowBodyPageContent = useCallback(
    (rowId: string) =>
      queryClient.fetchQuery({
        queryKey: baseQueryKeys.rowPageContent(
          canonicalPageId,
          rowId,
          resolvedPublicContext,
        ),
        queryFn: () =>
          getBaseRowPageContent({
            pageId: canonicalPageId,
            rowId,
            ...resolvedPublicContext,
          }),
      }),
    [queryClient, canonicalPageId, resolvedPublicContext],
  );

  const createView = useCallback(
    async (input: Omit<CreateBaseViewInput, "pageId">) => {
      const res = await createViewMutateAsync({
        ...input,
        pageId: canonicalPageId,
      });
      setActiveViewId(res.view.id);
      return res;
    },
    [createViewMutateAsync, canonicalPageId, setActiveViewId],
  );

  const updateView = useCallback(
    (input: Omit<UpdateBaseViewInput, "pageId">) =>
      updateViewMutateAsync({
        ...input,
        pageId: canonicalPageId,
      }),
    [updateViewMutateAsync, canonicalPageId],
  );

  const deleteView = useCallback(
    async (viewId: string) => {
      const remainingView =
        base?.views.find((v) => v.id !== viewId)?.id ?? null;
      const res = await deleteViewMutateAsync({
        pageId: canonicalPageId,
        viewId,
      });
      if (activeViewId === viewId && remainingView) {
        setActiveViewId(remainingView);
      }
      return res;
    },
    [
      deleteViewMutateAsync,
      canonicalPageId,
      base?.views,
      activeViewId,
      setActiveViewId,
    ],
  );

  const baseProperties = base?.properties;
  const basePageTitle = base?.page.title;

  const exportCsv = useCallback(
    async (overrideInput?: Omit<ExportBaseCsvInput, "pageId">) => {
      if (!canonicalPageId) return;

      const visibleIds =
        overrideInput?.visiblePropertyIds ??
        computeVisiblePropertyIds(baseProperties ?? [], activeView);

      const fallbackFileName = sanitizeCsvTitle(basePageTitle);
      await downloadBaseCsv(
        {
          pageId: canonicalPageId,
          viewId: overrideInput?.viewId ?? activeView?.id,
          filters: overrideInput?.filters ?? filters,
          filterConjunction:
            overrideInput?.filterConjunction ?? filterConjunction,
          sorts: overrideInput?.sorts ?? sorts,
          search: overrideInput?.search ?? (search.trim() || undefined),
          visiblePropertyIds: visibleIds.length > 0 ? visibleIds : undefined,
          ...resolvedPublicContext,
          ...(overrideInput?.shareId ? { shareId: overrideInput.shareId } : {}),
          ...(overrideInput?.spaceSlug
            ? { spaceSlug: overrideInput.spaceSlug }
            : {}),
        },
        fallbackFileName,
      );
    },
    [
      canonicalPageId,
      baseProperties,
      basePageTitle,
      activeView,
      filters,
      filterConjunction,
      sorts,
      search,
      resolvedPublicContext,
    ],
  );

  const isLoadingBase = isEnabled ? baseQuery.isLoading : false;
  const isBaseError = isEnabled ? baseQuery.isError : false;
  const baseError = isEnabled ? (baseQuery.error ?? null) : null;
  const isLoadingRows =
    isEnabled && !baseQuery.isError
      ? baseQuery.isLoading || rowsQuery.isLoading
      : false;
  const isFetchingRows = isEnabled ? rowsQuery.isFetching : false;

  return {
    base,
    isLoadingBase,
    isBaseError,
    baseError,

    activeView,
    activeViewId,
    setActiveViewId,

    filters,
    filterConjunction,
    sorts,
    groupByPropertyId,
    search,
    setSearch,

    rows: rowsQuery.data?.rows ?? [],
    totalCount: rowsQuery.data?.totalCount ?? 0,
    hasMore: rowsQuery.data?.hasMore ?? false,
    isLoadingRows,
    isFetchingRows,
    relationTitles: rowsQuery.data?.relationTitles ?? {},
    groups: rowsQuery.data?.groups ?? [],
    presencePeers,

    loadMoreRows,
    refetchAll,

    createProperty,
    updateProperty,
    moveProperty,
    deleteProperty,

    createRow,
    updateRowCells,
    moveRow,
    deleteRows,

    createView,
    updateView,
    deleteView,

    exportCsv,
    broadcastPresence,
    ensureRowBodyPage,
    getRowBodyPageContent,
  };
}

/**
 * Production implementation of `UseOpenBaseRowPageControllerHook` consumed by `<BaseRowPageHeader />`.
 */
export function useOpenBaseRowPageDataController(
  params: OpenBaseRowPageControllerParams,
): IOpenBaseRowPageController {
  const {
    bodyPageId,
    publicContext: explicitPublicContext,
    enabled = true,
  } = params;

  const normalizedBodyPageId = bodyPageId?.trim() ?? "";
  const isEnabled = enabled && Boolean(normalizedBodyPageId);
  const resolvedPublicContext = useResolvedPublicContext(explicitPublicContext);
  const isPublicView = isPublicAccessContext(resolvedPublicContext);

  const byBodyQuery = useBaseRowByBodyPageQuery(
    {
      bodyPageId: normalizedBodyPageId,
      ...resolvedPublicContext,
    },
    { enabled: isEnabled },
  );

  const basePageId =
    byBodyQuery.data?.found && byBodyQuery.data.basePage?.id
      ? byBodyQuery.data.basePage.id
      : "";

  const { presencePeers, broadcastPresence } = useBaseRealtimeSync({
    pageId: basePageId,
    enabled: isEnabled && Boolean(basePageId),
    isPublicView,
  });

  const { mutateAsync: updateRowCellsMutateAsync } =
    useUpdateBaseRowCellsMutation();
  const { mutateAsync: updatePropertyMutateAsync } =
    useUpdateBasePropertyMutation();

  const updateRowCells = useCallback(
    (pageId: string, rowId: string, cells: BaseCellPatchMap) =>
      updateRowCellsMutateAsync({
        pageId,
        rowId,
        cells,
      }),
    [updateRowCellsMutateAsync],
  );

  const updateProperty = useCallback(
    (input: UpdateBasePropertyInput) => updatePropertyMutateAsync(input),
    [updatePropertyMutateAsync],
  );

  return {
    data: isEnabled ? (byBodyQuery.data ?? null) : null,
    isLoading: isEnabled ? byBodyQuery.isLoading : false,
    isError: isEnabled ? byBodyQuery.isError : false,
    error: isEnabled ? (byBodyQuery.error ?? null) : null,
    presencePeers,
    updateRowCells,
    updateProperty,
    broadcastPresence,
  };
}
