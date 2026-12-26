import { createContext, useContext, type ReactNode } from "react";
import type { UseMutationResult, UseQueryResult } from "@tanstack/react-query";

/**
 * Clean-room GNU AGPL-3.0 frozen client contract for Open Base (`apps/client/src/open-base/`).
 * Shared across `data/`, `components/`, `pages/`, and core client integration points.
 */

// ============================================================================
// 1. Property Types, Choice Options & Schema Definitions
// ============================================================================

export const BASE_EDITABLE_PROPERTY_TYPES = [
  "text",
  "number",
  "select",
  "multi_select",
  "status",
  "date",
  "checkbox",
  "url",
  "email",
  "person",
  "page",
  "relation",
] as const;

export const BASE_COMPUTED_PROPERTY_TYPES = [
  "formula",
  "created_time",
  "last_edited_time",
  "created_by",
  "last_edited_by",
] as const;

export const BASE_PROPERTY_TYPES = [
  ...BASE_EDITABLE_PROPERTY_TYPES,
  ...BASE_COMPUTED_PROPERTY_TYPES,
] as const;

export type BaseEditablePropertyType =
  (typeof BASE_EDITABLE_PROPERTY_TYPES)[number];
export type BaseComputedPropertyType =
  (typeof BASE_COMPUTED_PROPERTY_TYPES)[number];
export type BasePropertyType = (typeof BASE_PROPERTY_TYPES)[number];

export const BASE_OPTION_COLORS = [
  "gray",
  "brown",
  "orange",
  "yellow",
  "green",
  "teal",
  "blue",
  "indigo",
  "violet",
  "purple",
  "pink",
  "red",
] as const;

export type BaseOptionColor = (typeof BASE_OPTION_COLORS)[number];

export interface BaseSelectOption {
  id: string;
  name: string;
  color: BaseOptionColor;
}

export const BASE_STATUS_GROUP_KEYS = [
  "todo",
  "in_progress",
  "complete",
] as const;

export type BaseStatusGroupKey = (typeof BASE_STATUS_GROUP_KEYS)[number];

export interface BaseStatusGroup {
  key: BaseStatusGroupKey;
  name: string;
  optionIds: string[];
}

export type BaseNumberFormat = "plain" | "commas" | "percent" | "currency";
export type BaseDateFormat = "iso" | "us" | "eu" | "friendly";
export type BaseTimeFormat = "24h" | "12h";
export type BaseFormulaResultFormat =
  | "auto"
  | "text"
  | "number"
  | "percent"
  | "currency"
  | "boolean"
  | "date";

export interface TextPropertyOptions {
  multiline?: boolean;
}

export interface NumberPropertyOptions {
  format?: BaseNumberFormat;
  currencyCode?: string;
  precision?: number;
}

export interface SelectPropertyOptions {
  options: BaseSelectOption[];
}

export interface MultiSelectPropertyOptions {
  options: BaseSelectOption[];
}

export interface StatusPropertyOptions {
  options: BaseSelectOption[];
  groups: BaseStatusGroup[];
  defaultOptionId?: string;
}

export interface DatePropertyOptions {
  includeTime?: boolean;
  dateFormat?: BaseDateFormat;
  timeFormat?: BaseTimeFormat;
}

export interface PersonPropertyOptions {
  allowMultiple?: boolean;
}

export interface PagePropertyOptions {
  spaceId?: string | null;
  allowMultiple?: boolean;
}

export interface RelationPropertyOptions {
  targetPageId: string;
  allowMultiple?: boolean;
  syncedPropertyId?: string | null;
}

export interface FormulaPropertyOptions {
  expression: string;
  resultFormat?: BaseFormulaResultFormat;
  currencyCode?: string;
  precision?: number;
}

export type BasePropertyTypeOptions =
  | TextPropertyOptions
  | NumberPropertyOptions
  | SelectPropertyOptions
  | MultiSelectPropertyOptions
  | StatusPropertyOptions
  | DatePropertyOptions
  | PersonPropertyOptions
  | PagePropertyOptions
  | RelationPropertyOptions
  | FormulaPropertyOptions
  | Record<string, unknown>
  | null;

export interface IBaseProperty {
  id: string;
  pageId: string;
  name: string;
  type: BasePropertyType;
  position: string;
  typeOptions: BasePropertyTypeOptions;
  isPrimary: boolean;
  schemaVersion: number;
  workspaceId: string;
  createdAt: string;
  updatedAt: string;
}

