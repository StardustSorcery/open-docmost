import { useEffect } from "react";
import {
  keepPreviousData,
  useMutation,
  useQuery,
  useQueryClient,
  type QueryKey,
  type UseMutationResult,
  type UseQueryResult,
} from "@tanstack/react-query";
import { useStore } from "jotai";
import { treeDataAtom } from "@/features/page/tree/atoms/tree-data-atom";
import { treeModel } from "@/features/page/tree/model/tree-model";
import type { SpaceTreeNode } from "@/features/page/tree/types";
import type { IPage } from "@/features/page/types/page.types";
import type {
  BaseCellPatchMap,
  BaseCellsMap,
  BasePublicAccessContext,
  BaseViewConfig,
  ConvertPageToBaseInput,
  CreateBaseInput,
  CreateBasePropertyInput,
  CreateBaseRowInput,
  CreateBaseViewInput,
  DeleteBasePropertyInput,
  DeleteBaseRowsInput,
  DeleteBaseViewInput,
  IBaseInfoResponse,
  IBaseProperty,
  IBasePropertyDeleteResponse,
  IBasePropertyMoveResponse,
  IBasePropertyMutationResponse,
  IBaseRow,
  IBaseRowMutationResponse,
  IBaseRowsDeleteResponse,
  IBaseRowsQueryResponse,
  IBaseView,
  IBaseViewDeleteResponse,
  IBaseViewMutationResponse,
  MoveBasePropertyInput,
  MoveBaseRowInput,
  QueryBaseRowsInput,
  UpdateBasePropertyInput,
  UpdateBaseRowCellsInput,
  UpdateBaseViewInput,
  UseBaseQueryResult,
  UseConvertPageToBaseMutationResult,
  UseCreateBaseMutationResult,
} from "../types/open-base.types";
import {
  convertPageToBase,
  createBase,
  createBaseProperty,
  createBaseRow,
  createBaseView,
  deleteBaseProperty,
  deleteBaseRows,
  deleteBaseView,
  getBaseInfo,
  moveBaseProperty,
  moveBaseRow,
  queryBaseRows,
  updateBaseProperty,
  updateBaseRowCells,
  updateBaseView,
} from "./base-api.service";
import { baseQueryKeys } from "./base-query-keys";
import { useResolvedPublicContext } from "./public-context";

export function compareAsciiPosition(
  a: { position: string; id: string },
  b: { position: string; id: string },
): number {
  if (a.position < b.position) return -1;
  if (a.position > b.position) return 1;
  if (a.id < b.id) return -1;
  if (a.id > b.id) return 1;
  return 0;
}

export function applyCellPatchMap(
  currentCells: BaseCellsMap,
  patch: BaseCellPatchMap,
): BaseCellsMap {
  const nextCells: BaseCellsMap = { ...currentCells };
  for (const [propertyId, value] of Object.entries(patch)) {
    if (value === null) {
      delete nextCells[propertyId];
    } else if (value !== undefined) {
      nextCells[propertyId] = value;
    }
  }
  return nextCells;
}

export function scrubDeletedPropertyFromViewConfig(
  config: BaseViewConfig,
  deletedPropertyId: string,
): BaseViewConfig {
  const nextColumnWidths = config.columnWidths
    ? { ...config.columnWidths }
    : undefined;
  if (nextColumnWidths) {
    delete nextColumnWidths[deletedPropertyId];
  }

  return {
    ...config,
    ...(config.columnOrder
      ? {
          columnOrder: config.columnOrder.filter(
            (id) => id !== deletedPropertyId,
          ),
        }
      : {}),
    ...(nextColumnWidths ? { columnWidths: nextColumnWidths } : {}),
    ...(config.hiddenPropertyIds
      ? {
          hiddenPropertyIds: config.hiddenPropertyIds.filter(
            (id) => id !== deletedPropertyId,
          ),
        }
      : {}),
    ...(config.filters
      ? {
          filters: config.filters.filter(
            (f) => f.propertyId !== deletedPropertyId,
          ),
        }
      : {}),
    ...(config.sorts
      ? {
          sorts: config.sorts.filter((s) => s.propertyId !== deletedPropertyId),
        }
      : {}),
    ...(config.groupByPropertyId === deletedPropertyId
      ? { groupByPropertyId: null }
      : {}),
  };
}

/**
 * Fetches base schema, views, permissions, members, and linkable pages.
 * Disabled when `!pageId` (matching `BaseEmbedView`'s `pendingKey ? "" : pageId ?? ""` contract).
 */
