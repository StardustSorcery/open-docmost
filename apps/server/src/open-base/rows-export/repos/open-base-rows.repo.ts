import { Injectable, NotFoundException, Optional } from '@nestjs/common';
import { InjectKysely } from 'nestjs-kysely';
import { Expression, ExpressionBuilder, SqlBool, sql } from 'kysely';
import { PagePermissionRepo } from '@docmost/db/repos/page/page-permission.repo';
import type { DbInterface } from '@docmost/db/types/db.interface';
import type {
  KyselyDB,
  KyselyTransaction,
} from '@docmost/db/types/kysely.types';
import { dbOrTx, executeTx } from '@docmost/db/utils';
import {
  BASE_ROW_PAGE_ID_CELL_KEY,
  BaseCellPatchMap,
  BaseCellsMap,
  BaseFilterCondition,
  BaseFilterConjunction,
  BasePropertyType,
  BasePropertyTypeOptions,
  BaseSortRule,
  BaseViewConfig,
  BaseViewType,
  IBasePageSummary,
  IBaseProperty,
  IBaseUserSummary,
  IBaseView,
  ResolvedBaseAccess,
} from '../../open-base.interfaces';

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isUuid(value: string | null | undefined): value is string {
  return typeof value === 'string' && UUID_REGEX.test(value);
}

