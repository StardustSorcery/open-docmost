import { Injectable } from '@nestjs/common';
import { InjectKysely } from 'nestjs-kysely';
import { sql } from 'kysely';
import { validate as isValidUUID } from 'uuid';
import { PagePermissionRepo } from '@docmost/db/repos/page/page-permission.repo';
import type {
  BaseProperty,
  BaseView,
  InsertableBaseProperty,
  InsertableBaseView,
  Page,
  Space,
} from '@docmost/db/types/entity.types';
import type {
  KyselyDB,
  KyselyTransaction,
} from '@docmost/db/types/kysely.types';
import { dbOrTx, executeTx } from '@docmost/db/utils';
import {
  BASE_ROW_PAGE_ID_CELL_KEY,
  type BaseCellPatchValue,
  BaseCellsMap,
  BasePropertyType,
  BasePropertyTypeOptions,
  BaseViewConfig,
  BaseViewType,
  IBasePageSummary,
  IBaseProperty,
  IBaseUserSummary,
  IBaseView,
  ResolvedBaseAccess,
} from '../../open-base.interfaces';

function toIsoString(val: Date | string | null | undefined): string {
  if (!val) return new Date().toISOString();
  return val instanceof Date ? val.toISOString() : new Date(val).toISOString();
}

@Injectable()
export class OpenBaseSchemaViewsRepo {
  private readonly pageBaseFields: Array<keyof Page> = [
    'id',
    'slugId',
    'title',
    'icon',
    'coverPhoto',
    'position',
    'parentPageId',
    'creatorId',
    'lastUpdatedById',
    'spaceId',
    'workspaceId',
    'isLocked',
    'isBase',
    'baseSchemaVersion',
    'createdAt',
    'updatedAt',
    'deletedAt',
    'contributorIds',
  ];

  constructor(
    @InjectKysely() private readonly db: KyselyDB,
    private readonly pagePermissionRepo: PagePermissionRepo,
  ) {}

  async withTransaction<T>(
    callback: (trx: KyselyTransaction) => Promise<T>,
    existingTrx?: KyselyTransaction,
  ): Promise<T> {
    return executeTx(this.db, callback, existingTrx);
  }

  toBasePropertyDto(row: BaseProperty): IBaseProperty {
    return {
      id: row.id,
      pageId: row.pageId,
      name: row.name,
      type: row.type as BasePropertyType,
      position: row.position,
      typeOptions: (row.typeOptions as BasePropertyTypeOptions) ?? null,
      isPrimary: Boolean(row.isPrimary),
      schemaVersion: Number(row.schemaVersion ?? 1),
      workspaceId: row.workspaceId,
      createdAt: toIsoString(row.createdAt),
      updatedAt: toIsoString(row.updatedAt),
    };
  }

  toBaseViewDto(row: BaseView): IBaseView {
    return {
      id: row.id,
      pageId: row.pageId,
      name: row.name,
      type: (row.type as BaseViewType) ?? 'table',
      position: row.position,
      config: ((row.config as BaseViewConfig) ?? {}) as BaseViewConfig,
      workspaceId: row.workspaceId,
      creatorId: row.creatorId ?? null,
      createdAt: toIsoString(row.createdAt),
      updatedAt: toIsoString(row.updatedAt),
    };
  }

  async findPageByIdOrSlugId(
    pageIdOrSlugId: string,
    workspaceId: string,
    opts?: {
      includeTextContent?: boolean;
      includeContent?: boolean;
      trx?: KyselyTransaction;
    },
  ): Promise<Page | null> {
    if (!pageIdOrSlugId) return null;
    const conn = dbOrTx(this.db, opts?.trx);

    let query = conn
      .selectFrom('pages')
      .select(this.pageBaseFields)
      .$if(Boolean(opts?.includeTextContent), (qb) => qb.select('textContent'))
      .$if(Boolean(opts?.includeContent), (qb) => qb.select('content'))
      .where('workspaceId', '=', workspaceId)
      .where('deletedAt', 'is', null);

    if (isValidUUID(pageIdOrSlugId)) {
      query = query.where('id', '=', pageIdOrSlugId);
    } else {
      query = query.where('slugId', '=', pageIdOrSlugId);
    }

    const page = await query.executeTakeFirst();
    return (page as Page | undefined) ?? null;
  }