export function useBaseQuery(
  pageId: string,
  publicContext?: BasePublicAccessContext,
  options?: { enabled?: boolean },
): UseBaseQueryResult {
  const queryClient = useQueryClient();
  const resolvedPublicContext = useResolvedPublicContext(publicContext);
  const normalizedPageId = pageId?.trim() ?? "";
  const isEnabled = Boolean(normalizedPageId) && (options?.enabled ?? true);

  const query = useQuery<IBaseInfoResponse, Error>({
    queryKey: baseQueryKeys.info(normalizedPageId, resolvedPublicContext),
    queryFn: () =>
      getBaseInfo({
        pageId: normalizedPageId,
        ...resolvedPublicContext,
      }),
    enabled: isEnabled,
  });

  // Mirror cache between `page.id` and `page.slugId` when resolved via slugId
  useEffect(() => {
    const info = query.data;
    if (!info) return;
    const altId =
      normalizedPageId === info.page.id ? info.page.slugId : info.page.id;
    if (!altId || altId === normalizedPageId) return;
    const mirrorKey = baseQueryKeys.info(altId, resolvedPublicContext);
    queryClient.setQueryData<IBaseInfoResponse>(mirrorKey, info);
  }, [query.data, normalizedPageId, resolvedPublicContext, queryClient]);

  return query;
}

/**
 * Fetches base rows with server-side filtering, sorting, grouping, search, and evaluated formulas.
 */
export function useBaseRowsQuery(
  input: QueryBaseRowsInput,
  options?: { enabled?: boolean },
): UseQueryResult<IBaseRowsQueryResponse, Error> {
  const explicitPublic: BasePublicAccessContext | undefined =
    input.shareId || input.spaceSlug
      ? { shareId: input.shareId, spaceSlug: input.spaceSlug }
      : undefined;
  const resolvedPublicContext = useResolvedPublicContext(explicitPublic);
  const normalizedPageId = input.pageId?.trim() ?? "";
  const isEnabled = Boolean(normalizedPageId) && (options?.enabled ?? true);

  const mergedParams: Omit<QueryBaseRowsInput, "pageId"> = {
    viewId: input.viewId,
    filters: input.filters,
    filterConjunction: input.filterConjunction,
    sorts: input.sorts,
    groupByPropertyId: input.groupByPropertyId,
    search: input.search,
    limit: input.limit,
    offset: input.offset,
    rowId: input.rowId,
    ...resolvedPublicContext,
  };

  return useQuery<IBaseRowsQueryResponse, Error>({
    queryKey: baseQueryKeys.rows(normalizedPageId, mergedParams),
    queryFn: () =>
      queryBaseRows({
        pageId: normalizedPageId,
        ...mergedParams,
      }),
    enabled: isEnabled,
    placeholderData: keepPreviousData,
  });
}

/**
 * Creates a standalone or inline base (`/api/bases/create`) and refreshes sidebar/tree queries.
 */
export function useCreateBaseMutation(): UseCreateBaseMutationResult {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (input: CreateBaseInput) => createBase(input),
    onSuccess: (created) => {
      queryClient.invalidateQueries({ queryKey: ["sidebar-pages"] });
      queryClient.invalidateQueries({
        queryKey: ["root-sidebar-pages", created.spaceId],
      });
      queryClient.invalidateQueries({
        queryKey: ["recent-changes", created.spaceId],
      });
    },
  });
}

/**
 * Converts an empty page to a base (`/api/bases/convert`).
 * Synchronously flips `isBase: true` on cached `['pages', ...]` & Jotai `treeDataAtom`
 * and invalidates page + space tree queries so `Page` immediately renders `<BaseView />`.
 */
