import type {
  BaseFilterCondition,
  BaseFilterConjunction,
  BasePublicAccessContext,
  BaseSortRule,
  QueryBaseRowsInput,
} from "../types/open-base.types";
import { normalizePublicAccessContext } from "./public-context";

export const DEFAULT_BASE_ROWS_LIMIT = 100;

export interface NormalizedBaseInfoKeyContext {
  shareId: string | null;
  spaceSlug: string | null;
}

export interface NormalizedBaseRowsKeyParams {
  viewId: string | null;
  filters: BaseFilterCondition[];
  filterConjunction: BaseFilterConjunction;
  sorts: BaseSortRule[];
  groupByPropertyId: string | null;
  search: string;
  limit: number;
  offset: number;
  rowId: string | null;
  shareId: string | null;
  spaceSlug: string | null;
}

export function normalizeBaseInfoKeyContext(
  publicContext?: BasePublicAccessContext,
): NormalizedBaseInfoKeyContext {
  const normalized = normalizePublicAccessContext(publicContext);
  return {
    shareId: normalized?.shareId ?? null,
    spaceSlug: normalized?.spaceSlug ?? null,
  };
}

export function normalizeBaseRowsKeyParams(
  params: Omit<QueryBaseRowsInput, "pageId"> = {},
): NormalizedBaseRowsKeyParams {
  const normalizedPublic = normalizePublicAccessContext({
    shareId: params.shareId,
    spaceSlug: params.spaceSlug,
  });

  return {
    viewId: params.viewId ?? null,
    filters: params.filters ?? [],
    filterConjunction: params.filterConjunction ?? "and",
    sorts: params.sorts ?? [],
    groupByPropertyId: params.groupByPropertyId ?? null,
    search: params.search?.trim() ?? "",
    limit: params.limit ?? DEFAULT_BASE_ROWS_LIMIT,
    offset: params.offset ?? 0,
    rowId: params.rowId ?? null,
    shareId: normalizedPublic?.shareId ?? null,
    spaceSlug: normalizedPublic?.spaceSlug ?? null,
  };
}

/**
 * Deterministic TanStack Query v5 key factory for Open Base (`['open-base', ...]`).
 */
export const baseQueryKeys = {
  all: ["open-base"] as const,

  base: (pageId: string) => ["open-base", pageId] as const,

  infoRoot: (pageId: string) => ["open-base", pageId, "info"] as const,

  info: (pageId: string, publicContext?: BasePublicAccessContext) =>
    [
      "open-base",
      pageId,
      "info",
      normalizeBaseInfoKeyContext(publicContext),
    ] as const,

  rowsRoot: (pageId: string) => ["open-base", pageId, "rows"] as const,

  rows: (pageId: string, params: Omit<QueryBaseRowsInput, "pageId"> = {}) =>
    ["open-base", pageId, "rows", normalizeBaseRowsKeyParams(params)] as const,

  rowPageContentRoot: (pageId: string) =>
    ["open-base", pageId, "row-page-content"] as const,

  rowPageContent: (
    pageId: string,
    rowId: string,
    publicContext?: BasePublicAccessContext,
  ) =>
    [
      "open-base",
      pageId,
      "row-page-content",
      rowId,
      normalizeBaseInfoKeyContext(publicContext),
    ] as const,

  byBodyPageRoot: () => ["open-base", "by-body-page"] as const,

  byBodyPage: (bodyPageId: string, publicContext?: BasePublicAccessContext) =>
    [
      "open-base",
      "by-body-page",
      bodyPageId,
      normalizeBaseInfoKeyContext(publicContext),
    ] as const,
};