  async findSpaceById(
    spaceId: string,
    workspaceId: string,
    trx?: KyselyTransaction,
  ): Promise<Pick<
    Space,
    'id' | 'slug' | 'name' | 'workspaceId' | 'deletedAt'
  > | null> {
    if (!isValidUUID(spaceId)) return null;
    const row = await dbOrTx(this.db, trx)
      .selectFrom('spaces')
      .select(['id', 'slug', 'name', 'workspaceId', 'deletedAt'])
      .where('id', '=', spaceId)
      .where('workspaceId', '=', workspaceId)
      .where('deletedAt', 'is', null)
      .executeTakeFirst();

    return row ?? null;
  }

  async setBaseSchemaVersion(
    pageId: string,
    version: number,
    trx?: KyselyTransaction,
  ): Promise<void> {
    await dbOrTx(this.db, trx)
      .updateTable('pages')
      .set({
        isBase: true,
        baseSchemaVersion: version,
        updatedAt: new Date(),
      })
      .where('id', '=', pageId)
      .execute();
  }

  async convertPageToBase(
    pageId: string,
    userId: string,
    trx?: KyselyTransaction,
  ): Promise<Page> {
    const updated = await dbOrTx(this.db, trx)
      .updateTable('pages')
      .set({
        isBase: true,
        baseSchemaVersion: 1,
        content: null,
        textContent: null,
        ydoc: null,
        lastUpdatedById: userId,
        updatedAt: new Date(),
      })
      .where('id', '=', pageId)
      .where('deletedAt', 'is', null)
      .returning(this.pageBaseFields)
      .executeTakeFirstOrThrow();

    return updated as Page;
  }

  async isPageLinkedAsBaseRowBody(
    pageId: string,
    parentPageId: string,
    workspaceId: string,
    trx?: KyselyTransaction,
  ): Promise<boolean> {
    if (!isValidUUID(pageId) || !isValidUUID(parentPageId)) {
      return false;
    }
    const row = await dbOrTx(this.db, trx)
      .selectFrom('baseRows')
      .select('id')
      .where('pageId', '=', parentPageId)
      .where('workspaceId', '=', workspaceId)
      .where('deletedAt', 'is', null)
      .where(sql<boolean>`cells->>${BASE_ROW_PAGE_ID_CELL_KEY} = ${pageId}`)
      .limit(1)
      .executeTakeFirst();

    return Boolean(row);
  }

  async incrementBaseSchemaVersion(
    pageId: string,
    userId?: string,
    trx?: KyselyTransaction,
  ): Promise<number> {
    const updated = await dbOrTx(this.db, trx)
      .updateTable('pages')
      .set({
        baseSchemaVersion: sql`base_schema_version + 1`,
        ...(userId ? { lastUpdatedById: userId } : {}),
        updatedAt: new Date(),
      })
      .where('id', '=', pageId)
      .returning(['baseSchemaVersion'])
      .executeTakeFirstOrThrow();

    return Number(updated.baseSchemaVersion);
  }

  async findAlivePropertiesByPageId(
    pageId: string,
    trx?: KyselyTransaction,
  ): Promise<IBaseProperty[]> {
    const rows = await dbOrTx(this.db, trx)
      .selectFrom('baseProperties')
      .selectAll()
      .where('pageId', '=', pageId)
      .where('deletedAt', 'is', null)
      .orderBy('position', (ob) => ob.collate('C').asc())
      .orderBy('id', 'asc')
      .execute();

    return rows.map((r) => this.toBasePropertyDto(r));
  }

  async findAlivePropertyById(
    pageId: string,
    propertyId: string,
    trx?: KyselyTransaction,
  ): Promise<IBaseProperty | null> {
    const row = await dbOrTx(this.db, trx)
      .selectFrom('baseProperties')
      .selectAll()
      .where('pageId', '=', pageId)
      .where('id', '=', propertyId)
      .where('deletedAt', 'is', null)
      .executeTakeFirst();

    return row ? this.toBasePropertyDto(row) : null;
  }

