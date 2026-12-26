import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import type { Page, User, Workspace } from '@docmost/db/types/entity.types';
import type {
  IBaseProperty,
  IBaseView,
  StatusPropertyOptions,
} from '../../open-base.interfaces';
import { OpenBaseSchemaService } from './open-base-schema.service';

const WORKSPACE_ID = '01950000-0000-7000-8000-000000000001';
const SPACE_ID = '01950000-0000-7000-8000-000000000002';
const BASE_PAGE_ID = '01950000-0000-7000-8000-000000000010';
const PARENT_PAGE_ID = '01950000-0000-7000-8000-000000000011';
const USER_ID = '01950000-0000-7000-8000-000000000099';
const VIEW_ID = '01950000-0000-7000-8000-000000000077';

const NOW_ISO = '2026-06-01T12:00:00.000Z';

function makeWorkspace(): Workspace {
  return { id: WORKSPACE_ID, name: 'Acme' } as unknown as Workspace;
}

function makeUser(): User {
  return {
    id: USER_ID,
    name: 'Alice',
    email: 'alice@acme.test',
    workspaceId: WORKSPACE_ID,
  } as unknown as User;
}

function makeBasePage(overrides: Partial<Page> = {}): Page {
  return {
    id: BASE_PAGE_ID,
    slugId: 'baseSlug01',
    title: 'Roadmap',
    icon: '📊',
    spaceId: SPACE_ID,
    workspaceId: WORKSPACE_ID,
    parentPageId: PARENT_PAGE_ID,
    isBase: true,
    isLocked: false,
    baseSchemaVersion: 1,
    deletedAt: null,
    createdAt: new Date(NOW_ISO),
    updatedAt: new Date(NOW_ISO),
    ...overrides,
  } as unknown as Page;
}

function makeProperty(overrides: Partial<IBaseProperty> = {}): IBaseProperty {
  return {
    id: 'prp000000001',
    pageId: BASE_PAGE_ID,
    name: 'Title',
    type: 'text',
    position: 'a0',
    typeOptions: null,
    isPrimary: true,
    schemaVersion: 1,
    workspaceId: WORKSPACE_ID,
    createdAt: NOW_ISO,
    updatedAt: NOW_ISO,
    ...overrides,
  };
}

function makeView(overrides: Partial<IBaseView> = {}): IBaseView {
  return {
    id: VIEW_ID,
    pageId: BASE_PAGE_ID,
    name: 'Table',
    type: 'table',
    position: 'a0',
    config: { columnOrder: ['prp000000001'] },
    workspaceId: WORKSPACE_ID,
    creatorId: USER_ID,
    createdAt: NOW_ISO,
    updatedAt: NOW_ISO,
    ...overrides,
  };
}

function createSubject() {
  const trxSentinel = { __trx: true };
  const repo = {
    withTransaction: jest.fn(async (fn: (trx: any) => Promise<any>) =>
      fn(trxSentinel),
    ),
    findPageByIdOrSlugId: jest.fn(),
    findSpaceById: jest.fn(),
    setBaseSchemaVersion: jest.fn(),
    convertPageToBase: jest.fn(),
    incrementBaseSchemaVersion: jest.fn().mockResolvedValue(2),
    findAlivePropertiesByPageId: jest.fn().mockResolvedValue([]),
    findAlivePropertyById: jest.fn(),
    insertProperties: jest.fn(async (rows: any[]) =>
      rows.map((r) => ({
        ...r,
        createdAt: NOW_ISO,
        updatedAt: NOW_ISO,
      })),
    ),
    insertProperty: jest.fn(async (row: any) => ({
      ...row,
      createdAt: NOW_ISO,
      updatedAt: NOW_ISO,
    })),
    updateProperty: jest.fn(),
    softDeleteProperty: jest.fn(),
    insertInitialRow: jest.fn(),
    findAliveRowsCellsByPageId: jest.fn().mockResolvedValue([]),
    applyColumnCellPatches: jest.fn().mockResolvedValue(0),
    scrubPropertyFromRows: jest.fn(),
    findViewsByPageId: jest.fn().mockResolvedValue([]),
    findViewById: jest.fn(),
    insertViews: jest.fn(async (rows: any[]) =>
      rows.map((r, idx) => ({
        id: `01950000-0000-7000-8000-00000000010${idx + 1}`,
        ...r,
        createdAt: NOW_ISO,
        updatedAt: NOW_ISO,
      })),
    ),
    updateView: jest.fn(),
    findActiveSpaceMembers: jest.fn().mockResolvedValue([]),
    findAccessibleSpacePages: jest.fn().mockResolvedValue([]),
    findReferencedUserIdsInBaseRows: jest.fn().mockResolvedValue([]),
    findPublicUserSummariesByIds: jest.fn().mockResolvedValue([]),
    findPublicAccessiblePages: jest.fn().mockResolvedValue([]),
    isPageLinkedAsBaseRowBody: jest.fn().mockResolvedValue(false),
  };

  const accessService = {
    requireCreateBaseAccess: jest.fn(),
    resolveReadAccess: jest.fn(),
    requireEditAccess: jest.fn(),
  };

  const pageAccessService = {
    validateCanEdit: jest.fn(),
  };

  const pageService = {
    create: jest.fn(),
  };

  const formulaEngine = {
    parseAndValidate: jest.fn().mockReturnValue({
      valid: true,
      referencedPropertyNames: [],
    }),
    evaluateRowFormulas: jest.fn(),
    evaluateExpression: jest.fn().mockReturnValue(null),
  };

  const cellCoercer = {
    normalizeAndValidateCellPatch: jest.fn(),
    coerceColumnCells: jest.fn(),
  };

  const realtimePublisher = {
    publishBaseEvent: jest.fn(),
  };

  const eventEmitter = {
    emit: jest.fn(),
  };

  const service = new OpenBaseSchemaService(
    repo as any,
    accessService as any,
    pageAccessService as any,
    pageService as any,
    formulaEngine as any,
    cellCoercer as any,
    realtimePublisher as any,
    eventEmitter as any,
  );

  return {
    service,
    repo,
    accessService,
    pageAccessService,
    pageService,
    formulaEngine,
    cellCoercer,
    realtimePublisher,
    eventEmitter,
    trxSentinel,
  };
}

