import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { generateJitteredKeyBetween } from 'fractional-indexing-jittered';
import type { Page, User, Workspace } from '@docmost/db/types/entity.types';
import { EventName } from '../../../common/events/event.contants';
import {
  generateBaseChoiceId,
  generateBasePropertyId,
} from '../../../common/helpers/nanoid.utils';
import type { CreatePageDto } from '../../../core/page/dto/create-page.dto';
import { PageAccessService } from '../../../core/page/page-access/page-access.service';
import { PageService } from '../../../core/page/services/page.service';
import {
  BASE_OPTION_COLORS,
  BASE_PROPERTY_TYPES,
  BASE_TEMPLATE_TYPES,
  OPEN_BASE_CELL_COERCER,
  OPEN_BASE_FORMULA_ENGINE,
  OPEN_BASE_REALTIME_PUBLISHER,
  type BaseCellPatchValue,
  type BaseOptionColor,
  type BasePropertyType,
  type BasePropertyTypeOptions,
  type BaseSelectOption,
  type BaseStatusGroup,
  type BaseTemplateType,
  type BaseViewConfig,
  type ConvertPageToBaseRequest,
  type CreateBasePropertyRequest,
  type CreateBaseRequest,
  type DeleteBasePropertyRequest,
  type FormulaEvaluatedValue,
  type FormulaPropertyOptions,
  type GetBaseInfoRequest,
  type IBaseConvertResponse,
  type IBaseCreateResponse,
  type IBaseInfoResponse,
  type IBaseProperty,
  type IBasePropertyDeleteResponse,
  type IBasePropertyMoveResponse,
  type IBasePropertyMutationResponse,
  type IBaseView,
  type IOpenBaseCellCoercer,
  type IOpenBaseFormulaEngine,
  type IOpenBaseRealtimePublisher,
  type MoveBasePropertyRequest,
  type StatusPropertyOptions,
  type UpdateBasePropertyRequest,
} from '../../open-base.interfaces';
import { OpenBaseSchemaViewsRepo } from '../repos/open-base-schema-views.repo';
import { OpenBaseAccessService } from './open-base-access.service';
import { computeFractionalPosition } from './open-base-views.service';

const VALID_PROPERTY_TYPES = new Set<string>(BASE_PROPERTY_TYPES);
const VALID_TEMPLATE_TYPES = new Set<string>(BASE_TEMPLATE_TYPES);
const VALID_OPTION_COLORS = new Set<string>(BASE_OPTION_COLORS);

const PROPERTY_TYPE_LABELS: Record<BasePropertyType, string> = {
  text: 'Text',
  number: 'Number',
  select: 'Select',
  multi_select: 'Multi-select',
  status: 'Status',
  date: 'Date',
  checkbox: 'Checkbox',
  url: 'URL',
  email: 'Email',
  person: 'Person',
  page: 'Page',
  relation: 'Relation',
  formula: 'Formula',
  created_time: 'Created time',
  last_edited_time: 'Last edited time',
  created_by: 'Created by',
  last_edited_by: 'Last edited by',
};

const CANONICAL_STATUS_GROUPS: ReadonlyArray<{
  key: 'todo' | 'in_progress' | 'complete';
  name: string;
}> = [
  { key: 'todo', name: 'To-do' },
  { key: 'in_progress', name: 'In progress' },
  { key: 'complete', name: 'Complete' },
];

export function buildDefaultStatusOptions(): StatusPropertyOptions {
  const optTodo = generateBaseChoiceId();
  const optDoing = generateBaseChoiceId();
  const optDone = generateBaseChoiceId();

  return {
    options: [
      { id: optTodo, name: 'Not started', color: 'gray' },
      { id: optDoing, name: 'In progress', color: 'blue' },
      { id: optDone, name: 'Done', color: 'green' },
    ],
    groups: [
      { key: 'todo', name: 'To-do', optionIds: [optTodo] },
      { key: 'in_progress', name: 'In progress', optionIds: [optDoing] },
      { key: 'complete', name: 'Complete', optionIds: [optDone] },
    ],
    defaultOptionId: optTodo,
  };
}

function hasNonEmptyProsemirrorContent(node: unknown): boolean {
  if (!node || typeof node !== 'object') {
    return false;
  }

  const record = node as Record<string, any>;
  if (record.type === 'text') {
    return typeof record.text === 'string' && record.text.trim().length > 0;
  }

  if (record.type === 'hardBreak') {
    return false;
  }

  if (
    record.type === 'doc' ||
    record.type === 'paragraph' ||
    record.type === 'heading'
  ) {
    if (!Array.isArray(record.content)) {
      return false;
    }
    return record.content.some((child) => hasNonEmptyProsemirrorContent(child));
  }

  if (typeof record.type === 'string') {
    return true;
  }

  return false;
}

function isFormulaError(
  val: FormulaEvaluatedValue | undefined,
): val is Extract<FormulaEvaluatedValue, { __formulaError: true }> {
  return Boolean(
    val &&
    typeof val === 'object' &&
    '__formulaError' in val &&
    val.__formulaError,
  );
}

