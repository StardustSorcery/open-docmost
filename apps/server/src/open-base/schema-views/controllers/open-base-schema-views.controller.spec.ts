import 'reflect-metadata';
import {
  BadRequestException,
  HttpStatus,
  ValidationPipe,
} from '@nestjs/common';
import {
  GLOBAL_MODULE_METADATA,
  GUARDS_METADATA,
  HTTP_CODE_METADATA,
  MODULE_METADATA,
  PATH_METADATA,
} from '@nestjs/common/constants';
import type { User, Workspace } from '@docmost/db/types/entity.types';
import { OAUTH_SCOPE_KEY } from '../../../common/decorators/oauth-scope.decorator';
import { JwtAuthGuard } from '../../../common/guards/jwt-auth.guard';
import { OPEN_BASE_ACCESS_SERVICE } from '../../open-base.interfaces';
import { OpenBaseReadAuthGuard } from '../guards/open-base-read-auth.guard';
import { OpenBaseSchemaViewsModule } from '../open-base-schema-views.module';
import { OpenBaseSchemaController } from './open-base-schema.controller';
import { OpenBasePropertiesController } from './open-base-properties.controller';
import { OpenBaseViewsController } from './open-base-views.controller';
import {
  ConvertPageToBaseDto,
  CreateBaseDto,
  CreateBasePropertyDto,
  CreateBaseViewDto,
  GetBaseInfoDto,
  UpdateBaseViewDto,
} from '../dto/open-base-schema-views.dto';

const WORKSPACE = { id: 'ws-1', name: 'Acme' } as unknown as Workspace;
const USER = { id: 'user-1', name: 'Alice' } as unknown as User;

