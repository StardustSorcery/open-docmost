import {
  BadRequestException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import {
  CamelCasePlugin,
  DummyDriver,
  Kysely,
  PostgresAdapter,
  PostgresIntrospector,
  PostgresQueryCompiler,
} from 'kysely';
import type { DbInterface } from '@docmost/db/types/db.interface';
import type { Page, User, Workspace } from '@docmost/db/types/entity.types';
import {
  BaseCellPatchMap,
  BaseCellsMap,
  FormulaErrorValue,
  IBaseProperty,
  IBaseView,
  IOpenBaseAccessService,
  IOpenBaseCellCoercer,
  IOpenBaseFormulaEngine,
  IOpenBaseRealtimePublisher,
} from '../../open-base.interfaces';
import { BaseRowRecord, OpenBaseRowsRepo } from '../repos/open-base-rows.repo';
import {
  computeBodyPageHasContent,
  OpenBaseRowsService,
} from './open-base-rows.service';

const NOW_ISO = '2026-06-15T12:00:00.000Z';
const WORKSPACE_ID = '01950000-0000-7000-8000-000000000001';
const BASE_PAGE_ID = '01950000-0000-7000-8000-000000000010';
const TARGET_BASE_ID = '01950000-0000-7000-8000-000000000020';
const SECRET_BASE_ID = '01950000-0000-7000-8000-000000000030';
const USER_ALICE_ID = '01950000-0000-7000-8000-000000000101';
const USER_BOB_ID = '01950000-0000-7000-8000-000000000102';
const DOC_PAGE_1_ID = '01950000-0000-7000-8000-000000000201';

function makeWorkspace(): Workspace {
  return {
    id: WORKSPACE_ID,
    name: 'Acme',
  } as unknown as Workspace;
}

function makeUser(id = USER_ALICE_ID, name = 'Alice'): User {
  return {
    id,
    name,
    email: `${name.toLowerCase()}@example.com`,
    workspaceId: WORKSPACE_ID,
  } as unknown as User;
}

function makeBasePage(id = BASE_PAGE_ID, title = 'Tasks Base'): Page {
  return {
    id,
    slugId: 'tasksbase1',
    title,
    icon: null,
    spaceId: '01950000-0000-7000-8000-000000000999',
    parentPageId: null,
    isBase: true,
    baseSchemaVersion: 3,
    workspaceId: WORKSPACE_ID,
    deletedAt: null,
    createdAt: new Date('2026-06-01T00:00:00.000Z'),
    updatedAt: new Date('2026-06-01T00:00:00.000Z'),
  } as unknown as Page;
}

function makeProp(
  partial: Partial<IBaseProperty> & Pick<IBaseProperty, 'id' | 'name' | 'type'>,
): IBaseProperty {
  return {
    pageId: BASE_PAGE_ID,
    position: 'a0',
    typeOptions: null,
    isPrimary: false,
    schemaVersion: 1,
    workspaceId: WORKSPACE_ID,
    createdAt: NOW_ISO,
    updatedAt: NOW_ISO,
    ...partial,
  };
}

function makeRowRecord(
  id: string,
  position: string,
  cells: BaseCellsMap,
  overrides: Partial<BaseRowRecord> = {},
): BaseRowRecord {
  return {
    id,
    pageId: BASE_PAGE_ID,
    cells,
    position,
    creatorId: USER_ALICE_ID,
    lastUpdatedById: USER_ALICE_ID,
    workspaceId: WORKSPACE_ID,
    createdAt: new Date('2026-06-10T08:00:00.000Z'),
    updatedAt: new Date('2026-06-12T09:00:00.000Z'),
    deletedAt: null,
    ...overrides,
  };
}

function createAll17Properties(): IBaseProperty[] {
  return [
    makeProp({
      id: 'prp_title',
      name: 'Title',
      type: 'text',
      position: 'a0',
      isPrimary: true,
    }),
    makeProp({
      id: 'prp_score',
      name: 'Score',
      type: 'number',
      position: 'a1',
      typeOptions: { format: 'plain' },
    }),
    makeProp({
      id: 'prp_priority',
      name: 'Priority',
      type: 'select',
      position: 'a2',
      typeOptions: {
        options: [
          { id: 'opt_low', name: 'Low', color: 'gray' },
          { id: 'opt_high', name: 'High', color: 'red' },
        ],
      },
    }),
    makeProp({
      id: 'prp_tags',
      name: 'Tags',
      type: 'multi_select',
      position: 'a3',
      typeOptions: {
        options: [
          { id: 'opt_bug', name: 'Bug', color: 'red' },
          { id: 'opt_feat', name: 'Feature', color: 'green' },
          { id: 'opt_docs', name: 'Docs', color: 'blue' },
        ],
      },
    }),
    makeProp({
      id: 'prp_status',
      name: 'Status',
      type: 'status',
      position: 'a4',
      typeOptions: {
        options: [
          { id: 'opt_todo', name: 'Not started', color: 'gray' },
          { id: 'opt_doing', name: 'In progress', color: 'blue' },
          { id: 'opt_done', name: 'Done', color: 'green' },
        ],
        groups: [
          { key: 'todo', name: 'To-do', optionIds: ['opt_todo'] },
          { key: 'in_progress', name: 'In progress', optionIds: ['opt_doing'] },
          { key: 'complete', name: 'Complete', optionIds: ['opt_done'] },
        ],
        defaultOptionId: 'opt_todo',
      },
    }),
    makeProp({ id: 'prp_due', name: 'Due Date', type: 'date', position: 'a5' }),
    makeProp({
      id: 'prp_done',
      name: 'Completed',
      type: 'checkbox',
      position: 'a6',
    }),
    makeProp({ id: 'prp_url', name: 'Website', type: 'url', position: 'a7' }),
    makeProp({
      id: 'prp_email',
      name: 'Contact',
      type: 'email',
      position: 'a8',
    }),
    makeProp({
      id: 'prp_assignee',
      name: 'Assignee',
      type: 'person',
      position: 'a9',
      typeOptions: { allowMultiple: true },
    }),
    makeProp({
      id: 'prp_doc',
      name: 'Spec Page',
      type: 'page',
      position: 'aA',
      typeOptions: { allowMultiple: true },
    }),
    makeProp({
      id: 'prp_rel',
      name: 'Project',
      type: 'relation',
      position: 'aB',
      typeOptions: {
        targetPageId: TARGET_BASE_ID,
        allowMultiple: true,
        syncedPropertyId: 'prp_target_tasks',
      },
    }),
    makeProp({
      id: 'prp_secret_rel',
      name: 'Secret Link',
      type: 'relation',
      position: 'aC',
      typeOptions: {
        targetPageId: SECRET_BASE_ID,
        allowMultiple: true,
      },
    }),
    makeProp({
      id: 'prp_formula',
      name: 'Weighted',
      type: 'formula',
      position: 'aD',
      typeOptions: { expression: 'prop("Score") * 2' },
    }),
    makeProp({
      id: 'prp_ctime',
      name: 'Created',
      type: 'created_time',
      position: 'aE',
    }),
    makeProp({
      id: 'prp_utime',
      name: 'Updated',
      type: 'last_edited_time',
      position: 'aF',
    }),
    makeProp({
      id: 'prp_cby',
      name: 'Created By',
      type: 'created_by',
      position: 'aG',
    }),
    makeProp({
      id: 'prp_uby',
      name: 'Edited By',
      type: 'last_edited_by',
      position: 'aH',
    }),
  ];
}

describe('OpenBaseRowsService & OpenBaseRowsRepo', () => {
  let service: OpenBaseRowsService;
  let repo: jest.Mocked<OpenBaseRowsRepo>;
  let accessService: jest.Mocked<IOpenBaseAccessService>;
  let formulaEngine: jest.Mocked<IOpenBaseFormulaEngine>;
  let cellCoercer: jest.Mocked<IOpenBaseCellCoercer>;
  let realtimePublisher: jest.Mocked<IOpenBaseRealtimePublisher>;

  let storeRows: Map<string, BaseRowRecord[]>;
  let storeProps: Map<string, IBaseProperty[]>;
  let storeViews: Map<string, IBaseView[]>;

  beforeEach(() => {
    jest.useFakeTimers().setSystemTime(new Date(NOW_ISO));

    storeRows = new Map();
    storeProps = new Map();
    storeViews = new Map();

    storeProps.set(BASE_PAGE_ID, createAll17Properties());
    storeProps.set(TARGET_BASE_ID, [
      makeProp({
        id: 'prp_target_title',
        pageId: TARGET_BASE_ID,
        name: 'Project Name',
        type: 'text',
        isPrimary: true,
      }),
      makeProp({
        id: 'prp_target_tasks',
        pageId: TARGET_BASE_ID,
        name: 'Tasks',
        type: 'relation',
        typeOptions: {
          targetPageId: BASE_PAGE_ID,
          allowMultiple: true,
          syncedPropertyId: 'prp_rel',
        },
      }),
    ]);
    storeProps.set(SECRET_BASE_ID, [
      makeProp({
        id: 'prp_secret_title',
        pageId: SECRET_BASE_ID,
        name: 'Classified',
        type: 'text',
        isPrimary: true,
      }),
    ]);

    storeRows.set(TARGET_BASE_ID, [
      makeRowRecord(
        'target-row-1',
        'a0',
        { prp_target_title: 'Apollo Launch' },
        { pageId: TARGET_BASE_ID },
      ),
      makeRowRecord(
        'target-row-2',
        'a1',
        { prp_target_title: 'Mercury Ops' },
        { pageId: TARGET_BASE_ID },
      ),
    ]);
    storeRows.set(SECRET_BASE_ID, [
      makeRowRecord(
        'secret-row-1',
        'a0',
        { prp_secret_title: 'Top Secret Row' },
        { pageId: SECRET_BASE_ID },
      ),
    ]);

    const getAlivePageRows = (pageId: string) =>
      (storeRows.get(pageId) ?? [])
        .filter((r) => !r.deletedAt)
        .sort((a, b) =>
          a.position < b.position
            ? -1
            : a.position > b.position
              ? 1
              : a.id < b.id
                ? -1
                : a.id > b.id
                  ? 1
                  : 0,
        );

    repo = {
      runInTransaction: jest.fn(async (cb) => cb({} as any)),
      findAlivePropertiesByPageId: jest.fn(async (pageId) => [
        ...(storeProps.get(pageId) ?? []),
      ]),
      findAlivePropertyById: jest.fn(
        async (pageId, propId) =>
          (storeProps.get(pageId) ?? []).find((p) => p.id === propId) ?? null,
      ),
      findViewById: jest.fn(
        async (pageId, viewId) =>
          (storeViews.get(pageId) ?? []).find((v) => v.id === viewId) ?? null,
      ),
      findAliveRowById: jest.fn(
        async (pageId, rowId) =>
          getAlivePageRows(pageId).find((r) => r.id === rowId) ?? null,
      ),
      findAliveRowsByIds: jest.fn(async (pageId, rowIds) => {
        const set = new Set(rowIds);
        return getAlivePageRows(pageId).filter((r) => set.has(r.id));
      }),
      findAllAliveRowsForPage: jest.fn(async (pageId, opts) => {
        const rows = getAlivePageRows(pageId);
        if (opts?.rowId) {
          return rows.filter((r) => r.id === opts.rowId);
        }
        return rows;
      }),
      queryRowsWithSqlPushdown: jest.fn(),
      buildSqlRowQuery: jest.fn(),
      findNeighborPositions: jest.fn(async (pageId, opts) => {
        const rows = getAlivePageRows(pageId).filter(
          (r) => r.id !== opts.excludeRowId,
        );
        if (opts.afterRowId && opts.beforeRowId) {
          const after = rows.find((r) => r.id === opts.afterRowId);
          const before = rows.find((r) => r.id === opts.beforeRowId);
          if (!after || !before) {
            throw new NotFoundException('Reference row not found');
          }
          return {
            lowerPosition: after.position,
            upperPosition: before.position,
          };
        }
        if (opts.afterRowId) {
          const idx = rows.findIndex((r) => r.id === opts.afterRowId);
          if (idx === -1) {
            throw new NotFoundException('Reference row not found');
          }
          return {
            lowerPosition: rows[idx].position,
            upperPosition: rows[idx + 1]?.position ?? null,
          };
        }
        if (opts.beforeRowId) {
          const idx = rows.findIndex((r) => r.id === opts.beforeRowId);
          if (idx === -1) {
            throw new NotFoundException('Reference row not found');
          }
          return {
            lowerPosition: idx > 0 ? rows[idx - 1].position : null,
            upperPosition: rows[idx].position,
          };
        }
        if (opts.afterRowId === null && !opts.beforeRowId) {
          return {
            lowerPosition: null,
            upperPosition: rows[0]?.position ?? null,
          };
        }
        return {
          lowerPosition:
            rows.length > 0 ? rows[rows.length - 1].position : null,
          upperPosition: null,
        };
      }),
      insertRow: jest.fn(async (params) => {
        const rec: BaseRowRecord = {
          id:
            params.id ??
            `row-${(storeRows.get(params.pageId)?.length ?? 0) + 1}`,
          pageId: params.pageId,
          cells: { ...params.cells },
          position: params.position,
          creatorId: params.creatorId,
          lastUpdatedById: params.lastUpdatedById,
          workspaceId: params.workspaceId,
          createdAt: new Date(NOW_ISO),
          updatedAt: new Date(NOW_ISO),
          deletedAt: null,
        };
        const arr = storeRows.get(params.pageId) ?? [];
        arr.push(rec);
        storeRows.set(params.pageId, arr);
        return rec;
      }),
      patchRowCellsAtomically: jest.fn(
        async ({
          pageId,
          rowId,
          patches,
          userId,
        }: {
          pageId: string;
          rowId: string;
          patches: BaseCellPatchMap;
          userId: string | null;
        }) => {
          const row = getAlivePageRows(pageId).find((r) => r.id === rowId);
          if (!row) return null;
          const nextCells: BaseCellsMap = { ...row.cells };
          for (const [k, v] of Object.entries(patches)) {
            if (v === null) {
              delete nextCells[k];
            } else if (v !== undefined) {
              nextCells[k] = v;
            }
          }
          row.cells = nextCells;
          row.lastUpdatedById = userId;
          row.updatedAt = new Date(NOW_ISO);
          return { ...row, cells: { ...row.cells } };
        },
      ),
      updateRowPositionAndPatch: jest.fn(
        async ({
          pageId,
          rowId,
          position,
          patches,
          userId,
        }: {
          pageId: string;
          rowId: string;
          position: string;
          patches?: BaseCellPatchMap;
          userId: string | null;
        }) => {
          const row = getAlivePageRows(pageId).find((r) => r.id === rowId);
          if (!row) return null;
          row.position = position;
          if (patches && Object.keys(patches).length > 0) {
            const nextCells: BaseCellsMap = { ...row.cells };
            for (const [k, v] of Object.entries(patches)) {
              if (v === null) {
                delete nextCells[k];
              } else if (v !== undefined) {
                nextCells[k] = v;
              }
            }
            row.cells = nextCells;
          }
          row.lastUpdatedById = userId;
          row.updatedAt = new Date(NOW_ISO);
          return { ...row, cells: { ...row.cells } };
        },
      ),
      softDeleteRows: jest.fn(async ({ pageId, rowIds, userId }) => {
        const targetSet = new Set(rowIds);
        const deleted: string[] = [];
        for (const r of storeRows.get(pageId) ?? []) {
          if (!r.deletedAt && targetSet.has(r.id)) {
            r.deletedAt = new Date(NOW_ISO);
            r.lastUpdatedById = userId;
            r.updatedAt = new Date(NOW_ISO);
            deleted.push(r.id);
          }
        }
        return deleted;
      }),
      findUsersByIds: jest.fn(async (_workspaceId, userIds) => {
        const catalog: Record<
          string,
          { id: string; name: string; avatarUrl: string | null }
        > = {
          [USER_ALICE_ID]: {
            id: USER_ALICE_ID,
            name: 'Alice',
            avatarUrl: '/a.png',
          },
          [USER_BOB_ID]: { id: USER_BOB_ID, name: 'Bob', avatarUrl: null },
        };
        return userIds.map((id) => catalog[id]).filter(Boolean);
      }),
      findPagesByIds: jest.fn(async (_workspaceId, pageIds) => {
        const catalog: Record<
          string,
          {
            id: string;
            slugId: string;
            title: string | null;
            spaceId: string;
            isBase: boolean;
          }
        > = {
          [DOC_PAGE_1_ID]: {
            id: DOC_PAGE_1_ID,
            slugId: 'specdoc001',
            title: 'Architecture Spec',
            spaceId: 'space-1',
            isBase: false,
          },
        };
        return pageIds.map((id) => catalog[id]).filter(Boolean);
      }),
      findTargetRowsForRelation: jest.fn(
        async (_workspaceId, targetPageId, rowIds) => {
          const set = new Set(rowIds);
          return getAlivePageRows(targetPageId).filter((r) => set.has(r.id));
        },
      ),
      findReciprocalRelationProperties: jest.fn(
        async (_workspaceId, targetPageId) => {
          const matches: IBaseProperty[] = [];
          for (const props of storeProps.values()) {
            for (const p of props) {
              const opts = p.typeOptions as any;
              if (
                p.type === 'relation' &&
                opts?.targetPageId === targetPageId &&
                opts?.syncedPropertyId
              ) {
                matches.push(p);
              }
            }
          }
          return matches;
        },
      ),
    } as unknown as jest.Mocked<OpenBaseRowsRepo>;

    accessService = {
      resolveBasePageOrThrow: jest.fn(async (idOrSlug: string, _wsId: string) =>
        makeBasePage(idOrSlug === 'tasksbase1' ? BASE_PAGE_ID : idOrSlug),
      ),
      resolveReadAccess: jest.fn(
        async (
          idOrSlug: string,
          _ws: Workspace,
          _user?: User | null,
          _pub?: any,
        ) => {
          if (idOrSlug === SECRET_BASE_ID) {
            throw new ForbiddenException('No access to secret base');
          }
          const resolvedId =
            idOrSlug === 'tasksbase1' ? BASE_PAGE_ID : idOrSlug;
          return {
            page: makeBasePage(resolvedId),
            canView: true,
            canEdit: true,
            hasRestriction: false,
            isPublicAccess: false,
          };
        },
      ),
      requireEditAccess: jest.fn(
        async (idOrSlug: string, _ws: Workspace, _user: User) => {
          const resolvedId =
            idOrSlug === 'tasksbase1' ? BASE_PAGE_ID : idOrSlug;
          return {
            page: makeBasePage(resolvedId),
            hasRestriction: false,
          };
        },
      ),
    };

    formulaEngine = {
      parseAndValidate: jest.fn(),
      evaluateExpression: jest.fn(),
      evaluateRowFormulas: jest.fn((properties, row) => {
        const result: Record<string, any> = {};
        for (const p of properties) {
          if (p.type === 'formula') {
            const score = row.cells['prp_score'];
            if (score === -999) {
              const err: FormulaErrorValue = {
                __formulaError: true,
                code: '#DIV/0!',
                message: 'Division by zero',
              };
              result[p.id] = err;
            } else {
              result[p.id] = typeof score === 'number' ? score * 2 : null;
            }
          }
        }
        return result;
      }),
    };

    cellCoercer = {
      coerceColumnCells: jest.fn(),
      normalizeAndValidateCellPatch: jest.fn((property, rawValue) => {
        if (
          [
            'formula',
            'created_time',
            'last_edited_time',
            'created_by',
            'last_edited_by',
          ].includes(property.type)
        ) {
          throw new BadRequestException(
            `Cannot write directly to computed property ${property.name}`,
          );
        }
        if (rawValue === null || rawValue === '') {
          return null;
        }
        if (Array.isArray(rawValue) && rawValue.length === 0) {
          return null;
        }
        return rawValue as any;
      }),
    };

    realtimePublisher = {
      publishBaseEvent: jest.fn(),
    };

    service = new OpenBaseRowsService(
      repo,
      accessService,
      formulaEngine,
      cellCoercer,
      realtimePublisher,
    );
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  describe('queryRows', () => {
    beforeEach(() => {
      storeRows.set(BASE_PAGE_ID, [
        makeRowRecord(
          'row-1',
          'a0',
          {
            prp_title: 'Alpha task',
            prp_score: 10,
            prp_priority: 'opt_high',
            prp_tags: ['opt_bug', 'opt_feat'],
            prp_status: 'opt_doing',
            prp_due: '2026-06-15',
            prp_done: true,
            prp_url: 'https://alpha.example.com',
            prp_email: 'alpha@example.com',
            prp_assignee: [USER_ALICE_ID],
            prp_doc: [DOC_PAGE_1_ID],
            prp_rel: ['target-row-1'],
            prp_secret_rel: ['secret-row-1'],
          },
          {
            creatorId: USER_ALICE_ID,
            lastUpdatedById: USER_BOB_ID,
            createdAt: new Date('2026-06-15T08:00:00.000Z'),
            updatedAt: new Date('2026-06-15T10:00:00.000Z'),
          },
        ),
        makeRowRecord(
          'row-2',
          'a1',
          {
            prp_title: 'Beta release',
            prp_score: 5,
            prp_priority: 'opt_low',
            prp_tags: ['opt_docs'],
            prp_status: 'opt_todo',
            prp_due: '2026-06-10',
            prp_done: false,
            prp_url: 'https://beta.example.com',
            prp_email: 'beta@example.com',
            prp_assignee: [USER_BOB_ID],
            prp_rel: ['target-row-2'],
          },
          {
            creatorId: USER_BOB_ID,
            lastUpdatedById: USER_BOB_ID,
            createdAt: new Date('2026-06-10T08:00:00.000Z'),
            updatedAt: new Date('2026-06-11T10:00:00.000Z'),
          },
        ),
        makeRowRecord(
          'row-3',
          'a2',
          {
            prp_title: 'Gamma follow-up',
            prp_score: 50,
            prp_due: '2026-06-20',
          },
          {
            creatorId: USER_ALICE_ID,
            lastUpdatedById: USER_ALICE_ID,
            createdAt: new Date('2026-06-01T08:00:00.000Z'),
            updatedAt: new Date('2026-06-18T10:00:00.000Z'),
          },
        ),
      ]);
    });

    it('resolves slugId, evaluates formulas, attaches user summaries without email, and filters unauthorized relationTitles', async () => {
      const res = await service.queryRows(
        {
          pageId: 'tasksbase1',
          shareId: 'share-key-123',
        },
        makeWorkspace(),
        null,
      );

      expect(accessService.resolveReadAccess).toHaveBeenCalledWith(
        'tasksbase1',
        expect.objectContaining({ id: WORKSPACE_ID }),
        null,
        { shareId: 'share-key-123', spaceSlug: undefined },
      );
      expect(res.totalCount).toBe(3);
      expect(res.limit).toBe(100);
      expect(res.offset).toBe(0);
      expect(res.hasMore).toBe(false);
      expect(res.nextOffset).toBeNull();
      expect(res.rows[0].computedCells['prp_formula']).toBe(20);
      expect(res.rows[0].creator).toEqual({
        id: USER_ALICE_ID,
        name: 'Alice',
        avatarUrl: '/a.png',
      });
      expect((res.rows[0].creator as any).email).toBeUndefined();
      expect(res.rows[0].lastUpdatedBy).toEqual({
        id: USER_BOB_ID,
        name: 'Bob',
        avatarUrl: null,
      });

      // Accessible target base row is included; SECRET_BASE_ID row is excluded
      expect(res.relationTitles).toEqual({
        'target-row-1': {
          id: 'target-row-1',
          pageId: TARGET_BASE_ID,
          title: 'Apollo Launch',
        },
        'target-row-2': {
          id: 'target-row-2',
          pageId: TARGET_BASE_ID,
          title: 'Mercury Ops',
        },
      });
    });

    it('falls back to view.config filters, sorts, and groupByPropertyId when omitted, and allows explicit overrides', async () => {
      storeViews.set(BASE_PAGE_ID, [
        {
          id: 'view-1',
          pageId: BASE_PAGE_ID,
          name: 'Active',
          type: 'table',
          position: 'a0',
          workspaceId: WORKSPACE_ID,
          creatorId: USER_ALICE_ID,
          createdAt: NOW_ISO,
          updatedAt: NOW_ISO,
          config: {
            filters: [
              { id: 'f1', propertyId: 'prp_score', operator: 'gte', value: 10 },
            ],
            sorts: [{ propertyId: 'prp_score', direction: 'desc' }],
            groupByPropertyId: 'prp_status',
          },
        },
      ]);

      const fromView = await service.queryRows(
        { pageId: BASE_PAGE_ID, viewId: 'view-1' },
        makeWorkspace(),
        makeUser(),
      );
      expect(fromView.rows.map((r) => r.id)).toEqual(['row-3', 'row-1']);
      expect(fromView.groups).toBeDefined();

      // Explicit empty filters + null groupByPropertyId override view config
      const overridden = await service.queryRows(
        {
          pageId: BASE_PAGE_ID,
          viewId: 'view-1',
          filters: [],
          sorts: [{ propertyId: 'prp_score', direction: 'asc' }],
          groupByPropertyId: null,
        },
        makeWorkspace(),
        makeUser(),
      );
      expect(overridden.rows.map((r) => r.id)).toEqual([
        'row-2',
        'row-1',
        'row-3',
      ]);
      expect(overridden.groups).toBeUndefined();
    });

    it('supports all 19 filter operators across text, number, choice, entity, date, checkbox, formula, and system columns with AND/OR', async () => {
      // Text operators: starts_with, ends_with, contains, not_contains (including null rows!)
      const starts = await service.queryRows(
        {
          pageId: BASE_PAGE_ID,
          filters: [
            {
              id: '1',
              propertyId: 'prp_title',
              operator: 'starts_with',
              value: 'alp',
            },
          ],
        },
        makeWorkspace(),
        makeUser(),
      );
      expect(starts.rows.map((r) => r.id)).toEqual(['row-1']);

      const ends = await service.queryRows(
        {
          pageId: BASE_PAGE_ID,
          filters: [
            {
              id: '1',
              propertyId: 'prp_email',
              operator: 'ends_with',
              value: 'example.com',
            },
            {
              id: '2',
              propertyId: 'prp_url',
              operator: 'not_contains',
              value: 'beta',
            },
          ],
          filterConjunction: 'and',
        },
        makeWorkspace(),
        makeUser(),
      );
      expect(ends.rows.map((r) => r.id)).toEqual(['row-1']);

      // Choice & multi_select: is_any_of, is_none_of (including empty row-3 matching is_none_of!)
      const multiAny = await service.queryRows(
        {
          pageId: BASE_PAGE_ID,
          filters: [
            {
              id: '1',
              propertyId: 'prp_tags',
              operator: 'is_any_of',
              value: ['opt_bug'],
            },
          ],
        },
        makeWorkspace(),
        makeUser(),
      );
      expect(multiAny.rows.map((r) => r.id)).toEqual(['row-1']);

      const noneOf = await service.queryRows(
        {
          pageId: BASE_PAGE_ID,
          filters: [
            {
              id: '1',
              propertyId: 'prp_priority',
              operator: 'is_none_of',
              value: ['opt_high'],
            },
          ],
        },
        makeWorkspace(),
        makeUser(),
      );
      expect(noneOf.rows.map((r) => r.id)).toEqual(['row-2', 'row-3']);

      // Checkbox: unset/null treated as false
      const unchecked = await service.queryRows(
        {
          pageId: BASE_PAGE_ID,
          filters: [
            { id: '1', propertyId: 'prp_done', operator: 'eq', value: false },
          ],
        },
        makeWorkspace(),
        makeUser(),
      );
      expect(unchecked.rows.map((r) => r.id)).toEqual(['row-2', 'row-3']);

      // Date operators: date_is_today (2026-06-15), date_is_past, date_is_future, date_within_past_days, date_within_next_days
      const todayRes = await service.queryRows(
        {
          pageId: BASE_PAGE_ID,
          filters: [
            { id: '1', propertyId: 'prp_due', operator: 'date_is_today' },
          ],
        },
        makeWorkspace(),
        makeUser(),
      );
      expect(todayRes.rows.map((r) => r.id)).toEqual(['row-1']);

      const pastRes = await service.queryRows(
        {
          pageId: BASE_PAGE_ID,
          filters: [
            { id: '1', propertyId: 'prp_due', operator: 'date_is_past' },
          ],
        },
        makeWorkspace(),
        makeUser(),
      );
      expect(pastRes.rows.map((r) => r.id)).toEqual(['row-2']);

      const futureWithin7 = await service.queryRows(
        {
          pageId: BASE_PAGE_ID,
          filters: [
            {
              id: '1',
              propertyId: 'prp_due',
              operator: 'date_within_next_days',
              value: 7,
            },
            { id: '2', propertyId: 'prp_due', operator: 'date_is_future' },
          ],
        },
        makeWorkspace(),
        makeUser(),
      );
      expect(futureWithin7.rows.map((r) => r.id)).toEqual(['row-3']);

      const pastWithin6 = await service.queryRows(
        {
          pageId: BASE_PAGE_ID,
          filters: [
            {
              id: '1',
              propertyId: 'prp_ctime',
              operator: 'date_within_past_days',
              value: 6,
            },
          ],
        },
        makeWorkspace(),
        makeUser(),
      );
      expect(pastWithin6.rows.map((r) => r.id)).toEqual(['row-1', 'row-2']);

      // Formula numeric gt/lt & system created_by + OR conjunction
      const orFormulaAndSystem = await service.queryRows(
        {
          pageId: BASE_PAGE_ID,
          filterConjunction: 'or',
          filters: [
            { id: '1', propertyId: 'prp_formula', operator: 'gt', value: 80 },
            {
              id: '2',
              propertyId: 'prp_cby',
              operator: 'eq',
              value: USER_BOB_ID,
            },
          ],
        },
        makeWorkspace(),
        makeUser(),
      );
      expect(orFormulaAndSystem.rows.map((r) => r.id)).toEqual([
        'row-2',
        'row-3',
      ]);

      // Entity arrays: person, page, relation + is_empty / is_not_empty
      const hasDocPage = await service.queryRows(
        {
          pageId: BASE_PAGE_ID,
          filters: [
            { id: '1', propertyId: 'prp_doc', operator: 'is_not_empty' },
            {
              id: '2',
              propertyId: 'prp_rel',
              operator: 'contains',
              value: 'Apollo',
            },
          ],
        },
        makeWorkspace(),
        makeUser(),
      );
      expect(hasDocPage.rows.map((r) => r.id)).toEqual(['row-1']);

      const emptyRelation = await service.queryRows(
        {
          pageId: BASE_PAGE_ID,
          filters: [{ id: '1', propertyId: 'prp_rel', operator: 'is_empty' }],
        },
        makeWorkspace(),
        makeUser(),
      );
      expect(emptyRelation.rows.map((r) => r.id)).toEqual(['row-3']);
    });

    it('sorts multi-column with NULLS LAST and strict position COLLATE "C" ASCII tiebreaker', async () => {
      storeRows.set(BASE_PAGE_ID, [
        makeRowRecord('r-lower', 'a0', { prp_score: 10, prp_title: 'Same' }),
        makeRowRecord('r-upper', 'Z9', { prp_score: 10, prp_title: 'Same' }),
        makeRowRecord('r-null', 'A0', { prp_title: 'Empty score' }),
        makeRowRecord('r-high', 'b0', { prp_score: 100, prp_title: 'Hundred' }),
      ]);

      // In ASCII / COLLATE "C", 'Z9' (90) < 'a0' (97), and null sorts LAST even in ASC
      const ascRes = await service.queryRows(
        {
          pageId: BASE_PAGE_ID,
          sorts: [{ propertyId: 'prp_score', direction: 'asc' }],
        },
        makeWorkspace(),
        makeUser(),
      );
      expect(ascRes.rows.map((r) => r.id)).toEqual([
        'r-upper',
        'r-lower',
        'r-high',
        'r-null',
      ]);

      const descRes = await service.queryRows(
        {
          pageId: BASE_PAGE_ID,
          sorts: [{ propertyId: 'prp_score', direction: 'desc' }],
        },
        makeWorkspace(),
        makeUser(),
      );
      expect(descRes.rows.map((r) => r.id)).toEqual([
        'r-high',
        'r-upper',
        'r-lower',
        'r-null',
      ]);
    });

    it('supports search across option labels, person names, relation titles, and formulas, plus pagination and group summaries', async () => {
      const searchByRelation = await service.queryRows(
        {
          pageId: BASE_PAGE_ID,
          search: 'mercury',
        },
        makeWorkspace(),
        makeUser(),
      );
      expect(searchByRelation.rows.map((r) => r.id)).toEqual(['row-2']);

      // Grouping + pagination: groups reflect total matching dataset (3 rows), while rows page has limit=1, offset=1
      const pagedGrouped = await service.queryRows(
        {
          pageId: BASE_PAGE_ID,
          groupByPropertyId: 'prp_status',
          limit: 1,
          offset: 1,
        },
        makeWorkspace(),
        makeUser(),
      );
      expect(pagedGrouped.totalCount).toBe(3);
      expect(pagedGrouped.limit).toBe(1);
      expect(pagedGrouped.offset).toBe(1);
      expect(pagedGrouped.hasMore).toBe(true);
      expect(pagedGrouped.nextOffset).toBe(2);
      expect(pagedGrouped.rows).toHaveLength(1);
      expect(pagedGrouped.groups).toEqual([
        { key: 'opt_todo', label: 'Not started', color: 'gray', count: 1 },
        { key: 'opt_doing', label: 'In progress', color: 'blue', count: 1 },
        { key: 'opt_done', label: 'Done', color: 'green', count: 0 },
        { key: '__empty__', label: 'No Status', count: 1 },
      ]);
    });

    it('handles formula error values (#DIV/0!), option-name choice filtering, and grouping on checkbox, multi_select, and formula', async () => {
      storeRows.get(BASE_PAGE_ID)!.push(
        makeRowRecord('row-err', 'a3', {
          prp_title: 'Error row',
          prp_score: -999,
        }),
      );

      // Filter formula eq '#DIV/0!'
      const errEq = await service.queryRows(
        {
          pageId: BASE_PAGE_ID,
          filters: [
            {
              id: 'f1',
              propertyId: 'prp_formula',
              operator: 'eq',
              value: '#DIV/0!',
            },
          ],
        },
        makeWorkspace(),
        makeUser(),
      );
      expect(errEq.rows.map((r) => r.id)).toEqual(['row-err']);

      // Formula numeric gt excludes error rows cleanly; sorting formula places error NULLS LAST
      const sortedFormula = await service.queryRows(
        {
          pageId: BASE_PAGE_ID,
          sorts: [{ propertyId: 'prp_formula', direction: 'asc' }],
        },
        makeWorkspace(),
        makeUser(),
      );
      expect(sortedFormula.rows.map((r) => r.id)).toEqual([
        'row-2',
        'row-1',
        'row-3',
        'row-err',
      ]);

      // Choice filter by human-readable option name (case-insensitive)
      const byStatusLabel = await service.queryRows(
        {
          pageId: BASE_PAGE_ID,
          filters: [
            {
              id: 'f1',
              propertyId: 'prp_status',
              operator: 'eq',
              value: 'in progress',
            },
          ],
        },
        makeWorkspace(),
        makeUser(),
      );
      expect(byStatusLabel.rows.map((r) => r.id)).toEqual(['row-1']);

      // Group by checkbox
      const checkboxGroups = await service.queryRows(
        {
          pageId: BASE_PAGE_ID,
          groupByPropertyId: 'prp_done',
        },
        makeWorkspace(),
        makeUser(),
      );
      expect(checkboxGroups.groups).toEqual([
        { key: 'true', label: 'Checked', count: 1 },
        { key: 'false', label: 'Unchecked', count: 3 },
      ]);

      // Group by multi_select
      const multiGroups = await service.queryRows(
        {
          pageId: BASE_PAGE_ID,
          groupByPropertyId: 'prp_tags',
        },
        makeWorkspace(),
        makeUser(),
      );
      expect(multiGroups.groups).toEqual([
        { key: 'opt_bug', label: 'Bug', color: 'red', count: 1 },
        { key: 'opt_feat', label: 'Feature', color: 'green', count: 1 },
        { key: 'opt_docs', label: 'Docs', color: 'blue', count: 1 },
        { key: '__empty__', label: 'No Tags', count: 2 },
      ]);
    });

    it('uses SQL pushdown fast path when eligible and hydrates formulas & pagination metadata', async () => {
      repo.queryRowsWithSqlPushdown.mockResolvedValueOnce({
        rows: [storeRows.get(BASE_PAGE_ID)![0]],
        totalCount: 3,
      });

      const res = await service.queryRows(
        {
          pageId: BASE_PAGE_ID,
          filters: [
            { id: 'f1', propertyId: 'prp_score', operator: 'gte', value: 5 },
          ],
          sorts: [{ propertyId: 'prp_score', direction: 'desc' }],
          limit: 1,
          offset: 0,
        },
        makeWorkspace(),
        makeUser(),
      );

      expect(repo.queryRowsWithSqlPushdown).toHaveBeenCalledTimes(1);
      expect(res.totalCount).toBe(3);
      expect(res.hasMore).toBe(true);
      expect(res.nextOffset).toBe(1);
      expect(res.rows[0].computedCells['prp_formula']).toBe(20);
      expect(res.relationTitles?.['target-row-1']?.title).toBe('Apollo Launch');
    });

    it('does not coerce empty string, null, or invalid numeric filter operands to 0 across number, relative-date, and SQL pushdown parity', async () => {
      storeRows.set(BASE_PAGE_ID, [
        makeRowRecord('row-zero', 'a0', {
          prp_title: 'Zero score today',
          prp_score: 0,
          prp_due: '2026-06-15',
        }),
        makeRowRecord('row-ten', 'a1', {
          prp_title: 'Ten score',
          prp_score: 10,
          prp_due: '2026-06-18',
        }),
      ]);

      // Empty string or null on number eq MUST NOT match score === 0
      for (const emptyVal of ['', '   ', null]) {
        const eqEmpty = await service.queryRows(
          {
            pageId: BASE_PAGE_ID,
            filters: [
              {
                id: 'f1',
                propertyId: 'prp_score',
                operator: 'eq',
                value: emptyVal,
              },
            ],
          },
          makeWorkspace(),
          makeUser(),
        );
        expect(eqEmpty.rows).toEqual([]);

        const pastDaysEmpty = await service.queryRows(
          {
            pageId: BASE_PAGE_ID,
            filters: [
              {
                id: 'f2',
                propertyId: 'prp_due',
                operator: 'date_within_past_days',
                value: emptyVal,
              },
            ],
          },
          makeWorkspace(),
          makeUser(),
        );
        expect(pastDaysEmpty.rows).toEqual([]);

        const nextDaysEmpty = await service.queryRows(
          {
            pageId: BASE_PAGE_ID,
            filters: [
              {
                id: 'f3',
                propertyId: 'prp_due',
                operator: 'date_within_next_days',
                value: emptyVal,
              },
            ],
          },
          makeWorkspace(),
          makeUser(),
        );
        expect(nextDaysEmpty.rows).toEqual([]);
      }

      // Valid "0" string and 0 number still match score === 0
      const eqZero = await service.queryRows(
        {
          pageId: BASE_PAGE_ID,
          filters: [
            { id: 'f4', propertyId: 'prp_score', operator: 'eq', value: '0' },
          ],
        },
        makeWorkspace(),
        makeUser(),
      );
      expect(eqZero.rows.map((r) => r.id)).toEqual(['row-zero']);

      // Invalid numeric operand on 'neq' matches all rows in JS AND compiles to TRUE (not FALSE) in SQL pushdown
      const neqInvalidJs = await service.queryRows(
        {
          pageId: BASE_PAGE_ID,
          filters: [
            { id: 'f5', propertyId: 'prp_score', operator: 'neq', value: '' },
          ],
        },
        makeWorkspace(),
        makeUser(),
      );
      expect(neqInvalidJs.rows.map((r) => r.id)).toEqual([
        'row-zero',
        'row-ten',
      ]);
    });
  });

  describe('createRow, updateCells, moveRow, deleteRows & two-way relations', () => {
    it('creates a row with fractional position, coerces cells, syncs two-way relation backlinks, and broadcasts base:row:created', async () => {
      storeRows.set(BASE_PAGE_ID, [
        makeRowRecord('row-a', 'a0', { prp_title: 'First' }),
        makeRowRecord('row-c', 'a2', { prp_title: 'Third' }),
      ]);

      const created = await service.createRow(
        {
          pageId: BASE_PAGE_ID,
          afterRowId: 'row-a',
          cells: {
            prp_title: 'Second',
            prp_score: 25,
            prp_url: '',
            prp_rel: ['target-row-1'],
          },
        },
        makeWorkspace(),
        makeUser(),
      );

      // Inserted strictly between 'a0' and 'a2'
      expect(created.row.position > 'a0').toBe(true);
      expect(created.row.position < 'a2').toBe(true);
      expect(created.row.cells).toEqual({
        prp_title: 'Second',
        prp_score: 25,
        prp_rel: ['target-row-1'],
      });
      expect(created.row.computedCells['prp_formula']).toBe(50);

      // Reciprocal target row received backlink to created.row.id
      const targetRow = (storeRows.get(TARGET_BASE_ID) ?? []).find(
        (r) => r.id === 'target-row-1',
      );
      expect(targetRow?.cells['prp_target_tasks']).toEqual([created.row.id]);

      expect(realtimePublisher.publishBaseEvent).toHaveBeenCalledWith(
        expect.objectContaining({
          event: 'base:row:created',
          pageId: BASE_PAGE_ID,
          actorId: USER_ALICE_ID,
          payload: expect.objectContaining({
            row: expect.objectContaining({ id: created.row.id }),
          }),
        }),
      );
    });

    it('rejects writing unknown or computed properties in createRow and updateCells', async () => {
      await expect(
        service.createRow(
          {
            pageId: BASE_PAGE_ID,
            cells: { prp_nonexistent: 'bad' },
          },
          makeWorkspace(),
          makeUser(),
        ),
      ).rejects.toThrow(BadRequestException);

      await expect(
        service.createRow(
          {
            pageId: BASE_PAGE_ID,
            cells: { prp_formula: 123 },
          },
          makeWorkspace(),
          makeUser(),
        ),
      ).rejects.toThrow(BadRequestException);
    });

    it('updates cells atomically via jsonb_set_many (null deletes key), syncs added & removed two-way relations, and broadcasts base:row:updated', async () => {
      storeRows.set(BASE_PAGE_ID, [
        makeRowRecord('row-1', 'a0', {
          prp_title: 'Initial',
          prp_score: 10,
          prp_rel: ['target-row-1'],
        }),
      ]);
      // Pre-populate reciprocal link on target-row-1
      const t1 = (storeRows.get(TARGET_BASE_ID) ?? []).find(
        (r) => r.id === 'target-row-1',
      )!;
      t1.cells['prp_target_tasks'] = ['row-1'];

      const updated = await service.updateCells(
        {
          pageId: BASE_PAGE_ID,
          rowId: 'row-1',
          cells: {
            prp_title: null,
            prp_score: 40,
            prp_rel: ['target-row-2'],
          },
        },
        makeWorkspace(),
        makeUser(USER_BOB_ID, 'Bob'),
      );

      expect(updated.row.cells['prp_title']).toBeUndefined();
      expect(updated.row.cells['prp_score']).toBe(40);
      expect(updated.row.computedCells['prp_formula']).toBe(80);
      expect(updated.row.lastUpdatedById).toBe(USER_BOB_ID);

      // target-row-1 had its backlink cleared (deleted key); target-row-2 had 'row-1' added
      const afterT1 = (storeRows.get(TARGET_BASE_ID) ?? []).find(
        (r) => r.id === 'target-row-1',
      )!;
      const afterT2 = (storeRows.get(TARGET_BASE_ID) ?? []).find(
        (r) => r.id === 'target-row-2',
      )!;
      expect(afterT1.cells['prp_target_tasks']).toBeUndefined();
      expect(afterT2.cells['prp_target_tasks']).toEqual(['row-1']);

      expect(realtimePublisher.publishBaseEvent).toHaveBeenCalledWith(
        expect.objectContaining({
          event: 'base:row:updated',
          pageId: BASE_PAGE_ID,
          actorId: USER_BOB_ID,
        }),
      );
    });

    it('throws NotFoundException when updating or moving a non-existent row', async () => {
      await expect(
        service.updateCells(
          {
            pageId: BASE_PAGE_ID,
            rowId: 'missing-row',
            cells: { prp_title: 'x' },
          },
          makeWorkspace(),
          makeUser(),
        ),
      ).rejects.toThrow(NotFoundException);

      await expect(
        service.moveRow(
          {
            pageId: BASE_PAGE_ID,
            rowId: 'missing-row',
            afterRowId: null,
          },
          makeWorkspace(),
          makeUser(),
        ),
      ).rejects.toThrow(NotFoundException);
    });

    it('moves a row before target row with optional groupPatch and broadcasts base:row:reordered', async () => {
      storeRows.set(BASE_PAGE_ID, [
        makeRowRecord('row-1', 'a1', {
          prp_title: 'One',
          prp_status: 'opt_todo',
        }),
        makeRowRecord('row-2', 'a2', {
          prp_title: 'Two',
          prp_status: 'opt_todo',
        }),
      ]);

      const moved = await service.moveRow(
        {
          pageId: BASE_PAGE_ID,
          rowId: 'row-2',
          beforeRowId: 'row-1',
          groupPatch: { prp_status: 'opt_done' },
        },
        makeWorkspace(),
        makeUser(),
      );

      expect(moved.row.position < 'a1').toBe(true);
      expect(moved.row.cells['prp_status']).toBe('opt_done');
      expect(realtimePublisher.publishBaseEvent).toHaveBeenCalledWith(
        expect.objectContaining({
          event: 'base:row:reordered',
          pageId: BASE_PAGE_ID,
        }),
      );
    });

    it('soft-deletes single and batch rows, cleans reciprocal two-way relation backlinks, validates limits, and broadcasts base:rows:deleted', async () => {
      storeRows.set(BASE_PAGE_ID, [
        makeRowRecord('row-1', 'a0', { prp_rel: ['target-row-1'] }),
        makeRowRecord('row-2', 'a1', { prp_rel: ['target-row-1'] }),
      ]);
      const t1 = (storeRows.get(TARGET_BASE_ID) ?? []).find(
        (r) => r.id === 'target-row-1',
      )!;
      t1.cells['prp_target_tasks'] = ['row-1', 'row-2'];

      await expect(
        service.deleteRows(
          { pageId: BASE_PAGE_ID, rowIds: [] },
          makeWorkspace(),
          makeUser(),
        ),
      ).rejects.toThrow(BadRequestException);

      await expect(
        service.deleteRows(
          {
            pageId: BASE_PAGE_ID,
            rowIds: Array.from({ length: 501 }, (_, i) => `r-${i}`),
          },
          makeWorkspace(),
          makeUser(),
        ),
      ).rejects.toThrow(BadRequestException);

      const delRes = await service.deleteRows(
        {
          pageId: BASE_PAGE_ID,
          rowId: 'row-1',
        },
        makeWorkspace(),
        makeUser(),
      );

      expect(delRes).toEqual({
        deletedRowIds: ['row-1'],
        deletedCount: 1,
      });
      // target-row-1 retains 'row-2' while 'row-1' was scrubbed
      expect(t1.cells['prp_target_tasks']).toEqual(['row-2']);
      expect(realtimePublisher.publishBaseEvent).toHaveBeenCalledWith(
        expect.objectContaining({
          event: 'base:rows:deleted',
          pageId: BASE_PAGE_ID,
          payload: { deletedRowIds: ['row-1'], deletedCount: 1 },
        }),
      );
    });

    it('validates swapped afterRowId/beforeRowId, self-relative moveRow, and self-referencing two-way relations without infinite loops', async () => {
      storeProps.get(BASE_PAGE_ID)!.push(
        makeProp({
          id: 'prp_self_rel',
          name: 'Blocked By',
          type: 'relation',
          position: 'aZ',
          typeOptions: {
            targetPageId: BASE_PAGE_ID,
            allowMultiple: true,
            syncedPropertyId: 'prp_self_rel',
          },
        }),
      );
      storeRows.set(BASE_PAGE_ID, [
        makeRowRecord('row-first', 'a1', { prp_title: 'First' }),
        makeRowRecord('row-second', 'a2', { prp_title: 'Second' }),
      ]);

      // Swapped afterRowId (a2) and beforeRowId (a1) throws BadRequestException
      await expect(
        service.createRow(
          {
            pageId: BASE_PAGE_ID,
            afterRowId: 'row-second',
            beforeRowId: 'row-first',
          },
          makeWorkspace(),
          makeUser(),
        ),
      ).rejects.toThrow(BadRequestException);

      // Self-relative moveRow throws BadRequestException
      await expect(
        service.moveRow(
          {
            pageId: BASE_PAGE_ID,
            rowId: 'row-first',
            afterRowId: 'row-first',
          },
          makeWorkspace(),
          makeUser(),
        ),
      ).rejects.toThrow(BadRequestException);

      // Self-relation: linking row-first to itself AND row-second syncs row-second backlink without self-looping
      const updated = await service.updateCells(
        {
          pageId: BASE_PAGE_ID,
          rowId: 'row-first',
          cells: {
            prp_self_rel: ['row-first', 'row-second'],
          },
        },
        makeWorkspace(),
        makeUser(),
      );
      expect(updated.row.cells['prp_self_rel']).toEqual([
        'row-first',
        'row-second',
      ]);
      const secondRow = storeRows
        .get(BASE_PAGE_ID)!
        .find((r) => r.id === 'row-second')!;
      expect(secondRow.cells['prp_self_rel']).toEqual(['row-first']);
    });

    it('prepends at the top before firstRow when afterRowId is explicitly null in createRow, moveRow, and OpenBaseRowsRepo.findNeighborPositions', async () => {
      storeRows.set(BASE_PAGE_ID, [
        makeRowRecord('row-first', 'a1', { prp_title: 'First' }),
        makeRowRecord('row-second', 'a2', { prp_title: 'Second' }),
      ]);

      const prepended = await service.createRow(
        {
          pageId: BASE_PAGE_ID,
          afterRowId: null,
          cells: { prp_title: 'New Top' },
        },
        makeWorkspace(),
        makeUser(),
      );
      expect(prepended.row.position < 'a1').toBe(true);

      const movedToTop = await service.moveRow(
        {
          pageId: BASE_PAGE_ID,
          rowId: 'row-second',
          afterRowId: null,
        },
        makeWorkspace(),
        makeUser(),
      );
      expect(movedToTop.row.position < prepended.row.position).toBe(true);

      // Verify real OpenBaseRowsRepo.findNeighborPositions queries ASC first row on afterRowId: null
      const executedSql: string[] = [];
      const capturingDb = {
        selectFrom: jest.fn(() => {
          const chain: any = {
            select: () => chain,
            where: () => chain,
            orderBy: (col: any, dir: string) => {
              executedSql.push(`ORDER:${String(col?.sql ?? col)}:${dir}`);
              return chain;
            },
            limit: () => chain,
            executeTakeFirst: async () => ({ id: 'row-first', position: 'a1' }),
          };
          return chain;
        }),
      } as unknown as Kysely<DbInterface>;
      const realRepo = new OpenBaseRowsRepo(capturingDb);
      const neighbors = await realRepo.findNeighborPositions(BASE_PAGE_ID, {
        afterRowId: null,
      });
      expect(neighbors).toEqual({
        lowerPosition: null,
        upperPosition: 'a1',
      });
      expect(executedSql.some((s) => s.endsWith(':asc'))).toBe(true);
    });
  });

  describe('OpenBaseRowsRepo Kysely SQL pushdown compilation', () => {
    it('compiles PostgreSQL queries utilizing base_cell_text, base_cell_numeric, base_cell_timestamptz, base_cell_bool, base_cell_array, jsonb_set_many, and position COLLATE "C"', () => {
      const dummyDb = new Kysely<DbInterface>({
        dialect: {
          createAdapter: () => new PostgresAdapter(),
          createDriver: () => new DummyDriver(),
          createIntrospector: (db) => new PostgresIntrospector(db),
          createQueryCompiler: () => new PostgresQueryCompiler(),
        },
        plugins: [new CamelCasePlugin()],
      });
      const realRepo = new OpenBaseRowsRepo(dummyDb);
      const props = createAll17Properties();
      const propMap = new Map(props.map((p) => [p.id, p]));

      const query = realRepo.buildSqlRowQuery({
        pageId: BASE_PAGE_ID,
        propertiesById: propMap,
        filterConjunction: 'and',
        filters: [
          {
            id: 'f1',
            propertyId: 'prp_title',
            operator: 'contains',
            value: 'alpha',
          },
          { id: 'f2', propertyId: 'prp_score', operator: 'gte', value: 10 },
          {
            id: 'f3',
            propertyId: 'prp_due',
            operator: 'gt',
            value: '2026-06-01',
          },
          { id: 'f4', propertyId: 'prp_done', operator: 'eq', value: true },
          {
            id: 'f5',
            propertyId: 'prp_tags',
            operator: 'is_any_of',
            value: ['opt_bug'],
          },
        ],
        sorts: [{ propertyId: 'prp_score', direction: 'desc' }],
        limit: 50,
        offset: 10,
      });

      const compiled = query.compile();
      expect(compiled.sql).toContain('base_cell_text');
      expect(compiled.sql).toContain('base_cell_numeric');
      expect(compiled.sql).toContain('base_cell_timestamptz');
      expect(compiled.sql).toContain('base_cell_bool');
      expect(compiled.sql).toContain('base_cell_array');
      expect(compiled.sql).toContain('COLLATE "C"');

      const patchCompiled = realRepo
        .buildAtomicPatchQuery({
          pageId: BASE_PAGE_ID,
          rowId: BASE_PAGE_ID,
          patches: { prp_title: 'Updated', prp_old: null } as BaseCellPatchMap,
          userId: USER_ALICE_ID,
        })
        .compile();
      expect(patchCompiled.sql).toContain('jsonb_set_many');

      const neqEmptyNumCompiled = realRepo
        .buildSqlRowQuery({
          pageId: BASE_PAGE_ID,
          propertiesById: propMap,
          filterConjunction: 'and',
          filters: [
            { id: 'f1', propertyId: 'prp_score', operator: 'neq', value: '' },
          ],
          sorts: [],
        })
        .compile();
      expect(neqEmptyNumCompiled.sql).toContain('TRUE');
      expect(neqEmptyNumCompiled.sql).not.toContain('FALSE');

      const eqEmptyNumCompiled = realRepo
        .buildSqlRowQuery({
          pageId: BASE_PAGE_ID,
          propertiesById: propMap,
          filterConjunction: 'and',
          filters: [
            { id: 'f1', propertyId: 'prp_score', operator: 'eq', value: '' },
          ],
          sorts: [],
        })
        .compile();
      expect(eqEmptyNumCompiled.sql).toContain('FALSE');
    });
  });

  describe('Part 2: Per-Row Linked Rich-Text Body Pages (cells["__pageId"], endpoints, sync & cascade)', () => {
    const BODY_PAGE_1_ID = '01950000-0000-7000-8000-000000000601';
    const BODY_PAGE_2_ID = '01950000-0000-7000-8000-000000000602';
    const ROW_1_UUID = '01950000-0000-7000-8000-000000000701';
    const ROW_2_UUID = '01950000-0000-7000-8000-000000000702';

    let mockPageService: { create: jest.Mock };
    let mockPageRepo: { removePage: jest.Mock };
    let mockPageAccessService: {
      validateCanView: jest.Mock;
      validateCanViewWithPermissions: jest.Mock;
    };
    let mockPagePermissionRepo: { filterAccessiblePageIds: jest.Mock };
    let mockEventEmitter: { emit: jest.Mock };
    let storeBodyPages: Map<
      string,
      {
        id: string;
        slugId: string;
        title: string | null;
        icon: string | null;
        spaceId: string;
        spaceSlug?: string;
        workspaceId: string;
        parentPageId: string | null;
        isBase: boolean;
        isLocked?: boolean;
        content: Record<string, unknown> | null;
        textContent: string | null;
        lastUpdatedById: string | null;
        updatedAt: Date;
        deletedAt: Date | null;
        hasDirectRestriction?: boolean;
      }
    >;

    beforeEach(() => {
      storeBodyPages = new Map();
      mockPageService = {
        create: jest.fn(async (userId, workspaceId, dto, _trx, isBase) => {
          const created = {
            id: BODY_PAGE_1_ID,
            slugId: 'rowbody001',
            title: dto.title ?? '',
            icon: dto.icon ?? null,
            spaceId: dto.spaceId,
            spaceSlug: 'product',
            workspaceId,
            parentPageId: dto.parentPageId ?? null,
            isBase: Boolean(isBase),
            isLocked: false,
            content: null,
            textContent: null,
            lastUpdatedById: userId,
            updatedAt: new Date(NOW_ISO),
            deletedAt: null,
            hasDirectRestriction: false,
          };
          storeBodyPages.set(created.id, created);
          return created;
        }),
      };
      mockPageRepo = {
        removePage: jest.fn(async (pageId: string) => {
          const p = storeBodyPages.get(pageId);
          if (p) {
            p.deletedAt = new Date(NOW_ISO);
          }
        }),
      };
      mockPageAccessService = {
        validateCanView: jest.fn().mockResolvedValue(undefined),
        validateCanViewWithPermissions: jest.fn().mockResolvedValue({
          canEdit: true,
          hasRestriction: false,
        }),
      };
      mockPagePermissionRepo = {
        filterAccessiblePageIds: jest.fn(async ({ pageIds }) => pageIds),
      };
      mockEventEmitter = {
        emit: jest.fn(),
      };

      const computeHasContent = (
        textContent: string | null,
        content: Record<string, unknown> | null,
      ): boolean => {
        if (typeof textContent === 'string' && textContent.trim().length > 0) {
          return true;
        }
        const blocks = Array.isArray((content as any)?.content)
          ? (content as any).content
          : [];
        if (blocks.length > 1) return true;
        if (blocks.length === 1) {
          const b0 = blocks[0];
          if (b0?.type !== 'paragraph' && b0?.type !== 'heading') return true;
          return Array.isArray(b0?.content) && b0.content.length > 0;
        }
        return false;
      };

      Object.assign(repo, {
        findAliveRowByIdForUpdate: jest.fn(async (pageId, rowId) =>
          repo.findAliveRowById(pageId, rowId),
        ),
        findSpaceSlugById: jest.fn(async () => 'product'),
        findAliveBodyPageIndicatorsByIds: jest.fn(
          async ({ workspaceId, basePageId, pageIds }) => {
            const out: any[] = [];
            for (const pid of pageIds) {
              const p = storeBodyPages.get(pid);
              if (
                p &&
                !p.deletedAt &&
                p.workspaceId === workspaceId &&
                p.parentPageId === basePageId &&
                !p.isBase
              ) {
                out.push({
                  id: p.id,
                  slugId: p.slugId,
                  title: p.title,
                  updatedAt: p.updatedAt,
                  hasContent: computeHasContent(p.textContent, p.content),
                  hasDirectRestriction: Boolean(p.hasDirectRestriction),
                });
              }
            }
            return out;
          },
        ),
        findAliveBodyPageById: jest.fn(
          async ({ workspaceId, basePageId, bodyPageId }) => {
            const p = storeBodyPages.get(bodyPageId);
            if (
              !p ||
              p.deletedAt ||
              p.workspaceId !== workspaceId ||
              p.parentPageId !== basePageId ||
              p.isBase
            ) {
              return null;
            }
            return { ...p };
          },
        ),
        findAlivePageByIdOrSlugForRowLookup: jest.fn(
          async (idOrSlug: string, workspaceId: string) => {
            for (const p of storeBodyPages.values()) {
              if (
                !p.deletedAt &&
                p.workspaceId === workspaceId &&
                (p.id === idOrSlug || p.slugId === idOrSlug)
              ) {
                return { ...p };
              }
            }
            return null;
          },
        ),
        findAliveRowByBodyPageId: jest.fn(
          async (basePageId: string, bodyPageId: string) => {
            const rows = (storeRows.get(basePageId) ?? []).filter(
              (r) => !r.deletedAt,
            );
            return rows.find((r) => r.cells['__pageId'] === bodyPageId) ?? null;
          },
        ),
        findAliveRowsLinkingBodyPage: jest.fn(
          async (basePageId: string, bodyPageId: string) => {
            return (storeRows.get(basePageId) ?? []).filter(
              (r) => !r.deletedAt && r.cells['__pageId'] === bodyPageId,
            );
          },
        ),
        syncAliveBodyPageTitle: jest.fn(
          async ({
            workspaceId,
            basePageId,
            bodyPageId,
            nextTitle,
            userId,
          }) => {
            const p = storeBodyPages.get(bodyPageId);
            if (
              !p ||
              p.deletedAt ||
              p.workspaceId !== workspaceId ||
              p.parentPageId !== basePageId ||
              p.isBase ||
              p.title === nextTitle
            ) {
              return false;
            }
            p.title = nextTitle;
            p.lastUpdatedById = userId;
            p.updatedAt = new Date(NOW_ISO);
            return true;
          },
        ),
        findVerifiedAliveChildBodyPageIds: jest.fn(
          async ({ workspaceId, basePageId, pageIds }) => {
            return pageIds.filter((pid: string) => {
              const p = storeBodyPages.get(pid);
              return Boolean(
                p &&
                !p.deletedAt &&
                p.workspaceId === workspaceId &&
                p.parentPageId === basePageId &&
                !p.isBase,
              );
            });
          },
        ),
        findBodyPagesWithParentBaseForSync: jest.fn(
          async (pageIds: string[]) => {
            const out: any[] = [];
            for (const idOrSlug of pageIds) {
              for (const p of storeBodyPages.values()) {
                if (
                  !p.deletedAt &&
                  !p.isBase &&
                  p.parentPageId === BASE_PAGE_ID &&
                  (p.id === idOrSlug || p.slugId === idOrSlug)
                ) {
                  out.push({
                    id: p.id,
                    slugId: p.slugId,
                    title: p.title,
                    lastUpdatedById: p.lastUpdatedById,
                    workspaceId: p.workspaceId,
                    basePageId: BASE_PAGE_ID,
                    baseSchemaVersion: 3,
                    hasContent: computeHasContent(p.textContent, p.content),
                  });
                }
              }
            }
            return out;
          },
        ),
        findAliveRowsByLinkedBodyPageIds: jest.fn(async (pageIds: string[]) => {
          const set = new Set(pageIds);
          const out: any[] = [];
          for (const [bId, rows] of storeRows.entries()) {
            for (const r of rows) {
              const linked = r.cells['__pageId'];
              if (
                !r.deletedAt &&
                typeof linked === 'string' &&
                set.has(linked)
              ) {
                out.push({
                  row: r,
                  basePageId: bId,
                  baseSchemaVersion: 3,
                });
              }
            }
          }
          return out;
        }),
        findActiveSpaceMembersForRowContext: jest.fn(async () => [
          {
            id: USER_ALICE_ID,
            name: 'Alice',
            avatarUrl: '/a.png',
            email: 'alice@example.com',
          },
        ]),
        findAccessibleSpacePagesForRowContext: jest.fn(async () => [
          {
            id: DOC_PAGE_1_ID,
            slugId: 'specdoc001',
            title: 'Architecture Spec',
            icon: null,
            spaceId: '01950000-0000-7000-8000-000000000999',
            isBase: false,
          },
        ]),
        findReferencedUserIdsInBaseRows: jest.fn(async () => [USER_ALICE_ID]),
        findPublicUserSummariesByIds: jest.fn(async () => [
          {
            id: USER_ALICE_ID,
            name: 'Alice',
            avatarUrl: '/a.png',
          },
        ]),
        findPublicAccessiblePagesForRowContext: jest.fn(async () => []),
      });

      service = new (OpenBaseRowsService as any)(
        repo,
        accessService,
        formulaEngine,
        cellCoercer,
        realtimePublisher,
        mockPageService,
        mockPageRepo,
        mockPageAccessService,
        mockPagePermissionRepo,
        mockEventEmitter,
      );
    });

    it('rejects any client cell key starting with "__" in createRow, updateCells, and moveRow (groupPatch)', async () => {
      expect(computeBodyPageHasContent(null, null)).toBe(false);
      expect(
        computeBodyPageHasContent('   \n\t  ', {
          type: 'doc',
          content: [{ type: 'paragraph' }],
        }),
      ).toBe(false);
      expect(
        computeBodyPageHasContent('', {
          type: 'doc',
          content: [{ type: 'heading', attrs: { level: 1 } }],
        }),
      ).toBe(false);
      expect(computeBodyPageHasContent('Hello world', null)).toBe(true);
      expect(
        computeBodyPageHasContent('', {
          type: 'doc',
          content: [{ type: 'image', attrs: { src: '/a.png' } }],
        }),
      ).toBe(true);
      expect(
        computeBodyPageHasContent('', {
          type: 'doc',
          content: [{ type: 'horizontalRule' }],
        }),
      ).toBe(true);
      expect(
        computeBodyPageHasContent('', {
          type: 'doc',
          content: [{ type: 'paragraph' }, { type: 'paragraph' }],
        }),
      ).toBe(true);

      storeRows.set(BASE_PAGE_ID, [
        makeRowRecord(ROW_1_UUID, 'a0', { prp_title: 'Task 1' }),
        makeRowRecord(ROW_2_UUID, 'a1', { prp_title: 'Task 2' }),
      ]);

      await expect(
        service.createRow(
          {
            pageId: BASE_PAGE_ID,
            cells: { __pageId: BODY_PAGE_1_ID },
          },
          makeWorkspace(),
          makeUser(),
        ),
      ).rejects.toThrow(
        new BadRequestException(
          'Reserved metadata cell key cannot be written directly',
        ),
      );

      await expect(
        service.updateCells(
          {
            pageId: BASE_PAGE_ID,
            rowId: ROW_1_UUID,
            cells: { __customMeta: 'forbidden' },
          },
          makeWorkspace(),
          makeUser(),
        ),
      ).rejects.toThrow(
        new BadRequestException(
          'Reserved metadata cell key cannot be written directly',
        ),
      );

      await expect(
        service.moveRow(
          {
            pageId: BASE_PAGE_ID,
            rowId: ROW_2_UUID,
            beforeRowId: ROW_1_UUID,
            groupPatch: { __pageId: null },
          },
          makeWorkspace(),
          makeUser(),
        ),
      ).rejects.toThrow(
        new BadRequestException(
          'Reserved metadata cell key cannot be written directly',
        ),
      );
    });

    it('lazily creates a child body page via ensureRowPage with FOR UPDATE lock, broadcasts base:row:updated, and is idempotent on repeat calls', async () => {
      storeRows.set(BASE_PAGE_ID, [
        makeRowRecord(ROW_1_UUID, 'a0', {
          prp_title: 'Design Row Architecture',
          prp_score: 15,
        }),
      ]);

      const first = await (service as any).ensureRowPage(
        { pageId: BASE_PAGE_ID, rowId: ROW_1_UUID },
        makeWorkspace(),
        makeUser(),
      );

      expect((repo as any).findAliveRowByIdForUpdate).toHaveBeenCalledWith(
        BASE_PAGE_ID,
        ROW_1_UUID,
        expect.anything(),
      );
      expect(mockPageService.create).toHaveBeenCalledTimes(1);
      expect(mockPageService.create).toHaveBeenCalledWith(
        USER_ALICE_ID,
        WORKSPACE_ID,
        expect.objectContaining({
          parentPageId: BASE_PAGE_ID,
          title: 'Design Row Architecture',
        }),
        expect.anything(),
        false,
      );
      expect(first.created).toBe(true);
      expect(first.page).toEqual(
        expect.objectContaining({
          id: BODY_PAGE_1_ID,
          slugId: 'rowbody001',
          title: 'Design Row Architecture',
          spaceSlug: 'product',
          hasContent: false,
          canOpenFullPage: true,
        }),
      );
      expect(first.row.cells['__pageId']).toBe(BODY_PAGE_1_ID);
      expect(first.row.computedCells['prp_formula']).toBe(30);
      expect(first.row.bodyPage).toEqual({
        id: BODY_PAGE_1_ID,
        slugId: 'rowbody001',
        hasContent: false,
      });
      expect(realtimePublisher.publishBaseEvent).toHaveBeenCalledWith(
        expect.objectContaining({
          event: 'base:row:updated',
          pageId: BASE_PAGE_ID,
          payload: expect.objectContaining({
            rowId: ROW_1_UUID,
            cellsPatch: { __pageId: BODY_PAGE_1_ID },
          }),
        }),
      );

      // Second call is idempotent: created=false, no duplicate page creation or broadcast
      realtimePublisher.publishBaseEvent.mockClear();
      const second = await (service as any).ensureRowPage(
        { pageId: BASE_PAGE_ID, rowId: ROW_1_UUID },
        makeWorkspace(),
        makeUser(),
      );
      expect(second.created).toBe(false);
      expect(second.page.id).toBe(BODY_PAGE_1_ID);
      expect(mockPageService.create).toHaveBeenCalledTimes(1);
      expect(realtimePublisher.publishBaseEvent).not.toHaveBeenCalled();
    });

    it('enriches IBaseRow.bodyPage across queryRows, updateCells, and moveRow, hiding restricted child pages from unauthorized/public callers', async () => {
      storeBodyPages.set(BODY_PAGE_1_ID, {
        id: BODY_PAGE_1_ID,
        slugId: 'rowbody001',
        title: 'Task 1',
        icon: null,
        spaceId: '01950000-0000-7000-8000-000000000999',
        spaceSlug: 'product',
        workspaceId: WORKSPACE_ID,
        parentPageId: BASE_PAGE_ID,
        isBase: false,
        content: {
          type: 'doc',
          content: [
            {
              type: 'paragraph',
              content: [{ type: 'text', text: 'Detailed spec body' }],
            },
          ],
        },
        textContent: 'Detailed spec body',
        lastUpdatedById: USER_ALICE_ID,
        updatedAt: new Date(NOW_ISO),
        deletedAt: null,
        hasDirectRestriction: true,
      });

      storeRows.set(BASE_PAGE_ID, [
        makeRowRecord(ROW_1_UUID, 'a0', {
          prp_title: 'Task 1',
          __pageId: BODY_PAGE_1_ID,
        }),
        makeRowRecord(ROW_2_UUID, 'a1', {
          prp_title: 'Task 2',
        }),
      ]);

      // Authenticated user with access sees bodyPage.hasContent = true
      const authedQuery = await service.queryRows(
        { pageId: BASE_PAGE_ID, search: 'Task' },
        makeWorkspace(),
        makeUser(),
      );
      expect(authedQuery.rows[0].bodyPage).toEqual({
        id: BODY_PAGE_1_ID,
        slugId: 'rowbody001',
        hasContent: true,
      });
      expect(authedQuery.rows[1].bodyPage).toBeNull();

      // Public share access hides child bodyPage when hasDirectRestriction is true
      accessService.resolveReadAccess.mockResolvedValueOnce({
        page: makeBasePage(BASE_PAGE_ID),
        canView: true,
        canEdit: false,
        hasRestriction: false,
        isPublicAccess: true,
        share: {
          id: 'shr-1',
          key: 'pub-key',
          pageId: BASE_PAGE_ID,
          includeSubPages: true,
        },
      });
      const pubQuery = await service.queryRows(
        { pageId: BASE_PAGE_ID, shareId: 'pub-key', search: 'Task' },
        makeWorkspace(),
        null,
      );
      expect(pubQuery.rows[0].bodyPage).toBeNull();

      // updateCells and moveRow preserve row.bodyPage on response & realtime payload
      storeBodyPages.get(BODY_PAGE_1_ID)!.hasDirectRestriction = false;
      const updated = await service.updateCells(
        {
          pageId: BASE_PAGE_ID,
          rowId: ROW_1_UUID,
          cells: { prp_score: 9 },
        },
        makeWorkspace(),
        makeUser(),
      );
      expect(updated.row.bodyPage).toEqual({
        id: BODY_PAGE_1_ID,
        slugId: 'rowbody001',
        hasContent: true,
      });

      const moved = await service.moveRow(
        {
          pageId: BASE_PAGE_ID,
          rowId: ROW_1_UUID,
          afterRowId: ROW_2_UUID,
        },
        makeWorkspace(),
        makeUser(),
      );
      expect(moved.row.bodyPage).toEqual({
        id: BODY_PAGE_1_ID,
        slugId: 'rowbody001',
        hasContent: true,
      });
    });

    it('resolves getRowPageContent and findRowByBodyPage with zero DB writes, public share canOpenFullPage rules, and email redaction', async () => {
      storeBodyPages.set(BODY_PAGE_1_ID, {
        id: BODY_PAGE_1_ID,
        slugId: 'rowbody001',
        title: 'Fresh Page Title',
        icon: '📝',
        spaceId: '01950000-0000-7000-8000-000000000999',
        spaceSlug: 'product',
        workspaceId: WORKSPACE_ID,
        parentPageId: BASE_PAGE_ID,
        isBase: false,
        content: {
          type: 'doc',
          content: [{ type: 'image', attrs: { src: '/img.png' } }],
        },
        textContent: '',
        lastUpdatedById: USER_ALICE_ID,
        updatedAt: new Date('2026-06-20T00:00:00.000Z'),
        deletedAt: null,
        hasDirectRestriction: false,
      });
      storeBodyPages.set(BODY_PAGE_2_ID, {
        id: BODY_PAGE_2_ID,
        slugId: 'normalchild',
        title: 'Normal Subpage Under Base',
        icon: null,
        spaceId: '01950000-0000-7000-8000-000000000999',
        spaceSlug: 'product',
        workspaceId: WORKSPACE_ID,
        parentPageId: BASE_PAGE_ID,
        isBase: false,
        content: null,
        textContent: null,
        lastUpdatedById: USER_ALICE_ID,
        updatedAt: new Date(NOW_ISO),
        deletedAt: null,
        hasDirectRestriction: false,
      });

      storeRows.set(BASE_PAGE_ID, [
        makeRowRecord(
          ROW_1_UUID,
          'a0',
          {
            prp_title: 'Stale Row Title',
            prp_score: 21,
            __pageId: BODY_PAGE_1_ID,
          },
          { updatedAt: new Date('2026-06-12T00:00:00.000Z') },
        ),
      ]);

      // Single-page public share (includeSubPages: false) -> getRowPageContent has canOpenFullPage: false
      accessService.resolveReadAccess.mockResolvedValueOnce({
        page: makeBasePage(BASE_PAGE_ID),
        canView: true,
        canEdit: false,
        hasRestriction: false,
        isPublicAccess: true,
        share: {
          id: 'shr-single',
          key: 'single-key',
          pageId: BASE_PAGE_ID,
          includeSubPages: false,
        },
      });
      const singleShareContent = await (service as any).getRowPageContent(
        { pageId: BASE_PAGE_ID, rowId: ROW_1_UUID, shareId: 'single-key' },
        makeWorkspace(),
        null,
      );
      expect(singleShareContent.page).toEqual(
        expect.objectContaining({
          id: BODY_PAGE_1_ID,
          hasContent: true,
          canOpenFullPage: false,
        }),
      );

      // Normal unlinked subpage under a Base returns { found: false }
      const unlinkedRes = await (service as any).findRowByBodyPage(
        { bodyPageId: 'normalchild' },
        makeWorkspace(),
        makeUser(),
      );
      expect(unlinkedRes).toEqual({ found: false });

      // Subtree public share (includeSubPages: true) -> findRowByBodyPage returns found: true, reconciles title in memory without DB writes, and omits email
      accessService.resolveReadAccess.mockResolvedValueOnce({
        page: makeBasePage(BASE_PAGE_ID),
        canView: true,
        canEdit: false,
        hasRestriction: false,
        isPublicAccess: true,
        share: {
          id: 'shr-tree',
          key: 'tree-key',
          pageId: BASE_PAGE_ID,
          includeSubPages: true,
        },
      });
      const foundRes = await (service as any).findRowByBodyPage(
        { bodyPageId: 'rowbody001', shareId: 'tree-key' },
        makeWorkspace(),
        null,
      );
      expect(foundRes.found).toBe(true);
      expect(foundRes.row.cells['prp_title']).toBe('Fresh Page Title');
      expect(foundRes.row.computedCells['prp_formula']).toBe(42);
      expect(foundRes.permissions).toEqual({
        canView: true,
        canEdit: false,
        hasRestriction: false,
      });
      expect(foundRes.workspaceMembers[0].email).toBeUndefined();
      expect(repo.patchRowCellsAtomically).not.toHaveBeenCalled();
    });

    it('synchronizes titles bidirectionally (updateCells <-> handlePageUpdated with undefined workspaceId) without infinite loops and cascades deleteRows to child pages', async () => {
      storeBodyPages.set(BODY_PAGE_1_ID, {
        id: BODY_PAGE_1_ID,
        slugId: 'rowbody001',
        title: 'Initial Title',
        icon: null,
        spaceId: '01950000-0000-7000-8000-000000000999',
        spaceSlug: 'product',
        workspaceId: WORKSPACE_ID,
        parentPageId: BASE_PAGE_ID,
        isBase: false,
        content: null,
        textContent: null,
        lastUpdatedById: USER_ALICE_ID,
        updatedAt: new Date(NOW_ISO),
        deletedAt: null,
      });
      storeRows.set(BASE_PAGE_ID, [
        makeRowRecord(ROW_1_UUID, 'a0', {
          prp_title: 'Initial Title',
          __pageId: BODY_PAGE_1_ID,
        }),
      ]);

      // 1. Row primary Title update -> updates pages.title & emits PAGE_UPDATED
      await service.updateCells(
        {
          pageId: BASE_PAGE_ID,
          rowId: ROW_1_UUID,
          cells: { prp_title: 'Renamed From Table' },
        },
        makeWorkspace(),
        makeUser(),
      );
      expect(storeBodyPages.get(BODY_PAGE_1_ID)!.title).toBe(
        'Renamed From Table',
      );
      expect(mockEventEmitter.emit).toHaveBeenCalledWith(
        'page.updated',
        expect.objectContaining({
          pageIds: [BODY_PAGE_1_ID],
          workspaceId: WORKSPACE_ID,
        }),
      );

      // 2. Full-page title + body edit (workspaceId undefined, as in PageRepo.updatePages) -> updates base_rows.cells & broadcasts hasContent=true
      const bodyPage = storeBodyPages.get(BODY_PAGE_1_ID)!;
      bodyPage.title = 'Renamed From Editor';
      bodyPage.textContent = 'Now has rich text!';
      realtimePublisher.publishBaseEvent.mockClear();
      repo.patchRowCellsAtomically.mockClear();

      await (service as any).handlePageUpdated({
        pageIds: [BODY_PAGE_1_ID],
        workspaceId: undefined,
      });

      expect(repo.patchRowCellsAtomically).toHaveBeenCalledTimes(1);
      expect(storeRows.get(BASE_PAGE_ID)![0].cells['prp_title']).toBe(
        'Renamed From Editor',
      );
      expect(realtimePublisher.publishBaseEvent).toHaveBeenCalledWith(
        expect.objectContaining({
          event: 'base:row:updated',
          pageId: BASE_PAGE_ID,
          payload: expect.objectContaining({
            row: expect.objectContaining({
              bodyPage: {
                id: BODY_PAGE_1_ID,
                slugId: 'rowbody001',
                hasContent: true,
              },
            }),
          }),
        }),
      );

      // Calling handlePageUpdated again when title matches performs ZERO DB writes (no loop)
      repo.patchRowCellsAtomically.mockClear();
      await (service as any).handlePageUpdated({
        pageIds: [BODY_PAGE_1_ID],
        workspaceId: undefined,
      });
      expect(repo.patchRowCellsAtomically).not.toHaveBeenCalled();

      // 3. Direct page soft-delete listener broadcasts bodyPage: null for alive row
      realtimePublisher.publishBaseEvent.mockClear();
      await (service as any).handlePageSoftDeleted({
        pageIds: [BODY_PAGE_1_ID],
        workspaceId: WORKSPACE_ID,
      });
      expect(realtimePublisher.publishBaseEvent).toHaveBeenCalledWith(
        expect.objectContaining({
          event: 'base:row:updated',
          pageId: BASE_PAGE_ID,
          payload: expect.objectContaining({
            row: expect.objectContaining({
              id: ROW_1_UUID,
              bodyPage: null,
            }),
          }),
        }),
      );

      // 4. deleteRows cascades soft-delete to verified alive child pages via PageRepo.removePage
      await service.deleteRows(
        { pageId: BASE_PAGE_ID, rowIds: [ROW_1_UUID] },
        makeWorkspace(),
        makeUser(),
      );
      expect(mockPageRepo.removePage).toHaveBeenCalledWith(
        BODY_PAGE_1_ID,
        USER_ALICE_ID,
        WORKSPACE_ID,
      );
    });
  });
});
