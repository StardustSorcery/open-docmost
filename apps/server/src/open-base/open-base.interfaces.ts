import type { Page, User, Workspace } from '@docmost/db/types/entity.types';
import type { Server, Socket } from 'socket.io';

/**
 * Dependency Injection tokens shared across the three clean-room GNU AGPL-3.0
 * Open Base server sub-modules (`formula-realtime/`, `schema-views/`, `rows-export/`)
 * and `BaseRealtimeBridge`.
 */
export const OPEN_BASE_FORMULA_ENGINE = Symbol('OPEN_BASE_FORMULA_ENGINE');
export const OPEN_BASE_CELL_COERCER = Symbol('OPEN_BASE_CELL_COERCER');
export const OPEN_BASE_WS_SERVICE = Symbol('OPEN_BASE_WS_SERVICE');
export const OPEN_BASE_REALTIME_PUBLISHER = Symbol(
  'OPEN_BASE_REALTIME_PUBLISHER',
);
export const OPEN_BASE_ACCESS_SERVICE = Symbol('OPEN_BASE_ACCESS_SERVICE');

// ============================================================================
// 1. Property Types, Choice Options & Schema Definitions
// ============================================================================

export const BASE_EDITABLE_PROPERTY_TYPES = [
  'text',
  'number',
  'select',
  'multi_select',
  'status',
  'date',
  'checkbox',
  'url',
  'email',
  'person',
  'page',
  'relation',
] as const;

export const BASE_COMPUTED_PROPERTY_TYPES = [
  'formula',
  'created_time',
  'last_edited_time',
  'created_by',
  'last_edited_by',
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
  'gray',
  'brown',
  'orange',
  'yellow',
  'green',
  'teal',
  'blue',
  'indigo',
  'violet',
  'purple',
  'pink',
  'red',
] as const;

export type BaseOptionColor = (typeof BASE_OPTION_COLORS)[number];

export interface BaseSelectOption {
  /** Choice ID prefixed with `opt` (`generateBaseChoiceId()`). */
  id: string;
  name: string;
  color: BaseOptionColor;
}

export const BASE_STATUS_GROUP_KEYS = [
  'todo',
  'in_progress',
  'complete',
] as const;

export type BaseStatusGroupKey = (typeof BASE_STATUS_GROUP_KEYS)[number];

export interface BaseStatusGroup {
  key: BaseStatusGroupKey;
  /** Display name: `'To-do' | 'In progress' | 'Complete'`. */
  name: string;
  optionIds: string[];
}

export type BaseNumberFormat = 'plain' | 'commas' | 'percent' | 'currency';
export type BaseDateFormat = 'iso' | 'us' | 'eu' | 'friendly';
export type BaseTimeFormat = '24h' | '12h';
export type BaseFormulaResultFormat =
  | 'auto'
  | 'text'
  | 'number'
  | 'percent'
  | 'currency'
  | 'boolean'
  | 'date';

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
  /** Property ID prefixed with `prp` (`generateBasePropertyId()`). */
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
// 2. Cell Values, Patch Payloads & Formula Engine Contract
// ============================================================================

/**
 * Stored JSONB value inside `base_rows.cells[propertyId]`.
 * - text, url, email, date, select (`opt...`), status (`opt...`): `string`
 * - number: `number`
 * - checkbox: `boolean`
 * - multi_select (`opt...[]`), person (`userId[]`), page (`pageId[]`), relation (`rowId[]`): `string[]`
 */
export type BaseCellValue = string | number | boolean | string[];

/**
 * Patch value passed to `jsonb_set_many(cells, patches)`.
 * Passing `null` deletes the key from the `cells` JSONB object.
 */
export type BaseCellPatchValue = BaseCellValue | null;

export type BaseCellsMap = Record<string, BaseCellValue>;
export type BaseCellPatchMap = Record<string, BaseCellPatchValue>;

