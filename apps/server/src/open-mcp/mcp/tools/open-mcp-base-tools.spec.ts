import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { markdownToHtml } from '@docmost/editor-ext';
import { InMemoryTransport } from '@modelcontextprotocol/server';
import { htmlToJson } from '../../../collaboration/collaboration.util';
import { AuditEvent, AuditResource } from '../../../common/events/audit-events';
import { SpaceRole, UserRole } from '../../../common/helpers/types/permission';
import { JwtType } from '../../../core/auth/dto/jwt-payload';
import SpaceAbilityFactory from '../../../core/casl/abilities/space-ability.factory';
import WorkspaceAbilityFactory from '../../../core/casl/abilities/workspace-ability.factory';
import { McpAuthContext } from '../../open-mcp.interfaces';
import { OpenMcpBaseToolsService } from '../services/open-mcp-base-tools.service';
import { OpenMcpServerFactory } from '../services/open-mcp-server.factory';
import { OpenMcpToolsService } from '../services/open-mcp-tools.service';
import {
  MCP_TOOL_NAMES,
  OPEN_MCP_TOOL_DEFINITIONS,
} from './open-mcp-tools.schemas';

const WORKSPACE_ID = '01950000-0000-7000-8000-000000000001';
const USER_ID = '01950000-0000-7000-8000-000000000002';
const USER_2_ID = '01950000-0000-7000-8000-000000000003';
const SPACE_ID = '01950000-0000-7000-8000-000000000010';
const TARGET_SPACE_ID = '01950000-0000-7000-8000-000000000011';
const BASE_PAGE_ID = '01950000-0000-7000-8000-000000000100';
const INLINE_BASE_PAGE_ID = '01950000-0000-7000-8000-000000000101';
const RESTRICTED_BASE_PAGE_ID = '01950000-0000-7000-8000-000000000102';
const TARGET_RELATION_BASE_ID = '01950000-0000-7000-8000-000000000103';
const PARENT_DOC_PAGE_ID = '01950000-0000-7000-8000-000000000200';
const LINKED_REF_PAGE_ID = '01950000-0000-7000-8000-000000000201';
const EMPTY_PAGE_ID = '01950000-0000-7000-8000-000000000202';
const ROW_BODY_PAGE_ID = '01950000-0000-7000-8000-000000000250';
const VIEW_TABLE_ID = '01950000-0000-7000-8000-000000000300';
const VIEW_BOARD_ID = '01950000-0000-7000-8000-000000000301';
const ROW_1_ID = '01950000-0000-7000-8000-000000000401';
const ROW_2_ID = '01950000-0000-7000-8000-000000000402';
const RELATED_ROW_ID = '01950000-0000-7000-8000-000000000499';
const BASE_URL = 'https://docs.example.com';

const PROP_TITLE_ID = 'prp01title00';
const PROP_STATUS_ID = 'prp02status0';
const PROP_PRIORITY_ID = 'prp03prior00';
const PROP_TAGS_ID = 'prp04tags000';
const PROP_POINTS_ID = 'prp05points0';
const PROP_FORMULA_ID = 'prp06formul0';
const PROP_OWNER_ID = 'prp07owner00';
const PROP_DOC_REF_ID = 'prp08docref0';
const PROP_EPIC_REL_ID = 'prp09epicrel';

const OPT_TODO_ID = 'opt01todo000';
const OPT_IN_PROGRESS_ID = 'opt02doing00';
const OPT_DONE_ID = 'opt03done000';
const OPT_HIGH_ID = 'opt04high000';
const OPT_LOW_ID = 'opt05low0000';
const OPT_TAG_BACKEND_ID = 'opt06backend';
const OPT_TAG_MCP_ID = 'opt07mcp0000';

const EXPECTED_CORE_20_TOOLS = [
  'search_pages',
  'get_page',
  'create_page',
  'update_page',
  'list_pages',
  'list_child_pages',
  'duplicate_page',
  'copy_page_to_space',
  'move_page',
  'move_page_to_space',
  'get_space',
  'list_spaces',
  'create_space',
  'update_space',
  'get_comments',
  'create_comment',
  'update_comment',
  'search_attachments',
  'list_workspace_members',
  'get_current_user',
] as const;

const EXPECTED_BASE_READ_5_TOOLS = [
  'list_bases',
  'get_base',
  'query_base_rows',
  'get_base_row',
  'export_base_csv',
] as const;

const EXPECTED_BASE_WRITE_10_TOOLS = [
  'create_base',
  'convert_page_to_base',
  'create_base_property',
  'update_base_property',
  'move_base_property',
  'create_base_view',
  'update_base_view',
  'create_base_row',
  'update_base_row',
  'move_base_row',
] as const;

const EXPECTED_ALL_35_TOOLS = [
  ...EXPECTED_CORE_20_TOOLS,
  ...EXPECTED_BASE_READ_5_TOOLS,
  ...EXPECTED_BASE_WRITE_10_TOOLS,
] as const;

function buildAuthContext(
  overrides: Partial<McpAuthContext> = {},
): McpAuthContext {
  return {
    user: {
      id: USER_ID,
      name: 'Ada Lovelace',
      email: 'ada@example.com',
      role: UserRole.ADMIN,
      workspaceId: WORKSPACE_ID,
      locale: 'en',
      timezone: 'UTC',
      deactivatedAt: null,
      deletedAt: null,
    } as any,
    workspace: {
      id: WORKSPACE_ID,
      name: 'Acme Engineering',
      hostname: 'acme',
    } as any,
    authType: JwtType.OAUTH_ACCESS,
    scopes: ['read', 'write'],
    token: 'test-token',
    ...overrides,
  };
}

function buildSampleProperties() {
  return [
    {
      id: PROP_TITLE_ID,
      pageId: BASE_PAGE_ID,
      name: 'Title',
      type: 'text' as const,
      position: 'a0',
      typeOptions: null,
      isPrimary: true,
      schemaVersion: 3,
      workspaceId: WORKSPACE_ID,
      createdAt: '2026-07-01T00:00:00.000Z',
      updatedAt: '2026-07-01T00:00:00.000Z',
    },
    {
      id: PROP_STATUS_ID,
      pageId: BASE_PAGE_ID,
      name: 'Status',
      type: 'status' as const,
      position: 'a1',
      typeOptions: {
        options: [
          { id: OPT_TODO_ID, name: 'Not started', color: 'gray' as const },
          {
            id: OPT_IN_PROGRESS_ID,
            name: 'In progress',
            color: 'blue' as const,
          },
          { id: OPT_DONE_ID, name: 'Done', color: 'green' as const },
        ],
        groups: [
          { key: 'todo' as const, name: 'To-do', optionIds: [OPT_TODO_ID] },
          {
            key: 'in_progress' as const,
            name: 'In progress',
            optionIds: [OPT_IN_PROGRESS_ID],
          },
          {
            key: 'complete' as const,
            name: 'Complete',
            optionIds: [OPT_DONE_ID],
          },
        ],
        defaultOptionId: OPT_TODO_ID,
      },
      isPrimary: false,
      schemaVersion: 3,
      workspaceId: WORKSPACE_ID,
      createdAt: '2026-07-01T00:00:00.000Z',
      updatedAt: '2026-07-01T00:00:00.000Z',
    },
    {
      id: PROP_PRIORITY_ID,
      pageId: BASE_PAGE_ID,
      name: 'Priority',
      type: 'select' as const,
      position: 'a2',
      typeOptions: {
        options: [
          { id: OPT_HIGH_ID, name: 'High', color: 'red' as const },
          { id: OPT_LOW_ID, name: 'Low', color: 'gray' as const },
        ],
      },
      isPrimary: false,
      schemaVersion: 3,
      workspaceId: WORKSPACE_ID,
      createdAt: '2026-07-01T00:00:00.000Z',
      updatedAt: '2026-07-01T00:00:00.000Z',
    },
    {
      id: PROP_TAGS_ID,
      pageId: BASE_PAGE_ID,
      name: 'Tags',
      type: 'multi_select' as const,
      position: 'a3',
      typeOptions: {
        options: [
          { id: OPT_TAG_BACKEND_ID, name: 'Backend', color: 'purple' as const },
          { id: OPT_TAG_MCP_ID, name: 'MCP', color: 'teal' as const },
        ],
      },
      isPrimary: false,
      schemaVersion: 3,
      workspaceId: WORKSPACE_ID,
      createdAt: '2026-07-01T00:00:00.000Z',
      updatedAt: '2026-07-01T00:00:00.000Z',
    },
    {
      id: PROP_POINTS_ID,
      pageId: BASE_PAGE_ID,
      name: 'Story Points',
      type: 'number' as const,
      position: 'a4',
      typeOptions: { format: 'plain' as const, precision: 0 },
      isPrimary: false,
      schemaVersion: 3,
      workspaceId: WORKSPACE_ID,
      createdAt: '2026-07-01T00:00:00.000Z',
      updatedAt: '2026-07-01T00:00:00.000Z',
    },
    {
      id: PROP_FORMULA_ID,
      pageId: BASE_PAGE_ID,
      name: 'Weighted Score',
      type: 'formula' as const,
      position: 'a5',
      typeOptions: {
        expression: 'prop("Story Points") * 2',
        resultFormat: 'number' as const,
      },
      isPrimary: false,
      schemaVersion: 3,
      workspaceId: WORKSPACE_ID,
      createdAt: '2026-07-01T00:00:00.000Z',
      updatedAt: '2026-07-01T00:00:00.000Z',
    },
    {
      id: PROP_OWNER_ID,
      pageId: BASE_PAGE_ID,
      name: 'Owner',
      type: 'person' as const,
      position: 'a6',
      typeOptions: { allowMultiple: true },
      isPrimary: false,
      schemaVersion: 3,
      workspaceId: WORKSPACE_ID,
      createdAt: '2026-07-01T00:00:00.000Z',
      updatedAt: '2026-07-01T00:00:00.000Z',
    },
    {
      id: PROP_DOC_REF_ID,
      pageId: BASE_PAGE_ID,
      name: 'Spec Doc',
      type: 'page' as const,
      position: 'a7',
      typeOptions: { allowMultiple: false },
      isPrimary: false,
      schemaVersion: 3,
      workspaceId: WORKSPACE_ID,
      createdAt: '2026-07-01T00:00:00.000Z',
      updatedAt: '2026-07-01T00:00:00.000Z',
    },
    {
      id: PROP_EPIC_REL_ID,
      pageId: BASE_PAGE_ID,
      name: 'Epic',
      type: 'relation' as const,
      position: 'a8',
      typeOptions: {
        targetPageId: TARGET_RELATION_BASE_ID,
        allowMultiple: true,
        syncedPropertyId: 'prp99synced0',
      },
      isPrimary: false,
      schemaVersion: 3,
      workspaceId: WORKSPACE_ID,
      createdAt: '2026-07-01T00:00:00.000Z',
      updatedAt: '2026-07-01T00:00:00.000Z',
    },
  ];
}

