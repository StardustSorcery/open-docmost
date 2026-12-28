import { ForbiddenException } from '@nestjs/common';
import { InMemoryTransport } from '@modelcontextprotocol/server';
import { htmlToJson } from '../../../collaboration/collaboration.util';
import { SpaceRole, UserRole } from '../../../common/helpers/types/permission';
import { JwtType } from '../../../core/auth/dto/jwt-payload';
import SpaceAbilityFactory from '../../../core/casl/abilities/space-ability.factory';
import WorkspaceAbilityFactory from '../../../core/casl/abilities/workspace-ability.factory';
import { McpAuthContext } from '../../open-mcp.interfaces';
import { OpenMcpServerFactory } from '../services/open-mcp-server.factory';
import { OpenMcpToolsService } from '../services/open-mcp-tools.service';
import { OPEN_MCP_TOOL_DEFINITIONS } from './open-mcp-tools.schemas';

const WORKSPACE_ID = '01950000-0000-7000-8000-000000000001';
const USER_ID = '01950000-0000-7000-8000-000000000002';
const SPACE_ID = '01950000-0000-7000-8000-000000000010';
const TARGET_SPACE_ID = '01950000-0000-7000-8000-000000000011';
const PAGE_ID = '01950000-0000-7000-8000-000000000020';
const PARENT_PAGE_ID = '01950000-0000-7000-8000-000000000021';
const SIBLING_PAGE_ID = '01950000-0000-7000-8000-000000000022';
const RESTRICTED_PAGE_ID = '01950000-0000-7000-8000-000000000023';
const COMMENT_ID = '01950000-0000-7000-8000-000000000030';
const ATTACHMENT_OK_ID = '01950000-0000-7000-8000-000000000040';
const ATTACHMENT_RESTRICTED_ID = '01950000-0000-7000-8000-000000000041';
const BASE_URL = 'https://docs.example.com';

