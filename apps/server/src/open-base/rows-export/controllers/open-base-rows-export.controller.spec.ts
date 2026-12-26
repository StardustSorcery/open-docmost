import 'reflect-metadata';
import {
  BadRequestException,
  ExecutionContext,
  ForbiddenException,
  Global,
  HttpStatus,
  Module,
  UnauthorizedException,
  ValidationPipe,
} from '@nestjs/common';
import { HTTP_CODE_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { Test } from '@nestjs/testing';
import { KYSELY_MODULE_CONNECTION_TOKEN } from 'nestjs-kysely';
import type { FastifyReply } from 'fastify';
import type { Page, User, Workspace } from '@docmost/db/types/entity.types';
import { OAUTH_SCOPE_KEY } from '../../../common/decorators/oauth-scope.decorator';
import { SKIP_TRANSFORM_KEY } from '../../../common/decorators/skip-transform.decorator';
import { AuditEvent, AuditResource } from '../../../common/events/audit-events';
import {
  AUDIT_SERVICE,
  type IAuditService,
} from '../../../integrations/audit/audit.service';
import { EnvironmentService } from '../../../integrations/environment/environment.service';
import {
  OPEN_BASE_ACCESS_SERVICE,
  OPEN_BASE_CELL_COERCER,
  OPEN_BASE_FORMULA_ENGINE,
  OPEN_BASE_REALTIME_PUBLISHER,
} from '../../open-base.interfaces';
import {
  CreateBaseRowDto,
  DeleteBaseRowsDto,
  EnsureBaseRowPageDto,
  ExportBaseCsvDto,
  GetBaseRowByBodyPageDto,
  GetBaseRowPageContentDto,
  MoveBaseRowDto,
  QueryBaseRowsDto,
  UpdateBaseRowCellsDto,
} from '../dto/open-base-rows-export.dto';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { PagePermissionRepo } from '@docmost/db/repos/page/page-permission.repo';
import { PageRepo } from '@docmost/db/repos/page/page.repo';
import { PageAccessService } from '../../../core/page/page-access/page-access.service';
import { PageModule } from '../../../core/page/page.module';
import { PageService } from '../../../core/page/services/page.service';
import { OpenBaseRowsExportModule } from '../open-base-rows-export.module';
import { OpenBaseExportService } from '../services/open-base-export.service';
import { OpenBaseRowsService } from '../services/open-base-rows.service';
import { OpenBaseExportController } from './open-base-export.controller';
import {
  OpenBaseRowsController,
  OpenBaseRowsReadAuthGuard,
} from './open-base-rows.controller';

const WORKSPACE_ID = '01950000-0000-7000-8000-000000000001';
const BASE_PAGE_ID = '01950000-0000-7000-8000-000000000010';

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

describe('OpenBaseRowsController, OpenBaseExportController, Guard & DTOs', () => {
  let rowsService: jest.Mocked<OpenBaseRowsService>;
  let exportService: jest.Mocked<OpenBaseExportService>;
  let auditService: jest.Mocked<IAuditService>;
  let rowsController: OpenBaseRowsController;
  let exportController: OpenBaseExportController;

  beforeEach(() => {
    rowsService = {
      queryRows: jest.fn(),
      createRow: jest.fn(),
      updateCells: jest.fn(),
      moveRow: jest.fn(),
      deleteRows: jest.fn(),
      ensureRowPage: jest.fn(),
      getRowPageContent: jest.fn(),
      findRowByBodyPage: jest.fn(),
      queryAllMatchingRowsForExport: jest.fn(),
    } as unknown as jest.Mocked<OpenBaseRowsService>;

    exportService = {
      exportCsv: jest.fn(),
    } as unknown as jest.Mocked<OpenBaseExportService>;

    auditService = {
      log: jest.fn(),
      logWithContext: jest.fn(),
      logBatchWithContext: jest.fn(),
      setActorId: jest.fn(),
      setActorType: jest.fn(),
      updateRetention: jest.fn(),
    };

    rowsController = new OpenBaseRowsController(rowsService);
    exportController = new OpenBaseExportController(
      exportService,
      auditService,
    );
  });

  describe('Route metadata & decorators', () => {
    it('configures exact /api/bases/rows/* and /api/bases/export-csv paths, HTTP 200 status codes, OAuth scopes, and @SkipTransform()', () => {
      expect(Reflect.getMetadata(PATH_METADATA, OpenBaseRowsController)).toBe(
        'bases/rows',
      );
      expect(Reflect.getMetadata(PATH_METADATA, OpenBaseExportController)).toBe(
        'bases',
      );

      const methods: Array<{
        fn: (...args: any[]) => any;
        path: string;
        scope: 'read' | 'write';
        skipTransform?: boolean;
      }> = [
        { fn: rowsController.queryRows, path: 'query', scope: 'read' },
        { fn: rowsController.createRow, path: 'create', scope: 'write' },
        {
          fn: rowsController.updateCells,
          path: 'update-cells',
          scope: 'write',
        },
        { fn: rowsController.moveRow, path: 'move', scope: 'write' },
        { fn: rowsController.deleteRows, path: 'delete', scope: 'write' },
        {
          fn: (rowsController as any).ensureRowPage,
          path: 'ensure-page',
          scope: 'write',
        },
        {
          fn: (rowsController as any).getRowPageContent,
          path: 'page-content',
          scope: 'read',
        },
        {
          fn: (rowsController as any).findRowByBodyPage,
          path: 'by-body-page',
          scope: 'read',
        },
        {
          fn: exportController.exportCsv,
          path: 'export-csv',
          scope: 'read',
          skipTransform: true,
        },
      ];

      for (const m of methods) {
        expect(Reflect.getMetadata(PATH_METADATA, m.fn)).toBe(m.path);
        expect(Reflect.getMetadata(HTTP_CODE_METADATA, m.fn)).toBe(
          HttpStatus.OK,
        );
        expect(Reflect.getMetadata(OAUTH_SCOPE_KEY, m.fn)).toBe(m.scope);
        expect(Boolean(Reflect.getMetadata(SKIP_TRANSFORM_KEY, m.fn))).toBe(
          Boolean(m.skipTransform),
        );
      }
    });
  });

  describe('OpenBaseRowsController delegation', () => {
    it('delegates queryRows (both authenticated and anonymous share access) and write mutations to OpenBaseRowsService', async () => {
      const ws = makeWorkspace();
      const user = makeUser();

      rowsService.queryRows.mockResolvedValueOnce({
        rows: [],
        totalCount: 0,
        limit: 100,
        offset: 0,
        hasMore: false,
        nextOffset: null,
      });
      await rowsController.queryRows(
        { pageId: BASE_PAGE_ID, shareId: 'sh-1' },
        ws,
        null,
      );
      expect(rowsService.queryRows).toHaveBeenCalledWith(
        { pageId: BASE_PAGE_ID, shareId: 'sh-1' },
        ws,
        null,
      );

      rowsService.createRow.mockResolvedValueOnce({ row: { id: 'r1' } as any });
      await rowsController.createRow(
        { pageId: BASE_PAGE_ID, cells: { prp1: 'hi' } },
        ws,
        user,
      );
      expect(rowsService.createRow).toHaveBeenCalledWith(
        { pageId: BASE_PAGE_ID, cells: { prp1: 'hi' } },
        ws,
        user,
      );

      rowsService.updateCells.mockResolvedValueOnce({
        row: { id: 'r1' } as any,
      });
      await rowsController.updateCells(
        { pageId: BASE_PAGE_ID, rowId: 'r1', cells: { prp1: null } },
        ws,
        user,
      );
      expect(rowsService.updateCells).toHaveBeenCalledWith(
        { pageId: BASE_PAGE_ID, rowId: 'r1', cells: { prp1: null } },
        ws,
        user,
      );

      rowsService.moveRow.mockResolvedValueOnce({ row: { id: 'r1' } as any });
      await rowsController.moveRow(
        { pageId: BASE_PAGE_ID, rowId: 'r1', afterRowId: 'r0' },
        ws,
        user,
      );
      expect(rowsService.moveRow).toHaveBeenCalledWith(
        { pageId: BASE_PAGE_ID, rowId: 'r1', afterRowId: 'r0' },
        ws,
        user,
      );

      rowsService.deleteRows.mockResolvedValueOnce({
        deletedRowIds: ['r1'],
        deletedCount: 1,
      });
      await rowsController.deleteRows(
        { pageId: BASE_PAGE_ID, rowIds: ['r1'] },
        ws,
        user,
      );
      expect(rowsService.deleteRows).toHaveBeenCalledWith(
        { pageId: BASE_PAGE_ID, rowIds: ['r1'] },
        ws,
        user,
      );

      (rowsService as any).ensureRowPage.mockResolvedValueOnce({
        page: { id: 'body-1' },
        row: { id: 'r1' },
        created: true,
      });
      await (rowsController as any).ensureRowPage(
        { pageId: BASE_PAGE_ID, rowId: 'r1' },
        ws,
        user,
      );
      expect((rowsService as any).ensureRowPage).toHaveBeenCalledWith(
        { pageId: BASE_PAGE_ID, rowId: 'r1' },
        ws,
        user,
      );

      (rowsService as any).getRowPageContent.mockResolvedValueOnce({
        page: null,
      });
      await (rowsController as any).getRowPageContent(
        { pageId: BASE_PAGE_ID, rowId: 'r1', shareId: 'sh-1' },
        ws,
        null,
      );
      expect((rowsService as any).getRowPageContent).toHaveBeenCalledWith(
        { pageId: BASE_PAGE_ID, rowId: 'r1', shareId: 'sh-1' },
        ws,
        null,
      );

      (rowsService as any).findRowByBodyPage.mockResolvedValueOnce({
        found: false,
      });
      await (rowsController as any).findRowByBodyPage(
        { bodyPageId: 'body-1', spaceSlug: 'docs-pub' },
        ws,
        null,
      );
      expect((rowsService as any).findRowByBodyPage).toHaveBeenCalledWith(
        { bodyPageId: 'body-1', spaceSlug: 'docs-pub' },
        ws,
        null,
      );
    });
  });

  describe('OpenBaseExportController headers & audit logging', () => {
    it('sets Content-Type, sanitized Content-Disposition header, sends CSV, and logs AuditEvent.PAGE_EXPORTED for authenticated users', async () => {
      const page = {
        id: BASE_PAGE_ID,
        title: '../Project Roadmap 2026',
        spaceId: 'space-1',
      } as unknown as Page;

      exportService.exportCsv.mockResolvedValueOnce({
        page,
        fileName: 'Project Roadmap 2026.csv',
        csv: 'Title\r\nRow 1',
      });

      const headersSpy = jest.fn();
      const sendSpy = jest.fn();
      const reply = {
        headers: headersSpy,
        send: sendSpy,
      } as unknown as FastifyReply;

      await exportController.exportCsv(
        { pageId: BASE_PAGE_ID },
        makeWorkspace(),
        makeUser(),
        reply,
      );

      expect(headersSpy).toHaveBeenCalledWith({
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition':
          'attachment; filename="..Project%20Roadmap%202026.csv"',
      });
      expect(sendSpy).toHaveBeenCalledWith('Title\r\nRow 1');
      expect(auditService.log).toHaveBeenCalledWith(
        expect.objectContaining({
          event: AuditEvent.PAGE_EXPORTED,
          resourceType: AuditResource.PAGE,
          resourceId: BASE_PAGE_ID,
          spaceId: 'space-1',
        }),
      );
    });

    it('falls back to untitled-base.csv and omits audit log when exported anonymously via public share', async () => {
      const page = {
        id: BASE_PAGE_ID,
        title: null,
        spaceId: 'space-1',
      } as unknown as Page;

      exportService.exportCsv.mockResolvedValueOnce({
        page,
        fileName: 'untitled-base.csv',
        csv: 'Title',
      });

      const headersSpy = jest.fn();
      const sendSpy = jest.fn();
      const reply = {
        headers: headersSpy,
        send: sendSpy,
      } as unknown as FastifyReply;

      await exportController.exportCsv(
        { pageId: BASE_PAGE_ID, shareId: 'public-share-key' },
        makeWorkspace(),
        null,
        reply,
      );

      expect(headersSpy).toHaveBeenCalledWith({
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': 'attachment; filename="untitled-base.csv"',
      });
      expect(auditService.log).not.toHaveBeenCalled();
    });
  });

  describe('OpenBaseRowsReadAuthGuard', () => {
    function createGuard(oauthScope: 'read' | 'write' = 'read') {
      const reflector = {
        getAllAndOverride: jest.fn((key: string) =>
          key === OAUTH_SCOPE_KEY ? oauthScope : undefined,
        ),
      } as any;
      const envService = {
        isCloud: jest.fn().mockReturnValue(false),
      } as any;
      return new OpenBaseRowsReadAuthGuard(reflector, envService);
    }

    function makeHttpContext(req: Record<string, any>): ExecutionContext {
      return {
        getHandler: () => () => undefined,
        getClass: () => class TestCtrl {},
        switchToHttp: () => ({
          getRequest: () => req,
          getResponse: () => ({}),
        }),
      } as unknown as ExecutionContext;
    }

    it('allows unauthenticated requests carrying shareId or spaceSlug without throwing', async () => {
      const guard = createGuard();
      const req: any = {
        headers: {},
        cookies: {},
        body: { pageId: BASE_PAGE_ID, shareId: 'share-1' },
      };
      const ctx = makeHttpContext(req);

      await expect(guard.canActivate(ctx)).resolves.toBe(true);
      expect(req.user).toBeNull();
    });

    it('rejects unauthenticated requests without shareId or spaceSlug with UnauthorizedException', async () => {
      const guard = createGuard();
      const req: any = {
        headers: {},
        cookies: {},
        body: { pageId: BASE_PAGE_ID },
      };
      const ctx = makeHttpContext(req);

      await expect(guard.canActivate(ctx)).rejects.toThrow(
        UnauthorizedException,
      );
    });

    it('enforces OAuth scope checks via handleRequest and falls back to public context on stale cookie when shareId is present', () => {
      const guard = createGuard('read');
      const publicCtx = makeHttpContext({
        headers: {},
        cookies: { authToken: 'expired-jwt' },
        body: { pageId: BASE_PAGE_ID, spaceSlug: 'docs-public' },
      });

      // Expired cookie on public space falls back to null user instead of 401
      expect(
        guard.handleRequest(
          new UnauthorizedException('jwt expired'),
          null,
          null,
          publicCtx,
        ),
      ).toBeNull();

      // Valid OAuth user lacking 'read'/'write' scope throws ForbiddenException
      expect(() =>
        guard.handleRequest(
          null,
          {
            user: { id: 'u1' },
            workspace: { id: 'w1' },
            oauth: { scopes: ['other'] },
          },
          null,
          publicCtx,
        ),
      ).toThrow(ForbiddenException);
    });
  });

  describe('DTO whitelist & validation under global ValidationPipe', () => {
    const pipe = new ValidationPipe({
      whitelist: true,
      stopAtFirstError: true,
      transform: true,
    });

    it('preserves all whitelisted fields on QueryBaseRowsDto, CreateBaseRowDto, UpdateBaseRowCellsDto, MoveBaseRowDto, DeleteBaseRowsDto, and ExportBaseCsvDto', async () => {
      const queryDto = await pipe.transform(
        {
          pageId: BASE_PAGE_ID,
          viewId: 'v1',
          shareId: 'sh1',
          spaceSlug: 'pub',
          filterConjunction: 'or',
          filters: [
            {
              id: 'f1',
              propertyId: 'prp_score',
              operator: 'gte',
              value: 42,
            },
          ],
          sorts: [{ propertyId: 'prp_score', direction: 'desc' }],
          groupByPropertyId: 'prp_status',
          search: 'alpha',
          limit: 25,
          offset: 5,
          rowId: 'row-1',
          unexpectedField: 'stripped',
        },
        { type: 'body', metatype: QueryBaseRowsDto },
      );

      expect(queryDto.filters).toEqual([
        { id: 'f1', propertyId: 'prp_score', operator: 'gte', value: 42 },
      ]);
      expect(queryDto.sorts).toEqual([
        { propertyId: 'prp_score', direction: 'desc' },
      ]);
      expect((queryDto as any).unexpectedField).toBeUndefined();

      const createDto = await pipe.transform(
        {
          pageId: BASE_PAGE_ID,
          cells: { prp_title: 'Hello', prp_old: null },
          afterRowId: 'row-1',
        },
        { type: 'body', metatype: CreateBaseRowDto },
      );
      expect(createDto.cells).toEqual({ prp_title: 'Hello', prp_old: null });

      const updateDto = await pipe.transform(
        {
          pageId: BASE_PAGE_ID,
          rowId: 'row-1',
          cells: { prp_score: 99 },
        },
        { type: 'body', metatype: UpdateBaseRowCellsDto },
      );
      expect(updateDto.cells).toEqual({ prp_score: 99 });

      const moveDto = await pipe.transform(
        {
          pageId: BASE_PAGE_ID,
          rowId: 'row-1',
          beforeRowId: 'row-0',
          groupPatch: { prp_status: 'opt_done' },
        },
        { type: 'body', metatype: MoveBaseRowDto },
      );
      expect(moveDto.groupPatch).toEqual({ prp_status: 'opt_done' });

      const deleteDto = await pipe.transform(
        {
          pageId: BASE_PAGE_ID,
          rowIds: ['row-1', 'row-2'],
        },
        { type: 'body', metatype: DeleteBaseRowsDto },
      );
      expect(deleteDto.rowIds).toEqual(['row-1', 'row-2']);

      const exportDto = await pipe.transform(
        {
          pageId: BASE_PAGE_ID,
          visiblePropertyIds: ['prp_title', 'prp_score'],
          search: 'q2',
        },
        { type: 'body', metatype: ExportBaseCsvDto },
      );
      expect(exportDto.visiblePropertyIds).toEqual(['prp_title', 'prp_score']);

      const ensureDto = await pipe.transform(
        {
          pageId: BASE_PAGE_ID,
          rowId: 'row-1',
          extraField: 'stripped',
        },
        { type: 'body', metatype: EnsureBaseRowPageDto },
      );
      expect(ensureDto).toEqual({ pageId: BASE_PAGE_ID, rowId: 'row-1' });

      const contentDto = await pipe.transform(
        {
          pageId: BASE_PAGE_ID,
          rowId: 'row-1',
          shareId: 'sh-1',
          spaceSlug: 'pub',
          extraField: 'stripped',
        },
        { type: 'body', metatype: GetBaseRowPageContentDto },
      );
      expect(contentDto).toEqual({
        pageId: BASE_PAGE_ID,
        rowId: 'row-1',
        shareId: 'sh-1',
        spaceSlug: 'pub',
      });

      const byBodyDto = await pipe.transform(
        {
          bodyPageId: 'body-page-1',
          shareId: 'sh-1',
          spaceSlug: 'pub',
          extraField: 'stripped',
        },
        { type: 'body', metatype: GetBaseRowByBodyPageDto },
      );
      expect(byBodyDto).toEqual({
        bodyPageId: 'body-page-1',
        shareId: 'sh-1',
        spaceSlug: 'pub',
      });

      await expect(
        pipe.transform(
          { pageId: BASE_PAGE_ID, rowId: '' },
          { type: 'body', metatype: EnsureBaseRowPageDto },
        ),
      ).rejects.toThrow(BadRequestException);

      await expect(
        pipe.transform(
          { bodyPageId: '' },
          { type: 'body', metatype: GetBaseRowByBodyPageDto },
        ),
      ).rejects.toThrow(BadRequestException);
    });

    it('rejects invalid filter operators, invalid sort directions, missing pageId, and negative offset', async () => {
      await expect(
        pipe.transform(
          {
            pageId: '',
          },
          { type: 'body', metatype: QueryBaseRowsDto },
        ),
      ).rejects.toThrow(BadRequestException);

      await expect(
        pipe.transform(
          {
            pageId: BASE_PAGE_ID,
            filters: [{ id: 'f1', propertyId: 'prp1', operator: 'sql_inject' }],
          },
          { type: 'body', metatype: QueryBaseRowsDto },
        ),
      ).rejects.toThrow(BadRequestException);

      await expect(
        pipe.transform(
          {
            pageId: BASE_PAGE_ID,
            sorts: [{ propertyId: 'prp1', direction: 'sideways' }],
          },
          { type: 'body', metatype: QueryBaseRowsDto },
        ),
      ).rejects.toThrow(BadRequestException);

      await expect(
        pipe.transform(
          {
            pageId: BASE_PAGE_ID,
            offset: -1,
          },
          { type: 'body', metatype: QueryBaseRowsDto },
        ),
      ).rejects.toThrow(BadRequestException);
    });
  });

  describe('OpenBaseRowsExportModule NestJS DI wiring', () => {
    @Module({
      providers: [{ provide: PageService, useValue: { create: jest.fn() } }],
      exports: [PageService],
    })
    class MockPageModule {}

    @Global()
    @Module({
      providers: [
        { provide: KYSELY_MODULE_CONNECTION_TOKEN(), useValue: {} },
        { provide: OPEN_BASE_ACCESS_SERVICE, useValue: {} },
        { provide: OPEN_BASE_FORMULA_ENGINE, useValue: {} },
        { provide: OPEN_BASE_CELL_COERCER, useValue: {} },
        { provide: OPEN_BASE_REALTIME_PUBLISHER, useValue: {} },
        { provide: AUDIT_SERVICE, useValue: { log: jest.fn() } },
        { provide: PageRepo, useValue: { removePage: jest.fn() } },
        { provide: PagePermissionRepo, useValue: {} },
        { provide: PageAccessService, useValue: {} },
        { provide: EventEmitter2, useValue: { emit: jest.fn() } },
        {
          provide: EnvironmentService,
          useValue: { isCloud: () => false },
        },
      ],
      exports: [
        KYSELY_MODULE_CONNECTION_TOKEN(),
        OPEN_BASE_ACCESS_SERVICE,
        OPEN_BASE_FORMULA_ENGINE,
        OPEN_BASE_CELL_COERCER,
        OPEN_BASE_REALTIME_PUBLISHER,
        AUDIT_SERVICE,
        PageRepo,
        PagePermissionRepo,
        PageAccessService,
        EventEmitter2,
        EnvironmentService,
      ],
    })
    class MockGlobalDepsModule {}

    it('compiles cleanly in NestJS container resolving controllers and services via shared DI tokens and PageModule', async () => {
      const moduleRef = await Test.createTestingModule({
        imports: [MockGlobalDepsModule, OpenBaseRowsExportModule],
      })
        .overrideModule(PageModule)
        .useModule(MockPageModule)
        .compile();

      expect(moduleRef.get(OpenBaseRowsController)).toBeInstanceOf(
        OpenBaseRowsController,
      );
      expect(moduleRef.get(OpenBaseExportController)).toBeInstanceOf(
        OpenBaseExportController,
      );
      expect(moduleRef.get(OpenBaseRowsService)).toBeInstanceOf(
        OpenBaseRowsService,
      );
      expect(moduleRef.get(OpenBaseExportService)).toBeInstanceOf(
        OpenBaseExportService,
      );
    });
  });
});