/**
 * Reserved metadata key inside `base_rows.cells` (`jsonb`) storing the UUID of
 * the row's linked rich-text Docmost child page (`pages.id`, `parent_page_id = basePage.id`).
 * Keys starting with `BASE_RESERVED_CELL_KEY_PREFIX` (`"__"`) are internal-only:
 * client cell mutation endpoints reject them, coercers/scrubbers preserve them,
 * and formula/filter/sort/search/CSV iterators ignore them.
 */
export const BASE_ROW_PAGE_ID_CELL_KEY = '__pageId' as const;
export const BASE_RESERVED_CELL_KEY_PREFIX = '__' as const;

export function isReservedBaseCellKey(key: string): boolean {
  return key.startsWith(BASE_RESERVED_CELL_KEY_PREFIX);
}

export const FORMULA_ERROR_CODES = [
  '#SYNTAX!',
  '#REF!',
  '#CYCLE!',
  '#DIV/0!',
  '#TYPE!',
  '#ERROR!',
] as const;

export type FormulaErrorCode = (typeof FORMULA_ERROR_CODES)[number];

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

export type FormulaAstNode =
  | { kind: 'literal'; value: string | number | boolean | null }
  | { kind: 'prop'; propertyName: string }
  | { kind: 'unary'; operator: '-' | '+' | '!'; operand: FormulaAstNode }
  | {
      kind: 'binary';
      operator:
        | '+'
        | '-'
        | '*'
        | '/'
        | '%'
        | '=='
        | '!='
        | '<'
        | '<='
        | '>'
        | '>='
        | '&&'
        | '||';
      left: FormulaAstNode;
      right: FormulaAstNode;
    }
  | { kind: 'call'; callee: string; args: FormulaAstNode[] };

export interface FormulaValidationResult {
  valid: boolean;
  referencedPropertyNames: string[];
  error?: FormulaErrorValue;
  ast?: FormulaAstNode | null;
}

export interface FormulaRowEvalInput {
  id: string;
  cells: BaseCellsMap;
  creatorId: string | null;
  lastUpdatedById: string | null;
  createdAt: Date | string;
  updatedAt: Date | string;
}

export interface FormulaEvalContext {
  now?: Date;
  userNamesById?: ReadonlyMap<string, string>;
  pageTitlesById?: ReadonlyMap<string, string>;
  relationTitlesByRowId?: ReadonlyMap<string, string>;
}

/**
 * Clean-room GNU AGPL-3.0 formula parser, validator, and evaluator contract.
 * Provided via `OPEN_BASE_FORMULA_ENGINE` by `OpenBaseFormulaRealtimeModule`.
 */
export interface IOpenBaseFormulaEngine {
  parseAndValidate(
    expression: string,
    availableProperties?: readonly Pick<
      IBaseProperty,
      'id' | 'name' | 'type' | 'typeOptions'
    >[],
  ): FormulaValidationResult;

  evaluateRowFormulas(
    properties: readonly IBaseProperty[],
    row: FormulaRowEvalInput,
    context?: FormulaEvalContext,
  ): BaseComputedCellsMap;

  evaluateExpression(
    expression: string,
    properties: readonly IBaseProperty[],
    row: FormulaRowEvalInput,
    context?: FormulaEvalContext,
  ): FormulaEvaluatedValue;
}

export interface CoercePropertyCellsParams {
  previousProperty: Pick<IBaseProperty, 'id' | 'type' | 'typeOptions'>;
  nextType: BasePropertyType;
  nextTypeOptions: BasePropertyTypeOptions;
  rows: ReadonlyArray<{ id: string; cells: BaseCellsMap }>;
}

export interface CoercePropertyCellsResult {
  updatedTypeOptions: BasePropertyTypeOptions;
  rowPatches: Array<{ rowId: string; patch: BaseCellPatchValue }>;
}

/**
 * Safe cell coercion & single-cell validation service contract.
 * Provided via `OPEN_BASE_CELL_COERCER` by `OpenBaseFormulaRealtimeModule`.
 */
