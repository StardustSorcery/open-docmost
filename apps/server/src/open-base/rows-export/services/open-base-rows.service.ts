import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { EventEmitter2, OnEvent } from '@nestjs/event-emitter';
import { generateJitteredKeyBetween } from 'fractional-indexing-jittered';
import { PagePermissionRepo } from '@docmost/db/repos/page/page-permission.repo';
import { PageRepo } from '@docmost/db/repos/page/page.repo';
import type { Page, User, Workspace } from '@docmost/db/types/entity.types';
import type { KyselyTransaction } from '@docmost/db/types/kysely.types';
import { EventName } from '../../../common/events/event.contants';
import type { CreatePageDto } from '../../../core/page/dto/create-page.dto';
import { PageAccessService } from '../../../core/page/page-access/page-access.service';
import { PageService } from '../../../core/page/services/page.service';
import {
  BASE_COMPUTED_PROPERTY_TYPES,
  BASE_ROW_PAGE_ID_CELL_KEY,
  BaseCellPatchMap,
  BaseCellsMap,
  BaseComputedCellsMap,
  BaseFilterCondition,
  BaseFilterConjunction,
  BaseOptionColor,
  BasePublicAccessInput,
  BaseSelectOption,
  BaseSortRule,
  CreateBaseRowRequest,
  DeleteBaseRowsRequest,
  EnsureBaseRowPageRequest,
  FormulaErrorValue,
  FormulaEvalContext,
  FormulaEvaluatedValue,
  GetBaseRowByBodyPageRequest,
  GetBaseRowPageContentRequest,
  IBasePageMetadata,
  IBasePermissions,
  IBaseProperty,
  IBaseRelationRowSummary,
  IBaseRow,
  IBaseRowBodyPageIndicator,
  IBaseRowBodyPageSummary,
  IBaseRowByBodyPageResponse,
  IBaseRowEnsurePageResponse,
  IBaseRowGroupSummary,
  IBaseRowMutationResponse,
  IBaseRowPageContentResponse,
  IBaseRowsDeleteResponse,
  IBaseRowsQueryResponse,
  IBaseUserSummary,
  IBaseView,
  IOpenBaseAccessService,
  IOpenBaseCellCoercer,
  IOpenBaseFormulaEngine,
  IOpenBaseRealtimePublisher,
  isReservedBaseCellKey,
  MoveBaseRowRequest,
  OPEN_BASE_ACCESS_SERVICE,
  OPEN_BASE_CELL_COERCER,
  OPEN_BASE_FORMULA_ENGINE,
  OPEN_BASE_REALTIME_PUBLISHER,
  QueryBaseRowsRequest,
  RelationPropertyOptions,
  ResolvedBaseAccess,
  SelectPropertyOptions,
  StatusPropertyOptions,
  UpdateBaseRowCellsRequest,
} from '../../open-base.interfaces';
import { BaseRowRecord, OpenBaseRowsRepo } from '../repos/open-base-rows.repo';

const MAX_BATCH_DELETE_IDS = 500;
const DEFAULT_QUERY_LIMIT = 100;
const MAX_QUERY_LIMIT = 1000;
const DAY_MS = 86_400_000;
const DATE_ONLY_REGEX = /^\d{4}-\d{2}-\d{2}$/;
const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isFormulaError(val: unknown): val is FormulaErrorValue {
  return (
    typeof val === 'object' &&
    val !== null &&
    (val as FormulaErrorValue).__formulaError === true
  );
}

function isUuid(value: unknown): value is string {
  return typeof value === 'string' && UUID_REGEX.test(value);
}

/**
 * Deterministic predicate checking whether a linked row body page contains
 * non-empty plain text or meaningful ProseMirror block content (`spec-open-base.md` §2.2.3).
 */
export function computeBodyPageHasContent(
  textContent: string | null | undefined,
  content: unknown,
): boolean {
  if (typeof textContent === 'string' && textContent.trim().length > 0) {
    return true;
  }
  if (!content || typeof content !== 'object' || Array.isArray(content)) {
    return false;
  }
  const topContent = (content as Record<string, unknown>).content;
  if (!Array.isArray(topContent) || topContent.length === 0) {
    return false;
  }
  if (topContent.length > 1) {
    return true;
  }
  const firstBlock = topContent[0];
  if (
    !firstBlock ||
    typeof firstBlock !== 'object' ||
    Array.isArray(firstBlock)
  ) {
    return false;
  }
  const blockRec = firstBlock as Record<string, unknown>;
  const blockType =
    typeof blockRec.type === 'string' ? blockRec.type : 'paragraph';
  if (blockType !== 'paragraph' && blockType !== 'heading') {
    return true;
  }
  const innerContent = blockRec.content;
  if (!Array.isArray(innerContent) || innerContent.length === 0) {
    return false;
  }
  return innerContent.some((child) => {
    if (!child || typeof child !== 'object') {
      return false;
    }
    const childRec = child as Record<string, unknown>;
    if (childRec.type === 'text') {
      return (
        typeof childRec.text === 'string' && childRec.text.trim().length > 0
      );
    }
    if (childRec.type === 'hardBreak') {
      return false;
    }
    return typeof childRec.type === 'string';
  });
}

function toIsoString(val: Date | string): string {
  return val instanceof Date ? val.toISOString() : String(val);
}

