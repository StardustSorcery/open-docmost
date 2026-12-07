import { Injectable } from '@nestjs/common';
import { InjectKysely } from 'nestjs-kysely';
import { sql } from 'kysely';
import { KyselyDB, KyselyTransaction } from '@docmost/db/types/kysely.types';
import { dbOrTx, executeTx } from '@docmost/db/utils';
import {
  Json,
  OauthAuthorizationCodes,
  OauthClients,
  OauthGrants,
  OauthTokens,
} from '@docmost/db/types/db';
import {
  OAuthAuthorizationCode,
  OAuthClient,
  OAuthGrant,
  OAuthToken,
} from '@docmost/db/types/entity.types';

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isUuid(value: string | undefined | null): value is string {
  return typeof value === 'string' && UUID_REGEX.test(value);
}

function toJsonb(value: unknown) {
  return sql<Json>`${JSON.stringify(value)}::text::jsonb`;
}

export interface ActiveGrantWithClientRow {
  id: string;
  clientName: string;
  redirectUris: unknown;
  scopes: unknown;
  createdAt: Date;
  lastUsedAt: Date | null;
}

@Injectable()
export class OpenOAuthRepo {
  private readonly clientFields: Array<keyof OauthClients> = [
    'id',
    'name',
    'redirectUris',
    'clientUri',
    'logoUri',
    'grantTypes',
    'scopes',
    'tokenEndpointAuthMethod',
    'secretHash',
    'isDynamic',
    'workspaceId',
    'createdAt',
    'updatedAt',
    'deletedAt',
  ];

  private readonly authCodeFields: Array<keyof OauthAuthorizationCodes> = [
    'id',
    'codeHash',
    'clientId',
    'userId',
    'workspaceId',
    'scopes',
    'redirectUri',
    'codeChallenge',
    'codeChallengeMethod',
    'expiresAt',
    'consumedAt',
    'createdAt',
  ];

  private readonly grantFields: Array<keyof OauthGrants> = [
    'id',
    'userId',
    'clientId',
    'workspaceId',
    'scopes',
    'createdAt',
    'updatedAt',
    'lastUsedAt',
    'revokedAt',
  ];

  private readonly tokenFields: Array<keyof OauthTokens> = [
    'id',
    'grantId',
    'workspaceId',
    'accessTokenJti',
    'refreshTokenHash',
    'scopes',
    'accessExpiresAt',
    'refreshExpiresAt',
    'revokedAt',
    'createdAt',
  ];

  constructor(@InjectKysely() private readonly db: KyselyDB) {}

  async insertClient(
    data: {
      name: string;
      redirectUris: string[];
      clientUri: string | null;
      logoUri: string | null;
      grantTypes: string[];
      scopes: string[];
      tokenEndpointAuthMethod: string;
      secretHash: string | null;
      isDynamic: boolean;
      workspaceId: string;
    },
    trx?: KyselyTransaction,
  ): Promise<OAuthClient> {
    const db = dbOrTx(this.db, trx);
    const now = new Date();
    return db
      .insertInto('oauthClients')
      .values({
        name: data.name,
        redirectUris: toJsonb(data.redirectUris),
        clientUri: data.clientUri,
        logoUri: data.logoUri,
        grantTypes: toJsonb(data.grantTypes),
        scopes: toJsonb(data.scopes),
        tokenEndpointAuthMethod: data.tokenEndpointAuthMethod,
        secretHash: data.secretHash,
        isDynamic: data.isDynamic,
        workspaceId: data.workspaceId,
        createdAt: now,
        updatedAt: now,
      })
      .returning(this.clientFields)
      .executeTakeFirstOrThrow();
  }