// ============================================================================
// 2. Cell Values, Formula Errors & Views / Filters / Sorts
// ============================================================================

export type BaseCellValue = string | number | boolean | string[];
export type BaseCellPatchValue = BaseCellValue | null;
export type BaseCellsMap = Record<string, BaseCellValue>;
export type BaseCellPatchMap = Record<string, BaseCellPatchValue>;

/**
 * Reserved metadata key inside `base_rows.cells` (`jsonb`) storing the UUID of
 * the row's linked rich-text Docmost child page (`pages.id`, `parent_page_id = basePage.id`).
 */
export const BASE_ROW_PAGE_ID_CELL_KEY = "__pageId" as const;
export const BASE_RESERVED_CELL_KEY_PREFIX = "__" as const;

export function isReservedBaseCellKey(key: string): boolean {
  return key.startsWith(BASE_RESERVED_CELL_KEY_PREFIX);
}

export type FormulaErrorCode =
  | "#SYNTAX!"
  | "#REF!"
  | "#CYCLE!"
  | "#DIV/0!"
  | "#TYPE!"
  | "#ERROR!";

export interface FormulaErrorValue {
  readonly __formulaError: true;
  readonly code: FormulaErrorCode;
  readonly message: string;
}

export type FormulaEvaluatedValue =
  | string
  | number
  | boolean
  | string[]
  | null
  | FormulaErrorValue;

export type BaseComputedCellsMap = Record<string, FormulaEvaluatedValue>;

export function isFormulaErrorValue(
  value: unknown,
): value is FormulaErrorValue {
  return (
    typeof value === "object" &&
    value !== null &&
    (value as FormulaErrorValue).__formulaError === true &&
    typeof (value as FormulaErrorValue).code === "string"
  );
}

export type BaseViewType = "table" | "board";
export type BaseTemplateType = "table" | "kanban";
export type BaseFilterConjunction = "and" | "or";

export const BASE_FILTER_OPERATORS = [
  "eq",
  "neq",
  "contains",
  "not_contains",
  "starts_with",
  "ends_with",
  "gt",
  "gte",
  "lt",
  "lte",
  "is_any_of",
  "is_none_of",
  "is_empty",
  "is_not_empty",
  "date_is_today",
  "date_is_past",
  "date_is_future",
  "date_within_past_days",
  "date_within_next_days",
] as const;

export type BaseFilterOperator = (typeof BASE_FILTER_OPERATORS)[number];

export interface BaseFilterCondition {
  id: string;
  propertyId: string;
  operator: BaseFilterOperator;
  value?: string | number | boolean | string[] | null;
}

export type BaseSortDirection = "asc" | "desc";

export interface BaseSortRule {
  propertyId: string;
  direction: BaseSortDirection;
}

export interface BaseViewConfig {
  columnOrder?: string[];
  columnWidths?: Record<string, number>;
  hiddenPropertyIds?: string[];
  filters?: BaseFilterCondition[];
  filterConjunction?: BaseFilterConjunction;
  sorts?: BaseSortRule[];
  groupByPropertyId?: string | null;
  collapsedGroupKeys?: string[];
  wrapCells?: boolean;
}

export interface IBaseView {
  id: string;
  pageId: string;
  name: string;
  type: BaseViewType;
  position: string;
  config: BaseViewConfig;
  workspaceId: string;
  creatorId: string | null;
  createdAt: string;
  updatedAt: string;
}

// ============================================================================
// 3. API Envelope, DTOs & Responses (`TransformHttpResponseInterceptor` + `api-client.ts`)
// ============================================================================

/**
 * Standard JSON envelope produced by server `TransformHttpResponseInterceptor`.
 * Note: `api-client.ts` unwraps Axios `response.data`, so `const req = await api.post<T>(...)`
 * resolves at runtime to `{ data: T, success: true, status: 200 }`, where `req.data` is `T`.
 * Exception: `/api/bases/export-csv` is in `exemptEndpoints` in `api-client.ts` and returns
 * the raw `AxiosResponse<Blob>` with `req.headers['content-disposition']`.
 */
export interface ApiSuccessEnvelope<T> {
  data: T;
  success: boolean;
  status: number;
}

export interface BasePublicAccessContext {
  /** Public share UUID (`shares.id`) or share URL key (`shares.key`). */
  shareId?: string;
  /** Published public space slug (`/docs/:spaceSlug/...`). */
  spaceSlug?: string;
}

export interface IBaseUserSummary {
  id: string;
  name: string;
  avatarUrl: string | null;
  email?: string;
}

