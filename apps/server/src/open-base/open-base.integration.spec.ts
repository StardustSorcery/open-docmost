import { randomUUID } from 'node:crypto';
import { parse as parseCookie } from 'cookie';
import { CacheModule } from '@nestjs/cache-manager';
import { Module, ValidationPipe } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { EventEmitter2, EventEmitterModule } from '@nestjs/event-emitter';
import {
  FastifyAdapter,
  NestFastifyApplication,
} from '@nestjs/platform-fastify';
import { Test, TestingModule } from '@nestjs/testing';
import { generateJitteredKeyBetween } from 'fractional-indexing-jittered';
import { KYSELY_MODULE_CONNECTION_TOKEN } from 'nestjs-kysely';
import { DatabaseModule } from '@docmost/db/database.module';
import { PageListener } from '@docmost/db/listeners/page.listener';
import { PageRepo } from '@docmost/db/repos/page/page.repo';
import { SpaceMemberRepo } from '@docmost/db/repos/space/space-member.repo';
import { WatcherRepo } from '@docmost/db/repos/watcher/watcher.repo';
import type { User, Workspace } from '@docmost/db/types/entity.types';
import type { KyselyDB } from '@docmost/db/types/kysely.types';
import { generateSlugId } from '../common/helpers';
import { SpaceRole, UserRole } from '../common/helpers/types/permission';
import { TransformHttpResponseInterceptor } from '../common/interceptors/http-response.interceptor';
import { TokenService } from '../core/auth/services/token.service';
import { JwtStrategy } from '../core/auth/strategies/jwt.strategy';
import { TokenModule } from '../core/auth/token.module';
import { CaslModule } from '../core/casl/casl.module';
import { PageAccessModule } from '../core/page/page-access/page-access.module';
import { PageModule } from '../core/page/page.module';
import { PageService } from '../core/page/services/page.service';
import { PublicSpaceModule } from '../core/public-space/public-space.module';
import { PublicSpaceService } from '../core/public-space/public-space.service';
import { SessionActivityService } from '../core/session/session-activity.service';
import { ShareModule } from '../core/share/share.module';
import { ShareService } from '../core/share/share.service';
import { SpaceModule } from '../core/space/space.module';
import { WatcherService } from '../core/watcher/watcher.service';
import { WorkspaceModule } from '../core/workspace/workspace.module';
import { WorkspaceService } from '../core/workspace/services/workspace.service';
import { NoopAuditModule } from '../integrations/audit/audit.module';
import { EnvironmentModule } from '../integrations/environment/environment.module';
import type { SelectPropertyOptions } from './open-base.interfaces';
import { OpenBaseModule } from './open-base.module';

@Module({
  providers: [
    {
      provide: PageService,
      inject: [
        PageRepo,
        KYSELY_MODULE_CONNECTION_TOKEN(),
        EventEmitter2,
        WatcherRepo,
        SpaceMemberRepo,
      ],
      useFactory: (
        pageRepo: PageRepo,
        db: KyselyDB,
        eventEmitter: EventEmitter2,
        watcherRepo: WatcherRepo,
        spaceMemberRepo: SpaceMemberRepo,
      ) =>
        new PageService(
          pageRepo,
          null as any,
          null as any,
          db,
          null as any,
          { add: async () => undefined } as any,
          { add: async () => undefined } as any,
          { add: async () => undefined } as any,
          eventEmitter,
          null as any,
          new WatcherService(watcherRepo, spaceMemberRepo),
          null as any,
          null as any,
          null as any,
          null as any,
          null as any,
          null as any,
          null as any,
        ),
    },
  ],
  exports: [PageService],
})
class TestPageModule {}

@Module({
  providers: [
    {
      provide: ShareService,
      useValue: {
        isSharingAllowed: async () => true,
      },
    },
  ],
  exports: [ShareService],
})
class TestShareModule {}

@Module({
  providers: [{ provide: PublicSpaceService, useValue: {} }],
  exports: [PublicSpaceService],
})
class TestPublicSpaceModule {}

@Module({
  providers: [{ provide: SpaceModule, useValue: {} }],
})
class TestSpaceModule {}

@Module({
  providers: [{ provide: WorkspaceService, useValue: {} }],
  exports: [WorkspaceService],
})
class TestWorkspaceModule {}

