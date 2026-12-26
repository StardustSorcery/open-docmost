import { randomUUID } from 'node:crypto';
import { parse as parseCookie } from 'cookie';
import { CacheModule } from '@nestjs/cache-manager';
import { Module, ValidationPipe } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { EventEmitterModule } from '@nestjs/event-emitter';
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
import type { User, Workspace } from '@docmost/db/types/entity.types';
import type {
  KyselyDB,
  KyselyTransaction,
} from '@docmost/db/types/kysely.types';
import { generateSlugId } from '../common/helpers';
import { SpaceRole, UserRole } from '../common/helpers/types/permission';
import { TransformHttpResponseInterceptor } from '../common/interceptors/http-response.interceptor';
import { TokenService } from '../core/auth/services/token.service';
import { JwtStrategy } from '../core/auth/strategies/jwt.strategy';
import { TokenModule } from '../core/auth/token.module';
import { CaslModule } from '../core/casl/casl.module';
import type { CreatePageDto } from '../core/page/dto/create-page.dto';
import { PageAccessModule } from '../core/page/page-access/page-access.module';
import { PageModule } from '../core/page/page.module';
import { PageService } from '../core/page/services/page.service';
import { PublicSpaceModule } from '../core/public-space/public-space.module';
import { PublicSpaceService } from '../core/public-space/public-space.service';
import { SessionActivityService } from '../core/session/session-activity.service';
import { ShareModule } from '../core/share/share.module';
import { ShareService } from '../core/share/share.service';
import { SpaceModule } from '../core/space/space.module';
import { WorkspaceModule } from '../core/workspace/workspace.module';
import { WorkspaceService } from '../core/workspace/services/workspace.service';
import { NoopAuditModule } from '../integrations/audit/audit.module';
import { EnvironmentModule } from '../integrations/environment/environment.module';
import type { SelectPropertyOptions } from './open-base.interfaces';
import { OpenBaseModule } from './open-base.module';

class RealDbTestPageService {
  constructor(private readonly pageRepo: PageRepo) {}

  async create(
    userId: string,
    workspaceId: string,
    dto: CreatePageDto,
    trx?: KyselyTransaction,
    isBase: boolean = false,
  ) {
    return this.pageRepo.insertPage(
      {
        slugId: generateSlugId(),
        title: dto.title ?? '',
        position: generateJitteredKeyBetween(null, null),
        icon: dto.icon,
        parentPageId: dto.parentPageId,
        spaceId: dto.spaceId,
        creatorId: userId,
        workspaceId,
        lastUpdatedById: userId,
        isBase,
      },
      trx,
    );
  }
}

@Module({
  providers: [
    {
      provide: PageService,
      inject: [PageRepo],
      useFactory: (pageRepo: PageRepo) => new RealDbTestPageService(pageRepo),
    },
  ],
  exports: [PageService],
})
class TestPageModule {}

@Module({
  providers: [{ provide: ShareService, useValue: {} }],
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
});