  async insertProperties(
    rows: InsertableBaseProperty[],
    trx?: KyselyTransaction,
  ): Promise<IBaseProperty[]> {
    if (rows.length === 0) return [];
    const serialized = rows.map((r) => ({
      ...r,
      typeOptions:
        r.typeOptions !== undefined && r.typeOptions !== null
          ? sql`${JSON.stringify(r.typeOptions)}::text::jsonb`
          : null,
    }));

    const inserted = await dbOrTx(this.db, trx)
      .insertInto('baseProperties')
      .values(serialized as any)
      .returningAll()
      .execute();

    return inserted.map((r) => this.toBasePropertyDto(r));
  }

  async insertProperty(
    row: InsertableBaseProperty,
    trx?: KyselyTransaction,
  ): Promise<IBaseProperty> {
    const [inserted] = await this.insertProperties([row], trx);
    return inserted;
  }

  async updateProperty(
    pageId: string,
    propertyId: string,
    patch: {
      name?: string;
      type?: BasePropertyType;
      typeOptions?: BasePropertyTypeOptions;
      position?: string;
      incrementSchemaVersion?: boolean;
    },
    trx?: KyselyTransaction,
  ): Promise<IBaseProperty> {
    const updateSet: Record<string, unknown> = {
      updatedAt: new Date(),
    };
    if (patch.name !== undefined) {
      updateSet.name = patch.name;
    }
    if (patch.type !== undefined) {
      updateSet.type = patch.type;
    }
    if (patch.typeOptions !== undefined) {
      updateSet.typeOptions =
        patch.typeOptions !== null
          ? sql`${JSON.stringify(patch.typeOptions)}::text::jsonb`
          : null;
    }
    if (patch.position !== undefined) {
      updateSet.position = patch.position;
    }
    if (patch.incrementSchemaVersion) {
      updateSet.schemaVersion = sql`schema_version + 1`;
    }

    const updated = await dbOrTx(this.db, trx)
      .updateTable('baseProperties')
      .set(updateSet as any)
      .where('pageId', '=', pageId)
      .where('id', '=', propertyId)
      .where('deletedAt', 'is', null)
      .returningAll()
      .executeTakeFirstOrThrow();

    return this.toBasePropertyDto(updated);
  }

  async softDeleteProperty(
    pageId: string,
    propertyId: string,
    trx?: KyselyTransaction,
  ): Promise<void> {
    await dbOrTx(this.db, trx)
      .updateTable('baseProperties')
      .set({
        deletedAt: new Date(),
        updatedAt: new Date(),
      })
      .where('pageId', '=', pageId)
      .where('id', '=', propertyId)
      .where('deletedAt', 'is', null)
      .execute();
  }

  async insertInitialRow(
    row: {
      pageId: string;
      workspaceId: string;
      cells: BaseCellsMap;
      position: string;
      creatorId: string;
      lastUpdatedById: string;
    },
    trx?: KyselyTransaction,
  ): Promise<void> {
    await dbOrTx(this.db, trx)
      .insertInto('baseRows')
      .values({
        pageId: row.pageId,
        workspaceId: row.workspaceId,
        cells: sql`${JSON.stringify(row.cells ?? {})}::text::jsonb` as any,
        position: row.position,
        creatorId: row.creatorId,
        lastUpdatedById: row.lastUpdatedById,
      })
      .execute();
  }