export interface IOpenBaseCellCoercer {
  normalizeAndValidateCellPatch(
    property: Pick<IBaseProperty, 'id' | 'name' | 'type' | 'typeOptions'>,
    rawValue: unknown,
  ): BaseCellPatchValue;

  coerceColumnCells(
    params: CoercePropertyCellsParams,
  ): CoercePropertyCellsResult;
}

// ============================================================================
// 3. Views, Filter AST, Sort Rules & Grouping
// ============================================================================

export const BASE_VIEW_TYPES = ['table', 'board'] as const;
export type BaseViewType = (typeof BASE_VIEW_TYPES)[number];

export const BASE_TEMPLATE_TYPES = ['table', 'kanban'] as const;
export type BaseTemplateType = (typeof BASE_TEMPLATE_TYPES)[number];

export const BASE_FILTER_CONJUNCTIONS = ['and', 'or'] as const;
export type BaseFilterConjunction = (typeof BASE_FILTER_CONJUNCTIONS)[number];

export const BASE_FILTER_OPERATORS = [
  'eq',
  'neq',
  'contains',
  'not_contains',
  'starts_with',
  'ends_with',
  'gt',
  'gte',
  'lt',
  'lte',
  'is_any_of',
  'is_none_of',
  'is_empty',
  'is_not_empty',
  'date_is_today',
  'date_is_past',
  'date_is_future',
  'date_within_past_days',
  'date_within_next_days',
] as const;

export type BaseFilterOperator = (typeof BASE_FILTER_OPERATORS)[number];

export interface BaseFilterCondition {
  id: string;
  propertyId: string;
  operator: BaseFilterOperator;
  value?: string | number | boolean | string[] | null;
}

export const BASE_SORT_DIRECTIONS = ['asc', 'desc'] as const;
export type BaseSortDirection = (typeof BASE_SORT_DIRECTIONS)[number];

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
// 4. Access Control & Realtime WebSocket Contracts
// ============================================================================

export interface BasePublicAccessInput {
  /** Accepts either `shares.id` (UUID) or `shares.key` (share URL key). */
  shareId?: string;
  /** Published public space slug (`/docs/:spaceSlug/...`). */
  spaceSlug?: string;
}

export interface ResolvedBaseAccess {
  page: Page;
  canView: boolean;
  canEdit: boolean;
  hasRestriction: boolean;
  isPublicAccess: boolean;
  share?: {
    id: string;
    key: string;
    pageId: string | null;
    includeSubPages: boolean;
  };
  publicSpaceId?: string;
}

/**
 * Dual authenticated + public-share/public-space base access resolver.
 * Provided via `OPEN_BASE_ACCESS_SERVICE` by `OpenBaseSchemaViewsModule`.
 */
export interface IOpenBaseAccessService {
  resolveBasePageOrThrow(
    pageIdOrSlugId: string,
    workspaceId: string,
  ): Promise<Page>;

  resolveReadAccess(
    pageIdOrSlugId: string,
    workspace: Workspace,
    user?: User | null,
    publicAccess?: BasePublicAccessInput,
  ): Promise<ResolvedBaseAccess>;

  requireEditAccess(
    pageIdOrSlugId: string,
    workspace: Workspace,
    user: User,
  ): Promise<{ page: Page; hasRestriction: boolean }>;
}

export type BaseInboundEventType =
  | 'base:subscribe'
  | 'base:unsubscribe'
  | 'base:presence'
  | 'base:presence:leave';

export interface BaseInboundWsMessage {
  event?: BaseInboundEventType;
  operation?: BaseInboundEventType;
  pageId: string;
  rowId?: string | null;
  propertyId?: string | null;
}