describe('OpenBaseModule PostgreSQL Integration (Real Kysely SQL)', () => {
  let app: NestFastifyApplication;
  let db: KyselyDB;
  let tokenService: TokenService;
  let sessionJwt: string;

  const workspaceId = randomUUID();
  const userId = randomUUID();
  const sessionId = randomUUID();
  const spaceId = randomUUID();

  let workspaceRecord: Workspace;
  let userRecord: User;

  beforeAll(async () => {
    const moduleRef: TestingModule = await Test.createTestingModule({
      imports: [
        EnvironmentModule,
        CacheModule.register({ isGlobal: true }),
        DatabaseModule,
        EventEmitterModule.forRoot(),
        NoopAuditModule,
        CaslModule,
        PageAccessModule,
        TokenModule,
        OpenBaseModule,
      ],
      providers: [
        JwtStrategy,
        {
          provide: SessionActivityService,
          useValue: { trackActivity: jest.fn() },
        },
      ],
    })
      .overrideProvider(PageListener)
      .useValue({})
      .overrideModule(PageModule)
      .useModule(TestPageModule)
      .overrideModule(ShareModule)
      .useModule(TestShareModule)
      .overrideModule(PublicSpaceModule)
      .useModule(TestPublicSpaceModule)
      .overrideModule(SpaceModule)
      .useModule(TestSpaceModule)
      .overrideModule(WorkspaceModule)
      .useModule(TestWorkspaceModule)
      .compile();

    db = moduleRef.get<KyselyDB>(KYSELY_MODULE_CONNECTION_TOKEN(), {
      strict: false,
    });
    tokenService = moduleRef.get<TokenService>(TokenService);

    // Seed an isolated real workspace, user, session, space, and space_member in PostgreSQL
    workspaceRecord = (await db
      .insertInto('workspaces')
      .values({
        id: workspaceId,
        name: 'OpenBase Integration Test Workspace',
        hostname: `open-base-int-${workspaceId.slice(0, 8)}`,
        defaultRole: UserRole.MEMBER,
      })
      .returningAll()
      .executeTakeFirstOrThrow()) as unknown as Workspace;

    userRecord = (await db
      .insertInto('users')
      .values({
        id: userId,
        name: 'Integration Tester',
        email: `tester-${userId.slice(0, 8)}@example.com`,
        role: UserRole.ADMIN,
        workspaceId,
      })
      .returningAll()
      .executeTakeFirstOrThrow()) as unknown as User;

    await db
      .insertInto('userSessions')
      .values({
        id: sessionId,
        userId,
        workspaceId,
        expiresAt: new Date(Date.now() + 3_600_000),
      })
      .execute();

    await db
      .insertInto('spaces')
      .values({
        id: spaceId,
        name: 'Product Space',
        slug: `product-${spaceId.slice(0, 8)}`,
        visibility: 'private',
        defaultRole: SpaceRole.WRITER,
        creatorId: userId,
        workspaceId,
      })
      .execute();

    await db
      .insertInto('spaceMembers')
      .values({
        userId,
        spaceId,
        role: SpaceRole.ADMIN,
        addedById: userId,
      })
      .execute();

    sessionJwt = await tokenService.generateAccessToken(userRecord, sessionId);

    const adapter = new FastifyAdapter();
    adapter.getInstance().addHook('onRequest', async (req: any) => {
      req.cookies = req.headers?.cookie ? parseCookie(req.headers.cookie) : {};
      req.workspace = workspaceRecord;
      req.workspaceId = workspaceId;
      if (req.raw) {
        req.raw.workspace = workspaceRecord;
        req.raw.workspaceId = workspaceId;
      }
    });

    app = moduleRef.createNestApplication<NestFastifyApplication>(adapter);
    app.setGlobalPrefix('api');
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        transform: true,
      }),
    );
    app.useGlobalInterceptors(
      new TransformHttpResponseInterceptor(app.get(Reflector)),
    );
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
  });

  afterAll(async () => {
    if (db) {
      try {
        await db
          .deleteFrom('shares')
          .where('workspaceId', '=', workspaceId)
          .execute();
        await db
          .deleteFrom('baseRows')
          .where('workspaceId', '=', workspaceId)
          .execute();
        await db
          .deleteFrom('baseViews')
          .where('workspaceId', '=', workspaceId)
          .execute();
        await db
          .deleteFrom('baseProperties')
          .where('workspaceId', '=', workspaceId)
          .execute();
        await db
          .deleteFrom('pages')
          .where('workspaceId', '=', workspaceId)
          .execute();
        await db
          .deleteFrom('spaceMembers')
          .where('spaceId', '=', spaceId)
          .execute();
        await db
          .deleteFrom('spaces')
          .where('workspaceId', '=', workspaceId)
          .execute();
        await db
          .deleteFrom('userSessions')
          .where('workspaceId', '=', workspaceId)
          .execute();
        await db
          .deleteFrom('users')
          .where('workspaceId', '=', workspaceId)
          .execute();
        await db
          .deleteFrom('workspaces')
          .where('id', '=', workspaceId)
          .execute();
      } finally {
        await db.destroy();
      }
    }
    if (app) {
      await app.close();
    }
  });

  it('executes createBase, property creation & column type coercion, createRow, updateCells via jsonb_set_many, queryRows with base_cell_* SQL pushdown + formulas, and RFC 4180 exportCsv end-to-end', async () => {
    const authHeaders = {
      cookie: `authToken=${sessionJwt}`,
    };

    // 1. POST /api/bases/create (default table template)
    const createRes = await app.inject({
      method: 'POST',
      url: '/api/bases/create',
      headers: authHeaders,
      payload: {
        spaceId,
        title: 'Q4 Product Roadmap',
        icon: '🚀',
      },
    });
    expect(createRes.statusCode).toBe(200);
    const createdBase = createRes.json().data;
    expect(createdBase.id).toEqual(expect.any(String));
    expect(createdBase.isBase).toBe(true);
    expect(createdBase.properties).toHaveLength(3);
    expect(createdBase.views).toHaveLength(1);

    const basePageId: string = createdBase.id;
    const titleProp = createdBase.properties.find(
      (p: any) => p.name === 'Title',
    );
    const statusProp = createdBase.properties.find(
      (p: any) => p.name === 'Status',
    );
    const notesProp = createdBase.properties.find(
      (p: any) => p.name === 'Notes',
    );
    expect(titleProp.isPrimary).toBe(true);
    const doneOption = statusProp.typeOptions.options.find(
      (o: any) => o.name === 'Done',
    );
    const inProgressOption = statusProp.typeOptions.options.find(
      (o: any) => o.name === 'In progress',
    );

    // Delete the initial seeded blank row so our assertions start from a known set
    const initialRowsRes = await app.inject({
      method: 'POST',
      url: '/api/bases/rows/query',
      headers: authHeaders,
      payload: { pageId: basePageId },
    });
    expect(initialRowsRes.statusCode).toBe(200);
    const initialRows = initialRowsRes.json().data.rows;
    expect(initialRows).toHaveLength(1);

    const delSeedRes = await app.inject({
      method: 'POST',
      url: '/api/bases/rows/delete',
      headers: authHeaders,
      payload: {
        pageId: basePageId,
        rowIds: [initialRows[0].id],
      },
    });
    expect(delSeedRes.statusCode).toBe(200);
    expect(delSeedRes.json().data.deletedCount).toBe(1);

    // 2. Create a Text property "EffortRaw" (which we'll populate with formatted numeric strings and then coerce to Number!),
    //    a Checkbox property "Shipped", a Multi-select property "Tags", and a Formula property "Summary"
    const effortPropRes = await app.inject({
      method: 'POST',
      url: '/api/bases/properties/create',
      headers: authHeaders,
      payload: {
        pageId: basePageId,
        name: 'Effort',
        type: 'text',
      },
    });
    expect(effortPropRes.statusCode).toBe(200);
    const effortPropId: string = effortPropRes.json().data.property.id;

    const shippedPropRes = await app.inject({
      method: 'POST',
      url: '/api/bases/properties/create',
      headers: authHeaders,
      payload: {
        pageId: basePageId,
        name: 'Shipped',
        type: 'checkbox',
      },
    });
    expect(shippedPropRes.statusCode).toBe(200);
    const shippedPropId: string = shippedPropRes.json().data.property.id;

    const tagsPropRes = await app.inject({
      method: 'POST',
      url: '/api/bases/properties/create',
      headers: authHeaders,
      payload: {
        pageId: basePageId,
        name: 'Tags',
        type: 'multi_select',
        typeOptions: {
          options: [
            { id: 'temp-core', name: 'Core', color: 'blue' },
            { id: 'temp-ux', name: 'UX', color: 'purple' },
          ],
        },
      },
    });
    expect(tagsPropRes.statusCode).toBe(200);
    const tagsProp = tagsPropRes.json().data.property;
    const tagsOptions = (tagsProp.typeOptions as SelectPropertyOptions).options;
    const coreTagId = tagsOptions.find((o) => o.name === 'Core')!.id;
    const uxTagId = tagsOptions.find((o) => o.name === 'UX')!.id;

    // 3. Create 3 rows with real PostgreSQL inserts
    const row1Res = await app.inject({
      method: 'POST',
      url: '/api/bases/rows/create',
      headers: authHeaders,
      payload: {
        pageId: basePageId,
        cells: {
          [titleProp.id]: 'Database Table Engine',
          [statusProp.id]: doneOption.id,
          [notesProp.id]: 'Clean-room SQL, "RFC 4180" ready',
          [effortPropId]: '1,200',
          [shippedPropId]: true,
          [tagsProp.id]: [coreTagId],
        },
      },
    });
    expect(row1Res.statusCode).toBe(200);
    const row1Id: string = row1Res.json().data.row.id;

    const row2Res = await app.inject({
      method: 'POST',
      url: '/api/bases/rows/create',
      headers: authHeaders,
      payload: {
        pageId: basePageId,
        cells: {
          [titleProp.id]: 'Kanban Board View',
          [statusProp.id]: inProgressOption.id,
          [notesProp.id]: 'Board drag & drop',
          [effortPropId]: '450',
          [shippedPropId]: false,
          [tagsProp.id]: [coreTagId, uxTagId],
        },
      },
    });
    expect(row2Res.statusCode).toBe(200);
    const row2Id: string = row2Res.json().data.row.id;

    const row3Res = await app.inject({
      method: 'POST',
      url: '/api/bases/rows/create',
      headers: authHeaders,
      payload: {
        pageId: basePageId,
        cells: {
          [titleProp.id]: 'Draft Idea',
          [effortPropId]: 'not-a-number',
          [shippedPropId]: false,
        },
      },
    });
    expect(row3Res.statusCode).toBe(200);
    const row3Id: string = row3Res.json().data.row.id;

    // 4. Coerce "Effort" column from 'text' -> 'number' (verifying real jsonb_set_many coercion in PostgreSQL!)
    const coerceRes = await app.inject({
      method: 'POST',
      url: '/api/bases/properties/update',
      headers: authHeaders,
      payload: {
        pageId: basePageId,
        propertyId: effortPropId,
        type: 'number',
        typeOptions: { format: 'plain' },
      },
    });
    expect(coerceRes.statusCode).toBe(200);
    expect(coerceRes.json().data.property.type).toBe('number');
    expect(coerceRes.json().data.coercedRowCount).toBe(3);

    // 5. Add a Formula column referencing coerced numeric Effort + Title + Status
    const formulaPropRes = await app.inject({
      method: 'POST',
      url: '/api/bases/properties/create',
      headers: authHeaders,
      payload: {
        pageId: basePageId,
        name: 'Tier',
        type: 'formula',
        typeOptions: {
          expression:
            'if(empty(prop("Effort")), "Unscoped", if(prop("Effort") >= 800, concat("XL: ", prop("Title")), "Standard"))',
        },
      },
    });
    expect(formulaPropRes.statusCode).toBe(200);
    const formulaPropId: string = formulaPropRes.json().data.property.id;

    // 6. Patch cells via POST /api/bases/rows/update-cells (`jsonb_set_many`, including null key deletion)
    const patchRes = await app.inject({
      method: 'POST',
      url: '/api/bases/rows/update-cells',
      headers: authHeaders,
      payload: {
        pageId: basePageId,
        rowId: row2Id,
        cells: {
          [effortPropId]: 900,
          [notesProp.id]: null,
        },
      },
    });
    expect(patchRes.statusCode).toBe(200);
    const patchedRow2 = patchRes.json().data.row;
    expect(patchedRow2.cells[effortPropId]).toBe(900);
    expect(patchedRow2.cells[notesProp.id]).toBeUndefined();
    expect(patchedRow2.computedCells[formulaPropId]).toBe(
      'XL: Kanban Board View',
    );

    // 7. Query rows with `base_cell_numeric`, `base_cell_array` (`jsonb_exists_any`), and sort pushdown in real PostgreSQL!
    const queryRes = await app.inject({
      method: 'POST',
      url: '/api/bases/rows/query',
      headers: authHeaders,
      payload: {
        pageId: basePageId,
        filters: [
          {
            id: 'f-num',
            propertyId: effortPropId,
            operator: 'gte',
            value: 500,
          },
          {
            id: 'f-tags',
            propertyId: tagsProp.id,
            operator: 'is_any_of',
            value: [coreTagId],
          },
        ],
        filterConjunction: 'and',
        sorts: [{ propertyId: effortPropId, direction: 'asc' }],
      },
    });
    expect(queryRes.statusCode).toBe(200);
    const queryData = queryRes.json().data;
    expect(queryData.totalCount).toBe(2);
    expect(queryData.rows.map((r: any) => r.id)).toEqual([row2Id, row1Id]);
    expect(queryData.rows[0].computedCells[formulaPropId]).toBe(
      'XL: Kanban Board View',
    );
    expect(queryData.rows[1].computedCells[formulaPropId]).toBe(
      'XL: Database Table Engine',
    );

    // Also verify row3's invalid numeric string was cleanly coerced to null (key deleted) and evaluates "Unscoped"
    const row3QueryRes = await app.inject({
      method: 'POST',
      url: '/api/bases/rows/query',
      headers: authHeaders,
      payload: {
        pageId: basePageId,
        rowId: row3Id,
      },
    });
    expect(row3QueryRes.statusCode).toBe(200);
    expect(
      row3QueryRes.json().data.rows[0].cells[effortPropId],
    ).toBeUndefined();
    expect(row3QueryRes.json().data.rows[0].computedCells[formulaPropId]).toBe(
      'Unscoped',
    );

    // 8. Export CSV via POST /api/bases/export-csv (@SkipTransform() raw RFC 4180 text/csv)
    const csvRes = await app.inject({
      method: 'POST',
      url: '/api/bases/export-csv',
      headers: authHeaders,
      payload: {
        pageId: basePageId,
        visiblePropertyIds: [
          titleProp.id,
          statusProp.id,
          notesProp.id,
          effortPropId,
          formulaPropId,
        ],
        sorts: [{ propertyId: titleProp.id, direction: 'asc' }],
      },
    });
    expect(csvRes.statusCode).toBe(200);
    expect(csvRes.headers['content-type']).toContain('text/csv');
    expect(csvRes.headers['content-disposition']).toContain('attachment;');
    expect(csvRes.headers['content-disposition']).toContain(
      'Q4%20Product%20Roadmap.csv',
    );

    const csvBody = csvRes.body;
    expect(csvBody).toContain('\r\n');
    const csvLines = csvBody.trim().split('\r\n');
    expect(csvLines[0]).toBe('Title,Status,Notes,Effort,Tier');
    expect(csvLines).toHaveLength(4); // Header + 3 rows
    expect(csvLines[1]).toBe(
      'Database Table Engine,Done,"Clean-room SQL, ""RFC 4180"" ready",1200,XL: Database Table Engine',
    );
    expect(csvLines[2]).toBe('Draft Idea,,,,Unscoped');
    expect(csvLines[3]).toBe(
      'Kanban Board View,In progress,,900,XL: Kanban Board View',
    );
  });

  it('converts an existing empty page into a Kanban base via POST /api/bases/convert', async () => {
    const authHeaders = {
      cookie: `authToken=${sessionJwt}`,
    };

    const emptyPage = await db
      .insertInto('pages')
      .values({
        slugId: generateSlugId(),
        title: 'Sprint Board',
        position: generateJitteredKeyBetween('a0', null),
        spaceId,
        creatorId: userId,
        lastUpdatedById: userId,
        workspaceId,
        isBase: false,
      })
      .returningAll()
      .executeTakeFirstOrThrow();

    const convertRes = await app.inject({
      method: 'POST',
      url: '/api/bases/convert',
      headers: authHeaders,
      payload: {
        pageId: emptyPage.id,
        template: 'kanban',
      },
    });

    expect(convertRes.statusCode).toBe(200);
    const converted = convertRes.json().data;
    expect(converted.id).toBe(emptyPage.id);
    expect(converted.isBase).toBe(true);
    expect(converted.views.map((v: any) => v.type)).toEqual(['board', 'table']);
    expect(converted.properties.map((p: any) => p.name)).toEqual([
      'Title',
      'Status',
      'Assignee',
    ]);

    const infoRes = await app.inject({
      method: 'POST',
      url: '/api/bases/info',
      headers: authHeaders,
      payload: {
        pageId: emptyPage.slugId,
      },
    });
    expect(infoRes.statusCode).toBe(200);
    expect(infoRes.json().data.page.id).toBe(emptyPage.id);
    expect(infoRes.json().data.page.isBase).toBe(true);
  });

  it('executes per-row rich-text body page lifecycle in real PostgreSQL: "__" hygiene, concurrent FOR UPDATE ensure-page, coercion/delete/CSV preservation, convert guard, page-content & by-body-page, bidirectional title & hasContent sync, and deleteRows soft-delete cascade', async () => {
    const authHeaders = {
      cookie: `authToken=${sessionJwt}`,
    };
    const pageRepo = app.get(PageRepo);

    // 1. Create a fresh Base
    const createBaseRes = await app.inject({
      method: 'POST',
      url: '/api/bases/create',
      headers: authHeaders,
      payload: {
        spaceId,
        title: 'Engineering RFC Tracker',
      },
    });
    expect(createBaseRes.statusCode).toBe(200);
    const base = createBaseRes.json().data;
    const basePageId: string = base.id;
    const titleProp = base.properties.find((p: any) => p.isPrimary);
    const notesProp = base.properties.find((p: any) => p.name === 'Notes');

    // Add a text column "Estimate" (to coerce to number) and a formula column "Heading"
    const estPropRes = await app.inject({
      method: 'POST',
      url: '/api/bases/properties/create',
      headers: authHeaders,
      payload: { pageId: basePageId, name: 'Estimate', type: 'text' },
    });
    expect(estPropRes.statusCode).toBe(200);
    const estPropId: string = estPropRes.json().data.property.id;

    const formulaPropRes = await app.inject({
      method: 'POST',
      url: '/api/bases/properties/create',
      headers: authHeaders,
      payload: {
        pageId: basePageId,
        name: 'Heading',
        type: 'formula',
        typeOptions: { expression: 'concat("RFC: ", prop("Title"))' },
      },
    });
    expect(formulaPropRes.statusCode).toBe(200);
    const formulaPropId: string = formulaPropRes.json().data.property.id;

    // 2. Reject reserved "__" keys on client rows/create, rows/update-cells, and rows/move
    const badCreateRes = await app.inject({
      method: 'POST',
      url: '/api/bases/rows/create',
      headers: authHeaders,
      payload: {
        pageId: basePageId,
        cells: {
          [titleProp.id]: 'Sneaky Row',
          __pageId: randomUUID(),
        },
      },
    });
    expect(badCreateRes.statusCode).toBe(400);

    // Create a valid row
    const rowRes = await app.inject({
      method: 'POST',
      url: '/api/bases/rows/create',
      headers: authHeaders,
      payload: {
        pageId: basePageId,
        cells: {
          [titleProp.id]: 'Per-Row Rich-Text Pages',
          [notesProp.id]: 'Temporary scratch column',
          [estPropId]: '42',
        },
      },
    });
    expect(rowRes.statusCode).toBe(200);
    const rowId: string = rowRes.json().data.row.id;
    expect(rowRes.json().data.row.bodyPage).toBeNull();

    const badUpdateRes = await app.inject({
      method: 'POST',
      url: '/api/bases/rows/update-cells',
      headers: authHeaders,
      payload: {
        pageId: basePageId,
        rowId,
        cells: { __pageId: randomUUID() },
      },
    });
    expect(badUpdateRes.statusCode).toBe(400);

    const badMoveRes = await app.inject({
      method: 'POST',
      url: '/api/bases/rows/move',
      headers: authHeaders,
      payload: {
        pageId: basePageId,
        rowId,
        afterRowId: null,
        groupPatch: { __secret: 'nope' },
      },
    });
    expect(badMoveRes.statusCode).toBe(400);

    // 3. Concurrent POST /api/bases/rows/ensure-page (FOR UPDATE row lock guarantees strictly 1 child page)
    const [ensureA, ensureB] = await Promise.all([
      app.inject({
        method: 'POST',
        url: '/api/bases/rows/ensure-page',
        headers: authHeaders,
        payload: { pageId: basePageId, rowId },
      }),
      app.inject({
        method: 'POST',
        url: '/api/bases/rows/ensure-page',
        headers: authHeaders,
        payload: { pageId: basePageId, rowId },
      }),
    ]);
    expect(ensureA.statusCode).toBe(200);
    expect(ensureB.statusCode).toBe(200);
    const dataA = ensureA.json().data;
    const dataB = ensureB.json().data;
    expect(dataA.page.id).toBe(dataB.page.id);
    expect([dataA.created, dataB.created].sort()).toEqual([false, true]);

    const bodyPageId: string = dataA.page.id;
    const bodyPageSlugId: string = dataA.page.slugId;

    const childPagesInDb = await db
      .selectFrom('pages')
      .selectAll()
      .where('parentPageId', '=', basePageId)
      .where('deletedAt', 'is', null)
      .execute();
    expect(childPagesInDb).toHaveLength(1);
    expect(childPagesInDb[0].id).toBe(bodyPageId);
    expect(childPagesInDb[0].isBase).toBe(false);
    expect(childPagesInDb[0].spaceId).toBe(spaceId);
    expect(childPagesInDb[0].workspaceId).toBe(workspaceId);
    expect(childPagesInDb[0].title).toBe('Per-Row Rich-Text Pages');

    // 4. Reject converting a row body page into a Base via POST /api/bases/convert
    const convertBodyPageRes = await app.inject({
      method: 'POST',
      url: '/api/bases/convert',
      headers: authHeaders,
      payload: { pageId: bodyPageId, template: 'table' },
    });
    expect(convertBodyPageRes.statusCode).toBe(400);
    expect(convertBodyPageRes.json().message).toContain(
      'Cannot convert a base row body page into a base',
    );

    // 5. Preserve cells["__pageId"] across column type coercion, property deletion, queryRows, and CSV export
    const coerceEstRes = await app.inject({
      method: 'POST',
      url: '/api/bases/properties/update',
      headers: authHeaders,
      payload: {
        pageId: basePageId,
        propertyId: estPropId,
        type: 'number',
      },
    });
    expect(coerceEstRes.statusCode).toBe(200);

    const deleteNotesRes = await app.inject({
      method: 'POST',
      url: '/api/bases/properties/delete',
      headers: authHeaders,
      payload: {
        pageId: basePageId,
        propertyId: notesProp.id,
      },
    });
    expect(deleteNotesRes.statusCode).toBe(200);

    const queryAfterSchemaMutations = await app.inject({
      method: 'POST',
      url: '/api/bases/rows/query',
      headers: authHeaders,
      payload: { pageId: basePageId, rowId },
    });
    expect(queryAfterSchemaMutations.statusCode).toBe(200);
    const queriedRow = queryAfterSchemaMutations.json().data.rows[0];
    expect(queriedRow.cells.__pageId).toBe(bodyPageId);
    expect(queriedRow.cells[estPropId]).toBe(42);
    expect(queriedRow.cells[notesProp.id]).toBeUndefined();
    expect(queriedRow.bodyPage).toEqual({
      id: bodyPageId,
      slugId: bodyPageSlugId,
      hasContent: false,
    });

    const csvRes = await app.inject({
      method: 'POST',
      url: '/api/bases/export-csv',
      headers: authHeaders,
      payload: { pageId: basePageId },
    });
    expect(csvRes.statusCode).toBe(200);
    expect(csvRes.body).not.toContain(bodyPageId);
    expect(csvRes.body).not.toContain('__pageId');

    // 6. Bidirectional title sync & hasContent flag transition
    // 6a. Row Title update -> updates child pages.title in PostgreSQL
    const renameFromRowRes = await app.inject({
      method: 'POST',
      url: '/api/bases/rows/update-cells',
      headers: authHeaders,
      payload: {
        pageId: basePageId,
        rowId,
        cells: { [titleProp.id]: 'Synced Title From Grid' },
      },
    });
    expect(renameFromRowRes.statusCode).toBe(200);
    const updatedChildPage1 = await db
      .selectFrom('pages')
      .select(['title'])
      .where('id', '=', bodyPageId)
      .executeTakeFirstOrThrow();
    expect(updatedChildPage1.title).toBe('Synced Title From Grid');

    // 6b. Child page title & body content update (without workspaceId in updatePageData, matching PageService.update / Hocuspocus) -> updates base_rows.cells[titleProp.id] & sets hasContent = true
    await pageRepo.updatePage(
      {
        title: 'Synced Title From Full Page',
        textContent: 'Rich text specification body paragraph.',
        content: {
          type: 'doc',
          content: [
            {
              type: 'paragraph',
              content: [
                {
                  type: 'text',
                  text: 'Rich text specification body paragraph.',
                },
              ],
            },
          ],
        } as any,
      },
      bodyPageId,
    );

    // Allow async @OnEvent(EventName.PAGE_UPDATED) handler to settle
    await new Promise((resolve) => setTimeout(resolve, 50));

    const queryAfterPageEdit = await app.inject({
      method: 'POST',
      url: '/api/bases/rows/query',
      headers: authHeaders,
      payload: { pageId: basePageId, rowId },
    });
    expect(queryAfterPageEdit.statusCode).toBe(200);
    const syncedRow = queryAfterPageEdit.json().data.rows[0];
    expect(syncedRow.cells[titleProp.id]).toBe('Synced Title From Full Page');
    expect(syncedRow.computedCells[formulaPropId]).toBe(
      'RFC: Synced Title From Full Page',
    );
    expect(syncedRow.bodyPage).toEqual({
      id: bodyPageId,
      slugId: bodyPageSlugId,
      hasContent: true,
    });

    // 7. POST /api/bases/rows/page-content & POST /api/bases/rows/by-body-page (authenticated + public share)
    const contentRes = await app.inject({
      method: 'POST',
      url: '/api/bases/rows/page-content',
      headers: authHeaders,
      payload: { pageId: basePageId, rowId },
    });
    expect(contentRes.statusCode).toBe(200);
    expect(contentRes.json().data.page).toEqual(
      expect.objectContaining({
        id: bodyPageId,
        slugId: bodyPageSlugId,
        title: 'Synced Title From Full Page',
        hasContent: true,
        canOpenFullPage: true,
      }),
    );

    const byBodyRes = await app.inject({
      method: 'POST',
      url: '/api/bases/rows/by-body-page',
      headers: authHeaders,
      payload: { bodyPageId: bodyPageSlugId },
    });
    expect(byBodyRes.statusCode).toBe(200);
    expect(byBodyRes.json().data.found).toBe(true);
    expect(byBodyRes.json().data.basePage.id).toBe(basePageId);
    expect(byBodyRes.json().data.row.id).toBe(rowId);
    expect(byBodyRes.json().data.row.computedCells[formulaPropId]).toBe(
      'RFC: Synced Title From Full Page',
    );
    expect(byBodyRes.json().data.permissions.canEdit).toBe(true);

    // Ordinary unlinked subpage under the Base returns { found: false }
    const ordinarySubpage = await db
      .insertInto('pages')
      .values({
        slugId: generateSlugId(),
        title: 'Unlinked Child Page',
        position: generateJitteredKeyBetween('a0', null),
        parentPageId: basePageId,
        spaceId,
        creatorId: userId,
        lastUpdatedById: userId,
        workspaceId,
        isBase: false,
      })
      .returningAll()
      .executeTakeFirstOrThrow();

    const unlinkedByBodyRes = await app.inject({
      method: 'POST',
      url: '/api/bases/rows/by-body-page',
      headers: authHeaders,
      payload: { bodyPageId: ordinarySubpage.id },
    });
    expect(unlinkedByBodyRes.statusCode).toBe(200);
    expect(unlinkedByBodyRes.json().data).toEqual({ found: false });

    // Single-page public share (includeSubPages: false) vs subtree public share (includeSubPages: true)
    const singleShareKey = `shr-single-${randomUUID().slice(0, 8)}`;
    await db
      .insertInto('shares')
      .values({
        key: singleShareKey,
        pageId: basePageId,
        includeSubPages: false,
        searchIndexing: false,
        creatorId: userId,
        spaceId,
        workspaceId,
      })
      .execute();

    const pubSingleContentRes = await app.inject({
      method: 'POST',
      url: '/api/bases/rows/page-content',
      payload: { pageId: basePageId, rowId, shareId: singleShareKey },
    });
    expect(pubSingleContentRes.statusCode).toBe(200);
    expect(pubSingleContentRes.json().data.page.canOpenFullPage).toBe(false);

    const subtreeShareKey = `shr-tree-${randomUUID().slice(0, 8)}`;
    await db
      .insertInto('shares')
      .values({
        key: subtreeShareKey,
        pageId: basePageId,
        includeSubPages: true,
        searchIndexing: false,
        creatorId: userId,
        spaceId,
        workspaceId,
      })
      .execute();

    const pubTreeByBodyRes = await app.inject({
      method: 'POST',
      url: '/api/bases/rows/by-body-page',
      payload: { bodyPageId, shareId: subtreeShareKey },
    });
    expect(pubTreeByBodyRes.statusCode).toBe(200);
    expect(pubTreeByBodyRes.json().data.found).toBe(true);
    expect(pubTreeByBodyRes.json().data.permissions.canEdit).toBe(false);
    for (const member of pubTreeByBodyRes.json().data.workspaceMembers) {
      expect(member.email).toBeUndefined();
    }

    // 7b. Adding a page_access restriction on the child body page hides it from public share queries, page-content, and by-body-page
    await db
      .insertInto('pageAccess')
      .values({
        pageId: bodyPageId,
        accessLevel: 'private',
        spaceId,
        workspaceId,
        creatorId: userId,
      })
      .execute();

    const restrictedPubQuery = await app.inject({
      method: 'POST',
      url: '/api/bases/rows/query',
      payload: { pageId: basePageId, rowId, shareId: subtreeShareKey },
    });
    expect(restrictedPubQuery.statusCode).toBe(200);
    expect(restrictedPubQuery.json().data.rows[0].bodyPage).toBeNull();

    const restrictedPubContent = await app.inject({
      method: 'POST',
      url: '/api/bases/rows/page-content',
      payload: { pageId: basePageId, rowId, shareId: subtreeShareKey },
    });
    expect(restrictedPubContent.statusCode).toBe(200);
    expect(restrictedPubContent.json().data.page).toBeNull();

    const restrictedPubByBody = await app.inject({
      method: 'POST',
      url: '/api/bases/rows/by-body-page',
      payload: { bodyPageId, shareId: subtreeShareKey },
    });
    expect(restrictedPubByBody.statusCode).toBe(200);
    expect(restrictedPubByBody.json().data).toEqual({ found: false });

    await db
      .deleteFrom('pageAccess')
      .where('pageId', '=', bodyPageId)
      .execute();

    // 7c. Direct trash of child page sets row.bodyPage = null, and subsequent ensure-page lazily creates a fresh replacement child page
    await pageRepo.removePage(bodyPageId, userId, workspaceId);
    await new Promise((resolve) => setTimeout(resolve, 50));

    const queryAfterDirectTrash = await app.inject({
      method: 'POST',
      url: '/api/bases/rows/query',
      headers: authHeaders,
      payload: { pageId: basePageId, rowId },
    });
    expect(queryAfterDirectTrash.statusCode).toBe(200);
    expect(queryAfterDirectTrash.json().data.rows[0].bodyPage).toBeNull();

    const reEnsureRes = await app.inject({
      method: 'POST',
      url: '/api/bases/rows/ensure-page',
      headers: authHeaders,
      payload: { pageId: basePageId, rowId },
    });
    expect(reEnsureRes.statusCode).toBe(200);
    expect(reEnsureRes.json().data.created).toBe(true);
    const replacementBodyPageId: string = reEnsureRes.json().data.page.id;
    expect(replacementBodyPageId).not.toBe(bodyPageId);

    // 8. deleteRows cascades soft-delete (deleted_at IS NOT NULL) to linked child pages row
    const deleteRowRes = await app.inject({
      method: 'POST',
      url: '/api/bases/rows/delete',
      headers: authHeaders,
      payload: { pageId: basePageId, rowIds: [rowId] },
    });
    expect(deleteRowRes.statusCode).toBe(200);
    expect(deleteRowRes.json().data.deletedRowIds).toEqual([rowId]);

    const trashedChildPage = await db
      .selectFrom('pages')
      .select(['id', 'deletedAt'])
      .where('id', '=', replacementBodyPageId)
      .executeTakeFirstOrThrow();
    expect(trashedChildPage.deletedAt).not.toBeNull();

    // Unlinked child subpage under the Base was NOT touched by deleteRows
    const untouchedOrdinarySubpage = await db
      .selectFrom('pages')
      .select(['id', 'deletedAt'])
      .where('id', '=', ordinarySubpage.id)
      .executeTakeFirstOrThrow();
    expect(untouchedOrdinarySubpage.deletedAt).toBeNull();

    // Clean up test shares
    await db
      .deleteFrom('shares')
      .where('workspaceId', '=', workspaceId)
      .execute();
  });

  it('resolves 18 parallel POST /api/bases/rows/ensure-page requests on the same unlinked row via real PageService.create without connection pool deadlock', async () => {
    const authHeaders = { cookie: `authToken=${sessionJwt}` };

    const createBaseRes = await app.inject({
      method: 'POST',
      url: '/api/bases/create',
      headers: authHeaders,
      payload: {
        spaceId,
        title: 'Concurrency Pool Exhaustion Base',
      },
    });
    expect(createBaseRes.statusCode).toBe(200);
    const createdBase = createBaseRes.json().data;
    const basePageId: string = createdBase.id;
    const titleProp = createdBase.properties.find((p: any) => p.isPrimary);

    const createRowRes = await app.inject({
      method: 'POST',
      url: '/api/bases/rows/create',
      headers: authHeaders,
      payload: {
        pageId: basePageId,
        cells: { [titleProp.id]: 'High Concurrency Row' },
      },
    });
    expect(createRowRes.statusCode).toBe(200);
    const rowId: string = createRowRes.json().data.row.id;

    // 18 concurrent callers exceeds the default DATABASE_MAX_POOL (10), proving
    // PageService.create executes every SQL query strictly on the caller's trx!
    const concurrency = 18;
    let deadlockTimer: NodeJS.Timeout | undefined;
    const responses = await Promise.race([
      Promise.all(
        Array.from({ length: concurrency }, () =>
          app.inject({
            method: 'POST',
            url: '/api/bases/rows/ensure-page',
            headers: authHeaders,
            payload: { pageId: basePageId, rowId },
          }),
        ),
      ),
      new Promise<never>((_, reject) => {
        deadlockTimer = setTimeout(
          () =>
            reject(
              new Error(
                'Timed out waiting for parallel ensure-page calls (connection pool deadlock in PageService.create)',
              ),
            ),
          4000,
        );
      }),
    ]).finally(() => {
      if (deadlockTimer) clearTimeout(deadlockTimer);
    });

    expect(responses).toHaveLength(concurrency);
    for (const res of responses) {
      expect(res.statusCode).toBe(200);
    }

    const payloads = responses.map((r) => r.json().data);
    const createdTrueCount = payloads.filter((p) => p.created === true).length;
    const createdFalseCount = payloads.filter(
      (p) => p.created === false,
    ).length;
    expect(createdTrueCount).toBe(1);
    expect(createdFalseCount).toBe(concurrency - 1);

    const distinctBodyPageIds = new Set(payloads.map((p) => p.page.id));
    expect(distinctBodyPageIds.size).toBe(1);
  });
});
