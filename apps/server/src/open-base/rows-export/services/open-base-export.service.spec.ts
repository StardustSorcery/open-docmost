import { ForbiddenException } from '@nestjs/common';
import type { Page, User, Workspace } from '@docmost/db/types/entity.types';
import {
  FormulaErrorValue,
  IBaseProperty,
  IBaseRow,
  IBaseView,
} from '../../open-base.interfaces';
import { OpenBaseExportService } from './open-base-export.service';
import { OpenBaseRowsService } from './open-base-rows.service';

const WORKSPACE_ID = '01950000-0000-7000-8000-000000000001';
const BASE_PAGE_ID = '01950000-0000-7000-8000-000000000010';
const NOW_ISO = '2026-06-15T12:00:00.000Z';

function makeWorkspace(): Workspace {
  return { id: WORKSPACE_ID, name: 'Acme' } as unknown as Workspace;
}

function makeUser(): User {
  return {
    id: 'user-1',
    name: 'Alice',
    workspaceId: WORKSPACE_ID,
  } as unknown as User;
}

function makeBasePage(title: string | null = 'Q2 Roadmap'): Page {
  return {
    id: BASE_PAGE_ID,
    slugId: 'q2roadmap1',
    title,
    spaceId: 'space-1',
    isBase: true,
    workspaceId: WORKSPACE_ID,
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

describe('OpenBaseExportService', () => {
  let exportService: OpenBaseExportService;
  let rowsService: jest.Mocked<OpenBaseRowsService>;

  const properties: IBaseProperty[] = [
    makeProp({
      id: 'prp_title',
      name: 'Task, "Name"',
      type: 'text',
      position: 'a0',
      isPrimary: true,
    }),
    makeProp({
      id: 'prp_budget',
      name: 'Budget',
      type: 'number',
      position: 'a1',
      typeOptions: { format: 'currency', currencyCode: 'USD', precision: 2 },
    }),
    makeProp({
      id: 'prp_progress',
      name: 'Progress',
      type: 'number',
      position: 'a2',
      typeOptions: { format: 'percent', precision: 0 },
    }),
    makeProp({
      id: 'prp_status',
      name: 'Status',
      type: 'status',
      position: 'a3',
      typeOptions: {
        options: [
          { id: 'opt_doing', name: 'In progress', color: 'blue' },
          { id: 'opt_done', name: 'Done', color: 'green' },
        ],
        groups: [],
      },
    }),
    makeProp({
      id: 'prp_tags',
      name: 'Tags',
      type: 'multi_select',
      position: 'a4',
      typeOptions: {
        options: [
          { id: 'opt_a', name: 'Backend', color: 'indigo' },
          { id: 'opt_b', name: 'Security, Auth', color: 'red' },
        ],
      },
    }),
    makeProp({
      id: 'prp_due',
      name: 'Due',
      type: 'date',
      position: 'a5',
      typeOptions: { dateFormat: 'us' },
    }),
    makeProp({
      id: 'prp_done',
      name: 'Done?',
      type: 'checkbox',
      position: 'a6',
    }),
    makeProp({
      id: 'prp_owner',
      name: 'Owner',
      type: 'person',
      position: 'a7',
    }),
    makeProp({ id: 'prp_page', name: 'Spec', type: 'page', position: 'a8' }),
    makeProp({
      id: 'prp_rel',
      name: 'Milestone',
      type: 'relation',
      position: 'a9',
    }),
    makeProp({
      id: 'prp_formula',
      name: 'Formula',
      type: 'formula',
      position: 'aA',
      typeOptions: { expression: 'prop("Budget")' },
    }),
    makeProp({
      id: 'prp_cby',
      name: 'Created By',
      type: 'created_by',
      position: 'aB',
    }),
    makeProp({
      id: 'prp_hidden',
      name: 'Internal Notes',
      type: 'text',
      position: 'aC',
    }),
  ];

  const sampleRows: IBaseRow[] = [
    {
      id: 'row-1',
      pageId: BASE_PAGE_ID,
      position: 'a0',
      workspaceId: WORKSPACE_ID,
      creatorId: 'user-1',
      lastUpdatedById: 'user-1',
      creator: { id: 'user-1', name: 'Alice', avatarUrl: null },
      lastUpdatedBy: { id: 'user-1', name: 'Alice', avatarUrl: null },
      createdAt: '2026-06-10T08:00:00.000Z',
      updatedAt: '2026-06-12T08:00:00.000Z',
      cells: {
        prp_title: 'Ship "Open Base",\nPhase 1',
        prp_budget: 1250.5,
        prp_progress: 85,
        prp_status: 'opt_doing',
        prp_tags: ['opt_a', 'opt_b'],
        prp_due: '2026-06-15',
        prp_done: true,
        prp_owner: ['user-1', 'user-2'],
        prp_page: ['page-doc-1'],
        prp_rel: ['rel-row-1'],
        prp_hidden: 'secret internal text',
      },
      computedCells: {
        prp_formula: 'Ready ',
      },
    },
    {
      id: 'row-2',
      pageId: BASE_PAGE_ID,
      position: 'a1',
      workspaceId: WORKSPACE_ID,
      creatorId: null,
      lastUpdatedById: null,
      creator: null,
      lastUpdatedBy: null,
      createdAt: '2026-06-11T08:00:00.000Z',
      updatedAt: '2026-06-11T08:00:00.000Z',
      cells: {
        prp_title: ' leading space',
      },
      computedCells: {
        prp_formula: {
          __formulaError: true,
          code: '#DIV/0!',
          message: 'Division by zero',
        } satisfies FormulaErrorValue,
      },
    },
  ];

  beforeEach(() => {
    rowsService = {
      queryAllMatchingRowsForExport: jest.fn(async () => ({
        page: makeBasePage('Q2 Roadmap'),
        properties,
        view: {
          id: 'view-1',
          pageId: BASE_PAGE_ID,
          name: 'Main',
          type: 'table',
          position: 'a0',
          workspaceId: WORKSPACE_ID,
          creatorId: 'user-1',
          createdAt: NOW_ISO,
          updatedAt: NOW_ISO,
          config: {
            columnOrder: [
              'prp_status',
              'prp_title',
              'prp_budget',
              'prp_progress',
              'prp_tags',
              'prp_due',
              'prp_done',
              'prp_owner',
              'prp_page',
              'prp_rel',
              'prp_formula',
              'prp_cby',
              'prp_hidden',
            ],
            hiddenPropertyIds: ['prp_hidden'],
          },
        } satisfies IBaseView,
        rows: sampleRows,
        usersById: new Map([
          ['user-1', { id: 'user-1', name: 'Alice', avatarUrl: null }],
          ['user-2', { id: 'user-2', name: 'Bob', avatarUrl: null }],
        ]),
        pageTitlesById: new Map([['page-doc-1', 'RFC Spec']]),
        relationTitles: {
          'rel-row-1': {
            id: 'rel-row-1',
            pageId: 'target-base',
            title: 'v1.2 Launch',
          },
        },
      })),
    } as unknown as jest.Mocked<OpenBaseRowsService>;

    exportService = new OpenBaseExportService(rowsService);
  });

  it('generates RFC 4180 CRLF CSV honoring view columnOrder and hiddenPropertyIds with human-readable labels and proper escaping', async () => {
    const result = await exportService.exportCsv(
      { pageId: BASE_PAGE_ID, viewId: 'view-1' },
      makeWorkspace(),
      makeUser(),
    );

    expect(result.fileName).toBe('Q2 Roadmap.csv');
    expect(result.csv).toContain('\r\n');
    expect(result.csv).not.toContain('Internal Notes');
    expect(result.csv).not.toContain('secret internal text');

    // Note: row 1 has an embedded \n inside a quoted field, so check exact output
    const expectedHeader =
      'Status,"Task, ""Name""",Budget,Progress,Tags,Due,Done?,Owner,Spec,Milestone,Formula,Created By';
    const expectedRow1 =
      'In progress,"Ship ""Open Base"",\nPhase 1","$1,250.50",85%,"Backend, Security, Auth",06/15/2026,true,"Alice, Bob",RFC Spec,v1.2 Launch,"Ready ",Alice';
    const expectedRow2 = ',\" leading space\",,,,,false,,,,#DIV/0!,';

    expect(result.csv).toBe(
      [expectedHeader, expectedRow1, expectedRow2].join('\r\n'),
    );
  });

  it('respects explicit visiblePropertyIds override in requested order', async () => {
    const result = await exportService.exportCsv(
      {
        pageId: BASE_PAGE_ID,
        visiblePropertyIds: ['prp_done', 'prp_status'],
      },
      makeWorkspace(),
      makeUser(),
    );

    const lines = result.csv.split('\r\n');
    expect(lines).toEqual(['Done?,Status', 'true,In progress', 'false,']);
  });

  it('propagates permission denials from queryAllMatchingRowsForExport', async () => {
    rowsService.queryAllMatchingRowsForExport.mockRejectedValueOnce(
      new ForbiddenException('Access denied'),
    );

    await expect(
      exportService.exportCsv(
        { pageId: BASE_PAGE_ID, shareId: 'invalid-share' },
        makeWorkspace(),
        null,
      ),
    ).rejects.toThrow(ForbiddenException);
  });

  it('formats commas, negative/custom currencies, eu/friendly/datetime dates, system columns, formula resultFormats, and appends newly-added visible columns', async () => {
    const extraProps: IBaseProperty[] = [
      makeProp({
        id: 'prp_commas',
        name: 'Views',
        type: 'number',
        position: 'a0',
        typeOptions: { format: 'commas', precision: 1 },
      }),
      makeProp({
        id: 'prp_eur',
        name: 'Delta',
        type: 'number',
        position: 'a1',
        typeOptions: { format: 'currency', currencyCode: 'EUR' },
      }),
      makeProp({
        id: 'prp_eu_date',
        name: 'Launch',
        type: 'date',
        position: 'a2',
        typeOptions: { dateFormat: 'eu', includeTime: true, timeFormat: '12h' },
      }),
      makeProp({
        id: 'prp_friendly',
        name: 'Friendly',
        type: 'date',
        position: 'a3',
        typeOptions: { dateFormat: 'friendly' },
      }),
      makeProp({
        id: 'prp_f_curr',
        name: 'Net',
        type: 'formula',
        position: 'a4',
        typeOptions: {
          expression: '100',
          resultFormat: 'currency',
          currencyCode: 'CHF',
          precision: 2,
        },
      }),
      makeProp({
        id: 'prp_new_col',
        name: 'Added Later',
        type: 'url',
        position: 'a5',
      }),
    ];

    rowsService.queryAllMatchingRowsForExport.mockResolvedValueOnce({
      page: makeBasePage('///'),
      properties: extraProps,
      view: {
        id: 'view-2',
        pageId: BASE_PAGE_ID,
        name: 'Partial Order',
        type: 'table',
        position: 'a0',
        workspaceId: WORKSPACE_ID,
        creatorId: 'user-1',
        createdAt: NOW_ISO,
        updatedAt: NOW_ISO,
        config: {
          columnOrder: [
            'prp_commas',
            'prp_eur',
            'prp_eu_date',
            'prp_friendly',
            'prp_f_curr',
          ],
          hiddenPropertyIds: [],
        },
      },
      rows: [
        {
          id: 'r1',
          pageId: BASE_PAGE_ID,
          position: 'a0',
          workspaceId: WORKSPACE_ID,
          creatorId: null,
          lastUpdatedById: null,
          createdAt: NOW_ISO,
          updatedAt: NOW_ISO,
          cells: {
            prp_commas: 1234567.8,
            prp_eur: -42.5,
            prp_eu_date: '2026-06-15T14:05:00.000Z',
            prp_friendly: '2026-06-15',
            prp_new_col: 'https://docmost.com',
          },
          computedCells: {
            prp_f_curr: 99.9,
          },
        },
      ],
      usersById: new Map(),
      pageTitlesById: new Map(),
      relationTitles: {},
    });

    const res = await exportService.exportCsv(
      { pageId: BASE_PAGE_ID, viewId: 'view-2' },
      makeWorkspace(),
      makeUser(),
    );

    expect(res.fileName).toBe('untitled-base.csv');
    expect(res.csv.split('\r\n')).toEqual([
      'Views,Delta,Launch,Friendly,Net,Added Later',
      '"1,234,567.8",-€42.50,15/06/2026 2:05 PM,"Jun 15, 2026",CHF 99.90,https://docmost.com',
    ]);
  });

  it('ignores cells["__pageId"] and reserved "__*" keys in row.cells during CSV export', async () => {
    const linkedBodyUuid = '01950000-0000-7000-8000-000000000777';
    rowsService.queryAllMatchingRowsForExport.mockResolvedValueOnce({
      page: makeBasePage('Clean Export'),
      properties: [
        makeProp({
          id: 'prp_title',
          name: 'Title',
          type: 'text',
          isPrimary: true,
        }),
      ],
      view: null,
      rows: [
        {
          id: 'row-linked',
          pageId: BASE_PAGE_ID,
          position: 'a0',
          workspaceId: WORKSPACE_ID,
          creatorId: null,
          lastUpdatedById: null,
          bodyPage: {
            id: linkedBodyUuid,
            slugId: 'bodypage01',
            hasContent: true,
          },
          createdAt: NOW_ISO,
          updatedAt: NOW_ISO,
          cells: {
            prp_title: 'Linked Task',
            __pageId: linkedBodyUuid,
            __meta: 'internal-only',
          },
          computedCells: {},
        },
      ],
      usersById: new Map(),
      pageTitlesById: new Map(),
      relationTitles: {},
    });

    const res = await exportService.exportCsv(
      { pageId: BASE_PAGE_ID },
      makeWorkspace(),
      makeUser(),
    );

    expect(res.csv).toBe('Title\r\nLinked Task');
    expect(res.csv).not.toContain(linkedBodyUuid);
    expect(res.csv).not.toContain('__pageId');
  });
});
