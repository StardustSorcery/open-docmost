import { Injectable } from '@nestjs/common';
import { InjectKysely } from 'nestjs-kysely';
import { ExpressionBuilder, sql } from 'kysely';
import { jsonObjectFrom } from 'kysely/helpers/postgres';
import { KyselyDB } from '@docmost/db/types/kysely.types';
import { ApiKeys, DB } from '@docmost/db/types/db';
import {
  InsertableApiKey,
  UpdatableApiKey,
} from '@docmost/db/types/entity.types';
import { executeWithCursorPagination } from '@docmost/db/pagination/cursor-pagination';
import { ListApiKeysDto } from '../dto/open-api-key.dto';

export interface ApiKeyCreatorSummary {
  id: string;
  name: string;
  avatarUrl: string | null;
}

export interface ApiKeySummary {
  id: string;
  name: string | null;
  scopes?: unknown;
  creatorId: string;
  workspaceId: string;
  expiresAt: Date | null;
  lastUsedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
  creator?: ApiKeyCreatorSummary | null;
}

export type IApiKeySummary = ApiKeySummary;

@Injectable()
export class OpenApiKeyRepo {
  private readonly summaryFields: Array<
    Exclude<keyof ApiKeys, 'deletedAt'> & string
  > = [
    'id',
    'name',
    'scopes',
    'creatorId',
    'workspaceId',
    'expiresAt',
    'lastUsedAt',
    'createdAt',
    'updatedAt',
  ];

  constructor(@InjectKysely() private readonly db: KyselyDB) {}

  withCreator(eb: ExpressionBuilder<DB, 'apiKeys'>) {
    return jsonObjectFrom(
      eb
        .selectFrom('users')
        .select(['users.id', 'users.name', 'users.avatarUrl'])
        .whereRef('users.id', '=', 'apiKeys.creatorId'),
    ).as('creator');
  }

  async findPaginated(opts: {
    workspaceId: string;
    creatorId?: string;
    adminView?: boolean;
    pagination: ListApiKeysDto;
  }) {
    let query = this.db
      .selectFrom('apiKeys')
      .select(this.summaryFields)
      .select((eb) => this.withCreator(eb))
      .where('workspaceId', '=', opts.workspaceId)
      .where('deletedAt', 'is', null);

    if (!opts.adminView) {
      query = query.where('creatorId', '=', opts.creatorId ?? '');
    }

    const searchQuery = opts.pagination.query?.trim();
    if (searchQuery) {
      const pattern = `%${searchQuery}%`;
      query = query.where((eb) => {
        const keyNameMatch = eb(
          sql`f_unaccent(api_keys.name)`,
          'ilike',
          sql`f_unaccent(${pattern})`,
        );

        if (!opts.adminView) {
          return keyNameMatch;
        }

        const creatorMatch = eb.exists(
          eb
            .selectFrom('users')
            .select('users.id')
            .whereRef('users.id', '=', 'apiKeys.creatorId')
            .where((ueb) =>
              ueb(
                sql`f_unaccent(users.name)`,
                'ilike',
                sql`f_unaccent(${pattern})`,
              ).or(
                sql`f_unaccent(users.email)`,
                'ilike',
                sql`f_unaccent(${pattern})`,
              ),
            ),
        );

        return eb.or([keyNameMatch, creatorMatch]);
      });
    }

    return executeWithCursorPagination(query, {
      perPage: opts.pagination.limit ?? 20,
      cursor: opts.pagination.cursor,
      beforeCursor: opts.pagination.beforeCursor,
      fields: [
        { expression: 'createdAt', direction: 'desc' },
        { expression: 'id', direction: 'desc' },
      ],
      parseCursor: (c) => ({
        createdAt: new Date(c.createdAt),
        id: c.id,
      }),
    });
  }

  async findActiveById(
    apiKeyId: string,
    workspaceId: string,
  ): Promise<ApiKeySummary | undefined> {
    return this.db
      .selectFrom('apiKeys')
      .select(this.summaryFields)
      .select((eb) => this.withCreator(eb))
      .where('id', '=', apiKeyId)
      .where('workspaceId', '=', workspaceId)
      .where('deletedAt', 'is', null)
      .executeTakeFirst();
  }

  async insertApiKey(data: InsertableApiKey): Promise<ApiKeySummary> {
    return this.db
      .insertInto('apiKeys')
      .values(data)
      .returning(this.summaryFields)
      .executeTakeFirstOrThrow();
  }

  async updateApiKey(
    apiKeyId: string,
    workspaceId: string,
    data: UpdatableApiKey,
  ): Promise<ApiKeySummary | undefined> {
    return this.db
      .updateTable('apiKeys')
      .set({
        ...data,
        updatedAt: new Date(),
      })
      .where('id', '=', apiKeyId)
      .where('workspaceId', '=', workspaceId)
      .where('deletedAt', 'is', null)
      .returning(this.summaryFields)
      .returning((eb) => this.withCreator(eb))
      .executeTakeFirst();
  }

  async softDeleteApiKey(apiKeyId: string, workspaceId: string): Promise<void> {
    const now = new Date();
    await this.db
      .updateTable('apiKeys')
      .set({
        deletedAt: now,
        updatedAt: now,
      })
      .where('id', '=', apiKeyId)
      .where('workspaceId', '=', workspaceId)
      .where('deletedAt', 'is', null)
      .execute();
  }

  async touchLastUsedAt(apiKeyId: string, workspaceId: string): Promise<void> {
    await this.db
      .updateTable('apiKeys')
      .set({
        lastUsedAt: new Date(),
      })
      .where('id', '=', apiKeyId)
      .where('workspaceId', '=', workspaceId)
      .execute();
  }
}