function normalizeChoiceList(rawOptions: unknown): {
  options: BaseSelectOption[];
  idRemap: Map<string, string>;
} {
  if (!Array.isArray(rawOptions)) {
    return { options: [], idRemap: new Map() };
  }

  const options: BaseSelectOption[] = [];
  const seenIds = new Set<string>();
  const seenLowerNames = new Set<string>();
  const idRemap = new Map<string, string>();

  rawOptions.forEach((rawItem, idx) => {
    if (!rawItem || typeof rawItem !== 'object') {
      throw new BadRequestException('Invalid option entry');
    }
    const item = rawItem as Record<string, unknown>;
    const name = typeof item.name === 'string' ? item.name.trim() : '';
    if (!name) {
      throw new BadRequestException('Option name cannot be empty');
    }
    const lowerName = name.toLowerCase();
    if (seenLowerNames.has(lowerName)) {
      throw new BadRequestException(`Duplicate option name "${name}"`);
    }
    seenLowerNames.add(lowerName);

    const rawId = typeof item.id === 'string' ? item.id.trim() : '';
    const validExistingId =
      /^opt[0-9a-z]{6,}$/.test(rawId) && !seenIds.has(rawId);
    const id = validExistingId ? rawId : generateBaseChoiceId();
    seenIds.add(id);
    if (rawId) {
      idRemap.set(rawId, id);
    }

    const color: BaseOptionColor =
      typeof item.color === 'string' && VALID_OPTION_COLORS.has(item.color)
        ? (item.color as BaseOptionColor)
        : BASE_OPTION_COLORS[idx % BASE_OPTION_COLORS.length];

    options.push({ id, name, color });
  });

  return { options, idRemap };
}

function normalizePropertyTypeOptionsWithRemap(
  type: BasePropertyType,
  rawTypeOptions?: BasePropertyTypeOptions,
): {
  typeOptions: BasePropertyTypeOptions;
  idRemap: Map<string, string>;
} {
  if (type === 'select' || type === 'multi_select') {
    const rawList =
      rawTypeOptions && typeof rawTypeOptions === 'object'
        ? (rawTypeOptions as Record<string, unknown>).options
        : undefined;
    const { options, idRemap } = normalizeChoiceList(rawList);
    return { typeOptions: { options }, idRemap };
  }

  if (type === 'status') {
    const record =
      rawTypeOptions && typeof rawTypeOptions === 'object'
        ? (rawTypeOptions as Record<string, unknown>)
        : null;
    if (
      !record ||
      !Array.isArray(record.options) ||
      record.options.length === 0
    ) {
      return {
        typeOptions: buildDefaultStatusOptions(),
        idRemap: new Map(),
      };
    }

    const { options, idRemap } = normalizeChoiceList(record.options);
    const validOptionIds = new Set(options.map((o) => o.id));
    const assignedOptionIds = new Set<string>();

    const rawGroups = Array.isArray(record.groups) ? record.groups : [];
    const groupsByKey = new Map<string, string[]>();

    for (const g of rawGroups) {
      if (!g || typeof g !== 'object') continue;
      const gRec = g as Record<string, unknown>;
      const key = typeof gRec.key === 'string' ? gRec.key : '';
      if (!CANONICAL_STATUS_GROUPS.some((cg) => cg.key === key)) continue;
      const ids: string[] = [];
      if (Array.isArray(gRec.optionIds)) {
        for (const rawOptId of gRec.optionIds) {
          if (typeof rawOptId !== 'string') continue;
          const mapped = idRemap.get(rawOptId) ?? rawOptId;
          if (validOptionIds.has(mapped) && !assignedOptionIds.has(mapped)) {
            assignedOptionIds.add(mapped);
            ids.push(mapped);
          }
        }
      }
      groupsByKey.set(key, ids);
    }

    const ungrouped = options
      .map((o) => o.id)
      .filter((id) => !assignedOptionIds.has(id));

    const groups: BaseStatusGroup[] = CANONICAL_STATUS_GROUPS.map((cg) => ({
      key: cg.key,
      name: cg.name,
      optionIds:
        cg.key === 'todo'
          ? [...(groupsByKey.get('todo') ?? []), ...ungrouped]
          : (groupsByKey.get(cg.key) ?? []),
    }));

    const rawDefault =
      typeof record.defaultOptionId === 'string'
        ? (idRemap.get(record.defaultOptionId) ?? record.defaultOptionId)
        : undefined;
    const defaultOptionId =
      rawDefault && validOptionIds.has(rawDefault)
        ? rawDefault
        : (groups[0].optionIds[0] ?? options[0]?.id);

    return {
      typeOptions: {
        options,
        groups,
        ...(defaultOptionId ? { defaultOptionId } : {}),
      },
      idRemap,
    };
  }

  if (type === 'formula') {
    const record =
      rawTypeOptions && typeof rawTypeOptions === 'object'
        ? (rawTypeOptions as Record<string, unknown>)
        : {};
    const expression =
      typeof record.expression === 'string' ? record.expression : '';
    const out: FormulaPropertyOptions = { expression };
    if (typeof record.resultFormat === 'string') {
      out.resultFormat =
        record.resultFormat as FormulaPropertyOptions['resultFormat'];
    }
    if (typeof record.currencyCode === 'string') {
      out.currencyCode = record.currencyCode;
    }
    if (
      typeof record.precision === 'number' &&
      Number.isFinite(record.precision)
    ) {
      out.precision = record.precision;
    }
    return { typeOptions: out, idRemap: new Map() };
  }

  if (type === 'relation') {
    const record =
      rawTypeOptions && typeof rawTypeOptions === 'object'
        ? (rawTypeOptions as Record<string, unknown>)
        : {};
    const targetPageId =
      typeof record.targetPageId === 'string' ? record.targetPageId.trim() : '';
    const allowMultiple =
      typeof record.allowMultiple === 'boolean' ? record.allowMultiple : true;
    const syncedPropertyId =
      typeof record.syncedPropertyId === 'string'
        ? record.syncedPropertyId
        : null;
    return {
      typeOptions: {
        targetPageId,
        allowMultiple,
        syncedPropertyId,
      },
      idRemap: new Map(),
    };
  }

  if (rawTypeOptions === undefined) {
    return { typeOptions: null, idRemap: new Map() };
  }

  return { typeOptions: rawTypeOptions, idRemap: new Map() };
}