export interface IBasePageSummary {
  id: string;
  slugId: string;
  title: string | null;
  icon: string | null;
  spaceId: string;
  isBase: boolean;
}

export interface IBaseRelationRowSummary {
  id: string;
  pageId: string;
  title: string;
}

export interface IBaseRowBodyPageIndicator {
  id: string;
  slugId: string;
  hasContent: boolean;
}

export interface IBaseRowBodyPageSummary {
  id: string;
  slugId: string;
  title: string | null;
  icon: string | null;
  spaceId: string;
  spaceSlug?: string;
  hasContent: boolean;
  content: Record<string, unknown> | null;
  canOpenFullPage?: boolean;
}

export interface IBaseRow {
  id: string;
  pageId: string;
  cells: BaseCellsMap;
  computedCells: BaseComputedCellsMap;
  position: string;
  creatorId: string | null;
  lastUpdatedById: string | null;
  creator?: IBaseUserSummary | null;
  lastUpdatedBy?: IBaseUserSummary | null;
  bodyPage?: IBaseRowBodyPageIndicator | null;
  workspaceId: string;
  createdAt: string;
  updatedAt: string;
}

export interface IBaseRowGroupSummary {
  key: string;
  label: string;
  color?: BaseOptionColor;
  count: number;
}

export interface IBasePageMetadata {
  id: string;
  slugId: string;
  title: string | null;
  icon: string | null;
  spaceId: string;
  spaceSlug?: string;
  parentPageId: string | null;
  isBase: true;
  baseSchemaVersion: number;
  createdAt: string;
  updatedAt: string;
}

export interface IBasePermissions {
  canView: boolean;
  canEdit: boolean;
  hasRestriction?: boolean;
}

export interface CreateBaseInput {
  parentPageId?: string;
  spaceId?: string;
  title?: string;
  icon?: string;
  template?: BaseTemplateType;
}

export interface IBaseCreateResponse {
  id: string;
  slugId: string;
  spaceId: string;
  parentPageId: string | null;
  title: string | null;
  icon: string | null;
  isBase: true;
  baseSchemaVersion: number;
  defaultViewId: string;
  properties: IBaseProperty[];
  views: IBaseView[];
}

/** Exact mutation input expected by `empty-page-get-started.tsx`. */
export interface ConvertPageToBaseInput {
  pageId: string;
  template?: BaseTemplateType;
}

export type IBaseConvertResponse = IBaseCreateResponse;

export interface GetBaseInfoInput extends BasePublicAccessContext {
  pageId: string;
}

export interface IBaseInfoResponse {
  page: IBasePageMetadata;
  permissions: IBasePermissions;
  properties: IBaseProperty[];
  views: IBaseView[];
  members: IBaseUserSummary[];
  pages: IBasePageSummary[];
}

export interface CreateBasePropertyInput {
  pageId: string;
  name?: string;
  type: BasePropertyType;
  typeOptions?: BasePropertyTypeOptions;
  afterPropertyId?: string | null;
  beforePropertyId?: string | null;
}

export interface UpdateBasePropertyInput {
  pageId: string;
  propertyId: string;
  name?: string;
  type?: BasePropertyType;
  typeOptions?: BasePropertyTypeOptions;
}

export interface MoveBasePropertyInput {
  pageId: string;
  propertyId: string;
  afterPropertyId?: string | null;
  beforePropertyId?: string | null;
  viewId?: string;
}

export interface DeleteBasePropertyInput {
  pageId: string;
  propertyId: string;
}

export interface IBasePropertyMutationResponse {
  property: IBaseProperty;
  baseSchemaVersion: number;
  coercedRowCount?: number;
}

export interface IBasePropertyMoveResponse {
  property: IBaseProperty;
  position: string;
}

export interface IBasePropertyDeleteResponse {
  deletedPropertyId: string;
  baseSchemaVersion: number;
}

export interface QueryBaseRowsInput extends BasePublicAccessContext {
  pageId: string;
  viewId?: string;
  filters?: BaseFilterCondition[];
  filterConjunction?: BaseFilterConjunction;
  sorts?: BaseSortRule[];
  groupByPropertyId?: string | null;
  search?: string;
  limit?: number;
  offset?: number;
  rowId?: string;
}

export interface IBaseRowsQueryResponse {
  rows: IBaseRow[];
  totalCount: number;
  limit: number;
  offset: number;
  hasMore: boolean;
  nextOffset: number | null;
  groups?: IBaseRowGroupSummary[];
  relationTitles?: Record<string, IBaseRelationRowSummary>;
}