export function useConvertPageToBaseMutation(): UseConvertPageToBaseMutationResult {
  const queryClient = useQueryClient();
  const jotaiStore = useStore();

  return useMutation({
    mutationFn: (input: ConvertPageToBaseInput) => convertPageToBase(input),
    onSuccess: (converted, variables) => {
      const candidatePageKeys = Array.from(
        new Set(
          [converted.id, converted.slugId, variables.pageId].filter(Boolean),
        ),
      );

      for (const keyId of candidatePageKeys) {
        queryClient.setQueryData<Partial<IPage>>(
          ["pages", keyId],
          (existing) =>
            existing
              ? {
                  ...existing,
                  isBase: true,
                }
              : existing,
        );
        queryClient.invalidateQueries({ queryKey: ["pages", keyId] });
      }

      const currentTree = jotaiStore.get(treeDataAtom);
      if (currentTree.length > 0 && treeModel.find(currentTree, converted.id)) {
        jotaiStore.set(
          treeDataAtom,
          treeModel.update(currentTree, converted.id, {
            isBase: true,
          } as Partial<SpaceTreeNode>),
        );
      }

      queryClient.invalidateQueries({ queryKey: ["sidebar-pages"] });
      queryClient.invalidateQueries({
        queryKey: ["root-sidebar-pages", converted.spaceId],
      });
      queryClient.invalidateQueries({ queryKey: ["root-sidebar-pages"] });
      queryClient.invalidateQueries({
        queryKey: ["recent-changes", converted.spaceId],
      });
      queryClient.invalidateQueries({
        queryKey: baseQueryKeys.base(converted.id),
      });
    },
  });
}

export function useCreateBasePropertyMutation(): UseMutationResult<
  IBasePropertyMutationResponse,
  Error,
  CreateBasePropertyInput
> {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (input) => createBaseProperty(input),
    onSuccess: (res, variables) => {
      queryClient.setQueriesData<IBaseInfoResponse>(
        { queryKey: baseQueryKeys.infoRoot(variables.pageId) },
        (old) => {
          if (!old) return old;
          const filtered = old.properties.filter(
            (p) => p.id !== res.property.id,
          );
          const nextProperties = [...filtered, res.property].sort(
            compareAsciiPosition,
          );
          return {
            ...old,
            page: {
              ...old.page,
              baseSchemaVersion: res.baseSchemaVersion,
            },
            properties: nextProperties,
          };
        },
      );

      queryClient.invalidateQueries({
        queryKey: baseQueryKeys.infoRoot(variables.pageId),
      });
      if (res.property.type === "formula") {
        queryClient.invalidateQueries({
          queryKey: baseQueryKeys.rowsRoot(variables.pageId),
        });
      }
    },
  });
}

export function useUpdateBasePropertyMutation(): UseMutationResult<
  IBasePropertyMutationResponse,
  Error,
  UpdateBasePropertyInput
> {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (input) => updateBaseProperty(input),
    onSuccess: (res, variables) => {
      queryClient.setQueriesData<IBaseInfoResponse>(
        { queryKey: baseQueryKeys.infoRoot(variables.pageId) },
        (old) => {
          if (!old) return old;
          return {
            ...old,
            page: {
              ...old.page,
              baseSchemaVersion: res.baseSchemaVersion,
            },
            properties: old.properties
              .map((p) => (p.id === res.property.id ? res.property : p))
              .sort(compareAsciiPosition),
          };
        },
      );

      queryClient.invalidateQueries({
        queryKey: baseQueryKeys.infoRoot(variables.pageId),
      });
      queryClient.invalidateQueries({
        queryKey: baseQueryKeys.rowsRoot(variables.pageId),
      });
    },
  });
}

export function useMoveBasePropertyMutation(): UseMutationResult<
  IBasePropertyMoveResponse,
  Error,
  MoveBasePropertyInput
> {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (input) => moveBaseProperty(input),
    onSuccess: (res, variables) => {
      queryClient.setQueriesData<IBaseInfoResponse>(
        { queryKey: baseQueryKeys.infoRoot(variables.pageId) },
        (old) => {
          if (!old) return old;
          return {
            ...old,
            properties: old.properties
              .map(
                (p): IBaseProperty =>
                  p.id === res.property.id
                    ? { ...res.property, position: res.position }
                    : p,
              )
              .sort(compareAsciiPosition),
          };
        },
      );
      queryClient.invalidateQueries({
        queryKey: baseQueryKeys.infoRoot(variables.pageId),
      });
    },
  });
}

export function useDeleteBasePropertyMutation(): UseMutationResult<
  IBasePropertyDeleteResponse,
  Error,
  DeleteBasePropertyInput