function normalizePropertyTypeOptions(
  type: BasePropertyType,
  rawTypeOptions?: BasePropertyTypeOptions,
): BasePropertyTypeOptions {
  return normalizePropertyTypeOptionsWithRemap(type, rawTypeOptions)
    .typeOptions;
}

function remapChoiceIdsInRowPatches(
  rowPatches: ReadonlyArray<{ rowId: string; patch: BaseCellPatchValue }>,
  idRemap: ReadonlyMap<string, string>,
): Array<{ rowId: string; patch: BaseCellPatchValue }> {
  let hasEffectiveRemap = false;
  for (const [oldId, newId] of idRemap.entries()) {
    if (oldId !== newId) {
      hasEffectiveRemap = true;
      break;
    }
  }
  if (!hasEffectiveRemap) {
    return [...rowPatches];
  }

  return rowPatches.map(({ rowId, patch }) => {
    if (typeof patch === 'string') {
      return { rowId, patch: idRemap.get(patch) ?? patch };
    }
    if (Array.isArray(patch)) {
      const remapped = Array.from(
        new Set(
          patch.map((item) =>
            typeof item === 'string' ? (idRemap.get(item) ?? item) : item,
          ),
        ),
      );
      return { rowId, patch: remapped };
    }
    return { rowId, patch };
  });
}

function reorderColumnIds(
  existingOrder: readonly string[],
  movingId: string,
  opts: { afterId?: string | null; beforeId?: string | null },
): string[] {
  const withoutMoving = existingOrder.filter((id) => id !== movingId);

  if (typeof opts.afterId === 'string') {
    const afterIdx = withoutMoving.indexOf(opts.afterId);
    if (afterIdx !== -1) {
      const next = [...withoutMoving];
      next.splice(afterIdx + 1, 0, movingId);
      return next;
    }
  }

  if (typeof opts.beforeId === 'string') {
    const beforeIdx = withoutMoving.indexOf(opts.beforeId);
    if (beforeIdx !== -1) {
      const next = [...withoutMoving];
      next.splice(beforeIdx, 0, movingId);
      return next;
    }
  }

  if (opts.afterId === null) {
    return [movingId, ...withoutMoving];
  }

  return [...withoutMoving, movingId];
}

@Injectable()
export class OpenBaseSchemaService {
  constructor(
    private readonly repo: OpenBaseSchemaViewsRepo,
    private readonly accessService: OpenBaseAccessService,
    private readonly pageAccessService: PageAccessService,
    private readonly pageService: PageService,
    @Optional()
    @Inject(OPEN_BASE_FORMULA_ENGINE)
    private readonly formulaEngine?: IOpenBaseFormulaEngine,
    @Optional()
    @Inject(OPEN_BASE_CELL_COERCER)
    private readonly cellCoercer?: IOpenBaseCellCoercer,
    @Optional()
    @Inject(OPEN_BASE_REALTIME_PUBLISHER)
    private readonly realtimePublisher?: IOpenBaseRealtimePublisher,
    @Optional() private readonly eventEmitter?: EventEmitter2,
  ) {}

  async createBase(
    user: User,
    workspace: Workspace,
    dto: CreateBaseRequest,
  ): Promise<IBaseCreateResponse> {
    const template: BaseTemplateType = dto.template ?? 'table';
    if (!VALID_TEMPLATE_TYPES.has(template)) {
      throw new BadRequestException(
        `Invalid base template: ${String(template)}`,
      );
    }

    const { spaceId, parentPageId } =
      await this.accessService.requireCreateBaseAccess(
        { parentPageId: dto.parentPageId, spaceId: dto.spaceId },
        workspace,
        user,
      );

    const { createdPage, properties, views } = await this.repo.withTransaction(
      async (trx) => {
        const page = await this.pageService.create(
          user.id,
          workspace.id,
          {
            spaceId,
            parentPageId,
            title: dto.title ?? '',
            icon: dto.icon,
          } as CreatePageDto,
          trx,
          true,
        );

        await this.repo.setBaseSchemaVersion(page.id, 1, trx);

        const seeded = await this.seedBaseTemplate(
          page.id,
          workspace.id,
          user.id,
          template,
          trx,
        );

        return {
          createdPage: page,
          properties: seeded.properties,
          views: seeded.views,
        };
      },
    );

    this.eventEmitter?.emit(EventName.BASE_CREATED, {
      pageId: createdPage.id,
      spaceId: createdPage.spaceId,
      workspaceId: workspace.id,
      actorId: user.id,
    });

    this.realtimePublisher?.publishBaseEvent({
      event: 'base:updated',
      pageId: createdPage.id,
      actorId: user.id,
      baseSchemaVersion: 1,
      payload: {
        action: 'created',
        properties,
        views,
      },
    });

    return this.buildLifecycleResponse(createdPage, properties, views);
  }