export type BaseOutboundEventType =
  | 'base:updated'
  | 'base:row:created'
  | 'base:row:updated'
  | 'base:rows:deleted'
  | 'base:row:reordered'
  | 'base:property:created'
  | 'base:property:updated'
  | 'base:property:deleted'
  | 'base:property:reordered'
  | 'base:view:created'
  | 'base:view:updated'
  | 'base:view:deleted'
  | 'base:schema:bumped'
  | 'base:presence'
  | 'base:presence:snapshot'
  | 'base:presence:leave'
  | 'base:access_revoked'
  | 'base:error';

export interface BaseRealtimeOutboundEvent<TPayload = Record<string, unknown>> {
  event: BaseOutboundEventType;
  operation: BaseOutboundEventType;
  pageId: string;
  actorId?: string | null;
  timestamp: string;
  baseSchemaVersion?: number;
  payload: TPayload;
}

/**
 * Exact 7-method contract required by `apps/server/src/ws/base-realtime.bridge.ts`.
 * Provided via `OPEN_BASE_WS_SERVICE` by `OpenBaseFormulaRealtimeModule`.
 */
export interface IOpenBaseWsService {
  setServer(server: Server): void;
  isBaseEvent(data: any): boolean;
  handleInbound(client: Socket, data: any): Promise<void>;
  handleDisconnect(client: Socket): Promise<void>;
  removeUsersFromSpaceBases(userIds: string[], spaceId: string): Promise<void>;
  removeSubscribersWithoutAccess(pageIds: string[]): Promise<void>;
  removeSpaceSubscribersWithoutAccess(spaceId: string): Promise<void>;
}

/**
 * Domain realtime broadcast publisher injected into `schema-views` & `rows-export`.
 * Provided via `OPEN_BASE_REALTIME_PUBLISHER` by `OpenBaseFormulaRealtimeModule`.
 */
export interface IOpenBaseRealtimePublisher {
  publishBaseEvent<TPayload = Record<string, unknown>>(
    event: Omit<
      BaseRealtimeOutboundEvent<TPayload>,
      'operation' | 'timestamp'
    > & {
      timestamp?: string;
    },
  ): void;
}

// ============================================================================
// 5. Endpoint DTO & Response Shapes (`/api/bases/*`)
// ============================================================================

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

/**
 * Lightweight indicator attached to `IBaseRow.bodyPage` when the row links to
 * an alive child `pages` record (`deleted_at IS NULL`, `parent_page_id = basePage.id`).
 */
export interface IBaseRowBodyPageIndicator {
  id: string;
  slugId: string;
  hasContent: boolean;
}

/**
 * Full summary & ProseMirror document payload for a row's linked rich-text body page.
 */