> {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (input) => deleteBaseProperty(input),
    onSuccess: (res, variables) => {
      queryClient.setQueriesData<IBaseInfoResponse>(
        { queryKey: baseQueryKeys.infoRoot(variables.pageId) },
        (old) => {
          if (!old) return old;
          return {
            ...old,
            page: {
              ...old.page,
              baseSchemaVersion: res.baseSchemaVersion,
            },
            properties: old.properties.filter(
              (p) => p.id !== res.deletedPropertyId,
            ),
            views: old.views.map((view) => ({
              ...view,
              config: scrubDeletedPropertyFromViewConfig(
                view.config,
                res.deletedPropertyId,
              ),
            })),
          };
        },
      );

      queryClient.setQueriesData<IBaseRowsQueryResponse>(
        { queryKey: baseQueryKeys.rowsRoot(variables.pageId) },
        (old) => {
          if (!old) return old;
          return {
            ...old,
            rows: old.rows.map((row) => {
              const nextCells = { ...row.cells };
              const nextComputed = { ...row.computedCells };
              delete nextCells[res.deletedPropertyId];
              delete nextComputed[res.deletedPropertyId];
              return {
                ...row,
                cells: nextCells,
                computedCells: nextComputed,
              };
            }),
          };
        },
      );

      queryClient.invalidateQueries({
        queryKey: baseQueryKeys.infoRoot(variables.pageId),
      });
      queryClient.invalidateQueries({
        queryKey: baseQueryKeys.rowsRoot(variables.pageId),
      });
    },
  });
}

export function useCreateBaseRowMutation(): UseMutationResult<
  IBaseRowMutationResponse,
  Error,
  CreateBaseRowInput
> {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (input) => createBaseRow(input),
    onSuccess: (res, variables) => {
      queryClient.setQueriesData<IBaseRowsQueryResponse>(
        { queryKey: baseQueryKeys.rowsRoot(variables.pageId) },
        (old) => {
          if (!old) return old;
          if (old.rows.some((r) => r.id === res.row.id)) {
            return old;
          }
          return {
            ...old,
            rows: [...old.rows, res.row],
            totalCount: old.totalCount + 1,
          };
        },
      );
      queryClient.invalidateQueries({
        queryKey: baseQueryKeys.rowsRoot(variables.pageId),
      });
    },
  });
}

interface OptimisticRowsContext {
  previousQueries: Array<[QueryKey, IBaseRowsQueryResponse | undefined]>;
}

/**
 * Updates row cell values via atomic `jsonb_set_many` with immediate optimistic cache
 * patching and automatic rollback on failure.
 */
export function useUpdateBaseRowCellsMutation(): UseMutationResult<
  IBaseRowMutationResponse,
  Error,
  UpdateBaseRowCellsInput,
  OptimisticRowsContext
> {
  const queryClient = useQueryClient();

  return useMutation<
    IBaseRowMutationResponse,
    Error,
    UpdateBaseRowCellsInput,
    OptimisticRowsContext
  >({
    mutationFn: (input) => updateBaseRowCells(input),
    onMutate: async (variables) => {
      const rootKey = baseQueryKeys.rowsRoot(variables.pageId);
      await queryClient.cancelQueries({ queryKey: rootKey });

      const previousQueries =
        queryClient.getQueriesData<IBaseRowsQueryResponse>({
          queryKey: rootKey,
        });

      queryClient.setQueriesData<IBaseRowsQueryResponse>(
        { queryKey: rootKey },
        (old) => {
          if (!old) return old;
          let changed = false;
          const nextRows = old.rows.map((row): IBaseRow => {
            if (row.id !== variables.rowId) {
              return row;
            }
            changed = true;
            return {
              ...row,
              cells: applyCellPatchMap(row.cells, variables.cells),
            };
          });
          return changed ? { ...old, rows: nextRows } : old;
        },
      );

      return { previousQueries };
    },
    onError: (_err, _variables, context) => {
      if (!context?.previousQueries) return;
      for (const [key, snapshot] of context.previousQueries) {
        queryClient.setQueryData(key, snapshot);
      }
    },
    onSuccess: (res, variables) => {
      const rootKey = baseQueryKeys.rowsRoot(variables.pageId);
      let hasActiveGroups = false;

      queryClient.setQueriesData<IBaseRowsQueryResponse>(
        { queryKey: rootKey },
        (old) => {
          if (!old) return old;
          if (old.groups && old.groups.length > 0) {
            hasActiveGroups = true;
          }
          return {
            ...old,
            rows: old.rows.map((row) =>
              row.id === res.row.id ? res.row : row,
            ),
          };
        },
      );

      if (hasActiveGroups) {
        queryClient.invalidateQueries({ queryKey: rootKey });
      }
    },
  });
}