  async convertPageToBase(
    user: User,
    workspace: Workspace,
    dto: ConvertPageToBaseRequest,
  ): Promise<IBaseConvertResponse> {
    const template: BaseTemplateType = dto.template ?? 'table';
    if (!VALID_TEMPLATE_TYPES.has(template)) {
      throw new BadRequestException(
        `Invalid base template: ${String(template)}`,
      );
    }

    const page = await this.repo.findPageByIdOrSlugId(
      dto.pageId,
      workspace.id,
      {
        includeTextContent: true,
        includeContent: true,
      },
    );

    if (!page || page.deletedAt || page.workspaceId !== workspace.id) {
      throw new NotFoundException('Page not found');
    }

    if (page.isLocked) {
      throw new ForbiddenException('Page is locked');
    }

    await this.pageAccessService.validateCanEdit(page, user);

    if (page.isBase === true) {
      throw new BadRequestException('Page is already a base');
    }

    if (page.parentPageId) {
      const isRowBodyPage = await this.repo.isPageLinkedAsBaseRowBody(
        page.id,
        page.parentPageId,
        workspace.id,
      );
      if (isRowBodyPage) {
        throw new BadRequestException(
          'Cannot convert a base row body page into a base',
        );
      }
    }

    if (
      (typeof page.textContent === 'string' &&
        page.textContent.trim().length > 0) ||
      hasNonEmptyProsemirrorContent(page.content)
    ) {
      throw new BadRequestException(
        'Only empty pages can be converted to a base',
      );
    }

    const { convertedPage, properties, views } =
      await this.repo.withTransaction(async (trx) => {
        const updatedPage = await this.repo.convertPageToBase(
          page.id,
          user.id,
          trx,
        );

        const seeded = await this.seedBaseTemplate(
          page.id,
          workspace.id,
          user.id,
          template,
          trx,
        );

        return {
          convertedPage: updatedPage,
          properties: seeded.properties,
          views: seeded.views,
        };
      });

    this.eventEmitter?.emit(EventName.BASE_CREATED, {
      pageId: convertedPage.id,
      spaceId: convertedPage.spaceId,
      workspaceId: workspace.id,
      actorId: user.id,
    });

    this.eventEmitter?.emit(EventName.PAGE_UPDATED, {
      pageIds: [convertedPage.id],
      workspaceId: workspace.id,
    });

    this.realtimePublisher?.publishBaseEvent({
      event: 'base:updated',
      pageId: convertedPage.id,
      actorId: user.id,
      baseSchemaVersion: 1,
      payload: {
        action: 'converted',
        properties,
        views,
      },
    });

    return this.buildLifecycleResponse(convertedPage, properties, views);
  }

  async getBaseInfo(
    user: User | null | undefined,
    workspace: Workspace,
    dto: GetBaseInfoRequest,
  ): Promise<IBaseInfoResponse> {
    const access = await this.accessService.resolveReadAccess(
      dto.pageId,
      workspace,
      user,
      {
        shareId: dto.shareId,
        spaceSlug: dto.spaceSlug,
      },
    );

    const [properties, views, space] = await Promise.all([
      this.repo.findAlivePropertiesByPageId(access.page.id),
      this.repo.findViewsByPageId(access.page.id),
      this.repo.findSpaceById(access.page.spaceId, workspace.id),
    ]);

    let members: IBaseInfoResponse['members'];
    let pages: IBaseInfoResponse['pages'];

    if (access.isPublicAccess) {
      const personPropertyIds = properties
        .filter((p) => p.type === 'person')
        .map((p) => p.id);
      const referencedUserIds = await this.repo.findReferencedUserIdsInBaseRows(
        access.page.id,
        personPropertyIds,
      );
      [members, pages] = await Promise.all([
        this.repo.findPublicUserSummariesByIds(referencedUserIds, workspace.id),
        this.repo.findPublicAccessiblePages(access, workspace.id, 200),
      ]);
    } else {
      [members, pages] = await Promise.all([
        this.repo.findActiveSpaceMembers(access.page.spaceId, workspace.id),
        this.repo.findAccessibleSpacePages(
          access.page.spaceId,
          workspace.id,
          user!.id,
          200,
        ),
      ]);
    }

    return {
      page: {
        id: access.page.id,
        slugId: access.page.slugId,
        title: access.page.title ?? null,
        icon: access.page.icon ?? null,
        spaceId: access.page.spaceId,
        ...(space?.slug ? { spaceSlug: space.slug } : {}),
        parentPageId: access.page.parentPageId ?? null,
        isBase: true,
        baseSchemaVersion: Number(access.page.baseSchemaVersion ?? 1),
        createdAt: new Date(access.page.createdAt).toISOString(),
        updatedAt: new Date(access.page.updatedAt).toISOString(),
      },
      permissions: {
        canView: access.canView,
        canEdit: access.canEdit,
        hasRestriction: access.hasRestriction,
      },
      properties,
      views,
      members,
      pages,
    };
  }