function toUtcDateKey(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

function parseTimestamp(
  raw: unknown,
): { ms: number; dateOnly: boolean } | null {
  if (raw instanceof Date) {
    const ms = raw.getTime();
    return Number.isFinite(ms) ? { ms, dateOnly: false } : null;
  }
  if (typeof raw !== 'string') {
    return null;
  }
  const trimmed = raw.trim();
  if (!trimmed) {
    return null;
  }
  const dateOnly = DATE_ONLY_REGEX.test(trimmed);
  const ms = Date.parse(dateOnly ? `${trimmed}T00:00:00.000Z` : trimmed);
  if (!Number.isFinite(ms)) {
    return null;
  }
  return { ms, dateOnly };
}

function compareAscii(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function parseFiniteFilterNumber(val: unknown): number | null {
  if (typeof val === 'number') {
    return Number.isFinite(val) ? val : null;
  }
  if (typeof val === 'string') {
    const trimmed = val.trim();
    if (trimmed.length === 0) {
      return null;
    }
    const parsed = Number(trimmed);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function toStringArray(val: unknown): string[] {
  if (!Array.isArray(val)) {
    return [];
  }
  return val.filter((item): item is string => typeof item === 'string');
}

function arraysEqual(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

function getChoiceOptions(prop: IBaseProperty): BaseSelectOption[] {
  const opts = prop.typeOptions as
    | SelectPropertyOptions
    | StatusPropertyOptions
    | null
    | undefined;
  return Array.isArray(opts?.options) ? opts.options : [];
}

export interface ResolvedEntityContext {
  usersById: Map<string, IBaseUserSummary>;
  userNamesById: Map<string, string>;
  pageTitlesById: Map<string, string>;
  relationTitles: Record<string, IBaseRelationRowSummary>;
  relationTitlesByRowId: Map<string, string>;
}

export interface ResolvedRowsForExport {
  page: Page;
  properties: IBaseProperty[];
  view: IBaseView | null;
  rows: IBaseRow[];
  usersById: Map<string, IBaseUserSummary>;
  pageTitlesById: Map<string, string>;
  relationTitles: Record<string, IBaseRelationRowSummary>;
}

interface EvaluatedCandidateRow {
  record: BaseRowRecord;
  computedCells: BaseComputedCellsMap;
}

interface PendingSideEffectEvent {
  pageId: string;
  actorId: string | null;
  row: BaseRowRecord;
  patches: BaseCellPatchMap;
}

@Injectable()
export class OpenBaseRowsService {
  private readonly logger = new Logger(OpenBaseRowsService.name);

  constructor(
    private readonly repo: OpenBaseRowsRepo,
    @Inject(OPEN_BASE_ACCESS_SERVICE)
    private readonly accessService: IOpenBaseAccessService,
    @Inject(OPEN_BASE_FORMULA_ENGINE)
    private readonly formulaEngine: IOpenBaseFormulaEngine,
    @Inject(OPEN_BASE_CELL_COERCER)
    private readonly cellCoercer: IOpenBaseCellCoercer,
    @Inject(OPEN_BASE_REALTIME_PUBLISHER)
    private readonly realtimePublisher: IOpenBaseRealtimePublisher,
    @Optional() private readonly pageService?: PageService,
    @Optional() private readonly pageRepo?: PageRepo,
    @Optional() private readonly pageAccessService?: PageAccessService,
    @Optional() private readonly pagePermissionRepo?: PagePermissionRepo,
    @Optional() private readonly eventEmitter?: EventEmitter2,
  ) {}

  async queryRows(
    dto: QueryBaseRowsRequest,
    workspace: Workspace,
    user?: User | null,
  ): Promise<IBaseRowsQueryResponse> {
    const publicAccess: BasePublicAccessInput = {
      shareId: dto.shareId,
      spaceSlug: dto.spaceSlug,
    };
    const access = await this.accessService.resolveReadAccess(
      dto.pageId,
      workspace,
      user,
      publicAccess,
    );
    const page = access.page;

    const [properties, view] = await Promise.all([
      this.repo.findAlivePropertiesByPageId(page.id),
      dto.viewId
        ? this.repo.findViewById(page.id, dto.viewId)
        : Promise.resolve(null),
    ]);
    const propertiesById = new Map(properties.map((p) => [p.id, p]));

    const effectiveFilters =
      dto.filters !== undefined ? dto.filters : (view?.config?.filters ?? []);
    const effectiveConjunction: BaseFilterConjunction =
      dto.filterConjunction !== undefined
        ? dto.filterConjunction
        : (view?.config?.filterConjunction ?? 'and');
    const effectiveSorts =
      dto.sorts !== undefined ? dto.sorts : (view?.config?.sorts ?? []);
    const effectiveGroupById =
      dto.groupByPropertyId !== undefined
        ? dto.groupByPropertyId
        : (view?.config?.groupByPropertyId ?? null);
    const groupProp = effectiveGroupById
      ? (propertiesById.get(effectiveGroupById) ?? null)
      : null;

    const limit = Math.min(
      MAX_QUERY_LIMIT,
      Math.max(1, Math.trunc(dto.limit ?? DEFAULT_QUERY_LIMIT)),
    );
    const offset = Math.max(0, Math.trunc(dto.offset ?? 0));
    const searchTerm = dto.search?.trim() ?? '';

    // Fast SQL pushdown path when no formula/label/relative-date/search/group evaluation is required
    if (
      !searchTerm &&
      !groupProp &&
      this.canExecutePureSqlPushdown(
        effectiveFilters,
        effectiveSorts,
        propertiesById,
      )
    ) {
      const sqlResult = await this.repo.queryRowsWithSqlPushdown({
        pageId: page.id,
        rowId: dto.rowId,
        propertiesById,
        filters: effectiveFilters,
        filterConjunction: effectiveConjunction,
        sorts: effectiveSorts,
        limit,
        offset,
      });

      if (sqlResult) {
        const { records: reconciledSqlRows, indicatorsByRowId } =
          await this.resolveBodyPagesAndReconcileRows({
            workspace,
            basePage: page,
            user,
            isPublicAccess: access.isPublicAccess,
            baseHasRestriction: access.hasRestriction,
            properties,
            records: sqlResult.rows,
            reconcileTitles: true,
          });
        const entityCtx = await this.resolveEntityContextForRows(
          workspace,
          user,
          publicAccess,
          properties,
          reconciledSqlRows,
        );
        const evalCtx = this.buildFormulaEvalContext(entityCtx);
        const hydratedRows = reconciledSqlRows.map((rec) =>
          this.hydrateRow(
            rec,
            properties,
            entityCtx,
            evalCtx,
            indicatorsByRowId.get(rec.id) ?? null,
          ),
        );
        const hasMore = offset + hydratedRows.length < sqlResult.totalCount;
        return {
          rows: hydratedRows,
          totalCount: sqlResult.totalCount,
          limit,
          offset,
          hasMore,
          nextOffset: hasMore ? offset + hydratedRows.length : null,
          ...(Object.keys(entityCtx.relationTitles).length > 0
            ? { relationTitles: entityCtx.relationTitles }
            : {}),
        };
      }
    }

    const rawRecords = await this.repo.findAllAliveRowsForPage(page.id, {
      rowId: dto.rowId,
    });
    const { records: allRecords, indicatorsByRowId } =
      await this.resolveBodyPagesAndReconcileRows({
        workspace,
        basePage: page,
        user,
        isPublicAccess: access.isPublicAccess,
        baseHasRestriction: access.hasRestriction,
        properties,
        records: rawRecords,
        reconcileTitles: true,
      });
    const entityCtx = await this.resolveEntityContextForRows(
      workspace,
      user,
      publicAccess,
      properties,
      allRecords,
    );
    const evalCtx = this.buildFormulaEvalContext(entityCtx);

    const evaluated: EvaluatedCandidateRow[] = allRecords.map((record) => ({
      record,
      computedCells: this.evaluateRowFormulasSafe(properties, record, evalCtx),
    }));

    const filtered = this.filterAndSearchRows(
      evaluated,
      properties,
      propertiesById,
      effectiveFilters,
      effectiveConjunction,
      searchTerm,
      entityCtx,
    );

    const groups = groupProp
      ? this.computeGroupSummaries(filtered, groupProp, entityCtx)
      : undefined;

    const sorted = this.sortEvaluatedRows(
      filtered,
      effectiveSorts,
      propertiesById,
      entityCtx,
    );

    const totalCount = sorted.length;
    const pagedSlice = sorted.slice(offset, offset + limit);
    const rows = pagedSlice.map(({ record, computedCells }) =>
      this.buildBaseRowResponse(
        record,
        computedCells,
        entityCtx,
        indicatorsByRowId.get(record.id) ?? null,
      ),
    );

    const pageRelationTitles = this.pickRelationTitlesForRows(
      properties,
      rows,
      entityCtx.relationTitles,
    );
    const hasMore = offset + rows.length < totalCount;

    return {
      rows,
      totalCount,
      limit,
      offset,
      hasMore,
      nextOffset: hasMore ? offset + rows.length : null,
      ...(groups !== undefined ? { groups } : {}),
      ...(Object.keys(pageRelationTitles).length > 0
        ? { relationTitles: pageRelationTitles }
        : {}),
    };
  }

  async queryAllMatchingRowsForExport(
    params: {
      pageId: string;
      viewId?: string;
      filters?: BaseFilterCondition[];
      filterConjunction?: BaseFilterConjunction;
      sorts?: BaseSortRule[];
      search?: string;
      shareId?: string;
      spaceSlug?: string;
    },
    workspace: Workspace,
    user?: User | null,
  ): Promise<ResolvedRowsForExport> {
    const publicAccess: BasePublicAccessInput = {
      shareId: params.shareId,
      spaceSlug: params.spaceSlug,
    };
    const access = await this.accessService.resolveReadAccess(
      params.pageId,
      workspace,
      user,
      publicAccess,
    );
    const page = access.page;

    const [properties, view, rawRecords] = await Promise.all([
      this.repo.findAlivePropertiesByPageId(page.id),
      params.viewId
        ? this.repo.findViewById(page.id, params.viewId)
        : Promise.resolve(null),
      this.repo.findAllAliveRowsForPage(page.id),
    ]);
    const { records: allRecords, indicatorsByRowId } =
      await this.resolveBodyPagesAndReconcileRows({
        workspace,
        basePage: page,
        user,
        isPublicAccess: access.isPublicAccess,
        baseHasRestriction: access.hasRestriction,
        properties,
        records: rawRecords,
        reconcileTitles: true,
      });
    const propertiesById = new Map(properties.map((p) => [p.id, p]));

    const effectiveFilters =
      params.filters !== undefined
        ? params.filters
        : (view?.config?.filters ?? []);
    const effectiveConjunction: BaseFilterConjunction =
      params.filterConjunction !== undefined
        ? params.filterConjunction
        : (view?.config?.filterConjunction ?? 'and');
    const effectiveSorts =
      params.sorts !== undefined ? params.sorts : (view?.config?.sorts ?? []);
    const searchTerm = params.search?.trim() ?? '';

    const entityCtx = await this.resolveEntityContextForRows(
      workspace,
      user,
      publicAccess,
      properties,
      allRecords,
    );
    const evalCtx = this.buildFormulaEvalContext(entityCtx);

    const evaluated: EvaluatedCandidateRow[] = allRecords.map((record) => ({
      record,
      computedCells: this.evaluateRowFormulasSafe(properties, record, evalCtx),
    }));

    const filtered = this.filterAndSearchRows(
      evaluated,
      properties,
      propertiesById,
      effectiveFilters,
      effectiveConjunction,
      searchTerm,
      entityCtx,
    );

    const sorted = this.sortEvaluatedRows(
      filtered,
      effectiveSorts,
      propertiesById,
      entityCtx,
    );

    const rows = sorted.map(({ record, computedCells }) =>
      this.buildBaseRowResponse(
        record,
        computedCells,
        entityCtx,
        indicatorsByRowId.get(record.id) ?? null,
      ),
    );

    return {
      page,
      properties,
      view,
      rows,
      usersById: entityCtx.usersById,
      pageTitlesById: entityCtx.pageTitlesById,
      relationTitles: entityCtx.relationTitles,
    };
  }

  async createRow(
    dto: CreateBaseRowRequest,
    workspace: Workspace,
    user: User,
  ): Promise<IBaseRowMutationResponse> {
    const { page } = await this.accessService.requireEditAccess(
      dto.pageId,
      workspace,
      user,
    );

    const properties = await this.repo.findAlivePropertiesByPageId(page.id);
    const propertiesById = new Map(properties.map((p) => [p.id, p]));

    const normalizedPatches = dto.cells
      ? this.validateAndNormalizeCellPatches(propertiesById, dto.cells)
      : {};

    const initialCells: BaseCellsMap = {};
    for (const [propId, patchVal] of Object.entries(normalizedPatches)) {
      if (patchVal !== null) {
        initialCells[propId] = patchVal;
      }
    }

    const sideEffects: PendingSideEffectEvent[] = [];

    const createdRecord = await this.repo.runInTransaction(async (trx) => {
      const { lowerPosition, upperPosition } =
        await this.repo.findNeighborPositions(
          page.id,
          {
            afterRowId: dto.afterRowId,
            beforeRowId: dto.beforeRowId,
          },
          trx,
        );
      const position = this.computeFractionalPosition(
        lowerPosition,
        upperPosition,
      );

      const inserted = await this.repo.insertRow(
        {
          pageId: page.id,
          workspaceId: workspace.id,
          cells: initialCells,
          position,
          creatorId: user.id,
          lastUpdatedById: user.id,
        },
        trx,
      );

      await this.syncBidirectionalRelationsInTx({
        workspaceId: workspace.id,
        sourcePageId: page.id,
        sourceRowId: inserted.id,
        properties,
        patchedMap: normalizedPatches,
        previousCells: {},
        nextCells: inserted.cells,
        actorUserId: user.id,
        sideEffects,
        trx,
      });

      return inserted;
    });

    const entityCtx = await this.resolveEntityContextForRows(
      workspace,
      user,
      undefined,
      properties,
      [createdRecord],
    );
    const evalCtx = this.buildFormulaEvalContext(entityCtx);
    const row = this.hydrateRow(
      createdRecord,
      properties,
      entityCtx,
      evalCtx,
      null,
    );

    this.realtimePublisher.publishBaseEvent({
      event: 'base:row:created',
      pageId: page.id,
      actorId: user.id,
      baseSchemaVersion: page.baseSchemaVersion,
      payload: { row },
    });
    await this.publishSideEffects(workspace, user, sideEffects);

    return { row };
  }

  async updateCells(
    dto: UpdateBaseRowCellsRequest,
    workspace: Workspace,
    user: User,
  ): Promise<IBaseRowMutationResponse> {
    const { page, hasRestriction } = await this.accessService.requireEditAccess(
      dto.pageId,
      workspace,
      user,
    );

    const properties = await this.repo.findAlivePropertiesByPageId(page.id);
    const propertiesById = new Map(properties.map((p) => [p.id, p]));
    const normalizedPatches = this.validateAndNormalizeCellPatches(
      propertiesById,
      dto.cells,
    );
    const primaryProp = properties.find((p) => p.isPrimary) ?? null;

    const sideEffects: PendingSideEffectEvent[] = [];
    let syncedBodyPageId: string | null = null;

    const updatedRecord = await this.repo.runInTransaction(async (trx) => {
      const existing = await this.repo.findAliveRowById(
        page.id,
        dto.rowId,
        trx,
      );
      if (!existing) {
        throw new NotFoundException('Row not found');
      }
      const previousCells: BaseCellsMap = { ...existing.cells };

      const patched =
        Object.keys(normalizedPatches).length > 0
          ? await this.repo.patchRowCellsAtomically(
              {
                pageId: page.id,
                rowId: existing.id,
                patches: normalizedPatches,
                userId: user.id,
              },
              trx,
            )
          : existing;

      if (!patched) {
        throw new NotFoundException('Row not found');
      }

      await this.syncBidirectionalRelationsInTx({
        workspaceId: workspace.id,
        sourcePageId: page.id,
        sourceRowId: patched.id,
        properties,
        patchedMap: normalizedPatches,
        previousCells,
        nextCells: patched.cells,
        actorUserId: user.id,
        sideEffects,
        trx,
      });

      syncedBodyPageId = await this.syncLinkedBodyPageTitleInTx({
        workspaceId: workspace.id,
        basePageId: page.id,
        primaryProp,
        patchedMap: normalizedPatches,
        updatedRow: patched,
        userId: user.id,
        trx,
      });

      return patched;
    });

    if (syncedBodyPageId) {
      this.eventEmitter?.emit(EventName.PAGE_UPDATED, {
        pageIds: [syncedBodyPageId],
        workspaceId: workspace.id,
        _syncedFromBaseRowId: updatedRecord.id,
      });
    }

    const [{ indicatorsByRowId }, entityCtx] = await Promise.all([
      this.resolveBodyPagesAndReconcileRows({
        workspace,
        basePage: page,
        user,
        isPublicAccess: false,
        baseHasRestriction: hasRestriction,
        properties,
        records: [updatedRecord],
        reconcileTitles: false,
      }),
      this.resolveEntityContextForRows(workspace, user, undefined, properties, [
        updatedRecord,
      ]),
    ]);
    const evalCtx = this.buildFormulaEvalContext(entityCtx);
    const row = this.hydrateRow(
      updatedRecord,
      properties,
      entityCtx,
      evalCtx,
      indicatorsByRowId.get(updatedRecord.id) ?? null,
    );

    this.realtimePublisher.publishBaseEvent({
      event: 'base:row:updated',
      pageId: page.id,
      actorId: user.id,
      baseSchemaVersion: page.baseSchemaVersion,
      payload: {
        row,
        rowId: row.id,
        cellsPatch: normalizedPatches,
      },
    });
    await this.publishSideEffects(workspace, user, sideEffects);

    return { row };
  }

  async moveRow(
    dto: MoveBaseRowRequest,
    workspace: Workspace,
    user: User,
  ): Promise<IBaseRowMutationResponse> {
    if (
      (dto.afterRowId && dto.afterRowId === dto.rowId) ||
      (dto.beforeRowId && dto.beforeRowId === dto.rowId)
    ) {
      throw new BadRequestException('Cannot move a row relative to itself');
    }

    const { page, hasRestriction } = await this.accessService.requireEditAccess(
      dto.pageId,
      workspace,
      user,
    );

    const properties = await this.repo.findAlivePropertiesByPageId(page.id);
    const propertiesById = new Map(properties.map((p) => [p.id, p]));
    const normalizedGroupPatch = dto.groupPatch
      ? this.validateAndNormalizeCellPatches(propertiesById, dto.groupPatch)
      : undefined;
    const primaryProp = properties.find((p) => p.isPrimary) ?? null;

    const sideEffects: PendingSideEffectEvent[] = [];
    let syncedBodyPageId: string | null = null;

    const movedRecord = await this.repo.runInTransaction(async (trx) => {
      const existing = await this.repo.findAliveRowById(
        page.id,
        dto.rowId,
        trx,
      );
      if (!existing) {
        throw new NotFoundException('Row not found');
      }
      const previousCells: BaseCellsMap = { ...existing.cells };

      const shouldRecomputePosition =
        dto.afterRowId !== undefined || dto.beforeRowId !== undefined;

      let nextPosition = existing.position;
      if (shouldRecomputePosition) {
        const { lowerPosition, upperPosition } =
          await this.repo.findNeighborPositions(
            page.id,
            {
              afterRowId: dto.afterRowId,
              beforeRowId: dto.beforeRowId,
              excludeRowId: existing.id,
            },
            trx,
          );
        nextPosition = this.computeFractionalPosition(
          lowerPosition,
          upperPosition,
        );
      }

      const updated = await this.repo.updateRowPositionAndPatch(
        {
          pageId: page.id,
          rowId: existing.id,
          position: nextPosition,
          patches: normalizedGroupPatch,
          userId: user.id,
        },
        trx,
      );

      if (!updated) {
        throw new NotFoundException('Row not found');
      }

      if (
        normalizedGroupPatch &&
        Object.keys(normalizedGroupPatch).length > 0
      ) {
        await this.syncBidirectionalRelationsInTx({
          workspaceId: workspace.id,
          sourcePageId: page.id,
          sourceRowId: updated.id,
          properties,
          patchedMap: normalizedGroupPatch,
          previousCells,
          nextCells: updated.cells,
          actorUserId: user.id,
          sideEffects,
          trx,
        });

        syncedBodyPageId = await this.syncLinkedBodyPageTitleInTx({
          workspaceId: workspace.id,
          basePageId: page.id,
          primaryProp,
          patchedMap: normalizedGroupPatch,
          updatedRow: updated,
          userId: user.id,
          trx,
        });
      }

      return updated;
    });

    if (syncedBodyPageId) {
      this.eventEmitter?.emit(EventName.PAGE_UPDATED, {
        pageIds: [syncedBodyPageId],
        workspaceId: workspace.id,
        _syncedFromBaseRowId: movedRecord.id,
      });
    }

    const [{ indicatorsByRowId }, entityCtx] = await Promise.all([
      this.resolveBodyPagesAndReconcileRows({
        workspace,
        basePage: page,
        user,
        isPublicAccess: false,
        baseHasRestriction: hasRestriction,
        properties,
        records: [movedRecord],
        reconcileTitles: false,
      }),
      this.resolveEntityContextForRows(workspace, user, undefined, properties, [
        movedRecord,
      ]),
    ]);
    const evalCtx = this.buildFormulaEvalContext(entityCtx);
    const row = this.hydrateRow(
      movedRecord,
      properties,
      entityCtx,
      evalCtx,
      indicatorsByRowId.get(movedRecord.id) ?? null,
    );

    this.realtimePublisher.publishBaseEvent({
      event: 'base:row:reordered',
      pageId: page.id,
      actorId: user.id,
      baseSchemaVersion: page.baseSchemaVersion,
      payload: {
        row,
        rowId: row.id,
        position: row.position,
        ...(normalizedGroupPatch ? { cellsPatch: normalizedGroupPatch } : {}),
      },
    });
    await this.publishSideEffects(workspace, user, sideEffects);

    return { row };
  }

  async deleteRows(
    dto: DeleteBaseRowsRequest,
    workspace: Workspace,
    user: User,
  ): Promise<IBaseRowsDeleteResponse> {
    const rawIds = dto.rowIds ?? (dto.rowId ? [dto.rowId] : []);
    const targetIds = Array.from(
      new Set(
        rawIds
          .filter((id): id is string => typeof id === 'string')
          .map((id) => id.trim())
          .filter((id) => id.length > 0),
      ),
    );

    if (targetIds.length === 0) {
      throw new BadRequestException('At least one rowId must be provided');
    }
    if (targetIds.length > MAX_BATCH_DELETE_IDS) {
      throw new BadRequestException(
        `Cannot delete more than ${MAX_BATCH_DELETE_IDS} rows in a single request`,
      );
    }

    const { page } = await this.accessService.requireEditAccess(
      dto.pageId,
      workspace,
      user,
    );

    const properties = await this.repo.findAlivePropertiesByPageId(page.id);
    const sideEffects: PendingSideEffectEvent[] = [];

    const { deletedRowIds, verifiedBodyPageIds } =
      await this.repo.runInTransaction(async (trx) => {
        const aliveRowsToDelete = await this.repo.findAliveRowsByIds(
          page.id,
          targetIds,
          trx,
        );
        if (aliveRowsToDelete.length === 0) {
          return {
            deletedRowIds: [] as string[],
            verifiedBodyPageIds: [] as string[],
          };
        }

        const deletedIds = await this.repo.softDeleteRows(
          {
            pageId: page.id,
            rowIds: aliveRowsToDelete.map((r) => r.id),
            userId: user.id,
          },
          trx,
        );

        const deletedIdSet = new Set(deletedIds);
        let childBodyPageIds: string[] = [];

        if (deletedIds.length > 0) {
          await this.cleanupReciprocalRelationsOnDeleteInTx({
            workspaceId: workspace.id,
            sourcePageId: page.id,
            properties,
            deletedRows: aliveRowsToDelete,
            deletedIdSet,
            actorUserId: user.id,
            sideEffects,
            trx,
          });

          const candidateBodyIds = Array.from(
            new Set(
              aliveRowsToDelete
                .filter((r) => deletedIdSet.has(r.id))
                .map((r) => r.cells[BASE_ROW_PAGE_ID_CELL_KEY])
                .filter(isUuid),
            ),
          );

          if (
            candidateBodyIds.length > 0 &&
            typeof this.repo.findVerifiedAliveChildBodyPageIds === 'function'
          ) {
            childBodyPageIds =
              await this.repo.findVerifiedAliveChildBodyPageIds(
                {
                  workspaceId: workspace.id,
                  basePageId: page.id,
                  pageIds: candidateBodyIds,
                },
                trx,
              );
          }
        }

        return {
          deletedRowIds: deletedIds,
          verifiedBodyPageIds: childBodyPageIds,
        };
      });

    if (verifiedBodyPageIds.length > 0 && this.pageRepo) {
      for (const bodyPageId of verifiedBodyPageIds) {
        await this.pageRepo.removePage(bodyPageId, user.id, workspace.id);
      }
    }

    if (deletedRowIds.length > 0) {
      this.realtimePublisher.publishBaseEvent({
        event: 'base:rows:deleted',
        pageId: page.id,
        actorId: user.id,
        baseSchemaVersion: page.baseSchemaVersion,
        payload: {
          deletedRowIds,
          deletedCount: deletedRowIds.length,
        },
      });
      await this.publishSideEffects(workspace, user, sideEffects);
    }

    return {
      deletedRowIds,
      deletedCount: deletedRowIds.length,
    };
  }

  async ensureRowPage(
    dto: EnsureBaseRowPageRequest,
    workspace: Workspace,
    user: User,
  ): Promise<IBaseRowEnsurePageResponse> {
    if (!this.pageService) {
      throw new BadRequestException('PageService is not available');
    }

    const { page: basePage } = await this.accessService.requireEditAccess(
      dto.pageId,
      workspace,
      user,
    );

    const [properties, spaceSlug] = await Promise.all([
      this.repo.findAlivePropertiesByPageId(basePage.id),
      typeof this.repo.findSpaceSlugById === 'function'
        ? this.repo.findSpaceSlugById(basePage.spaceId, workspace.id)
        : Promise.resolve(null),
    ]);
    const primaryProp = properties.find((p) => p.isPrimary) ?? null;

    const { bodyPageSummary, rowRecord, created } =
      await this.repo.runInTransaction(async (trx) => {
        const lockedRow = await this.repo.findAliveRowByIdForUpdate(
          basePage.id,
          dto.rowId,
          trx,
        );
        if (!lockedRow) {
          throw new NotFoundException('Row not found');
        }

        const existingPageId = lockedRow.cells[BASE_ROW_PAGE_ID_CELL_KEY];
        if (isUuid(existingPageId)) {
          const existingBodyPage = await this.repo.findAliveBodyPageById(
            {
              workspaceId: workspace.id,
              basePageId: basePage.id,
              bodyPageId: existingPageId,
            },
            trx,
          );
          if (existingBodyPage) {
            const hasContent = computeBodyPageHasContent(
              existingBodyPage.textContent,
              existingBodyPage.content,
            );
            const resolvedSlug = existingBodyPage.spaceSlug ?? spaceSlug;
            const summary: IBaseRowBodyPageSummary = {
              id: existingBodyPage.id,
              slugId: existingBodyPage.slugId,
              title: existingBodyPage.title ?? null,
              icon: existingBodyPage.icon ?? null,
              spaceId: existingBodyPage.spaceId,
              ...(resolvedSlug ? { spaceSlug: resolvedSlug } : {}),
              hasContent,
              content: existingBodyPage.content ?? null,
              canOpenFullPage: true,
            };
            const reconciled =
              primaryProp &&
              new Date(existingBodyPage.updatedAt).getTime() >
                new Date(lockedRow.updatedAt).getTime()
                ? this.reconcileRowRecordPrimaryTitleInMemory(
                    lockedRow,
                    primaryProp.id,
                    existingBodyPage.title,
                  )
                : lockedRow;
            return {
              bodyPageSummary: summary,
              rowRecord: reconciled,
              created: false,
            };
          }
        }

        const rawTitle = primaryProp ? lockedRow.cells[primaryProp.id] : null;
        const initialTitle = typeof rawTitle === 'string' ? rawTitle : '';

        const createdPage = await this.pageService!.create(
          user.id,
          workspace.id,
          {
            spaceId: basePage.spaceId,
            parentPageId: basePage.id,
            title: initialTitle,
          } as CreatePageDto,
          trx,
          false,
        );

        const patchedRow = await this.repo.patchRowCellsAtomically(
          {
            pageId: basePage.id,
            rowId: lockedRow.id,
            patches: { [BASE_ROW_PAGE_ID_CELL_KEY]: createdPage.id },
            userId: user.id,
          },
          trx,
        );
        if (!patchedRow) {
          throw new NotFoundException('Row not found');
        }

        const createdContent =
          (
            createdPage as unknown as {
              content?: Record<string, unknown> | null;
            }
          ).content ?? null;
        const createdTextContent =
          (createdPage as unknown as { textContent?: string | null })
            .textContent ?? null;
        const hasContent = computeBodyPageHasContent(
          createdTextContent,
          createdContent,
        );

        const summary: IBaseRowBodyPageSummary = {
          id: createdPage.id,
          slugId: createdPage.slugId,
          title: createdPage.title ?? initialTitle,
          icon: createdPage.icon ?? null,
          spaceId: createdPage.spaceId,
          ...(spaceSlug ? { spaceSlug } : {}),
          hasContent,
          content: createdContent,
          canOpenFullPage: true,
        };

        return {
          bodyPageSummary: summary,
          rowRecord: patchedRow,
          created: true,
        };
      });

    const entityCtx = await this.resolveEntityContextForRows(
      workspace,
      user,
      undefined,
      properties,
      [rowRecord],
    );
    const evalCtx = this.buildFormulaEvalContext(entityCtx);
    const bodyIndicator: IBaseRowBodyPageIndicator = {
      id: bodyPageSummary.id,
      slugId: bodyPageSummary.slugId,
      hasContent: bodyPageSummary.hasContent,
    };
    const row = this.hydrateRow(
      rowRecord,
      properties,
      entityCtx,
      evalCtx,
      bodyIndicator,
    );

    if (created) {
      this.realtimePublisher.publishBaseEvent({
        event: 'base:row:updated',
        pageId: basePage.id,
        actorId: user.id,
        baseSchemaVersion: basePage.baseSchemaVersion,
        payload: {
          row,
          rowId: row.id,
          cellsPatch: { [BASE_ROW_PAGE_ID_CELL_KEY]: bodyPageSummary.id },
        },
      });
    }

    return {
      page: bodyPageSummary,
      row,
      created,
    };
  }

  async getRowPageContent(
    dto: GetBaseRowPageContentRequest,
    workspace: Workspace,
    user?: User | null,
  ): Promise<IBaseRowPageContentResponse> {
    const publicAccess: BasePublicAccessInput = {
      shareId: dto.shareId,
      spaceSlug: dto.spaceSlug,
    };
    const access = await this.accessService.resolveReadAccess(
      dto.pageId,
      workspace,
      user,
      publicAccess,
    );
    const basePage = access.page;

    const row = await this.repo.findAliveRowById(basePage.id, dto.rowId);
    if (!row) {
      throw new NotFoundException('Row not found');
    }

    const linkedPageId = row.cells[BASE_ROW_PAGE_ID_CELL_KEY];
    if (!isUuid(linkedPageId)) {
      return { page: null };
    }

    const bodyPage = await this.repo.findAliveBodyPageById({
      workspaceId: workspace.id,
      basePageId: basePage.id,
      bodyPageId: linkedPageId,
    });
    if (!bodyPage) {
      return { page: null };
    }

    if (access.isPublicAccess) {
      if (bodyPage.hasDirectRestriction) {
        return { page: null };
      }
    } else {
      if (!user) {
        return { page: null };
      }
      if (
        (bodyPage.hasDirectRestriction || access.hasRestriction) &&
        this.pageAccessService
      ) {
        try {
          await this.pageAccessService.validateCanView(
            bodyPage as unknown as Page,
            user,
          );
        } catch (err) {
          if (err instanceof ForbiddenException) {
            return { page: null };
          }
          throw err;
        }
      }
    }

    const canOpenFullPage = !(
      access.isPublicAccess &&
      Boolean(access.share) &&
      !access.share!.includeSubPages
    );

    return {
      page: {
        id: bodyPage.id,
        slugId: bodyPage.slugId,
        title: bodyPage.title ?? null,
        icon: bodyPage.icon ?? null,
        spaceId: bodyPage.spaceId,
        ...(bodyPage.spaceSlug ? { spaceSlug: bodyPage.spaceSlug } : {}),
        hasContent: computeBodyPageHasContent(
          bodyPage.textContent,
          bodyPage.content,
        ),
        content: bodyPage.content ?? null,
        canOpenFullPage,
      },
    };
  }

  async findRowByBodyPage(
    dto: GetBaseRowByBodyPageRequest,
    workspace: Workspace,
    user?: User | null,
  ): Promise<IBaseRowByBodyPageResponse> {
    const bodyPage = await this.repo.findAlivePageByIdOrSlugForRowLookup(
      dto.bodyPageId,
      workspace.id,
    );
    if (!bodyPage || bodyPage.isBase || !bodyPage.parentPageId) {
      return { found: false };
    }

    const publicAccess: BasePublicAccessInput = {
      shareId: dto.shareId,
      spaceSlug: dto.spaceSlug,
    };

    let access: ResolvedBaseAccess;
    try {
      access = await this.accessService.resolveReadAccess(
        bodyPage.parentPageId,
        workspace,
        user,
        publicAccess,
      );
    } catch (err) {
      if (
        err instanceof NotFoundException ||
        err instanceof ForbiddenException
      ) {
        return { found: false };
      }
      throw err;
    }

    if (!access.canView || !access.page.isBase) {
      return { found: false };
    }

    let canEditBodyPage = access.canEdit && !bodyPage.isLocked;

    if (access.isPublicAccess) {
      if (bodyPage.hasDirectRestriction) {
        return { found: false };
      }
      if (
        access.share &&
        !access.share.includeSubPages &&
        access.share.pageId !== bodyPage.id
      ) {
        return { found: false };
      }
      canEditBodyPage = false;
    } else {
      if (!user) {
        return { found: false };
      }
      if (
        (bodyPage.hasDirectRestriction || access.hasRestriction) &&
        this.pageAccessService
      ) {
        try {
          const bodyPerms =
            await this.pageAccessService.validateCanViewWithPermissions(
              bodyPage as unknown as Page,
              user,
            );
          canEditBodyPage = bodyPage.isLocked ? false : bodyPerms.canEdit;
        } catch (err) {
          if (err instanceof ForbiddenException) {
            return { found: false };
          }
          throw err;
        }
      }
    }

    const matchedRow = await this.repo.findAliveRowByBodyPageId(
      access.page.id,
      bodyPage.id,
      workspace.id,
    );
    if (!matchedRow) {
      return { found: false };
    }

    const properties = await this.repo.findAlivePropertiesByPageId(
      access.page.id,
    );
    const primaryProp = properties.find((p) => p.isPrimary) ?? null;

    let reconciledRecord = matchedRow;
    if (primaryProp) {
      const bodyUpdatedMs = new Date(bodyPage.updatedAt).getTime();
      const rowUpdatedMs = new Date(matchedRow.updatedAt).getTime();
      if (
        Number.isFinite(bodyUpdatedMs) &&
        Number.isFinite(rowUpdatedMs) &&
        bodyUpdatedMs >= rowUpdatedMs
      ) {
        reconciledRecord = this.reconcileRowRecordPrimaryTitleInMemory(
          matchedRow,
          primaryProp.id,
          bodyPage.title,
        );
      }
    }

    const entityCtx = await this.resolveEntityContextForRows(
      workspace,
      user,
      publicAccess,
      properties,
      [reconciledRecord],
    );
    const evalCtx = this.buildFormulaEvalContext(entityCtx);
    const bodyIndicator: IBaseRowBodyPageIndicator = {
      id: bodyPage.id,
      slugId: bodyPage.slugId,
      hasContent: computeBodyPageHasContent(
        bodyPage.textContent,
        bodyPage.content,
      ),
    };
    const row = this.hydrateRow(
      reconciledRecord,
      properties,
      entityCtx,
      evalCtx,
      bodyIndicator,
    );
    const relationTitles = this.pickRelationTitlesForRows(
      properties,
      [row],
      entityCtx.relationTitles,
    );

    let workspaceMembers: IBaseUserSummary[] = [];
    let candidatePages = [] as Awaited<
      ReturnType<OpenBaseRowsRepo['findAccessibleSpacePagesForRowContext']>
    >;

    if (access.isPublicAccess) {
      const personPropIds = properties
        .filter((p) => p.type === 'person')
        .map((p) => p.id);
      const referencedUserIds = await this.repo.findReferencedUserIdsInBaseRows(
        access.page.id,
        personPropIds,
      );
      [workspaceMembers, candidatePages] = await Promise.all([
        this.repo.findPublicUserSummariesByIds(referencedUserIds, workspace.id),
        this.repo.findPublicAccessiblePagesForRowContext(
          access,
          workspace.id,
          200,
        ),
      ]);
    } else if (user) {
      [workspaceMembers, candidatePages] = await Promise.all([
        this.repo.findActiveSpaceMembersForRowContext(
          access.page.spaceId,
          workspace.id,
        ),
        this.repo.findAccessibleSpacePagesForRowContext(
          access.page.spaceId,
          workspace.id,
          user.id,
          200,
        ),
      ]);
    }

    const spaceSlug =
      bodyPage.spaceSlug ??
      (typeof this.repo.findSpaceSlugById === 'function'
        ? await this.repo.findSpaceSlugById(access.page.spaceId, workspace.id)
        : null);

    const basePageMeta: IBasePageMetadata = {
      id: access.page.id,
      slugId: access.page.slugId,
      title: access.page.title ?? null,
      icon: access.page.icon ?? null,
      spaceId: access.page.spaceId,
      ...(spaceSlug ? { spaceSlug } : {}),
      parentPageId: access.page.parentPageId ?? null,
      isBase: true,
      baseSchemaVersion: Number(access.page.baseSchemaVersion ?? 1),
      createdAt: toIsoString(access.page.createdAt),
      updatedAt: toIsoString(access.page.updatedAt),
    };

    const permissions: IBasePermissions = {
      canView: true,
      canEdit: Boolean(access.canEdit && canEditBodyPage),
      hasRestriction: access.hasRestriction,
    };

    return {
      found: true,
      basePage: basePageMeta,
      row,
      properties,
      relationTitles,
      workspaceMembers,
      candidatePages,
      permissions,
    };
  }

  @OnEvent(EventName.PAGE_UPDATED)
  async handlePageUpdated(event: {
    pageIds?: string[];
    workspaceId?: string;
    _syncedFromBaseRowId?: string;
  }): Promise<void> {
    if (event?._syncedFromBaseRowId) {
      return;
    }
    const pageIds = Array.isArray(event?.pageIds) ? event.pageIds : [];
    if (
      pageIds.length === 0 ||
      typeof this.repo.findBodyPagesWithParentBaseForSync !== 'function'
    ) {
      return;
    }

    try {
      const candidates = await this.repo.findBodyPagesWithParentBaseForSync(
        pageIds,
        event?.workspaceId,
      );
      if (candidates.length === 0) {
        return;
      }

      const propsCache = new Map<string, IBaseProperty[]>();

      for (const item of candidates) {
        const linkedRows = await this.repo.findAliveRowsLinkingBodyPage(
          item.basePageId,
          item.id,
          item.workspaceId,
        );
        if (linkedRows.length === 0) {
          continue;
        }

        let properties = propsCache.get(item.basePageId);
        if (!properties) {
          properties = await this.repo.findAlivePropertiesByPageId(
            item.basePageId,
          );
          propsCache.set(item.basePageId, properties);
        }

        const primaryProp = properties.find((p) => p.isPrimary) ?? null;
        const desiredCell: string | null =
          typeof item.title === 'string' && item.title.length > 0
            ? item.title
            : null;

        for (const row of linkedRows) {
          const rawCurrent = primaryProp ? row.cells[primaryProp.id] : null;
          const currentCell: string | null =
            typeof rawCurrent === 'string' && rawCurrent.length > 0
              ? rawCurrent
              : null;

          let latestRecord = row;
          let cellsPatch: BaseCellPatchMap = {};

          if (primaryProp && desiredCell !== currentCell) {
            cellsPatch = { [primaryProp.id]: desiredCell };
            const patched = await this.repo.patchRowCellsAtomically({
              pageId: item.basePageId,
              rowId: row.id,
              patches: cellsPatch,
              userId: item.lastUpdatedById ?? row.lastUpdatedById,
            });
            if (patched) {
              latestRecord = patched;
            }
          }

          const workspaceStub = { id: item.workspaceId } as Workspace;
          const entityCtx = await this.resolveEntityContextForRows(
            workspaceStub,
            null,
            undefined,
            properties,
            [latestRecord],
          );
          const evalCtx = this.buildFormulaEvalContext(entityCtx);
          const bodyIndicator: IBaseRowBodyPageIndicator = {
            id: item.id,
            slugId: item.slugId,
            hasContent: item.hasContent,
          };
          const hydratedRow = this.hydrateRow(
            latestRecord,
            properties,
            entityCtx,
            evalCtx,
            bodyIndicator,
          );

          this.realtimePublisher.publishBaseEvent({
            event: 'base:row:updated',
            pageId: item.basePageId,
            actorId:
              item.lastUpdatedById ?? latestRecord.lastUpdatedById ?? null,
            baseSchemaVersion: item.baseSchemaVersion,
            payload: {
              row: hydratedRow,
              rowId: hydratedRow.id,
              cellsPatch,
            },
          });
        }
      }
    } catch (err) {
      this.logger.error(
        'Failed to synchronize linked base row on page.updated',
        err,
      );
    }
  }

  @OnEvent(EventName.PAGE_SOFT_DELETED)
  async handlePageSoftDeleted(event: {
    pageIds?: string[];
    workspaceId?: string;
  }): Promise<void> {
    const pageIds = Array.isArray(event?.pageIds) ? event.pageIds : [];
    if (
      pageIds.length === 0 ||
      typeof this.repo.findAliveRowsByLinkedBodyPageIds !== 'function'
    ) {
      return;
    }

    try {
      const affected = await this.repo.findAliveRowsByLinkedBodyPageIds(
        pageIds,
        event?.workspaceId,
      );
      if (affected.length === 0) {
        return;
      }

      const propsCache = new Map<string, IBaseProperty[]>();

      for (const entry of affected) {
        let properties = propsCache.get(entry.basePageId);
        if (!properties) {
          properties = await this.repo.findAlivePropertiesByPageId(
            entry.basePageId,
          );
          propsCache.set(entry.basePageId, properties);
        }

        const workspaceStub = { id: entry.row.workspaceId } as Workspace;
        const entityCtx = await this.resolveEntityContextForRows(
          workspaceStub,
          null,
          undefined,
          properties,
          [entry.row],
        );
        const evalCtx = this.buildFormulaEvalContext(entityCtx);
        const hydratedRow = this.hydrateRow(
          entry.row,
          properties,
          entityCtx,
          evalCtx,
          null,
        );

        this.realtimePublisher.publishBaseEvent({
          event: 'base:row:updated',
          pageId: entry.basePageId,
          actorId: null,
          baseSchemaVersion: entry.baseSchemaVersion,
          payload: {
            row: hydratedRow,
            rowId: hydratedRow.id,
            cellsPatch: {},
          },
        });
      }
    } catch (err) {
      this.logger.error(
        'Failed to refresh linked base row indicator on page.soft_deleted',
        err,
      );
    }
  }

  private validateAndNormalizeCellPatches(
    propertiesById: ReadonlyMap<string, IBaseProperty>,
    rawCells: BaseCellPatchMap,
  ): BaseCellPatchMap {
    if (
      typeof rawCells !== 'object' ||
      rawCells === null ||
      Array.isArray(rawCells)
    ) {
      throw new BadRequestException('cells must be a plain object');
    }

    const normalized: BaseCellPatchMap = {};
    for (const [propId, rawValue] of Object.entries(rawCells)) {
      if (isReservedBaseCellKey(propId)) {
        throw new BadRequestException(
          'Reserved metadata cell key cannot be written directly',
        );
      }
      const prop = propertiesById.get(propId);
      if (!prop) {
        throw new BadRequestException(`Unknown property: ${propId}`);
      }
      if (
        (BASE_COMPUTED_PROPERTY_TYPES as readonly string[]).includes(prop.type)
      ) {
        throw new BadRequestException(
          `Property "${prop.name}" (${prop.type}) is read-only`,
        );
      }
      normalized[propId] = this.cellCoercer.normalizeAndValidateCellPatch(
        prop,
        rawValue,
      );
    }
    return normalized;
  }

  private computeFractionalPosition(
    lowerPosition: string | null,
    upperPosition: string | null,
  ): string {
    if (lowerPosition !== null && upperPosition !== null) {
      if (lowerPosition > upperPosition) {
        throw new BadRequestException('afterRowId must precede beforeRowId');
      }
      if (lowerPosition === upperPosition) {
        return generateJitteredKeyBetween(lowerPosition, null);
      }
    }
    return generateJitteredKeyBetween(lowerPosition, upperPosition);
  }

  private async syncBidirectionalRelationsInTx(params: {
    workspaceId: string;
    sourcePageId: string;
    sourceRowId: string;
    properties: readonly IBaseProperty[];
    patchedMap: BaseCellPatchMap;
    previousCells: BaseCellsMap;
    nextCells: BaseCellsMap;
    actorUserId: string;
    sideEffects: PendingSideEffectEvent[];
    trx: KyselyTransaction;
  }): Promise<void> {
    for (const prop of params.properties) {
      if (prop.type !== 'relation' || !(prop.id in params.patchedMap)) {
        continue;
      }
      const opts = prop.typeOptions as RelationPropertyOptions | null;
      if (!opts?.targetPageId || !opts?.syncedPropertyId) {
        continue;
      }

      const prevIds = toStringArray(params.previousCells[prop.id]);
      const nextIds = toStringArray(params.nextCells[prop.id]);
      const addedIds = nextIds.filter((id) => !prevIds.includes(id));
      const removedIds = prevIds.filter((id) => !nextIds.includes(id));

      if (addedIds.length === 0 && removedIds.length === 0) {
        continue;
      }

      const targetProp = await this.repo.findAlivePropertyById(
        opts.targetPageId,
        opts.syncedPropertyId,
        params.trx,
      );
      if (!targetProp || targetProp.type !== 'relation') {
        continue;
      }
      const targetPropOpts =
        targetProp.typeOptions as RelationPropertyOptions | null;
      if (
        targetPropOpts?.targetPageId &&
        targetPropOpts.targetPageId !== params.sourcePageId
      ) {
        continue;
      }

      const allowMultipleOnTarget = targetPropOpts?.allowMultiple !== false;
      const targetRows = await this.repo.findTargetRowsForRelation(
        params.workspaceId,
        opts.targetPageId,
        [...addedIds, ...removedIds],
        params.trx,
      );
      const addedSet = new Set(addedIds);

      for (const targetRow of targetRows) {
        if (
          opts.targetPageId === params.sourcePageId &&
          targetProp.id === prop.id &&
          targetRow.id === params.sourceRowId
        ) {
          continue;
        }

        const currentLinks = toStringArray(targetRow.cells[targetProp.id]);
        const nextLinks = addedSet.has(targetRow.id)
          ? allowMultipleOnTarget
            ? Array.from(new Set([...currentLinks, params.sourceRowId]))
            : [params.sourceRowId]
          : currentLinks.filter((id) => id !== params.sourceRowId);

        if (arraysEqual(currentLinks, nextLinks)) {
          continue;
        }

        const patchVal = nextLinks.length > 0 ? nextLinks : null;
        const patches: BaseCellPatchMap = { [targetProp.id]: patchVal };
        const updatedTarget = await this.repo.patchRowCellsAtomically(
          {
            pageId: opts.targetPageId,
            rowId: targetRow.id,
            patches,
            userId: params.actorUserId,
          },
          params.trx,
        );
        if (updatedTarget) {
          params.sideEffects.push({
            pageId: opts.targetPageId,
            actorId: params.actorUserId,
            row: updatedTarget,
            patches,
          });
        }
      }
    }
  }

  private async cleanupReciprocalRelationsOnDeleteInTx(params: {
    workspaceId: string;
    sourcePageId: string;
    properties: readonly IBaseProperty[];
    deletedRows: readonly BaseRowRecord[];
    deletedIdSet: ReadonlySet<string>;
    actorUserId: string;
    sideEffects: PendingSideEffectEvent[];
    trx: KyselyTransaction;
  }): Promise<void> {
    const targetRowIdsByPair = new Map<
      string,
      { targetPageId: string; syncedPropertyId: string; rowIds: Set<string> }
    >();

    for (const prop of params.properties) {
      if (prop.type !== 'relation') continue;
      const opts = prop.typeOptions as RelationPropertyOptions | null;
      if (!opts?.targetPageId || !opts?.syncedPropertyId) continue;

      const pairKey = `${opts.targetPageId}::${opts.syncedPropertyId}`;
      let entry = targetRowIdsByPair.get(pairKey);
      if (!entry) {
        entry = {
          targetPageId: opts.targetPageId,
          syncedPropertyId: opts.syncedPropertyId,
          rowIds: new Set<string>(),
        };
        targetRowIdsByPair.set(pairKey, entry);
      }

      for (const delRow of params.deletedRows) {
        for (const tid of toStringArray(delRow.cells[prop.id])) {
          if (
            !params.deletedIdSet.has(tid) ||
            opts.targetPageId !== params.sourcePageId
          ) {
            entry.rowIds.add(tid);
          }
        }
      }
    }

    for (const entry of targetRowIdsByPair.values()) {
      if (entry.rowIds.size === 0) continue;
      const targetProp = await this.repo.findAlivePropertyById(
        entry.targetPageId,
        entry.syncedPropertyId,
        params.trx,
      );
      if (!targetProp || targetProp.type !== 'relation') continue;

      const targetRows = await this.repo.findTargetRowsForRelation(
        params.workspaceId,
        entry.targetPageId,
        Array.from(entry.rowIds),
        params.trx,
      );

      for (const targetRow of targetRows) {
        const currentLinks = toStringArray(
          targetRow.cells[entry.syncedPropertyId],
        );
        const nextLinks = currentLinks.filter(
          (id) => !params.deletedIdSet.has(id),
        );
        if (arraysEqual(currentLinks, nextLinks)) {
          continue;
        }
        const patchVal = nextLinks.length > 0 ? nextLinks : null;
        const patches: BaseCellPatchMap = {
          [entry.syncedPropertyId]: patchVal,
        };
        const updatedTarget = await this.repo.patchRowCellsAtomically(
          {
            pageId: entry.targetPageId,
            rowId: targetRow.id,
            patches,
            userId: params.actorUserId,
          },
          params.trx,
        );
        if (updatedTarget) {
          params.sideEffects.push({
            pageId: entry.targetPageId,
            actorId: params.actorUserId,
            row: updatedTarget,
            patches,
          });
        }
      }
    }
  }

  private async publishSideEffects(
    workspace: Workspace,
    user: User,
    sideEffects: readonly PendingSideEffectEvent[],
  ): Promise<void> {
    if (sideEffects.length === 0) {
      return;
    }

    const propsCache = new Map<string, IBaseProperty[]>();
    for (const effect of sideEffects) {
      let targetProps = propsCache.get(effect.pageId);
      if (!targetProps) {
        targetProps = await this.repo.findAlivePropertiesByPageId(
          effect.pageId,
        );
        propsCache.set(effect.pageId, targetProps);
      }
      const [{ indicatorsByRowId }, entityCtx] = await Promise.all([
        this.resolveBodyPagesAndReconcileRows({
          workspace,
          basePage: { id: effect.pageId } as Page,
          user,
          isPublicAccess: false,
          baseHasRestriction: false,
          properties: targetProps,
          records: [effect.row],
          reconcileTitles: false,
        }),
        this.resolveEntityContextForRows(
          workspace,
          user,
          undefined,
          targetProps,
          [effect.row],
        ),
      ]);
      const evalCtx = this.buildFormulaEvalContext(entityCtx);
      const hydrated = this.hydrateRow(
        effect.row,
        targetProps,
        entityCtx,
        evalCtx,
        indicatorsByRowId.get(effect.row.id) ?? null,
      );
      this.realtimePublisher.publishBaseEvent({
        event: 'base:row:updated',
        pageId: effect.pageId,
        actorId: effect.actorId,
        payload: {
          row: hydrated,
          rowId: hydrated.id,
          cellsPatch: effect.patches,
        },
      });
    }
  }

  private async resolveEntityContextForRows(
    workspace: Workspace,
    user: User | null | undefined,
    publicAccess: BasePublicAccessInput | undefined,
    properties: readonly IBaseProperty[],
    records: readonly BaseRowRecord[],
  ): Promise<ResolvedEntityContext> {
    const userIds = new Set<string>();
    const pageIds = new Set<string>();
    const relationRowIdsByTargetBase = new Map<string, Set<string>>();

    const personProps = properties.filter((p) => p.type === 'person');
    const pageProps = properties.filter((p) => p.type === 'page');
    const relationProps = properties.filter((p) => p.type === 'relation');

    for (const rec of records) {
      if (rec.creatorId) userIds.add(rec.creatorId);
      if (rec.lastUpdatedById) userIds.add(rec.lastUpdatedById);

      for (const p of personProps) {
        for (const uid of toStringArray(rec.cells[p.id])) {
          userIds.add(uid);
        }
      }
      for (const p of pageProps) {
        for (const pid of toStringArray(rec.cells[p.id])) {
          pageIds.add(pid);
        }
      }
      for (const p of relationProps) {
        const opts = p.typeOptions as RelationPropertyOptions | null;
        if (!opts?.targetPageId) continue;
        const ids = toStringArray(rec.cells[p.id]);
        if (ids.length === 0) continue;
        let bucket = relationRowIdsByTargetBase.get(opts.targetPageId);
        if (!bucket) {
          bucket = new Set<string>();
          relationRowIdsByTargetBase.set(opts.targetPageId, bucket);
        }
        for (const rid of ids) {
          bucket.add(rid);
        }
      }
    }

    const [users, pages] = await Promise.all([
      userIds.size > 0
        ? this.repo.findUsersByIds(workspace.id, Array.from(userIds))
        : Promise.resolve([]),
      pageIds.size > 0
        ? this.repo.findPagesByIds(workspace.id, Array.from(pageIds))
        : Promise.resolve([]),
    ]);

    const usersById = new Map<string, IBaseUserSummary>();
    const userNamesById = new Map<string, string>();
    for (const u of users) {
      const summary: IBaseUserSummary = {
        id: u.id,
        name: u.name,
        avatarUrl: u.avatarUrl ?? null,
      };
      usersById.set(u.id, summary);
      userNamesById.set(u.id, u.name);
    }

    const pageTitlesById = new Map<string, string>();
    for (const p of pages) {
      pageTitlesById.set(p.id, p.title?.trim() ? p.title : 'Untitled');
    }

    const relationTitles: Record<string, IBaseRelationRowSummary> = {};
    const relationTitlesByRowId = new Map<string, string>();

    for (const [targetPageId, targetRowIdSet] of relationRowIdsByTargetBase) {
      if (targetRowIdSet.size === 0) continue;

      // Enforce target base access check so unauthorized cross-space titles never leak
      let accessibleTargetPageId: string | null = null;
      try {
        const targetAccess = await this.accessService.resolveReadAccess(
          targetPageId,
          workspace,
          user,
          publicAccess,
        );
        if (targetAccess.canView) {
          accessibleTargetPageId = targetAccess.page.id;
        }
      } catch {
        accessibleTargetPageId = null;
      }

      if (!accessibleTargetPageId) {
        continue;
      }

      const [targetProps, targetRows] = await Promise.all([
        this.repo.findAlivePropertiesByPageId(accessibleTargetPageId),
        this.repo.findTargetRowsForRelation(
          workspace.id,
          accessibleTargetPageId,
          Array.from(targetRowIdSet),
        ),
      ]);

      const primaryProp =
        targetProps.find((tp) => tp.isPrimary) ??
        targetProps.find((tp) => tp.type === 'text') ??
        null;

      for (const tr of targetRows) {
        const rawTitle = primaryProp ? tr.cells[primaryProp.id] : undefined;
        const title =
          typeof rawTitle === 'string' && rawTitle.trim().length > 0
            ? rawTitle
            : 'Untitled';
        const summary: IBaseRelationRowSummary = {
          id: tr.id,
          pageId: accessibleTargetPageId,
          title,
        };
        relationTitles[tr.id] = summary;
        relationTitlesByRowId.set(tr.id, title);
      }
    }

    return {
      usersById,
      userNamesById,
      pageTitlesById,
      relationTitles,
      relationTitlesByRowId,
    };
  }

  private pickRelationTitlesForRows(
    properties: readonly IBaseProperty[],
    rows: readonly IBaseRow[],
    allRelationTitles: Record<string, IBaseRelationRowSummary>,
  ): Record<string, IBaseRelationRowSummary> {
    const relationProps = properties.filter((p) => p.type === 'relation');
    if (relationProps.length === 0 || rows.length === 0) {
      return {};
    }
    const picked: Record<string, IBaseRelationRowSummary> = {};
    for (const row of rows) {
      for (const p of relationProps) {
        for (const rid of toStringArray(row.cells[p.id])) {
          if (allRelationTitles[rid]) {
            picked[rid] = allRelationTitles[rid];
          }
        }
      }
    }
    return picked;
  }

  private buildFormulaEvalContext(
    entityCtx: ResolvedEntityContext,
  ): FormulaEvalContext {
    return {
      now: new Date(),
      userNamesById: entityCtx.userNamesById,
      pageTitlesById: entityCtx.pageTitlesById,
      relationTitlesByRowId: entityCtx.relationTitlesByRowId,
    };
  }

  private evaluateRowFormulasSafe(
    properties: readonly IBaseProperty[],
    record: BaseRowRecord,
    evalCtx: FormulaEvalContext,
  ): BaseComputedCellsMap {
    const hasFormula = properties.some((p) => p.type === 'formula');
    if (!hasFormula) {
      return {};
    }
    return (
      this.formulaEngine.evaluateRowFormulas(
        properties,
        {
          id: record.id,
          cells: record.cells,
          creatorId: record.creatorId,
          lastUpdatedById: record.lastUpdatedById,
          createdAt: record.createdAt,
          updatedAt: record.updatedAt,
        },
        evalCtx,
      ) ?? {}
    );
  }

  private async syncLinkedBodyPageTitleInTx(params: {
    workspaceId: string;
    basePageId: string;
    primaryProp: IBaseProperty | null;
    patchedMap: BaseCellPatchMap;
    updatedRow: BaseRowRecord;
    userId: string;
    trx: KyselyTransaction;
  }): Promise<string | null> {
    if (
      !params.primaryProp ||
      !(params.primaryProp.id in params.patchedMap) ||
      typeof this.repo.syncAliveBodyPageTitle !== 'function'
    ) {
      return null;
    }

    const linkedPageId = params.updatedRow.cells[BASE_ROW_PAGE_ID_CELL_KEY];
    if (!isUuid(linkedPageId)) {
      return null;
    }

    const patchVal = params.patchedMap[params.primaryProp.id];
    const nextTitle = typeof patchVal === 'string' ? patchVal : '';

    const changed = await this.repo.syncAliveBodyPageTitle(
      {
        workspaceId: params.workspaceId,
        basePageId: params.basePageId,
        bodyPageId: linkedPageId,
        nextTitle,
        userId: params.userId,
      },
      params.trx,
    );

    return changed ? linkedPageId : null;
  }

  private reconcileRowRecordPrimaryTitleInMemory(
    record: BaseRowRecord,
    primaryPropId: string,
    pageTitle: string | null | undefined,
  ): BaseRowRecord {
    const desiredCell: string | null =
      typeof pageTitle === 'string' && pageTitle.length > 0 ? pageTitle : null;
    const rawCurrent = record.cells[primaryPropId];
    const currentCell: string | null =
      typeof rawCurrent === 'string' && rawCurrent.length > 0
        ? rawCurrent
        : null;

    if (desiredCell === currentCell) {
      return record;
    }

    const nextCells: BaseCellsMap = { ...record.cells };
    if (desiredCell === null) {
      delete nextCells[primaryPropId];
    } else {
      nextCells[primaryPropId] = desiredCell;
    }

    return {
      ...record,
      cells: nextCells,
    };
  }

  private async resolveBodyPagesAndReconcileRows(params: {
    workspace: Workspace;
    basePage: Pick<Page, 'id'>;
    user?: User | null;
    isPublicAccess?: boolean;
    baseHasRestriction?: boolean;
    properties: readonly IBaseProperty[];
    records: readonly BaseRowRecord[];
    reconcileTitles: boolean;
  }): Promise<{
    records: BaseRowRecord[];
    indicatorsByRowId: Map<string, IBaseRowBodyPageIndicator>;
  }> {
    if (
      params.records.length === 0 ||
      typeof this.repo.findAliveBodyPageIndicatorsByIds !== 'function'
    ) {
      return {
        records: [...params.records],
        indicatorsByRowId: new Map(),
      };
    }

    const candidatePageIds = Array.from(
      new Set(
        params.records
          .map((r) => r.cells[BASE_ROW_PAGE_ID_CELL_KEY])
          .filter(isUuid),
      ),
    );
    if (candidatePageIds.length === 0) {
      return {
        records: [...params.records],
        indicatorsByRowId: new Map(),
      };
    }

    const rawIndicators = await this.repo.findAliveBodyPageIndicatorsByIds({
      workspaceId: params.workspace.id,
      basePageId: params.basePage.id,
      pageIds: candidatePageIds,
    });
    if (rawIndicators.length === 0) {
      return {
        records: [...params.records],
        indicatorsByRowId: new Map(),
      };
    }

    let accessibleIndicators = rawIndicators;
    if (params.isPublicAccess) {
      accessibleIndicators = rawIndicators.filter(
        (ind) => !ind.hasDirectRestriction,
      );
    } else if (params.user) {
      const needsPermFilter =
        Boolean(params.baseHasRestriction) ||
        rawIndicators.some((ind) => ind.hasDirectRestriction);
      if (
        needsPermFilter &&
        this.pagePermissionRepo &&
        typeof this.pagePermissionRepo.filterAccessiblePageIds === 'function'
      ) {
        const allowedIds = new Set(
          await this.pagePermissionRepo.filterAccessiblePageIds({
            pageIds: rawIndicators.map((i) => i.id),
            userId: params.user.id,
          }),
        );
        accessibleIndicators = rawIndicators.filter((ind) =>
          allowedIds.has(ind.id),
        );
      }
    }

    const indicatorByPageId = new Map(
      accessibleIndicators.map((ind) => [ind.id, ind]),
    );
    const primaryProp = params.reconcileTitles
      ? (params.properties.find((p) => p.isPrimary) ?? null)
      : null;

    const reconciledRecords: BaseRowRecord[] = [];
    const indicatorsByRowId = new Map<string, IBaseRowBodyPageIndicator>();

    for (const originalRec of params.records) {
      let rec = originalRec;
      const linkedId = rec.cells[BASE_ROW_PAGE_ID_CELL_KEY];
      const ind = isUuid(linkedId)
        ? indicatorByPageId.get(linkedId)
        : undefined;

      if (ind) {
        indicatorsByRowId.set(rec.id, {
          id: ind.id,
          slugId: ind.slugId,
          hasContent: Boolean(ind.hasContent),
        });

        if (primaryProp) {
          const indMs = new Date(ind.updatedAt).getTime();
          const recMs = new Date(rec.updatedAt).getTime();
          if (
            Number.isFinite(indMs) &&
            Number.isFinite(recMs) &&
            indMs > recMs
          ) {
            rec = this.reconcileRowRecordPrimaryTitleInMemory(
              rec,
              primaryProp.id,
              ind.title,
            );
          }
        }
      }

      reconciledRecords.push(rec);
    }

    return {
      records: reconciledRecords,
      indicatorsByRowId,
    };
  }

  private hydrateRow(
    record: BaseRowRecord,
    properties: readonly IBaseProperty[],
    entityCtx: ResolvedEntityContext,
    evalCtx: FormulaEvalContext,
    bodyPage: IBaseRowBodyPageIndicator | null = null,
  ): IBaseRow {
    const computedCells = this.evaluateRowFormulasSafe(
      properties,
      record,
      evalCtx,
    );
    return this.buildBaseRowResponse(
      record,
      computedCells,
      entityCtx,
      bodyPage,
    );
  }

  private buildBaseRowResponse(
    record: BaseRowRecord,
    computedCells: BaseComputedCellsMap,
    entityCtx: ResolvedEntityContext,
    bodyPage: IBaseRowBodyPageIndicator | null = null,
  ): IBaseRow {
    return {
      id: record.id,
      pageId: record.pageId,
      cells: { ...record.cells },
      computedCells,
      position: record.position,
      creatorId: record.creatorId,
      lastUpdatedById: record.lastUpdatedById,
      creator: record.creatorId
        ? (entityCtx.usersById.get(record.creatorId) ?? null)
        : null,
      lastUpdatedBy: record.lastUpdatedById
        ? (entityCtx.usersById.get(record.lastUpdatedById) ?? null)
        : null,
      bodyPage: bodyPage ?? null,
      workspaceId: record.workspaceId,
      createdAt: toIsoString(record.createdAt),
      updatedAt: toIsoString(record.updatedAt),
    };
  }

  private canExecutePureSqlPushdown(
    filters: readonly BaseFilterCondition[],
    sorts: readonly BaseSortRule[],
    propertiesById: ReadonlyMap<string, IBaseProperty>,
  ): boolean {
    for (const cond of filters) {
      const prop = propertiesById.get(cond.propertyId);
      if (!prop) continue;
      if (!this.isFilterSqlPushable(prop, cond)) {
        return false;
      }
    }
    for (const sort of sorts) {
      const prop = propertiesById.get(sort.propertyId);
      if (!prop) continue;
      if (
        ![
          'text',
          'url',
          'email',
          'number',
          'checkbox',
          'created_time',
          'last_edited_time',
        ].includes(prop.type)
      ) {
        return false;
      }
    }
    return true;
  }

  private isFilterSqlPushable(
    prop: IBaseProperty,
    cond: BaseFilterCondition,
  ): boolean {
    const op = cond.operator;
    switch (prop.type) {
      case 'text':
      case 'url':
      case 'email':
        return [
          'eq',
          'neq',
          'contains',
          'not_contains',
          'starts_with',
          'ends_with',
          'is_empty',
          'is_not_empty',
        ].includes(op);
      case 'number':
        return [
          'eq',
          'neq',
          'gt',
          'gte',
          'lt',
          'lte',
          'is_empty',
          'is_not_empty',
        ].includes(op);
      case 'checkbox':
        return ['eq', 'neq', 'is_empty', 'is_not_empty'].includes(op);
      case 'select':
      case 'status': {
        if (op === 'is_empty' || op === 'is_not_empty') return true;
        if (!['eq', 'neq', 'is_any_of', 'is_none_of'].includes(op)) {
          return false;
        }
        const knownOptionIds = new Set(getChoiceOptions(prop).map((o) => o.id));
        const vals = Array.isArray(cond.value)
          ? cond.value
          : cond.value != null
            ? [String(cond.value)]
            : [];
        return vals.length > 0 && vals.every((v) => knownOptionIds.has(v));
      }
      case 'multi_select': {
        if (op === 'is_empty' || op === 'is_not_empty') return true;
        if (!['is_any_of', 'is_none_of'].includes(op)) return false;
        const knownOptionIds = new Set(getChoiceOptions(prop).map((o) => o.id));
        const vals = Array.isArray(cond.value)
          ? cond.value
          : cond.value != null
            ? [String(cond.value)]
            : [];
        return vals.length > 0 && vals.every((v) => knownOptionIds.has(v));
      }
      case 'person':
      case 'page':
      case 'relation': {
        if (op === 'is_empty' || op === 'is_not_empty') return true;
        if (!['is_any_of', 'is_none_of'].includes(op)) return false;
        const vals = Array.isArray(cond.value)
          ? cond.value
          : cond.value != null
            ? [String(cond.value)]
            : [];
        return vals.length > 0 && vals.every((v) => UUID_REGEX.test(v));
      }
      case 'created_by':
      case 'last_edited_by':
        if (op === 'is_empty' || op === 'is_not_empty') return true;
        return (
          (op === 'eq' || op === 'neq') &&
          typeof cond.value === 'string' &&
          UUID_REGEX.test(cond.value)
        );
      default:
        return false;
    }
  }

  private filterAndSearchRows(
    rows: readonly EvaluatedCandidateRow[],
    properties: readonly IBaseProperty[],
    propertiesById: ReadonlyMap<string, IBaseProperty>,
    filters: readonly BaseFilterCondition[],
    conjunction: BaseFilterConjunction,
    searchTerm: string,
    entityCtx: ResolvedEntityContext,
  ): EvaluatedCandidateRow[] {
    const activeFilters = filters.filter((f) =>
      propertiesById.has(f.propertyId),
    );
    const normalizedSearch = searchTerm.toLowerCase();

    if (activeFilters.length === 0 && !normalizedSearch) {
      return [...rows];
    }

    const nowMs = Date.now();
    return rows.filter((item) => {
      if (activeFilters.length > 0) {
        const filterPassed =
          conjunction === 'or'
            ? activeFilters.some((cond) =>
                this.matchesFilterCondition(
                  item,
                  propertiesById.get(cond.propertyId)!,
                  cond,
                  entityCtx,
                  nowMs,
                ),
              )
            : activeFilters.every((cond) =>
                this.matchesFilterCondition(
                  item,
                  propertiesById.get(cond.propertyId)!,
                  cond,
                  entityCtx,
                  nowMs,
                ),
              );
        if (!filterPassed) {
          return false;
        }
      }

      if (normalizedSearch) {
        return this.matchesSearchQuery(
          item,
          properties,
          normalizedSearch,
          entityCtx,
        );
      }

      return true;
    });
  }

  private matchesSearchQuery(
    item: EvaluatedCandidateRow,
    properties: readonly IBaseProperty[],
    lowerSearch: string,
    entityCtx: ResolvedEntityContext,
  ): boolean {
    for (const prop of properties) {
      const textTokens = this.extractDisplayTokens(item, prop, entityCtx);
      for (const token of textTokens) {
        if (token.toLowerCase().includes(lowerSearch)) {
          return true;
        }
      }
    }
    return false;
  }

  private extractDisplayTokens(
    item: EvaluatedCandidateRow,
    prop: IBaseProperty,
    entityCtx: ResolvedEntityContext,
  ): string[] {
    const { record, computedCells } = item;
    switch (prop.type) {
      case 'text':
      case 'url':
      case 'email':
      case 'date': {
        const v = record.cells[prop.id];
        return typeof v === 'string' && v.length > 0 ? [v] : [];
      }
      case 'number': {
        const v = record.cells[prop.id];
        return typeof v === 'number' && Number.isFinite(v) ? [String(v)] : [];
      }
      case 'checkbox': {
        return [record.cells[prop.id] ? 'true' : 'false'];
      }
      case 'select':
      case 'status': {
        const v = record.cells[prop.id];
        if (typeof v !== 'string' || !v) return [];
        const opt = getChoiceOptions(prop).find((o) => o.id === v);
        return opt ? [opt.name, v] : [v];
      }
      case 'multi_select': {
        const ids = toStringArray(record.cells[prop.id]);
        if (ids.length === 0) return [];
        const optsById = new Map(
          getChoiceOptions(prop).map((o) => [o.id, o.name]),
        );
        return ids.flatMap((id) => {
          const name = optsById.get(id);
          return name ? [name, id] : [id];
        });
      }
      case 'person': {
        const ids = toStringArray(record.cells[prop.id]);
        return ids.flatMap((id) => {
          const name = entityCtx.userNamesById.get(id);
          return name ? [name, id] : [id];
        });
      }
      case 'page': {
        const ids = toStringArray(record.cells[prop.id]);
        return ids.flatMap((id) => {
          const title = entityCtx.pageTitlesById.get(id);
          return title ? [title, id] : [id];
        });
      }
      case 'relation': {
        const ids = toStringArray(record.cells[prop.id]);
        return ids.flatMap((id) => {
          const title = entityCtx.relationTitlesByRowId.get(id);
          return title ? [title, id] : [];
        });
      }
      case 'created_time':
        return [toIsoString(record.createdAt)];
      case 'last_edited_time':
        return [toIsoString(record.updatedAt)];
      case 'created_by': {
        if (!record.creatorId) return [];
        const name = entityCtx.userNamesById.get(record.creatorId);
        return name ? [name, record.creatorId] : [record.creatorId];
      }
      case 'last_edited_by': {
        if (!record.lastUpdatedById) return [];
        const name = entityCtx.userNamesById.get(record.lastUpdatedById);
        return name ? [name, record.lastUpdatedById] : [record.lastUpdatedById];
      }
      case 'formula': {
        const fv = computedCells[prop.id];
        if (fv === null || fv === undefined) return [];
        if (isFormulaError(fv)) return [fv.code];
        if (Array.isArray(fv)) return fv.map(String);
        return [String(fv)];
      }
      default:
        return [];
    }
  }

  private matchesFilterCondition(
    item: EvaluatedCandidateRow,
    prop: IBaseProperty,
    cond: BaseFilterCondition,
    entityCtx: ResolvedEntityContext,
    nowMs: number,
  ): boolean {
    const op = cond.operator;
    const filterVal = cond.value;

    if (prop.type === 'formula') {
      return this.matchesFormulaFilter(
        item.computedCells[prop.id],
        cond,
        nowMs,
      );
    }

    if (prop.type === 'checkbox') {
      const cellBool = Boolean(item.record.cells[prop.id]);
      if (op === 'is_empty') return !cellBool;
      if (op === 'is_not_empty') return cellBool;
      const targetBool =
        typeof filterVal === 'boolean'
          ? filterVal
          : String(filterVal).toLowerCase() === 'true' || filterVal === 1;
      if (op === 'eq') return cellBool === targetBool;
      if (op === 'neq') return cellBool !== targetBool;
      return false;
    }

    if (prop.type === 'number') {
      const raw = item.record.cells[prop.id];
      const cellNum =
        typeof raw === 'number' && Number.isFinite(raw) ? raw : null;
      return this.evaluateNumericOperator(cellNum, op, filterVal);
    }

    if (
      prop.type === 'date' ||
      prop.type === 'created_time' ||
      prop.type === 'last_edited_time'
    ) {
      const rawDate =
        prop.type === 'created_time'
          ? item.record.createdAt
          : prop.type === 'last_edited_time'
            ? item.record.updatedAt
            : item.record.cells[prop.id];
      return this.evaluateDateOperator(rawDate, op, filterVal, nowMs);
    }

    if (prop.type === 'select' || prop.type === 'status') {
      const rawId = item.record.cells[prop.id];
      const cellId = typeof rawId === 'string' && rawId ? rawId : null;
      if (op === 'is_empty') return cellId === null;
      if (op === 'is_not_empty') return cellId !== null;

      const options = getChoiceOptions(prop);
      const cellLabel =
        (cellId ? options.find((o) => o.id === cellId)?.name : null) ??
        cellId ??
        '';

      if (
        op === 'contains' ||
        op === 'not_contains' ||
        op === 'starts_with' ||
        op === 'ends_with'
      ) {
        return this.evaluateTextOperator(cellLabel, op, filterVal);
      }

      const normalizedTargets = this.normalizeChoiceFilterTargets(
        options,
        filterVal,
      );
      if (op === 'eq') {
        if (normalizedTargets.length === 0) return cellId === null;
        return cellId !== null && normalizedTargets.includes(cellId);
      }
      if (op === 'neq') {
        if (normalizedTargets.length === 0) return cellId !== null;
        return cellId === null || !normalizedTargets.includes(cellId);
      }
      if (op === 'is_any_of') {
        return cellId !== null && normalizedTargets.includes(cellId);
      }
      if (op === 'is_none_of') {
        return cellId === null || !normalizedTargets.includes(cellId);
      }
      return false;
    }

    if (
      prop.type === 'multi_select' ||
      prop.type === 'person' ||
      prop.type === 'page' ||
      prop.type === 'relation'
    ) {
      const cellIds = toStringArray(item.record.cells[prop.id]);
      if (op === 'is_empty') return cellIds.length === 0;
      if (op === 'is_not_empty') return cellIds.length > 0;

      const labels = this.resolveEntityArrayLabels(prop, cellIds, entityCtx);
      const options =
        prop.type === 'multi_select' ? getChoiceOptions(prop) : [];
      const targetList = Array.isArray(filterVal)
        ? filterVal.map(String)
        : filterVal != null && filterVal !== ''
          ? [String(filterVal)]
          : [];

      const resolvedTargetIds =
        prop.type === 'multi_select'
          ? this.normalizeChoiceFilterTargets(options, filterVal)
          : targetList;

      const matchesTarget = (needle: string): boolean => {
        const lowerNeedle = needle.toLowerCase();
        if (cellIds.includes(needle)) return true;
        if (
          prop.type === 'multi_select' &&
          options.some(
            (o) =>
              o.name.toLowerCase() === lowerNeedle && cellIds.includes(o.id),
          )
        ) {
          return true;
        }
        return labels.some((lbl) => lbl.toLowerCase().includes(lowerNeedle));
      };

      switch (op) {
        case 'eq':
          if (Array.isArray(filterVal)) {
            const setA = new Set(cellIds);
            return (
              resolvedTargetIds.length === setA.size &&
              resolvedTargetIds.every((id) => setA.has(id))
            );
          }
          return targetList.length > 0 && matchesTarget(targetList[0]);
        case 'neq':
          if (Array.isArray(filterVal)) {
            const setA = new Set(cellIds);
            return !(
              resolvedTargetIds.length === setA.size &&
              resolvedTargetIds.every((id) => setA.has(id))
            );
          }
          return targetList.length === 0 || !matchesTarget(targetList[0]);
        case 'contains':
          return targetList.length > 0 && matchesTarget(targetList[0]);
        case 'not_contains':
          return targetList.length === 0 || !matchesTarget(targetList[0]);
        case 'starts_with': {
          const needle = String(filterVal ?? '').toLowerCase();
          return labels.some((lbl) => lbl.toLowerCase().startsWith(needle));
        }
        case 'ends_with': {
          const needle = String(filterVal ?? '').toLowerCase();
          return labels.some((lbl) => lbl.toLowerCase().endsWith(needle));
        }
        case 'is_any_of':
          return (
            resolvedTargetIds.some((id) => cellIds.includes(id)) ||
            targetList.some((t) =>
              labels.some((lbl) => lbl.toLowerCase() === t.toLowerCase()),
            )
          );
        case 'is_none_of':
          return !(
            resolvedTargetIds.some((id) => cellIds.includes(id)) ||
            targetList.some((t) =>
              labels.some((lbl) => lbl.toLowerCase() === t.toLowerCase()),
            )
          );
        default:
          return false;
      }
    }

    if (prop.type === 'created_by' || prop.type === 'last_edited_by') {
      const userId =
        prop.type === 'created_by'
          ? item.record.creatorId
          : item.record.lastUpdatedById;
      if (op === 'is_empty') return !userId;
      if (op === 'is_not_empty') return Boolean(userId);

      const userName = userId
        ? (entityCtx.userNamesById.get(userId) ?? '')
        : '';
      if (
        op === 'contains' ||
        op === 'not_contains' ||
        op === 'starts_with' ||
        op === 'ends_with'
      ) {
        return this.evaluateTextOperator(userName, op, filterVal);
      }

      const targets = Array.isArray(filterVal)
        ? filterVal.map(String)
        : filterVal != null
          ? [String(filterVal)]
          : [];
      const matchesUser = targets.some(
        (t) =>
          t === userId ||
          (userName && userName.toLowerCase() === t.toLowerCase()),
      );

      if (op === 'eq' || op === 'is_any_of')
        return Boolean(userId) && matchesUser;
      if (op === 'neq' || op === 'is_none_of') return !userId || !matchesUser;
      return false;
    }

    // Default text / url / email
    const rawStr = item.record.cells[prop.id];
    const cellStr = typeof rawStr === 'string' ? rawStr : '';
    return this.evaluateTextOperator(cellStr, op, filterVal);
  }

  private matchesFormulaFilter(
    val: FormulaEvaluatedValue | undefined,
    cond: BaseFilterCondition,
    nowMs: number,
  ): boolean {
    const op = cond.operator;
    const filterVal = cond.value;

    if (isFormulaError(val)) {
      if (op === 'is_empty') return false;
      if (op === 'is_not_empty') return true;
      if (op === 'eq') return val.code === String(filterVal ?? '');
      if (op === 'neq') return val.code !== String(filterVal ?? '');
      if (op === 'contains') {
        return val.code
          .toLowerCase()
          .includes(String(filterVal ?? '').toLowerCase());
      }
      if (op === 'not_contains') {
        return !val.code
          .toLowerCase()
          .includes(String(filterVal ?? '').toLowerCase());
      }
      return false;
    }

    const isEmpty =
      val === null ||
      val === undefined ||
      val === '' ||
      (Array.isArray(val) && val.length === 0);
    if (op === 'is_empty') return isEmpty;
    if (op === 'is_not_empty') return !isEmpty;

    if (typeof val === 'number') {
      return this.evaluateNumericOperator(val, op, filterVal);
    }
    if (typeof val === 'boolean') {
      const targetBool =
        typeof filterVal === 'boolean'
          ? filterVal
          : String(filterVal).toLowerCase() === 'true' || filterVal === 1;
      if (op === 'eq') return val === targetBool;
      if (op === 'neq') return val !== targetBool;
      return this.evaluateTextOperator(String(val), op, filterVal);
    }
    if (
      op.startsWith('date_') ||
      ((op === 'gt' || op === 'gte' || op === 'lt' || op === 'lte') &&
        typeof val === 'string' &&
        parseTimestamp(val) !== null)
    ) {
      return this.evaluateDateOperator(val, op, filterVal, nowMs);
    }
    if (Array.isArray(val)) {
      const joined = val.join(', ');
      if (op === 'is_any_of') {
        const targets = Array.isArray(filterVal)
          ? filterVal.map(String)
          : filterVal != null
            ? [String(filterVal)]
            : [];
        return targets.some((t) => val.includes(t));
      }
      if (op === 'is_none_of') {
        const targets = Array.isArray(filterVal)
          ? filterVal.map(String)
          : filterVal != null
            ? [String(filterVal)]
            : [];
        return !targets.some((t) => val.includes(t));
      }
      return this.evaluateTextOperator(joined, op, filterVal);
    }

    // Numeric comparison fallback if formula is null and operator is gt/lt/etc.
    if (op === 'gt' || op === 'gte' || op === 'lt' || op === 'lte') {
      return false;
    }

    return this.evaluateTextOperator(
      typeof val === 'string' ? val : '',
      op,
      filterVal,
    );
  }

  private evaluateTextOperator(
    cellStr: string,
    op: BaseFilterCondition['operator'],
    filterVal: BaseFilterCondition['value'],
  ): boolean {
    if (op === 'is_empty') return cellStr.length === 0;
    if (op === 'is_not_empty') return cellStr.length > 0;

    const target = String(filterVal ?? '');
    const lowerCell = cellStr.toLowerCase();
    const lowerTarget = target.toLowerCase();

    switch (op) {
      case 'eq':
        return cellStr === target;
      case 'neq':
        return cellStr !== target;
      case 'contains':
        return lowerCell.includes(lowerTarget);
      case 'not_contains':
        return !lowerCell.includes(lowerTarget);
      case 'starts_with':
        return lowerCell.startsWith(lowerTarget);
      case 'ends_with':
        return lowerCell.endsWith(lowerTarget);
      case 'is_any_of': {
        const list = Array.isArray(filterVal)
          ? filterVal.map(String)
          : filterVal != null
            ? [String(filterVal)]
            : [];
        return list.includes(cellStr);
      }
      case 'is_none_of': {
        const list = Array.isArray(filterVal)
          ? filterVal.map(String)
          : filterVal != null
            ? [String(filterVal)]
            : [];
        return !list.includes(cellStr);
      }
      default:
        return false;
    }
  }

  private evaluateNumericOperator(
    cellNum: number | null,
    op: BaseFilterCondition['operator'],
    filterVal: BaseFilterCondition['value'],
  ): boolean {
    if (op === 'is_empty') return cellNum === null;
    if (op === 'is_not_empty') return cellNum !== null;

    const targetNum = parseFiniteFilterNumber(filterVal);
    if (targetNum === null) {
      return op === 'neq';
    }

    switch (op) {
      case 'eq':
        return cellNum !== null && cellNum === targetNum;
      case 'neq':
        return cellNum === null || cellNum !== targetNum;
      case 'gt':
        return cellNum !== null && cellNum > targetNum;
      case 'gte':
        return cellNum !== null && cellNum >= targetNum;
      case 'lt':
        return cellNum !== null && cellNum < targetNum;
      case 'lte':
        return cellNum !== null && cellNum <= targetNum;
      default:
        return false;
    }
  }

  private evaluateDateOperator(
    rawCellDate: unknown,
    op: BaseFilterCondition['operator'],
    filterVal: BaseFilterCondition['value'],
    nowMs: number,
  ): boolean {
    const parsedCell = parseTimestamp(rawCellDate);
    if (op === 'is_empty') return parsedCell === null;
    if (op === 'is_not_empty') return parsedCell !== null;

    if (!parsedCell) {
      return op === 'neq';
    }

    const cellDayKey = toUtcDateKey(parsedCell.ms);
    const todayKey = toUtcDateKey(nowMs);
    const todayStartMs = Date.parse(`${todayKey}T00:00:00.000Z`);

    switch (op) {
      case 'date_is_today':
        return cellDayKey === todayKey;
      case 'date_is_past':
        return parsedCell.dateOnly
          ? cellDayKey < todayKey
          : parsedCell.ms < nowMs;
      case 'date_is_future':
        return parsedCell.dateOnly
          ? cellDayKey > todayKey
          : parsedCell.ms > nowMs;
      case 'date_within_past_days': {
        const days = parseFiniteFilterNumber(filterVal);
        if (days === null || days < 0) return false;
        if (parsedCell.dateOnly) {
          return (
            parsedCell.ms >= todayStartMs - days * DAY_MS &&
            parsedCell.ms <= todayStartMs
          );
        }
        return parsedCell.ms >= nowMs - days * DAY_MS && parsedCell.ms <= nowMs;
      }
      case 'date_within_next_days': {
        const days = parseFiniteFilterNumber(filterVal);
        if (days === null || days < 0) return false;
        if (parsedCell.dateOnly) {
          return (
            parsedCell.ms >= todayStartMs &&
            parsedCell.ms <= todayStartMs + days * DAY_MS
          );
        }
        return parsedCell.ms >= nowMs && parsedCell.ms <= nowMs + days * DAY_MS;
      }
      default:
        break;
    }

    const parsedTarget = parseTimestamp(filterVal);
    if (!parsedTarget) {
      return op === 'neq';
    }

    const compareByDay = parsedTarget.dateOnly;
    const targetDayKey = toUtcDateKey(parsedTarget.ms);

    switch (op) {
      case 'eq':
        return compareByDay
          ? cellDayKey === targetDayKey
          : parsedCell.ms === parsedTarget.ms;
      case 'neq':
        return compareByDay
          ? cellDayKey !== targetDayKey
          : parsedCell.ms !== parsedTarget.ms;
      case 'gt':
        return compareByDay
          ? cellDayKey > targetDayKey
          : parsedCell.ms > parsedTarget.ms;
      case 'gte':
        return compareByDay
          ? cellDayKey >= targetDayKey
          : parsedCell.ms >= parsedTarget.ms;
      case 'lt':
        return compareByDay
          ? cellDayKey < targetDayKey
          : parsedCell.ms < parsedTarget.ms;
      case 'lte':
        return compareByDay
          ? cellDayKey <= targetDayKey
          : parsedCell.ms <= parsedTarget.ms;
      default:
        return false;
    }
  }

  private normalizeChoiceFilterTargets(
    options: readonly BaseSelectOption[],
    filterVal: BaseFilterCondition['value'],
  ): string[] {
    const rawList = Array.isArray(filterVal)
      ? filterVal.map(String)
      : filterVal != null && filterVal !== ''
        ? [String(filterVal)]
        : [];
    const resolved: string[] = [];
    for (const token of rawList) {
      const byId = options.find((o) => o.id === token);
      if (byId) {
        resolved.push(byId.id);
        continue;
      }
      const byName = options.find(
        (o) => o.name.trim().toLowerCase() === token.trim().toLowerCase(),
      );
      resolved.push(byName ? byName.id : token);
    }
    return resolved;
  }

  private resolveEntityArrayLabels(
    prop: IBaseProperty,
    ids: readonly string[],
    entityCtx: ResolvedEntityContext,
  ): string[] {
    if (ids.length === 0) return [];
    if (prop.type === 'multi_select') {
      const map = new Map(getChoiceOptions(prop).map((o) => [o.id, o.name]));
      return ids.map((id) => map.get(id) ?? id);
    }
    if (prop.type === 'person') {
      return ids.map((id) => entityCtx.userNamesById.get(id) ?? id);
    }
    if (prop.type === 'page') {
      return ids.map((id) => entityCtx.pageTitlesById.get(id) ?? id);
    }
    if (prop.type === 'relation') {
      return ids
        .map((id) => entityCtx.relationTitlesByRowId.get(id))
        .filter((t): t is string => Boolean(t));
    }
    return [...ids];
  }

  private sortEvaluatedRows(
    rows: readonly EvaluatedCandidateRow[],
    sorts: readonly BaseSortRule[],
    propertiesById: ReadonlyMap<string, IBaseProperty>,
    entityCtx: ResolvedEntityContext,
  ): EvaluatedCandidateRow[] {
    const validSorts = sorts.filter((s) => propertiesById.has(s.propertyId));

    return [...rows].sort((a, b) => {
      for (const rule of validSorts) {
        const prop = propertiesById.get(rule.propertyId)!;
        const cmp = this.compareRowsByProperty(
          a,
          b,
          prop,
          rule.direction,
          entityCtx,
        );
        if (cmp !== 0) {
          return cmp;
        }
      }
      const posCmp = compareAscii(a.record.position, b.record.position);
      if (posCmp !== 0) {
        return posCmp;
      }
      return compareAscii(a.record.id, b.record.id);
    });
  }

  private compareRowsByProperty(
    a: EvaluatedCandidateRow,
    b: EvaluatedCandidateRow,
    prop: IBaseProperty,
    direction: 'asc' | 'desc',
    entityCtx: ResolvedEntityContext,
  ): number {
    const sign = direction === 'desc' ? -1 : 1;

    if (prop.type === 'checkbox') {
      const av = Number(Boolean(a.record.cells[prop.id]));
      const bv = Number(Boolean(b.record.cells[prop.id]));
      return (av - bv) * sign;
    }

    const skA = this.extractSortKey(a, prop, entityCtx);
    const skB = this.extractSortKey(b, prop, entityCtx);

    // NULLS LAST regardless of ASC or DESC
    if (skA === null && skB === null) return 0;
    if (skA === null) return 1;
    if (skB === null) return -1;

    if (typeof skA === 'number' && typeof skB === 'number') {
      return (skA - skB) * sign;
    }

    const strA = String(skA);
    const strB = String(skB);
    const lowerCmp = compareAscii(strA.toLowerCase(), strB.toLowerCase());
    if (lowerCmp !== 0) {
      return lowerCmp * sign;
    }
    return compareAscii(strA, strB) * sign;
  }

  private extractSortKey(
    item: EvaluatedCandidateRow,
    prop: IBaseProperty,
    entityCtx: ResolvedEntityContext,
  ): number | string | null {
    const { record, computedCells } = item;
    switch (prop.type) {
      case 'number': {
        const v = record.cells[prop.id];
        return typeof v === 'number' && Number.isFinite(v) ? v : null;
      }
      case 'date':
      case 'created_time':
      case 'last_edited_time': {
        const raw =
          prop.type === 'created_time'
            ? record.createdAt
            : prop.type === 'last_edited_time'
              ? record.updatedAt
              : record.cells[prop.id];
        const parsed = parseTimestamp(raw);
        return parsed ? parsed.ms : null;
      }
      case 'select':
      case 'status': {
        const id = record.cells[prop.id];
        if (typeof id !== 'string' || !id) return null;
        const opt = getChoiceOptions(prop).find((o) => o.id === id);
        return opt ? opt.name : id;
      }
      case 'multi_select':
      case 'person':
      case 'page':
      case 'relation': {
        const ids = toStringArray(record.cells[prop.id]);
        if (ids.length === 0) return null;
        const labels = this.resolveEntityArrayLabels(prop, ids, entityCtx);
        return labels.length > 0 ? labels.join(', ') : null;
      }
      case 'created_by': {
        if (!record.creatorId) return null;
        return (
          entityCtx.userNamesById.get(record.creatorId) ?? record.creatorId
        );
      }
      case 'last_edited_by': {
        if (!record.lastUpdatedById) return null;
        return (
          entityCtx.userNamesById.get(record.lastUpdatedById) ??
          record.lastUpdatedById
        );
      }
      case 'formula': {
        const fv = computedCells[prop.id];
        if (fv === null || fv === undefined || isFormulaError(fv)) {
          return null;
        }
        if (typeof fv === 'number') {
          return Number.isFinite(fv) ? fv : null;
        }
        if (typeof fv === 'boolean') {
          return fv ? 1 : 0;
        }
        if (Array.isArray(fv)) {
          return fv.length > 0 ? fv.join(', ') : null;
        }
        return fv.length > 0 ? fv : null;
      }
      default: {
        const v = record.cells[prop.id];
        return typeof v === 'string' && v.length > 0 ? v : null;
      }
    }
  }

  private computeGroupSummaries(
    rows: readonly EvaluatedCandidateRow[],
    groupProp: IBaseProperty,
    entityCtx: ResolvedEntityContext,
  ): IBaseRowGroupSummary[] {
    if (groupProp.type === 'status' || groupProp.type === 'select') {
      const options = getChoiceOptions(groupProp);
      const counts = new Map<string, number>();
      let emptyCount = 0;

      for (const opt of options) {
        counts.set(opt.id, 0);
      }

      for (const item of rows) {
        const val = item.record.cells[groupProp.id];
        if (typeof val === 'string' && counts.has(val)) {
          counts.set(val, (counts.get(val) ?? 0) + 1);
        } else {
          emptyCount += 1;
        }
      }

      const summaries: IBaseRowGroupSummary[] = options.map((opt) => ({
        key: opt.id,
        label: opt.name,
        color: opt.color,
        count: counts.get(opt.id) ?? 0,
      }));

      if (emptyCount > 0) {
        summaries.push({
          key: '__empty__',
          label: `No ${groupProp.name}`,
          count: emptyCount,
        });
      }

      return summaries;
    }

    if (groupProp.type === 'checkbox') {
      let checked = 0;
      let unchecked = 0;
      for (const item of rows) {
        if (item.record.cells[groupProp.id]) {
          checked += 1;
        } else {
          unchecked += 1;
        }
      }
      return [
        { key: 'true', label: 'Checked', count: checked },
        { key: 'false', label: 'Unchecked', count: unchecked },
      ];
    }

    const buckets = new Map<
      string,
      { key: string; label: string; color?: BaseOptionColor; count: number }
    >();
    let emptyCount = 0;
    const multiOptionsMap =
      groupProp.type === 'multi_select'
        ? new Map(getChoiceOptions(groupProp).map((o) => [o.id, o]))
        : null;

    for (const item of rows) {
      if (
        groupProp.type === 'multi_select' ||
        groupProp.type === 'person' ||
        groupProp.type === 'page' ||
        groupProp.type === 'relation'
      ) {
        const ids = toStringArray(item.record.cells[groupProp.id]);
        if (ids.length === 0) {
          emptyCount += 1;
          continue;
        }
        for (const id of ids) {
          const existing = buckets.get(id);
          if (existing) {
            existing.count += 1;
          } else {
            const opt = multiOptionsMap?.get(id);
            const label =
              opt?.name ??
              this.resolveEntityArrayLabels(groupProp, [id], entityCtx)[0] ??
              id;
            buckets.set(id, {
              key: id,
              label,
              ...(opt?.color ? { color: opt.color } : {}),
              count: 1,
            });
          }
        }
        continue;
      }

      const keyVal = this.extractSortKey(item, groupProp, entityCtx);
      if (keyVal === null) {
        emptyCount += 1;
        continue;
      }
      const key = String(keyVal);
      const existing = buckets.get(key);
      if (existing) {
        existing.count += 1;
      } else {
        buckets.set(key, { key, label: key, count: 1 });
      }
    }

    const summaries = Array.from(buckets.values());
    if (emptyCount > 0) {
      summaries.push({
        key: '__empty__',
        label: `No ${groupProp.name}`,
        count: emptyCount,
      });
    }
    return summaries;
  }
}