export interface CreateBaseRowInput {
  pageId: string;
  cells?: BaseCellPatchMap;
  afterRowId?: string | null;
  beforeRowId?: string | null;
}

export interface UpdateBaseRowCellsInput {
  pageId: string;
  rowId: string;
  cells: BaseCellPatchMap;
}

export interface MoveBaseRowInput {
  pageId: string;
  rowId: string;
  afterRowId?: string | null;
  beforeRowId?: string | null;
  groupPatch?: BaseCellPatchMap;
}

export interface DeleteBaseRowsInput {
  pageId: string;
  rowId?: string;
  rowIds?: string[];
}

export interface IBaseRowMutationResponse {
  row: IBaseRow;
}

export interface IBaseRowsDeleteResponse {
  deletedRowIds: string[];
  deletedCount: number;
}

export interface EnsureBaseRowPageInput {
  pageId: string;
  rowId: string;
}

export interface IBaseRowEnsurePageResponse {
  page: IBaseRowBodyPageSummary;
  row: IBaseRow;
  created: boolean;
}

export interface GetBaseRowPageContentInput extends BasePublicAccessContext {
  pageId: string;
  rowId: string;
}

export interface IBaseRowPageContentResponse {
  page: IBaseRowBodyPageSummary | null;
}

export interface GetBaseRowByBodyPageInput extends BasePublicAccessContext {
  bodyPageId: string;
}

export interface IBaseRowByBodyPageResponse {
  found: boolean;
  basePage?: IBasePageMetadata;
  row?: IBaseRow;
  properties?: IBaseProperty[];
  relationTitles?: Record<string, IBaseRelationRowSummary>;
  workspaceMembers?: IBaseUserSummary[];
  candidatePages?: IBasePageSummary[];
  permissions?: IBasePermissions;
}

export interface CreateBaseViewInput {
  pageId: string;
  name?: string;
  type?: BaseViewType;
  config?: BaseViewConfig;
  afterViewId?: string | null;
}

export interface UpdateBaseViewInput {
  pageId: string;
  viewId: string;
  name?: string;
  type?: BaseViewType;
  config?: Partial<BaseViewConfig>;
  afterViewId?: string | null;
  beforeViewId?: string | null;
}

export interface DeleteBaseViewInput {
  pageId: string;
  viewId: string;
}

export interface IBaseViewMutationResponse {
  view: IBaseView;
}

export interface IBaseViewDeleteResponse {
  deletedViewId: string;
}

export interface ExportBaseCsvInput extends BasePublicAccessContext {
  pageId: string;
  viewId?: string;
  filters?: BaseFilterCondition[];
  filterConjunction?: BaseFilterConjunction;
  sorts?: BaseSortRule[];
  search?: string;
  visiblePropertyIds?: string[];
}

export interface BasePresencePeer {
  userId: string;
  socketId: string;
  pageId: string;
  rowId: string | null;
  propertyId: string | null;
  updatedAt: number;
}

// ============================================================================
// 4. Exact Component & Hook Contracts Required by Existing OSS Callers
// ============================================================================

/**
 * Return type of `useBaseQuery(pageId: string, publicContext?: BasePublicAccessContext)`.
 * Matches `base-embed-view.tsx`:
 * `const { data: base, isLoading, isError } = useBaseQuery(pendingKey ? "" : pageId ?? "");`
 * `base?.permissions?.canEdit`
 */
export type UseBaseQueryResult = UseQueryResult<IBaseInfoResponse, Error>;

/**
 * Return type of `useConvertPageToBaseMutation()`.
 * Matches `empty-page-get-started.tsx`:
 * `convertMutation.mutate({ pageId })`
 * `convertMutation.mutate({ pageId, template: "kanban" })`
 * `convertMutation.isPending`
 */
export type UseConvertPageToBaseMutationResult = UseMutationResult<
  IBaseConvertResponse,
  Error,
  ConvertPageToBaseInput
>;

export type UseCreateBaseMutationResult = UseMutationResult<
  IBaseCreateResponse,
  Error,
  CreateBaseInput
>;

export type UseEnsureBaseRowPageMutationResult = UseMutationResult<
  IBaseRowEnsurePageResponse,
  Error,
  EnsureBaseRowPageInput
>;

export type UseBaseRowPageContentQueryResult = UseQueryResult<
  IBaseRowPageContentResponse,
  Error