export function useMoveBaseRowMutation(): UseMutationResult<
  IBaseRowMutationResponse,
  Error,
  MoveBaseRowInput,
  OptimisticRowsContext
> {
  const queryClient = useQueryClient();

  return useMutation<
    IBaseRowMutationResponse,
    Error,
    MoveBaseRowInput,
    OptimisticRowsContext
  >({
    mutationFn: (input) => moveBaseRow(input),
    onMutate: async (variables) => {
      const rootKey = baseQueryKeys.rowsRoot(variables.pageId);
      await queryClient.cancelQueries({ queryKey: rootKey });

      const previousQueries =
        queryClient.getQueriesData<IBaseRowsQueryResponse>({
          queryKey: rootKey,
        });

      queryClient.setQueriesData<IBaseRowsQueryResponse>(
        { queryKey: rootKey },
        (old) => {
          if (!old) return old;
          const sourceIdx = old.rows.findIndex((r) => r.id === variables.rowId);
          if (sourceIdx === -1) return old;

          const updatedRow: IBaseRow = variables.groupPatch
            ? {
                ...old.rows[sourceIdx],
                cells: applyCellPatchMap(
                  old.rows[sourceIdx].cells,
                  variables.groupPatch,
                ),
              }
            : old.rows[sourceIdx];

          const withoutSource = old.rows.filter(
            (r) => r.id !== variables.rowId,
          );
          let insertIdx = withoutSource.length;

          if (variables.beforeRowId) {
            const beforeIdx = withoutSource.findIndex(
              (r) => r.id === variables.beforeRowId,
            );
            if (beforeIdx !== -1) insertIdx = beforeIdx;
          } else if (variables.afterRowId) {
            const afterIdx = withoutSource.findIndex(
              (r) => r.id === variables.afterRowId,
            );
            if (afterIdx !== -1) insertIdx = afterIdx + 1;
          }

          const nextRows = [
            ...withoutSource.slice(0, insertIdx),
            updatedRow,
            ...withoutSource.slice(insertIdx),
          ];
          return { ...old, rows: nextRows };
        },
      );

      return { previousQueries };
    },
    onError: (_err, _variables, context) => {
      if (!context?.previousQueries) return;
      for (const [key, snapshot] of context.previousQueries) {
        queryClient.setQueryData(key, snapshot);
      }
    },
    onSuccess: (res, variables) => {
      const rootKey = baseQueryKeys.rowsRoot(variables.pageId);
      queryClient.setQueriesData<IBaseRowsQueryResponse>(
        { queryKey: rootKey },
        (old) => {
          if (!old) return old;
          return {
            ...old,
            rows: old.rows.map((r) => (r.id === res.row.id ? res.row : r)),
          };
        },
      );
      queryClient.invalidateQueries({ queryKey: rootKey });
    },
  });
}

export function useDeleteBaseRowsMutation(): UseMutationResult<
  IBaseRowsDeleteResponse,
  Error,
  DeleteBaseRowsInput,
  OptimisticRowsContext
> {
  const queryClient = useQueryClient();

  return useMutation<
    IBaseRowsDeleteResponse,
    Error,
    DeleteBaseRowsInput,
    OptimisticRowsContext
  >({
    mutationFn: (input) => deleteBaseRows(input),
    onMutate: async (variables) => {
      const rootKey = baseQueryKeys.rowsRoot(variables.pageId);
      await queryClient.cancelQueries({ queryKey: rootKey });

      const previousQueries =
        queryClient.getQueriesData<IBaseRowsQueryResponse>({
          queryKey: rootKey,
        });

      const targetIds = new Set(
        variables.rowIds ?? (variables.rowId ? [variables.rowId] : []),
      );

      if (targetIds.size > 0) {
        queryClient.setQueriesData<IBaseRowsQueryResponse>(
          { queryKey: rootKey },
          (old) => {
            if (!old) return old;
            const nextRows = old.rows.filter((r) => !targetIds.has(r.id));
            const removedCount = old.rows.length - nextRows.length;
            if (removedCount === 0) return old;
            return {
              ...old,
              rows: nextRows,
              totalCount: Math.max(0, old.totalCount - removedCount),
            };
          },
        );
      }

      return { previousQueries };
    },
    onError: (_err, _variables, context) => {
      if (!context?.previousQueries) return;
      for (const [key, snapshot] of context.previousQueries) {
        queryClient.setQueryData(key, snapshot);
      }
    },
    onSuccess: (res, variables) => {
      const rootKey = baseQueryKeys.rowsRoot(variables.pageId);
      const deletedSet = new Set(res.deletedRowIds);
      let needsRefetch = false;

      queryClient.setQueriesData<IBaseRowsQueryResponse>(
        { queryKey: rootKey },
        (old) => {
          if (!old) return old;
          if (old.hasMore || (old.groups && old.groups.length > 0)) {
            needsRefetch = true;
          }
          const nextRows = old.rows.filter((r) => !deletedSet.has(r.id));
          const removedCount = old.rows.length - nextRows.length;
          if (removedCount === 0) return old;
          return {
            ...old,
            rows: nextRows,
            totalCount: Math.max(0, old.totalCount - removedCount),
          };
        },
      );

      if (needsRefetch) {
        queryClient.invalidateQueries({ queryKey: rootKey });
      }
    },
  });
}