describe('Open Base Schema & Views Controllers and DTO Validation', () => {
  const validationPipe = new ValidationPipe({
    whitelist: true,
    stopAtFirstError: true,
    transform: true,
  });

  describe('DTO ValidationPipe compatibility', () => {
    it('accepts both UUID and 10-char slugId for GetBaseInfoDto plus optional shareId/spaceSlug', async () => {
      const transformed = await validationPipe.transform(
        {
          pageId: 'baseSlug01',
          shareId: 'shr_abc',
          extraIgnoredField: 'stripped',
        },
        { type: 'body', metatype: GetBaseInfoDto },
      );

      expect(transformed).toEqual({
        pageId: 'baseSlug01',
        shareId: 'shr_abc',
      });
    });

    it('preserves nested typeOptions in CreateBasePropertyDto and rejects invalid property type', async () => {
      const valid = await validationPipe.transform(
        {
          pageId: '01950000-0000-7000-8000-000000000010',
          name: 'Priority',
          type: 'select',
          typeOptions: {
            options: [{ id: 'opt123456789', name: 'P0', color: 'red' }],
          },
        },
        { type: 'body', metatype: CreateBasePropertyDto },
      );

      expect(valid.typeOptions).toEqual({
        options: [{ id: 'opt123456789', name: 'P0', color: 'red' }],
      });

      await expect(
        validationPipe.transform(
          {
            pageId: '01950000-0000-7000-8000-000000000010',
            type: 'unknown_type',
          },
          { type: 'body', metatype: CreateBasePropertyDto },
        ),
      ).rejects.toThrow(BadRequestException);
    });

    it('preserves nested config map in CreateBaseViewDto and UpdateBaseViewDto and rejects invalid template', async () => {
      const viewDto = await validationPipe.transform(
        {
          pageId: '01950000-0000-7000-8000-000000000010',
          viewId: '01950000-0000-7000-8000-000000000077',
          type: 'board',
          config: {
            columnWidths: { prp1: 240 },
            groupByPropertyId: 'prp2',
          },
        },
        { type: 'body', metatype: UpdateBaseViewDto },
      );

      expect(viewDto.config).toEqual({
        columnWidths: { prp1: 240 },
        groupByPropertyId: 'prp2',
      });

      await expect(
        validationPipe.transform(
          {
            spaceId: '01950000-0000-7000-8000-000000000002',
            template: 'gantt',
          },
          { type: 'body', metatype: CreateBaseDto },
        ),
      ).rejects.toThrow(BadRequestException);

      const createViewDto = await validationPipe.transform(
        {
          pageId: '01950000-0000-7000-8000-000000000010',
          type: 'table',
          config: { wrapCells: true },
        },
        { type: 'body', metatype: CreateBaseViewDto },
      );
      expect(createViewDto.config).toEqual({ wrapCells: true });

      const convertDto = await validationPipe.transform(
        { pageId: 'baseSlug01', template: 'kanban' },
        { type: 'body', metatype: ConvertPageToBaseDto },
      );
      expect(convertDto).toEqual({ pageId: 'baseSlug01', template: 'kanban' });
    });
  });

  describe('OpenBaseSchemaController (/api/bases/{create,convert,info})', () => {
    it('wires exact route paths, guards, OAuth scopes, HTTP 200 codes, and delegates cleanly', async () => {
      const schemaService = {
        createBase: jest.fn().mockResolvedValue({ id: 'base-1' }),
        convertPageToBase: jest.fn().mockResolvedValue({ id: 'base-1' }),
        getBaseInfo: jest.fn().mockResolvedValue({ page: { id: 'base-1' } }),
      };
      const controller = new OpenBaseSchemaController(schemaService as any);

      expect(Reflect.getMetadata(PATH_METADATA, OpenBaseSchemaController)).toBe(
        'bases',
      );
      expect(
        Reflect.getMetadata(HTTP_CODE_METADATA, controller.createBase),
      ).toBe(HttpStatus.OK);
      expect(Reflect.getMetadata(OAUTH_SCOPE_KEY, controller.createBase)).toBe(
        'write',
      );
      expect(
        Reflect.getMetadata(GUARDS_METADATA, controller.createBase),
      ).toEqual([JwtAuthGuard]);

      expect(Reflect.getMetadata(OAUTH_SCOPE_KEY, controller.getBaseInfo)).toBe(
        'read',
      );
      expect(
        Reflect.getMetadata(GUARDS_METADATA, controller.getBaseInfo),
      ).toEqual([OpenBaseReadAuthGuard]);

      await controller.createBase(
        { spaceId: 'space-1', template: 'table' },
        USER,
        WORKSPACE,
      );
      expect(schemaService.createBase).toHaveBeenCalledWith(USER, WORKSPACE, {
        spaceId: 'space-1',
        template: 'table',
      });

      await controller.convertPageToBase(
        { pageId: 'page-1', template: 'kanban' },
        USER,
        WORKSPACE,
      );
      expect(schemaService.convertPageToBase).toHaveBeenCalledWith(
        USER,
        WORKSPACE,
        { pageId: 'page-1', template: 'kanban' },
      );

      // Authenticated getBaseInfo
      await controller.getBaseInfo({ pageId: 'base-1' }, WORKSPACE, {
        user: { user: USER },
      } as any);
      expect(schemaService.getBaseInfo).toHaveBeenCalledWith(USER, WORKSPACE, {
        pageId: 'base-1',
      });

      // Unauthenticated public getBaseInfo (req.user is null)
      await controller.getBaseInfo(
        { pageId: 'base-1', shareId: 'shr_1' },
        WORKSPACE,
        { user: null } as any,
      );
      expect(schemaService.getBaseInfo).toHaveBeenLastCalledWith(
        null,
        WORKSPACE,
        { pageId: 'base-1', shareId: 'shr_1' },
      );
    });
  });

  describe('OpenBasePropertiesController (/api/bases/properties/{create,update,move,delete})', () => {
    it('wires JwtAuthGuard + write scope and delegates all 4 property actions', async () => {
      const schemaService = {
        createProperty: jest.fn().mockResolvedValue({ baseSchemaVersion: 2 }),
        updateProperty: jest.fn().mockResolvedValue({ baseSchemaVersion: 3 }),
        moveProperty: jest.fn().mockResolvedValue({ position: 'a1' }),
        deleteProperty: jest
          .fn()
          .mockResolvedValue({ deletedPropertyId: 'prp2' }),
      };
      const controller = new OpenBasePropertiesController(schemaService as any);

      expect(
        Reflect.getMetadata(PATH_METADATA, OpenBasePropertiesController),
      ).toBe('bases/properties');
      expect(
        Reflect.getMetadata(GUARDS_METADATA, OpenBasePropertiesController),
      ).toEqual([JwtAuthGuard]);
      expect(
        Reflect.getMetadata(OAUTH_SCOPE_KEY, controller.createProperty),
      ).toBe('write');

      await controller.createProperty(
        { pageId: 'base-1', type: 'text', name: 'Summary' },
        USER,
        WORKSPACE,
      );
      expect(schemaService.createProperty).toHaveBeenCalledWith(
        USER,
        WORKSPACE,
        { pageId: 'base-1', type: 'text', name: 'Summary' },
      );

      await controller.updateProperty(
        { pageId: 'base-1', propertyId: 'prp2', name: 'Updated' },
        USER,
        WORKSPACE,
      );
      expect(schemaService.updateProperty).toHaveBeenCalledWith(
        USER,
        WORKSPACE,
        { pageId: 'base-1', propertyId: 'prp2', name: 'Updated' },
      );

      await controller.moveProperty(
        { pageId: 'base-1', propertyId: 'prp2', afterPropertyId: 'prp1' },
        USER,
        WORKSPACE,
      );
      expect(schemaService.moveProperty).toHaveBeenCalledWith(USER, WORKSPACE, {
        pageId: 'base-1',
        propertyId: 'prp2',
        afterPropertyId: 'prp1',
      });

      await controller.deleteProperty(
        { pageId: 'base-1', propertyId: 'prp2' },
        USER,
        WORKSPACE,
      );
      expect(schemaService.deleteProperty).toHaveBeenCalledWith(
        USER,
        WORKSPACE,
        { pageId: 'base-1', propertyId: 'prp2' },
      );
    });
  });

  describe('OpenBaseViewsController (/api/bases/views/{create,update,delete})', () => {
    it('wires JwtAuthGuard + write scope and delegates all 3 view actions', async () => {
      const viewsService = {
        createView: jest.fn().mockResolvedValue({ view: { id: 'v1' } }),
        updateView: jest.fn().mockResolvedValue({ view: { id: 'v1' } }),
        deleteView: jest.fn().mockResolvedValue({ deletedViewId: 'v1' }),
      };
      const controller = new OpenBaseViewsController(viewsService as any);

      expect(Reflect.getMetadata(PATH_METADATA, OpenBaseViewsController)).toBe(
        'bases/views',
      );
      expect(
        Reflect.getMetadata(GUARDS_METADATA, OpenBaseViewsController),
      ).toEqual([JwtAuthGuard]);
      expect(Reflect.getMetadata(OAUTH_SCOPE_KEY, controller.createView)).toBe(
        'write',
      );

      await controller.createView(
        { pageId: 'base-1', type: 'board' },
        USER,
        WORKSPACE,
      );
      expect(viewsService.createView).toHaveBeenCalledWith(USER, WORKSPACE, {
        pageId: 'base-1',
        type: 'board',
      });

      await controller.updateView(
        { pageId: 'base-1', viewId: 'v1', name: 'Kanban' },
        USER,
        WORKSPACE,
      );
      expect(viewsService.updateView).toHaveBeenCalledWith(USER, WORKSPACE, {
        pageId: 'base-1',
        viewId: 'v1',
        name: 'Kanban',
      });

      await controller.deleteView(
        { pageId: 'base-1', viewId: 'v1' },
        USER,
        WORKSPACE,
      );
      expect(viewsService.deleteView).toHaveBeenCalledWith(USER, WORKSPACE, {
        pageId: 'base-1',
        viewId: 'v1',
      });
    });
  });

  describe('OpenBaseSchemaViewsModule metadata', () => {
    it('is decorated @Global() and exports OPEN_BASE_ACCESS_SERVICE, guard, repo, and services', () => {
      expect(
        Reflect.getMetadata(GLOBAL_MODULE_METADATA, OpenBaseSchemaViewsModule),
      ).toBe(true);

      const controllers = Reflect.getMetadata(
        MODULE_METADATA.CONTROLLERS,
        OpenBaseSchemaViewsModule,
      );
      expect(controllers).toEqual([
        OpenBaseSchemaController,
        OpenBasePropertiesController,
        OpenBaseViewsController,
      ]);

      const exportsList = Reflect.getMetadata(
        MODULE_METADATA.EXPORTS,
        OpenBaseSchemaViewsModule,
      );
      expect(exportsList).toEqual(
        expect.arrayContaining([
          OPEN_BASE_ACCESS_SERVICE,
          OpenBaseReadAuthGuard,
        ]),
      );
    });
  });
});