  async findClientById(
    clientId: string,
    workspaceId: string,
    trx?: KyselyTransaction,
  ): Promise<OAuthClient | undefined> {
    if (!isUuid(clientId) || !isUuid(workspaceId)) {
      return undefined;
    }
    const db = dbOrTx(this.db, trx);
    return db
      .selectFrom('oauthClients')
      .select(this.clientFields)
      .where('id', '=', clientId)
      .where('workspaceId', '=', workspaceId)
      .where('deletedAt', 'is', null)
      .executeTakeFirst();
  }

  async upsertGrant(
    data: {
      userId: string;
      clientId: string;
      workspaceId: string;
      scopes: string[];
    },
    trx?: KyselyTransaction,
  ): Promise<OAuthGrant> {
    const db = dbOrTx(this.db, trx);
    const now = new Date();
    const scopesJsonb = toJsonb(data.scopes);
    return db
      .insertInto('oauthGrants')
      .values({
        userId: data.userId,
        clientId: data.clientId,
        workspaceId: data.workspaceId,
        scopes: scopesJsonb,
        createdAt: now,
        updatedAt: now,
        lastUsedAt: now,
        revokedAt: null,
      })
      .onConflict((oc) =>
        oc.columns(['userId', 'clientId']).doUpdateSet({
          scopes: scopesJsonb,
          revokedAt: null,
          updatedAt: now,
          lastUsedAt: now,
        }),
      )
      .returning(this.grantFields)
      .executeTakeFirstOrThrow();
  }

  async findGrantById(
    grantId: string,
    workspaceId: string,
    trx?: KyselyTransaction,
  ): Promise<OAuthGrant | undefined> {
    if (!isUuid(grantId) || !isUuid(workspaceId)) {
      return undefined;
    }
    const db = dbOrTx(this.db, trx);
    return db
      .selectFrom('oauthGrants')
      .select(this.grantFields)
      .where('id', '=', grantId)
      .where('workspaceId', '=', workspaceId)
      .executeTakeFirst();
  }

  async findActiveGrantByUserAndClient(
    userId: string,
    clientId: string,
    workspaceId: string,
    trx?: KyselyTransaction,
  ): Promise<OAuthGrant | undefined> {
    if (!isUuid(userId) || !isUuid(clientId) || !isUuid(workspaceId)) {
      return undefined;
    }
    const db = dbOrTx(this.db, trx);
    return db
      .selectFrom('oauthGrants')
      .select(this.grantFields)
      .where('userId', '=', userId)
      .where('clientId', '=', clientId)
      .where('workspaceId', '=', workspaceId)
      .where('revokedAt', 'is', null)
      .executeTakeFirst();
  }

  async listActiveGrantsForUser(
    userId: string,
    workspaceId: string,
    activeSince: Date,
  ): Promise<ActiveGrantWithClientRow[]> {
    if (!isUuid(userId) || !isUuid(workspaceId)) {
      return [];
    }
    return this.db
      .selectFrom('oauthGrants')
      .innerJoin('oauthClients', 'oauthClients.id', 'oauthGrants.clientId')
      .select([
        'oauthGrants.id as id',
        'oauthClients.name as clientName',
        'oauthClients.redirectUris as redirectUris',
        'oauthGrants.scopes as scopes',
        'oauthGrants.createdAt as createdAt',
        'oauthGrants.lastUsedAt as lastUsedAt',
      ])
      .where('oauthGrants.userId', '=', userId)
      .where('oauthGrants.workspaceId', '=', workspaceId)
      .where('oauthGrants.revokedAt', 'is', null)
      .where('oauthClients.deletedAt', 'is', null)
      .where(
        sql<boolean>`COALESCE(${sql.ref('oauthGrants.lastUsedAt')}, ${sql.ref('oauthGrants.createdAt')}) > ${activeSince}`,
      )
      .orderBy('oauthGrants.createdAt', 'desc')
      .execute();
  }