const EXPECTED_35_TOOLS = [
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
  'list_bases',
  'get_base',
  'query_base_rows',
  'get_base_row',
  'export_base_csv',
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
      timezone: 'Asia/Tokyo',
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
        clientInfo: { name: 'jest-client', version: '1.0.0' },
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

describe('OpenMcpToolsService & 35-Tool Catalog', () => {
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
  let dbMock: any;
  let dbExecuteRows: any[];
  let toolsService: OpenMcpToolsService;
  let serverFactory: OpenMcpServerFactory;

  beforeEach(() => {
    dbExecuteRows = [];
    const queryBuilder: any = {
      innerJoin: jest.fn().mockReturnThis(),
      select: jest.fn().mockReturnThis(),
      where: jest.fn().mockReturnThis(),
      orderBy: jest.fn().mockReturnThis(),
      limit: jest.fn().mockReturnThis(),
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
    );
    serverFactory = new OpenMcpServerFactory(toolsService);
  });

  describe('Tool catalog & annotations metadata', () => {
    it('defines the exact 35 tools (15 read, 20 write) with non-destructive annotations and zero delete tools', async () => {
      expect(OPEN_MCP_TOOL_DEFINITIONS.map((d) => d.name)).toEqual(
        EXPECTED_35_TOOLS,
      );

      const readDefs = OPEN_MCP_TOOL_DEFINITIONS.filter(
        (d) => d.requiredScope === 'read',
      );
      const writeDefs = OPEN_MCP_TOOL_DEFINITIONS.filter(
        (d) => d.requiredScope === 'write',
      );
      expect(readDefs).toHaveLength(15);
      expect(writeDefs).toHaveLength(20);
      expect(
        OPEN_MCP_TOOL_DEFINITIONS.filter((d) => d.name.startsWith('delete_')),
      ).toHaveLength(0);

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

      const rpcRes = await sendRpcRequest(
        serverFactory,
        buildAuthContext(),
        'tools/list',
      );
      expect(rpcRes.result.tools).toHaveLength(35);
    });
  });

  describe('Read-only OAuth scope enforcement across ALL 10 write tools', () => {
    const writeCalls: Array<{ name: string; args: Record<string, any> }> = [
      {
        name: 'create_page',
        args: { spaceId: SPACE_ID, title: 'Blocked Page' },
      },
      {
        name: 'update_page',
        args: { pageId: PAGE_ID, title: 'Blocked Update' },
      },
      { name: 'duplicate_page', args: { pageId: PAGE_ID } },
      {
        name: 'copy_page_to_space',
        args: { pageId: PAGE_ID, targetSpaceId: TARGET_SPACE_ID },
      },
      { name: 'move_page', args: { pageId: PAGE_ID, position: 'last' } },
      {
        name: 'move_page_to_space',
        args: { pageId: PAGE_ID, targetSpaceId: TARGET_SPACE_ID },
      },
      { name: 'create_space', args: { name: 'Blocked Space' } },
      {
        name: 'update_space',
        args: { spaceId: SPACE_ID, name: 'Blocked Rename' },
      },
      {
        name: 'create_comment',
        args: { pageId: PAGE_ID, content: 'Blocked comment' },
      },
      {
        name: 'update_comment',
        args: { commentId: COMMENT_ID, content: 'Blocked edit' },
      },
    ];

    it.each(writeCalls)(
      'blocks $name with isError: true insufficient_scope without calling any domain service',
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

        expect(pageService.create).not.toHaveBeenCalled();
        expect(pageService.update).not.toHaveBeenCalled();
        expect(pageService.duplicatePage).not.toHaveBeenCalled();
        expect(pageService.movePage).not.toHaveBeenCalled();
        expect(pageService.movePageToSpace).not.toHaveBeenCalled();
        expect(spaceService.createSpace).not.toHaveBeenCalled();
        expect(spaceService.updateSpace).not.toHaveBeenCalled();
        expect(commentService.create).not.toHaveBeenCalled();
        expect(commentService.update).not.toHaveBeenCalled();
      },
    );
  });

  describe('Pages tools (1-10)', () => {
    it('1. search_pages: formats results and converts <b> highlights to **bold** Markdown', async () => {
      searchService.searchPage.mockResolvedValueOnce({
        items: [
          {
            id: PAGE_ID,
            slugId: 'abc123XYZ0',
            title: 'Architecture Guide',
            space: { id: SPACE_ID, name: 'Engineering', slug: 'engineering' },
            updatedAt: new Date('2026-06-01T10:00:00.000Z'),
            highlight: 'Clean-room <b>MCP</b> server design',
          },
        ],
      });

      const res = await toolsService.executeTool(
        'search_pages',
        { query: 'MCP', spaceId: SPACE_ID, limit: 10 },
        buildAuthContext(),
      );

      expect(res.isError).toBeUndefined();
      const text = (res.content[0] as any).text;
      expect(text).toContain('# Search Results for "MCP" (1 found)');
      expect(text).toContain('### Architecture Guide');
      expect(text).toContain(`\`${PAGE_ID}\` (Slug ID: \`abc123XYZ0\`)`);
      expect(text).toContain(
        `${BASE_URL}/s/engineering/p/architecture-guide-abc123XYZ0`,
      );
      expect(text).toContain('Clean-room **MCP** server design');
    });

    it('2. get_page: converts ProseMirror JSON content into Markdown and enforces page access', async () => {
      const pmDoc = htmlToJson(
        '<h2>Overview</h2><p>Hello <strong>world</strong> from Docmost.</p>',
      );
      pageRepo.findById.mockResolvedValueOnce({
        id: PAGE_ID,
        slugId: 'slug999999',
        title: 'Runbook',
        spaceId: SPACE_ID,
        workspaceId: WORKSPACE_ID,
        parentPageId: null,
        space: { id: SPACE_ID, name: 'Engineering', slug: 'engineering' },
        content: pmDoc,
        updatedAt: new Date('2026-06-01T12:00:00.000Z'),
        deletedAt: null,
      });

      const res = await toolsService.executeTool(
        'get_page',
        { pageId: 'slug999999' },
        buildAuthContext({ scopes: ['read'] }),
      );

      expect(res.isError).toBeUndefined();
      const text = (res.content[0] as any).text;
      expect(text).toContain('# Runbook');
      expect(text).toContain(`- **Page ID**: \`${PAGE_ID}\``);
      expect(text).toContain('- **Can Edit**: true');
      expect(text).toContain('## Overview');
      expect(text).toContain('Hello **world** from Docmost.');

      // Verify ForbiddenException from PageAccessService returns isError: true
      pageRepo.findById.mockResolvedValueOnce({
        id: PAGE_ID,
        slugId: 'slug999999',
        title: 'Secret Page',
        spaceId: SPACE_ID,
        workspaceId: WORKSPACE_ID,
        deletedAt: null,
      });
      pageAccessService.validateCanViewWithPermissions.mockRejectedValueOnce(
        new ForbiddenException('Access denied'),
      );
      const denied = await toolsService.executeTool(
        'get_page',
        { pageId: PAGE_ID },
        buildAuthContext(),
      );
      expect(denied.isError).toBe(true);
      expect((denied.content[0] as any).text).toContain('Error:');
    });

    it('3. create_page: enforces SpaceCaslAction.Create for root pages and validateCanEdit for child pages', async () => {
      // Reader cannot create root page
      spaceMemberRepo.getUserSpaceRoles.mockResolvedValueOnce([
        { userId: USER_ID, role: SpaceRole.READER },
      ]);
      const readerDenied = await toolsService.executeTool(
        'create_page',
        { spaceId: SPACE_ID, title: 'Nope' },
        buildAuthContext(),
      );
      expect(readerDenied.isError).toBe(true);
      expect(pageService.create).not.toHaveBeenCalled();

      // Writer creates child page with Markdown content
      pageRepo.findById.mockResolvedValueOnce({
        id: PARENT_PAGE_ID,
        spaceId: SPACE_ID,
        workspaceId: WORKSPACE_ID,
        deletedAt: null,
      });
      pageService.create.mockResolvedValueOnce({
        id: PAGE_ID,
        slugId: 'newSlug123',
        title: 'Child Spec',
        spaceId: SPACE_ID,
        parentPageId: PARENT_PAGE_ID,
      });

      const created = await toolsService.executeTool(
        'create_page',
        {
          spaceId: SPACE_ID,
          title: 'Child Spec',
          content: '# Heading\n\nBody text',
          parentPageId: PARENT_PAGE_ID,
        },
        buildAuthContext(),
      );

      expect(created.isError).toBeUndefined();
      expect(pageAccessService.validateCanEdit).toHaveBeenCalled();
      expect(pageService.create).toHaveBeenCalledWith(
        USER_ID,
        WORKSPACE_ID,
        expect.objectContaining({
          spaceId: SPACE_ID,
          title: 'Child Spec',
          content: '# Heading\n\nBody text',
          format: 'markdown',
          parentPageId: PARENT_PAGE_ID,
        }),
      );
      expect(auditService.log).toHaveBeenCalled();
    });

    it('4. update_page: rejects empty update payload and passes markdown + operation to PageService.update', async () => {
      const emptyRes = await toolsService.executeTool(
        'update_page',
        { pageId: PAGE_ID },
        buildAuthContext(),
      );
      expect(emptyRes.isError).toBe(true);
      expect((emptyRes.content[0] as any).text).toContain(
        'At least one of title, content, or icon must be provided',
      );

      pageRepo.findById.mockResolvedValueOnce({
        id: PAGE_ID,
        slugId: 'slugUpd123',
        title: 'Old Title',
        spaceId: SPACE_ID,
        workspaceId: WORKSPACE_ID,
        deletedAt: null,
      });
      pageService.update.mockResolvedValueOnce({
        id: PAGE_ID,
        slugId: 'slugUpd123',
        title: 'New Title',
        spaceId: SPACE_ID,
        space: { slug: 'engineering' },
        updatedAt: new Date('2026-06-02T00:00:00.000Z'),
      });

      const okRes = await toolsService.executeTool(
        'update_page',
        {
          pageId: PAGE_ID,
          title: 'New Title',
          content: 'Appended section',
          operation: 'append',
        },
        buildAuthContext(),
      );

      expect(okRes.isError).toBeUndefined();
      expect(pageService.update).toHaveBeenCalledWith(
        expect.objectContaining({ id: PAGE_ID }),
        expect.objectContaining({
          pageId: PAGE_ID,
          title: 'New Title',
          content: 'Appended section',
          operation: 'append',
          format: 'markdown',
        }),
        expect.objectContaining({ id: USER_ID }),
      );
    });

    it('5. list_pages & 6. list_child_pages: returns formatted lists with pagination metadata', async () => {
      pageService.getRecentSpacePages.mockResolvedValueOnce({
        items: [
          {
            id: PAGE_ID,
            slugId: 'recSlug111',
            title: 'Recent Doc',
            parentPageId: null,
            updatedAt: new Date('2026-06-02T01:00:00.000Z'),
          },
        ],
        meta: { hasNextPage: true, nextCursor: 'cur_next_1' },
      });

      const listRes = await toolsService.executeTool(
        'list_pages',
        { spaceId: SPACE_ID, limit: 10 },
        buildAuthContext(),
      );
      expect(listRes.isError).toBeUndefined();
      expect((listRes.content[0] as any).text).toContain('Recent Doc');
      expect((listRes.content[0] as any).text).toContain('cur_next_1');

      pageRepo.findById.mockResolvedValueOnce({
        id: PARENT_PAGE_ID,
        title: 'Parent Doc',
        spaceId: SPACE_ID,
        workspaceId: WORKSPACE_ID,
        deletedAt: null,
      });
      pageService.getSidebarPages.mockResolvedValueOnce({
        items: [
          {
            id: PAGE_ID,
            slugId: 'childSlug1',
            title: 'Child 1',
            hasChildren: true,
            updatedAt: new Date('2026-06-02T02:00:00.000Z'),
          },
        ],
        meta: { hasNextPage: false, nextCursor: null },
      });

      const childRes = await toolsService.executeTool(
        'list_child_pages',
        { parentPageId: PARENT_PAGE_ID },
        buildAuthContext(),
      );
      expect(childRes.isError).toBeUndefined();
      expect((childRes.content[0] as any).text).toContain('Child 1');
      expect(pageService.getSidebarPages).toHaveBeenCalledWith(
        SPACE_ID,
        expect.objectContaining({ limit: 50 }),
        PARENT_PAGE_ID,
        USER_ID,
        true,
      );
    });

    it('7. duplicate_page & 8. copy_page_to_space: checks space Edit permissions on source and target spaces', async () => {
      pageRepo.findById.mockResolvedValue({
        id: PAGE_ID,
        slugId: 'origSlug00',
        title: 'Template Doc',
        spaceId: SPACE_ID,
        workspaceId: WORKSPACE_ID,
        deletedAt: null,
      });
      pageService.duplicatePage.mockResolvedValueOnce({
        id: '01950000-0000-7000-8000-000000000090',
        slugId: 'copySlug00',
        title: 'Copy of Template Doc',
        spaceId: SPACE_ID,
        space: { slug: 'engineering' },
        childPageIds: ['c1', 'c2'],
      });

      const dupRes = await toolsService.executeTool(
        'duplicate_page',
        { pageId: PAGE_ID },
        buildAuthContext(),
      );
      expect(dupRes.isError).toBeUndefined();
      expect((dupRes.content[0] as any).text).toContain('Copy of Template Doc');
      expect((dupRes.content[0] as any).text).toContain('2');

      // copy_page_to_space denied when user is only READER in targetSpaceId
      spaceService.getSpaceInfo.mockResolvedValueOnce({
        id: TARGET_SPACE_ID,
        name: 'Product',
        slug: 'product',
        workspaceId: WORKSPACE_ID,
        deletedAt: null,
      });
      spaceMemberRepo.getUserSpaceRoles.mockImplementation(
        async (_uid: string, sid: string) =>
          sid === TARGET_SPACE_ID
            ? [{ userId: USER_ID, role: SpaceRole.READER }]
            : [{ userId: USER_ID, role: SpaceRole.WRITER }],
      );

      const copyDenied = await toolsService.executeTool(
        'copy_page_to_space',
        { pageId: PAGE_ID, targetSpaceId: TARGET_SPACE_ID },
        buildAuthContext(),
      );
      expect(copyDenied.isError).toBe(true);
      expect(pageService.duplicatePage).toHaveBeenCalledTimes(1);

      // Allowed when writer in both spaces
      spaceService.getSpaceInfo.mockResolvedValueOnce({
        id: TARGET_SPACE_ID,
        name: 'Product',
        slug: 'product',
        workspaceId: WORKSPACE_ID,
        deletedAt: null,
      });
      spaceMemberRepo.getUserSpaceRoles.mockResolvedValue([
        { userId: USER_ID, role: SpaceRole.WRITER },
      ]);
      pageService.duplicatePage.mockResolvedValueOnce({
        id: '01950000-0000-7000-8000-000000000091',
        slugId: 'copySlug01',
        title: 'Template Doc',
        spaceId: TARGET_SPACE_ID,
        space: { slug: 'product' },
        childPageIds: [],
      });

      const copyOk = await toolsService.executeTool(
        'copy_page_to_space',
        { pageId: PAGE_ID, targetSpaceId: TARGET_SPACE_ID },
        buildAuthContext(),
      );
      expect(copyOk.isError).toBeUndefined();
      expect((copyOk.content[0] as any).text).toContain(TARGET_SPACE_ID);
    });

    it('9. move_page & 10. move_page_to_space: computes fractional positions and validates cross-space moves', async () => {
      pageRepo.findById.mockImplementation(async (id: string) => {
        if (id === PAGE_ID) {
          return {
            id: PAGE_ID,
            title: 'Movable Page',
            spaceId: SPACE_ID,
            parentPageId: PARENT_PAGE_ID,
            position: 'a2',
            workspaceId: WORKSPACE_ID,
            deletedAt: null,
          };
        }
        if (id === SIBLING_PAGE_ID) {
          return {
            id: SIBLING_PAGE_ID,
            title: 'Sibling Page',
            spaceId: SPACE_ID,
            parentPageId: null,
            position: 'a0',
            workspaceId: WORKSPACE_ID,
            deletedAt: null,
          };
        }
        return undefined;
      });
      dbExecuteRows = [{ position: 'a4' }];

      const moveRes = await toolsService.executeTool(
        'move_page',
        {
          pageId: PAGE_ID,
          parentPageId: null,
          afterPageId: SIBLING_PAGE_ID,
        },
        buildAuthContext(),
      );

      expect(moveRes.isError).toBeUndefined();
      expect(pageService.movePage).toHaveBeenCalledWith(
        expect.objectContaining({
          pageId: PAGE_ID,
          parentPageId: null,
          position: expect.any(String),
        }),
        expect.objectContaining({ id: PAGE_ID }),
      );

      // move_page with position: 'first' and self-parent guard
      const firstPosRes = await toolsService.executeTool(
        'move_page',
        { pageId: PAGE_ID, position: 'first' },
        buildAuthContext(),
      );
      expect(firstPosRes.isError).toBeUndefined();

      const selfParentRes = await toolsService.executeTool(
        'move_page',
        { pageId: PAGE_ID, parentPageId: PAGE_ID },
        buildAuthContext(),
      );
      expect(selfParentRes.isError).toBe(true);
      expect((selfParentRes.content[0] as any).text).toContain(
        'cannot be its own parent',
      );

      // move_page_to_space rejects moving to the same space
      const sameSpaceRes = await toolsService.executeTool(
        'move_page_to_space',
        { pageId: PAGE_ID, targetSpaceId: SPACE_ID },
        buildAuthContext(),
      );
      expect(sameSpaceRes.isError).toBe(true);
      expect((sameSpaceRes.content[0] as any).text).toContain(
        'already in this space',
      );

      // move_page_to_space succeeds to TARGET_SPACE_ID
      spaceService.getSpaceInfo.mockResolvedValueOnce({
        id: TARGET_SPACE_ID,
        name: 'Product',
        slug: 'product',
        workspaceId: WORKSPACE_ID,
        deletedAt: null,
      });
      pageService.movePageToSpace.mockResolvedValueOnce({
        childPageIds: ['sub1'],
      });

      const moveToSpaceOk = await toolsService.executeTool(
        'move_page_to_space',
        { pageId: PAGE_ID, targetSpaceId: TARGET_SPACE_ID },
        buildAuthContext(),
      );
      expect(moveToSpaceOk.isError).toBeUndefined();
      expect((moveToSpaceOk.content[0] as any).text).toContain('1');
    });
  });

  describe('Spaces tools (11-14)', () => {
    it('11. get_space & 12. list_spaces: resolves highest space roles and filters deleted spaces', async () => {
      spaceMemberRepo.getUserSpaceRoles.mockResolvedValue([
        { userId: USER_ID, role: SpaceRole.READER },
        { userId: USER_ID, role: SpaceRole.ADMIN },
      ]);

      const getSpaceRes = await toolsService.executeTool(
        'get_space',
        { spaceId: 'engineering' },
        buildAuthContext(),
      );
      expect(getSpaceRes.isError).toBeUndefined();
      expect((getSpaceRes.content[0] as any).text).toContain('admin');
      expect((getSpaceRes.content[0] as any).text).toContain(
        `${BASE_URL}/s/engineering`,
      );

      spaceMemberService.getUserSpaces.mockResolvedValueOnce({
        items: [
          {
            id: SPACE_ID,
            name: 'Engineering',
            slug: 'engineering',
            description: 'Tech docs',
            memberCount: 5,
            deletedAt: null,
          },
          {
            id: TARGET_SPACE_ID,
            name: 'Deleted Space',
            slug: 'deleted',
            deletedAt: new Date(),
          },
        ],
        meta: { hasNextPage: false, nextCursor: null },
      });
      spaceMemberRepo.getUserRolesForSpaces.mockResolvedValueOnce([
        { spaceId: SPACE_ID, role: SpaceRole.WRITER },
      ]);

      const listSpacesRes = await toolsService.executeTool(
        'list_spaces',
        {},
        buildAuthContext(),
      );
      expect(listSpacesRes.isError).toBeUndefined();
      const text = (listSpacesRes.content[0] as any).text;
      expect(text).toContain('Engineering');
      expect(text).toContain('writer');
      expect(text).not.toContain('Deleted Space');
    });

    it('13. create_space & 14. update_space: enforces workspace/space admin CASL and auto-generates unique slugs', async () => {
      // Member cannot create space
      const memberCtx = buildAuthContext({
        user: {
          ...buildAuthContext().user,
          role: UserRole.MEMBER,
        } as any,
      });
      const memberDenied = await toolsService.executeTool(
        'create_space',
        { name: 'Member Space' },
        memberCtx,
      );
      expect(memberDenied.isError).toBe(true);
      expect(spaceService.createSpace).not.toHaveBeenCalled();

      // Admin creates space with slug collision fallback
      spaceRepo.slugExists.mockResolvedValueOnce(true);
      spaceService.createSpace.mockImplementationOnce(
        async (_u: any, _wid: string, dto: any) => ({
          id: TARGET_SPACE_ID,
          name: dto.name,
          slug: dto.slug,
          description: dto.description ?? '',
        }),
      );

      const createOk = await toolsService.executeTool(
        'create_space',
        { name: 'Platform Team', description: 'Infra' },
        buildAuthContext(),
      );
      expect(createOk.isError).toBeUndefined();
      expect(spaceService.createSpace).toHaveBeenCalledWith(
        expect.anything(),
        WORKSPACE_ID,
        expect.objectContaining({
          name: 'Platform Team',
          slug: expect.stringMatching(/^platform-team-\d{4}$/),
        }),
      );

      // Writer cannot update space settings (requires SpaceRole.ADMIN)
      const writerDenied = await toolsService.executeTool(
        'update_space',
        { spaceId: SPACE_ID, description: 'New desc' },
        buildAuthContext(),
      );
      expect(writerDenied.isError).toBe(true);

      // Space admin updates space
      spaceMemberRepo.getUserSpaceRoles.mockResolvedValueOnce([
        { userId: USER_ID, role: SpaceRole.ADMIN },
      ]);
      spaceService.updateSpace.mockResolvedValueOnce({
        id: SPACE_ID,
        name: 'Engineering Updated',
        slug: 'engineering',
        description: 'Updated desc',
        updatedAt: new Date('2026-06-03T00:00:00.000Z'),
      });
      const updateOk = await toolsService.executeTool(
        'update_space',
        {
          spaceId: SPACE_ID,
          name: 'Engineering Updated',
          description: 'Updated desc',
        },
        buildAuthContext(),
      );
      expect(updateOk.isError).toBeUndefined();
      expect((updateOk.content[0] as any).text).toContain(
        'Engineering Updated',
      );
    });
  });

  describe('Comments tools (15-17)', () => {
    beforeEach(() => {
      pageRepo.findById.mockResolvedValue({
        id: PAGE_ID,
        title: 'Design Doc',
        spaceId: SPACE_ID,
        workspaceId: WORKSPACE_ID,
        deletedAt: null,
      });
    });

    it('15. get_comments: renders ProseMirror comment content to Markdown', async () => {
      commentService.findByPageId.mockResolvedValueOnce({
        items: [
          {
            id: COMMENT_ID,
            pageId: PAGE_ID,
            parentCommentId: null,
            selection: 'quoted text',
            resolvedAt: null,
            creator: { id: USER_ID, name: 'Ada Lovelace' },
            content: htmlToJson('<p>Looks <em>great</em> to me!</p>'),
            createdAt: new Date('2026-06-03T01:00:00.000Z'),
            deletedAt: null,
          },
        ],
        meta: { hasNextPage: false, nextCursor: null },
      });

      const res = await toolsService.executeTool(
        'get_comments',
        { pageId: PAGE_ID },
        buildAuthContext({ scopes: ['read'] }),
      );
      expect(res.isError).toBeUndefined();
      const text = (res.content[0] as any).text;
      expect(text).toContain('Ada Lovelace');
      expect(text).toContain('quoted text');
      expect(text).toContain('Looks _great_ to me!');
    });

    it('16. create_comment & 17. update_comment: converts Markdown input to ProseMirror JSON string', async () => {
      commentService.create.mockImplementationOnce(
        async (_opts: any, dto: any) => ({
          id: COMMENT_ID,
          pageId: PAGE_ID,
          parentCommentId: null,
          content: JSON.parse(dto.content),
          createdAt: new Date('2026-06-03T02:00:00.000Z'),
        }),
      );

      const createRes = await toolsService.executeTool(
        'create_comment',
        {
          pageId: PAGE_ID,
          content: 'Please check **section 2**.',
          selection: 'section 2',
        },
        buildAuthContext(),
      );

      expect(createRes.isError).toBeUndefined();
      expect(pageAccessService.validateCanComment).toHaveBeenCalledWith(
        expect.objectContaining({ id: PAGE_ID }),
        expect.objectContaining({ id: USER_ID }),
        WORKSPACE_ID,
      );
      const passedJson = JSON.parse(
        commentService.create.mock.calls[0][1].content,
      );
      expect(passedJson.type).toBe('doc');
      expect((createRes.content[0] as any).text).toContain(
        'Please check **section 2**.',
      );

      // update_comment
      commentRepo.findById.mockResolvedValueOnce({
        id: COMMENT_ID,
        pageId: PAGE_ID,
        creatorId: USER_ID,
        workspaceId: WORKSPACE_ID,
        spaceId: SPACE_ID,
        deletedAt: null,
      });
      commentService.update.mockImplementationOnce(
        async (_comment: any, dto: any) => ({
          id: COMMENT_ID,
          pageId: PAGE_ID,
          content: JSON.parse(dto.content),
          editedAt: new Date('2026-06-03T03:00:00.000Z'),
        }),
      );

      const updateRes = await toolsService.executeTool(
        'update_comment',
        { commentId: COMMENT_ID, content: 'Updated **comment** body.' },
        buildAuthContext(),
      );
      expect(updateRes.isError).toBeUndefined();
      expect((updateRes.content[0] as any).text).toContain(
        'Updated **comment** body.',
      );

      // Non-author ForbiddenException mapped to isError: true
      commentRepo.findById.mockResolvedValueOnce({
        id: COMMENT_ID,
        pageId: PAGE_ID,
        creatorId: '01950000-0000-7000-8000-000000000999',
        workspaceId: WORKSPACE_ID,
        spaceId: SPACE_ID,
        deletedAt: null,
      });
      commentService.update.mockRejectedValueOnce(
        new ForbiddenException('You can only edit your own comments'),
      );
      const nonAuthorRes = await toolsService.executeTool(
        'update_comment',
        { commentId: COMMENT_ID, content: 'Hijack attempt' },
        buildAuthContext(),
      );
      expect(nonAuthorRes.isError).toBe(true);
      expect((nonAuthorRes.content[0] as any).text).toContain(
        'You can only edit your own comments',
      );
    });
  });

  describe('Attachments, Workspace Members, and Current User tools (18-20)', () => {
    it('18. search_attachments: filters candidates by both accessible spaces AND pagePermissionRepo.filterAccessiblePageIds', async () => {
      dbExecuteRows = [
        {
          id: ATTACHMENT_OK_ID,
          fileName: 'architecture spec.pdf',
          mimeType: 'application/pdf',
          fileSize: 20480,
          pageId: PAGE_ID,
          spaceId: SPACE_ID,
          pageTitle: 'Public Page',
          spaceName: 'Engineering',
          updatedAt: new Date('2026-06-04T00:00:00.000Z'),
        },
        {
          id: ATTACHMENT_RESTRICTED_ID,
          fileName: 'secret salary spec.pdf',
          mimeType: 'application/pdf',
          fileSize: 10240,
          pageId: RESTRICTED_PAGE_ID,
          spaceId: SPACE_ID,
          pageTitle: 'Restricted HR Page',
          spaceName: 'Engineering',
          updatedAt: new Date('2026-06-04T00:00:00.000Z'),
        },
      ];
      pagePermissionRepo.filterAccessiblePageIds.mockResolvedValueOnce([
        PAGE_ID,
      ]);

      const res = await toolsService.executeTool(
        'search_attachments',
        { query: 'spec', limit: 20 },
        buildAuthContext({ scopes: ['read'] }),
      );

      expect(res.isError).toBeUndefined();
      expect(pagePermissionRepo.filterAccessiblePageIds).toHaveBeenCalledWith({
        pageIds: [PAGE_ID, RESTRICTED_PAGE_ID],
        userId: USER_ID,
        spaceId: undefined,
      });
      const text = (res.content[0] as any).text;
      expect(text).toContain('architecture spec.pdf');
      expect(text).toContain(
        `${BASE_URL}/api/files/${ATTACHMENT_OK_ID}/architecture%20spec.pdf`,
      );
      expect(text).not.toContain('secret salary spec.pdf');
      expect(text).not.toContain('Restricted HR Page');
    });

    it('18b. search_attachments: returns empty result immediately when user belongs to zero spaces', async () => {
      spaceMemberRepo.getUserSpaceIds.mockResolvedValueOnce([]);

      const res = await toolsService.executeTool(
        'search_attachments',
        { query: 'spec' },
        buildAuthContext(),
      );

      expect(res.isError).toBeUndefined();
      expect((res.content[0] as any).text).toContain(
        'No attachments found matching "spec".',
      );
      expect(dbMock.selectFrom).not.toHaveBeenCalled();
    });

    it('19. list_workspace_members: lists sanitized member details without leaking sensitive fields', async () => {
      workspaceService.getWorkspaceUsers.mockResolvedValueOnce({
        items: [
          {
            id: USER_ID,
            name: 'Ada Lovelace',
            email: 'ada@example.com',
            role: UserRole.ADMIN,
            deactivatedAt: null,
            deletedAt: null,
            password: '$2b$12$supersecretpasswordhash',
          },
          {
            id: '01950000-0000-7000-8000-000000000050',
            name: 'Grace Hopper',
            email: 'grace@example.com',
            role: UserRole.MEMBER,
            deactivatedAt: new Date('2026-05-01T00:00:00.000Z'),
            deletedAt: null,
            password: '$2b$12$anothersecretpasswordhash',
          },
        ],
        meta: { hasNextPage: false, nextCursor: null },
      });

      const res = await toolsService.executeTool(
        'list_workspace_members',
        { limit: 25 },
        buildAuthContext(),
      );

      expect(res.isError).toBeUndefined();
      const text = (res.content[0] as any).text;
      expect(text).toContain('Ada Lovelace');
      expect(text).toContain('active');
      expect(text).toContain('Grace Hopper');
      expect(text).toContain('deactivated');
      expect(text).not.toContain('supersecretpasswordhash');
      expect(text).not.toContain('anothersecretpasswordhash');
    });

    it('20. get_current_user: returns authenticated user, workspace URL, auth type, and scopes', async () => {
      const res = await toolsService.executeTool(
        'get_current_user',
        {},
        buildAuthContext({
          authType: JwtType.API_KEY,
          scopes: ['read', 'write'],
        }),
      );

      expect(res.isError).toBeUndefined();
      const text = (res.content[0] as any).text;
      expect(text).toContain(USER_ID);
      expect(text).toContain('Ada Lovelace');
      expect(text).toContain('ada@example.com');
      expect(text).toContain('Asia/Tokyo');
      expect(text).toContain('Acme Engineering');
      expect(text).toContain(BASE_URL);
      expect(text).toContain('api_key');
      expect(text).toContain('read, write');
    });
  });
});
