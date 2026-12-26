import {
  BadRequestException,
  Inject,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { generateJitteredKeyBetween } from 'fractional-indexing-jittered';
import type { User, Workspace } from '@docmost/db/types/entity.types';
import { EventName } from '../../../common/events/event.contants';
import {
  BASE_FILTER_CONJUNCTIONS,
  BASE_FILTER_OPERATORS,
  BASE_SORT_DIRECTIONS,
  BASE_VIEW_TYPES,
  OPEN_BASE_ACCESS_SERVICE,
  OPEN_BASE_REALTIME_PUBLISHER,
  type BaseFilterCondition,
  type BaseFilterConjunction,
  type BaseFilterOperator,
  type BaseSortDirection,
  type BaseSortRule,
  type BaseViewConfig,
  type BaseViewType,
  type CreateBaseViewRequest,
  type DeleteBaseViewRequest,
  type IBaseViewDeleteResponse,
  type IBaseViewMutationResponse,
  type IOpenBaseAccessService,
  type IOpenBaseRealtimePublisher,
  type UpdateBaseViewRequest,
} from '../../open-base.interfaces';
import { OpenBaseSchemaViewsRepo } from '../repos/open-base-schema-views.repo';

export function computeFractionalPosition(
  orderedPeers: ReadonlyArray<{ id: string; position: string }>,
  opts?: { afterId?: string | null; beforeId?: string | null },
): string {
  const afterId = opts?.afterId;
  const beforeId = opts?.beforeId;

  if (afterId === undefined && beforeId === undefined) {
    const lastPos = orderedPeers[orderedPeers.length - 1]?.position ?? null;
    return generateJitteredKeyBetween(lastPos, null);
  }

  if (typeof afterId === 'string' && typeof beforeId === 'string') {
    const afterIdx = orderedPeers.findIndex((p) => p.id === afterId);
    const beforeIdx = orderedPeers.findIndex((p) => p.id === beforeId);
    if (afterIdx === -1 || beforeIdx === -1) {
      throw new BadRequestException('Anchor item not found');
    }
    const afterPos = orderedPeers[afterIdx].position;
    const beforePos = orderedPeers[beforeIdx].position;
    if (afterPos > beforePos) {
      throw new BadRequestException('afterId must precede beforeId');
    }
    if (afterPos < beforePos) {
      return generateJitteredKeyBetween(afterPos, beforePos);
    }
    const nextDistinct =
      orderedPeers.slice(afterIdx + 1).find((p) => p.position > afterPos)
        ?.position ?? null;
    return generateJitteredKeyBetween(afterPos, nextDistinct);
  }

  if (typeof afterId === 'string') {
    const afterIdx = orderedPeers.findIndex((p) => p.id === afterId);
    if (afterIdx === -1) {
      throw new BadRequestException('Anchor item not found');
    }
    const prevPos = orderedPeers[afterIdx].position;
    const nextPos =
      orderedPeers.slice(afterIdx + 1).find((p) => p.position > prevPos)
        ?.position ?? null;
    return generateJitteredKeyBetween(prevPos, nextPos);
  }

  if (typeof beforeId === 'string') {
    const beforeIdx = orderedPeers.findIndex((p) => p.id === beforeId);
    if (beforeIdx === -1) {
      throw new BadRequestException('Anchor item not found');
    }
    const nextPos = orderedPeers[beforeIdx].position;
    const prevPos =
      [...orderedPeers.slice(0, beforeIdx)]
        .reverse()
        .find((p) => p.position < nextPos)?.position ?? null;
    return generateJitteredKeyBetween(prevPos, nextPos);
  }

  if (afterId === null) {
    const firstPos = orderedPeers[0]?.position ?? null;
    return generateJitteredKeyBetween(null, firstPos);
  }

  const lastPos = orderedPeers[orderedPeers.length - 1]?.position ?? null;
  return generateJitteredKeyBetween(lastPos, null);
}

const VALID_FILTER_OPERATORS = new Set<string>(BASE_FILTER_OPERATORS);
const VALID_FILTER_CONJUNCTIONS = new Set<string>(BASE_FILTER_CONJUNCTIONS);
const VALID_SORT_DIRECTIONS = new Set<string>(BASE_SORT_DIRECTIONS);
const VALID_VIEW_TYPES = new Set<string>(BASE_VIEW_TYPES);

export function validateAndSanitizeViewConfig(
  rawConfig?: Partial<BaseViewConfig> | null,
): Partial<BaseViewConfig> {
  if (!rawConfig || typeof rawConfig !== 'object') {
    return {};
  }

  const sanitized: Partial<BaseViewConfig> = {};

  if (rawConfig.columnOrder !== undefined) {
    if (
      !Array.isArray(rawConfig.columnOrder) ||
      !rawConfig.columnOrder.every((id) => typeof id === 'string')
    ) {
      throw new BadRequestException('columnOrder must be an array of strings');
    }
    sanitized.columnOrder = Array.from(new Set(rawConfig.columnOrder));
  }

  if (rawConfig.columnWidths !== undefined) {
    if (
      !rawConfig.columnWidths ||
      typeof rawConfig.columnWidths !== 'object' ||
      Array.isArray(rawConfig.columnWidths)
    ) {
      throw new BadRequestException(
        'columnWidths must be a map of property widths',
      );
    }
    const widths: Record<string, number> = {};
    for (const [propId, width] of Object.entries(rawConfig.columnWidths)) {
      if (typeof width !== 'number' || !Number.isFinite(width)) {
        throw new BadRequestException('Column width must be a finite number');
      }
      if (width < 80 || width > 800) {
        throw new BadRequestException(
          'Column width must be between 80 and 800',
        );
      }
      widths[propId] = Math.round(width);
    }
    sanitized.columnWidths = widths;
  }

  if (rawConfig.hiddenPropertyIds !== undefined) {
    if (
      !Array.isArray(rawConfig.hiddenPropertyIds) ||
      !rawConfig.hiddenPropertyIds.every((id) => typeof id === 'string')
    ) {
      throw new BadRequestException(
        'hiddenPropertyIds must be an array of strings',
      );
    }
    sanitized.hiddenPropertyIds = Array.from(
      new Set(rawConfig.hiddenPropertyIds),
    );
  }

  if (rawConfig.filters !== undefined) {
    if (!Array.isArray(rawConfig.filters)) {
      throw new BadRequestException('filters must be an array');
    }
    const filters: BaseFilterCondition[] = rawConfig.filters.map((f) => {
      if (
        !f ||
        typeof f !== 'object' ||
        typeof f.id !== 'string' ||
        !f.id.trim() ||
        typeof f.propertyId !== 'string' ||
        !f.propertyId.trim()
      ) {
        throw new BadRequestException(
          'Each filter must include a non-empty id and propertyId',
        );
      }
      if (
        typeof f.operator !== 'string' ||
        !VALID_FILTER_OPERATORS.has(f.operator)
      ) {
        throw new BadRequestException(
          `Invalid filter operator: ${String(f.operator)}`,
        );
      }
      return {
        id: f.id,
        propertyId: f.propertyId,
        operator: f.operator as BaseFilterOperator,
        ...(f.value !== undefined ? { value: f.value } : {}),
      };
    });
    sanitized.filters = filters;
  }

  if (rawConfig.filterConjunction !== undefined) {
    if (
      typeof rawConfig.filterConjunction !== 'string' ||
      !VALID_FILTER_CONJUNCTIONS.has(rawConfig.filterConjunction)
    ) {
      throw new BadRequestException('filterConjunction must be "and" or "or"');
    }
    sanitized.filterConjunction =
      rawConfig.filterConjunction as BaseFilterConjunction;
  }

  if (rawConfig.sorts !== undefined) {
    if (!Array.isArray(rawConfig.sorts)) {
      throw new BadRequestException('sorts must be an array');
    }
    const sorts: BaseSortRule[] = rawConfig.sorts.map((s) => {
      if (
        !s ||
        typeof s !== 'object' ||
        typeof s.propertyId !== 'string' ||
        !s.propertyId.trim()
      ) {
        throw new BadRequestException(
          'Each sort rule must include a non-empty propertyId',
        );
      }
      if (
        typeof s.direction !== 'string' ||
        !VALID_SORT_DIRECTIONS.has(s.direction)
      ) {
        throw new BadRequestException(
          `Invalid sort direction: ${String(s.direction)}`,
        );
      }
      return {
        propertyId: s.propertyId,
        direction: s.direction as BaseSortDirection,
      };
    });
    sanitized.sorts = sorts;
  }

  if (rawConfig.groupByPropertyId !== undefined) {
    if (
      rawConfig.groupByPropertyId !== null &&
      typeof rawConfig.groupByPropertyId !== 'string'
    ) {
      throw new BadRequestException(
        'groupByPropertyId must be a string or null',
      );
    }
    sanitized.groupByPropertyId = rawConfig.groupByPropertyId;
  }

  if (rawConfig.collapsedGroupKeys !== undefined) {
    if (
      !Array.isArray(rawConfig.collapsedGroupKeys) ||
      !rawConfig.collapsedGroupKeys.every((k) => typeof k === 'string')
    ) {
      throw new BadRequestException(
        'collapsedGroupKeys must be an array of strings',
      );
    }
    sanitized.collapsedGroupKeys = Array.from(
      new Set(rawConfig.collapsedGroupKeys),
    );
  }

  if (rawConfig.wrapCells !== undefined) {
    if (typeof rawConfig.wrapCells !== 'boolean') {
      throw new BadRequestException('wrapCells must be a boolean');
    }
    sanitized.wrapCells = rawConfig.wrapCells;
  }

  return sanitized;
}

@Injectable()
export class OpenBaseViewsService {
  constructor(
    private readonly repo: OpenBaseSchemaViewsRepo,
    @Inject(OPEN_BASE_ACCESS_SERVICE)
    private readonly accessService: IOpenBaseAccessService,
    @Optional()
    @Inject(OPEN_BASE_REALTIME_PUBLISHER)
    private readonly realtimePublisher?: IOpenBaseRealtimePublisher,
    @Optional() private readonly eventEmitter?: EventEmitter2,
  ) {}

  async createView(
    user: User,
    workspace: Workspace,
    dto: CreateBaseViewRequest,
  ): Promise<IBaseViewMutationResponse> {
    const { page } = await this.accessService.requireEditAccess(
      dto.pageId,
      workspace,
      user,
    );

    const viewType: BaseViewType = dto.type ?? 'table';
    if (!VALID_VIEW_TYPES.has(viewType)) {
      throw new BadRequestException(`Invalid view type: ${String(viewType)}`);
    }

    const sanitizedConfig = validateAndSanitizeViewConfig(dto.config);

    const view = await this.repo.withTransaction(async (trx) => {
      const existingViews = await this.repo.findViewsByPageId(page.id, trx);
      const aliveProps = await this.repo.findAlivePropertiesByPageId(
        page.id,
        trx,
      );

      let resolvedName: string;
      if (dto.name !== undefined && dto.name !== null) {
        resolvedName = dto.name.trim();
        if (!resolvedName) {
          throw new BadRequestException('View name cannot be empty');
        }
        if (resolvedName.length > 120) {
          throw new BadRequestException(
            'View name cannot exceed 120 characters',
          );
        }
      } else {
        const baseLabel = viewType === 'board' ? 'Board' : 'Table';
        const usedLowerNames = new Set(
          existingViews.map((v) => v.name.trim().toLowerCase()),
        );
        if (!usedLowerNames.has(baseLabel.toLowerCase())) {
          resolvedName = baseLabel;
        } else {
          let suffix = 2;
          while (usedLowerNames.has(`${baseLabel} ${suffix}`.toLowerCase())) {
            suffix += 1;
          }
          resolvedName = `${baseLabel} ${suffix}`;
        }
      }

      const finalConfig: BaseViewConfig = {
        ...sanitizedConfig,
      };
      if (!finalConfig.columnOrder) {
        finalConfig.columnOrder = aliveProps.map((p) => p.id);
      }
      if (viewType === 'board' && finalConfig.groupByPropertyId === undefined) {
        const defaultGroupProp =
          aliveProps.find((p) => p.type === 'status') ??
          aliveProps.find((p) => p.type === 'select');
        if (defaultGroupProp) {
          finalConfig.groupByPropertyId = defaultGroupProp.id;
        }
      }

      const position = computeFractionalPosition(existingViews, {
        afterId: dto.afterViewId,
      });

      return this.repo.insertView(
        {
          pageId: page.id,
          workspaceId: workspace.id,
          creatorId: user.id,
          name: resolvedName,
          type: viewType,
          position,
          config: finalConfig as any,
        },
        trx,
      );
    });

    this.eventEmitter?.emit(EventName.BASE_VIEW_CREATED, {
      pageId: page.id,
      workspaceId: workspace.id,
      viewId: view.id,
      actorId: user.id,
    });

    this.realtimePublisher?.publishBaseEvent({
      event: 'base:view:created',
      pageId: page.id,
      actorId: user.id,
      payload: { view },
    });

    return { view };
  }

  async updateView(
    user: User,
    workspace: Workspace,
    dto: UpdateBaseViewRequest,
  ): Promise<IBaseViewMutationResponse> {
    const { page } = await this.accessService.requireEditAccess(
      dto.pageId,
      workspace,
      user,
    );

    if (dto.type !== undefined && !VALID_VIEW_TYPES.has(dto.type)) {
      throw new BadRequestException(`Invalid view type: ${String(dto.type)}`);
    }

    let nextName: string | undefined;
    if (dto.name !== undefined) {
      nextName = dto.name.trim();
      if (!nextName) {
        throw new BadRequestException('View name cannot be empty');
      }
      if (nextName.length > 120) {
        throw new BadRequestException('View name cannot exceed 120 characters');
      }
    }

    const sanitizedConfigPatch =
      dto.config !== undefined
        ? validateAndSanitizeViewConfig(dto.config)
        : undefined;

    const view = await this.repo.withTransaction(async (trx) => {
      const existing = await this.repo.findViewById(page.id, dto.viewId, trx);
      if (!existing) {
        throw new NotFoundException('View not found');
      }

      let nextPosition: string | undefined;
      if (dto.afterViewId !== undefined || dto.beforeViewId !== undefined) {
        const allViews = await this.repo.findViewsByPageId(page.id, trx);
        const peers = allViews.filter((v) => v.id !== existing.id);
        nextPosition = computeFractionalPosition(peers, {
          afterId: dto.afterViewId,
          beforeId: dto.beforeViewId,
        });
      }

      const mergedConfig: BaseViewConfig | undefined =
        sanitizedConfigPatch !== undefined
          ? {
              ...(existing.config ?? {}),
              ...sanitizedConfigPatch,
            }
          : undefined;

      return this.repo.updateView(
        page.id,
        existing.id,
        {
          ...(nextName !== undefined ? { name: nextName } : {}),
          ...(dto.type !== undefined ? { type: dto.type } : {}),
          ...(nextPosition !== undefined ? { position: nextPosition } : {}),
          ...(mergedConfig !== undefined ? { config: mergedConfig } : {}),
        },
        trx,
      );
    });

    this.eventEmitter?.emit(EventName.BASE_VIEW_UPDATED, {
      pageId: page.id,
      workspaceId: workspace.id,
      viewId: view.id,
      actorId: user.id,
    });

    this.realtimePublisher?.publishBaseEvent({
      event: 'base:view:updated',
      pageId: page.id,
      actorId: user.id,
      payload: { view },
    });

    return { view };
  }

  async deleteView(
    user: User,
    workspace: Workspace,
    dto: DeleteBaseViewRequest,
  ): Promise<IBaseViewDeleteResponse> {
    const { page } = await this.accessService.requireEditAccess(
      dto.pageId,
      workspace,
      user,
    );

    const deletedViewId = await this.repo.withTransaction(async (trx) => {
      const existing = await this.repo.findViewById(page.id, dto.viewId, trx);
      if (!existing) {
        throw new NotFoundException('View not found');
      }

      const count = await this.repo.countViewsByPageId(page.id, trx);
      if (count <= 1) {
        throw new BadRequestException('Cannot delete the last view of a base');
      }

      await this.repo.deleteView(page.id, existing.id, trx);
      return existing.id;
    });

    this.eventEmitter?.emit(EventName.BASE_VIEW_DELETED, {
      pageId: page.id,
      workspaceId: workspace.id,
      viewId: deletedViewId,
      actorId: user.id,
    });

    this.realtimePublisher?.publishBaseEvent({
      event: 'base:view:deleted',
      pageId: page.id,
      actorId: user.id,
      payload: { deletedViewId },
    });

    return { deletedViewId };
  }
}