  async createProperty(
    user: User,
    workspace: Workspace,
    dto: CreateBasePropertyRequest,
  ): Promise<IBasePropertyMutationResponse> {
    const { page } = await this.accessService.requireEditAccess(
      dto.pageId,
      workspace,
      user,
    );

    if (!VALID_PROPERTY_TYPES.has(dto.type)) {
      throw new BadRequestException(
        `Invalid property type: ${String(dto.type)}`,
      );
    }

    const { property, baseSchemaVersion } = await this.repo.withTransaction(
      async (trx) => {
        const existingProps = await this.repo.findAlivePropertiesByPageId(
          page.id,
          trx,
        );
        const existingLowerNames = new Set(
          existingProps.map((p) => p.name.trim().toLowerCase()),
        );

        let resolvedName: string;
        if (dto.name !== undefined && dto.name !== null) {
          resolvedName = dto.name.trim();
          if (!resolvedName) {
            throw new BadRequestException('Property name cannot be empty');
          }
          if (resolvedName.length > 120) {
            throw new BadRequestException(
              'Property name cannot exceed 120 characters',
            );
          }
          if (existingLowerNames.has(resolvedName.toLowerCase())) {
            throw new ConflictException(
              `Property "${resolvedName}" already exists`,
            );
          }
        } else {
          const baseLabel = PROPERTY_TYPE_LABELS[dto.type] ?? 'Property';
          let counter = 1;
          while (
            existingLowerNames.has(`${baseLabel} ${counter}`.toLowerCase())
          ) {
            counter += 1;
          }
          resolvedName = `${baseLabel} ${counter}`;
        }

        const normalizedTypeOptions = await this.resolveRelationOptionsOrThrow(
          dto.type,
          normalizePropertyTypeOptions(dto.type, dto.typeOptions),
          workspace.id,
          trx,
        );
        const propertyId = generateBasePropertyId();
        const position = computeFractionalPosition(existingProps, {
          afterId: dto.afterPropertyId,
          beforeId: dto.beforePropertyId,
        });

        const candidateProperty: IBaseProperty = {
          id: propertyId,
          pageId: page.id,
          name: resolvedName,
          type: dto.type,
          position,
          typeOptions: normalizedTypeOptions,
          isPrimary: false,
          schemaVersion: 1,
          workspaceId: workspace.id,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        };

        if (dto.type === 'formula') {
          this.validateFormulaGraphOrThrow(
            [...existingProps, candidateProperty],
            propertyId,
          );
        }

        const inserted = await this.repo.insertProperty(
          {
            id: propertyId,
            pageId: page.id,
            workspaceId: workspace.id,
            name: resolvedName,
            type: dto.type,
            position,
            typeOptions: normalizedTypeOptions as any,
            isPrimary: false,
            schemaVersion: 1,
          },
          trx,
        );

        const views = await this.repo.findViewsByPageId(page.id, trx);
        for (const view of views) {
          if (Array.isArray(view.config?.columnOrder)) {
            const nextOrder = reorderColumnIds(
              view.config.columnOrder,
              inserted.id,
              {
                afterId: dto.afterPropertyId,
                beforeId: dto.beforePropertyId,
              },
            );
            await this.repo.updateView(
              page.id,
              view.id,
              {
                config: {
                  ...view.config,
                  columnOrder: nextOrder,
                },
              },
              trx,
            );
          }
        }

        const nextVersion = await this.repo.incrementBaseSchemaVersion(
          page.id,
          user.id,
          trx,
        );

        return {
          property: inserted,
          baseSchemaVersion: nextVersion,
        };
      },
    );

    this.eventEmitter?.emit(EventName.BASE_PROPERTY_CREATED, {
      pageId: page.id,
      workspaceId: workspace.id,
      propertyId: property.id,
      baseSchemaVersion,
      actorId: user.id,
    });

    this.realtimePublisher?.publishBaseEvent({
      event: 'base:property:created',
      pageId: page.id,
      actorId: user.id,
      baseSchemaVersion,
      payload: { property, baseSchemaVersion },
    });

    return { property, baseSchemaVersion };
  }