>;

export type UseBaseRowByBodyPageQueryResult = UseQueryResult<
  IBaseRowByBodyPageResponse,
  Error
>;

/**
 * Props for `<BaseRowPageHeader />` mounted above full-page editors (`page.tsx`,
 * `shared-page.tsx`, `public-space-page.tsx`) when a page has `parentPageId !== null`
 * and `POST /api/bases/rows/by-body-page` resolves `found: true`.
 */
export interface BaseRowPageHeaderProps {
  bodyPageId: string;
  editable?: boolean;
  publicContext?: BasePublicAccessContext;
  /** Layout mode: `"app"` clears `PageHeader` / `FixedToolbar`; `"public"` flows inline under `DocsBreadcrumbs`. */
  variant?: "app" | "public";
}

/**
 * Props for `<BaseTableSkeleton />`.
 * Matches `base-embed-view.tsx`: `<BaseTableSkeleton rows={1} columns={3} />`.
 */
export interface BaseTableSkeletonProps {
  rows?: number;
  columns?: number;
  embedded?: boolean;
}

/**
 * Props for `<BaseView />`.
 * Matches:
 * - `pages/page/page.tsx`: `<BaseView pageId={page.id} editable={hasBases && canEdit} titleSlot={...} />`
 * - `base-embed-view.tsx`: `<BaseView pageId={pageId} embedded editable={...} />`
 * - `shared-page.tsx` & `public-space-page.tsx`: `<BaseView pageId={...} editable={false} publicContext={...} />`
 */
export interface BaseViewProps {
  pageId: string;
  editable?: boolean;
  embedded?: boolean;
  titleSlot?: ReactNode;
  publicContext?: BasePublicAccessContext;
  initialViewId?: string | null;
  initialRowId?: string | null;
  /** Optional explicit controller override for isolated component unit tests. */
  controller?: IOpenBaseController;
}

/**
 * Props for `<BasePage />` mounted at `<Route path="/base/:pageId" element={<BasePage />} />` in `App.tsx`.
 */
export interface BasePageProps {
  pageId?: string;
}

// ============================================================================
// 5. Parallel-TDD Zero-Coupling Controller Bridge (`data/` <-> `components/`)
// ============================================================================

export interface OpenBaseControllerParams {
  pageId: string;
  editable?: boolean;
  embedded?: boolean;
  publicContext?: BasePublicAccessContext;
  initialViewId?: string | null;
  /** Set internally to `false` when an explicit test `controller` override is supplied. */
  enabled?: boolean;
}

/**
 * Complete reactive data & mutation controller consumed by `components/` and `pages/`.
 * Implemented in `apps/client/src/open-base/data/` and registered via
 * `registerOpenBaseControllerHook(...)`, enabling `data/` and `components/` to be
 * developed and unit-tested in parallel with zero direct cross-directory imports.
 */
export interface IOpenBaseController {
  base: IBaseInfoResponse | null;
  isLoadingBase: boolean;
  isBaseError: boolean;
  baseError: Error | null;

  activeView: IBaseView | null;
  activeViewId: string | null;
  setActiveViewId: (viewId: string) => void;

  filters: BaseFilterCondition[];
  filterConjunction: BaseFilterConjunction;
  sorts: BaseSortRule[];
  groupByPropertyId: string | null;
  search: string;
  setSearch: (search: string) => void;

  rows: IBaseRow[];
  totalCount: number;
  hasMore: boolean;
  isLoadingRows: boolean;
  isFetchingRows: boolean;
  relationTitles: Record<string, IBaseRelationRowSummary>;
  groups: IBaseRowGroupSummary[];
  presencePeers: BasePresencePeer[];

  loadMoreRows: () => Promise<void>;
  refetchAll: () => Promise<void>;

  createProperty: (
    input: Omit<CreateBasePropertyInput, "pageId">,
  ) => Promise<IBasePropertyMutationResponse>;
  updateProperty: (
    input: Omit<UpdateBasePropertyInput, "pageId">,
  ) => Promise<IBasePropertyMutationResponse>;
  moveProperty: (
    input: Omit<MoveBasePropertyInput, "pageId">,
  ) => Promise<IBasePropertyMoveResponse>;
  deleteProperty: (propertyId: string) => Promise<IBasePropertyDeleteResponse>;