function buildSampleViews() {
  return [
    {
      id: VIEW_TABLE_ID,
      pageId: BASE_PAGE_ID,
      name: 'All Tasks',
      type: 'table' as const,
      position: 'a0',
      config: {
        columnOrder: [
          PROP_TITLE_ID,
          PROP_STATUS_ID,
          PROP_PRIORITY_ID,
          PROP_POINTS_ID,
          PROP_FORMULA_ID,
        ],
        hiddenPropertyIds: [PROP_TAGS_ID],
        filters: [
          {
            id: 'flt-1',
            propertyId: PROP_STATUS_ID,
            operator: 'neq' as const,
            value: OPT_DONE_ID,
          },
        ],
        filterConjunction: 'and' as const,
        sorts: [{ propertyId: PROP_POINTS_ID, direction: 'desc' as const }],
      },
      workspaceId: WORKSPACE_ID,
      creatorId: USER_ID,
      createdAt: '2026-07-01T00:00:00.000Z',
      updatedAt: '2026-07-01T00:00:00.000Z',
    },
    {
      id: VIEW_BOARD_ID,
      pageId: BASE_PAGE_ID,
      name: 'Kanban Board',
      type: 'board' as const,
      position: 'a1',
      config: {
        groupByPropertyId: PROP_STATUS_ID,
      },
      workspaceId: WORKSPACE_ID,
      creatorId: USER_ID,
      createdAt: '2026-07-01T00:00:00.000Z',
      updatedAt: '2026-07-01T00:00:00.000Z',
    },
  ];
}

function buildSampleBaseInfo(overrides: Record<string, any> = {}) {
  return {
    page: {
      id: BASE_PAGE_ID,
      slugId: 'sprintBase1',
      title: 'Sprint Tracker',
      icon: '🚀',
      spaceId: SPACE_ID,
      spaceSlug: 'engineering',
      parentPageId: null,
      isBase: true as const,
      baseSchemaVersion: 3,
      createdAt: '2026-07-01T00:00:00.000Z',
      updatedAt: '2026-07-02T12:00:00.000Z',
    },
    permissions: {
      canView: true,
      canEdit: true,
      hasRestriction: false,
    },
    properties: buildSampleProperties(),
    views: buildSampleViews(),
    members: [
      {
        id: USER_ID,
        name: 'Ada Lovelace',
        avatarUrl: null,
        email: 'ada@example.com',
      },
      {
        id: USER_2_ID,
        name: 'Grace Hopper',
        avatarUrl: null,
        email: 'grace@example.com',
      },
    ],
    pages: [
      {
        id: LINKED_REF_PAGE_ID,
        slugId: 'archSpec001',
        title: 'MCP Base Architecture',
        icon: '📐',
        spaceId: SPACE_ID,
        isBase: false,
      },
    ],
    ...overrides,
  };
}

function buildSampleRow(overrides: Record<string, any> = {}) {
  return {
    id: ROW_1_ID,
    pageId: BASE_PAGE_ID,
    cells: {
      [PROP_TITLE_ID]: 'Ship Open MCP Base Tools',
      [PROP_STATUS_ID]: OPT_IN_PROGRESS_ID,
      [PROP_PRIORITY_ID]: OPT_HIGH_ID,
      [PROP_TAGS_ID]: [OPT_TAG_BACKEND_ID, OPT_TAG_MCP_ID],
      [PROP_POINTS_ID]: 8,
      [PROP_OWNER_ID]: [USER_ID],
      [PROP_DOC_REF_ID]: [LINKED_REF_PAGE_ID],
      [PROP_EPIC_REL_ID]: [RELATED_ROW_ID],
    },
    computedCells: {
      [PROP_FORMULA_ID]: 16,
    },
    position: 'a0',
    creatorId: USER_ID,
    lastUpdatedById: USER_ID,
    creator: { id: USER_ID, name: 'Ada Lovelace', avatarUrl: null },
    lastUpdatedBy: { id: USER_ID, name: 'Ada Lovelace', avatarUrl: null },
    bodyPage: {
      id: ROW_BODY_PAGE_ID,
      slugId: 'rowBody001',
      hasContent: true,
    },
    workspaceId: WORKSPACE_ID,
    createdAt: '2026-07-02T08:00:00.000Z',
    updatedAt: '2026-07-02T09:30:00.000Z',
    ...overrides,
  };
}

async function sendRpcRequest(
  serverFactory: OpenMcpServerFactory,
  authContext: McpAuthContext,
  method: string,
  params: Record<string, any> = {},
): Promise<any> {
  const server = serverFactory.createServer(authContext);
  const [clientTransport, serverTransport] =
    InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);
  await clientTransport.start();

  try {
    const responsePromise = new Promise<any>((resolve, reject) => {
      clientTransport.onmessage = (msg: any) => {
        if (msg.id === 100) {
          resolve(msg);
        }
      };
      clientTransport.onerror = (err: Error) => reject(err);
    });

    await clientTransport.send({
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: {
        protocolVersion: '2025-03-26',
        capabilities: {},
        clientInfo: { name: 'jest-base-client', version: '1.0.0' },
      },
    });
    await clientTransport.send({
      jsonrpc: '2.0',
      method: 'notifications/initialized',
    });
    await clientTransport.send({
      jsonrpc: '2.0',
      id: 100,
      method,
      params,
    });

    return await responsePromise;
  } finally {
    await clientTransport.close();
    await server.close();
  }
}

