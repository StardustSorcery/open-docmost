jest.mock('../integrations/environment/environment.module', () => ({
  EnvironmentModule: class MockEnvironmentModule {},
}));

import { createHash, randomBytes, randomUUID } from 'node:crypto';
import {
  Controller,
  Global,
  HttpCode,
  HttpStatus,
  Module,
  Post,
  UseGuards,
  ValidationPipe,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { EventEmitter2, EventEmitterModule } from '@nestjs/event-emitter';
import {
  FastifyAdapter,
  NestFastifyApplication,
} from '@nestjs/platform-fastify';
import { Test, TestingModule } from '@nestjs/testing';
import { ThrottlerModule } from '@nestjs/throttler';
import {
  CLIENT_CAPABILITIES_META_KEY,
  CLIENT_INFO_META_KEY,
  PROTOCOL_VERSION_META_KEY,
} from '@modelcontextprotocol/server';
import { KYSELY_MODULE_CONNECTION_TOKEN } from 'nestjs-kysely';
import { CommentRepo } from '@docmost/db/repos/comment/comment.repo';
import { PagePermissionRepo } from '@docmost/db/repos/page/page-permission.repo';
import { PageRepo } from '@docmost/db/repos/page/page.repo';
import { UserSessionRepo } from '@docmost/db/repos/session/user-session.repo';
import { SpaceMemberRepo } from '@docmost/db/repos/space/space-member.repo';
import { SpaceRepo } from '@docmost/db/repos/space/space.repo';
import { UserRepo } from '@docmost/db/repos/user/user.repo';
import { WorkspaceRepo } from '@docmost/db/repos/workspace/workspace.repo';
import { OAuthScope } from '../common/decorators/oauth-scope.decorator';
import { EventName } from '../common/events/event.contants';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { SpaceRole, UserRole } from '../common/helpers/types/permission';
import { TransformHttpResponseInterceptor } from '../common/interceptors/http-response.interceptor';
import { TokenService } from '../core/auth/services/token.service';
import { JwtStrategy } from '../core/auth/strategies/jwt.strategy';
import { TokenModule } from '../core/auth/token.module';
import { CaslModule } from '../core/casl/casl.module';
import { CommentModule } from '../core/comment/comment.module';
import { CommentService } from '../core/comment/comment.service';
import { PageAccessService } from '../core/page/page-access/page-access.service';
import { PageModule } from '../core/page/page.module';
import { PageService } from '../core/page/services/page.service';
import { SearchModule } from '../core/search/search.module';
import { SearchService } from '../core/search/search.service';
import { SessionActivityService } from '../core/session/session-activity.service';
import { SpaceMemberService } from '../core/space/services/space-member.service';
import { SpaceService } from '../core/space/services/space.service';
import { SpaceModule } from '../core/space/space.module';
import { WorkspaceService } from '../core/workspace/services/workspace.service';
import { WorkspaceModule } from '../core/workspace/workspace.module';
import { NoopAuditModule } from '../integrations/audit/audit.module';
import { DomainService } from '../integrations/environment/domain.service';
import { EnvironmentService } from '../integrations/environment/environment.service';
import { LicenseCheckService } from '../integrations/environment/license-check.service';
import {
  AI_CHAT_THROTTLER,
  AUTH_THROTTLER,
  CLOUD_EMAIL_THROTTLER,
  OAUTH_AUTHORIZE_THROTTLER,
  OAUTH_REGISTER_THROTTLER,
  OAUTH_TOKEN_THROTTLER,
  SIEM_TEST_THROTTLER,
  UNFURL_THROTTLER,
} from '../integrations/throttle/throttler-names';
import { OpenBaseExportService } from '../open-base/rows-export/services/open-base-export.service';
import { OpenBaseRowsService } from '../open-base/rows-export/services/open-base-rows.service';
import { OpenBaseSchemaService } from '../open-base/schema-views/services/open-base-schema.service';
import { OpenBaseViewsService } from '../open-base/schema-views/services/open-base-views.service';
import { OpenApiKeyRepo } from './api-key/repos/open-api-key.repo';
import { OpenOAuthRepo } from './oauth/repos/open-oauth.repo';
import { OpenMcpModule } from './open-mcp.module';

const WORKSPACE_ID = '01950000-0000-7000-8000-000000000001';
const USER_ID = '01950000-0000-7000-8000-000000000002';
const SESSION_ID = '01950000-0000-7000-8000-000000000003';
const SPACE_ID = '01950000-0000-7000-8000-000000000010';
const CREATED_PAGE_ID = '01950000-0000-7000-8000-000000000020';
const CREATED_BASE_ID = '01950000-0000-7000-8000-000000000100';
const CREATED_BASE_VIEW_ID = '01950000-0000-7000-8000-000000000300';
const CREATED_BASE_ROW_ID = '01950000-0000-7000-8000-000000000401';
const CREATED_ROW_BODY_PAGE_ID = '01950000-0000-7000-8000-000000000450';
const PROP_NAME_ID = 'prp01name000';
const PROP_STATUS_ID = 'prp02status0';
const OPT_TODO_ID = 'opt01todo000';
const OPT_DOING_ID = 'opt02doing00';
const OPT_DONE_ID = 'opt03done000';
const APP_SECRET = 'integration-test-secret-key-0123456789abcdef';
const BASE_URL = 'https://docs.example.com';

const MCP_HEADERS = {
  accept: 'application/json, text/event-stream',
  'content-type': 'application/json',
};

@UseGuards(JwtAuthGuard)
@Controller('rest-probe')
class RestDualAuthProbeController {
  @OAuthScope('read')
  @HttpCode(HttpStatus.OK)
  @Post('read')
  readEndpoint() {
    return { ok: true, mode: 'read' };
  }

  @OAuthScope('write')
  @HttpCode(HttpStatus.OK)
  @Post('write')
  writeEndpoint() {
    return { ok: true, mode: 'write' };
  }
}

class InMemoryOpenApiKeyRepo {
  private readonly rows = new Map<string, any>();

  constructor(private readonly getCreator: (id: string) => any) {}

  async insertApiKey(data: any) {
    const now = new Date();
    const row = {
      id: randomUUID(),
      name: data.name,
      creatorId: data.creatorId,
      workspaceId: data.workspaceId,
      expiresAt: data.expiresAt ?? null,
      lastUsedAt: null,
      createdAt: now,
      updatedAt: now,
      deletedAt: null,
    };
    this.rows.set(row.id, row);
    return { ...row };
  }

  async findActiveById(apiKeyId: string, workspaceId: string) {
    const row = this.rows.get(apiKeyId);
    if (!row || row.workspaceId !== workspaceId || row.deletedAt !== null) {
      return undefined;
    }
    const creator = this.getCreator(row.creatorId);
    return {
      ...row,
      creator: creator
        ? { id: creator.id, name: creator.name, avatarUrl: creator.avatarUrl }
        : null,
    };
  }

  async touchLastUsedAt(apiKeyId: string, workspaceId: string) {
    const row = this.rows.get(apiKeyId);
    if (row && row.workspaceId === workspaceId && row.deletedAt === null) {
      row.lastUsedAt = new Date();
    }
  }

  async findPaginated(opts: any) {
    const items = [...this.rows.values()].filter(
      (r) =>
        r.workspaceId === opts.workspaceId &&
        r.deletedAt === null &&
        (opts.adminView ? true : r.creatorId === opts.creatorId),
    );
    return {
      items,
      meta: {
        limit: opts.pagination?.limit ?? 20,
        hasNextPage: false,
        hasPrevPage: false,
        nextCursor: null,
        prevCursor: null,
      },
    };
  }

  async updateApiKey(apiKeyId: string, workspaceId: string, data: any) {
    const row = this.rows.get(apiKeyId);
    if (!row || row.workspaceId !== workspaceId || row.deletedAt !== null) {
      return undefined;
    }
    Object.assign(row, data, { updatedAt: new Date() });
    return { ...row };
  }

  async softDeleteApiKey(apiKeyId: string, workspaceId: string) {
    const row = this.rows.get(apiKeyId);
    if (row && row.workspaceId === workspaceId && row.deletedAt === null) {
      row.deletedAt = new Date();
      row.updatedAt = row.deletedAt;
    }
  }
}

class InMemoryOpenOAuthRepo {
  private readonly clients = new Map<string, any>();
  private readonly authCodes = new Map<string, any>();
  private readonly grants = new Map<string, any>();
  private readonly tokens = new Map<string, any>();
  private readonly grantLocks = new Map<string, Promise<void>>();

  async insertClient(data: any) {
    const now = new Date();
    const row = {
      id: randomUUID(),
      name: data.name,
      redirectUris: [...data.redirectUris],
      clientUri: data.clientUri ?? null,
      logoUri: data.logoUri ?? null,
      grantTypes: [...data.grantTypes],
      scopes: [...data.scopes],
      tokenEndpointAuthMethod: data.tokenEndpointAuthMethod,
      secretHash: data.secretHash ?? null,
      isDynamic: data.isDynamic,
      workspaceId: data.workspaceId,
      createdAt: now,
      updatedAt: now,
      deletedAt: null,
    };
    this.clients.set(row.id, row);
    return { ...row };
  }

  async findClientById(clientId: string, workspaceId: string) {
    const row = this.clients.get(clientId);
    if (!row || row.workspaceId !== workspaceId || row.deletedAt !== null) {
      return undefined;
    }
    return { ...row };
  }

  async upsertGrant(data: {
    userId: string;
    clientId: string;
    workspaceId: string;
    scopes: string[];
  }) {
    const now = new Date();
    const existing = [...this.grants.values()].find(
      (g) => g.userId === data.userId && g.clientId === data.clientId,
    );
    if (existing) {
      existing.scopes = [...data.scopes];
      existing.revokedAt = null;
      existing.updatedAt = now;
      existing.lastUsedAt = now;
      return { ...existing };
    }
    const row = {
      id: randomUUID(),
      userId: data.userId,
      clientId: data.clientId,
      workspaceId: data.workspaceId,
      scopes: [...data.scopes],
      createdAt: now,
      updatedAt: now,
      lastUsedAt: now,
      revokedAt: null,
    };
    this.grants.set(row.id, row);
    return { ...row };
  }

  async findGrantById(grantId: string, workspaceId: string) {
    const row = this.grants.get(grantId);
    if (!row || row.workspaceId !== workspaceId) {
      return undefined;
    }
    return { ...row };
  }

  async findActiveGrantByUserAndClient(
    userId: string,
    clientId: string,
    workspaceId: string,
  ) {
    const row = [...this.grants.values()].find(
      (g) =>
        g.userId === userId &&
        g.clientId === clientId &&
        g.workspaceId === workspaceId &&
        g.revokedAt === null,
    );
    return row ? { ...row } : undefined;
  }

  async listActiveGrantsForUser(
    userId: string,
    workspaceId: string,
    activeSince: Date,
  ) {
    return [...this.grants.values()]
      .filter((g) => {
        if (
          g.userId !== userId ||
          g.workspaceId !== workspaceId ||
          g.revokedAt !== null
        ) {
          return false;
        }
        const client = this.clients.get(g.clientId);
        if (!client || client.deletedAt !== null) {
          return false;
        }
        const lastActive = new Date(g.lastUsedAt ?? g.createdAt);
        return lastActive.getTime() > activeSince.getTime();
      })
      .map((g) => {
        const client = this.clients.get(g.clientId);
        return {
          id: g.id,
          clientName: client.name,
          redirectUris: client.redirectUris,
          scopes: g.scopes,
          createdAt: g.createdAt,
          lastUsedAt: g.lastUsedAt,
        };
      });
  }

  async touchGrantLastUsed(grantId: string, now: Date) {
    const grant = this.grants.get(grantId);
    if (grant && grant.revokedAt === null) {
      grant.lastUsedAt = now;
      grant.updatedAt = now;
    }
  }

  async revokeGrantAndTokens(grantId: string, workspaceId: string, now: Date) {
    const grant = this.grants.get(grantId);
    if (
      grant &&
      grant.workspaceId === workspaceId &&
      grant.revokedAt === null
    ) {
      grant.revokedAt = now;
      grant.updatedAt = now;
    }
    for (const token of this.tokens.values()) {
      if (
        token.grantId === grantId &&
        token.workspaceId === workspaceId &&
        token.revokedAt === null
      ) {
        token.revokedAt = now;
      }
    }
  }

  async revokeGrantAndTokensByUserAndClient(
    userId: string,
    clientId: string,
    workspaceId: string,
    now: Date,
  ) {
    for (const grant of this.grants.values()) {
      if (
        grant.userId === userId &&
        grant.clientId === clientId &&
        grant.workspaceId === workspaceId
      ) {
        await this.revokeGrantAndTokens(grant.id, workspaceId, now);
      }
    }
  }

  async revokeAllUserGrantsAndTokens(
    userId: string,
    workspaceId: string,
    now: Date,
  ) {
    for (const grant of this.grants.values()) {
      if (grant.userId === userId && grant.workspaceId === workspaceId) {
        await this.revokeGrantAndTokens(grant.id, workspaceId, now);
      }
    }
  }

  async insertAuthorizationCode(data: any) {
    const row = {
      id: randomUUID(),
      codeHash: data.codeHash,
      clientId: data.clientId,
      userId: data.userId,
      workspaceId: data.workspaceId,
      scopes: [...data.scopes],
      redirectUri: data.redirectUri,
      codeChallenge: data.codeChallenge,
      codeChallengeMethod: data.codeChallengeMethod,
      expiresAt: data.expiresAt,
      consumedAt: null,
      createdAt: new Date(),
    };
    this.authCodes.set(row.id, row);
    return { ...row };
  }

  async findAuthorizationCodeByHash(codeHash: string, workspaceId: string) {
    const row = [...this.authCodes.values()].find(
      (c) => c.codeHash === codeHash && c.workspaceId === workspaceId,
    );
    return row ? { ...row } : undefined;
  }

  async consumeAuthorizationCode(authCodeId: string, now: Date) {
    const row = this.authCodes.get(authCodeId);
    if (!row || row.consumedAt !== null) {
      return false;
    }
    row.consumedAt = now;
    return true;
  }

  async insertToken(data: any) {
    const row = {
      id: randomUUID(),
      grantId: data.grantId,
      workspaceId: data.workspaceId,
      accessTokenJti: data.accessTokenJti,
      refreshTokenHash: data.refreshTokenHash,
      scopes: [...data.scopes],
      accessExpiresAt: data.accessExpiresAt,
      refreshExpiresAt: data.refreshExpiresAt,
      revokedAt: null,
      createdAt: data.createdAt ?? new Date(),
    };
    this.tokens.set(row.id, row);
    return { ...row };
  }

  async findTokenByJti(accessTokenJti: string, workspaceId: string) {
    const row = [...this.tokens.values()].find(
      (t) =>
        t.accessTokenJti === accessTokenJti && t.workspaceId === workspaceId,
    );
    return row ? { ...row } : undefined;
  }

  async findTokenByRefreshHash(refreshTokenHash: string, workspaceId: string) {
    const row = [...this.tokens.values()].find(
      (t) =>
        t.refreshTokenHash === refreshTokenHash &&
        t.workspaceId === workspaceId,
    );
    return row ? { ...row } : undefined;
  }

  async withGrantLock<T>(
    grantId: string,
    workspaceId: string,
    fn: (lockedGrant: any, trx?: any) => Promise<T>,
  ): Promise<T> {
    const prev = this.grantLocks.get(grantId) ?? Promise.resolve();
    let release!: () => void;
    const next = new Promise<void>((resolve) => {
      release = resolve;
    });
    const chained = prev.then(() => next);
    this.grantLocks.set(grantId, chained);

    await prev;
    try {
      const lockedGrant = await this.findGrantById(grantId, workspaceId);
      return await fn(lockedGrant, undefined);
    } finally {
      release();
      if (this.grantLocks.get(grantId) === chained) {
        this.grantLocks.delete(grantId);
      }
    }
  }

  async hasActiveSiblingTokenSince(
    grantId: string,
    workspaceId: string,
    excludeTokenId: string,
    since: Date,
  ): Promise<boolean> {
    const sinceMs = since.getTime();
    return [...this.tokens.values()].some(
      (t) =>
        t.grantId === grantId &&
        t.workspaceId === workspaceId &&
        t.id !== excludeTokenId &&
        t.revokedAt === null &&
        new Date(t.createdAt).getTime() >= sinceMs,
    );
  }

  ageTokenRevokedAt(rawRefreshToken: string, ageMs: number) {
    const hash = createHash('sha256').update(rawRefreshToken).digest('hex');
    for (const row of this.tokens.values()) {
      if (row.refreshTokenHash === hash && row.revokedAt !== null) {
        row.revokedAt = new Date(Date.now() - ageMs);
      }
    }
  }

  async rotateRefreshToken(params: {
    oldTokenId: string;
    grantId: string;
    workspaceId: string;
    accessTokenJti: string;
    refreshTokenHash: string;
    scopes: string[];
    accessExpiresAt: Date;
    refreshExpiresAt: Date;
    now: Date;
  }) {
    const oldRow = this.tokens.get(params.oldTokenId);
    if (!oldRow || oldRow.revokedAt !== null) {
      return false;
    }
    oldRow.revokedAt = params.now;

    await this.insertToken({
      grantId: params.grantId,
      workspaceId: params.workspaceId,
      accessTokenJti: params.accessTokenJti,
      refreshTokenHash: params.refreshTokenHash,
      scopes: params.scopes,
      accessExpiresAt: params.accessExpiresAt,
      refreshExpiresAt: params.refreshExpiresAt,
      createdAt: params.now,
    });
    await this.touchGrantLastUsed(params.grantId, params.now);
    return true;
  }

  async revokeTokenById(tokenId: string, workspaceId: string, now: Date) {
    const row = this.tokens.get(tokenId);
    if (row && row.workspaceId === workspaceId && row.revokedAt === null) {
      row.revokedAt = now;
    }
  }

  async revokeTokenByJti(
    accessTokenJti: string,
    workspaceId: string,
    now: Date,
  ) {
    for (const row of this.tokens.values()) {
      if (
        row.accessTokenJti === accessTokenJti &&
        row.workspaceId === workspaceId &&
        row.revokedAt === null
      ) {
        row.revokedAt = now;
      }
    }
  }

  async revokeTokenByRefreshHash(
    refreshTokenHash: string,
    workspaceId: string,
    now: Date,
  ) {
    for (const row of this.tokens.values()) {
      if (
        row.refreshTokenHash === refreshTokenHash &&
        row.workspaceId === workspaceId &&
        row.revokedAt === null
      ) {
        row.revokedAt = now;
      }
    }
  }
}

function generatePkcePair() {
  const codeVerifier = randomBytes(32).toString('base64url');
  const codeChallenge = createHash('sha256')
    .update(codeVerifier, 'ascii')
    .digest('base64url');
  return { codeVerifier, codeChallenge };
}

describe('OpenMcpModule End-to-End Fastify Protocol Integration', () => {
  let app: NestFastifyApplication;
  let tokenService: TokenService;
  let eventEmitter: EventEmitter2;
  let workspaceState: any;
  let userState: any;
  let pageServiceMock: { create: jest.Mock; update: jest.Mock };
  let pageRepoMock: { findById: jest.Mock };
  let searchServiceMock: { searchPage: jest.Mock };
  let baseSchemaServiceMock: Record<string, jest.Mock>;
  let baseViewsServiceMock: Record<string, jest.Mock>;
  let baseRowsServiceMock: Record<string, jest.Mock>;
  let baseExportServiceMock: Record<string, jest.Mock>;
  let inMemoryOAuthRepo: InMemoryOpenOAuthRepo;

  beforeEach(async () => {
    workspaceState = {
      id: WORKSPACE_ID,
      name: 'Acme Engineering',
      hostname: 'acme',
      customDomain: null,
      licenseKey: '',
      plan: 'free',
      deletedAt: null,
      settings: {
        ai: {
          mcp: true,
          enforceMcpOauth: false,
        },
        api: {
          restrictToAdmins: false,
        },
      },
    };

    userState = {
      id: USER_ID,
      name: 'Ada Lovelace',
      email: 'ada@example.com',
      avatarUrl: null,
      role: UserRole.ADMIN,
      workspaceId: WORKSPACE_ID,
      locale: 'en',
      timezone: 'UTC',
      deactivatedAt: null,
      deletedAt: null,
    };

    pageServiceMock = {
      create: jest.fn().mockImplementation(async (_uId, wsId, dto) => ({
        id: CREATED_PAGE_ID,
        slugId: 'archspec01',
        title: dto.title ?? 'Untitled',
        spaceId: dto.spaceId,
        workspaceId: wsId,
        parentPageId: dto.parentPageId ?? null,
        updatedAt: new Date('2026-12-03T10:00:00.000Z'),
      })),
      update: jest.fn().mockImplementation(async (page, dto) => ({
        ...page,
        title: dto.title ?? page.title,
        updatedAt: new Date('2026-12-03T11:00:00.000Z'),
      })),
    };

    pageRepoMock = {
      findById: jest.fn().mockImplementation(async (id: string) => {
        if (id === CREATED_ROW_BODY_PAGE_ID) {
          return {
            id: CREATED_ROW_BODY_PAGE_ID,
            slugId: 'rowbody01',
            title: 'Implement Open MCP Base',
            spaceId: SPACE_ID,
            workspaceId: WORKSPACE_ID,
            parentPageId: CREATED_BASE_ID,
            isBase: false,
            deletedAt: null,
          };
        }
        return undefined;
      }),
    };

    const sampleProperties = [
      {
        id: PROP_NAME_ID,
        pageId: CREATED_BASE_ID,
        name: 'Name',
        type: 'text',
        position: 'a0',
        typeOptions: null,
        isPrimary: true,
        schemaVersion: 1,
        workspaceId: WORKSPACE_ID,
        createdAt: '2026-12-03T10:00:00.000Z',
        updatedAt: '2026-12-03T10:00:00.000Z',
      },
      {
        id: PROP_STATUS_ID,
        pageId: CREATED_BASE_ID,
        name: 'Status',
        type: 'status',
        position: 'a1',
        typeOptions: {
          options: [
            { id: OPT_TODO_ID, name: 'Not started', color: 'gray' },
            { id: OPT_DOING_ID, name: 'In progress', color: 'blue' },
            { id: OPT_DONE_ID, name: 'Done', color: 'green' },
          ],
          groups: [
            { key: 'todo', name: 'To-do', optionIds: [OPT_TODO_ID] },
            {
              key: 'in_progress',
              name: 'In progress',
              optionIds: [OPT_DOING_ID],
            },
            { key: 'complete', name: 'Complete', optionIds: [OPT_DONE_ID] },
          ],
          defaultOptionId: OPT_TODO_ID,
        },
        isPrimary: false,
        schemaVersion: 1,
        workspaceId: WORKSPACE_ID,
        createdAt: '2026-12-03T10:00:00.000Z',
        updatedAt: '2026-12-03T10:00:00.000Z',
      },
    ];

    const sampleViews = [
      {
        id: CREATED_BASE_VIEW_ID,
        pageId: CREATED_BASE_ID,
        name: 'Table',
        type: 'table',
        position: 'a0',
        config: {},
        workspaceId: WORKSPACE_ID,
        creatorId: USER_ID,
        createdAt: '2026-12-03T10:00:00.000Z',
        updatedAt: '2026-12-03T10:00:00.000Z',
      },
    ];

    const inMemoryBaseRows: any[] = [];

    baseSchemaServiceMock = {
      createBase: jest.fn().mockImplementation(async (_user, _ws, dto) => ({
        id: CREATED_BASE_ID,
        slugId: 'baseint01',
        spaceId: dto.spaceId ?? SPACE_ID,
        parentPageId: dto.parentPageId ?? null,
        title: dto.title ?? 'Release Roadmap',
        icon: dto.icon ?? '🗂️',
        isBase: true,
        baseSchemaVersion: 1,
        defaultViewId: CREATED_BASE_VIEW_ID,
        properties: sampleProperties,
        views: sampleViews,
      })),
      getBaseInfo: jest.fn().mockResolvedValue({
        page: {
          id: CREATED_BASE_ID,
          slugId: 'baseint01',
          title: 'Release Roadmap',
          icon: '🗂️',
          spaceId: SPACE_ID,
          spaceSlug: 'eng',
          parentPageId: null,
          isBase: true,
          baseSchemaVersion: 1,
          createdAt: '2026-12-03T10:00:00.000Z',
          updatedAt: '2026-12-03T10:00:00.000Z',
        },
        permissions: { canView: true, canEdit: true, hasRestriction: false },
        properties: sampleProperties,
        views: sampleViews,
        members: [
          {
            id: USER_ID,
            name: 'Ada Lovelace',
            avatarUrl: null,
            email: 'ada@example.com',
          },
        ],
        pages: [],
      }),
      convertPageToBase: jest.fn(),
      createProperty: jest.fn(),
      updateProperty: jest.fn(),
      moveProperty: jest.fn(),
    };

    baseViewsServiceMock = {
      createView: jest.fn(),
      updateView: jest.fn(),
    };

    baseRowsServiceMock = {
      createRow: jest.fn().mockImplementation(async (dto) => {
        const row = {
          id: CREATED_BASE_ROW_ID,
          pageId: dto.pageId,
          cells: { ...(dto.cells ?? {}) },
          computedCells: {},
          position: 'a0',
          creatorId: USER_ID,
          lastUpdatedById: USER_ID,
          creator: { id: USER_ID, name: 'Ada Lovelace', avatarUrl: null },
          lastUpdatedBy: { id: USER_ID, name: 'Ada Lovelace', avatarUrl: null },
          bodyPage: null,
          workspaceId: WORKSPACE_ID,
          createdAt: '2026-12-03T10:05:00.000Z',
          updatedAt: '2026-12-03T10:05:00.000Z',
        };
        inMemoryBaseRows.push(row);
        return { row };
      }),
      ensureRowPage: jest.fn().mockImplementation(async (dto) => {
        const row =
          inMemoryBaseRows.find((r) => r.id === dto.rowId) ??
          inMemoryBaseRows[0];
        if (row) {
          row.bodyPage = {
            id: CREATED_ROW_BODY_PAGE_ID,
            slugId: 'rowbody01',
            hasContent: true,
          };
        }
        return {
          page: {
            id: CREATED_ROW_BODY_PAGE_ID,
            slugId: 'rowbody01',
            title: 'Implement Open MCP Base',
            icon: null,
            spaceId: SPACE_ID,
            spaceSlug: 'eng',
            hasContent: false,
            content: null,
          },
          row,
          created: true,
        };
      }),
      queryRows: jest.fn().mockImplementation(async () => ({
        rows: [...inMemoryBaseRows],
        totalCount: inMemoryBaseRows.length,
        limit: 50,
        offset: 0,
        hasMore: false,
        nextOffset: null,
      })),
      updateCells: jest.fn(),
      moveRow: jest.fn(),
      getRowPageContent: jest.fn().mockResolvedValue({ page: null }),
      findRowByBodyPage: jest.fn().mockResolvedValue({ found: false }),
    };

    baseExportServiceMock = {
      exportCsv: jest.fn().mockResolvedValue({
        page: {
          id: CREATED_BASE_ID,
          spaceId: SPACE_ID,
          title: 'Release Roadmap',
        },
        fileName: 'Release Roadmap.csv',
        csv: 'Name,Status\r\nImplement Open MCP Base,In progress',
      }),
    };

    searchServiceMock = {
      searchPage: jest.fn().mockResolvedValue({
        items: [
          {
            id: CREATED_PAGE_ID,
            slugId: 'onboard01',
            title: 'Onboarding Handbook',
            spaceId: SPACE_ID,
            space: { id: SPACE_ID, name: 'Engineering', slug: 'eng' },
            highlight: 'Welcome to <b>onboarding</b>!',
            updatedAt: new Date('2026-12-03T10:00:00.000Z'),
          },
        ],
      }),
    };

    const spaceServiceMock = {
      getSpaceInfo: jest.fn().mockResolvedValue({
        id: SPACE_ID,
        name: 'Engineering',
        slug: 'eng',
        workspaceId: WORKSPACE_ID,
        deletedAt: null,
      }),
    };

    const inMemoryApiKeyRepo = new InMemoryOpenApiKeyRepo(() => userState);
    inMemoryOAuthRepo = new InMemoryOpenOAuthRepo();

    @Module({
      providers: [{ provide: PageService, useValue: pageServiceMock }],
      exports: [PageService],
    })
    class MockPageModule {}

    @Module({
      providers: [
        { provide: SpaceService, useValue: spaceServiceMock },
        { provide: SpaceMemberService, useValue: {} },
      ],
      exports: [SpaceService, SpaceMemberService],
    })
    class MockSpaceModule {}

    @Module({
      providers: [{ provide: CommentService, useValue: {} }],
      exports: [CommentService],
    })
    class MockCommentModule {}

    @Module({
      providers: [{ provide: SearchService, useValue: searchServiceMock }],
      exports: [SearchService],
    })
    class MockSearchModule {}

    @Module({
      providers: [{ provide: WorkspaceService, useValue: {} }],
      exports: [WorkspaceService],
    })
    class MockWorkspaceModule {}

    @Global()
    @Module({
      providers: [
        LicenseCheckService,
        {
          provide: EnvironmentService,
          useValue: {
            getAppSecret: () => APP_SECRET,
            getAppUrl: () => BASE_URL,
            getJwtTokenExpiresIn: () => '90d',
            isCloud: () => false,
            isHttps: () => true,
          },
        },
        {
          provide: DomainService,
          useValue: {
            getWorkspaceUrl: () => BASE_URL,
          },
        },
        {
          provide: WorkspaceRepo,
          useValue: {
            findById: jest
              .fn()
              .mockImplementation(async (id: string) =>
                id === workspaceState.id ? { ...workspaceState } : undefined,
              ),
          },
        },
        {
          provide: UserRepo,
          useValue: {
            findById: jest
              .fn()
              .mockImplementation(async (id: string, wsId: string) =>
                id === userState.id && wsId === workspaceState.id
                  ? { ...userState }
                  : undefined,
              ),
          },
        },
        {
          provide: UserSessionRepo,
          useValue: {
            findActiveById: jest.fn().mockResolvedValue({
              id: SESSION_ID,
              userId: USER_ID,
              workspaceId: WORKSPACE_ID,
            }),
          },
        },
        {
          provide: SessionActivityService,
          useValue: { trackActivity: jest.fn() },
        },
        {
          provide: SpaceMemberRepo,
          useValue: {
            getUserSpaceRoles: jest
              .fn()
              .mockResolvedValue([{ userId: USER_ID, role: SpaceRole.ADMIN }]),
            getUserSpaceIds: jest.fn().mockResolvedValue([SPACE_ID]),
          },
        },
        { provide: SpaceRepo, useValue: {} },
        { provide: PageRepo, useValue: pageRepoMock },
        {
          provide: PagePermissionRepo,
          useValue: {
            filterAccessiblePageIds: jest
              .fn()
              .mockImplementation(async ({ pageIds }: any) => pageIds),
          },
        },
        {
          provide: PageAccessService,
          useValue: {
            validateCanView: jest.fn().mockResolvedValue(undefined),
            validateCanViewWithPermissions: jest
              .fn()
              .mockResolvedValue({ canEdit: true, hasRestriction: false }),
            validateCanEdit: jest.fn().mockResolvedValue(undefined),
          },
        },
        { provide: CommentRepo, useValue: {} },
        { provide: OpenBaseSchemaService, useValue: baseSchemaServiceMock },
        { provide: OpenBaseViewsService, useValue: baseViewsServiceMock },
        { provide: OpenBaseRowsService, useValue: baseRowsServiceMock },
        { provide: OpenBaseExportService, useValue: baseExportServiceMock },
        {
          provide: KYSELY_MODULE_CONNECTION_TOKEN(),
          useFactory: () => {
            const qb: any = {
              innerJoin: jest.fn().mockReturnThis(),
              leftJoin: jest.fn().mockReturnThis(),
              select: jest.fn().mockReturnThis(),
              selectAll: jest.fn().mockReturnThis(),
              where: jest.fn().mockReturnThis(),
              orderBy: jest.fn().mockReturnThis(),
              limit: jest.fn().mockReturnThis(),
              offset: jest.fn().mockReturnThis(),
              execute: jest.fn().mockResolvedValue([]),
              executeTakeFirst: jest.fn().mockResolvedValue(undefined),
            };
            return {
              selectFrom: jest.fn().mockReturnValue(qb),
            };
          },
        },
      ],
      exports: [
        LicenseCheckService,
        EnvironmentService,
        DomainService,
        WorkspaceRepo,
        UserRepo,
        UserSessionRepo,
        SessionActivityService,
        SpaceMemberRepo,
        SpaceRepo,
        PageRepo,
        PagePermissionRepo,
        PageAccessService,
        CommentRepo,
        OpenBaseSchemaService,
        OpenBaseViewsService,
        OpenBaseRowsService,
        OpenBaseExportService,
        KYSELY_MODULE_CONNECTION_TOKEN(),
      ],
    })
    class TestCoreGlobalsModule {}

    const moduleRef: TestingModule = await Test.createTestingModule({
      imports: [
        TestCoreGlobalsModule,
        NoopAuditModule,
        CaslModule,
        TokenModule,
        EventEmitterModule.forRoot(),
        ThrottlerModule.forRoot([
          { name: AUTH_THROTTLER, ttl: 60_000, limit: 100 },
          { name: AI_CHAT_THROTTLER, ttl: 60_000, limit: 100 },
          { name: OAUTH_REGISTER_THROTTLER, ttl: 60_000, limit: 100 },
          { name: OAUTH_TOKEN_THROTTLER, ttl: 60_000, limit: 100 },
          { name: OAUTH_AUTHORIZE_THROTTLER, ttl: 60_000, limit: 100 },
          { name: SIEM_TEST_THROTTLER, ttl: 60_000, limit: 100 },
          { name: UNFURL_THROTTLER, ttl: 60_000, limit: 100 },
          { name: CLOUD_EMAIL_THROTTLER, ttl: 60_000, limit: 100 },
        ]),
        OpenMcpModule,
      ],
      controllers: [RestDualAuthProbeController],
      providers: [JwtStrategy, JwtAuthGuard],
    })
      .overrideModule(PageModule)
      .useModule(MockPageModule)
      .overrideModule(SpaceModule)
      .useModule(MockSpaceModule)
      .overrideModule(CommentModule)
      .useModule(MockCommentModule)
      .overrideModule(SearchModule)
      .useModule(MockSearchModule)
      .overrideModule(WorkspaceModule)
      .useModule(MockWorkspaceModule)
      .overrideProvider(OpenApiKeyRepo)
      .useValue(inMemoryApiKeyRepo)
      .overrideProvider(OpenOAuthRepo)
      .useValue(inMemoryOAuthRepo)
      .compile();

    tokenService = moduleRef.get(TokenService);
    eventEmitter = moduleRef.get(EventEmitter2);

    const adapter = new FastifyAdapter();
    adapter
      .getInstance()
      .decorateRequest('cookies', null)
      .addHook('onRequest', (req, _reply, done) => {
        (req.raw as any).workspaceId = workspaceState.id;
        (req.raw as any).workspace = workspaceState;
        const cookies: Record<string, string> = {};
        const rawCookie = req.headers.cookie;
        if (typeof rawCookie === 'string') {
          for (const part of rawCookie.split(';')) {
            const eqIdx = part.indexOf('=');
            if (eqIdx > 0) {
              const k = part.slice(0, eqIdx).trim();
              const v = part.slice(eqIdx + 1).trim();
              cookies[k] = decodeURIComponent(v);
            }
          }
        }
        (req as any).cookies = cookies;
        done();
      });

    app = moduleRef.createNestApplication<NestFastifyApplication>(adapter);
    app.setGlobalPrefix('api', {
      exclude: [
        'mcp',
        '.well-known/oauth-authorization-server',
        '.well-known/oauth-protected-resource',
        '.well-known/oauth-protected-resource/mcp',
      ],
    });

    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        stopAtFirstError: true,
        transform: true,
      }),
    );
    app.useGlobalInterceptors(
      new TransformHttpResponseInterceptor(app.get(Reflector)),
    );

    await app.init();
    await app.getHttpAdapter().getInstance().ready();
  });

  afterEach(async () => {
    if (app) {
      await app.close();
    }
  });

  it('Flow A: Personal API Key creation -> MCP initialize, tools/list, get_current_user & create_page -> enforceMcpOauth 401 -> @RequireSessionAuth 403', async () => {
    const sessionJwt = await tokenService.generateAccessToken(
      userState,
      SESSION_ID,
    );

    // 1. Session user creates Personal API key via POST /api/api-keys/create
    const createKeyRes = await app.inject({
      method: 'POST',
      url: '/api/api-keys/create',
      headers: {
        cookie: `authToken=${sessionJwt}`,
      },
      payload: {
        name: 'Claude Code CLI',
      },
    });
    expect(createKeyRes.statusCode).toBe(200);
    const createKeyBody = createKeyRes.json();
    expect(createKeyBody.success).toBe(true);
    expect(createKeyBody.data.name).toBe('Claude Code CLI');
    const apiKeyToken: string = createKeyBody.data.token;
    expect(typeof apiKeyToken).toBe('string');
    expect(apiKeyToken.length).toBeGreaterThan(20);

    // 2. Verify browser session cookie is strictly ignored on /mcp (CSRF protection)
    const cookieOnMcpRes = await app.inject({
      method: 'POST',
      url: '/mcp',
      headers: {
        ...MCP_HEADERS,
        cookie: `authToken=${sessionJwt}`,
      },
      payload: {
        jsonrpc: '2.0',
        id: 0,
        method: 'initialize',
        params: {
          protocolVersion: '2025-03-26',
          capabilities: {},
          clientInfo: { name: 'test-client', version: '1.0.0' },
        },
      },
    });
    expect(cookieOnMcpRes.statusCode).toBe(401);

    // 3. MCP initialize with Personal API key Bearer token
    const initRes = await app.inject({
      method: 'POST',
      url: '/mcp',
      headers: {
        ...MCP_HEADERS,
        authorization: `Bearer ${apiKeyToken}`,
      },
      payload: {
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: {
          protocolVersion: '2025-03-26',
          capabilities: {},
          clientInfo: { name: 'claude-code', version: '1.0.0' },
        },
      },
    });
    expect(initRes.statusCode).toBe(200);
    const initJson = initRes.json();
    expect(initJson.jsonrpc).toBe('2.0');
    expect(initJson.result.serverInfo).toEqual({
      name: 'docmost',
      version: '0.97.0',
    });

    // 4. MCP tools/list returns all 35 tools (20 core + 15 Base)
    const listToolsRes = await app.inject({
      method: 'POST',
      url: '/mcp',
      headers: {
        ...MCP_HEADERS,
        authorization: `Bearer ${apiKeyToken}`,
      },
      payload: {
        jsonrpc: '2.0',
        id: 2,
        method: 'tools/list',
        params: {},
      },
    });
    expect(listToolsRes.statusCode).toBe(200);
    const tools = listToolsRes.json().result.tools;
    expect(tools).toHaveLength(35);

    // 5. MCP tools/call get_current_user
    const currentUserRes = await app.inject({
      method: 'POST',
      url: '/mcp',
      headers: {
        ...MCP_HEADERS,
        authorization: `Bearer ${apiKeyToken}`,
      },
      payload: {
        jsonrpc: '2.0',
        id: 3,
        method: 'tools/call',
        params: {
          name: 'get_current_user',
          arguments: {},
        },
      },
    });
    expect(currentUserRes.statusCode).toBe(200);
    const currentUserResult = currentUserRes.json().result;
    expect(currentUserResult.isError).toBeFalsy();
    expect(currentUserResult.content[0].text).toContain('Ada Lovelace');
    expect(currentUserResult.content[0].text).toContain('api_key');

    // 6. MCP tools/call create_page
    const createPageRes = await app.inject({
      method: 'POST',
      url: '/mcp',
      headers: {
        ...MCP_HEADERS,
        authorization: `Bearer ${apiKeyToken}`,
      },
      payload: {
        jsonrpc: '2.0',
        id: 4,
        method: 'tools/call',
        params: {
          name: 'create_page',
          arguments: {
            spaceId: SPACE_ID,
            title: 'MCP Integration Spec',
            content: '# Hello from MCP',
          },
        },
      },
    });
    expect(createPageRes.statusCode).toBe(200);
    const createPageResult = createPageRes.json().result;
    expect(createPageResult.isError).toBeFalsy();
    expect(createPageResult.content[0].text).toContain('MCP Integration Spec');
    expect(pageServiceMock.create).toHaveBeenCalledTimes(1);

    // 7. API key authenticates regular REST routes via JwtStrategy,
    //    but is rejected (403) on @RequireSessionAuth() /api/api-keys/create
    const restProbeRes = await app.inject({
      method: 'POST',
      url: '/api/rest-probe/write',
      headers: {
        authorization: `Bearer ${apiKeyToken}`,
      },
    });
    expect(restProbeRes.statusCode).toBe(200);
    expect(restProbeRes.json().data).toEqual({ ok: true, mode: 'write' });

    const apiKeyOnSessionOnlyRes = await app.inject({
      method: 'POST',
      url: '/api/api-keys/create',
      headers: {
        authorization: `Bearer ${apiKeyToken}`,
      },
      payload: {
        name: 'Escalation Attempt',
      },
    });
    expect(apiKeyOnSessionOnlyRes.statusCode).toBe(403);

    // 8. Enable enforceMcpOauth: true -> API key gets 401 + RFC 9728 WWW-Authenticate on /mcp
    workspaceState.settings.ai.enforceMcpOauth = true;

    const enforcedRes = await app.inject({
      method: 'POST',
      url: '/mcp',
      headers: {
        ...MCP_HEADERS,
        authorization: `Bearer ${apiKeyToken}`,
      },
      payload: {
        jsonrpc: '2.0',
        id: 5,
        method: 'tools/call',
        params: { name: 'get_current_user', arguments: {} },
      },
    });
    expect(enforcedRes.statusCode).toBe(401);
    expect(enforcedRes.headers['www-authenticate']).toContain(
      `resource_metadata="${BASE_URL}/.well-known/oauth-protected-resource/mcp"`,
    );
    expect(enforcedRes.json().error).toBe('invalid_token');
  });

  it('Flow B: RFC 9728/8414 discovery -> DCR -> PKCE S256 consent (read-only) -> MCP scope enforcement -> refresh rotation & replay detection -> password reset revocation', async () => {
    workspaceState.settings.ai.enforceMcpOauth = true;
    const sessionJwt = await tokenService.generateAccessToken(
      userState,
      SESSION_ID,
    );

    // 1. Unauthenticated POST /mcp -> 401 + WWW-Authenticate pointing to /.well-known/oauth-protected-resource/mcp
    const unauthMcpRes = await app.inject({
      method: 'POST',
      url: '/mcp',
      headers: MCP_HEADERS,
      payload: {
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: {
          protocolVersion: '2025-03-26',
          capabilities: {},
          clientInfo: { name: 'cursor', version: '1.0.0' },
        },
      },
    });
    expect(unauthMcpRes.statusCode).toBe(401);
    expect(unauthMcpRes.headers['www-authenticate']).toBe(
      `Bearer resource_metadata="${BASE_URL}/.well-known/oauth-protected-resource/mcp"`,
    );

    // 2. GET /.well-known/oauth-protected-resource/mcp (unwrapped RFC 9728 JSON)
    const prmRes = await app.inject({
      method: 'GET',
      url: '/.well-known/oauth-protected-resource/mcp',
    });
    expect(prmRes.statusCode).toBe(200);
    expect(prmRes.json()).toEqual({
      resource: `${BASE_URL}/mcp`,
      authorization_servers: [BASE_URL],
      scopes_supported: ['read', 'write'],
      bearer_methods_supported: ['header'],
      resource_name: 'Docmost MCP',
    });

    // 3. GET /.well-known/oauth-authorization-server (unwrapped RFC 8414 JSON)
    const asMetaRes = await app.inject({
      method: 'GET',
      url: '/.well-known/oauth-authorization-server',
    });
    expect(asMetaRes.statusCode).toBe(200);
    const asMeta = asMetaRes.json();
    expect(asMeta.issuer).toBe(BASE_URL);
    expect(asMeta.authorization_endpoint).toBe(
      `${BASE_URL}/api/oauth/authorize`,
    );
    expect(asMeta.token_endpoint).toBe(`${BASE_URL}/api/oauth/token`);
    expect(asMeta.registration_endpoint).toBe(`${BASE_URL}/api/oauth/register`);
    expect(asMeta.code_challenge_methods_supported).toEqual(['S256']);

    // 4. POST /api/oauth/register (DCR -> 201 Created)
    const redirectUri = 'http://127.0.0.1:54321/oauth/callback';
    const dcrRes = await app.inject({
      method: 'POST',
      url: '/api/oauth/register',
      payload: {
        client_name: 'Cursor IDE',
        redirect_uris: [redirectUri],
        grant_types: ['authorization_code', 'refresh_token'],
        response_types: ['code'],
        token_endpoint_auth_method: 'none',
      },
    });
    expect(dcrRes.statusCode).toBe(201);
    const dcrBody = dcrRes.json();
    const clientId: string = dcrBody.client_id;
    expect(clientId).toBeDefined();
    expect(dcrBody.token_endpoint_auth_method).toBe('none');

    // 5. GET /api/oauth/authorize?... -> 302 redirect to /oauth/consent?...
    const { codeVerifier, codeChallenge } = generatePkcePair();
    const authorizeQuery = new URLSearchParams({
      response_type: 'code',
      client_id: clientId,
      redirect_uri: redirectUri,
      state: 'csrf-state-token-1',
      code_challenge: codeChallenge,
      code_challenge_method: 'S256',
      scope: 'read write',
    });
    const browserEntryRes = await app.inject({
      method: 'GET',
      url: `/api/oauth/authorize?${authorizeQuery.toString()}`,
    });
    expect(browserEntryRes.statusCode).toBe(302);
    expect(browserEntryRes.headers.location).toBe(
      `${BASE_URL}/oauth/consent?${authorizeQuery.toString()}`,
    );

    // 6. POST /api/oauth/authorize-info (session-authenticated, wrapped { data })
    const authInfoRes = await app.inject({
      method: 'POST',
      url: '/api/oauth/authorize-info',
      headers: {
        cookie: `authToken=${sessionJwt}`,
      },
      payload: {
        response_type: 'code',
        client_id: clientId,
        redirect_uri: redirectUri,
        state: 'csrf-state-token-1',
        code_challenge: codeChallenge,
        code_challenge_method: 'S256',
        scope: 'read write',
      },
    });
    expect(authInfoRes.statusCode).toBe(200);
    expect(authInfoRes.json()).toEqual({
      data: {
        clientName: 'Cursor IDE',
        redirectUri,
        scopes: ['read', 'write'],
        clientCreatedAt: expect.any(String),
        verified: false,
      },
      success: true,
      status: 200,
    });

    // 7. POST /api/oauth/authorize with approved: true, approvedScopes: ['read'] (read-only consent)
    const approveRes = await app.inject({
      method: 'POST',
      url: '/api/oauth/authorize',
      headers: {
        cookie: `authToken=${sessionJwt}`,
      },
      payload: {
        response_type: 'code',
        client_id: clientId,
        redirect_uri: redirectUri,
        state: 'csrf-state-token-1',
        code_challenge: codeChallenge,
        code_challenge_method: 'S256',
        scope: 'read write',
        approved: true,
        approvedScopes: ['read'],
      },
    });
    expect(approveRes.statusCode).toBe(200);
    const callbackUrl = new URL(approveRes.json().data.redirectUrl);
    expect(callbackUrl.searchParams.get('state')).toBe('csrf-state-token-1');
    const authCode = callbackUrl.searchParams.get('code');
    expect(authCode).toBeTruthy();

    // 8. POST /api/oauth/token (application/x-www-form-urlencoded + PKCE code_verifier)
    const tokenForm = new URLSearchParams({
      grant_type: 'authorization_code',
      client_id: clientId,
      code: authCode!,
      redirect_uri: redirectUri,
      code_verifier: codeVerifier,
    });
    const tokenRes = await app.inject({
      method: 'POST',
      url: '/api/oauth/token',
      headers: {
        'content-type': 'application/x-www-form-urlencoded',
      },
      payload: tokenForm.toString(),
    });
    expect(tokenRes.statusCode).toBe(200);
    expect(tokenRes.headers['cache-control']).toBe('no-store');
    const tokenBody = tokenRes.json();
    expect(tokenBody.token_type).toBe('Bearer');
    expect(tokenBody.scope).toBe('read');
    const accessToken1: string = tokenBody.access_token;
    const refreshToken1: string = tokenBody.refresh_token;
    expect(accessToken1).toBeTruthy();
    expect(refreshToken1).toBeTruthy();

    // 9. POST /mcp with read-only OAuth access token:
    //    - search_pages (read tool) succeeds
    //    - create_page (write tool) returns isError: true with insufficient_scope
    const searchMcpRes = await app.inject({
      method: 'POST',
      url: '/mcp',
      headers: {
        ...MCP_HEADERS,
        authorization: `Bearer ${accessToken1}`,
      },
      payload: {
        jsonrpc: '2.0',
        id: 10,
        method: 'tools/call',
        params: {
          name: 'search_pages',
          arguments: { query: 'onboarding' },
        },
      },
    });
    expect(searchMcpRes.statusCode).toBe(200);
    const searchMcpResult = searchMcpRes.json().result;
    expect(searchMcpResult.isError).toBeFalsy();
    expect(searchMcpResult.content[0].text).toContain('Onboarding Handbook');

    const writeBlockedMcpRes = await app.inject({
      method: 'POST',
      url: '/mcp',
      headers: {
        ...MCP_HEADERS,
        authorization: `Bearer ${accessToken1}`,
      },
      payload: {
        jsonrpc: '2.0',
        id: 11,
        method: 'tools/call',
        params: {
          name: 'create_page',
          arguments: {
            spaceId: SPACE_ID,
            title: 'Should Be Blocked',
          },
        },
      },
    });
    expect(writeBlockedMcpRes.statusCode).toBe(200);
    const writeBlockedResult = writeBlockedMcpRes.json().result;
    expect(writeBlockedResult.isError).toBe(true);
    expect(writeBlockedResult.content[0].text).toContain('insufficient_scope');
    expect(pageServiceMock.create).not.toHaveBeenCalled();

    // Also verify REST /api/* @OAuthScope enforcement via JwtStrategy + JwtAuthGuard
    const restReadRes = await app.inject({
      method: 'POST',
      url: '/api/rest-probe/read',
      headers: { authorization: `Bearer ${accessToken1}` },
    });
    expect(restReadRes.statusCode).toBe(200);

    const restWriteRes = await app.inject({
      method: 'POST',
      url: '/api/rest-probe/write',
      headers: { authorization: `Bearer ${accessToken1}` },
    });
    expect(restWriteRes.statusCode).toBe(403);
    expect(restWriteRes.json().message).toBe('insufficient_scope');

    // 10. Refresh token rotation & replay detection
    const refreshForm1 = new URLSearchParams({
      grant_type: 'refresh_token',
      client_id: clientId,
      refresh_token: refreshToken1,
    });
    const refreshRes = await app.inject({
      method: 'POST',
      url: '/api/oauth/token',
      headers: {
        'content-type': 'application/x-www-form-urlencoded',
      },
      payload: refreshForm1.toString(),
    });
    expect(refreshRes.statusCode).toBe(200);
    const rotatedBody = refreshRes.json();
    const accessToken2: string = rotatedBody.access_token;
    const refreshToken2: string = rotatedBody.refresh_token;
    expect(refreshToken2).not.toBe(refreshToken1);

    // Replaying old refreshToken1 AFTER the 30s rotation grace window revokes the entire grant!
    inMemoryOAuthRepo.ageTokenRevokedAt(refreshToken1, 31_000);
    const replayRes = await app.inject({
      method: 'POST',
      url: '/api/oauth/token',
      headers: {
        'content-type': 'application/x-www-form-urlencoded',
      },
      payload: refreshForm1.toString(),
    });
    expect(replayRes.statusCode).toBe(400);
    expect(replayRes.json().error).toBe('invalid_grant');

    // Rotated accessToken2 is now invalid because the grant was revoked on reuse detection
    const afterReplayMcpRes = await app.inject({
      method: 'POST',
      url: '/mcp',
      headers: {
        ...MCP_HEADERS,
        authorization: `Bearer ${accessToken2}`,
      },
      payload: {
        jsonrpc: '2.0',
        id: 12,
        method: 'tools/call',
        params: { name: 'get_current_user', arguments: {} },
      },
    });
    expect(afterReplayMcpRes.statusCode).toBe(401);

    // 11. Re-authorize client and verify EventName.USER_PASSWORD_RESET revokes active grants
    const pkce2 = generatePkcePair();
    const reApproveRes = await app.inject({
      method: 'POST',
      url: '/api/oauth/authorize',
      headers: { cookie: `authToken=${sessionJwt}` },
      payload: {
        response_type: 'code',
        client_id: clientId,
        redirect_uri: redirectUri,
        code_challenge: pkce2.codeChallenge,
        code_challenge_method: 'S256',
        approved: true,
        approvedScopes: ['read', 'write'],
      },
    });
    expect(reApproveRes.statusCode).toBe(200);
    const code2 = new URL(
      reApproveRes.json().data.redirectUrl,
    ).searchParams.get('code')!;

    const token2Res = await app.inject({
      method: 'POST',
      url: '/api/oauth/token',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      payload: new URLSearchParams({
        grant_type: 'authorization_code',
        client_id: clientId,
        code: code2,
        redirect_uri: redirectUri,
        code_verifier: pkce2.codeVerifier,
      }).toString(),
    });
    expect(token2Res.statusCode).toBe(200);
    const accessToken3: string = token2Res.json().access_token;

    // Active grant is listed before password reset
    const grantsBeforeRes = await app.inject({
      method: 'POST',
      url: '/api/oauth/grants',
      headers: { cookie: `authToken=${sessionJwt}` },
      payload: {},
    });
    expect(grantsBeforeRes.statusCode).toBe(200);
    expect(grantsBeforeRes.json().data).toHaveLength(1);

    // Emit USER_PASSWORD_RESET event
    await eventEmitter.emitAsync(EventName.USER_PASSWORD_RESET, {
      userId: USER_ID,
      workspaceId: WORKSPACE_ID,
    });

    // Grant & accessToken3 are immediately revoked
    const afterResetMcpRes = await app.inject({
      method: 'POST',
      url: '/mcp',
      headers: {
        ...MCP_HEADERS,
        authorization: `Bearer ${accessToken3}`,
      },
      payload: {
        jsonrpc: '2.0',
        id: 13,
        method: 'tools/call',
        params: { name: 'get_current_user', arguments: {} },
      },
    });
    expect(afterResetMcpRes.statusCode).toBe(401);

    const grantsAfterRes = await app.inject({
      method: 'POST',
      url: '/api/oauth/grants',
      headers: { cookie: `authToken=${sessionJwt}` },
      payload: {},
    });
    expect(grantsAfterRes.statusCode).toBe(200);
    expect(grantsAfterRes.json().data).toEqual([]);
  });

  it('Flow C: Multi-process concurrent refresh within 30s grace window (omitting client_id on public client), explicit /api/oauth/revoke rejection (<30s), confidential client auth enforcement, and MCP 2026-07-28 single-POST execution', async () => {
    const sessionJwt = await tokenService.generateAccessToken(
      userState,
      SESSION_ID,
    );

    // 1. Register public client (Google Antigravity)
    const redirectUri = 'https://antigravity.google/oauth-callback';
    const dcrRes = await app.inject({
      method: 'POST',
      url: '/api/oauth/register',
      payload: {
        client_name: 'Google Antigravity',
        redirect_uris: [redirectUri],
        grant_types: ['authorization_code', 'refresh_token'],
        response_types: ['code'],
        token_endpoint_auth_method: 'none',
      },
    });
    expect(dcrRes.statusCode).toBe(201);
    const clientId: string = dcrRes.json().client_id;

    // 2. Authorize & exchange initial token pair
    const pkce = generatePkcePair();
    const approveRes = await app.inject({
      method: 'POST',
      url: '/api/oauth/authorize',
      headers: { cookie: `authToken=${sessionJwt}` },
      payload: {
        response_type: 'code',
        client_id: clientId,
        redirect_uri: redirectUri,
        code_challenge: pkce.codeChallenge,
        code_challenge_method: 'S256',
        approved: true,
        approvedScopes: ['read', 'write'],
      },
    });
    const code = new URL(approveRes.json().data.redirectUrl).searchParams.get(
      'code',
    )!;

    const initialTokenRes = await app.inject({
      method: 'POST',
      url: '/api/oauth/token',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      payload: new URLSearchParams({
        grant_type: 'authorization_code',
        client_id: clientId,
        code,
        redirect_uri: redirectUri,
        code_verifier: pkce.codeVerifier,
      }).toString(),
    });
    expect(initialTokenRes.statusCode).toBe(200);
    const sharedRefreshToken: string = initialTokenRes.json().refresh_token;

    // 3. Simulate two concurrent Antigravity processes refreshing the same token WITHOUT client_id (RFC 6749 §6)
    const [procARefreshRes, procBRefreshRes] = await Promise.all([
      app.inject({
        method: 'POST',
        url: '/api/oauth/token',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        payload: new URLSearchParams({
          grant_type: 'refresh_token',
          refresh_token: sharedRefreshToken,
        }).toString(),
      }),
      app.inject({
        method: 'POST',
        url: '/api/oauth/token',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        payload: new URLSearchParams({
          grant_type: 'refresh_token',
          refresh_token: sharedRefreshToken,
        }).toString(),
      }),
    ]);

    expect(procARefreshRes.statusCode).toBe(200);
    expect(procBRefreshRes.statusCode).toBe(200);
    const procABody = procARefreshRes.json();
    const procBBody = procBRefreshRes.json();
    expect(procABody.access_token).not.toBe(procBBody.access_token);
    expect(procABody.refresh_token).not.toBe(procBBody.refresh_token);

    // 4. Verify BOTH concurrent processes can use MCP 2026-07-28 single-POST requests without 400 fallback!
    const modernMeta = {
      [PROTOCOL_VERSION_META_KEY]: '2026-07-28',
      [CLIENT_CAPABILITIES_META_KEY]: {},
      [CLIENT_INFO_META_KEY]: {
        name: 'Google Antigravity',
        version: '2.0.0',
      },
    };

    const discoverRes = await app.inject({
      method: 'POST',
      url: '/mcp',
      headers: {
        ...MCP_HEADERS,
        authorization: `Bearer ${procABody.access_token}`,
        'mcp-protocol-version': '2026-07-28',
        'mcp-method': 'server/discover',
      },
      payload: {
        jsonrpc: '2.0',
        id: 1,
        method: 'server/discover',
        params: { _meta: modernMeta },
      },
    });
    expect(discoverRes.statusCode).toBe(200);
    expect(discoverRes.json().result.supportedVersions).toContain('2026-07-28');

    const toolsList2026Res = await app.inject({
      method: 'POST',
      url: '/mcp',
      headers: {
        ...MCP_HEADERS,
        authorization: `Bearer ${procBBody.access_token}`,
        'mcp-protocol-version': '2026-07-28',
        'mcp-method': 'tools/list',
      },
      payload: {
        jsonrpc: '2.0',
        id: 2,
        method: 'tools/list',
        params: { _meta: modernMeta },
      },
    });
    expect(toolsList2026Res.statusCode).toBe(200);
    expect(toolsList2026Res.json().result.tools).toHaveLength(35);

    const call2026Res = await app.inject({
      method: 'POST',
      url: '/mcp',
      headers: {
        ...MCP_HEADERS,
        authorization: `Bearer ${procABody.access_token}`,
        'mcp-protocol-version': '2026-07-28',
        'mcp-method': 'tools/call',
        'mcp-name': 'search_pages',
      },
      payload: {
        jsonrpc: '2.0',
        id: 3,
        method: 'tools/call',
        params: {
          name: 'search_pages',
          arguments: { query: 'onboarding' },
          _meta: modernMeta,
        },
      },
    });
    expect(call2026Res.statusCode).toBe(200);
    expect(call2026Res.json().result.content[0].text).toContain(
      'Onboarding Handbook',
    );

    // Also verify 2025-11-25 legacy initialize still works alongside 2026-07-28
    const legacy2025Res = await app.inject({
      method: 'POST',
      url: '/mcp',
      headers: {
        ...MCP_HEADERS,
        authorization: `Bearer ${procBBody.access_token}`,
      },
      payload: {
        jsonrpc: '2.0',
        id: 4,
        method: 'initialize',
        params: {
          protocolVersion: '2025-11-25',
          capabilities: {},
          clientInfo: { name: 'legacy-client', version: '1.0.0' },
        },
      },
    });
    expect(legacy2025Res.statusCode).toBe(200);
    expect(legacy2025Res.json().result.protocolVersion).toBe('2025-11-25');

    // 5. Explicit /api/oauth/revoke on procB's refresh_token followed immediately (<30s) by refresh MUST reject!
    const explicitRevokeRes = await app.inject({
      method: 'POST',
      url: '/api/oauth/revoke',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      payload: new URLSearchParams({
        token: procBBody.refresh_token,
      }).toString(),
    });
    expect(explicitRevokeRes.statusCode).toBe(200);

    // Even if procA's older token exists, it was created BEFORE procB's explicit revocation timestamp,
    // so refreshing procBBody.refresh_token (<30s) MUST NOT be rescued by the rotation grace window!
    await new Promise((r) => setTimeout(r, 5));
    const explicitRevoke2Res = await app.inject({
      method: 'POST',
      url: '/api/oauth/revoke',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      payload: new URLSearchParams({
        token: procABody.refresh_token,
      }).toString(),
    });
    expect(explicitRevoke2Res.statusCode).toBe(200);

    const refreshAfterExplicitRevokeRes = await app.inject({
      method: 'POST',
      url: '/api/oauth/token',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      payload: new URLSearchParams({
        grant_type: 'refresh_token',
        refresh_token: procABody.refresh_token,
      }).toString(),
    });
    expect(refreshAfterExplicitRevokeRes.statusCode).toBe(400);
    expect(refreshAfterExplicitRevokeRes.json().error).toBe('invalid_grant');

    // 6. Confidential client omitting client_id/secret on refresh_token MUST fail 401 invalid_client
    const confDcrRes = await app.inject({
      method: 'POST',
      url: '/api/oauth/register',
      payload: {
        client_name: 'Confidential MCP App',
        redirect_uris: [redirectUri],
        grant_types: ['authorization_code', 'refresh_token'],
        response_types: ['code'],
        token_endpoint_auth_method: 'client_secret_post',
      },
    });
    expect(confDcrRes.statusCode).toBe(201);
    const confClient = confDcrRes.json();

    const confPkce = generatePkcePair();
    const confApproveRes = await app.inject({
      method: 'POST',
      url: '/api/oauth/authorize',
      headers: { cookie: `authToken=${sessionJwt}` },
      payload: {
        response_type: 'code',
        client_id: confClient.client_id,
        redirect_uri: redirectUri,
        code_challenge: confPkce.codeChallenge,
        code_challenge_method: 'S256',
        approved: true,
        approvedScopes: ['read'],
      },
    });
    const confCode = new URL(
      confApproveRes.json().data.redirectUrl,
    ).searchParams.get('code')!;

    const confTokenRes = await app.inject({
      method: 'POST',
      url: '/api/oauth/token',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      payload: new URLSearchParams({
        grant_type: 'authorization_code',
        client_id: confClient.client_id,
        client_secret: confClient.client_secret,
        code: confCode,
        redirect_uri: redirectUri,
        code_verifier: confPkce.codeVerifier,
      }).toString(),
    });
    expect(confTokenRes.statusCode).toBe(200);
    const confRefreshToken: string = confTokenRes.json().refresh_token;

    const confUnauthedRefreshRes = await app.inject({
      method: 'POST',
      url: '/api/oauth/token',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      payload: new URLSearchParams({
        grant_type: 'refresh_token',
        refresh_token: confRefreshToken,
      }).toString(),
    });
    expect(confUnauthedRefreshRes.statusCode).toBe(401);
    expect(confUnauthedRefreshRes.json().error).toBe('invalid_client');
  });

  it('Flow D: Streamable HTTP /mcp Base end-to-end lifecycle (create_base -> get_base -> create_base_row with name/option resolution & Markdown body -> query_base_rows -> export_base_csv -> read-only OAuth insufficient_scope rejection)', async () => {
    const sessionJwt = await tokenService.generateAccessToken(
      userState,
      SESSION_ID,
    );

    // 1. Create Personal API key for full read+write MCP calls
    const createKeyRes = await app.inject({
      method: 'POST',
      url: '/api/api-keys/create',
      headers: { cookie: `authToken=${sessionJwt}` },
      payload: { name: 'Base MCP Agent' },
    });
    expect(createKeyRes.statusCode).toBe(200);
    const apiKeyToken: string = createKeyRes.json().data.token;

    // 2. Verify tools/list over /mcp exposes all 35 tools and zero delete_* tools
    const listRes = await app.inject({
      method: 'POST',
      url: '/mcp',
      headers: {
        ...MCP_HEADERS,
        authorization: `Bearer ${apiKeyToken}`,
      },
      payload: {
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/list',
        params: {},
      },
    });
    expect(listRes.statusCode).toBe(200);
    const listedTools = listRes.json().result.tools;
    expect(listedTools).toHaveLength(35);
    const toolNames = listedTools.map((t: any) => t.name);
    expect(toolNames).toEqual(
      expect.arrayContaining([
        'list_bases',
        'get_base',
        'query_base_rows',
        'get_base_row',
        'export_base_csv',
        'create_base',
        'create_base_row',
        'update_base_row',
      ]),
    );
    expect(
      toolNames.filter((n: string) => n.startsWith('delete_')),
    ).toHaveLength(0);

    // 3. Create Base over /mcp
    const createBaseRes = await app.inject({
      method: 'POST',
      url: '/mcp',
      headers: {
        ...MCP_HEADERS,
        authorization: `Bearer ${apiKeyToken}`,
      },
      payload: {
        jsonrpc: '2.0',
        id: 2,
        method: 'tools/call',
        params: {
          name: 'create_base',
          arguments: {
            spaceId: SPACE_ID,
            title: 'Release Roadmap',
            icon: '🗂️',
            template: 'table',
          },
        },
      },
    });
    expect(createBaseRes.statusCode).toBe(200);
    const createBaseResult = createBaseRes.json().result;
    expect(createBaseResult.isError).toBeFalsy();
    expect(createBaseResult.content[0].text).toContain('# Base Created');
    expect(createBaseResult.content[0].text).toContain(CREATED_BASE_ID);
    expect(baseSchemaServiceMock.createBase).toHaveBeenCalledTimes(1);

    // 4. Inspect Base schema & views via get_base
    const getBaseRes = await app.inject({
      method: 'POST',
      url: '/mcp',
      headers: {
        ...MCP_HEADERS,
        authorization: `Bearer ${apiKeyToken}`,
      },
      payload: {
        jsonrpc: '2.0',
        id: 3,
        method: 'tools/call',
        params: {
          name: 'get_base',
          arguments: { pageId: CREATED_BASE_ID },
        },
      },
    });
    expect(getBaseRes.statusCode).toBe(200);
    const getBaseResult = getBaseRes.json().result;
    expect(getBaseResult.isError).toBeFalsy();
    expect(getBaseResult.content[0].text).toContain('# Release Roadmap');
    expect(getBaseResult.content[0].text).toContain(PROP_STATUS_ID);
    expect(getBaseResult.content[0].text).toContain('In progress');

    // 5. Create row using human-readable property names & status option name + Markdown row body
    const createRowRes = await app.inject({
      method: 'POST',
      url: '/mcp',
      headers: {
        ...MCP_HEADERS,
        authorization: `Bearer ${apiKeyToken}`,
      },
      payload: {
        jsonrpc: '2.0',
        id: 4,
        method: 'tools/call',
        params: {
          name: 'create_base_row',
          arguments: {
            pageId: CREATED_BASE_ID,
            cells: {
              name: 'Implement Open MCP Base',
              status: 'in progress',
            },
            content:
              '## Rollout Plan\n\nShip all 15 non-destructive Base tools.',
          },
        },
      },
    });
    expect(createRowRes.statusCode).toBe(200);
    const createRowResult = createRowRes.json().result;
    expect(createRowResult.isError).toBeFalsy();
    expect(createRowResult.content[0].text).toContain('# Base Row Created');
    expect(createRowResult.content[0].text).toContain(CREATED_BASE_ROW_ID);
    expect(baseRowsServiceMock.createRow).toHaveBeenCalledWith(
      expect.objectContaining({
        pageId: CREATED_BASE_ID,
        cells: {
          [PROP_NAME_ID]: 'Implement Open MCP Base',
          [PROP_STATUS_ID]: OPT_DOING_ID,
        },
      }),
      expect.objectContaining({ id: WORKSPACE_ID }),
      expect.objectContaining({ id: USER_ID }),
    );
    expect(baseRowsServiceMock.ensureRowPage).toHaveBeenCalledTimes(1);
    expect(pageServiceMock.update).toHaveBeenCalledTimes(1);

    // 6. Query Base rows over /mcp resolving property name & option name in filter
    const queryRowsRes = await app.inject({
      method: 'POST',
      url: '/mcp',
      headers: {
        ...MCP_HEADERS,
        authorization: `Bearer ${apiKeyToken}`,
      },
      payload: {
        jsonrpc: '2.0',
        id: 5,
        method: 'tools/call',
        params: {
          name: 'query_base_rows',
          arguments: {
            pageId: CREATED_BASE_ID,
            filters: [
              {
                propertyId: 'Status',
                operator: 'eq',
                value: 'In progress',
              },
            ],
          },
        },
      },
    });
    expect(queryRowsRes.statusCode).toBe(200);
    const queryRowsResult = queryRowsRes.json().result;
    expect(queryRowsResult.isError).toBeFalsy();
    expect(queryRowsResult.content[0].text).toContain(
      'Implement Open MCP Base',
    );
    expect(queryRowsResult.content[0].text).toContain('In progress');

    // 7. Export CSV over /mcp
    const exportCsvRes = await app.inject({
      method: 'POST',
      url: '/mcp',
      headers: {
        ...MCP_HEADERS,
        authorization: `Bearer ${apiKeyToken}`,
      },
      payload: {
        jsonrpc: '2.0',
        id: 6,
        method: 'tools/call',
        params: {
          name: 'export_base_csv',
          arguments: {
            pageId: CREATED_BASE_ID,
            visiblePropertyIds: ['Name', 'Status'],
          },
        },
      },
    });
    expect(exportCsvRes.statusCode).toBe(200);
    const exportCsvResult = exportCsvRes.json().result;
    expect(exportCsvResult.isError).toBeFalsy();
    expect(exportCsvResult.content[0].text).toContain('```csv');
    expect(exportCsvResult.content[0].text).toContain(
      'Implement Open MCP Base,In progress',
    );

    // 8. Issue a read-only OAuth 2.1 access token and verify Base read tools work while create_base_row is blocked with insufficient_scope
    const redirectUri = 'http://127.0.0.1:54325/oauth/callback';
    const dcrRes = await app.inject({
      method: 'POST',
      url: '/api/oauth/register',
      payload: {
        client_name: 'Read-Only Base Reader',
        redirect_uris: [redirectUri],
        grant_types: ['authorization_code', 'refresh_token'],
        response_types: ['code'],
        token_endpoint_auth_method: 'none',
      },
    });
    expect(dcrRes.statusCode).toBe(201);
    const clientId: string = dcrRes.json().client_id;

    const pkce = generatePkcePair();
    const approveRes = await app.inject({
      method: 'POST',
      url: '/api/oauth/authorize',
      headers: { cookie: `authToken=${sessionJwt}` },
      payload: {
        response_type: 'code',
        client_id: clientId,
        redirect_uri: redirectUri,
        code_challenge: pkce.codeChallenge,
        code_challenge_method: 'S256',
        approved: true,
        approvedScopes: ['read'],
      },
    });
    expect(approveRes.statusCode).toBe(200);
    const authCode = new URL(
      approveRes.json().data.redirectUrl,
    ).searchParams.get('code')!;

    const tokenRes = await app.inject({
      method: 'POST',
      url: '/api/oauth/token',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      payload: new URLSearchParams({
        grant_type: 'authorization_code',
        client_id: clientId,
        code: authCode,
        redirect_uri: redirectUri,
        code_verifier: pkce.codeVerifier,
      }).toString(),
    });
    expect(tokenRes.statusCode).toBe(200);
    const readOnlyToken: string = tokenRes.json().access_token;

    // Read-only OAuth token succeeds on get_base
    const readOnlyGetBaseRes = await app.inject({
      method: 'POST',
      url: '/mcp',
      headers: {
        ...MCP_HEADERS,
        authorization: `Bearer ${readOnlyToken}`,
      },
      payload: {
        jsonrpc: '2.0',
        id: 7,
        method: 'tools/call',
        params: {
          name: 'get_base',
          arguments: { pageId: CREATED_BASE_ID },
        },
      },
    });
    expect(readOnlyGetBaseRes.statusCode).toBe(200);
    expect(readOnlyGetBaseRes.json().result.isError).toBeFalsy();

    // Read-only OAuth token is blocked on create_base_row with insufficient_scope
    baseRowsServiceMock.createRow.mockClear();
    const blockedCreateRowRes = await app.inject({
      method: 'POST',
      url: '/mcp',
      headers: {
        ...MCP_HEADERS,
        authorization: `Bearer ${readOnlyToken}`,
      },
      payload: {
        jsonrpc: '2.0',
        id: 8,
        method: 'tools/call',
        params: {
          name: 'create_base_row',
          arguments: {
            pageId: CREATED_BASE_ID,
            cells: { Name: 'Unauthorized Row' },
          },
        },
      },
    });
    expect(blockedCreateRowRes.statusCode).toBe(200);
    expect(blockedCreateRowRes.json().result).toEqual({
      isError: true,
      content: [
        {
          type: 'text',
          text: "Error (insufficient_scope): Tool 'create_base_row' requires the 'write' scope, but this connection is authorized in read-only mode.",
        },
      ],
    });
    expect(baseRowsServiceMock.createRow).not.toHaveBeenCalled();
  });
});