  async updateProperty(
    user: User,
    workspace: Workspace,
    dto: UpdateBasePropertyRequest,
  ): Promise<IBasePropertyMutationResponse> {
    const { page } = await this.accessService.requireEditAccess(
      dto.pageId,
      workspace,
      user,
    );

    if (dto.type !== undefined && !VALID_PROPERTY_TYPES.has(dto.type)) {
      throw new BadRequestException(
        `Invalid property type: ${String(dto.type)}`,
      );
    }

    const { property, baseSchemaVersion, coercedRowCount } =
      await this.repo.withTransaction(async (trx) => {
        const existingProperty = await this.repo.findAlivePropertyById(
          page.id,
          dto.propertyId,
          trx,
        );
        if (!existingProperty) {
          throw new NotFoundException('Property not found');
        }

        const allProps = await this.repo.findAlivePropertiesByPageId(
          page.id,
          trx,
        );

        let nextName = existingProperty.name;
        if (dto.name !== undefined) {
          nextName = dto.name.trim();
          if (!nextName) {
            throw new BadRequestException('Property name cannot be empty');
          }
          if (nextName.length > 120) {
            throw new BadRequestException(
              'Property name cannot exceed 120 characters',
            );
          }
          const collision = allProps.some(
            (p) =>
              p.id !== existingProperty.id &&
              p.name.trim().toLowerCase() === nextName.toLowerCase(),
          );
          if (collision) {
            throw new ConflictException(
              `Property "${nextName}" already exists`,
            );
          }
        }

        const nextType: BasePropertyType = dto.type ?? existingProperty.type;
        if (existingProperty.isPrimary && nextType !== 'text') {
          throw new BadRequestException(
            'Primary property type cannot be changed',
          );
        }

        const typeChanged = nextType !== existingProperty.type;
        let nextTypeOptions: BasePropertyTypeOptions =
          dto.typeOptions !== undefined
            ? normalizePropertyTypeOptions(nextType, dto.typeOptions)
            : typeChanged
              ? normalizePropertyTypeOptions(nextType, null)
              : existingProperty.typeOptions;

        const preCoercionCandidate: IBaseProperty = {
          ...existingProperty,
          name: nextName,
          type: nextType,
          typeOptions: nextTypeOptions,
        };

        const simulatedProps = allProps.map((p) =>
          p.id === existingProperty.id ? preCoercionCandidate : p,
        );

        if (
          nextType === 'formula' ||
          simulatedProps.some((p) => p.type === 'formula')
        ) {
          this.validateFormulaGraphOrThrow(simulatedProps, existingProperty.id);
        }

        let coercedCount: number | undefined;

        if (typeChanged) {
          const aliveRows = await this.repo.findAliveRowsCellsByPageId(
            page.id,
            trx,
          );

          if (this.cellCoercer) {
            const coerced = this.cellCoercer.coerceColumnCells({
              previousProperty: {
                id: existingProperty.id,
                type: existingProperty.type,
                typeOptions: existingProperty.typeOptions,
              },
              nextType,
              nextTypeOptions:
                dto.typeOptions !== undefined ? nextTypeOptions : null,
              rows: aliveRows,
            });
            if (coerced) {
              const normalizedCoerced = normalizePropertyTypeOptionsWithRemap(
                nextType,
                coerced.updatedTypeOptions,
              );
              nextTypeOptions = normalizedCoerced.typeOptions;
              const remappedPatches = remapChoiceIdsInRowPatches(
                coerced.rowPatches ?? [],
                normalizedCoerced.idRemap,
              );
              coercedCount = await this.repo.applyColumnCellPatches(
                page.id,
                existingProperty.id,
                remappedPatches,
                user.id,
                trx,
              );
            } else {
              coercedCount = 0;
            }
          } else {
            coercedCount = 0;
          }
        }

        nextTypeOptions = await this.resolveRelationOptionsOrThrow(
          nextType,
          nextTypeOptions,
          workspace.id,
          trx,
        );

        const updatedProperty = await this.repo.updateProperty(
          page.id,
          existingProperty.id,
          {
            name: nextName,
            type: nextType,
            typeOptions: nextTypeOptions,
            incrementSchemaVersion: true,
          },
          trx,
        );

        const nextBaseVersion = await this.repo.incrementBaseSchemaVersion(
          page.id,
          user.id,
          trx,
        );

        return {
          property: updatedProperty,
          baseSchemaVersion: nextBaseVersion,
          coercedRowCount: coercedCount,
        };
      });

    this.eventEmitter?.emit(EventName.BASE_PROPERTY_UPDATED, {
      pageId: page.id,
      workspaceId: workspace.id,
      propertyId: property.id,
      baseSchemaVersion,
      actorId: user.id,
    });

    this.realtimePublisher?.publishBaseEvent({
      event: 'base:property:updated',
      pageId: page.id,
      actorId: user.id,
      baseSchemaVersion,
      payload: {
        property,
        baseSchemaVersion,
        ...(coercedRowCount !== undefined ? { coercedRowCount } : {}),
      },
    });

    return {
      property,
      baseSchemaVersion,
      ...(coercedRowCount !== undefined ? { coercedRowCount } : {}),
    };
  }

  async moveProperty(
    user: User,
    workspace: Workspace,
    dto: MoveBasePropertyRequest,
  ): Promise<IBasePropertyMoveResponse> {
    const { page } = await this.accessService.requireEditAccess(
      dto.pageId,
      workspace,
      user,
    );

    const { property, position } = await this.repo.withTransaction(
      async (trx) => {
        const existingProperty = await this.repo.findAlivePropertyById(
          page.id,
          dto.propertyId,
          trx,
        );
        if (!existingProperty) {
          throw new NotFoundException('Property not found');
        }

        const allProps = await this.repo.findAlivePropertiesByPageId(
          page.id,
          trx,
        );
        const peers = allProps.filter((p) => p.id !== existingProperty.id);
        const nextPosition = computeFractionalPosition(peers, {
          afterId: dto.afterPropertyId,
          beforeId: dto.beforePropertyId,
        });

        const updatedProperty = await this.repo.updateProperty(
          page.id,
          existingProperty.id,
          { position: nextPosition },
          trx,
        );

        if (dto.viewId) {
          const targetView = await this.repo.findViewById(
            page.id,
            dto.viewId,
            trx,
          );
          if (targetView) {
            const baseOrder = Array.isArray(targetView.config?.columnOrder)
              ? targetView.config.columnOrder
              : allProps.map((p) => p.id);
            const nextOrder = reorderColumnIds(baseOrder, existingProperty.id, {
              afterId: dto.afterPropertyId,
              beforeId: dto.beforePropertyId,
            });
            await this.repo.updateView(
              page.id,
              targetView.id,
              {
                config: {
                  ...(targetView.config ?? {}),
                  columnOrder: nextOrder,
                },
              },
              trx,
            );
          }
        }

        return {
          property: updatedProperty,
          position: nextPosition,
        };
      },
    );

    this.eventEmitter?.emit(EventName.BASE_PROPERTY_REORDERED, {
      pageId: page.id,
      workspaceId: workspace.id,
      propertyId: property.id,
      position,
      actorId: user.id,
    });

    this.realtimePublisher?.publishBaseEvent({
      event: 'base:property:reordered',
      pageId: page.id,
      actorId: user.id,
      payload: {
        property,
        position,
        ...(dto.viewId ? { viewId: dto.viewId } : {}),
      },
    });

    return { property, position };
  }