  async touchGrantLastUsed(
    grantId: string,
    now: Date,
    trx?: KyselyTransaction,
  ): Promise<void> {
    if (!isUuid(grantId)) return;
    const db = dbOrTx(this.db, trx);
    await db
      .updateTable('oauthGrants')
      .set({
        lastUsedAt: now,
        updatedAt: now,
      })
      .where('id', '=', grantId)
      .where('revokedAt', 'is', null)
      .execute();
  }

  async revokeGrantAndTokens(
    grantId: string,
    workspaceId: string,
    now: Date,
    existingTrx?: KyselyTransaction,
  ): Promise<void> {
    if (!isUuid(grantId) || !isUuid(workspaceId)) return;
    await executeTx(
      this.db,
      async (trx) => {
        await trx
          .updateTable('oauthGrants')
          .set({
            revokedAt: now,
            updatedAt: now,
          })
          .where('id', '=', grantId)
          .where('workspaceId', '=', workspaceId)
          .where('revokedAt', 'is', null)
          .execute();

        await trx
          .updateTable('oauthTokens')
          .set({ revokedAt: now })
          .where('grantId', '=', grantId)
          .where('workspaceId', '=', workspaceId)
          .where('revokedAt', 'is', null)
          .execute();
      },
      existingTrx,
    );
  }

  async revokeGrantAndTokensByUserAndClient(
    userId: string,
    clientId: string,
    workspaceId: string,
    now: Date,
  ): Promise<void> {
    if (!isUuid(userId) || !isUuid(clientId) || !isUuid(workspaceId)) return;
    await executeTx(this.db, async (trx) => {
      const grant = await trx
        .selectFrom('oauthGrants')
        .select(['id'])
        .where('userId', '=', userId)
        .where('clientId', '=', clientId)
        .where('workspaceId', '=', workspaceId)
        .executeTakeFirst();

      if (!grant) return;

      await trx
        .updateTable('oauthGrants')
        .set({
          revokedAt: now,
          updatedAt: now,
        })
        .where('id', '=', grant.id)
        .where('revokedAt', 'is', null)
        .execute();

      await trx
        .updateTable('oauthTokens')
        .set({ revokedAt: now })
        .where('grantId', '=', grant.id)
        .where('workspaceId', '=', workspaceId)
        .where('revokedAt', 'is', null)
        .execute();
    });
  }

  async revokeAllUserGrantsAndTokens(
    userId: string,
    workspaceId: string,
    now: Date,
  ): Promise<void> {
    if (!isUuid(userId) || !isUuid(workspaceId)) return;
    await executeTx(this.db, async (trx) => {
      const grants = await trx
        .selectFrom('oauthGrants')
        .select(['id'])
        .where('userId', '=', userId)
        .where('workspaceId', '=', workspaceId)
        .execute();

      await trx
        .updateTable('oauthGrants')
        .set({
          revokedAt: now,
          updatedAt: now,
        })
        .where('userId', '=', userId)
        .where('workspaceId', '=', workspaceId)
        .where('revokedAt', 'is', null)
        .execute();

      if (grants.length > 0) {
        const grantIds = grants.map((g) => g.id);
        await trx
          .updateTable('oauthTokens')
          .set({ revokedAt: now })
          .where('grantId', 'in', grantIds)
          .where('workspaceId', '=', workspaceId)
          .where('revokedAt', 'is', null)
          .execute();
      }
    });
  }

  async insertAuthorizationCode(
    data: {
      codeHash: string;
      clientId: string;
      userId: string;
      workspaceId: string;
      scopes: string[];
      redirectUri: string;
      codeChallenge: string;
      codeChallengeMethod: string;
      expiresAt: Date;
    },
    trx?: KyselyTransaction,
  ): Promise<OAuthAuthorizationCode> {
    const db = dbOrTx(this.db, trx);
    return db
      .insertInto('oauthAuthorizationCodes')
      .values({
        codeHash: data.codeHash,
        clientId: data.clientId,
        userId: data.userId,
        workspaceId: data.workspaceId,
        scopes: toJsonb(data.scopes),
        redirectUri: data.redirectUri,
        codeChallenge: data.codeChallenge,
        codeChallengeMethod: data.codeChallengeMethod,
        expiresAt: data.expiresAt,
        consumedAt: null,
        createdAt: new Date(),
      })
      .returning(this.authCodeFields)
      .executeTakeFirstOrThrow();
  }