export interface IBaseRowBodyPageSummary {
  id: string;
  slugId: string;
  title: string | null;
  icon: string | null;
  spaceId: string;
  spaceSlug?: string;
  hasContent: boolean;
  content: Record<string, unknown> | null;
  /**
   * Indicates whether the standalone full-page route is reachable in the active
   * access context (`false` only on single-page public shares with `includeSubPages: false`).
   */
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

/** `POST /api/bases/create` */
export interface CreateBaseRequest {
  parentPageId?: string;
  spaceId?: string;
  title?: string;
  icon?: string;
  template?: BaseTemplateType;
}

export interface IBaseCreateResponse {
  /** Must expose top-level `id` so `insert-base-embed.ts` `res.data.id` succeeds. */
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

/** `POST /api/bases/convert` */
export interface ConvertPageToBaseRequest {
  pageId: string;
  template?: BaseTemplateType;
}

export type IBaseConvertResponse = IBaseCreateResponse;

/** `POST /api/bases/info` */
export interface GetBaseInfoRequest extends BasePublicAccessInput {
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

/** `POST /api/bases/properties/create` */
export interface CreateBasePropertyRequest {
  pageId: string;
  name?: string;
  type: BasePropertyType;
  typeOptions?: BasePropertyTypeOptions;
  afterPropertyId?: string | null;
  beforePropertyId?: string | null;
}

export interface IBasePropertyMutationResponse {
  property: IBaseProperty;
  baseSchemaVersion: number;
  coercedRowCount?: number;
}

/** `POST /api/bases/properties/update` */
export interface UpdateBasePropertyRequest {
  pageId: string;
  propertyId: string;
  name?: string;
  type?: BasePropertyType;
  typeOptions?: BasePropertyTypeOptions;
}

/** `POST /api/bases/properties/move` */
export interface MoveBasePropertyRequest {
  pageId: string;
  propertyId: string;
  afterPropertyId?: string | null;
  beforePropertyId?: string | null;
  viewId?: string;
}

export interface IBasePropertyMoveResponse {
  property: IBaseProperty;
  position: string;
}

/** `POST /api/bases/properties/delete` */
export interface DeleteBasePropertyRequest {
  pageId: string;
  propertyId: string;
}

export interface IBasePropertyDeleteResponse {
  deletedPropertyId: string;
  baseSchemaVersion: number;
}

/** `POST /api/bases/rows/query` */
export interface QueryBaseRowsRequest extends BasePublicAccessInput {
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

/** `POST /api/bases/rows/create` */
export interface CreateBaseRowRequest {
  pageId: string;
  cells?: BaseCellPatchMap;
  afterRowId?: string | null;
  beforeRowId?: string | null;
}

export interface IBaseRowMutationResponse {
  row: IBaseRow;
}

/** `POST /api/bases/rows/update-cells` */
export interface UpdateBaseRowCellsRequest {
  pageId: string;
  rowId: string;
  cells: BaseCellPatchMap;
}

/** `POST /api/bases/rows/move` */
export interface MoveBaseRowRequest {
  pageId: string;
  rowId: string;
  afterRowId?: string | null;
  beforeRowId?: string | null;
  groupPatch?: BaseCellPatchMap;
}

/** `POST /api/bases/rows/delete` */
export interface DeleteBaseRowsRequest {
  pageId: string;
  rowId?: string;
  rowIds?: string[];
}

export interface IBaseRowsDeleteResponse {
  deletedRowIds: string[];
  deletedCount: number;
}

/** `POST /api/bases/rows/ensure-page` */
export interface EnsureBaseRowPageRequest {
  pageId: string;
  rowId: string;
}

export interface IBaseRowEnsurePageResponse {
  page: IBaseRowBodyPageSummary;
  row: IBaseRow;
  created: boolean;
}

/** `POST /api/bases/rows/page-content` */
export interface GetBaseRowPageContentRequest extends BasePublicAccessInput {
  pageId: string;
  rowId: string;
}

export interface IBaseRowPageContentResponse {
  page: IBaseRowBodyPageSummary | null;
}

/** `POST /api/bases/rows/by-body-page` */
export interface GetBaseRowByBodyPageRequest extends BasePublicAccessInput {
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

/** `POST /api/bases/views/create` */
export interface CreateBaseViewRequest {
  pageId: string;
  name?: string;
  type?: BaseViewType;
  config?: BaseViewConfig;
  afterViewId?: string | null;
}

export interface IBaseViewMutationResponse {
  view: IBaseView;
}

/** `POST /api/bases/views/update` */
export interface UpdateBaseViewRequest {
  pageId: string;
  viewId: string;
  name?: string;
  type?: BaseViewType;
  config?: Partial<BaseViewConfig>;
  afterViewId?: string | null;
  beforeViewId?: string | null;
}

/** `POST /api/bases/views/delete` */
export interface DeleteBaseViewRequest {
  pageId: string;
  viewId: string;
}

export interface IBaseViewDeleteResponse {
  deletedViewId: string;
}

/** `POST /api/bases/export-csv` (`@SkipTransform()`, raw `text/csv; charset=utf-8`) */
export interface ExportBaseCsvRequest extends BasePublicAccessInput {
  pageId: string;
  viewId?: string;
  filters?: BaseFilterCondition[];
  filterConjunction?: BaseFilterConjunction;
  sorts?: BaseSortRule[];
  search?: string;
  visiblePropertyIds?: string[];
}
