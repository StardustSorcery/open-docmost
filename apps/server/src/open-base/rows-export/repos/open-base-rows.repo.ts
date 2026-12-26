import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectKysely } from 'nestjs-kysely';
import { Expression, ExpressionBuilder, SqlBool, sql } from 'kysely';
import type { DbInterface } from '@docmost/db/types/db.interface';
import type {
  KyselyDB,
  KyselyTransaction,
} from '@docmost/db/types/kysely.types';
import { dbOrTx, executeTx } from '@docmost/db/utils';
import {
  BaseCellPatchMap,
  BaseCellsMap,
  BaseFilterCondition,
  BaseFilterConjunction,
  BasePropertyType,
  BasePropertyTypeOptions,
  BaseSortRule,
  BaseViewConfig,
  BaseViewType,
  IBaseProperty,
  IBaseUserSummary,
  IBaseView,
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

@Injectable()
export class OpenBaseRowsRepo {
  constructor(@InjectKysely() private readonly db: KyselyDB) {}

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
      .where('pageId', '=', pageId)
      .where('id', '=', rowId)
      .where('deletedAt', 'is', null)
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
      .returningAll();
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
    position: string;
    creatorId: string | null;
    lastUpdatedById: string | null;
    workspaceId: string;
    createdAt: Date | string;
    updatedAt: Date | string;
    deletedAt?: Date | string | null;
  }): BaseRowRecord {
    return {
      id: r.id,
      pageId: r.pageId,
      cells:
        typeof r.cells === 'object' &&
        r.cells !== null &&
        !Array.isArray(r.cells)
          ? ({ ...(r.cells as BaseCellsMap) } as BaseCellsMap)
          : {},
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