  async deleteProperty(
    user: User,
    workspace: Workspace,
    dto: DeleteBasePropertyRequest,
  ): Promise<IBasePropertyDeleteResponse> {
    const { page } = await this.accessService.requireEditAccess(
      dto.pageId,
      workspace,
      user,
    );

    const { deletedPropertyId, baseSchemaVersion } =
      await this.repo.withTransaction(async (trx) => {
        const existingProperty = await this.repo.findAlivePropertyById(
          page.id,
          dto.propertyId,
          trx,
        );
        if (!existingProperty) {
          throw new NotFoundException('Property not found');
        }

        if (existingProperty.isPrimary) {
          throw new BadRequestException('Primary property cannot be deleted');
        }

        await this.repo.softDeleteProperty(page.id, existingProperty.id, trx);
        await this.repo.scrubPropertyFromRows(
          page.id,
          existingProperty.id,
          trx,
        );

        const views = await this.repo.findViewsByPageId(page.id, trx);
        for (const view of views) {
          const cleanedConfig = this.scrubPropertyFromViewConfig(
            view.config,
            existingProperty.id,
          );
          if (cleanedConfig !== null) {
            await this.repo.updateView(
              page.id,
              view.id,
              { config: cleanedConfig },
              trx,
            );
          }
        }

        const nextBaseVersion = await this.repo.incrementBaseSchemaVersion(
          page.id,
          user.id,
          trx,
        );

        return {
          deletedPropertyId: existingProperty.id,
          baseSchemaVersion: nextBaseVersion,
        };
      });

    this.eventEmitter?.emit(EventName.BASE_PROPERTY_DELETED, {
      pageId: page.id,
      workspaceId: workspace.id,
      propertyId: deletedPropertyId,
      baseSchemaVersion,
      actorId: user.id,
    });

    this.realtimePublisher?.publishBaseEvent({
      event: 'base:property:deleted',
      pageId: page.id,
      actorId: user.id,
      baseSchemaVersion,
      payload: {
        deletedPropertyId,
        baseSchemaVersion,
      },
    });

    return { deletedPropertyId, baseSchemaVersion };
  }

  private scrubPropertyFromViewConfig(
    config: BaseViewConfig | undefined | null,
    propertyId: string,
  ): BaseViewConfig | null {
    if (!config || typeof config !== 'object') {
      return null;
    }

    let changed = false;
    const nextConfig: BaseViewConfig = { ...config };

    if (Array.isArray(config.columnOrder)) {
      const filtered = config.columnOrder.filter((id) => id !== propertyId);
      if (filtered.length !== config.columnOrder.length) {
        nextConfig.columnOrder = filtered;
        changed = true;
      }
    }

    if (
      config.columnWidths &&
      typeof config.columnWidths === 'object' &&
      propertyId in config.columnWidths
    ) {
      const nextWidths = { ...config.columnWidths };
      delete nextWidths[propertyId];
      nextConfig.columnWidths = nextWidths;
      changed = true;
    }

    if (Array.isArray(config.hiddenPropertyIds)) {
      const filtered = config.hiddenPropertyIds.filter(
        (id) => id !== propertyId,
      );
      if (filtered.length !== config.hiddenPropertyIds.length) {
        nextConfig.hiddenPropertyIds = filtered;
        changed = true;
      }
    }

    if (Array.isArray(config.filters)) {
      const filtered = config.filters.filter(
        (f) => f.propertyId !== propertyId,
      );
      if (filtered.length !== config.filters.length) {
        nextConfig.filters = filtered;
        changed = true;
      }
    }

    if (Array.isArray(config.sorts)) {
      const filtered = config.sorts.filter((s) => s.propertyId !== propertyId);
      if (filtered.length !== config.sorts.length) {
        nextConfig.sorts = filtered;
        changed = true;
      }
    }

    if (config.groupByPropertyId === propertyId) {
      nextConfig.groupByPropertyId = null;
      changed = true;
    }

    return changed ? nextConfig : null;
  }

  private validateFormulaGraphOrThrow(
    properties: readonly IBaseProperty[],
    targetPropertyId: string,
  ): void {
    if (!this.formulaEngine) {
      return;
    }

    const target = properties.find((p) => p.id === targetPropertyId);
    const byLowerName = new Map(
      properties.map((p) => [p.name.trim().toLowerCase(), p]),
    );

    if (target?.type === 'formula') {
      const targetExpr = (
        (target.typeOptions as FormulaPropertyOptions | null)?.expression ?? ''
      ).trim();

      if (targetExpr.length > 0) {
        const validation = this.formulaEngine.parseAndValidate(
          targetExpr,
          properties,
        );
        if (
          !validation.valid &&
          (validation.error?.code === '#SYNTAX!' ||
            validation.error?.code === '#CYCLE!')
        ) {
          throw new BadRequestException(
            validation.error.message || 'Invalid formula expression',
          );
        }
      }
    }

    const adjacency = new Map<string, string[]>();
    for (const prop of properties) {
      if (prop.type !== 'formula') continue;
      const expr = (
        (prop.typeOptions as FormulaPropertyOptions | null)?.expression ?? ''
      ).trim();
      if (!expr) {
        adjacency.set(prop.id, []);
        continue;
      }
      const res = this.formulaEngine.parseAndValidate(expr, properties);
      if (prop.id === targetPropertyId && !res.valid) {
        if (res.error?.code === '#SYNTAX!' || res.error?.code === '#CYCLE!') {
          throw new BadRequestException(
            res.error.message || 'Invalid formula expression',
          );
        }
      }
      const neighbors: string[] = [];
      for (const refName of res.referencedPropertyNames ?? []) {
        const refProp = byLowerName.get(refName.trim().toLowerCase());
        if (refProp) {
          neighbors.push(refProp.id);
        }
      }
      adjacency.set(prop.id, neighbors);
    }

    const visiting = new Set<string>();
    const visited = new Set<string>();

    const dfs = (nodeId: string) => {
      if (visiting.has(nodeId)) {
        throw new BadRequestException(
          'Circular formula reference detected (#CYCLE!)',
        );
      }
      if (visited.has(nodeId)) {
        return;
      }
      visiting.add(nodeId);
      for (const nextId of adjacency.get(nodeId) ?? []) {
        dfs(nextId);
      }
      visiting.delete(nodeId);
      visited.add(nodeId);
    };

    for (const formulaId of adjacency.keys()) {
      dfs(formulaId);
    }

    if (
      target?.type === 'formula' &&
      typeof this.formulaEngine.evaluateExpression === 'function'
    ) {
      const targetExpr = (
        (target.typeOptions as FormulaPropertyOptions | null)?.expression ?? ''
      ).trim();
      if (targetExpr.length > 0) {
        const probeResult = this.formulaEngine.evaluateExpression(
          targetExpr,
          properties,
          {
            id: '__cycle_probe__',
            cells: {},
            creatorId: null,
            lastUpdatedById: null,
            createdAt: new Date(),
            updatedAt: new Date(),
          },
        );
        if (
          isFormulaError(probeResult) &&
          (probeResult.code === '#CYCLE!' || probeResult.code === '#SYNTAX!')
        ) {
          throw new BadRequestException(probeResult.message);
        }
      }
    }
  }