  async findAuthorizationCodeByHash(
    codeHash: string,
    workspaceId: string,
    trx?: KyselyTransaction,
  ): Promise<OAuthAuthorizationCode | undefined> {
    if (!codeHash || !isUuid(workspaceId)) {
      return undefined;
    }
    const db = dbOrTx(this.db, trx);
    return db
      .selectFrom('oauthAuthorizationCodes')
      .select(this.authCodeFields)
      .where('codeHash', '=', codeHash)
      .where('workspaceId', '=', workspaceId)
      .executeTakeFirst();
  }

  async consumeAuthorizationCode(
    authCodeId: string,
    now: Date,
    trx?: KyselyTransaction,
  ): Promise<boolean> {
    if (!isUuid(authCodeId)) return false;
    const db = dbOrTx(this.db, trx);
    const result = await db
      .updateTable('oauthAuthorizationCodes')
      .set({ consumedAt: now })
      .where('id', '=', authCodeId)
      .where('consumedAt', 'is', null)
      .executeTakeFirst();

    return Number(result?.numUpdatedRows ?? 0) > 0;
  }

  async insertToken(
    data: {
      grantId: string;
      workspaceId: string;
      accessTokenJti: string;
      refreshTokenHash: string;
      scopes: string[];
      accessExpiresAt: Date;
      refreshExpiresAt: Date;
      createdAt?: Date;
    },
    trx?: KyselyTransaction,
  ): Promise<OAuthToken> {
    const db = dbOrTx(this.db, trx);
    return db
      .insertInto('oauthTokens')
      .values({
        grantId: data.grantId,
        workspaceId: data.workspaceId,
        accessTokenJti: data.accessTokenJti,
        refreshTokenHash: data.refreshTokenHash,
        scopes: toJsonb(data.scopes),
        accessExpiresAt: data.accessExpiresAt,
        refreshExpiresAt: data.refreshExpiresAt,
        revokedAt: null,
        createdAt: data.createdAt ?? new Date(),
      })
      .returning(this.tokenFields)
      .executeTakeFirstOrThrow();
  }

  async findTokenByJti(
    accessTokenJti: string,
    workspaceId: string,
  ): Promise<OAuthToken | undefined> {
    if (!accessTokenJti || !isUuid(workspaceId)) {
      return undefined;
    }
    return this.db
      .selectFrom('oauthTokens')
      .select(this.tokenFields)
      .where('workspaceId', '=', workspaceId)
      .where('accessTokenJti', '=', accessTokenJti)
      .executeTakeFirst();
  }

  async findTokenByRefreshHash(
    refreshTokenHash: string,
    workspaceId: string,
    trx?: KyselyTransaction,
  ): Promise<OAuthToken | undefined> {
    if (!refreshTokenHash || !isUuid(workspaceId)) {
      return undefined;
    }
    const db = dbOrTx(this.db, trx);
    return db
      .selectFrom('oauthTokens')
      .select(this.tokenFields)
      .where('workspaceId', '=', workspaceId)
      .where('refreshTokenHash', '=', refreshTokenHash)
      .executeTakeFirst();
  }

  async withGrantLock<T>(
    grantId: string,
    workspaceId: string,
    fn: (
      lockedGrant: OAuthGrant | undefined,
      trx: KyselyTransaction,
    ) => Promise<T>,
  ): Promise<T> {
    return executeTx(this.db, async (trx) => {
      const lockedGrant =
        isUuid(grantId) && isUuid(workspaceId)
          ? await trx
              .selectFrom('oauthGrants')
              .select(this.grantFields)
              .where('id', '=', grantId)
              .where('workspaceId', '=', workspaceId)
              .forUpdate()
              .executeTakeFirst()
          : undefined;
      return fn(lockedGrant, trx);
    });
  }