  async findAliveRowsCellsByPageId(
    pageId: string,
    trx?: KyselyTransaction,
  ): Promise<Array<{ id: string; cells: BaseCellsMap }>> {
    const rows = await dbOrTx(this.db, trx)
      .selectFrom('baseRows')
      .select(['id', 'cells', sql<string>`cells::text`.as('cellsJsonText')])
      .where('pageId', '=', pageId)
      .where('deletedAt', 'is', null)
      .orderBy('position', (ob) => ob.collate('C').asc())
      .orderBy('id', 'asc')
      .execute();

    return rows.map((r) => {
      let cells: BaseCellsMap = {};
      if (typeof r.cellsJsonText === 'string' && r.cellsJsonText.length > 0) {
        try {
          const parsed = JSON.parse(r.cellsJsonText);
          if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
            cells = parsed as BaseCellsMap;
          }
        } catch {
          cells = {};
        }
      } else if (r.cells && typeof r.cells === 'object') {
        cells = r.cells as BaseCellsMap;
      }
      return {
        id: r.id,
        cells,
      };
    });
  }

  async applyColumnCellPatches(
    pageId: string,
    propertyId: string,
    rowPatches: Array<{ rowId: string; patch: BaseCellPatchValue }>,
    userId: string,
    trx?: KyselyTransaction,
  ): Promise<number> {
    const validPatches = rowPatches.filter((item) => isValidUUID(item.rowId));
    if (validPatches.length === 0) return 0;

    const conn = dbOrTx(this.db, trx);
    const chunkSize = 250;

    for (let i = 0; i < validPatches.length; i += chunkSize) {
      const chunk = validPatches.slice(i, i + chunkSize);
      const valuesSql = sql.join(
        chunk.map((item) => {
          const patchJson = JSON.stringify({ [propertyId]: item.patch });
          return sql`(${item.rowId}::uuid, ${patchJson}::text::jsonb)`;
        }),
      );

      await sql`
        UPDATE base_rows AS br
        SET
          cells = jsonb_set_many(br.cells, v.patch),
          last_updated_by_id = ${userId}::uuid,
          updated_at = now()
        FROM (VALUES ${valuesSql}) AS v(row_id, patch)
        WHERE br.id = v.row_id
          AND br.page_id = ${pageId}::uuid
          AND br.deleted_at IS NULL
      `.execute(conn);
    }

    return validPatches.length;
  }

  async scrubPropertyFromRows(
    pageId: string,
    propertyId: string,
    trx?: KyselyTransaction,
  ): Promise<void> {
    const patchJson = JSON.stringify({ [propertyId]: null });
    await dbOrTx(this.db, trx)
      .updateTable('baseRows')
      .set({
        cells: sql`jsonb_set_many(cells, ${patchJson}::text::jsonb)` as any,
        updatedAt: new Date(),
      })
      .where('pageId', '=', pageId)
      .where('deletedAt', 'is', null)
      .where(sql<boolean>`cells ? ${propertyId}::text`)
      .execute();
  }

  async findViewsByPageId(
    pageId: string,
    trx?: KyselyTransaction,
  ): Promise<IBaseView[]> {
    const rows = await dbOrTx(this.db, trx)
      .selectFrom('baseViews')
      .selectAll()
      .where('pageId', '=', pageId)
      .orderBy('position', (ob) => ob.collate('C').asc())
      .orderBy('id', 'asc')
      .execute();

    return rows.map((r) => this.toBaseViewDto(r));
  }

  async findViewById(
    pageId: string,
    viewId: string,
    trx?: KyselyTransaction,
  ): Promise<IBaseView | null> {
    if (!isValidUUID(viewId)) return null;
    const row = await dbOrTx(this.db, trx)
      .selectFrom('baseViews')
      .selectAll()
      .where('pageId', '=', pageId)
      .where('id', '=', viewId)
      .executeTakeFirst();

    return row ? this.toBaseViewDto(row) : null;
  }

  async countViewsByPageId(
    pageId: string,
    trx?: KyselyTransaction,
  ): Promise<number> {
    const row = await dbOrTx(this.db, trx)
      .selectFrom('baseViews')
      .select((eb) => eb.fn.countAll<number>().as('count'))
      .where('pageId', '=', pageId)
      .executeTakeFirst();

    return Number(row?.count ?? 0);
  }

  async insertViews(
    rows: InsertableBaseView[],
    trx?: KyselyTransaction,
  ): Promise<IBaseView[]> {
    if (rows.length === 0) return [];
    const serialized = rows.map((r) => ({
      ...r,
      config: sql`${JSON.stringify(r.config ?? {})}::text::jsonb`,
    }));

    const inserted = await dbOrTx(this.db, trx)
      .insertInto('baseViews')
      .values(serialized as any)
      .returningAll()
      .execute();

    return inserted.map((r) => this.toBaseViewDto(r));
  }

  async insertView(
    row: InsertableBaseView,
    trx?: KyselyTransaction,
  ): Promise<IBaseView> {
    const [inserted] = await this.insertViews([row], trx);
    return inserted;
  }

  async updateView(
    pageId: string,
    viewId: string,
    patch: {
      name?: string;
      type?: BaseViewType;
      position?: string;
      config?: BaseViewConfig;
    },
    trx?: KyselyTransaction,
  ): Promise<IBaseView> {
    const updateSet: Record<string, unknown> = {
      updatedAt: new Date(),
    };
    if (patch.name !== undefined) {
      updateSet.name = patch.name;
    }
    if (patch.type !== undefined) {
      updateSet.type = patch.type;
    }
    if (patch.position !== undefined) {
      updateSet.position = patch.position;
    }
    if (patch.config !== undefined) {
      updateSet.config = sql`${JSON.stringify(patch.config)}::text::jsonb`;
    }

    const updated = await dbOrTx(this.db, trx)
      .updateTable('baseViews')
      .set(updateSet as any)
      .where('pageId', '=', pageId)
      .where('id', '=', viewId)
      .returningAll()
      .executeTakeFirstOrThrow();

    return this.toBaseViewDto(updated);
  }

  async deleteView(
    pageId: string,
    viewId: string,
    trx?: KyselyTransaction,
  ): Promise<void> {
    await dbOrTx(this.db, trx)
      .deleteFrom('baseViews')
      .where('pageId', '=', pageId)
      .where('id', '=', viewId)
      .execute();
  }

  async findActiveSpaceMembers(
    spaceId: string,
    workspaceId: string,
  ): Promise<IBaseUserSummary[]> {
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

  async findAccessibleSpacePages(
    spaceId: string,
    workspaceId: string,
    userId: string,
    limit: number = 200,
  ): Promise<IBasePageSummary[]> {
    const candidates = await this.db
      .selectFrom('pages')
      .select(['id', 'slugId', 'title', 'icon', 'spaceId', 'isBase'])
      .where('spaceId', '=', spaceId)
      .where('workspaceId', '=', workspaceId)
      .where('deletedAt', 'is', null)
      .orderBy('updatedAt', 'desc')
      .limit(limit * 2)
      .execute();

    if (candidates.length === 0) return [];

    const accessibleIds = await this.pagePermissionRepo.filterAccessiblePageIds(
      {
        pageIds: candidates.map((p) => p.id),
        userId,
        spaceId,
      },
    );
    const allowedSet = new Set(accessibleIds);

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
    personPropertyIds: string[],
  ): Promise<string[]> {
    const rows = await this.db
      .selectFrom('baseRows')
      .select(['creatorId', 'lastUpdatedById', 'cells'])
      .where('pageId', '=', pageId)
      .where('deletedAt', 'is', null)
      .execute();

    const userIds = new Set<string>();
    for (const row of rows) {
      if (row.creatorId && isValidUUID(row.creatorId)) {
        userIds.add(row.creatorId);
      }
      if (row.lastUpdatedById && isValidUUID(row.lastUpdatedById)) {
        userIds.add(row.lastUpdatedById);
      }
      const cells = (row.cells as Record<string, unknown> | null) ?? {};
      for (const propId of personPropertyIds) {
        const val = cells[propId];
        if (Array.isArray(val)) {
          for (const id of val) {
            if (typeof id === 'string' && isValidUUID(id)) {
              userIds.add(id);
            }
          }
        }
      }
    }

    return Array.from(userIds);
  }

  async findPublicUserSummariesByIds(
    userIds: string[],
    workspaceId: string,
  ): Promise<IBaseUserSummary[]> {
    const validIds = userIds.filter((id) => isValidUUID(id));
    if (validIds.length === 0) return [];

    const rows = await this.db
      .selectFrom('users')
      .select(['id', 'name', 'avatarUrl'])
      .where('workspaceId', '=', workspaceId)
      .where('deletedAt', 'is', null)
      .where('id', 'in', validIds)
      .orderBy('name', 'asc')
      .execute();

    // Intentionally omit `email` on public share / public space responses.
    return rows.map((u) => ({
      id: u.id,
      name: u.name ?? '',
      avatarUrl: u.avatarUrl ?? null,
    }));
  }

  async findPublicAccessiblePages(
    access: ResolvedBaseAccess,
    workspaceId: string,
    limit: number = 200,
  ): Promise<IBasePageSummary[]> {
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
}