function escapeLikePattern(raw: string): string {
  return raw.replace(/[\\%_]/g, '\\$&');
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

function toIsoString(val: Date | string): string {
  if (val instanceof Date) {
    return val.toISOString();
  }
  return String(val);
}

function parseJsonObjectOrFallback(
  jsonText: string | null | undefined,
  fallback: unknown,
): Record<string, unknown> | null {
  if (typeof jsonText === 'string' && jsonText.length > 0) {
    try {
      const parsed = JSON.parse(jsonText);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
    } catch {
      return null;
    }
  }
  if (fallback && typeof fallback === 'object' && !Array.isArray(fallback)) {
    return fallback as Record<string, unknown>;
  }
  return null;
}

export interface BaseRowRecord {
  id: string;
  pageId: string;
  cells: BaseCellsMap;
  position: string;
  creatorId: string | null;
  lastUpdatedById: string | null;
  workspaceId: string;
  createdAt: Date | string;
  updatedAt: Date | string;
  deletedAt?: Date | string | null;
}

export interface InsertBaseRowParams {
  id?: string;
  pageId: string;
  workspaceId: string;
  cells: BaseCellsMap;
  position: string;
  creatorId: string | null;
  lastUpdatedById: string | null;
}

export interface SqlRowQueryParams {
  pageId: string;
  rowId?: string;
  propertiesById: ReadonlyMap<string, IBaseProperty>;
  filters: readonly BaseFilterCondition[];
  filterConjunction: BaseFilterConjunction;
  sorts: readonly BaseSortRule[];
  limit?: number;
  offset?: number;
}

export interface BasePageLookupRecord {
  id: string;
  slugId: string;
  title: string | null;
  spaceId: string;
  isBase: boolean;
}

export interface BodyPageIndicatorRecord {
  id: string;
  slugId: string;
  title: string | null;
  updatedAt: Date | string;
  hasContent: boolean;
  hasDirectRestriction: boolean;
}

export interface BodyPageFullRecord {
  id: string;
  slugId: string;
  title: string | null;
  icon: string | null;
  spaceId: string;
  spaceSlug: string | null;
  workspaceId: string;
  parentPageId: string | null;
  isBase: boolean;
  isLocked: boolean;
  content: Record<string, unknown> | null;
  textContent: string | null;
  createdAt: Date | string;
  updatedAt: Date | string;
  hasDirectRestriction: boolean;
}

export interface BodyPageSyncCandidateRecord {
  id: string;
  slugId: string;
  title: string | null;
  lastUpdatedById: string | null;
  workspaceId: string;
  basePageId: string;
  baseSchemaVersion: number;
  hasContent: boolean;
}

function sqlHasContentOnAliasP() {
  return sql<boolean>`(
    length(btrim(coalesce(p.text_content, ''))) > 0
    OR (
      jsonb_typeof(p.content->'content') = 'array'
      AND (
        jsonb_array_length(p.content->'content') > 1
        OR (
          jsonb_array_length(p.content->'content') = 1
          AND (
            coalesce(p.content->'content'->0->>'type', 'paragraph') NOT IN ('paragraph', 'heading')
            OR (
              jsonb_typeof(p.content->'content'->0->'content') = 'array'
              AND jsonb_array_length(p.content->'content'->0->'content') > 0
            )
          )
        )
      )
    )
  )`;
}

@Injectable()
export class OpenBaseRowsRepo {
  constructor(
    @InjectKysely() private readonly db: KyselyDB,
    @Optional() private readonly pagePermissionRepo?: PagePermissionRepo,
  ) {}

  async runInTransaction<T>(
    callback: (trx: KyselyTransaction) => Promise<T>,
    existingTrx?: KyselyTransaction,
  ): Promise<T> {
    return executeTx(this.db, callback, existingTrx);
  }

  async findAlivePropertiesByPageId(
    pageId: string,
    trx?: KyselyTransaction,
  ): Promise<IBaseProperty[]> {
    if (!isUuid(pageId)) {
      return [];
    }
    const records = await dbOrTx(this.db, trx)
      .selectFrom('baseProperties')
      .selectAll()
      .where('pageId', '=', pageId)
      .where('deletedAt', 'is', null)
      .orderBy(sql`position COLLATE "C"`, 'asc')
      .orderBy('id', 'asc')
      .execute();

    return records.map((r) => this.mapPropertyRecord(r));
  }

  async findAlivePropertyById(
    pageId: string,
    propertyId: string,
    trx?: KyselyTransaction,
  ): Promise<IBaseProperty | null> {
    if (!isUuid(pageId)) {
      return null;
    }
    const record = await dbOrTx(this.db, trx)
      .selectFrom('baseProperties')
      .selectAll()
      .where('pageId', '=', pageId)
      .where('id', '=', propertyId)
      .where('deletedAt', 'is', null)
      .executeTakeFirst();

    return record ? this.mapPropertyRecord(record) : null;
  }

  async findViewById(
    pageId: string,
    viewId: string,
    trx?: KyselyTransaction,
  ): Promise<IBaseView | null> {
    if (!isUuid(pageId) || !isUuid(viewId)) {
      return null;
    }
    const record = await dbOrTx(this.db, trx)
      .selectFrom('baseViews')
      .selectAll()
      .where('pageId', '=', pageId)
      .where('id', '=', viewId)
      .executeTakeFirst();

    if (!record) {
      return null;
    }
    return {
      id: record.id,
      pageId: record.pageId,
      name: record.name,
      type: record.type as BaseViewType,
      position: record.position,
      config: ((record.config as BaseViewConfig) ?? {}) as BaseViewConfig,
      workspaceId: record.workspaceId,
      creatorId: record.creatorId,
      createdAt: toIsoString(record.createdAt),
      updatedAt: toIsoString(record.updatedAt),
    };
  }

  async findAliveRowById(
    pageId: string,
    rowId: string,
    trx?: KyselyTransaction,
  ): Promise<BaseRowRecord | null> {
    if (!isUuid(pageId) || !isUuid(rowId)) {
      return null;
    }
    const record = await dbOrTx(this.db, trx)
      .selectFrom('baseRows')
      .selectAll()
      .select(sql<string>`cells::text`.as('cellsJsonText'))
      .where('pageId', '=', pageId)
      .where('id', '=', rowId)
      .where('deletedAt', 'is', null)
      .executeTakeFirst();

    return record ? this.mapRowRecord(record) : null;
  }

  async findAliveRowByIdForUpdate(
    pageId: string,
    rowId: string,
    trx: KyselyTransaction,
  ): Promise<BaseRowRecord | null> {
    if (!isUuid(pageId) || !isUuid(rowId)) {
      return null;
    }
    const record = await dbOrTx(this.db, trx)
      .selectFrom('baseRows')
      .selectAll()
      .select(sql<string>`cells::text`.as('cellsJsonText'))
      .where('pageId', '=', pageId)
      .where('id', '=', rowId)
      .where('deletedAt', 'is', null)
      .forUpdate()
      .executeTakeFirst();

    return record ? this.mapRowRecord(record) : null;
  }

  async findAliveRowsByIds(
    pageId: string,
    rowIds: readonly string[],
    trx?: KyselyTransaction,
  ): Promise<BaseRowRecord[]> {
    if (!isUuid(pageId)) {
      return [];
    }
    const validIds = rowIds.filter(isUuid);
    if (validIds.length === 0) {
      return [];
    }
    const records = await dbOrTx(this.db, trx)
      .selectFrom('baseRows')
      .selectAll()
      .select(sql<string>`cells::text`.as('cellsJsonText'))
      .where('pageId', '=', pageId)
      .where('id', 'in', validIds)
      .where('deletedAt', 'is', null)
      .orderBy(sql`position COLLATE "C"`, 'asc')
      .orderBy('id', 'asc')
      .execute();

    return records.map((r) => this.mapRowRecord(r));
  }

  async findAllAliveRowsForPage(
    pageId: string,
    opts?: { rowId?: string },
    trx?: KyselyTransaction,
  ): Promise<BaseRowRecord[]> {
    if (!isUuid(pageId)) {
      return [];
    }
    if (opts?.rowId !== undefined && !isUuid(opts.rowId)) {
      return [];
    }
    let query = dbOrTx(this.db, trx)
      .selectFrom('baseRows')
      .selectAll()
      .select(sql<string>`cells::text`.as('cellsJsonText'))
      .where('pageId', '=', pageId)
      .where('deletedAt', 'is', null);

    if (opts?.rowId) {
      query = query.where('id', '=', opts.rowId);
    }

    const records = await query
      .orderBy(sql`position COLLATE "C"`, 'asc')
      .orderBy('id', 'asc')
      .execute();

    return records.map((r) => this.mapRowRecord(r));
  }

  buildSqlRowQuery(params: SqlRowQueryParams, trx?: KyselyTransaction) {
    let query = dbOrTx(this.db, trx)
      .selectFrom('baseRows')
      .selectAll()
      .select(sql<string>`cells::text`.as('cellsJsonText'))
      .where('pageId', '=', params.pageId)
      .where('deletedAt', 'is', null);

    if (params.rowId) {
      query = query.where('id', '=', params.rowId);
    }

    query = this.applySqlFilters(
      query,
      params.filters,
      params.filterConjunction,
      params.propertiesById,
    );

    for (const sortRule of params.sorts) {
      const prop = params.propertiesById.get(sortRule.propertyId);
      if (!prop) {
        continue;
      }
      const dir = sortRule.direction === 'desc' ? 'desc' : 'asc';
      const sortExpr = this.buildSqlSortExpression(prop);
      if (sortExpr) {
        query = query.orderBy(
          dir === 'desc'
            ? sql`${sortExpr} DESC NULLS LAST`
            : sql`${sortExpr} ASC NULLS LAST`,
        );
      }
    }

    query = query
      .orderBy(sql`position COLLATE "C"`, 'asc')
      .orderBy('id', 'asc');

    if (typeof params.limit === 'number') {
      query = query.limit(params.limit);
    }
    if (typeof params.offset === 'number' && params.offset > 0) {
      query = query.offset(params.offset);
    }

    return query;
  }

  async queryRowsWithSqlPushdown(
    params: SqlRowQueryParams,
    trx?: KyselyTransaction,
  ): Promise<{ rows: BaseRowRecord[]; totalCount: number }> {
    if (!isUuid(params.pageId)) {
      return { rows: [], totalCount: 0 };
    }
    if (params.rowId !== undefined && !isUuid(params.rowId)) {
      return { rows: [], totalCount: 0 };
    }

    let countQuery = dbOrTx(this.db, trx)
      .selectFrom('baseRows')
      .select((eb) => eb.fn.countAll<number>().as('count'))
      .where('pageId', '=', params.pageId)
      .where('deletedAt', 'is', null);

    if (params.rowId) {
      countQuery = countQuery.where('id', '=', params.rowId);
    }

    countQuery = this.applySqlFilters(
      countQuery,
      params.filters,
      params.filterConjunction,
      params.propertiesById,
    );

    const [countRow, records] = await Promise.all([
      countQuery.executeTakeFirst(),
      this.buildSqlRowQuery(params, trx).execute(),
    ]);

    const totalCount = Number(countRow?.count ?? 0);
    return {
      rows: records.map((r) => this.mapRowRecord(r)),
      totalCount,
    };
  }

  async findNeighborPositions(
    pageId: string,
    opts: {
      afterRowId?: string | null;
      beforeRowId?: string | null;
      excludeRowId?: string;
    },
    trx?: KyselyTransaction,
  ): Promise<{ lowerPosition: string | null; upperPosition: string | null }> {
    const dbConn = dbOrTx(this.db, trx);

    if (opts.afterRowId && opts.beforeRowId) {
      const [afterRow, beforeRow] = await Promise.all([
        this.findAliveRowById(pageId, opts.afterRowId, trx),
        this.findAliveRowById(pageId, opts.beforeRowId, trx),
      ]);
      if (!afterRow || !beforeRow) {
        throw new NotFoundException('Reference row not found');
      }
      return {
        lowerPosition: afterRow.position,
        upperPosition: beforeRow.position,
      };
    }

    if (opts.afterRowId) {
      const afterRow = await this.findAliveRowById(
        pageId,
        opts.afterRowId,
        trx,
      );
      if (!afterRow) {
        throw new NotFoundException('Reference row not found');
      }
      let nextQuery = dbConn
        .selectFrom('baseRows')
        .select(['id', 'position'])
        .where('pageId', '=', pageId)
        .where('deletedAt', 'is', null)
        .where(
          sql<SqlBool>`(position COLLATE "C" > ${afterRow.position} COLLATE "C" OR (position COLLATE "C" = ${afterRow.position} COLLATE "C" AND id > ${afterRow.id}))`,
        );
      if (opts.excludeRowId && isUuid(opts.excludeRowId)) {
        nextQuery = nextQuery.where('id', '!=', opts.excludeRowId);
      }
      const nextNeighbor = await nextQuery
        .orderBy(sql`position COLLATE "C"`, 'asc')
        .orderBy('id', 'asc')
        .limit(1)
        .executeTakeFirst();

      return {
        lowerPosition: afterRow.position,
        upperPosition: nextNeighbor?.position ?? null,
      };
    }

    if (opts.beforeRowId) {
      const beforeRow = await this.findAliveRowById(
        pageId,
        opts.beforeRowId,
        trx,
      );
      if (!beforeRow) {
        throw new NotFoundException('Reference row not found');
      }
      let prevQuery = dbConn
        .selectFrom('baseRows')
        .select(['id', 'position'])
        .where('pageId', '=', pageId)
        .where('deletedAt', 'is', null)
        .where(
          sql<SqlBool>`(position COLLATE "C" < ${beforeRow.position} COLLATE "C" OR (position COLLATE "C" = ${beforeRow.position} COLLATE "C" AND id < ${beforeRow.id}))`,
        );
      if (opts.excludeRowId && isUuid(opts.excludeRowId)) {
        prevQuery = prevQuery.where('id', '!=', opts.excludeRowId);
      }
      const prevNeighbor = await prevQuery
        .orderBy(sql`position COLLATE "C"`, 'desc')
        .orderBy('id', 'desc')
        .limit(1)
        .executeTakeFirst();

      return {
        lowerPosition: prevNeighbor?.position ?? null,
        upperPosition: beforeRow.position,
      };
    }

    if (opts.afterRowId === null && !opts.beforeRowId) {
      let firstQuery = dbConn
        .selectFrom('baseRows')
        .select(['id', 'position'])
        .where('pageId', '=', pageId)
        .where('deletedAt', 'is', null);
      if (opts.excludeRowId && isUuid(opts.excludeRowId)) {
        firstQuery = firstQuery.where('id', '!=', opts.excludeRowId);
      }
      const firstRow = await firstQuery
        .orderBy(sql`position COLLATE "C"`, 'asc')
        .orderBy('id', 'asc')
        .limit(1)
        .executeTakeFirst();

      return {
        lowerPosition: null,
        upperPosition: firstRow?.position ?? null,
      };
    }

    let lastQuery = dbConn
      .selectFrom('baseRows')
      .select(['id', 'position'])
      .where('pageId', '=', pageId)
      .where('deletedAt', 'is', null);
    if (opts.excludeRowId && isUuid(opts.excludeRowId)) {
      lastQuery = lastQuery.where('id', '!=', opts.excludeRowId);
    }
    const lastRow = await lastQuery
      .orderBy(sql`position COLLATE "C"`, 'desc')
      .orderBy('id', 'desc')
      .limit(1)
      .executeTakeFirst();

    return {
      lowerPosition: lastRow?.position ?? null,
      upperPosition: null,
    };
  }

  async insertRow(
    params: InsertBaseRowParams,
    trx?: KyselyTransaction,
  ): Promise<BaseRowRecord> {
    const cellsJson = JSON.stringify(params.cells ?? {});
    const record = await dbOrTx(this.db, trx)
      .insertInto('baseRows')
      .values({
        ...(params.id ? { id: params.id } : {}),
        pageId: params.pageId,
        workspaceId: params.workspaceId,
        cells: sql`${cellsJson}::text::jsonb`,
        position: params.position,
        creatorId: params.creatorId,
        lastUpdatedById: params.lastUpdatedById,
      })
      .returningAll()
      .returning(sql<string>`cells::text`.as('cellsJsonText'))
      .executeTakeFirstOrThrow();

    return this.mapRowRecord(record);
  }

  buildAtomicPatchQuery(
    params: {
      pageId: string;
      rowId: string;
      patches: BaseCellPatchMap;
      userId: string | null;
    },
    trx?: KyselyTransaction,
  ) {
    const patchesJson = JSON.stringify(params.patches);
    return dbOrTx(this.db, trx)
      .updateTable('baseRows')
      .set({
        cells: sql`jsonb_set_many(cells, ${patchesJson}::text::jsonb)`,
        lastUpdatedById: params.userId,
        updatedAt: sql`now()`,
      })
      .where('id', '=', params.rowId)
      .where('pageId', '=', params.pageId)
      .where('deletedAt', 'is', null)
      .returningAll()
      .returning(sql<string>`cells::text`.as('cellsJsonText'));
  }

  async patchRowCellsAtomically(
    params: {
      pageId: string;
      rowId: string;
      patches: BaseCellPatchMap;
      userId: string | null;
    },
    trx?: KyselyTransaction,
  ): Promise<BaseRowRecord | null> {
    if (!isUuid(params.pageId) || !isUuid(params.rowId)) {
      return null;
    }
    const record = await this.buildAtomicPatchQuery(
      params,
      trx,
    ).executeTakeFirst();
    return record ? this.mapRowRecord(record) : null;
  }

  async updateRowPositionAndPatch(
    params: {
      pageId: string;
      rowId: string;
      position: string;
      patches?: BaseCellPatchMap;
      userId: string | null;
    },
    trx?: KyselyTransaction,
  ): Promise<BaseRowRecord | null> {
    if (!isUuid(params.pageId) || !isUuid(params.rowId)) {
      return null;
    }
    const hasPatches = params.patches && Object.keys(params.patches).length > 0;
    const patchesJson = hasPatches ? JSON.stringify(params.patches) : null;

    const record = await dbOrTx(this.db, trx)
      .updateTable('baseRows')
      .set({
        position: params.position,
        ...(patchesJson
          ? { cells: sql`jsonb_set_many(cells, ${patchesJson}::text::jsonb)` }
          : {}),
        lastUpdatedById: params.userId,
        updatedAt: sql`now()`,
      })
      .where('id', '=', params.rowId)
      .where('pageId', '=', params.pageId)
      .where('deletedAt', 'is', null)
      .returningAll()
      .returning(sql<string>`cells::text`.as('cellsJsonText'))
      .executeTakeFirst();

    return record ? this.mapRowRecord(record) : null;
  }

  async softDeleteRows(
    params: {
      pageId: string;
      rowIds: readonly string[];
      userId: string | null;
    },
    trx?: KyselyTransaction,
  ): Promise<string[]> {
    if (!isUuid(params.pageId)) {
      return [];
    }
    const validIds = params.rowIds.filter(isUuid);
    if (validIds.length === 0) {
      return [];
    }

    const deleted = await dbOrTx(this.db, trx)
      .updateTable('baseRows')
      .set({
        deletedAt: sql`now()`,
        lastUpdatedById: params.userId,
        updatedAt: sql`now()`,
      })
      .where('pageId', '=', params.pageId)
      .where('id', 'in', validIds)
      .where('deletedAt', 'is', null)
      .returning('id')
      .execute();

    return deleted.map((r) => r.id);
  }

  async findUsersByIds(
    workspaceId: string,
    userIds: readonly string[],
    trx?: KyselyTransaction,
  ): Promise<IBaseUserSummary[]> {
    if (!isUuid(workspaceId)) {
      return [];
    }
    const validIds = Array.from(new Set(userIds.filter(isUuid)));
    if (validIds.length === 0) {
      return [];
    }

    const users = await dbOrTx(this.db, trx)
      .selectFrom('users')
      .select(['id', 'name', 'avatarUrl'])
      .where('workspaceId', '=', workspaceId)
      .where('id', 'in', validIds)
      .execute();

    return users.map((u) => ({
      id: u.id,
      name: u.name,
      avatarUrl: u.avatarUrl ?? null,
    }));
  }

  async findPagesByIds(
    workspaceId: string,
    pageIds: readonly string[],
    trx?: KyselyTransaction,
  ): Promise<BasePageLookupRecord[]> {
    if (!isUuid(workspaceId)) {
      return [];
    }
    const validIds = Array.from(new Set(pageIds.filter(isUuid)));
    if (validIds.length === 0) {
      return [];
    }

    const pages = await dbOrTx(this.db, trx)
      .selectFrom('pages')
      .select(['id', 'slugId', 'title', 'spaceId', 'isBase'])
      .where('workspaceId', '=', workspaceId)
      .where('id', 'in', validIds)
      .where('deletedAt', 'is', null)
      .execute();

    return pages.map((p) => ({
      id: p.id,
      slugId: p.slugId,
      title: p.title ?? null,
      spaceId: p.spaceId,
      isBase: Boolean(p.isBase),
    }));
  }

  async findTargetRowsForRelation(
    workspaceId: string,
    targetPageId: string,
    rowIds: readonly string[],
    trx?: KyselyTransaction,
  ): Promise<BaseRowRecord[]> {
    if (!isUuid(workspaceId) || !isUuid(targetPageId)) {
      return [];
    }
    const validIds = Array.from(new Set(rowIds.filter(isUuid)));
    if (validIds.length === 0) {
      return [];
    }

    const records = await dbOrTx(this.db, trx)
      .selectFrom('baseRows')
      .selectAll()
      .select(sql<string>`cells::text`.as('cellsJsonText'))
      .where('workspaceId', '=', workspaceId)
      .where('pageId', '=', targetPageId)
      .where('id', 'in', validIds)
      .where('deletedAt', 'is', null)
      .execute();

    return records.map((r) => this.mapRowRecord(r));
  }

  async findReciprocalRelationProperties(
    workspaceId: string,
    targetPageId: string,
    trx?: KyselyTransaction,
  ): Promise<IBaseProperty[]> {
    if (!isUuid(workspaceId) || !isUuid(targetPageId)) {
      return [];
    }

    const records = await dbOrTx(this.db, trx)
      .selectFrom('baseProperties')
      .selectAll()
      .where('workspaceId', '=', workspaceId)
      .where('type', '=', 'relation')
      .where('deletedAt', 'is', null)
      .where(sql<SqlBool>`type_options->>'targetPageId' = ${targetPageId}`)
      .where(
        sql<SqlBool>`coalesce(type_options->>'syncedPropertyId', '') <> ''`,
      )
      .execute();

    return records.map((r) => this.mapPropertyRecord(r));
  }

  async findSpaceSlugById(
    spaceId: string,
    workspaceId: string,
    trx?: KyselyTransaction,
  ): Promise<string | null> {
    if (!isUuid(spaceId) || !isUuid(workspaceId)) {
      return null;
    }
    const row = await dbOrTx(this.db, trx)
      .selectFrom('spaces')
      .select(['slug'])
      .where('id', '=', spaceId)
      .where('workspaceId', '=', workspaceId)
      .where('deletedAt', 'is', null)
      .executeTakeFirst();

    return row?.slug ?? null;
  }

  async findAliveBodyPageIndicatorsByIds(
    params: {
      workspaceId: string;
      basePageId: string;
      pageIds: readonly string[];
    },
    trx?: KyselyTransaction,
  ): Promise<BodyPageIndicatorRecord[]> {
    if (!isUuid(params.workspaceId) || !isUuid(params.basePageId)) {
      return [];
    }
    const validIds = Array.from(new Set(params.pageIds.filter(isUuid)));
    if (validIds.length === 0) {
      return [];
    }

    const rows = await dbOrTx(this.db, trx)
      .selectFrom('pages as p')
      .select([
        'p.id as id',
        'p.slugId as slugId',
        'p.title as title',
        'p.updatedAt as updatedAt',
        sqlHasContentOnAliasP().as('hasContent'),
        sql<boolean>`EXISTS (SELECT 1 FROM page_access pa WHERE pa.page_id = p.id)`.as(
          'hasDirectRestriction',
        ),
      ])
      .where('p.workspaceId', '=', params.workspaceId)
      .where('p.parentPageId', '=', params.basePageId)
      .where('p.isBase', '=', false)
      .where('p.deletedAt', 'is', null)
      .where('p.id', 'in', validIds)
      .execute();

    return rows.map((r) => ({
      id: r.id,
      slugId: r.slugId,
      title: r.title ?? null,
      updatedAt: r.updatedAt,
      hasContent: Boolean(r.hasContent),
      hasDirectRestriction: Boolean(r.hasDirectRestriction),
    }));
  }

  async findAliveBodyPageById(
    params: {
      workspaceId: string;
      basePageId: string;
      bodyPageId: string;
    },
    trx?: KyselyTransaction,
  ): Promise<BodyPageFullRecord | null> {
    if (
      !isUuid(params.workspaceId) ||
      !isUuid(params.basePageId) ||
      !isUuid(params.bodyPageId)
    ) {
      return null;
    }

    const row = await dbOrTx(this.db, trx)
      .selectFrom('pages as p')
      .leftJoin('spaces as s', 's.id', 'p.spaceId')
      .select([
        'p.id as id',
        'p.slugId as slugId',
        'p.title as title',
        'p.icon as icon',
        'p.spaceId as spaceId',
        's.slug as spaceSlug',
        'p.workspaceId as workspaceId',
        'p.parentPageId as parentPageId',
        'p.isBase as isBase',
        'p.isLocked as isLocked',
        'p.content as content',
        sql<string | null>`p.content::text`.as('contentJsonText'),
        'p.textContent as textContent',
        'p.createdAt as createdAt',
        'p.updatedAt as updatedAt',
        sql<boolean>`EXISTS (SELECT 1 FROM page_access pa WHERE pa.page_id = p.id)`.as(
          'hasDirectRestriction',
        ),
      ])
      .where('p.id', '=', params.bodyPageId)
      .where('p.workspaceId', '=', params.workspaceId)
      .where('p.parentPageId', '=', params.basePageId)
      .where('p.isBase', '=', false)
      .where('p.deletedAt', 'is', null)
      .executeTakeFirst();

    if (!row) {
      return null;
    }

    return {
      id: row.id,
      slugId: row.slugId,
      title: row.title ?? null,
      icon: row.icon ?? null,
      spaceId: row.spaceId,
      spaceSlug: row.spaceSlug ?? null,
      workspaceId: row.workspaceId,
      parentPageId: row.parentPageId ?? null,
      isBase: Boolean(row.isBase),
      isLocked: Boolean(row.isLocked),
      content: parseJsonObjectOrFallback(row.contentJsonText, row.content),
      textContent: row.textContent ?? null,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
      hasDirectRestriction: Boolean(row.hasDirectRestriction),
    };
  }

  async findAlivePageByIdOrSlugForRowLookup(
    idOrSlug: string,
    workspaceId: string,
    trx?: KyselyTransaction,
  ): Promise<BodyPageFullRecord | null> {
    const trimmed = typeof idOrSlug === 'string' ? idOrSlug.trim() : '';
    if (!trimmed || !isUuid(workspaceId)) {
      return null;
    }

    let query = dbOrTx(this.db, trx)
      .selectFrom('pages as p')
      .leftJoin('spaces as s', 's.id', 'p.spaceId')
      .select([
        'p.id as id',
        'p.slugId as slugId',
        'p.title as title',
        'p.icon as icon',
        'p.spaceId as spaceId',
        's.slug as spaceSlug',
        'p.workspaceId as workspaceId',
        'p.parentPageId as parentPageId',
        'p.isBase as isBase',
        'p.isLocked as isLocked',
        'p.content as content',
        sql<string | null>`p.content::text`.as('contentJsonText'),
        'p.textContent as textContent',
        'p.createdAt as createdAt',
        'p.updatedAt as updatedAt',
        sql<boolean>`EXISTS (SELECT 1 FROM page_access pa WHERE pa.page_id = p.id)`.as(
          'hasDirectRestriction',
        ),
      ])
      .where('p.workspaceId', '=', workspaceId)
      .where('p.deletedAt', 'is', null);

    if (isUuid(trimmed)) {
      query = query.where('p.id', '=', trimmed);
    } else {
      query = query.where('p.slugId', '=', trimmed);
    }

    const row = await query.executeTakeFirst();
    if (!row) {
      return null;
    }

    return {
      id: row.id,
      slugId: row.slugId,
      title: row.title ?? null,
      icon: row.icon ?? null,
      spaceId: row.spaceId,
      spaceSlug: row.spaceSlug ?? null,
      workspaceId: row.workspaceId,
      parentPageId: row.parentPageId ?? null,
      isBase: Boolean(row.isBase),
      isLocked: Boolean(row.isLocked),
      content: parseJsonObjectOrFallback(row.contentJsonText, row.content),
      textContent: row.textContent ?? null,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
      hasDirectRestriction: Boolean(row.hasDirectRestriction),
    };
  }

  async findAliveRowByBodyPageId(
    basePageId: string,
    bodyPageId: string,
    workspaceId: string,
    trx?: KyselyTransaction,
  ): Promise<BaseRowRecord | null> {
    if (!isUuid(basePageId) || !isUuid(bodyPageId) || !isUuid(workspaceId)) {
      return null;
    }

    const record = await dbOrTx(this.db, trx)
      .selectFrom('baseRows')
      .selectAll()
      .select(sql<string>`cells::text`.as('cellsJsonText'))
      .where('pageId', '=', basePageId)
      .where('workspaceId', '=', workspaceId)
      .where('deletedAt', 'is', null)
      .where(sql<SqlBool>`cells->>${BASE_ROW_PAGE_ID_CELL_KEY} = ${bodyPageId}`)
      .orderBy(sql`position COLLATE "C"`, 'asc')
      .orderBy('id', 'asc')
      .limit(1)
      .executeTakeFirst();

    return record ? this.mapRowRecord(record) : null;
  }

  async findAliveRowsLinkingBodyPage(
    basePageId: string,
    bodyPageId: string,
    workspaceId: string,
    trx?: KyselyTransaction,
  ): Promise<BaseRowRecord[]> {
    if (!isUuid(basePageId) || !isUuid(bodyPageId) || !isUuid(workspaceId)) {
      return [];
    }

    const records = await dbOrTx(this.db, trx)
      .selectFrom('baseRows')
      .selectAll()
      .select(sql<string>`cells::text`.as('cellsJsonText'))
      .where('pageId', '=', basePageId)
      .where('workspaceId', '=', workspaceId)
      .where('deletedAt', 'is', null)
      .where(sql<SqlBool>`cells->>${BASE_ROW_PAGE_ID_CELL_KEY} = ${bodyPageId}`)
      .orderBy(sql`position COLLATE "C"`, 'asc')
      .orderBy('id', 'asc')
      .execute();

    return records.map((r) => this.mapRowRecord(r));
  }

  async syncAliveBodyPageTitle(
    params: {
      workspaceId: string;
      basePageId: string;
      bodyPageId: string;
      nextTitle: string;
      userId: string;
    },
    trx?: KyselyTransaction,
  ): Promise<boolean> {
    if (
      !isUuid(params.workspaceId) ||
      !isUuid(params.basePageId) ||
      !isUuid(params.bodyPageId)
    ) {
      return false;
    }

    const updated = await dbOrTx(this.db, trx)
      .updateTable('pages')
      .set({
        title: params.nextTitle,
        lastUpdatedById: params.userId,
        updatedAt: sql`now()` as any,
      })
      .where('id', '=', params.bodyPageId)
      .where('parentPageId', '=', params.basePageId)
      .where('workspaceId', '=', params.workspaceId)
      .where('isBase', '=', false)
      .where('deletedAt', 'is', null)
      .where(sql<SqlBool>`title IS DISTINCT FROM ${params.nextTitle}`)
      .returning('id')
      .executeTakeFirst();

    return Boolean(updated);
  }

  async findVerifiedAliveChildBodyPageIds(
    params: {
      workspaceId: string;
      basePageId: string;
      pageIds: readonly string[];
    },
    trx?: KyselyTransaction,
  ): Promise<string[]> {
    if (!isUuid(params.workspaceId) || !isUuid(params.basePageId)) {
      return [];
    }
    const validIds = Array.from(new Set(params.pageIds.filter(isUuid)));
    if (validIds.length === 0) {
      return [];
    }

    const rows = await dbOrTx(this.db, trx)
      .selectFrom('pages')
      .select(['id'])
      .where('workspaceId', '=', params.workspaceId)
      .where('parentPageId', '=', params.basePageId)
      .where('isBase', '=', false)
      .where('deletedAt', 'is', null)
      .where('id', 'in', validIds)
      .execute();

    return rows.map((r) => r.id);
  }

  async findBodyPagesWithParentBaseForSync(
    pageIds: readonly string[],
    workspaceId?: string,
  ): Promise<BodyPageSyncCandidateRecord[]> {
    const cleaned = Array.from(
      new Set(
        pageIds
          .filter((id): id is string => typeof id === 'string')
          .map((id) => id.trim())
          .filter((id) => id.length > 0),
      ),
    );
    if (cleaned.length === 0) {
      return [];
    }

    const uuidList = cleaned.filter(isUuid);
    const slugList = cleaned.filter((id) => !isUuid(id));

    let query = this.db
      .selectFrom('pages as p')
      .innerJoin('pages as bp', 'bp.id', 'p.parentPageId')
      .select([
        'p.id as id',
        'p.slugId as slugId',
        'p.title as title',
        'p.lastUpdatedById as lastUpdatedById',
        'p.workspaceId as workspaceId',
        'bp.id as basePageId',
        'bp.baseSchemaVersion as baseSchemaVersion',
        sqlHasContentOnAliasP().as('hasContent'),
      ])
      .where('p.deletedAt', 'is', null)
      .where('p.isBase', '=', false)
      .where('bp.deletedAt', 'is', null)
      .where('bp.isBase', '=', true)
      .whereRef('bp.workspaceId', '=', 'p.workspaceId');

    if (workspaceId && isUuid(workspaceId)) {
      query = query.where('p.workspaceId', '=', workspaceId);
    }

    if (uuidList.length > 0 && slugList.length > 0) {
      query = query.where((eb) =>
        eb.or([eb('p.id', 'in', uuidList), eb('p.slugId', 'in', slugList)]),
      );
    } else if (uuidList.length > 0) {
      query = query.where('p.id', 'in', uuidList);
    } else {
      query = query.where('p.slugId', 'in', slugList);
    }

    const rows = await query.execute();
    return rows.map((r) => ({
      id: r.id,
      slugId: r.slugId,
      title: r.title ?? null,
      lastUpdatedById: r.lastUpdatedById ?? null,
      workspaceId: r.workspaceId,
      basePageId: r.basePageId,
      baseSchemaVersion: Number(r.baseSchemaVersion ?? 1),
      hasContent: Boolean(r.hasContent),
    }));
  }

  async findAliveRowsByLinkedBodyPageIds(
    pageIds: readonly string[],
    workspaceId?: string,
  ): Promise<
    Array<{
      row: BaseRowRecord;
      basePageId: string;
      baseSchemaVersion: number;
    }>
  > {
    const validIds = Array.from(new Set(pageIds.filter(isUuid)));
    if (validIds.length === 0) {
      return [];
    }

    let query = this.db
      .selectFrom('baseRows as br')
      .innerJoin('pages as bp', 'bp.id', 'br.pageId')
      .select([
        'br.id as id',
        'br.pageId as pageId',
        'br.cells as cells',
        sql<string>`br.cells::text`.as('cellsJsonText'),
        'br.position as position',
        'br.creatorId as creatorId',
        'br.lastUpdatedById as lastUpdatedById',
        'br.workspaceId as workspaceId',
        'br.createdAt as createdAt',
        'br.updatedAt as updatedAt',
        'br.deletedAt as deletedAt',
        'bp.baseSchemaVersion as baseSchemaVersion',
      ])
      .where('br.deletedAt', 'is', null)
      .where('bp.deletedAt', 'is', null)
      .where('bp.isBase', '=', true)
      .where(
        sql<SqlBool>`(br.cells->>${BASE_ROW_PAGE_ID_CELL_KEY}) IN (${sql.join(validIds)})`,
      );

    if (workspaceId && isUuid(workspaceId)) {
      query = query.where('br.workspaceId', '=', workspaceId);
    }

    const rows = await query.execute();
    return rows.map((r) => ({
      row: this.mapRowRecord(r),
      basePageId: r.pageId,
      baseSchemaVersion: Number(r.baseSchemaVersion ?? 1),
    }));
  }

  async findActiveSpaceMembersForRowContext(
    spaceId: string,
    workspaceId: string,
  ): Promise<IBaseUserSummary[]> {
    if (!isUuid(spaceId) || !isUuid(workspaceId)) {
      return [];
    }

    const directQuery = this.db
      .selectFrom('spaceMembers')
      .innerJoin('users', 'users.id', 'spaceMembers.userId')
      .select([
        'users.id as id',
        'users.name as name',
        'users.avatarUrl as avatarUrl',
        'users.email as email',
      ])
      .where('spaceMembers.spaceId', '=', spaceId)
      .where('spaceMembers.deletedAt', 'is', null)
      .where('users.workspaceId', '=', workspaceId)
      .where('users.deletedAt', 'is', null)
      .where('users.deactivatedAt', 'is', null);

    const groupQuery = this.db
      .selectFrom('spaceMembers')
      .innerJoin('groupUsers', 'groupUsers.groupId', 'spaceMembers.groupId')
      .innerJoin('users', 'users.id', 'groupUsers.userId')
      .select([
        'users.id as id',
        'users.name as name',
        'users.avatarUrl as avatarUrl',
        'users.email as email',
      ])
      .where('spaceMembers.spaceId', '=', spaceId)
      .where('spaceMembers.deletedAt', 'is', null)
      .where('users.workspaceId', '=', workspaceId)
      .where('users.deletedAt', 'is', null)
      .where('users.deactivatedAt', 'is', null);

    const rows = await directQuery.union(groupQuery).execute();
    const sorted = rows.sort((a, b) =>
      (a.name ?? '').localeCompare(b.name ?? ''),
    );

    return sorted.map((u) => ({
      id: u.id,
      name: u.name ?? '',
      avatarUrl: u.avatarUrl ?? null,
      email: u.email,
    }));
  }

  async findAccessibleSpacePagesForRowContext(
    spaceId: string,
    workspaceId: string,
    userId: string,
    limit: number = 200,
  ): Promise<IBasePageSummary[]> {
    if (!isUuid(spaceId) || !isUuid(workspaceId) || !isUuid(userId)) {
      return [];
    }

    const candidates = await this.db
      .selectFrom('pages')
      .select(['id', 'slugId', 'title', 'icon', 'spaceId', 'isBase'])
      .where('spaceId', '=', spaceId)
      .where('workspaceId', '=', workspaceId)
      .where('deletedAt', 'is', null)
      .orderBy('updatedAt', 'desc')
      .limit(limit * 2)
      .execute();

    if (candidates.length === 0) {
      return [];
    }

    let allowedSet: Set<string>;
    if (this.pagePermissionRepo) {
      const accessibleIds =
        await this.pagePermissionRepo.filterAccessiblePageIds({
          pageIds: candidates.map((p) => p.id),
          userId,
          spaceId,
        });
      allowedSet = new Set(accessibleIds);
    } else {
      allowedSet = new Set(candidates.map((p) => p.id));
    }

    return candidates
      .filter((p) => allowedSet.has(p.id))
      .slice(0, limit)
      .map((p) => ({
        id: p.id,
        slugId: p.slugId,
        title: p.title ?? null,
        icon: p.icon ?? null,
        spaceId: p.spaceId,
        isBase: Boolean(p.isBase),
      }));
  }

  async findReferencedUserIdsInBaseRows(
    pageId: string,
    personPropertyIds: readonly string[],
  ): Promise<string[]> {
    if (!isUuid(pageId)) {
      return [];
    }

    const rows = await this.db
      .selectFrom('baseRows')
      .select([
        'creatorId',
        'lastUpdatedById',
        'cells',
        sql<string>`cells::text`.as('cellsJsonText'),
      ])
      .where('pageId', '=', pageId)
      .where('deletedAt', 'is', null)
      .execute();

    const userIds = new Set<string>();
    for (const row of rows) {
      if (row.creatorId && isUuid(row.creatorId)) {
        userIds.add(row.creatorId);
      }
      if (row.lastUpdatedById && isUuid(row.lastUpdatedById)) {
        userIds.add(row.lastUpdatedById);
      }
      const cells =
        parseJsonObjectOrFallback(row.cellsJsonText, row.cells) ?? {};
      for (const propId of personPropertyIds) {
        const val = cells[propId];
        if (Array.isArray(val)) {
          for (const id of val) {
            if (typeof id === 'string' && isUuid(id)) {
              userIds.add(id);
            }
          }
        }
      }
    }

    return Array.from(userIds);
  }

  async findPublicUserSummariesByIds(
    userIds: readonly string[],
    workspaceId: string,
  ): Promise<IBaseUserSummary[]> {
    if (!isUuid(workspaceId)) {
      return [];
    }
    const validIds = Array.from(new Set(userIds.filter(isUuid)));
    if (validIds.length === 0) {
      return [];
    }

    const rows = await this.db
      .selectFrom('users')
      .select(['id', 'name', 'avatarUrl'])
      .where('workspaceId', '=', workspaceId)
      .where('deletedAt', 'is', null)
      .where('id', 'in', validIds)
      .orderBy('name', 'asc')
      .execute();

    // Strictly omit email on public share / public space responses
    return rows.map((u) => ({
      id: u.id,
      name: u.name ?? '',
      avatarUrl: u.avatarUrl ?? null,
    }));
  }

  async findPublicAccessiblePagesForRowContext(
    access: ResolvedBaseAccess,
    workspaceId: string,
    limit: number = 200,
  ): Promise<IBasePageSummary[]> {
    if (!isUuid(workspaceId)) {
      return [];
    }

    if (access.share?.pageId) {
      if (!access.share.includeSubPages) {
        const targetIds = Array.from(
          new Set([access.share.pageId, access.page.id]),
        );
        const rows = await this.db
          .selectFrom('pages')
          .leftJoin('pageAccess', 'pageAccess.pageId', 'pages.id')
          .select([
            'pages.id',
            'pages.slugId',
            'pages.title',
            'pages.icon',
            'pages.spaceId',
            'pages.isBase',
          ])
          .where('pages.id', 'in', targetIds)
          .where('pages.workspaceId', '=', workspaceId)
          .where('pages.deletedAt', 'is', null)
          .where('pageAccess.id', 'is', null)
          .limit(limit)
          .execute();

        return rows.map((p) => ({
          id: p.id,
          slugId: p.slugId,
          title: p.title ?? null,
          icon: p.icon ?? null,
          spaceId: p.spaceId,
          isBase: Boolean(p.isBase),
        }));
      }

      const subtreeRows = await this.db
        .withRecursive('share_subtree', (cte) =>
          cte
            .selectFrom('pages')
            .leftJoin('pageAccess', 'pageAccess.pageId', 'pages.id')
            .select([
              'pages.id',
              'pages.slugId',
              'pages.title',
              'pages.icon',
              'pages.spaceId',
              'pages.isBase',
              sql<boolean>`page_access.id IS NOT NULL`.as('isRestricted'),
            ])
            .where('pages.id', '=', access.share!.pageId!)
            .where('pages.workspaceId', '=', workspaceId)
            .where('pages.deletedAt', 'is', null)
            .unionAll((union) =>
              union
                .selectFrom('pages as p')
                .innerJoin('share_subtree as st', 'p.parentPageId', 'st.id')
                .leftJoin('pageAccess', 'pageAccess.pageId', 'p.id')
                .select([
                  'p.id',
                  'p.slugId',
                  'p.title',
                  'p.icon',
                  'p.spaceId',
                  'p.isBase',
                  sql<boolean>`page_access.id IS NOT NULL`.as('isRestricted'),
                ])
                .where('p.deletedAt', 'is', null)
                .where('st.isRestricted', '=', false),
            ),
        )
        .selectFrom('share_subtree')
        .select(['id', 'slugId', 'title', 'icon', 'spaceId', 'isBase'])
        .where('isRestricted', '=', false)
        .limit(limit)
        .execute();

      return subtreeRows.map((p) => ({
        id: p.id,
        slugId: p.slugId,
        title: p.title ?? null,
        icon: p.icon ?? null,
        spaceId: p.spaceId,
        isBase: Boolean(p.isBase),
      }));
    }

    if (access.publicSpaceId) {
      const spaceRows = await this.db
        .withRecursive('public_space_tree', (cte) =>
          cte
            .selectFrom('pages')
            .leftJoin('pageAccess', 'pageAccess.pageId', 'pages.id')
            .select([
              'pages.id',
              'pages.slugId',
              'pages.title',
              'pages.icon',
              'pages.spaceId',
              'pages.isBase',
              sql<boolean>`page_access.id IS NOT NULL`.as('isRestricted'),
            ])
            .where('pages.spaceId', '=', access.page.spaceId)
            .where('pages.workspaceId', '=', workspaceId)
            .where('pages.parentPageId', 'is', null)
            .where('pages.deletedAt', 'is', null)
            .unionAll((union) =>
              union
                .selectFrom('pages as p')
                .innerJoin(
                  'public_space_tree as pst',
                  'p.parentPageId',
                  'pst.id',
                )
                .leftJoin('pageAccess', 'pageAccess.pageId', 'p.id')
                .select([
                  'p.id',
                  'p.slugId',
                  'p.title',
                  'p.icon',
                  'p.spaceId',
                  'p.isBase',
                  sql<boolean>`page_access.id IS NOT NULL`.as('isRestricted'),
                ])
                .where('p.deletedAt', 'is', null)
                .where('pst.isRestricted', '=', false),
            ),
        )
        .selectFrom('public_space_tree')
        .select(['id', 'slugId', 'title', 'icon', 'spaceId', 'isBase'])
        .where('isRestricted', '=', false)
        .limit(limit)
        .execute();

      return spaceRows.map((p) => ({
        id: p.id,
        slugId: p.slugId,
        title: p.title ?? null,
        icon: p.icon ?? null,
        spaceId: p.spaceId,
        isBase: Boolean(p.isBase),
      }));
    }

    return [];
  }

  private applySqlFilters<TQuery extends { where: any }>(
    query: TQuery,
    filters: readonly BaseFilterCondition[],
    conjunction: BaseFilterConjunction,
    propertiesById: ReadonlyMap<string, IBaseProperty>,
  ): TQuery {
    const validFilters = filters.filter((f) =>
      propertiesById.has(f.propertyId),
    );
    if (validFilters.length === 0) {
      return query;
    }

    return query.where((eb: ExpressionBuilder<DbInterface, 'baseRows'>) => {
      const expressions: Expression<SqlBool>[] = [];
      for (const cond of validFilters) {
        const prop = propertiesById.get(cond.propertyId);
        if (!prop) continue;
        const expr = this.buildSqlFilterExpression(eb, prop, cond);
        if (expr) {
          expressions.push(expr);
        }
      }
      if (expressions.length === 0) {
        return sql<SqlBool>`TRUE`;
      }
      return conjunction === 'or' ? eb.or(expressions) : eb.and(expressions);
    });
  }

  private buildSqlFilterExpression(
    _eb: ExpressionBuilder<DbInterface, 'baseRows'>,
    prop: IBaseProperty,
    cond: BaseFilterCondition,
  ): Expression<SqlBool> | null {
    const op = cond.operator;
    const val = cond.value;

    if (
      prop.type === 'text' ||
      prop.type === 'url' ||
      prop.type === 'email' ||
      prop.type === 'select' ||
      prop.type === 'status'
    ) {
      const cellExpr = sql`base_cell_text(cells, ${prop.id})`;
      switch (op) {
        case 'is_empty':
          return sql<SqlBool>`coalesce(${cellExpr}, '') = ''`;
        case 'is_not_empty':
          return sql<SqlBool>`coalesce(${cellExpr}, '') <> ''`;
        case 'eq':
          return sql<SqlBool>`coalesce(${cellExpr}, '') = ${String(val ?? '')}`;
        case 'neq':
          return sql<SqlBool>`coalesce(${cellExpr}, '') <> ${String(val ?? '')}`;
        case 'contains':
          return sql<SqlBool>`coalesce(${cellExpr}, '') ILIKE ${'%' + escapeLikePattern(String(val ?? '')) + '%'} ESCAPE '\\'`;
        case 'not_contains':
          return sql<SqlBool>`coalesce(${cellExpr}, '') NOT ILIKE ${'%' + escapeLikePattern(String(val ?? '')) + '%'} ESCAPE '\\'`;
        case 'starts_with':
          return sql<SqlBool>`coalesce(${cellExpr}, '') ILIKE ${escapeLikePattern(String(val ?? '')) + '%'} ESCAPE '\\'`;
        case 'ends_with':
          return sql<SqlBool>`coalesce(${cellExpr}, '') ILIKE ${'%' + escapeLikePattern(String(val ?? ''))} ESCAPE '\\'`;
        case 'is_any_of': {
          const list = Array.isArray(val)
            ? val.map(String)
            : val != null
              ? [String(val)]
              : [];
          if (list.length === 0) return sql<SqlBool>`FALSE`;
          return sql<SqlBool>`${cellExpr} = ANY(${list}::text[])`;
        }
        case 'is_none_of': {
          const list = Array.isArray(val)
            ? val.map(String)
            : val != null
              ? [String(val)]
              : [];
          if (list.length === 0) return sql<SqlBool>`TRUE`;
          return sql<SqlBool>`(${cellExpr} IS NULL OR NOT (${cellExpr} = ANY(${list}::text[])))`;
        }
        default:
          return null;
      }
    }

    if (prop.type === 'number') {
      const numExpr = sql`base_cell_numeric(cells, ${prop.id})`;
      if (op === 'is_empty') return sql<SqlBool>`${numExpr} IS NULL`;
      if (op === 'is_not_empty') return sql<SqlBool>`${numExpr} IS NOT NULL`;
      const numVal = parseFiniteFilterNumber(val);
      if (numVal === null) {
        return op === 'neq' ? sql<SqlBool>`TRUE` : sql<SqlBool>`FALSE`;
      }
      switch (op) {
        case 'eq':
          return sql<SqlBool>`${numExpr} = ${numVal}`;
        case 'neq':
          return sql<SqlBool>`${numExpr} IS DISTINCT FROM ${numVal}`;
        case 'gt':
          return sql<SqlBool>`${numExpr} > ${numVal}`;
        case 'gte':
          return sql<SqlBool>`${numExpr} >= ${numVal}`;
        case 'lt':
          return sql<SqlBool>`${numExpr} < ${numVal}`;
        case 'lte':
          return sql<SqlBool>`${numExpr} <= ${numVal}`;
        default:
          return null;
      }
    }

    if (prop.type === 'checkbox') {
      const boolExpr = sql`coalesce(base_cell_bool(cells, ${prop.id}), false)`;
      if (op === 'is_empty') return sql<SqlBool>`${boolExpr} = false`;
      if (op === 'is_not_empty') return sql<SqlBool>`${boolExpr} = true`;
      const targetBool =
        typeof val === 'boolean'
          ? val
          : String(val).toLowerCase() === 'true' || val === 1;
      if (op === 'eq') return sql<SqlBool>`${boolExpr} = ${targetBool}`;
      if (op === 'neq') return sql<SqlBool>`${boolExpr} <> ${targetBool}`;
      return null;
    }

    if (
      prop.type === 'date' ||
      prop.type === 'created_time' ||
      prop.type === 'last_edited_time'
    ) {
      const tsExpr =
        prop.type === 'created_time'
          ? sql`created_at`
          : prop.type === 'last_edited_time'
            ? sql`updated_at`
            : sql`base_cell_timestamptz(cells, ${prop.id})`;
      if (op === 'is_empty') return sql<SqlBool>`${tsExpr} IS NULL`;
      if (op === 'is_not_empty') return sql<SqlBool>`${tsExpr} IS NOT NULL`;
      const strVal = typeof val === 'string' ? val : String(val ?? '');
      switch (op) {
        case 'eq':
          return sql<SqlBool>`${tsExpr} = ${strVal}::timestamptz`;
        case 'neq':
          return sql<SqlBool>`${tsExpr} IS DISTINCT FROM ${strVal}::timestamptz`;
        case 'gt':
          return sql<SqlBool>`${tsExpr} > ${strVal}::timestamptz`;
        case 'gte':
          return sql<SqlBool>`${tsExpr} >= ${strVal}::timestamptz`;
        case 'lt':
          return sql<SqlBool>`${tsExpr} < ${strVal}::timestamptz`;
        case 'lte':
          return sql<SqlBool>`${tsExpr} <= ${strVal}::timestamptz`;
        default:
          return null;
      }
    }

    if (
      prop.type === 'multi_select' ||
      prop.type === 'person' ||
      prop.type === 'page' ||
      prop.type === 'relation'
    ) {
      const arrExpr = sql`base_cell_array(cells, ${prop.id})`;
      if (op === 'is_empty') {
        return sql<SqlBool>`(${arrExpr} IS NULL OR jsonb_typeof(${arrExpr}) <> 'array' OR jsonb_array_length(${arrExpr}) = 0)`;
      }
      if (op === 'is_not_empty') {
        return sql<SqlBool>`(jsonb_typeof(${arrExpr}) = 'array' AND jsonb_array_length(${arrExpr}) > 0)`;
      }
      const list = Array.isArray(val)
        ? val.map(String)
        : val != null
          ? [String(val)]
          : [];
      if (op === 'is_any_of' || op === 'contains' || op === 'eq') {
        if (list.length === 0) return sql<SqlBool>`FALSE`;
        return sql<SqlBool>`(jsonb_typeof(${arrExpr}) = 'array' AND jsonb_exists_any(${arrExpr}, ${list}::text[]))`;
      }
      if (op === 'is_none_of' || op === 'not_contains' || op === 'neq') {
        if (list.length === 0) return sql<SqlBool>`TRUE`;
        return sql<SqlBool>`(${arrExpr} IS NULL OR jsonb_typeof(${arrExpr}) <> 'array' OR NOT jsonb_exists_any(${arrExpr}, ${list}::text[]))`;
      }
      return null;
    }

    if (prop.type === 'created_by' || prop.type === 'last_edited_by') {
      const colExpr =
        prop.type === 'created_by' ? sql`creator_id` : sql`last_updated_by_id`;
      if (op === 'is_empty') return sql<SqlBool>`${colExpr} IS NULL`;
      if (op === 'is_not_empty') return sql<SqlBool>`${colExpr} IS NOT NULL`;
      if (op === 'eq' && typeof val === 'string' && isUuid(val)) {
        return sql<SqlBool>`${colExpr} = ${val}::uuid`;
      }
      if (op === 'neq' && typeof val === 'string' && isUuid(val)) {
        return sql<SqlBool>`${colExpr} IS DISTINCT FROM ${val}::uuid`;
      }
    }

    return null;
  }

  private buildSqlSortExpression(prop: IBaseProperty) {
    switch (prop.type) {
      case 'text':
      case 'url':
      case 'email':
        return sql`nullif(base_cell_text(cells, ${prop.id}), '')`;
      case 'number':
        return sql`base_cell_numeric(cells, ${prop.id})`;
      case 'checkbox':
        return sql`coalesce(base_cell_bool(cells, ${prop.id}), false)`;
      case 'date':
        return sql`base_cell_timestamptz(cells, ${prop.id})`;
      case 'created_time':
        return sql`created_at`;
      case 'last_edited_time':
        return sql`updated_at`;
      default:
        return null;
    }
  }

  private mapPropertyRecord(r: {
    id: string;
    pageId: string;
    name: string;
    type: string;
    position: string;
    typeOptions: unknown;
    isPrimary: boolean;
    schemaVersion: number;
    workspaceId: string;
    createdAt: Date | string;
    updatedAt: Date | string;
  }): IBaseProperty {
    return {
      id: r.id,
      pageId: r.pageId,
      name: r.name,
      type: r.type as BasePropertyType,
      position: r.position,
      typeOptions: (r.typeOptions as BasePropertyTypeOptions) ?? null,
      isPrimary: Boolean(r.isPrimary),
      schemaVersion: Number(r.schemaVersion ?? 1),
      workspaceId: r.workspaceId,
      createdAt: toIsoString(r.createdAt),
      updatedAt: toIsoString(r.updatedAt),
    };
  }

  private mapRowRecord(r: {
    id: string;
    pageId: string;
    cells: unknown;
    cellsJsonText?: string | null;
    position: string;
    creatorId: string | null;
    lastUpdatedById: string | null;
    workspaceId: string;
    createdAt: Date | string;
    updatedAt: Date | string;
    deletedAt?: Date | string | null;
  }): BaseRowRecord {
    let parsedCells: BaseCellsMap = {};
    if (typeof r.cellsJsonText === 'string' && r.cellsJsonText.length > 0) {
      try {
        const rawParsed = JSON.parse(r.cellsJsonText);
        if (
          typeof rawParsed === 'object' &&
          rawParsed !== null &&
          !Array.isArray(rawParsed)
        ) {
          parsedCells = rawParsed as BaseCellsMap;
        }
      } catch {
        parsedCells = {};
      }
    } else if (
      typeof r.cells === 'object' &&
      r.cells !== null &&
      !Array.isArray(r.cells)
    ) {
      parsedCells = { ...(r.cells as BaseCellsMap) };
    }

    return {
      id: r.id,
      pageId: r.pageId,
      cells: parsedCells,
      position: r.position,
      creatorId: r.creatorId ?? null,
      lastUpdatedById: r.lastUpdatedById ?? null,
      workspaceId: r.workspaceId,
      createdAt: r.createdAt,
      updatedAt: r.updatedAt,
      deletedAt: r.deletedAt ?? null,
    };
  }
}