export function useCreateBaseViewMutation(): UseMutationResult<
  IBaseViewMutationResponse,
  Error,
  CreateBaseViewInput
> {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (input) => createBaseView(input),
    onSuccess: (res, variables) => {
      queryClient.setQueriesData<IBaseInfoResponse>(
        { queryKey: baseQueryKeys.infoRoot(variables.pageId) },
        (old) => {
          if (!old) return old;
          const filtered = old.views.filter((v) => v.id !== res.view.id);
          return {
            ...old,
            views: [...filtered, res.view].sort(compareAsciiPosition),
          };
        },
      );
      queryClient.invalidateQueries({
        queryKey: baseQueryKeys.infoRoot(variables.pageId),
      });
    },
  });
}

interface OptimisticInfoContext {
  previousQueries: Array<[QueryKey, IBaseInfoResponse | undefined]>;
}

export function useUpdateBaseViewMutation(): UseMutationResult<
  IBaseViewMutationResponse,
  Error,
  UpdateBaseViewInput,
  OptimisticInfoContext
> {
  const queryClient = useQueryClient();

  return useMutation<
    IBaseViewMutationResponse,
    Error,
    UpdateBaseViewInput,
    OptimisticInfoContext
  >({
    mutationFn: (input) => updateBaseView(input),
    onMutate: async (variables) => {
      const rootKey = baseQueryKeys.infoRoot(variables.pageId);
      await queryClient.cancelQueries({ queryKey: rootKey });

      const previousQueries = queryClient.getQueriesData<IBaseInfoResponse>({
        queryKey: rootKey,
      });

      queryClient.setQueriesData<IBaseInfoResponse>(
        { queryKey: rootKey },
        (old) => {
          if (!old) return old;
          return {
            ...old,
            views: old.views.map((view): IBaseView => {
              if (view.id !== variables.viewId) return view;
              return {
                ...view,
                ...(variables.name !== undefined
                  ? { name: variables.name }
                  : {}),
                ...(variables.type !== undefined
                  ? { type: variables.type }
                  : {}),
                ...(variables.config
                  ? { config: { ...view.config, ...variables.config } }
                  : {}),
              };
            }),
          };
        },
      );

      return { previousQueries };
    },
    onError: (_err, _variables, context) => {
      if (!context?.previousQueries) return;
      for (const [key, snapshot] of context.previousQueries) {
        queryClient.setQueryData(key, snapshot);
      }
    },
    onSuccess: (res, variables) => {
      const rootKey = baseQueryKeys.infoRoot(variables.pageId);
      queryClient.setQueriesData<IBaseInfoResponse>(
        { queryKey: rootKey },
        (old) => {
          if (!old) return old;
          return {
            ...old,
            views: old.views
              .map((v) => (v.id === res.view.id ? res.view : v))
              .sort(compareAsciiPosition),
          };
        },
      );
    },
  });
}

export function useDeleteBaseViewMutation(): UseMutationResult<
  IBaseViewDeleteResponse,
  Error,
  DeleteBaseViewInput
> {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (input) => deleteBaseView(input),
    onSuccess: (res, variables) => {
      queryClient.setQueriesData<IBaseInfoResponse>(
        { queryKey: baseQueryKeys.infoRoot(variables.pageId) },
        (old) => {
          if (!old) return old;
          return {
            ...old,
            views: old.views.filter((v) => v.id !== res.deletedViewId),
          };
        },
      );
      queryClient.invalidateQueries({
        queryKey: baseQueryKeys.infoRoot(variables.pageId),
      });
    },
  });
}