describe('OpenMcpBaseToolsService & 35-Tool Base MCP Integration', () => {
  let dbMock: any;
  let dbExecuteRows: any[];
  let pageService: Record<string, jest.Mock>;
  let pageRepo: Record<string, jest.Mock>;
  let pagePermissionRepo: Record<string, jest.Mock>;
  let pageAccessService: Record<string, jest.Mock>;
  let spaceService: Record<string, jest.Mock>;
  let spaceMemberService: Record<string, jest.Mock>;
  let spaceRepo: Record<string, jest.Mock>;
  let spaceMemberRepo: Record<string, jest.Mock>;
  let commentService: Record<string, jest.Mock>;
  let commentRepo: Record<string, jest.Mock>;
  let searchService: Record<string, jest.Mock>;
  let workspaceService: Record<string, jest.Mock>;
  let spaceAbility: SpaceAbilityFactory;
  let workspaceAbility: WorkspaceAbilityFactory;
  let domainService: { getWorkspaceUrl: jest.Mock };
  let auditService: { log: jest.Mock };
  let baseSchemaService: Record<string, jest.Mock>;
  let baseViewsService: Record<string, jest.Mock>;
  let baseRowsService: Record<string, jest.Mock>;
  let baseExportService: Record<string, jest.Mock>;
  let baseToolsService: OpenMcpBaseToolsService;
  let toolsService: OpenMcpToolsService;
  let serverFactory: OpenMcpServerFactory;

  beforeEach(() => {
    dbExecuteRows = [];
    const queryBuilder: any = {
      innerJoin: jest.fn().mockReturnThis(),
      leftJoin: jest.fn().mockReturnThis(),
      select: jest.fn().mockReturnThis(),
      selectAll: jest.fn().mockReturnThis(),
      where: jest.fn().mockReturnThis(),
      orderBy: jest.fn().mockReturnThis(),
      limit: jest.fn().mockReturnThis(),
      offset: jest.fn().mockReturnThis(),
      execute: jest.fn().mockImplementation(async () => dbExecuteRows),
      executeTakeFirst: jest
        .fn()
        .mockImplementation(async () => dbExecuteRows[0]),
    };
    dbMock = {
      selectFrom: jest.fn().mockReturnValue(queryBuilder),
      __qb: queryBuilder,
    };

    pageService = {
      create: jest.fn(),
      update: jest.fn(),
      getRecentSpacePages: jest.fn(),
      getSidebarPages: jest.fn(),
      duplicatePage: jest.fn(),
      movePage: jest.fn(),
      movePageToSpace: jest.fn(),
      nextPagePosition: jest.fn().mockResolvedValue('a5'),
    };
    pageRepo = {
      findById: jest.fn(),
    };
    pagePermissionRepo = {
      filterAccessiblePageIds: jest.fn(),
    };
    pageAccessService = {
      validateCanView: jest.fn().mockResolvedValue(undefined),
      validateCanViewWithPermissions: jest
        .fn()
        .mockResolvedValue({ canEdit: true, hasRestriction: false }),
      validateCanEdit: jest.fn().mockResolvedValue({ hasRestriction: false }),
      validateCanComment: jest.fn().mockResolvedValue(undefined),
    };
    spaceService = {
      getSpaceInfo: jest.fn().mockResolvedValue({
        id: SPACE_ID,
        name: 'Engineering',
        slug: 'engineering',
        description: 'Core engineering docs',
        visibility: 'private',
        memberCount: 8,
        workspaceId: WORKSPACE_ID,
        deletedAt: null,
      }),
      createSpace: jest.fn(),
      updateSpace: jest.fn(),
    };
    spaceMemberService = {
      getUserSpaces: jest.fn(),
    };
    spaceRepo = {
      slugExists: jest.fn().mockResolvedValue(false),
    };
    spaceMemberRepo = {
      getUserSpaceRoles: jest
        .fn()
        .mockResolvedValue([{ userId: USER_ID, role: SpaceRole.WRITER }]),
      getUserRolesForSpaces: jest.fn().mockResolvedValue([]),
      getUserSpaceIds: jest.fn().mockResolvedValue([SPACE_ID]),
    };
    commentService = {
      findByPageId: jest.fn(),
      create: jest.fn(),
      update: jest.fn(),
    };
    commentRepo = {
      findById: jest.fn(),
    };
    searchService = {
      searchPage: jest.fn(),
    };
    workspaceService = {
      getWorkspaceUsers: jest.fn(),
    };

    spaceAbility = new SpaceAbilityFactory(spaceMemberRepo as any);
    workspaceAbility = new WorkspaceAbilityFactory();
    domainService = {
      getWorkspaceUrl: jest.fn().mockReturnValue(BASE_URL),
    };
    auditService = {
      log: jest.fn(),
    };

    baseSchemaService = {
      getBaseInfo: jest.fn().mockResolvedValue(buildSampleBaseInfo()),
      createBase: jest.fn(),
      convertPageToBase: jest.fn(),
      createProperty: jest.fn(),
      updateProperty: jest.fn(),
      moveProperty: jest.fn(),
    };
    baseViewsService = {
      createView: jest.fn(),
      updateView: jest.fn(),
    };
    baseRowsService = {
      queryRows: jest.fn().mockResolvedValue({
        rows: [buildSampleRow()],
        totalCount: 1,
        limit: 50,
        offset: 0,
        hasMore: false,
        nextOffset: null,
        relationTitles: {
          [RELATED_ROW_ID]: {
            id: RELATED_ROW_ID,
            pageId: TARGET_RELATION_BASE_ID,
            title: 'Q3 Platform Epic',
          },
        },
      }),
      createRow: jest.fn(),
      updateCells: jest.fn(),
      moveRow: jest.fn(),
      ensureRowPage: jest.fn(),
      getRowPageContent: jest.fn().mockResolvedValue({ page: null }),
      findRowByBodyPage: jest.fn().mockResolvedValue({ found: false }),
    };
    baseExportService = {
      exportCsv: jest.fn(),
    };

    baseToolsService = new OpenMcpBaseToolsService(
      dbMock,
      pageService as any,
      pageRepo as any,
      pagePermissionRepo as any,
      pageAccessService as any,
      spaceService as any,
      spaceMemberRepo as any,
      spaceAbility,
      domainService as any,
      auditService as any,
      undefined,
      baseSchemaService as any,
      baseViewsService as any,
      baseRowsService as any,
      baseExportService as any,
    );

    toolsService = new OpenMcpToolsService(
      dbMock,
      pageService as any,
      pageRepo as any,
      pagePermissionRepo as any,
      pageAccessService as any,
      spaceService as any,
      spaceMemberService as any,
      spaceRepo as any,
      spaceMemberRepo as any,
      commentService as any,
      commentRepo as any,
      searchService as any,
      workspaceService as any,
      spaceAbility,
      workspaceAbility,
      domainService as any,
      auditService as any,
      baseToolsService,
    );
    serverFactory = new OpenMcpServerFactory(toolsService);
  });

  describe('1. 35-tool catalog, annotations, and zero destructive tools policy', () => {
    it('exposes exact 35 tools (15 read + 20 write) with non-destructive annotations and zero delete_* tools', async () => {
      expect(MCP_TOOL_NAMES).toEqual(EXPECTED_ALL_35_TOOLS);
      expect(OPEN_MCP_TOOL_DEFINITIONS.map((d) => d.name)).toEqual(
        EXPECTED_ALL_35_TOOLS,
      );

      const readDefs = OPEN_MCP_TOOL_DEFINITIONS.filter(
        (d) => d.requiredScope === 'read',
      );
      const writeDefs = OPEN_MCP_TOOL_DEFINITIONS.filter(
        (d) => d.requiredScope === 'write',
      );
      expect(readDefs).toHaveLength(15);
      expect(writeDefs).toHaveLength(20);

      for (const def of readDefs) {
        expect(def.annotations).toEqual({
          readOnlyHint: true,
          destructiveHint: false,
          openWorldHint: false,
        });
      }
      for (const def of writeDefs) {
        expect(def.annotations).toEqual({
          readOnlyHint: false,
          destructiveHint: false,
          openWorldHint: false,
        });
      }

      // Explicitly assert zero destructive/delete tools exist
      const deleteTools = OPEN_MCP_TOOL_DEFINITIONS.filter(
        (d) => d.name.startsWith('delete_') || d.name.includes('delete'),
      );
      expect(deleteTools).toHaveLength(0);
      for (const forbidden of [
        'delete_base',
        'delete_base_rows',
        'delete_base_row',
        'delete_base_property',
        'delete_base_view',
        'delete_page',
        'delete_space',
        'delete_comment',
        'delete_attachment',
      ]) {
        expect(MCP_TOOL_NAMES).not.toContain(forbidden);
      }

      const rpcRes = await sendRpcRequest(
        serverFactory,
        buildAuthContext(),
        'tools/list',
      );
      expect(rpcRes.result.tools).toHaveLength(35);
      expect(rpcRes.result.tools.map((t: any) => t.name)).toEqual(
        EXPECTED_ALL_35_TOOLS,
      );
    });

    it('gracefully returns isError: true when Open Base module is unavailable in a stripped container', async () => {
      const strippedBaseTools = new OpenMcpBaseToolsService(
        dbMock,
        pageService as any,
        pageRepo as any,
        pagePermissionRepo as any,
        pageAccessService as any,
        spaceService as any,
        spaceMemberRepo as any,
        spaceAbility,
        domainService as any,
        auditService as any,
        { get: jest.fn().mockReturnValue(undefined) } as any,
      );
      const strippedTools = new OpenMcpToolsService(
        dbMock,
        pageService as any,
        pageRepo as any,
        pagePermissionRepo as any,
        pageAccessService as any,
        spaceService as any,
        spaceMemberService as any,
        spaceRepo as any,
        spaceMemberRepo as any,
        commentService as any,
        commentRepo as any,
        searchService as any,
        workspaceService as any,
        spaceAbility,
        workspaceAbility,
        domainService as any,
        auditService as any,
        strippedBaseTools,
      );

      const res = await strippedTools.executeTool(
        'get_base',
        { pageId: BASE_PAGE_ID },
        buildAuthContext(),
      );
      expect(res.isError).toBe(true);
      expect((res.content[0] as any).text).toContain(
        'Open Base module is not available',
      );
    });
  });

  describe('2. Read-only OAuth scope enforcement across ALL 10 Base write tools', () => {
    const baseWriteCalls: Array<{ name: string; args: Record<string, any> }> = [
      {
        name: 'create_base',
        args: { spaceId: SPACE_ID, title: 'Blocked Base' },
      },
      {
        name: 'convert_page_to_base',
        args: { pageId: EMPTY_PAGE_ID, template: 'table' },
      },
      {
        name: 'create_base_property',
        args: { pageId: BASE_PAGE_ID, name: 'Due Date', type: 'date' },
      },
      {
        name: 'update_base_property',
        args: {
          pageId: BASE_PAGE_ID,
          propertyId: PROP_STATUS_ID,
          name: 'Stage',
        },
      },
      {
        name: 'move_base_property',
        args: {
          pageId: BASE_PAGE_ID,
          propertyId: PROP_PRIORITY_ID,
          afterPropertyId: null,
        },
      },
      {
        name: 'create_base_view',
        args: { pageId: BASE_PAGE_ID, name: 'Board 2', type: 'board' },
      },
      {
        name: 'update_base_view',
        args: {
          pageId: BASE_PAGE_ID,
          viewId: VIEW_TABLE_ID,
          name: 'Renamed View',
        },
      },
      {
        name: 'create_base_row',
        args: { pageId: BASE_PAGE_ID, cells: { Title: 'Blocked Row' } },
      },
      {
        name: 'update_base_row',
        args: {
          pageId: BASE_PAGE_ID,
          rowId: ROW_1_ID,
          cells: { Title: 'Blocked Patch' },
        },
      },
      {
        name: 'move_base_row',
        args: {
          pageId: BASE_PAGE_ID,
          rowId: ROW_1_ID,
          afterRowId: null,
        },
      },
    ];

    it.each(baseWriteCalls)(
      'blocks $name with isError: true insufficient_scope without invoking any Base or Page service',
      async ({ name, args }) => {
        const readOnlyCtx = buildAuthContext({ scopes: ['read'] });
        const rpcRes = await sendRpcRequest(
          serverFactory,
          readOnlyCtx,
          'tools/call',
          { name, arguments: args },
        );

        expect(rpcRes.result).toEqual({
          isError: true,
          content: [
            {
              type: 'text',
              text: `Error (insufficient_scope): Tool '${name}' requires the 'write' scope, but this connection is authorized in read-only mode.`,
            },
          ],
        });

        expect(baseSchemaService.createBase).not.toHaveBeenCalled();
        expect(baseSchemaService.convertPageToBase).not.toHaveBeenCalled();
        expect(baseSchemaService.createProperty).not.toHaveBeenCalled();
        expect(baseSchemaService.updateProperty).not.toHaveBeenCalled();
        expect(baseSchemaService.moveProperty).not.toHaveBeenCalled();
        expect(baseViewsService.createView).not.toHaveBeenCalled();
        expect(baseViewsService.updateView).not.toHaveBeenCalled();
        expect(baseRowsService.createRow).not.toHaveBeenCalled();
        expect(baseRowsService.updateCells).not.toHaveBeenCalled();
        expect(baseRowsService.moveRow).not.toHaveBeenCalled();
        expect(baseRowsService.ensureRowPage).not.toHaveBeenCalled();
        expect(pageService.update).not.toHaveBeenCalled();
      },
    );
  });

  describe('3. Base Read Tools (Tools 21-25)', () => {
    it('list_bases: lists accessible Bases across spaces, excludes restricted Bases via filterAccessiblePageIds, and formats standalone vs inline placement', async () => {
      dbExecuteRows = [
        {
          id: BASE_PAGE_ID,
          slugId: 'sprintBase1',
          title: 'Sprint Tracker',
          icon: '🚀',
          spaceId: SPACE_ID,
          parentPageId: null,
          isBase: true,
          baseSchemaVersion: 3,
          updatedAt: new Date('2026-07-02T12:00:00.000Z'),
          spaceName: 'Engineering',
          spaceSlug: 'engineering',
        },
        {
          id: INLINE_BASE_PAGE_ID,
          slugId: 'inlineBase2',
          title: 'Embedded Milestones',
          icon: null,
          spaceId: SPACE_ID,
          parentPageId: PARENT_DOC_PAGE_ID,
          isBase: true,
          baseSchemaVersion: 1,
          updatedAt: new Date('2026-07-02T11:00:00.000Z'),
          spaceName: 'Engineering',
          spaceSlug: 'engineering',
        },
        {
          id: RESTRICTED_BASE_PAGE_ID,
          slugId: 'secretBase9',
          title: 'Confidential Compensation Base',
          icon: null,
          spaceId: SPACE_ID,
          parentPageId: null,
          isBase: true,
          baseSchemaVersion: 2,
          updatedAt: new Date('2026-07-02T10:00:00.000Z'),
          spaceName: 'Engineering',
          spaceSlug: 'engineering',
        },
      ];
      pagePermissionRepo.filterAccessiblePageIds.mockResolvedValueOnce([
        BASE_PAGE_ID,
        INLINE_BASE_PAGE_ID,
      ]);

      const res = await toolsService.executeTool(
        'list_bases',
        {},
        buildAuthContext({ scopes: ['read'] }),
      );

      expect(res.isError).toBeUndefined();
      expect(spaceMemberRepo.getUserSpaceIds).toHaveBeenCalledWith(USER_ID);
      expect(pagePermissionRepo.filterAccessiblePageIds).toHaveBeenCalledWith({
        pageIds: [BASE_PAGE_ID, INLINE_BASE_PAGE_ID, RESTRICTED_BASE_PAGE_ID],
        userId: USER_ID,
        spaceId: undefined,
      });

      const text = (res.content[0] as any).text;
      expect(text).toContain('# Bases (2 found)');
      expect(text).toContain('### Sprint Tracker');
      expect(text).toContain(
        `- **Base Page ID**: \`${BASE_PAGE_ID}\` (Slug ID: \`sprintBase1\`)`,
      );
      expect(text).toContain('Standalone');
      expect(text).toContain('### Embedded Milestones');
      expect(text).toContain('Child / Inline');
      expect(text).not.toContain('Confidential Compensation Base');
    });

    it('list_bases: supports spaceId, query, includeInline: false, empty results, and enforces space Read permission', async () => {
      // Scoped query with includeInline: false returning 0 matches
      dbExecuteRows = [];
      const emptyScoped = await toolsService.executeTool(
        'list_bases',
        { spaceId: SPACE_ID, query: 'nonexistent', includeInline: false },
        buildAuthContext({ scopes: ['read'] }),
      );
      expect(emptyScoped.isError).toBeUndefined();
      expect((emptyScoped.content[0] as any).text).toBe('No bases found.');
      expect(dbMock.__qb.where).toHaveBeenCalledWith(
        expect.stringMatching(/parentPageId$/),
        'is',
        null,
      );

      // User with zero accessible spaces returns "No bases found." immediately
      spaceMemberRepo.getUserSpaceIds.mockResolvedValueOnce([]);
      const noSpaces = await toolsService.executeTool(
        'list_bases',
        {},
        buildAuthContext({ scopes: ['read'] }),
      );
      expect(noSpaces.isError).toBeUndefined();
      expect((noSpaces.content[0] as any).text).toBe('No bases found.');

      // Space without Read permission returns isError: true
      spaceMemberRepo.getUserSpaceRoles.mockResolvedValueOnce([]);
      const denied = await toolsService.executeTool(
        'list_bases',
        { spaceId: SPACE_ID },
        buildAuthContext({ scopes: ['read'] }),
      );
      expect(denied.isError).toBe(true);
    });

    it('get_base: renders metadata, typed property schema (select, status groups, formula, relation), and views, and propagates errors', async () => {
      const rpcRes = await sendRpcRequest(
        serverFactory,
        buildAuthContext({ scopes: ['read'] }),
        'tools/call',
        { name: 'get_base', arguments: { pageId: 'sprintBase1' } },
      );

      expect(rpcRes.result.isError).toBeUndefined();
      expect(baseSchemaService.getBaseInfo).toHaveBeenCalledWith(
        expect.objectContaining({ id: USER_ID }),
        expect.objectContaining({ id: WORKSPACE_ID }),
        { pageId: 'sprintBase1' },
      );

      const text = rpcRes.result.content[0].text;
      expect(text).toContain('# Sprint Tracker');
      expect(text).toContain(`\`${BASE_PAGE_ID}\``);
      expect(text).toContain('## Properties (9)');
      expect(text).toContain(PROP_TITLE_ID);
      expect(text).toContain(PROP_STATUS_ID);
      expect(text).toContain(OPT_IN_PROGRESS_ID);
      expect(text).toContain('In progress');
      expect(text).toContain('To-do');
      expect(text).toContain('prop("Story Points") * 2');
      expect(text).toContain(TARGET_RELATION_BASE_ID);
      expect(text).toContain('## Views (2)');
      expect(text).toContain('All Tasks');
      expect(text).toContain(VIEW_TABLE_ID);
      expect(text).toContain('Kanban Board');
      expect(text).toContain(VIEW_BOARD_ID);

      // Missing Base / Forbidden errors propagate as isError: true
      baseSchemaService.getBaseInfo.mockRejectedValueOnce(
        new NotFoundException('Base not found'),
      );
      const missingRes = await toolsService.executeTool(
        'get_base',
        { pageId: 'missing-base' },
        buildAuthContext(),
      );
      expect(missingRes.isError).toBe(true);
      expect((missingRes.content[0] as any).text).toContain('Base not found');
    });

    it('query_base_rows: resolves property IDs & case-insensitive names, option names in filters, computed formulas & errors, relation/person/page labels, bodyPage, groups, and pagination', async () => {
      const formulaErrorRow = buildSampleRow({
        id: ROW_2_ID,
        cells: {
          [PROP_TITLE_ID]: 'Zero Division Check',
          [PROP_STATUS_ID]: OPT_TODO_ID,
          [PROP_POINTS_ID]: 0,
        },
        computedCells: {
          [PROP_FORMULA_ID]: {
            __formulaError: true,
            code: '#DIV/0!',
            message: 'Division by zero',
          },
        },
        bodyPage: null,
      });

      baseRowsService.queryRows.mockResolvedValueOnce({
        rows: [buildSampleRow(), formulaErrorRow],
        totalCount: 5,
        limit: 2,
        offset: 0,
        hasMore: true,
        nextOffset: 2,
        groups: [
          {
            key: OPT_IN_PROGRESS_ID,
            label: 'In progress',
            color: 'blue',
            count: 3,
          },
          { key: OPT_TODO_ID, label: 'Not started', color: 'gray', count: 2 },
        ],
        relationTitles: {
          [RELATED_ROW_ID]: {
            id: RELATED_ROW_ID,
            pageId: TARGET_RELATION_BASE_ID,
            title: 'Q3 Platform Epic',
          },
        },
      });

      const res = await toolsService.executeTool(
        'query_base_rows',
        {
          pageId: BASE_PAGE_ID,
          filters: [
            {
              propertyId: 'status',
              operator: 'is_any_of',
              value: ['in progress', 'Not started'],
            },
            {
              id: 'explicit-flt',
              propertyId: PROP_POINTS_ID,
              operator: 'gte',
              value: 0,
            },
          ],
          sorts: [{ propertyId: 'story points', direction: 'desc' }],
          groupByPropertyId: 'Status',
          limit: 2,
          offset: 0,
        },
        buildAuthContext({ scopes: ['read'] }),
      );

      expect(res.isError).toBeUndefined();
      expect(baseRowsService.queryRows).toHaveBeenCalledWith(
        expect.objectContaining({
          pageId: BASE_PAGE_ID,
          filters: [
            expect.objectContaining({
              id: expect.any(String),
              propertyId: PROP_STATUS_ID,
              operator: 'is_any_of',
              value: [OPT_IN_PROGRESS_ID, OPT_TODO_ID],
            }),
            expect.objectContaining({
              id: 'explicit-flt',
              propertyId: PROP_POINTS_ID,
              operator: 'gte',
              value: 0,
            }),
          ],
          sorts: [{ propertyId: PROP_POINTS_ID, direction: 'desc' }],
          groupByPropertyId: PROP_STATUS_ID,
          limit: 2,
          offset: 0,
        }),
        expect.objectContaining({ id: WORKSPACE_ID }),
        expect.objectContaining({ id: USER_ID }),
      );

      const text = (res.content[0] as any).text;
      expect(text).toContain('# Rows in "Sprint Tracker" (2 of 5)');
      expect(text).toContain('## Groups');
      expect(text).toContain('In progress');
      expect(text).toContain('Ship Open MCP Base Tools');
      expect(text).toContain('16');
      expect(text).toContain('#DIV/0!');
      expect(text).toContain('Q3 Platform Epic');
      expect(text).toContain('Ada Lovelace');
      expect(text).toContain('MCP Base Architecture');
      expect(text).toContain(ROW_BODY_PAGE_ID);
      expect(text).toContain('true');

      // Unknown property name produces clear validation error mentioning get_base
      const badPropRes = await toolsService.executeTool(
        'query_base_rows',
        {
          pageId: BASE_PAGE_ID,
          sorts: [{ propertyId: 'NonExistentColumn', direction: 'asc' }],
        },
        buildAuthContext(),
      );
      expect(badPropRes.isError).toBe(true);
      expect((badPropRes.content[0] as any).text).toContain(
        'Unknown property "NonExistentColumn"',
      );
      expect((badPropRes.content[0] as any).text).toContain('get_base');
    });

    it('get_base_row: renders single row properties and Markdown row body, handles empty body, and returns Row not found when missing', async () => {
      baseRowsService.getRowPageContent.mockResolvedValueOnce({
        page: {
          id: ROW_BODY_PAGE_ID,
          slugId: 'rowBody001',
          title: 'Ship Open MCP Base Tools',
          icon: null,
          spaceId: SPACE_ID,
          spaceSlug: 'engineering',
          hasContent: true,
          content: htmlToJson(
            '<h2>Implementation Notes</h2><p>Deliver <strong>15 non-destructive</strong> Base tools.</p>',
          ),
        },
      });

      const res = await toolsService.executeTool(
        'get_base_row',
        { pageId: BASE_PAGE_ID, rowId: ROW_1_ID },
        buildAuthContext({ scopes: ['read'] }),
      );

      expect(res.isError).toBeUndefined();
      const text = (res.content[0] as any).text;
      expect(text).toContain('# Ship Open MCP Base Tools');
      expect(text).toContain(`\`${ROW_1_ID}\``);
      expect(text).toContain('## Properties');
      expect(text).toContain('In progress');
      expect(text).toContain('16');
      expect(text).toContain('## Row Body');
      expect(text).toContain('## Implementation Notes');
      expect(text).toContain('Deliver **15 non-destructive** Base tools.');

      // Empty row body outputs _No page content._
      baseRowsService.getRowPageContent.mockResolvedValueOnce({ page: null });
      const emptyBodyRes = await toolsService.executeTool(
        'get_base_row',
        { pageId: BASE_PAGE_ID, rowId: ROW_1_ID },
        buildAuthContext(),
      );
      expect(emptyBodyRes.isError).toBeUndefined();
      expect((emptyBodyRes.content[0] as any).text).toContain(
        '_No page content._',
      );

      // Missing row throws NotFoundException('Row not found') -> isError: true
      baseRowsService.queryRows.mockResolvedValueOnce({
        rows: [],
        totalCount: 0,
        limit: 1,
        offset: 0,
        hasMore: false,
        nextOffset: null,
      });
      const notFoundRes = await toolsService.executeTool(
        'get_base_row',
        { pageId: BASE_PAGE_ID, rowId: ROW_2_ID },
        buildAuthContext(),
      );
      expect(notFoundRes.isError).toBe(true);
      expect((notFoundRes.content[0] as any).text).toContain('Row not found');
    });

    it('export_base_csv: resolves visiblePropertyIds (IDs or names), logs AuditEvent.PAGE_EXPORTED, and outputs fenced csv block', async () => {
      baseExportService.exportCsv.mockResolvedValueOnce({
        page: {
          id: BASE_PAGE_ID,
          spaceId: SPACE_ID,
          title: 'Sprint Tracker',
        },
        fileName: 'Sprint Tracker.csv',
        csv: 'Title,Status,Story Points\r\nShip Open MCP Base Tools,In progress,8',
      });

      const res = await toolsService.executeTool(
        'export_base_csv',
        {
          pageId: BASE_PAGE_ID,
          visiblePropertyIds: ['Title', PROP_STATUS_ID, 'story points'],
        },
        buildAuthContext({ scopes: ['read'] }),
      );

      expect(res.isError).toBeUndefined();
      expect(baseExportService.exportCsv).toHaveBeenCalledWith(
        expect.objectContaining({
          pageId: BASE_PAGE_ID,
          visiblePropertyIds: [PROP_TITLE_ID, PROP_STATUS_ID, PROP_POINTS_ID],
        }),
        expect.objectContaining({ id: WORKSPACE_ID }),
        expect.objectContaining({ id: USER_ID }),
      );
      expect(auditService.log).toHaveBeenCalledWith(
        expect.objectContaining({
          event: AuditEvent.PAGE_EXPORTED,
          resourceType: AuditResource.PAGE,
          resourceId: BASE_PAGE_ID,
        }),
      );

      const text = (res.content[0] as any).text;
      expect(text).toContain('# CSV Export: Sprint Tracker.csv');
      expect(text).toContain('```csv');
      expect(text).toContain(
        'Title,Status,Story Points\r\nShip Open MCP Base Tools,In progress,8',
      );
    });
  });

  describe('4. Base Write Tools (Tools 26-35)', () => {
    it('create_base: supports standalone space Base, child Base, embedInParent inline <div data-type="base-embed"> append, and validation guards', async () => {
      const createdPayload = {
        id: BASE_PAGE_ID,
        slugId: 'sprintBase1',
        spaceId: SPACE_ID,
        parentPageId: null,
        title: 'Sprint Tracker',
        icon: '🚀',
        isBase: true,
        baseSchemaVersion: 1,
        defaultViewId: VIEW_TABLE_ID,
        properties: buildSampleProperties().slice(0, 2),
        views: [buildSampleViews()[0]],
      };

      // 1. Standalone space Base
      baseSchemaService.createBase.mockResolvedValueOnce(createdPayload);
      const standaloneRes = await toolsService.executeTool(
        'create_base',
        {
          spaceId: SPACE_ID,
          title: 'Sprint Tracker',
          icon: '🚀',
          template: 'table',
        },
        buildAuthContext(),
      );
      expect(standaloneRes.isError).toBeUndefined();
      expect(baseSchemaService.createBase).toHaveBeenCalledWith(
        expect.objectContaining({ id: USER_ID }),
        expect.objectContaining({ id: WORKSPACE_ID }),
        expect.objectContaining({
          spaceId: SPACE_ID,
          title: 'Sprint Tracker',
          icon: '🚀',
          template: 'table',
        }),
      );
      expect(pageService.update).not.toHaveBeenCalled();
      expect(auditService.log).toHaveBeenCalledWith(
        expect.objectContaining({
          event: AuditEvent.PAGE_CREATED,
          resourceId: BASE_PAGE_ID,
        }),
      );
      expect((standaloneRes.content[0] as any).text).toContain(
        '# Base Created',
      );

      // 2. Child Base with embedInParent: true appends <div data-type="base-embed"> to parent page
      const parentPage = {
        id: PARENT_DOC_PAGE_ID,
        slugId: 'parentDoc01',
        title: 'Engineering Hub',
        spaceId: SPACE_ID,
        workspaceId: WORKSPACE_ID,
        isBase: false,
        deletedAt: null,
      };
      pageRepo.findById.mockResolvedValueOnce(parentPage);
      baseSchemaService.createBase.mockResolvedValueOnce({
        ...createdPayload,
        id: INLINE_BASE_PAGE_ID,
        slugId: 'inlineBase2',
        parentPageId: PARENT_DOC_PAGE_ID,
        title: 'Inline Kanban',
      });
      pageService.update.mockResolvedValueOnce(parentPage);

      const inlineRes = await toolsService.executeTool(
        'create_base',
        {
          parentPageId: PARENT_DOC_PAGE_ID,
          title: 'Inline Kanban',
          template: 'kanban',
          embedInParent: true,
        },
        buildAuthContext(),
      );
      expect(inlineRes.isError).toBeUndefined();
      expect(pageAccessService.validateCanEdit).toHaveBeenCalledWith(
        parentPage,
        expect.objectContaining({ id: USER_ID }),
      );
      expect(pageService.update).toHaveBeenCalledWith(
        parentPage,
        expect.objectContaining({
          pageId: PARENT_DOC_PAGE_ID,
          content: `<div data-type="base-embed" data-page-id="${INLINE_BASE_PAGE_ID}"></div>`,
          operation: 'append',
          format: 'markdown',
        }),
        expect.objectContaining({ id: USER_ID }),
      );

      // 3. Error: missing both spaceId and parentPageId
      const missingTarget = await toolsService.executeTool(
        'create_base',
        { title: 'Orphan Base' },
        buildAuthContext(),
      );
      expect(missingTarget.isError).toBe(true);
      expect((missingTarget.content[0] as any).text).toContain(
        'Either spaceId or parentPageId must be provided',
      );

      // 4. Error: embedInParent: true without parentPageId
      const embedNoParent = await toolsService.executeTool(
        'create_base',
        { spaceId: SPACE_ID, title: 'Bad Embed', embedInParent: true },
        buildAuthContext(),
      );
      expect(embedNoParent.isError).toBe(true);
      expect((embedNoParent.content[0] as any).text).toContain(
        'embedInParent requires parentPageId',
      );

      // 5. Error: embedInParent: true when parentPage is itself a Base (isBase: true)
      pageRepo.findById.mockResolvedValueOnce({
        ...parentPage,
        id: BASE_PAGE_ID,
        isBase: true,
      });
      const embedInsideBase = await toolsService.executeTool(
        'create_base',
        {
          parentPageId: BASE_PAGE_ID,
          title: 'Nested Base',
          embedInParent: true,
        },
        buildAuthContext(),
      );
      expect(embedInsideBase.isError).toBe(true);
      expect((embedInsideBase.content[0] as any).text).toContain(
        'Cannot embed an inline base inside another base page',
      );
    });

    it('convert_page_to_base: converts empty page into table/kanban Base and propagates service errors', async () => {
      baseSchemaService.convertPageToBase.mockResolvedValueOnce({
        id: EMPTY_PAGE_ID,
        slugId: 'convBase01',
        spaceId: SPACE_ID,
        parentPageId: null,
        title: 'Converted Kanban',
        icon: null,
        isBase: true,
        baseSchemaVersion: 1,
        defaultViewId: VIEW_BOARD_ID,
        properties: buildSampleProperties().slice(0, 2),
        views: [buildSampleViews()[1]],
      });

      const okRes = await toolsService.executeTool(
        'convert_page_to_base',
        { pageId: EMPTY_PAGE_ID, template: 'kanban' },
        buildAuthContext(),
      );
      expect(okRes.isError).toBeUndefined();
      expect(baseSchemaService.convertPageToBase).toHaveBeenCalledWith(
        expect.objectContaining({ id: USER_ID }),
        expect.objectContaining({ id: WORKSPACE_ID }),
        { pageId: EMPTY_PAGE_ID, template: 'kanban' },
      );
      expect((okRes.content[0] as any).text).toContain(
        '# Page Converted to Base',
      );

      baseSchemaService.convertPageToBase.mockRejectedValueOnce(
        new ConflictException('Only empty pages can be converted to a base'),
      );
      const errRes = await toolsService.executeTool(
        'convert_page_to_base',
        { pageId: PARENT_DOC_PAGE_ID, template: 'table' },
        buildAuthContext(),
      );
      expect(errRes.isError).toBe(true);
      expect((errRes.content[0] as any).text).toContain(
        'Only empty pages can be converted to a base',
      );
    });

    it('create_base_property, update_base_property, move_base_property: resolves property names/IDs, handles afterPropertyId: null, and validates empty updates', async () => {
      // create_base_property resolving afterPropertyId by property name
      baseSchemaService.createProperty.mockResolvedValueOnce({
        property: {
          id: 'prp10due000',
          pageId: BASE_PAGE_ID,
          name: 'Due Date',
          type: 'date',
          position: 'a1.5',
          typeOptions: { dateFormat: 'iso', includeTime: false },
          isPrimary: false,
          schemaVersion: 4,
          workspaceId: WORKSPACE_ID,
          createdAt: '2026-07-02T00:00:00.000Z',
          updatedAt: '2026-07-02T00:00:00.000Z',
        },
        baseSchemaVersion: 4,
      });

      const createPropRes = await toolsService.executeTool(
        'create_base_property',
        {
          pageId: BASE_PAGE_ID,
          name: 'Due Date',
          type: 'date',
          typeOptions: { dateFormat: 'iso' },
          afterPropertyId: 'Status',
        },
        buildAuthContext(),
      );
      expect(createPropRes.isError).toBeUndefined();
      expect(baseSchemaService.createProperty).toHaveBeenCalledWith(
        expect.objectContaining({ id: USER_ID }),
        expect.objectContaining({ id: WORKSPACE_ID }),
        expect.objectContaining({
          pageId: BASE_PAGE_ID,
          name: 'Due Date',
          type: 'date',
          afterPropertyId: PROP_STATUS_ID,
        }),
      );

      // update_base_property by property name + coercedRowCount output
      baseSchemaService.updateProperty.mockResolvedValueOnce({
        property: {
          ...buildSampleProperties()[4],
          name: 'Estimate',
          type: 'text',
        },
        baseSchemaVersion: 5,
        coercedRowCount: 4,
      });

      const updatePropRes = await toolsService.executeTool(
        'update_base_property',
        {
          pageId: BASE_PAGE_ID,
          propertyId: 'story points',
          name: 'Estimate',
          type: 'text',
        },
        buildAuthContext(),
      );
      expect(updatePropRes.isError).toBeUndefined();
      expect(baseSchemaService.updateProperty).toHaveBeenCalledWith(
        expect.objectContaining({ id: USER_ID }),
        expect.objectContaining({ id: WORKSPACE_ID }),
        expect.objectContaining({
          pageId: BASE_PAGE_ID,
          propertyId: PROP_POINTS_ID,
          name: 'Estimate',
          type: 'text',
        }),
      );
      expect((updatePropRes.content[0] as any).text).toContain('4');

      // update_base_property rejects when no update fields are specified
      const emptyPropUpdate = await toolsService.executeTool(
        'update_base_property',
        { pageId: BASE_PAGE_ID, propertyId: PROP_STATUS_ID },
        buildAuthContext(),
      );
      expect(emptyPropUpdate.isError).toBe(true);
      expect((emptyPropUpdate.content[0] as any).text).toContain(
        'At least one of name, type, or typeOptions must be provided',
      );

      // move_base_property by name with afterPropertyId: null (first position)
      baseSchemaService.moveProperty.mockResolvedValueOnce({
        property: { ...buildSampleProperties()[2], position: 'Z0' },
        position: 'Z0',
      });

      const movePropRes = await toolsService.executeTool(
        'move_base_property',
        {
          pageId: BASE_PAGE_ID,
          propertyId: 'priority',
          afterPropertyId: null,
          viewId: VIEW_TABLE_ID,
        },
        buildAuthContext(),
      );
      expect(movePropRes.isError).toBeUndefined();
      expect(baseSchemaService.moveProperty).toHaveBeenCalledWith(
        expect.objectContaining({ id: USER_ID }),
        expect.objectContaining({ id: WORKSPACE_ID }),
        expect.objectContaining({
          pageId: BASE_PAGE_ID,
          propertyId: PROP_PRIORITY_ID,
          afterPropertyId: null,
          viewId: VIEW_TABLE_ID,
        }),
      );
    });

    it('create_base_view & update_base_view: resolves property names across filters, sorts, groupByPropertyId, hiddenPropertyIds, and columnOrder, and rejects empty updates', async () => {
      baseViewsService.createView.mockResolvedValueOnce({
        view: {
          ...buildSampleViews()[1],
          name: 'Priority Board',
          config: {
            groupByPropertyId: PROP_PRIORITY_ID,
            hiddenPropertyIds: [PROP_TAGS_ID],
            columnOrder: [PROP_TITLE_ID, PROP_PRIORITY_ID, PROP_STATUS_ID],
          },
        },
      });

      const createViewRes = await toolsService.executeTool(
        'create_base_view',
        {
          pageId: BASE_PAGE_ID,
          name: 'Priority Board',
          type: 'board',
          config: {
            groupByPropertyId: 'Priority',
            filters: [
              {
                propertyId: 'status',
                operator: 'neq',
                value: 'Done',
              },
            ],
            sorts: [{ propertyId: 'Story Points', direction: 'desc' }],
            hiddenPropertyIds: ['Tags'],
            columnOrder: ['Title', 'Priority', PROP_STATUS_ID],
            wrapCells: true,
          },
        },
        buildAuthContext(),
      );

      expect(createViewRes.isError).toBeUndefined();
      expect(baseViewsService.createView).toHaveBeenCalledWith(
        expect.objectContaining({ id: USER_ID }),
        expect.objectContaining({ id: WORKSPACE_ID }),
        expect.objectContaining({
          pageId: BASE_PAGE_ID,
          name: 'Priority Board',
          type: 'board',
          config: expect.objectContaining({
            groupByPropertyId: PROP_PRIORITY_ID,
            filters: [
              expect.objectContaining({
                id: expect.any(String),
                propertyId: PROP_STATUS_ID,
                operator: 'neq',
                value: OPT_DONE_ID,
              }),
            ],
            sorts: [{ propertyId: PROP_POINTS_ID, direction: 'desc' }],
            hiddenPropertyIds: [PROP_TAGS_ID],
            columnOrder: [PROP_TITLE_ID, PROP_PRIORITY_ID, PROP_STATUS_ID],
            wrapCells: true,
          }),
        }),
      );

      // update_base_view
      baseViewsService.updateView.mockResolvedValueOnce({
        view: {
          ...buildSampleViews()[0],
          name: 'Active Sprint Tasks',
        },
      });

      const updateViewRes = await toolsService.executeTool(
        'update_base_view',
        {
          pageId: BASE_PAGE_ID,
          viewId: VIEW_TABLE_ID,
          name: 'Active Sprint Tasks',
          config: {
            hiddenPropertyIds: ['Epic'],
          },
        },
        buildAuthContext(),
      );
      expect(updateViewRes.isError).toBeUndefined();
      expect(baseViewsService.updateView).toHaveBeenCalledWith(
        expect.objectContaining({ id: USER_ID }),
        expect.objectContaining({ id: WORKSPACE_ID }),
        expect.objectContaining({
          pageId: BASE_PAGE_ID,
          viewId: VIEW_TABLE_ID,
          name: 'Active Sprint Tasks',
          config: expect.objectContaining({
            hiddenPropertyIds: [PROP_EPIC_REL_ID],
          }),
        }),
      );

      // Empty update_base_view rejected
      const emptyViewUpdate = await toolsService.executeTool(
        'update_base_view',
        { pageId: BASE_PAGE_ID, viewId: VIEW_TABLE_ID },
        buildAuthContext(),
      );
      expect(emptyViewUpdate.isError).toBe(true);
    });

    it('create_base_row: resolves property names/IDs and choice option names, initializes Markdown row body via ensureRowPage + pageService.update, and rejects "__" reserved cell keys', async () => {
      const createdRow = buildSampleRow();
      baseRowsService.createRow.mockResolvedValueOnce({ row: createdRow });
      baseRowsService.ensureRowPage.mockResolvedValueOnce({
        page: {
          id: ROW_BODY_PAGE_ID,
          slugId: 'rowBody001',
          title: 'Ship Open MCP Base Tools',
          icon: null,
          spaceId: SPACE_ID,
          spaceSlug: 'engineering',
          hasContent: false,
          content: null,
        },
        row: createdRow,
        created: true,
      });
      const bodyPageEntity = {
        id: ROW_BODY_PAGE_ID,
        slugId: 'rowBody001',
        title: 'Ship Open MCP Base Tools',
        spaceId: SPACE_ID,
        workspaceId: WORKSPACE_ID,
        parentPageId: BASE_PAGE_ID,
        deletedAt: null,
      };
      pageRepo.findById.mockResolvedValueOnce(bodyPageEntity);
      pageService.update.mockResolvedValueOnce(bodyPageEntity);

      const res = await toolsService.executeTool(
        'create_base_row',
        {
          pageId: BASE_PAGE_ID,
          cells: {
            title: 'Ship Open MCP Base Tools',
            Status: 'in progress',
            Priority: 'high',
            Tags: ['backend', 'MCP'],
            [PROP_POINTS_ID]: 8,
          },
          content:
            '## Acceptance Criteria\n\n- Clean-room AGPL-3.0\n- TDD Red-Green',
        },
        buildAuthContext(),
      );

      expect(res.isError).toBeUndefined();
      expect(baseRowsService.createRow).toHaveBeenCalledWith(
        expect.objectContaining({
          pageId: BASE_PAGE_ID,
          cells: {
            [PROP_TITLE_ID]: 'Ship Open MCP Base Tools',
            [PROP_STATUS_ID]: OPT_IN_PROGRESS_ID,
            [PROP_PRIORITY_ID]: OPT_HIGH_ID,
            [PROP_TAGS_ID]: [OPT_TAG_BACKEND_ID, OPT_TAG_MCP_ID],
            [PROP_POINTS_ID]: 8,
          },
        }),
        expect.objectContaining({ id: WORKSPACE_ID }),
        expect.objectContaining({ id: USER_ID }),
      );
      expect(baseRowsService.ensureRowPage).toHaveBeenCalledWith(
        { pageId: BASE_PAGE_ID, rowId: ROW_1_ID },
        expect.objectContaining({ id: WORKSPACE_ID }),
        expect.objectContaining({ id: USER_ID }),
      );
      expect(pageService.update).toHaveBeenCalledWith(
        bodyPageEntity,
        expect.objectContaining({
          pageId: ROW_BODY_PAGE_ID,
          content:
            '## Acceptance Criteria\n\n- Clean-room AGPL-3.0\n- TDD Red-Green',
          operation: 'replace',
          format: 'markdown',
        }),
        expect.objectContaining({ id: USER_ID }),
      );

      const text = (res.content[0] as any).text;
      expect(text).toContain('# Base Row Created');
      expect(text).toContain(ROW_1_ID);
      expect(text).toContain(ROW_BODY_PAGE_ID);

      // Reserved "__pageId" cell key rejected directly
      baseRowsService.createRow.mockClear();
      const reservedRes = await toolsService.executeTool(
        'create_base_row',
        {
          pageId: BASE_PAGE_ID,
          cells: { __pageId: ROW_BODY_PAGE_ID },
        },
        buildAuthContext(),
      );
      expect(reservedRes.isError).toBe(true);
      expect((reservedRes.content[0] as any).text).toContain('Reserved');
      expect(baseRowsService.createRow).not.toHaveBeenCalled();
    });

    it('update_base_row: supports cell updates (including null clear), content-only append, combined cells + content update, and rejects empty payload', async () => {
      const updatedRow = buildSampleRow({
        cells: {
          [PROP_TITLE_ID]: 'Ship Open MCP Base Tools',
          [PROP_STATUS_ID]: OPT_DONE_ID,
        },
      });
      const bodyPageEntity = {
        id: ROW_BODY_PAGE_ID,
        slugId: 'rowBody001',
        title: 'Ship Open MCP Base Tools',
        spaceId: SPACE_ID,
        workspaceId: WORKSPACE_ID,
        parentPageId: BASE_PAGE_ID,
        deletedAt: null,
      };

      // 1. Cells-only update with null cell clear
      baseRowsService.updateCells.mockResolvedValueOnce({ row: updatedRow });
      const cellsOnlyRes = await toolsService.executeTool(
        'update_base_row',
        {
          pageId: BASE_PAGE_ID,
          rowId: ROW_1_ID,
          cells: {
            Status: 'Done',
            Priority: null,
          },
        },
        buildAuthContext(),
      );
      expect(cellsOnlyRes.isError).toBeUndefined();
      expect(baseRowsService.updateCells).toHaveBeenCalledWith(
        {
          pageId: BASE_PAGE_ID,
          rowId: ROW_1_ID,
          cells: {
            [PROP_STATUS_ID]: OPT_DONE_ID,
            [PROP_PRIORITY_ID]: null,
          },
        },
        expect.objectContaining({ id: WORKSPACE_ID }),
        expect.objectContaining({ id: USER_ID }),
      );
      expect(baseRowsService.ensureRowPage).not.toHaveBeenCalled();

      // 2. Content-only update with operation: 'append'
      baseRowsService.updateCells.mockClear();
      baseRowsService.ensureRowPage.mockResolvedValueOnce({
        page: {
          id: ROW_BODY_PAGE_ID,
          slugId: 'rowBody001',
          title: 'Ship Open MCP Base Tools',
          icon: null,
          spaceId: SPACE_ID,
          spaceSlug: 'engineering',
          hasContent: true,
          content: null,
        },
        row: updatedRow,
        created: false,
      });
      pageRepo.findById.mockResolvedValueOnce(bodyPageEntity);
      pageService.update.mockResolvedValueOnce(bodyPageEntity);

      const contentOnlyRes = await toolsService.executeTool(
        'update_base_row',
        {
          pageId: BASE_PAGE_ID,
          rowId: ROW_1_ID,
          content: '### Progress Log\n\nAll tests green.',
          operation: 'append',
        },
        buildAuthContext(),
      );
      expect(contentOnlyRes.isError).toBeUndefined();
      expect(baseRowsService.updateCells).not.toHaveBeenCalled();
      expect(baseRowsService.ensureRowPage).toHaveBeenCalledTimes(1);
      expect(pageAccessService.validateCanEdit).toHaveBeenCalledWith(
        bodyPageEntity,
        expect.objectContaining({ id: USER_ID }),
      );
      expect(pageService.update).toHaveBeenCalledWith(
        bodyPageEntity,
        expect.objectContaining({
          pageId: ROW_BODY_PAGE_ID,
          content: '### Progress Log\n\nAll tests green.',
          operation: 'append',
          format: 'markdown',
        }),
        expect.objectContaining({ id: USER_ID }),
      );

      // 3. Simultaneous cells + content update
      baseRowsService.updateCells.mockResolvedValueOnce({ row: updatedRow });
      baseRowsService.ensureRowPage.mockResolvedValueOnce({
        page: {
          id: ROW_BODY_PAGE_ID,
          slugId: 'rowBody001',
          title: 'Ship Open MCP Base Tools',
          icon: null,
          spaceId: SPACE_ID,
          spaceSlug: 'engineering',
          hasContent: true,
          content: null,
        },
        row: updatedRow,
        created: false,
      });
      pageRepo.findById.mockResolvedValueOnce(bodyPageEntity);
      pageService.update.mockResolvedValueOnce(bodyPageEntity);

      const bothRes = await toolsService.executeTool(
        'update_base_row',
        {
          pageId: BASE_PAGE_ID,
          rowId: ROW_1_ID,
          cells: { 'Story Points': 13 },
          content: '# Replaced Body',
          operation: 'replace',
        },
        buildAuthContext(),
      );
      expect(bothRes.isError).toBeUndefined();
      expect(baseRowsService.updateCells).toHaveBeenCalledTimes(1);
      expect(baseRowsService.ensureRowPage).toHaveBeenCalledTimes(2);

      // 4. Rejects when both cells (empty/omitted) and content are omitted
      const emptyRes = await toolsService.executeTool(
        'update_base_row',
        { pageId: BASE_PAGE_ID, rowId: ROW_1_ID, cells: {} },
        buildAuthContext(),
      );
      expect(emptyRes.isError).toBe(true);
      expect((emptyRes.content[0] as any).text).toContain(
        'At least one of cells or content must be provided',
      );
    });

    it('move_base_row: reorders row and resolves groupPatch property/option names for Board column moves, and rejects empty arguments', async () => {
      baseRowsService.moveRow.mockResolvedValueOnce({
        row: buildSampleRow({
          position: 'Z0',
          cells: {
            [PROP_TITLE_ID]: 'Ship Open MCP Base Tools',
            [PROP_STATUS_ID]: OPT_DONE_ID,
          },
        }),
      });

      const moveRes = await toolsService.executeTool(
        'move_base_row',
        {
          pageId: BASE_PAGE_ID,
          rowId: ROW_1_ID,
          afterRowId: null,
          groupPatch: { status: 'done' },
        },
        buildAuthContext(),
      );
      expect(moveRes.isError).toBeUndefined();
      expect(baseRowsService.moveRow).toHaveBeenCalledWith(
        expect.objectContaining({
          pageId: BASE_PAGE_ID,
          rowId: ROW_1_ID,
          afterRowId: null,
          groupPatch: { [PROP_STATUS_ID]: OPT_DONE_ID },
        }),
        expect.objectContaining({ id: WORKSPACE_ID }),
        expect.objectContaining({ id: USER_ID }),
      );

      // Missing afterRowId, beforeRowId, and groupPatch rejected
      baseRowsService.moveRow.mockClear();
      const emptyMove = await toolsService.executeTool(
        'move_base_row',
        { pageId: BASE_PAGE_ID, rowId: ROW_1_ID },
        buildAuthContext(),
      );
      expect(emptyMove.isError).toBe(true);
      expect(baseRowsService.moveRow).not.toHaveBeenCalled();
    });
  });

  describe('5. Base Adaptations on Existing Page Tools (Tools 1-8)', () => {
    it('get_page (Case A - isBase: true): outputs Type: Base, Is Base: true, schema properties, saved views, and row preview', async () => {
      pageRepo.findById.mockResolvedValueOnce({
        id: BASE_PAGE_ID,
        slugId: 'sprintBase1',
        title: 'Sprint Tracker',
        spaceId: SPACE_ID,
        workspaceId: WORKSPACE_ID,
        parentPageId: null,
        isBase: true,
        baseSchemaVersion: 3,
        space: { id: SPACE_ID, name: 'Engineering', slug: 'engineering' },
        content: null,
        updatedAt: new Date('2026-07-02T12:00:00.000Z'),
        deletedAt: null,
      });

      const res = await toolsService.executeTool(
        'get_page',
        { pageId: BASE_PAGE_ID },
        buildAuthContext({ scopes: ['read'] }),
      );

      expect(res.isError).toBeUndefined();
      const text = (res.content[0] as any).text;
      expect(text).toContain('# Sprint Tracker');
      expect(text).toContain('- **Type**: Base');
      expect(text).toContain('- **Is Base**: true');
      expect(text).toContain(PROP_STATUS_ID);
      expect(text).toContain('All Tasks');
      expect(text).toContain('Ship Open MCP Base Tools');
    });

    it('get_page (Case B - inline base-embed): emits Embedded Base IDs metadata, preserves <div data-type="base-embed"> in Markdown, and round-trips losslessly through markdownToHtml -> htmlToJson', async () => {
      const hostDocJson = htmlToJson(
        `<h2>Engineering Hub</h2><p>Below is our live sprint tracker:</p><div data-type="base-embed" data-page-id="${INLINE_BASE_PAGE_ID}"></div><p>Updated weekly.</p>`,
      );

      pageRepo.findById.mockResolvedValueOnce({
        id: PARENT_DOC_PAGE_ID,
        slugId: 'parentDoc01',
        title: 'Engineering Hub',
        spaceId: SPACE_ID,
        workspaceId: WORKSPACE_ID,
        parentPageId: null,
        isBase: false,
        space: { id: SPACE_ID, name: 'Engineering', slug: 'engineering' },
        content: hostDocJson,
        updatedAt: new Date('2026-07-02T12:00:00.000Z'),
        deletedAt: null,
      });

      const res = await toolsService.executeTool(
        'get_page',
        { pageId: PARENT_DOC_PAGE_ID },
        buildAuthContext({ scopes: ['read'] }),
      );

      expect(res.isError).toBeUndefined();
      const text = (res.content[0] as any).text as string;
      expect(text).toContain('- **Embedded Base IDs**:');
      expect(text).toContain(`\`${INLINE_BASE_PAGE_ID}\``);
      expect(text).toContain(
        `<div data-type="base-embed" data-page-id="${INLINE_BASE_PAGE_ID}"></div>`,
      );

      // Extract Markdown body after "\n---\n\n" and verify full ProseMirror round-trip
      const separatorIdx = text.indexOf('\n---\n');
      expect(separatorIdx).toBeGreaterThan(0);
      const markdownBody = text.slice(separatorIdx + '\n---\n'.length).trim();

      const roundTrippedHtml = await markdownToHtml(markdownBody);
      const roundTrippedJson = htmlToJson(roundTrippedHtml as string);
      expect(roundTrippedJson.content).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            type: 'base',
            attrs: expect.objectContaining({
              pageId: INLINE_BASE_PAGE_ID,
            }),
          }),
        ]),
      );
    });

    it('get_page (Case C - linked Base row body page): renders Parent Base, Base Row ID, and ## Row Properties above --- and body Markdown', async () => {
      pageRepo.findById.mockResolvedValueOnce({
        id: ROW_BODY_PAGE_ID,
        slugId: 'rowBody001',
        title: 'Ship Open MCP Base Tools',
        spaceId: SPACE_ID,
        workspaceId: WORKSPACE_ID,
        parentPageId: BASE_PAGE_ID,
        isBase: false,
        space: { id: SPACE_ID, name: 'Engineering', slug: 'engineering' },
        content: htmlToJson('<h2>Design Details</h2><p>Row body details.</p>'),
        updatedAt: new Date('2026-07-02T12:00:00.000Z'),
        deletedAt: null,
      });

      baseRowsService.findRowByBodyPage.mockResolvedValueOnce({
        found: true,
        basePage: buildSampleBaseInfo().page,
        row: buildSampleRow(),
        properties: buildSampleProperties(),
        relationTitles: {
          [RELATED_ROW_ID]: {
            id: RELATED_ROW_ID,
            pageId: TARGET_RELATION_BASE_ID,
            title: 'Q3 Platform Epic',
          },
        },
        workspaceMembers: buildSampleBaseInfo().members,
        candidatePages: buildSampleBaseInfo().pages,
        permissions: { canView: true, canEdit: true },
      });

      const res = await toolsService.executeTool(
        'get_page',
        { pageId: ROW_BODY_PAGE_ID },
        buildAuthContext({ scopes: ['read'] }),
      );

      expect(res.isError).toBeUndefined();
      const text = (res.content[0] as any).text as string;
      expect(text).toContain('- **Parent Base**:');
      expect(text).toContain('Sprint Tracker');
      expect(text).toContain(`- **Base Row ID**: \`${ROW_1_ID}\``);

      const rowPropsIdx = text.indexOf('## Row Properties');
      const dividerIdx = text.indexOf('\n---\n');
      const bodyHeadingIdx = text.indexOf('## Design Details');
      expect(rowPropsIdx).toBeGreaterThan(0);
      expect(dividerIdx).toBeGreaterThan(rowPropsIdx);
      expect(bodyHeadingIdx).toBeGreaterThan(dividerIdx);
      expect(text).toContain('In progress');
    });

    it('update_page (on isBase: true): rejects content updates without calling pageService.update, while allowing title/icon updates', async () => {
      const basePage = {
        id: BASE_PAGE_ID,
        slugId: 'sprintBase1',
        title: 'Sprint Tracker',
        spaceId: SPACE_ID,
        workspaceId: WORKSPACE_ID,
        isBase: true,
        deletedAt: null,
      };
      pageRepo.findById.mockResolvedValue(basePage);

      // Content update on Base page MUST be rejected
      const blockedContent = await toolsService.executeTool(
        'update_page',
        {
          pageId: BASE_PAGE_ID,
          content: '# Accidental ProseMirror overwrite',
        },
        buildAuthContext(),
      );
      expect(blockedContent.isError).toBe(true);
      expect((blockedContent.content[0] as any).text).toContain('Base page');
      expect(pageService.update).not.toHaveBeenCalled();

      // Title & icon update on Base page MUST be permitted
      pageService.update.mockResolvedValueOnce({
        ...basePage,
        title: 'Q3 Sprint Tracker',
        icon: '📊',
        space: { slug: 'engineering' },
        updatedAt: new Date('2026-07-03T00:00:00.000Z'),
      });
      const allowedTitleIcon = await toolsService.executeTool(
        'update_page',
        {
          pageId: BASE_PAGE_ID,
          title: 'Q3 Sprint Tracker',
          icon: '📊',
        },
        buildAuthContext(),
      );
      expect(allowedTitleIcon.isError).toBeUndefined();
      expect(pageService.update).toHaveBeenCalledWith(
        basePage,
        expect.objectContaining({
          pageId: BASE_PAGE_ID,
          title: 'Q3 Sprint Tracker',
          icon: '📊',
        }),
        expect.objectContaining({ id: USER_ID }),
      );
    });

    it('list_pages, list_child_pages, search_pages: annotate Base entries with Type: Base and Is Base: true', async () => {
      // list_pages
      pageService.getRecentSpacePages.mockResolvedValueOnce({
        items: [
          {
            id: BASE_PAGE_ID,
            slugId: 'sprintBase1',
            title: 'Sprint Tracker',
            parentPageId: null,
            isBase: true,
            updatedAt: new Date('2026-07-02T12:00:00.000Z'),
          },
        ],
        meta: { hasNextPage: false, nextCursor: null },
      });
      const listRes = await toolsService.executeTool(
        'list_pages',
        { spaceId: SPACE_ID },
        buildAuthContext(),
      );
      expect(listRes.isError).toBeUndefined();
      expect((listRes.content[0] as any).text).toContain('- **Type**: Base');
      expect((listRes.content[0] as any).text).toContain('- **Is Base**: true');

      // list_child_pages
      pageRepo.findById.mockResolvedValueOnce({
        id: PARENT_DOC_PAGE_ID,
        title: 'Engineering Hub',
        spaceId: SPACE_ID,
        workspaceId: WORKSPACE_ID,
        deletedAt: null,
      });
      pageService.getSidebarPages.mockResolvedValueOnce({
        items: [
          {
            id: INLINE_BASE_PAGE_ID,
            slugId: 'inlineBase2',
            title: 'Embedded Milestones',
            hasChildren: false,
            isBase: true,
            updatedAt: new Date('2026-07-02T11:00:00.000Z'),
          },
        ],
        meta: { hasNextPage: false, nextCursor: null },
      });
      const childRes = await toolsService.executeTool(
        'list_child_pages',
        { parentPageId: PARENT_DOC_PAGE_ID },
        buildAuthContext(),
      );
      expect(childRes.isError).toBeUndefined();
      expect((childRes.content[0] as any).text).toContain('**Type**: Base');
      expect((childRes.content[0] as any).text).toContain('**Is Base**: true');

      // search_pages (even when item.isBase is omitted by search index and batch-resolved from pages table)
      searchService.searchPage.mockResolvedValueOnce({
        items: [
          {
            id: BASE_PAGE_ID,
            slugId: 'sprintBase1',
            title: 'Sprint Tracker',
            space: { id: SPACE_ID, name: 'Engineering', slug: 'engineering' },
            updatedAt: new Date('2026-07-02T12:00:00.000Z'),
            highlight: '<b>Sprint</b> Tracker database',
          },
        ],
      });
      dbExecuteRows = [{ id: BASE_PAGE_ID, isBase: true }];

      const searchRes = await toolsService.executeTool(
        'search_pages',
        { query: 'Sprint' },
        buildAuthContext(),
      );
      expect(searchRes.isError).toBeUndefined();
      expect((searchRes.content[0] as any).text).toContain('- **Type**: Base');
      expect((searchRes.content[0] as any).text).toContain(
        '- **Is Base**: true',
      );
    });

    it('duplicate_page & copy_page_to_space: reject isBase: true pages without calling pageService.duplicatePage', async () => {
      pageRepo.findById.mockResolvedValue({
        id: BASE_PAGE_ID,
        slugId: 'sprintBase1',
        title: 'Sprint Tracker',
        spaceId: SPACE_ID,
        workspaceId: WORKSPACE_ID,
        isBase: true,
        deletedAt: null,
      });
      spaceService.getSpaceInfo.mockResolvedValue({
        id: TARGET_SPACE_ID,
        name: 'Product',
        slug: 'product',
        workspaceId: WORKSPACE_ID,
        deletedAt: null,
      });

      const dupRes = await toolsService.executeTool(
        'duplicate_page',
        { pageId: BASE_PAGE_ID },
        buildAuthContext(),
      );
      expect(dupRes.isError).toBe(true);
      expect((dupRes.content[0] as any).text).toContain('create_base');
      expect(pageService.duplicatePage).not.toHaveBeenCalled();

      const copyRes = await toolsService.executeTool(
        'copy_page_to_space',
        { pageId: BASE_PAGE_ID, targetSpaceId: TARGET_SPACE_ID },
        buildAuthContext(),
      );
      expect(copyRes.isError).toBe(true);
      expect((copyRes.content[0] as any).text).toContain('create_base');
      expect(pageService.duplicatePage).not.toHaveBeenCalled();
    });
  });
});