  private async seedBaseTemplate(
    pageId: string,
    workspaceId: string,
    userId: string,
    template: BaseTemplateType,
    trx: any,
  ): Promise<{ properties: IBaseProperty[]; views: IBaseView[] }> {
    const statusOptions = buildDefaultStatusOptions();
    const p1Id = generateBasePropertyId();
    const p2Id = generateBasePropertyId();
    const p3Id = generateBasePropertyId();

    const pos1 = generateJitteredKeyBetween(null, null);
    const pos2 = generateJitteredKeyBetween(pos1, null);
    const pos3 = generateJitteredKeyBetween(pos2, null);

    const thirdProperty =
      template === 'kanban'
        ? {
            id: p3Id,
            pageId,
            workspaceId,
            name: 'Assignee',
            type: 'person' as const,
            position: pos3,
            typeOptions: { allowMultiple: true } as any,
            isPrimary: false,
            schemaVersion: 1,
          }
        : {
            id: p3Id,
            pageId,
            workspaceId,
            name: 'Notes',
            type: 'text' as const,
            position: pos3,
            typeOptions: null,
            isPrimary: false,
            schemaVersion: 1,
          };

    const properties = await this.repo.insertProperties(
      [
        {
          id: p1Id,
          pageId,
          workspaceId,
          name: 'Title',
          type: 'text',
          position: pos1,
          typeOptions: null,
          isPrimary: true,
          schemaVersion: 1,
        },
        {
          id: p2Id,
          pageId,
          workspaceId,
          name: 'Status',
          type: 'status',
          position: pos2,
          typeOptions: statusOptions as any,
          isPrimary: false,
          schemaVersion: 1,
        },
        thirdProperty,
      ],
      trx,
    );

    const initialCells =
      template === 'kanban' && statusOptions.defaultOptionId
        ? { [p2Id]: statusOptions.defaultOptionId }
        : {};

    await this.repo.insertInitialRow(
      {
        pageId,
        workspaceId,
        cells: initialCells,
        position: generateJitteredKeyBetween(null, null),
        creatorId: userId,
        lastUpdatedById: userId,
      },
      trx,
    );

    const columnOrder = [p1Id, p2Id, p3Id];
    const vPos1 = generateJitteredKeyBetween(null, null);

    const viewRows =
      template === 'kanban'
        ? [
            {
              pageId,
              workspaceId,
              creatorId: userId,
              name: 'Board',
              type: 'board',
              position: vPos1,
              config: {
                groupByPropertyId: p2Id,
                columnOrder,
              } as any,
            },
            {
              pageId,
              workspaceId,
              creatorId: userId,
              name: 'Table',
              type: 'table',
              position: generateJitteredKeyBetween(vPos1, null),
              config: {
                columnOrder,
              } as any,
            },
          ]
        : [
            {
              pageId,
              workspaceId,
              creatorId: userId,
              name: 'Table',
              type: 'table',
              position: vPos1,
              config: {
                columnOrder,
              } as any,
            },
          ];

    const views = await this.repo.insertViews(viewRows, trx);

    return { properties, views };
  }

  private async resolveRelationOptionsOrThrow(
    type: BasePropertyType,
    typeOptions: BasePropertyTypeOptions,
    workspaceId: string,
    trx: any,
  ): Promise<BasePropertyTypeOptions> {
    if (
      type !== 'relation' ||
      !typeOptions ||
      typeof typeOptions !== 'object'
    ) {
      return typeOptions;
    }

    const record = typeOptions as Record<string, unknown>;
    const rawTarget =
      typeof record.targetPageId === 'string' ? record.targetPageId.trim() : '';
    if (!rawTarget) {
      return typeOptions;
    }

    const targetBase = await this.repo.findPageByIdOrSlugId(
      rawTarget,
      workspaceId,
      { trx },
    );
    if (!targetBase || targetBase.deletedAt || !targetBase.isBase) {
      throw new BadRequestException('Target base page not found');
    }

    return {
      ...record,
      targetPageId: targetBase.id,
    } as BasePropertyTypeOptions;
  }

  private buildLifecycleResponse(
    page: Page,
    properties: IBaseProperty[],
    views: IBaseView[],
  ): IBaseCreateResponse {
    return {
      id: page.id,
      slugId: page.slugId,
      spaceId: page.spaceId,
      parentPageId: page.parentPageId ?? null,
      title: page.title ?? null,
      icon: page.icon ?? null,
      isBase: true,
      baseSchemaVersion: 1,
      defaultViewId: views[0]?.id ?? '',
      properties,
      views,
    };
  }
}