  createRow: (
    input?: Omit<CreateBaseRowInput, "pageId">,
  ) => Promise<IBaseRowMutationResponse>;
  updateRowCells: (
    rowId: string,
    cells: BaseCellPatchMap,
  ) => Promise<IBaseRowMutationResponse>;
  moveRow: (
    input: Omit<MoveBaseRowInput, "pageId">,
  ) => Promise<IBaseRowMutationResponse>;
  deleteRows: (rowIds: string[]) => Promise<IBaseRowsDeleteResponse>;

  createView: (
    input: Omit<CreateBaseViewInput, "pageId">,
  ) => Promise<IBaseViewMutationResponse>;
  updateView: (
    input: Omit<UpdateBaseViewInput, "pageId">,
  ) => Promise<IBaseViewMutationResponse>;
  deleteView: (viewId: string) => Promise<IBaseViewDeleteResponse>;

  exportCsv: (input?: Omit<ExportBaseCsvInput, "pageId">) => Promise<void>;
  broadcastPresence: (rowId: string | null, propertyId: string | null) => void;

  /**
   * Lazily creates or retrieves the alive linked rich-text Docmost child page
   * (`cells["__pageId"]`) for `rowId` when `editable === true`.
   */
  ensureRowBodyPage?: (rowId: string) => Promise<IBaseRowEnsurePageResponse>;

  /**
   * Fetches read-only ProseMirror content & metadata for `rowId`'s linked child
   * page without performing any database writes (`OpenBaseRowsReadAuthGuard`).
   */
  getRowBodyPageContent?: (
    rowId: string,
  ) => Promise<IBaseRowPageContentResponse>;
}

export type UseOpenBaseControllerHook = (
  params: OpenBaseControllerParams,
) => IOpenBaseController;

const unconfiguredRejection = <T>(): Promise<T> =>
  Promise.reject(
    new Error(
      "OpenBaseController is not registered; import '@/open-base/data' or wrap with OpenBaseControllerContext.Provider.",
    ),
  );

const fallbackNoopControllerHook: UseOpenBaseControllerHook = () => ({
  base: null,
  isLoadingBase: true,
  isBaseError: false,
  baseError: null,
  activeView: null,
  activeViewId: null,
  setActiveViewId: () => undefined,
  filters: [],
  filterConjunction: "and",
  sorts: [],
  groupByPropertyId: null,
  search: "",
  setSearch: () => undefined,
  rows: [],
  totalCount: 0,
  hasMore: false,
  isLoadingRows: false,
  isFetchingRows: false,
  relationTitles: {},
  groups: [],
  presencePeers: [],
  loadMoreRows: async () => undefined,
  refetchAll: async () => undefined,
  createProperty: unconfiguredRejection,
  updateProperty: unconfiguredRejection,
  moveProperty: unconfiguredRejection,
  deleteProperty: unconfiguredRejection,
  createRow: unconfiguredRejection,
  updateRowCells: unconfiguredRejection,
  moveRow: unconfiguredRejection,
  deleteRows: unconfiguredRejection,
  createView: unconfiguredRejection,
  updateView: unconfiguredRejection,
  deleteView: unconfiguredRejection,
  exportCsv: async () => undefined,
  broadcastPresence: () => undefined,
  ensureRowBodyPage: unconfiguredRejection,
  getRowBodyPageContent: async () => ({ page: null }),
});

let registeredOpenBaseControllerHook: UseOpenBaseControllerHook =
  fallbackNoopControllerHook;

export const OpenBaseControllerContext =
  createContext<IOpenBaseController | null>(null);

/**
 * Called by `apps/client/src/open-base/data/index.ts` at module load time to bind
 * the production TanStack Query + Socket.IO controller implementation.
 */
export function registerOpenBaseControllerHook(
  hook: UseOpenBaseControllerHook,
): void {
  registeredOpenBaseControllerHook = hook;
}

/**
 * Unconditional React hook consumed by `<BaseView />` and `<BasePage />`.
 * Honors `explicitOverride ?? contextOverride ?? registeredHook` while always
 * invoking the registered hook in constant hook order (`enabled: false` when overridden).
 */
export function useOpenBaseController(
  params: OpenBaseControllerParams,
  explicitOverride?: IOpenBaseController,
): IOpenBaseController {
  const contextOverride = useContext(OpenBaseControllerContext);
  const hasOverride = Boolean(explicitOverride || contextOverride);
  const hookResult = registeredOpenBaseControllerHook({
    ...params,
    enabled: (params.enabled ?? true) && !hasOverride,
  });
  return explicitOverride ?? contextOverride ?? hookResult;
}