describe('OpenBaseSchemaService', () => {
  describe('createBase', () => {
    it('creates a base with default table template (3 properties, 1 empty row, 1 Table view) and top-level id', async () => {
      const {
        service,
        repo,
        accessService,
        pageService,
        realtimePublisher,
        trxSentinel,
      } = createSubject();

      accessService.requireCreateBaseAccess.mockResolvedValue({
        spaceId: SPACE_ID,
        parentPageId: PARENT_PAGE_ID,
      });
      pageService.create.mockResolvedValue(makeBasePage());

      const res = await service.createBase(makeUser(), makeWorkspace(), {
        parentPageId: PARENT_PAGE_ID,
        title: 'Roadmap',
        icon: '📊',
      });

      expect(pageService.create).toHaveBeenCalledWith(
        USER_ID,
        WORKSPACE_ID,
        expect.objectContaining({
          spaceId: SPACE_ID,
          parentPageId: PARENT_PAGE_ID,
          title: 'Roadmap',
          icon: '📊',
        }),
        trxSentinel,
        true,
      );
      expect(repo.setBaseSchemaVersion).toHaveBeenCalledWith(
        BASE_PAGE_ID,
        1,
        trxSentinel,
      );

      expect(res.id).toBe(BASE_PAGE_ID);
      expect(res.slugId).toBe('baseSlug01');
      expect(res.isBase).toBe(true);
      expect(res.baseSchemaVersion).toBe(1);
      expect(res.properties).toHaveLength(3);
      expect(res.properties[0]).toMatchObject({
        name: 'Title',
        type: 'text',
        isPrimary: true,
      });
      expect(res.properties[1]).toMatchObject({
        name: 'Status',
        type: 'status',
        isPrimary: false,
      });
      const statusOpts = res.properties[1].typeOptions as StatusPropertyOptions;
      expect(statusOpts.options).toHaveLength(3);
      expect(statusOpts.groups.map((g) => g.key)).toEqual([
        'todo',
        'in_progress',
        'complete',
      ]);
      expect(res.properties[2]).toMatchObject({
        name: 'Notes',
        type: 'text',
        isPrimary: false,
      });

      expect(repo.insertInitialRow).toHaveBeenCalledWith(
        expect.objectContaining({
          pageId: BASE_PAGE_ID,
          cells: {},
        }),
        trxSentinel,
      );

      expect(res.views).toHaveLength(1);
      expect(res.views[0]).toMatchObject({
        name: 'Table',
        type: 'table',
        config: {
          columnOrder: res.properties.map((p) => p.id),
        },
      });
      expect(res.defaultViewId).toBe(res.views[0].id);
      expect(realtimePublisher.publishBaseEvent).toHaveBeenCalledWith(
        expect.objectContaining({
          event: 'base:updated',
          pageId: BASE_PAGE_ID,
          actorId: USER_ID,
        }),
      );
    });

    it('creates a base with kanban template (Title, Status, Assignee, initial todo row, Board + Table views)', async () => {
      const { service, repo, accessService, pageService } = createSubject();

      accessService.requireCreateBaseAccess.mockResolvedValue({
        spaceId: SPACE_ID,
      });
      pageService.create.mockResolvedValue(
        makeBasePage({ parentPageId: null }),
      );

      const res = await service.createBase(makeUser(), makeWorkspace(), {
        spaceId: SPACE_ID,
        template: 'kanban',
      });

      expect(res.properties.map((p) => `${p.name}:${p.type}`)).toEqual([
        'Title:text',
        'Status:status',
        'Assignee:person',
      ]);
      const statusProp = res.properties[1];
      const statusOpts = statusProp.typeOptions as StatusPropertyOptions;
      const optTodoId = statusOpts.defaultOptionId!;

      expect(repo.insertInitialRow).toHaveBeenCalledWith(
        expect.objectContaining({
          cells: { [statusProp.id]: optTodoId },
        }),
        expect.anything(),
      );

      expect(res.views).toHaveLength(2);
      expect(res.views[0]).toMatchObject({
        name: 'Board',
        type: 'board',
        config: {
          groupByPropertyId: statusProp.id,
          columnOrder: res.properties.map((p) => p.id),
        },
      });
      expect(res.views[1]).toMatchObject({
        name: 'Table',
        type: 'table',
      });
      expect(res.defaultViewId).toBe(res.views[0].id);
    });
  });

  describe('convertPageToBase', () => {
    it('converts an empty regular page into a base and seeds template properties/row/views', async () => {
      const { service, repo, pageAccessService, realtimePublisher } =
        createSubject();
      const emptyPage = makeBasePage({
        isBase: false,
        textContent: '   ',
        content: { type: 'doc', content: [{ type: 'paragraph' }] } as any,
      });

      repo.findPageByIdOrSlugId.mockResolvedValue(emptyPage);
      pageAccessService.validateCanEdit.mockResolvedValue({
        hasRestriction: false,
      });
      repo.convertPageToBase.mockResolvedValue(makeBasePage({ isBase: true }));

      const res = await service.convertPageToBase(makeUser(), makeWorkspace(), {
        pageId: BASE_PAGE_ID,
        template: 'table',
      });

      expect(repo.convertPageToBase).toHaveBeenCalledWith(
        BASE_PAGE_ID,
        USER_ID,
        expect.anything(),
      );
      expect(res.isBase).toBe(true);
      expect(res.properties).toHaveLength(3);
      expect(res.views).toHaveLength(1);
      expect(realtimePublisher.publishBaseEvent).toHaveBeenCalledWith(
        expect.objectContaining({
          event: 'base:updated',
          pageId: BASE_PAGE_ID,
        }),
      );
    });

    it('rejects converting a page that is already a base', async () => {
      const { service, repo, pageAccessService } = createSubject();
      repo.findPageByIdOrSlugId.mockResolvedValue(
        makeBasePage({ isBase: true }),
      );
      pageAccessService.validateCanEdit.mockResolvedValue({
        hasRestriction: false,
      });

      await expect(
        service.convertPageToBase(makeUser(), makeWorkspace(), {
          pageId: BASE_PAGE_ID,
        }),
      ).rejects.toThrow(new BadRequestException('Page is already a base'));
    });

    it('rejects converting a page with non-empty textContent', async () => {
      const { service, repo, pageAccessService } = createSubject();
      repo.findPageByIdOrSlugId.mockResolvedValue(
        makeBasePage({
          isBase: false,
          textContent: 'Existing notes that must not be wiped',
        }),
      );
      pageAccessService.validateCanEdit.mockResolvedValue({
        hasRestriction: false,
      });

      await expect(
        service.convertPageToBase(makeUser(), makeWorkspace(), {
          pageId: BASE_PAGE_ID,
        }),
      ).rejects.toThrow(
        new BadRequestException('Only empty pages can be converted to a base'),
      );
    });

    it('rejects converting a page containing embedded media blocks even when textContent is empty', async () => {
      const { service, repo, pageAccessService } = createSubject();
      repo.findPageByIdOrSlugId.mockResolvedValue(
        makeBasePage({
          isBase: false,
          textContent: '',
          content: {
            type: 'doc',
            content: [{ type: 'image', attrs: { src: '/files/diagram.png' } }],
          } as any,
        }),
      );
      pageAccessService.validateCanEdit.mockResolvedValue({
        hasRestriction: false,
      });

      await expect(
        service.convertPageToBase(makeUser(), makeWorkspace(), {
          pageId: BASE_PAGE_ID,
        }),
      ).rejects.toThrow(
        new BadRequestException('Only empty pages can be converted to a base'),
      );
    });

    it('rejects converting a child page linked as a base row body page (cells["__pageId"])', async () => {
      const { service, repo, pageAccessService } = createSubject();
      const rowBodyPage = makeBasePage({
        id: '01950000-0000-7000-8000-000000000055',
        parentPageId: PARENT_PAGE_ID,
        isBase: false,
        textContent: '',
        content: null,
      });

      repo.findPageByIdOrSlugId.mockResolvedValue(rowBodyPage);
      pageAccessService.validateCanEdit.mockResolvedValue({
        hasRestriction: false,
      });
      repo.isPageLinkedAsBaseRowBody.mockResolvedValue(true);

      await expect(
        service.convertPageToBase(makeUser(), makeWorkspace(), {
          pageId: rowBodyPage.id,
        }),
      ).rejects.toThrow(
        new BadRequestException(
          'Cannot convert a base row body page into a base',
        ),
      );

      expect(repo.isPageLinkedAsBaseRowBody).toHaveBeenCalledWith(
        rowBodyPage.id,
        PARENT_PAGE_ID,
        WORKSPACE_ID,
      );
      expect(repo.convertPageToBase).not.toHaveBeenCalled();
    });
  });

  describe('getBaseInfo', () => {
    it('returns full members (with email) and space pages for authenticated workspace member', async () => {
      const { service, repo, accessService } = createSubject();
      const basePage = makeBasePage();
      accessService.resolveReadAccess.mockResolvedValue({
        page: basePage,
        canView: true,
        canEdit: true,
        hasRestriction: false,
        isPublicAccess: false,
      });
      repo.findSpaceById.mockResolvedValue({
        id: SPACE_ID,
        slug: 'product',
      });
      repo.findAlivePropertiesByPageId.mockResolvedValue([makeProperty()]);
      repo.findViewsByPageId.mockResolvedValue([makeView()]);
      repo.findActiveSpaceMembers.mockResolvedValue([
        {
          id: USER_ID,
          name: 'Alice',
          avatarUrl: null,
          email: 'alice@acme.test',
        },
      ]);
      repo.findAccessibleSpacePages.mockResolvedValue([
        {
          id: BASE_PAGE_ID,
          slugId: 'baseSlug01',
          title: 'Roadmap',
          icon: '📊',
          spaceId: SPACE_ID,
          isBase: true,
        },
      ]);

      const info = await service.getBaseInfo(makeUser(), makeWorkspace(), {
        pageId: 'baseSlug01',
      });

      expect(info.page.spaceSlug).toBe('product');
      expect(info.permissions).toEqual({
        canView: true,
        canEdit: true,
        hasRestriction: false,
      });
      expect(info.members[0].email).toBe('alice@acme.test');
      expect(info.pages).toHaveLength(1);
    });

    it('sanitizes public access response: canEdit=false, referenced members without email, public-scoped pages', async () => {
      const { service, repo, accessService } = createSubject();
      const basePage = makeBasePage();
      accessService.resolveReadAccess.mockResolvedValue({
        page: basePage,
        canView: true,
        canEdit: false,
        hasRestriction: false,
        isPublicAccess: true,
        share: {
          id: 'shr-1',
          key: 'pub123',
          pageId: BASE_PAGE_ID,
          includeSubPages: false,
        },
      });
      repo.findAlivePropertiesByPageId.mockResolvedValue([
        makeProperty(),
        makeProperty({
          id: 'prp000000002',
          name: 'Owner',
          type: 'person',
          isPrimary: false,
        }),
      ]);
      repo.findViewsByPageId.mockResolvedValue([makeView()]);
      repo.findReferencedUserIdsInBaseRows.mockResolvedValue([USER_ID]);
      repo.findPublicUserSummariesByIds.mockResolvedValue([
        { id: USER_ID, name: 'Alice', avatarUrl: null },
      ]);
      repo.findPublicAccessiblePages.mockResolvedValue([]);

      const info = await service.getBaseInfo(null, makeWorkspace(), {
        pageId: BASE_PAGE_ID,
        shareId: 'pub123',
      });

      expect(info.permissions).toEqual({
        canView: true,
        canEdit: false,
        hasRestriction: false,
      });
      expect(repo.findActiveSpaceMembers).not.toHaveBeenCalled();
      expect(repo.findReferencedUserIdsInBaseRows).toHaveBeenCalledWith(
        BASE_PAGE_ID,
        ['prp000000002'],
      );
      expect(info.members).toEqual([
        { id: USER_ID, name: 'Alice', avatarUrl: null },
      ]);
      expect(info.members[0]).not.toHaveProperty('email');
    });
  });

  describe('Property CRUD', () => {
    it('creates a property with auto-generated name, normalized select choice IDs, fractional position, and schema version bump', async () => {
      const { service, repo, accessService, realtimePublisher } =
        createSubject();
      accessService.requireEditAccess.mockResolvedValue({
        page: makeBasePage(),
        hasRestriction: false,
      });
      repo.findAlivePropertiesByPageId.mockResolvedValue([
        makeProperty({ name: 'Title', position: 'a0' }),
        makeProperty({
          id: 'prp000000002',
          name: 'Select 1',
          type: 'select',
          position: 'a1',
          isPrimary: false,
        }),
      ]);

      const res = await service.createProperty(makeUser(), makeWorkspace(), {
        pageId: BASE_PAGE_ID,
        type: 'select',
        typeOptions: {
          options: [
            { id: '', name: 'High', color: 'red' },
            { id: 'custom', name: 'Low', color: 'blue' },
          ],
        },
      });

      expect(res.property.id).toMatch(/^prp[0-9a-z]{9}$/);
      expect(res.property.name).toBe('Select 2');
      const opts = (res.property.typeOptions as any).options;
      expect(opts).toHaveLength(2);
      expect(opts[0].id).toMatch(/^opt[0-9a-z]{9}$/);
      expect(opts[1].id).toMatch(/^opt[0-9a-z]{9}$/);
      expect(res.baseSchemaVersion).toBe(2);
      expect(realtimePublisher.publishBaseEvent).toHaveBeenCalledWith(
        expect.objectContaining({
          event: 'base:property:created',
          pageId: BASE_PAGE_ID,
          baseSchemaVersion: 2,
        }),
      );
    });

    it('throws ConflictException when creating a property whose trimmed case-insensitive name collides', async () => {
      const { service, repo, accessService } = createSubject();
      accessService.requireEditAccess.mockResolvedValue({
        page: makeBasePage(),
        hasRestriction: false,
      });
      repo.findAlivePropertiesByPageId.mockResolvedValue([
        makeProperty({ name: 'Title' }),
      ]);

      await expect(
        service.createProperty(makeUser(), makeWorkspace(), {
          pageId: BASE_PAGE_ID,
          name: '  title  ',
          type: 'text',
        }),
      ).rejects.toThrow(ConflictException);
    });

    it('rejects formula property creation with BadRequestException on #SYNTAX! error', async () => {
      const { service, repo, accessService, formulaEngine } = createSubject();
      accessService.requireEditAccess.mockResolvedValue({
        page: makeBasePage(),
        hasRestriction: false,
      });
      repo.findAlivePropertiesByPageId.mockResolvedValue([makeProperty()]);
      formulaEngine.parseAndValidate.mockReturnValue({
        valid: false,
        referencedPropertyNames: [],
        error: {
          __formulaError: true,
          code: '#SYNTAX!',
          message: 'Unexpected token )',
        },
      });

      await expect(
        service.createProperty(makeUser(), makeWorkspace(), {
          pageId: BASE_PAGE_ID,
          name: 'Broken',
          type: 'formula',
          typeOptions: { expression: '1 + )' },
        }),
      ).rejects.toThrow(BadRequestException);
    });

    it('blocks changing primary property type away from text while allowing primary property rename', async () => {
      const { service, repo, accessService } = createSubject();
      const primaryProp = makeProperty({
        id: 'prp000000001',
        name: 'Title',
        type: 'text',
        isPrimary: true,
      });
      accessService.requireEditAccess.mockResolvedValue({
        page: makeBasePage(),
        hasRestriction: false,
      });
      repo.findAlivePropertiesByPageId.mockResolvedValue([primaryProp]);
      repo.findAlivePropertyById.mockResolvedValue(primaryProp);

      await expect(
        service.updateProperty(makeUser(), makeWorkspace(), {
          pageId: BASE_PAGE_ID,
          propertyId: 'prp000000001',
          type: 'number',
        }),
      ).rejects.toThrow(
        new BadRequestException('Primary property type cannot be changed'),
      );

      repo.updateProperty.mockResolvedValue({
        ...primaryProp,
        name: 'Task Name',
        schemaVersion: 2,
      });

      const renamed = await service.updateProperty(
        makeUser(),
        makeWorkspace(),
        {
          pageId: BASE_PAGE_ID,
          propertyId: 'prp000000001',
          name: 'Task Name',
        },
      );
      expect(renamed.property.name).toBe('Task Name');
    });

    it('detects mutual formula cycle (#CYCLE!) on updateProperty and throws BadRequestException', async () => {
      const { service, repo, accessService, formulaEngine } = createSubject();
      const propA = makeProperty({
        id: 'prp000000002',
        name: 'A',
        type: 'formula',
        typeOptions: { expression: 'prop("B") + 1' },
        isPrimary: false,
      });
      const propB = makeProperty({
        id: 'prp000000003',
        name: 'B',
        type: 'number',
        typeOptions: null,
        isPrimary: false,
      });

      accessService.requireEditAccess.mockResolvedValue({
        page: makeBasePage(),
        hasRestriction: false,
      });
      repo.findAlivePropertiesByPageId.mockResolvedValue([
        makeProperty(),
        propA,
        propB,
      ]);
      repo.findAlivePropertyById.mockResolvedValue(propB);

      formulaEngine.parseAndValidate.mockImplementation((expr: string) => {
        if (expr.includes('prop("B")')) {
          return { valid: true, referencedPropertyNames: ['B'] };
        }
        if (expr.includes('prop("A")')) {
          return { valid: true, referencedPropertyNames: ['A'] };
        }
        return { valid: true, referencedPropertyNames: [] };
      });

      await expect(
        service.updateProperty(makeUser(), makeWorkspace(), {
          pageId: BASE_PAGE_ID,
          propertyId: 'prp000000003',
          type: 'formula',
          typeOptions: { expression: 'prop("A") * 2' },
        }),
      ).rejects.toThrow(BadRequestException);
    });

    it('coerces existing row cells via OPEN_BASE_CELL_COERCER when property type changes', async () => {
      const { service, repo, accessService, cellCoercer, realtimePublisher } =
        createSubject();
      const textProp = makeProperty({
        id: 'prp000000002',
        name: 'Estimate',
        type: 'text',
        isPrimary: false,
      });

      accessService.requireEditAccess.mockResolvedValue({
        page: makeBasePage(),
        hasRestriction: false,
      });
      repo.findAlivePropertiesByPageId.mockResolvedValue([
        makeProperty(),
        textProp,
      ]);
      repo.findAlivePropertyById.mockResolvedValue(textProp);
      repo.findAliveRowsCellsByPageId.mockResolvedValue([
        { id: 'row-1', cells: { prp000000002: '42' } },
        { id: 'row-2', cells: { prp000000002: 'n/a' } },
      ]);
      cellCoercer.coerceColumnCells.mockReturnValue({
        updatedTypeOptions: { format: 'plain' },
        rowPatches: [
          { rowId: 'row-1', patch: 42 },
          { rowId: 'row-2', patch: null },
        ],
      });
      repo.applyColumnCellPatches.mockResolvedValue(2);
      repo.updateProperty.mockResolvedValue({
        ...textProp,
        type: 'number',
        typeOptions: { format: 'plain' },
        schemaVersion: 2,
      });
      repo.incrementBaseSchemaVersion.mockResolvedValue(3);

      const res = await service.updateProperty(makeUser(), makeWorkspace(), {
        pageId: BASE_PAGE_ID,
        propertyId: 'prp000000002',
        type: 'number',
        typeOptions: { format: 'plain' },
      });

      expect(cellCoercer.coerceColumnCells).toHaveBeenCalledWith({
        previousProperty: {
          id: 'prp000000002',
          type: 'text',
          typeOptions: null,
        },
        nextType: 'number',
        nextTypeOptions: { format: 'plain' },
        rows: [
          { id: 'row-1', cells: { prp000000002: '42' } },
          { id: 'row-2', cells: { prp000000002: 'n/a' } },
        ],
      });
      expect(repo.applyColumnCellPatches).toHaveBeenCalledWith(
        BASE_PAGE_ID,
        'prp000000002',
        [
          { rowId: 'row-1', patch: 42 },
          { rowId: 'row-2', patch: null },
        ],
        USER_ID,
        expect.anything(),
      );
      expect(res.coercedRowCount).toBe(2);
      expect(res.baseSchemaVersion).toBe(3);
      expect(realtimePublisher.publishBaseEvent).toHaveBeenCalledWith(
        expect.objectContaining({
          event: 'base:property:updated',
          pageId: BASE_PAGE_ID,
          baseSchemaVersion: 3,
        }),
      );
    });

    it('moves a property between anchors and updates view columnOrder when viewId is supplied', async () => {
      const { service, repo, accessService, realtimePublisher } =
        createSubject();
      const p1 = makeProperty({ id: 'prp1', position: 'a0' });
      const p2 = makeProperty({
        id: 'prp2',
        name: 'Col 2',
        position: 'a1',
        isPrimary: false,
      });
      const p3 = makeProperty({
        id: 'prp3',
        name: 'Col 3',
        position: 'a2',
        isPrimary: false,
      });
      const view = makeView({
        config: { columnOrder: ['prp1', 'prp2', 'prp3'] },
      });

      accessService.requireEditAccess.mockResolvedValue({
        page: makeBasePage(),
        hasRestriction: false,
      });
      repo.findAlivePropertiesByPageId.mockResolvedValue([p1, p2, p3]);
      repo.findAlivePropertyById.mockResolvedValue(p3);
      repo.findViewById.mockResolvedValue(view);
      repo.updateProperty.mockImplementation(
        async (_pageId: string, _propId: string, patch: any) => ({
          ...p3,
          position: patch.position,
        }),
      );

      const res = await service.moveProperty(makeUser(), makeWorkspace(), {
        pageId: BASE_PAGE_ID,
        propertyId: 'prp3',
        afterPropertyId: 'prp1',
        beforePropertyId: 'prp2',
        viewId: VIEW_ID,
      });

      expect(res.position > 'a0' && res.position < 'a1').toBe(true);
      expect(repo.updateView).toHaveBeenCalledWith(
        BASE_PAGE_ID,
        VIEW_ID,
        expect.objectContaining({
          config: expect.objectContaining({
            columnOrder: ['prp1', 'prp3', 'prp2'],
          }),
        }),
        expect.anything(),
      );
      expect(realtimePublisher.publishBaseEvent).toHaveBeenCalledWith(
        expect.objectContaining({
          event: 'base:property:reordered',
          pageId: BASE_PAGE_ID,
        }),
      );
    });

    it('blocks deleting primary property and scrubs rows + view configs when deleting non-primary property', async () => {
      const { service, repo, accessService, realtimePublisher } =
        createSubject();
      const primaryProp = makeProperty({ id: 'prp1', isPrimary: true });
      const statusProp = makeProperty({
        id: 'prp2',
        name: 'Status',
        type: 'status',
        isPrimary: false,
      });

      accessService.requireEditAccess.mockResolvedValue({
        page: makeBasePage(),
        hasRestriction: false,
      });
      repo.findAlivePropertyById.mockResolvedValueOnce(primaryProp);

      await expect(
        service.deleteProperty(makeUser(), makeWorkspace(), {
          pageId: BASE_PAGE_ID,
          propertyId: 'prp1',
        }),
      ).rejects.toThrow(
        new BadRequestException('Primary property cannot be deleted'),
      );

      repo.findAlivePropertyById.mockResolvedValueOnce(statusProp);
      repo.findViewsByPageId.mockResolvedValue([
        makeView({
          config: {
            columnOrder: ['prp1', 'prp2'],
            columnWidths: { prp1: 220, prp2: 160 },
            hiddenPropertyIds: ['prp2'],
            filters: [{ id: 'f1', propertyId: 'prp2', operator: 'is_empty' }],
            sorts: [{ propertyId: 'prp2', direction: 'asc' }],
            groupByPropertyId: 'prp2',
          },
        }),
      ]);
      repo.incrementBaseSchemaVersion.mockResolvedValue(4);

      const deleted = await service.deleteProperty(
        makeUser(),
        makeWorkspace(),
        {
          pageId: BASE_PAGE_ID,
          propertyId: 'prp2',
        },
      );

      expect(repo.softDeleteProperty).toHaveBeenCalledWith(
        BASE_PAGE_ID,
        'prp2',
        expect.anything(),
      );
      expect(repo.scrubPropertyFromRows).toHaveBeenCalledWith(
        BASE_PAGE_ID,
        'prp2',
        expect.anything(),
      );
      expect(repo.updateView).toHaveBeenCalledWith(
        BASE_PAGE_ID,
        VIEW_ID,
        {
          config: {
            columnOrder: ['prp1'],
            columnWidths: { prp1: 220 },
            hiddenPropertyIds: [],
            filters: [],
            sorts: [],
            groupByPropertyId: null,
          },
        },
        expect.anything(),
      );
      expect(deleted).toEqual({
        deletedPropertyId: 'prp2',
        baseSchemaVersion: 4,
      });
      expect(realtimePublisher.publishBaseEvent).toHaveBeenCalledWith(
        expect.objectContaining({
          event: 'base:property:deleted',
          pageId: BASE_PAGE_ID,
          baseSchemaVersion: 4,
        }),
      );
    });

    it('rejects relation property pointing to a non-existent or non-base page and canonicalizes valid target base UUID', async () => {
      const { service, repo, accessService } = createSubject();
      const targetBaseId = '01950000-0000-7000-8000-000000000055';
      accessService.requireEditAccess.mockResolvedValue({
        page: makeBasePage(),
        hasRestriction: false,
      });
      repo.findAlivePropertiesByPageId.mockResolvedValue([makeProperty()]);

      // Non-base target page -> BadRequestException
      repo.findPageByIdOrSlugId.mockResolvedValueOnce(
        makeBasePage({ id: targetBaseId, isBase: false }),
      );
      await expect(
        service.createProperty(makeUser(), makeWorkspace(), {
          pageId: BASE_PAGE_ID,
          name: 'Epic',
          type: 'relation',
          typeOptions: { targetPageId: 'epicSlug01' },
        }),
      ).rejects.toThrow(BadRequestException);

      // Valid base target page -> canonicalizes slugId to UUID
      repo.findPageByIdOrSlugId.mockResolvedValueOnce(
        makeBasePage({ id: targetBaseId, slugId: 'epicSlug01', isBase: true }),
      );
      const created = await service.createProperty(
        makeUser(),
        makeWorkspace(),
        {
          pageId: BASE_PAGE_ID,
          name: 'Epic',
          type: 'relation',
          typeOptions: { targetPageId: 'epicSlug01', allowMultiple: false },
        },
      );
      expect(created.property.typeOptions).toEqual({
        targetPageId: targetBaseId,
        allowMultiple: false,
        syncedPropertyId: null,
      });
    });

    it('rejects self-referencing formula property creation (#CYCLE!) and move with inverted anchors', async () => {
      const { service, repo, accessService, formulaEngine } = createSubject();
      const p1 = makeProperty({ id: 'prp1', position: 'a0' });
      const p2 = makeProperty({
        id: 'prp2',
        name: 'Col 2',
        position: 'a1',
        isPrimary: false,
      });
      const p3 = makeProperty({
        id: 'prp3',
        name: 'Col 3',
        position: 'a2',
        isPrimary: false,
      });

      accessService.requireEditAccess.mockResolvedValue({
        page: makeBasePage(),
        hasRestriction: false,
      });
      repo.findAlivePropertiesByPageId.mockResolvedValue([p1, p2, p3]);
      formulaEngine.parseAndValidate.mockReturnValue({
        valid: true,
        referencedPropertyNames: ['Mirror'],
      });

      await expect(
        service.createProperty(makeUser(), makeWorkspace(), {
          pageId: BASE_PAGE_ID,
          name: 'Mirror',
          type: 'formula',
          typeOptions: { expression: 'prop("Mirror")' },
        }),
      ).rejects.toThrow(BadRequestException);

      repo.findAlivePropertyById.mockResolvedValue(p3);
      await expect(
        service.moveProperty(makeUser(), makeWorkspace(), {
          pageId: BASE_PAGE_ID,
          propertyId: 'prp3',
          afterPropertyId: 'prp2',
          beforePropertyId: 'prp1',
        }),
      ).rejects.toThrow(BadRequestException);
    });

    it('passes pre-normalized choice IDs to coerceColumnCells and remaps any non-canonical choice IDs in rowPatches to match persisted options', async () => {
      const { service, repo, accessService, cellCoercer } = createSubject();
      const textProp = makeProperty({
        id: 'prp000000002',
        name: 'Tags',
        type: 'text',
        isPrimary: false,
      });

      accessService.requireEditAccess.mockResolvedValue({
        page: makeBasePage(),
        hasRestriction: false,
      });
      repo.findAlivePropertiesByPageId.mockResolvedValue([
        makeProperty(),
        textProp,
      ]);
      repo.findAlivePropertyById.mockResolvedValue(textProp);
      repo.findAliveRowsCellsByPageId.mockResolvedValue([
        { id: 'row-1', cells: { prp000000002: 'Frontend, Backend' } },
        { id: 'row-2', cells: { prp000000002: 'Backend' } },
      ]);

      let preNormalizedFrontendId = '';
      cellCoercer.coerceColumnCells.mockImplementation((params: any) => {
        const incomingOpts = params.nextTypeOptions?.options ?? [];
        preNormalizedFrontendId = incomingOpts[0]?.id;
        return {
          updatedTypeOptions: {
            options: [
              ...incomingOpts,
              // Simulate a non-canonical short option ID returned during coercion
              { id: 'opt1', name: 'Backend', color: 'green' },
            ],
          },
          rowPatches: [
            {
              rowId: 'row-1',
              patch: [preNormalizedFrontendId, 'opt1'],
            },
            {
              rowId: 'row-2',
              patch: 'opt1',
            },
          ],
        };
      });

      repo.updateProperty.mockImplementation(
        async (_pageId: string, _propId: string, patch: any) => ({
          ...textProp,
          type: patch.type,
          typeOptions: patch.typeOptions,
          schemaVersion: 2,
        }),
      );

      const res = await service.updateProperty(makeUser(), makeWorkspace(), {
        pageId: BASE_PAGE_ID,
        propertyId: 'prp000000002',
        type: 'multi_select',
        typeOptions: {
          options: [{ id: 'draft-1', name: 'Frontend', color: 'blue' }],
        },
      });

      expect(preNormalizedFrontendId).toMatch(/^opt[0-9a-z]{9}$/);
      const persistedOptions = (res.property.typeOptions as any).options;
      expect(persistedOptions).toHaveLength(2);
      const frontendOpt = persistedOptions.find(
        (o: any) => o.name === 'Frontend',
      );
      const backendOpt = persistedOptions.find(
        (o: any) => o.name === 'Backend',
      );
      expect(frontendOpt.id).toBe(preNormalizedFrontendId);
      expect(backendOpt.id).toMatch(/^opt[0-9a-z]{9}$/);

      expect(repo.applyColumnCellPatches).toHaveBeenCalledWith(
        BASE_PAGE_ID,
        'prp000000002',
        [
          {
            rowId: 'row-1',
            patch: [frontendOpt.id, backendOpt.id],
          },
          {
            rowId: 'row-2',
            patch: backendOpt.id,
          },
        ],
        USER_ID,
        expect.anything(),
      );
    });
  });
});