  async hasActiveSiblingTokenSince(
    grantId: string,
    workspaceId: string,
    excludeTokenId: string,
    since: Date,
    trx?: KyselyTransaction,
  ): Promise<boolean> {
    if (!isUuid(grantId) || !isUuid(workspaceId) || !isUuid(excludeTokenId)) {
      return false;
    }
    const db = dbOrTx(this.db, trx);
    const sibling = await db
      .selectFrom('oauthTokens')
      .select(['id'])
      .where('grantId', '=', grantId)
      .where('workspaceId', '=', workspaceId)
      .where('id', '!=', excludeTokenId)
      .where('revokedAt', 'is', null)
      .where('createdAt', '>=', since)
      .executeTakeFirst();
    return Boolean(sibling);
  }

  async rotateRefreshToken(
    params: {
      oldTokenId: string;
      grantId: string;
      workspaceId: string;
      accessTokenJti: string;
      refreshTokenHash: string;
      scopes: string[];
      accessExpiresAt: Date;
      refreshExpiresAt: Date;
      now: Date;
    },
    existingTrx?: KyselyTransaction,
  ): Promise<boolean> {
    return executeTx(
      this.db,
      async (trx) => {
        const revoked = await trx
          .updateTable('oauthTokens')
          .set({ revokedAt: params.now })
          .where('id', '=', params.oldTokenId)
          .where('revokedAt', 'is', null)
          .executeTakeFirst();

        if (Number(revoked?.numUpdatedRows ?? 0) === 0) {
          return false;
        }

        await trx
          .insertInto('oauthTokens')
          .values({
            grantId: params.grantId,
            workspaceId: params.workspaceId,
            accessTokenJti: params.accessTokenJti,
            refreshTokenHash: params.refreshTokenHash,
            scopes: toJsonb(params.scopes),
            accessExpiresAt: params.accessExpiresAt,
            refreshExpiresAt: params.refreshExpiresAt,
            revokedAt: null,
            createdAt: params.now,
          })
          .execute();

        await trx
          .updateTable('oauthGrants')
          .set({
            lastUsedAt: params.now,
            updatedAt: params.now,
          })
          .where('id', '=', params.grantId)
          .where('revokedAt', 'is', null)
          .execute();

        return true;
      },
      existingTrx,
    );
  }

  async revokeTokenById(
    tokenId: string,
    workspaceId: string,
    now: Date,
  ): Promise<void> {
    if (!isUuid(tokenId) || !isUuid(workspaceId)) return;
    await this.db
      .updateTable('oauthTokens')
      .set({ revokedAt: now })
      .where('id', '=', tokenId)
      .where('workspaceId', '=', workspaceId)
      .where('revokedAt', 'is', null)
      .execute();
  }

  async revokeTokenByJti(
    accessTokenJti: string,
    workspaceId: string,
    now: Date,
  ): Promise<void> {
    if (!accessTokenJti || !isUuid(workspaceId)) return;
    await this.db
      .updateTable('oauthTokens')
      .set({ revokedAt: now })
      .where('accessTokenJti', '=', accessTokenJti)
      .where('workspaceId', '=', workspaceId)
      .where('revokedAt', 'is', null)
      .execute();
  }

  async revokeTokenByRefreshHash(
    refreshTokenHash: string,
    workspaceId: string,
    now: Date,
  ): Promise<void> {
    if (!refreshTokenHash || !isUuid(workspaceId)) return;
    await this.db
      .updateTable('oauthTokens')
      .set({ revokedAt: now })
      .where('refreshTokenHash', '=', refreshTokenHash)
      .where('workspaceId', '=', workspaceId)
      .where('revokedAt', 'is', null)
      .execute();
  }
}
