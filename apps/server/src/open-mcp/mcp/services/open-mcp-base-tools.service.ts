import { randomBytes, randomUUID } from 'node:crypto';
import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
  Optional,
  Type,
} from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { PagePermissionRepo } from '@docmost/db/repos/page/page-permission.repo';
import { PageRepo } from '@docmost/db/repos/page/page.repo';
import { SpaceMemberRepo } from '@docmost/db/repos/space/space-member.repo';
import { KyselyDB } from '@docmost/db/types/kysely.types';
import { sql } from 'kysely';
import { InjectKysely } from 'nestjs-kysely';
import { jsonToMarkdown } from '../../../collaboration/collaboration.util';
import { AuditEvent, AuditResource } from '../../../common/events/audit-events';
import { removeAccent } from '../../../common/helpers';
import { getProsemirrorContent } from '../../../common/helpers/prosemirror/utils';
import SpaceAbilityFactory from '../../../core/casl/abilities/space-ability.factory';
import {
  SpaceCaslAction,
  SpaceCaslSubject,
} from '../../../core/casl/interfaces/space-ability.type';
import { UpdatePageDto } from '../../../core/page/dto/update-page.dto';
import { PageAccessService } from '../../../core/page/page-access/page-access.service';
import { PageService } from '../../../core/page/services/page.service';
import { SpaceService } from '../../../core/space/services/space.service';
import {
  AUDIT_SERVICE,
  IAuditService,
} from '../../../integrations/audit/audit.service';
import { DomainService } from '../../../integrations/environment/domain.service';
import {
  BaseCellPatchMap,
  BaseCellPatchValue,
  BaseFilterCondition,
  BaseFilterConjunction,
  BaseFilterOperator,
  BasePropertyType,
  BasePropertyTypeOptions,
  BaseSelectOption,
  BaseSortDirection,
  BaseSortRule,
  BaseStatusGroup,
  BaseTemplateType,
  BaseViewConfig,
  BaseViewType,
  FormulaErrorValue,
  IBaseCreateResponse,
  IBasePageSummary,
  IBaseProperty,
  IBaseRelationRowSummary,
  IBaseRow,
  IBaseRowsQueryResponse,
  IBaseUserSummary,
  IBaseView,
  isReservedBaseCellKey,
} from '../../../open-base/open-base.interfaces';
import { OpenBaseExportService } from '../../../open-base/rows-export/services/open-base-export.service';
import { OpenBaseRowsService } from '../../../open-base/rows-export/services/open-base-rows.service';
import { OpenBaseSchemaService } from '../../../open-base/schema-views/services/open-base-schema.service';
import { OpenBaseViewsService } from '../../../open-base/schema-views/services/open-base-views.service';
import { McpAuthContext } from '../../open-mcp.interfaces';
import {
  BASE_MCP_TOOL_NAMES,
  BaseMcpToolName,
} from '../tools/open-mcp-tools.schemas';

const BASE_TOOL_NAME_SET = new Set<string>(BASE_MCP_TOOL_NAMES);

const CHOICE_FILTER_OPERATORS = new Set<BaseFilterOperator>([
  'eq',
  'neq',
  'is_any_of',
  'is_none_of',
]);

function isFormulaErrorValue(value: unknown): value is FormulaErrorValue {
  return (
    typeof value === 'object' &&
    value !== null &&
    '__formulaError' in value &&
    (value as FormulaErrorValue).__formulaError === true
  );
}

function escapeHtmlAttribute(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function escapeMarkdownTableCell(value: string): string {
  return value.replace(/\r?\n/g, ' ').replace(/\|/g, '\\|').trim();
}

export interface RenderedProsemirrorMarkdown {
  markdown: string;
  embeddedBaseIds: string[];
}

export interface LinkedBaseRowPageContext {
  parentBaseLine: string;
  baseRowIdLine: string;
  rowPropertiesMarkdown: string;
}

interface RowValueFormatContext {
  members?: readonly IBaseUserSummary[];
  pages?: readonly IBasePageSummary[];
  relationTitles?: Record<string, IBaseRelationRowSummary>;
}

/**
 * Converts ProseMirror JSON to Markdown while preserving `{ type: 'base', attrs: { pageId } }`
 * inline Base embed blocks as `<div data-type="base-embed" data-page-id="..."></div>`.
 * Uses collision-free uppercase alphanumeric placeholder tokens so Turndown neither strips
 * empty `<div>` elements nor escapes punctuation characters.
 */
export function renderProsemirrorToMarkdownWithBaseEmbeds(
  rawContent: unknown,
): RenderedProsemirrorMarkdown {
  const pmDoc = getProsemirrorContent(rawContent as any);
  const embeddedBaseIds: string[] = [];
  const seenBaseIds = new Set<string>();
  const tokenEntries: Array<{ token: string; pageId: string }> = [];
  const nonce = randomBytes(4).toString('hex').toUpperCase();

  const transformNode = (node: any): any => {
    if (!node || typeof node !== 'object') {
      return node;
    }
    if (Array.isArray(node)) {
      return node.map(transformNode);
    }
    if (node.type === 'base') {
      const rawPageId =
        typeof node.attrs?.pageId === 'string' ? node.attrs.pageId.trim() : '';
      if (rawPageId.length > 0) {
        if (!seenBaseIds.has(rawPageId)) {
          seenBaseIds.add(rawPageId);
          embeddedBaseIds.push(rawPageId);
        }
        const token = `OPENMCPBASEEMBED${nonce}TOKEN${tokenEntries.length}END`;
        tokenEntries.push({ token, pageId: rawPageId });
        return {
          type: 'paragraph',
          content: [{ type: 'text', text: token }],
        };
      }
      return { type: 'paragraph' };
    }

    if (Array.isArray(node.content)) {
      return {
        ...node,
        content: node.content.map(transformNode),
      };
    }

    return node;
  };

  const transformedDoc = transformNode(pmDoc);
  let markdown = jsonToMarkdown(transformedDoc).trim();

  for (const { token, pageId } of tokenEntries) {
    const safePageId = escapeHtmlAttribute(pageId);
    const htmlBlock = `<div data-type="base-embed" data-page-id="${safePageId}"></div>`;
    markdown = markdown.split(token).join(htmlBlock);
  }

  return { markdown, embeddedBaseIds };
}

export function isBaseMcpToolName(name: string): name is BaseMcpToolName {
  return BASE_TOOL_NAME_SET.has(name);
}

@Injectable()
export class OpenMcpBaseToolsService {
  constructor(
    @InjectKysely() private readonly db: KyselyDB,
    private readonly pageService: PageService,
    private readonly pageRepo: PageRepo,
    private readonly pagePermissionRepo: PagePermissionRepo,
    private readonly pageAccessService: PageAccessService,
    private readonly spaceService: SpaceService,
    private readonly spaceMemberRepo: SpaceMemberRepo,
    private readonly spaceAbility: SpaceAbilityFactory,
    private readonly domainService: DomainService,
    @Inject(AUDIT_SERVICE) private readonly auditService: IAuditService,
    @Optional() private readonly moduleRef?: ModuleRef,
    @Optional() private readonly baseSchemaService?: OpenBaseSchemaService,
    @Optional() private readonly baseViewsService?: OpenBaseViewsService,
    @Optional() private readonly baseRowsService?: OpenBaseRowsService,
    @Optional() private readonly baseExportService?: OpenBaseExportService,
  ) {}

  async executeBaseTool(
    toolName: BaseMcpToolName,
    args: Record<string, any>,
    authContext: McpAuthContext,
  ): Promise<string> {
    switch (toolName) {
      case 'list_bases':
        return this.listBases(args, authContext);
      case 'get_base':
        return this.getBase(args, authContext);
      case 'query_base_rows':
        return this.queryBaseRows(args, authContext);
      case 'get_base_row':
        return this.getBaseRow(args, authContext);
      case 'export_base_csv':
        return this.exportBaseCsv(args, authContext);
      case 'create_base':
        return this.createBase(args, authContext);
      case 'convert_page_to_base':
        return this.convertPageToBase(args, authContext);
      case 'create_base_property':
        return this.createBaseProperty(args, authContext);
      case 'update_base_property':
        return this.updateBaseProperty(args, authContext);
      case 'move_base_property':
        return this.moveBaseProperty(args, authContext);
      case 'create_base_view':
        return this.createBaseView(args, authContext);
      case 'update_base_view':
        return this.updateBaseView(args, authContext);
      case 'create_base_row':
        return this.createBaseRow(args, authContext);
      case 'update_base_row':
        return this.updateBaseRow(args, authContext);
      case 'move_base_row':
        return this.moveBaseRow(args, authContext);
    }
  }

  /**
   * Renders schema properties, saved views, and a preview of up to 20 rows for `get_page`
   * when `page.isBase === true`. Returns `null` if `OpenBaseModule` is not registered.
   */
  async renderBasePageOverview(
    pageId: string,
    authContext: McpAuthContext,
  ): Promise<string | null> {
    const schemaService = this.tryGetSchemaService();
    if (!schemaService) {
      return null;
    }

    const { user, workspace } = authContext;
    const info = await schemaService.getBaseInfo(user, workspace, { pageId });
    const lines: string[] = [
      ...this.renderPropertiesSection(info.properties),
      '',
      ...this.renderViewsSection(info.views, info.properties),
    ];

    const rowsService = this.tryGetRowsService();
    if (rowsService) {
      const preview = await rowsService.queryRows(
        { pageId: info.page.id, limit: 20, offset: 0 },
        workspace,
        user,
      );
      lines.push('');
      lines.push(
        `## Rows Preview (${preview.rows.length} of ${preview.totalCount})`,
      );
      lines.push('');
      if (preview.rows.length === 0) {
        lines.push('_No rows in this Base._');
      } else {
        const ctx: RowValueFormatContext = {
          members: info.members,
          pages: info.pages,
          relationTitles: preview.relationTitles,
        };
        lines.push(
          ...this.renderRowsMarkdownTable(info.properties, preview.rows, ctx),
        );
      }
    }

    return lines.join('\n').trimEnd();
  }

  /**
   * Checks whether `bodyPageId` is the linked rich-text body page of a Base row,
   * returning parent Base metadata and formatted `## Row Properties` for `get_page`.
   */
  async tryRenderLinkedRowContext(
    bodyPageId: string,
    authContext: McpAuthContext,
  ): Promise<LinkedBaseRowPageContext | null> {
    const rowsService = this.tryGetRowsService();
    if (!rowsService) {
      return null;
    }

    const lookup = await rowsService.findRowByBodyPage(
      { bodyPageId },
      authContext.workspace,
      authContext.user,
    );
    if (!lookup.found || !lookup.basePage || !lookup.row) {
      return null;
    }

    const properties = lookup.properties ?? [];
    const ctx: RowValueFormatContext = {
      members: lookup.workspaceMembers,
      pages: lookup.candidatePages,
      relationTitles: lookup.relationTitles,
    };

    const propLines: string[] = ['## Row Properties', ''];
    if (properties.length === 0) {
      propLines.push('_No properties defined._');
    } else {
      for (const prop of properties) {
        const formatted = this.formatRowPropertyValue(prop, lookup.row, ctx);
        propLines.push(
          `- **${prop.name}** (\`${prop.id}\`): ${formatted !== '' ? formatted : '_empty_'}`,
        );
      }
    }

    return {
      parentBaseLine: `- **Parent Base**: ${lookup.basePage.title || 'Untitled base'} (\`${lookup.basePage.id}\`, Slug ID: \`${lookup.basePage.slugId}\`)`,
      baseRowIdLine: `- **Base Row ID**: \`${lookup.row.id}\``,
      rowPropertiesMarkdown: propLines.join('\n'),
    };
  }

  // ============================================================================
  // Base Read Tools (Tools 21-25)
  // ============================================================================

  private async listBases(
    args: Record<string, any>,
    authContext: McpAuthContext,
  ): Promise<string> {
    const { user, workspace } = authContext;
    const spaceId = args.spaceId as string | undefined;
    const query = (args.query as string | undefined)?.trim();
    const includeInline = (args.includeInline as boolean | undefined) ?? true;
    const limit = (args.limit as number | undefined) ?? 50;

    let allowedSpaceIds: string[];
    if (spaceId) {
      const space = await this.getActiveSpace(spaceId, workspace.id);
      const ability = await this.spaceAbility.createForUser(user, space.id);
      if (ability.cannot(SpaceCaslAction.Read, SpaceCaslSubject.Page)) {
        throw new ForbiddenException();
      }
      allowedSpaceIds = [space.id];
    } else {
      allowedSpaceIds = await this.spaceMemberRepo.getUserSpaceIds(user.id);
      if (!allowedSpaceIds || allowedSpaceIds.length === 0) {
        return 'No bases found.';
      }
    }

    let qb = this.db
      .selectFrom('pages')
      .innerJoin('spaces', 'spaces.id', 'pages.spaceId')
      .select([
        'pages.id as id',
        'pages.slugId as slugId',
        'pages.title as title',
        'pages.icon as icon',
        'pages.spaceId as spaceId',
        'pages.parentPageId as parentPageId',
        'pages.isBase as isBase',
        'pages.baseSchemaVersion as baseSchemaVersion',
        'pages.updatedAt as updatedAt',
        'spaces.name as spaceName',
        'spaces.slug as spaceSlug',
      ])
      .where('pages.workspaceId', '=', workspace.id)
      .where('pages.isBase', '=', true)
      .where('pages.deletedAt', 'is', null)
      .where('spaces.deletedAt', 'is', null)
      .where('pages.spaceId', 'in', allowedSpaceIds);

    if (!includeInline) {
      qb = qb.where('pages.parentPageId', 'is', null);
    }

    if (query && query.length > 0) {
      const escapedQuery = query.replace(/[\\%_]/g, '\\$&');
      qb = qb.where(
        sql<boolean>`f_unaccent(pages.title) ILIKE f_unaccent(${`%${escapedQuery}%`})`,
      );
    }

    const candidates = await qb
      .orderBy('pages.updatedAt', 'desc')
      .limit(limit * 2)
      .execute();

    if (candidates.length === 0) {
      return 'No bases found.';
    }

    const accessibleIds = await this.pagePermissionRepo.filterAccessiblePageIds(
      {
        pageIds: candidates.map((row) => row.id),
        userId: user.id,
        spaceId,
      },
    );
    const accessibleSet = new Set(accessibleIds);
    const visible = candidates
      .filter((row) => accessibleSet.has(row.id))
      .slice(0, limit);

    if (visible.length === 0) {
      return 'No bases found.';
    }

    const baseUrl = this.getBaseUrl(authContext);
    const lines: string[] = [`# Bases (${visible.length} found)`, ''];

    for (const row of visible) {
      const pageUrl = this.buildPageUrl(
        baseUrl,
        { title: row.title, slugId: row.slugId },
        row.spaceSlug,
      );
      const placement = row.parentPageId ? 'Child / Inline' : 'Standalone';
      lines.push(`### ${row.title || 'Untitled base'}`);
      lines.push(
        `- **Base Page ID**: \`${row.id}\` (Slug ID: \`${row.slugId}\`)`,
      );
      lines.push(
        `- **Space**: ${row.spaceName || 'Unknown'} (\`${row.spaceId}\`)`,
      );
      lines.push(`- **Parent Page ID**: \`${row.parentPageId ?? 'none'}\``);
      lines.push(`- **Placement**: ${placement}`);
      lines.push(`- **Schema Version**: ${row.baseSchemaVersion ?? 1}`);
      lines.push(`- **Updated At**: ${this.toIsoString(row.updatedAt)}`);
      lines.push(`- **URL**: ${pageUrl}`);
      lines.push('');
    }

    return lines.join('\n').trimEnd();
  }

  private async getBase(
    args: Record<string, any>,
    authContext: McpAuthContext,
  ): Promise<string> {
    const schemaService = this.getSchemaServiceOrThrow();
    const { user, workspace } = authContext;
    const pageId = String(args.pageId).trim();
    const info = await schemaService.getBaseInfo(user, workspace, { pageId });

    const baseUrl = this.getBaseUrl(authContext);
    const pageUrl = this.buildPageUrl(baseUrl, info.page, info.page.spaceSlug);

    const lines: string[] = [
      `# ${info.page.title || 'Untitled base'}`,
      '',
      `- **Base Page ID**: \`${info.page.id}\``,
      `- **Slug ID**: \`${info.page.slugId}\``,
      `- **Space ID**: \`${info.page.spaceId}\``,
      `- **Parent Page ID**: \`${info.page.parentPageId ?? 'none'}\``,
      `- **Schema Version**: ${info.page.baseSchemaVersion}`,
      `- **Can Edit**: ${info.permissions.canEdit}`,
      `- **Updated At**: ${this.toIsoString(info.page.updatedAt)}`,
      `- **URL**: ${pageUrl}`,
      '',
      ...this.renderPropertiesSection(info.properties),
      '',
      ...this.renderViewsSection(info.views, info.properties),
    ];

    return lines.join('\n').trimEnd();
  }

  private async queryBaseRows(
    args: Record<string, any>,
    authContext: McpAuthContext,
  ): Promise<string> {
    const schemaService = this.getSchemaServiceOrThrow();
    const rowsService = this.getRowsServiceOrThrow();
    const { user, workspace } = authContext;
    const pageId = String(args.pageId).trim();

    const info = await schemaService.getBaseInfo(user, workspace, { pageId });
    const resolvedFilters = this.resolveFilters(info.properties, args.filters);
    const resolvedSorts = this.resolveSorts(info.properties, args.sorts);
    const resolvedGroupBy =
      args.groupByPropertyId === undefined
        ? undefined
        : args.groupByPropertyId === null
          ? null
          : this.resolvePropertyOrThrow(
              info.properties,
              String(args.groupByPropertyId),
            ).id;

    const limit = (args.limit as number | undefined) ?? 50;
    const offset = (args.offset as number | undefined) ?? 0;
    const viewId = args.viewId as string | undefined;
    const filterConjunction = args.filterConjunction as
      | BaseFilterConjunction
      | undefined;
    const search = args.search as string | undefined;

    const result: IBaseRowsQueryResponse = await rowsService.queryRows(
      {
        pageId: info.page.id,
        ...(viewId !== undefined ? { viewId } : {}),
        ...(resolvedFilters !== undefined ? { filters: resolvedFilters } : {}),
        ...(filterConjunction !== undefined ? { filterConjunction } : {}),
        ...(resolvedSorts !== undefined ? { sorts: resolvedSorts } : {}),
        ...(resolvedGroupBy !== undefined
          ? { groupByPropertyId: resolvedGroupBy }
          : {}),
        ...(search !== undefined ? { search } : {}),
        limit,
        offset,
      },
      workspace,
      user,
    );

    const ctx: RowValueFormatContext = {
      members: info.members,
      pages: info.pages,
      relationTitles: result.relationTitles,
    };

    const lines: string[] = [
      `# Rows in "${info.page.title || 'Untitled base'}" (${result.rows.length} of ${result.totalCount})`,
      '',
      `- **Base Page ID**: \`${info.page.id}\``,
      `- **Total Count**: ${result.totalCount}`,
      `- **Offset**: ${result.offset}`,
      `- **Limit**: ${result.limit}`,
      `- **Has More**: ${result.hasMore}`,
      `- **Next Offset**: \`${result.nextOffset ?? 'none'}\``,
    ];

    if (result.groups && result.groups.length > 0) {
      lines.push('');
      lines.push('## Groups');
      lines.push('');
      for (const grp of result.groups) {
        lines.push(`- **${grp.label}** (\`${grp.key}\`): ${grp.count}`);
      }
    }

    const visibleColumns = this.resolveVisibleColumnsForView(
      info.properties,
      info.views,
      viewId,
    );

    if (result.rows.length > 0 && visibleColumns.length > 0) {
      lines.push('');
      lines.push(
        ...this.renderRowsMarkdownTable(visibleColumns, result.rows, ctx),
      );
    }

    lines.push('');
    lines.push('## Row Details');
    lines.push('');

    if (result.rows.length === 0) {
      lines.push('_No matching rows._');
    } else {
      for (const row of result.rows) {
        const primaryTitle = this.extractRowPrimaryTitle(info.properties, row);
        lines.push(`### ${primaryTitle} (\`${row.id}\`)`);
        lines.push(`- **Row ID**: \`${row.id}\``);
        if (row.bodyPage) {
          lines.push(
            `- **Body Page**: \`${row.bodyPage.id}\` (Slug ID: \`${row.bodyPage.slugId}\`, Has Content: ${row.bodyPage.hasContent})`,
          );
        } else {
          lines.push('- **Body Page**: `none`');
        }
        for (const prop of info.properties) {
          const formatted = this.formatRowPropertyValue(prop, row, ctx);
          if (formatted !== '') {
            lines.push(`- **${prop.name}** (\`${prop.id}\`): ${formatted}`);
          }
        }
        lines.push('');
      }
    }

    return lines.join('\n').trimEnd();
  }

  private async getBaseRow(
    args: Record<string, any>,
    authContext: McpAuthContext,
  ): Promise<string> {
    const schemaService = this.getSchemaServiceOrThrow();
    const rowsService = this.getRowsServiceOrThrow();
    const { user, workspace } = authContext;
    const pageId = String(args.pageId).trim();
    const rowId = String(args.rowId).trim();

    const info = await schemaService.getBaseInfo(user, workspace, { pageId });
    const queryResult = await rowsService.queryRows(
      { pageId: info.page.id, rowId, limit: 1, offset: 0 },
      workspace,
      user,
    );
    if (!queryResult.rows || queryResult.rows.length === 0) {
      throw new NotFoundException('Row not found');
    }

    const row = queryResult.rows[0];
    const bodyContent = await rowsService.getRowPageContent(
      { pageId: info.page.id, rowId },
      workspace,
      user,
    );

    const primaryTitle = this.extractRowPrimaryTitle(info.properties, row);
    const baseUrl = this.getBaseUrl(authContext);
    const ctx: RowValueFormatContext = {
      members: info.members,
      pages: info.pages,
      relationTitles: queryResult.relationTitles,
    };

    const lines: string[] = [
      `# ${primaryTitle}`,
      '',
      `- **Row ID**: \`${row.id}\``,
      `- **Base**: ${info.page.title || 'Untitled base'} (\`${info.page.id}\`)`,
      `- **Created At**: ${this.toIsoString(row.createdAt)}`,
      `- **Updated At**: ${this.toIsoString(row.updatedAt)}`,
      `- **Creator**: ${row.creator?.name || row.creatorId || 'Unknown'}`,
      `- **Last Updated By**: ${row.lastUpdatedBy?.name || row.lastUpdatedById || 'Unknown'}`,
    ];

    const bodyMeta = bodyContent.page ?? row.bodyPage;
    if (bodyMeta) {
      const bodyUrl = this.buildPageUrl(
        baseUrl,
        { title: primaryTitle, slugId: bodyMeta.slugId },
        bodyContent.page?.spaceSlug ?? info.page.spaceSlug,
      );
      lines.push(
        `- **Body Page ID**: \`${bodyMeta.id}\` (Slug ID: \`${bodyMeta.slugId}\`, Has Content: ${Boolean(bodyMeta.hasContent)})`,
      );
      lines.push(`- **Body Page URL**: ${bodyUrl}`);
    } else {
      lines.push('- **Body Page ID**: `none`');
    }

    lines.push('');
    lines.push('## Properties');
    lines.push('');
    for (const prop of info.properties) {
      const formatted = this.formatRowPropertyValue(prop, row, ctx);
      lines.push(
        `- **${prop.name}** (\`${prop.id}\`, \`${prop.type}\`): ${formatted !== '' ? formatted : '_empty_'}`,
      );
    }

    lines.push('');
    lines.push('## Row Body');
    lines.push('');
    if (bodyContent.page?.content) {
      const { markdown } = renderProsemirrorToMarkdownWithBaseEmbeds(
        bodyContent.page.content,
      );
      lines.push(markdown.length > 0 ? markdown : '_No page content._');
    } else {
      lines.push('_No page content._');
    }

    return lines.join('\n').trimEnd();
  }

  private async exportBaseCsv(
    args: Record<string, any>,
    authContext: McpAuthContext,
  ): Promise<string> {
    const schemaService = this.getSchemaServiceOrThrow();
    const exportService = this.getExportServiceOrThrow();
    const { user, workspace } = authContext;
    const pageId = String(args.pageId).trim();

    const info = await schemaService.getBaseInfo(user, workspace, { pageId });
    const resolvedFilters = this.resolveFilters(info.properties, args.filters);
    const resolvedSorts = this.resolveSorts(info.properties, args.sorts);
    const resolvedVisibleIds = Array.isArray(args.visiblePropertyIds)
      ? (args.visiblePropertyIds as string[]).map(
          (p) => this.resolvePropertyOrThrow(info.properties, p).id,
        )
      : undefined;

    const exported = await exportService.exportCsv(
      {
        pageId: info.page.id,
        ...(args.viewId !== undefined ? { viewId: args.viewId } : {}),
        ...(resolvedFilters !== undefined ? { filters: resolvedFilters } : {}),
        ...(args.filterConjunction !== undefined
          ? { filterConjunction: args.filterConjunction }
          : {}),
        ...(resolvedSorts !== undefined ? { sorts: resolvedSorts } : {}),
        ...(args.search !== undefined ? { search: args.search } : {}),
        ...(resolvedVisibleIds !== undefined
          ? { visiblePropertyIds: resolvedVisibleIds }
          : {}),
      },
      workspace,
      user,
    );

    this.auditService.log({
      event: AuditEvent.PAGE_EXPORTED,
      resourceType: AuditResource.PAGE,
      resourceId: exported.page?.id ?? info.page.id,
      spaceId: exported.page?.spaceId ?? info.page.spaceId,
      metadata: {
        format: 'csv',
        fileName: exported.fileName,
      },
    });

    return [
      `# CSV Export: ${exported.fileName}`,
      '',
      '```csv',
      exported.csv,
      '```',
    ].join('\n');
  }

  // ============================================================================
  // Base Write Tools (Tools 26-35)
  // ============================================================================

  private async createBase(
    args: Record<string, any>,
    authContext: McpAuthContext,
  ): Promise<string> {
    const schemaService = this.getSchemaServiceOrThrow();
    const { user, workspace } = authContext;
    const spaceId = args.spaceId as string | undefined;
    const parentPageId = (args.parentPageId as string | undefined)?.trim();
    const title = args.title as string | undefined;
    const icon = args.icon as string | undefined;
    const template = (args.template as BaseTemplateType | undefined) ?? 'table';
    const embedInParent = Boolean(args.embedInParent);

    if (!spaceId && !parentPageId) {
      throw new BadRequestException(
        'Either spaceId or parentPageId must be provided',
      );
    }

    let parentPage: any;
    if (embedInParent) {
      if (!parentPageId) {
        throw new BadRequestException('embedInParent requires parentPageId');
      }
      parentPage = await this.pageRepo.findById(parentPageId);
      if (
        !parentPage ||
        parentPage.deletedAt ||
        parentPage.workspaceId !== workspace.id
      ) {
        throw new NotFoundException('Parent page not found');
      }
      if (parentPage.isBase) {
        throw new BadRequestException(
          'Cannot embed an inline base inside another base page',
        );
      }
      await this.pageAccessService.validateCanEdit(parentPage, user);
    }

    const created = await schemaService.createBase(user, workspace, {
      ...(spaceId ? { spaceId } : {}),
      ...(parentPageId
        ? { parentPageId: parentPage ? parentPage.id : parentPageId }
        : {}),
      ...(title !== undefined ? { title } : {}),
      ...(icon !== undefined ? { icon } : {}),
      template,
    });

    if (embedInParent && parentPage) {
      await this.pageService.update(
        parentPage,
        {
          pageId: parentPage.id,
          content: `<div data-type="base-embed" data-page-id="${created.id}"></div>`,
          operation: 'append',
          format: 'markdown',
        } as UpdatePageDto,
        user,
      );
    }

    this.auditService.log({
      event: AuditEvent.PAGE_CREATED,
      resourceType: AuditResource.PAGE,
      resourceId: created.id,
      spaceId: created.spaceId,
      changes: {
        after: {
          title: created.title || 'Untitled base',
          spaceId: created.spaceId,
          isBase: true,
        },
      },
    });

    return this.renderCreatedOrConvertedBase(
      '# Base Created',
      created,
      template,
      embedInParent,
      authContext,
    );
  }

  private async convertPageToBase(
    args: Record<string, any>,
    authContext: McpAuthContext,
  ): Promise<string> {
    const schemaService = this.getSchemaServiceOrThrow();
    const { user, workspace } = authContext;
    const pageId = String(args.pageId).trim();
    const template = (args.template as BaseTemplateType | undefined) ?? 'table';

    const converted = await schemaService.convertPageToBase(user, workspace, {
      pageId,
      template,
    });

    return this.renderCreatedOrConvertedBase(
      '# Page Converted to Base',
      converted,
      template,
      undefined,
      authContext,
    );
  }

  private async createBaseProperty(
    args: Record<string, any>,
    authContext: McpAuthContext,
  ): Promise<string> {
    const schemaService = this.getSchemaServiceOrThrow();
    const { user, workspace } = authContext;
    const pageId = String(args.pageId).trim();

    let resolvedPageId = pageId;
    let resolvedAfter: string | null | undefined = args.afterPropertyId;
    let resolvedBefore: string | null | undefined = args.beforePropertyId;

    if (
      typeof resolvedAfter === 'string' ||
      typeof resolvedBefore === 'string'
    ) {
      const info = await schemaService.getBaseInfo(user, workspace, { pageId });
      resolvedPageId = info.page.id;
      if (typeof resolvedAfter === 'string') {
        resolvedAfter = this.resolvePropertyOrThrow(
          info.properties,
          resolvedAfter,
        ).id;
      }
      if (typeof resolvedBefore === 'string') {
        resolvedBefore = this.resolvePropertyOrThrow(
          info.properties,
          resolvedBefore,
        ).id;
      }
    }

    const res = await schemaService.createProperty(user, workspace, {
      pageId: resolvedPageId,
      ...(args.name !== undefined ? { name: args.name } : {}),
      type: args.type as BasePropertyType,
      ...(args.typeOptions !== undefined
        ? { typeOptions: args.typeOptions as BasePropertyTypeOptions }
        : {}),
      ...(resolvedAfter !== undefined
        ? { afterPropertyId: resolvedAfter }
        : {}),
      ...(resolvedBefore !== undefined
        ? { beforePropertyId: resolvedBefore }
        : {}),
    });

    const lines: string[] = [
      '# Base Property Created',
      '',
      `- **Base Page ID**: \`${res.property.pageId}\``,
      `- **Property ID**: \`${res.property.id}\``,
      `- **Name**: ${res.property.name}`,
      `- **Type**: \`${res.property.type}\``,
      `- **Schema Version**: ${res.baseSchemaVersion}`,
    ];
    const optSummary = this.formatPropertyTypeOptions(res.property);
    if (optSummary) {
      lines.push(`- **Configuration**: ${optSummary}`);
    }

    return lines.join('\n');
  }

  private async updateBaseProperty(
    args: Record<string, any>,
    authContext: McpAuthContext,
  ): Promise<string> {
    if (
      args.name === undefined &&
      args.type === undefined &&
      args.typeOptions === undefined
    ) {
      throw new BadRequestException(
        'At least one of name, type, or typeOptions must be provided',
      );
    }

    const schemaService = this.getSchemaServiceOrThrow();
    const { user, workspace } = authContext;
    const pageId = String(args.pageId).trim();
    const info = await schemaService.getBaseInfo(user, workspace, { pageId });
    const targetProperty = this.resolvePropertyOrThrow(
      info.properties,
      String(args.propertyId),
    );

    const res = await schemaService.updateProperty(user, workspace, {
      pageId: info.page.id,
      propertyId: targetProperty.id,
      ...(args.name !== undefined ? { name: args.name } : {}),
      ...(args.type !== undefined
        ? { type: args.type as BasePropertyType }
        : {}),
      ...(args.typeOptions !== undefined
        ? { typeOptions: args.typeOptions as BasePropertyTypeOptions }
        : {}),
    });

    const lines: string[] = [
      '# Base Property Updated',
      '',
      `- **Base Page ID**: \`${res.property.pageId}\``,
      `- **Property ID**: \`${res.property.id}\``,
      `- **Name**: ${res.property.name}`,
      `- **Type**: \`${res.property.type}\``,
      `- **Schema Version**: ${res.baseSchemaVersion}`,
    ];
    if (res.coercedRowCount !== undefined) {
      lines.push(`- **Coerced Rows**: ${res.coercedRowCount}`);
    }
    const optSummary = this.formatPropertyTypeOptions(res.property);
    if (optSummary) {
      lines.push(`- **Configuration**: ${optSummary}`);
    }

    return lines.join('\n');
  }

  private async moveBaseProperty(
    args: Record<string, any>,
    authContext: McpAuthContext,
  ): Promise<string> {
    const schemaService = this.getSchemaServiceOrThrow();
    const { user, workspace } = authContext;
    const pageId = String(args.pageId).trim();
    const info = await schemaService.getBaseInfo(user, workspace, { pageId });

    const targetProperty = this.resolvePropertyOrThrow(
      info.properties,
      String(args.propertyId),
    );
    const resolvedAfter =
      args.afterPropertyId === undefined
        ? undefined
        : args.afterPropertyId === null
          ? null
          : this.resolvePropertyOrThrow(
              info.properties,
              String(args.afterPropertyId),
            ).id;
    const resolvedBefore =
      args.beforePropertyId === undefined
        ? undefined
        : args.beforePropertyId === null
          ? null
          : this.resolvePropertyOrThrow(
              info.properties,
              String(args.beforePropertyId),
            ).id;

    const res = await schemaService.moveProperty(user, workspace, {
      pageId: info.page.id,
      propertyId: targetProperty.id,
      ...(resolvedAfter !== undefined
        ? { afterPropertyId: resolvedAfter }
        : {}),
      ...(resolvedBefore !== undefined
        ? { beforePropertyId: resolvedBefore }
        : {}),
      ...(args.viewId !== undefined ? { viewId: String(args.viewId) } : {}),
    });

    return [
      '# Base Property Moved',
      '',
      `- **Base Page ID**: \`${res.property.pageId}\``,
      `- **Property ID**: \`${res.property.id}\``,
      `- **Name**: ${res.property.name}`,
      `- **Position**: \`${res.position}\``,
    ].join('\n');
  }

  private async createBaseView(
    args: Record<string, any>,
    authContext: McpAuthContext,
  ): Promise<string> {
    const schemaService = this.getSchemaServiceOrThrow();
    const viewsService = this.getViewsServiceOrThrow();
    const { user, workspace } = authContext;
    const pageId = String(args.pageId).trim();

    const info = await schemaService.getBaseInfo(user, workspace, { pageId });
    const resolvedConfig = this.resolveViewConfig(info.properties, args.config);
    const viewType = (args.type as BaseViewType | undefined) ?? 'table';

    const res = await viewsService.createView(user, workspace, {
      pageId: info.page.id,
      ...(args.name !== undefined ? { name: args.name } : {}),
      type: viewType,
      ...(resolvedConfig !== undefined ? { config: resolvedConfig } : {}),
      ...(args.afterViewId !== undefined
        ? { afterViewId: args.afterViewId }
        : {}),
    });

    return [
      '# Base View Created',
      '',
      `- **Base Page ID**: \`${res.view.pageId}\``,
      `- **View ID**: \`${res.view.id}\``,
      `- **Name**: ${res.view.name}`,
      `- **Type**: \`${res.view.type}\``,
      ...this.renderSingleViewConfigLines(res.view, info.properties),
    ].join('\n');
  }

  private async updateBaseView(
    args: Record<string, any>,
    authContext: McpAuthContext,
  ): Promise<string> {
    const hasConfig =
      args.config !== undefined && Object.keys(args.config).length > 0;
    if (
      args.name === undefined &&
      args.type === undefined &&
      !hasConfig &&
      args.afterViewId === undefined &&
      args.beforeViewId === undefined
    ) {
      throw new BadRequestException(
        'At least one of name, type, config, afterViewId, or beforeViewId must be provided',
      );
    }

    const schemaService = this.getSchemaServiceOrThrow();
    const viewsService = this.getViewsServiceOrThrow();
    const { user, workspace } = authContext;
    const pageId = String(args.pageId).trim();

    const info = await schemaService.getBaseInfo(user, workspace, { pageId });
    const resolvedConfig = hasConfig
      ? this.resolveViewConfig(info.properties, args.config)
      : undefined;

    const res = await viewsService.updateView(user, workspace, {
      pageId: info.page.id,
      viewId: String(args.viewId),
      ...(args.name !== undefined ? { name: args.name } : {}),
      ...(args.type !== undefined ? { type: args.type as BaseViewType } : {}),
      ...(resolvedConfig !== undefined ? { config: resolvedConfig } : {}),
      ...(args.afterViewId !== undefined
        ? { afterViewId: args.afterViewId }
        : {}),
      ...(args.beforeViewId !== undefined
        ? { beforeViewId: args.beforeViewId }
        : {}),
    });

    return [
      '# Base View Updated',
      '',
      `- **Base Page ID**: \`${res.view.pageId}\``,
      `- **View ID**: \`${res.view.id}\``,
      `- **Name**: ${res.view.name}`,
      `- **Type**: \`${res.view.type}\``,
      ...this.renderSingleViewConfigLines(res.view, info.properties),
    ].join('\n');
  }

  private async createBaseRow(
    args: Record<string, any>,
    authContext: McpAuthContext,
  ): Promise<string> {
    const rawCells = args.cells as
      | Record<string, BaseCellPatchValue>
      | undefined;
    if (rawCells) {
      this.assertNoReservedCellKeys(rawCells);
    }

    const schemaService = this.getSchemaServiceOrThrow();
    const rowsService = this.getRowsServiceOrThrow();
    const { user, workspace } = authContext;
    const pageId = String(args.pageId).trim();

    const info = await schemaService.getBaseInfo(user, workspace, { pageId });
    const resolvedCells = rawCells
      ? this.normalizeCellPatchInputs(info.properties, rawCells)
      : undefined;

    const created = await rowsService.createRow(
      {
        pageId: info.page.id,
        ...(resolvedCells !== undefined ? { cells: resolvedCells } : {}),
        ...(args.afterRowId !== undefined
          ? { afterRowId: args.afterRowId }
          : {}),
        ...(args.beforeRowId !== undefined
          ? { beforeRowId: args.beforeRowId }
          : {}),
      },
      workspace,
      user,
    );

    let bodyPageId: string | undefined;
    let bodyPageSlugId: string | undefined;
    let bodySpaceSlug: string | undefined = info.page.spaceSlug;
    let activeRow = created.row;

    if (args.content !== undefined) {
      const contentStr = String(args.content);
      const ensured = await rowsService.ensureRowPage(
        { pageId: info.page.id, rowId: created.row.id },
        workspace,
        user,
      );
      bodyPageId = ensured.page.id;
      bodyPageSlugId = ensured.page.slugId;
      bodySpaceSlug = ensured.page.spaceSlug ?? bodySpaceSlug;
      if (ensured.row) {
        activeRow = ensured.row;
      }

      if (contentStr.trim().length > 0) {
        const bodyPage = await this.pageRepo.findById(ensured.page.id);
        if (
          !bodyPage ||
          bodyPage.deletedAt ||
          bodyPage.workspaceId !== workspace.id
        ) {
          throw new NotFoundException('Row body page not found');
        }
        await this.pageService.update(
          bodyPage,
          {
            pageId: bodyPage.id,
            content: contentStr,
            operation: 'replace',
            format: 'markdown',
          } as UpdatePageDto,
          user,
        );
      }
    }

    const baseUrl = this.getBaseUrl(authContext);
    const primaryTitle = this.extractRowPrimaryTitle(
      info.properties,
      activeRow,
    );
    const lines: string[] = [
      '# Base Row Created',
      '',
      `- **Row ID**: \`${activeRow.id}\``,
      `- **Base Page ID**: \`${info.page.id}\``,
    ];

    if (bodyPageId && bodyPageSlugId) {
      lines.push(
        `- **Body Page ID**: \`${bodyPageId}\` (Slug ID: \`${bodyPageSlugId}\`)`,
      );
      lines.push(
        `- **Body Page URL**: ${this.buildPageUrl(baseUrl, { title: primaryTitle, slugId: bodyPageSlugId }, bodySpaceSlug)}`,
      );
    }

    lines.push('');
    lines.push('## Properties');
    lines.push('');
    const ctx: RowValueFormatContext = {
      members: info.members,
      pages: info.pages,
    };
    for (const prop of info.properties) {
      const formatted = this.formatRowPropertyValue(prop, activeRow, ctx);
      lines.push(
        `- **${prop.name}** (\`${prop.id}\`): ${formatted !== '' ? formatted : '_empty_'}`,
      );
    }

    return lines.join('\n').trimEnd();
  }

  private async updateBaseRow(
    args: Record<string, any>,
    authContext: McpAuthContext,
  ): Promise<string> {
    const rawCells = args.cells as
      | Record<string, BaseCellPatchValue>
      | undefined;
    const hasCells = Boolean(rawCells && Object.keys(rawCells).length > 0);
    const content = args.content as string | undefined;
    const operation =
      (args.operation as 'replace' | 'append' | 'prepend' | undefined) ??
      'replace';

    if (!hasCells && content === undefined) {
      throw new BadRequestException(
        'At least one of cells or content must be provided',
      );
    }

    if (hasCells && rawCells) {
      this.assertNoReservedCellKeys(rawCells);
    }

    const schemaService = this.getSchemaServiceOrThrow();
    const rowsService = this.getRowsServiceOrThrow();
    const { user, workspace } = authContext;
    const pageId = String(args.pageId).trim();
    const rowId = String(args.rowId).trim();

    const info = await schemaService.getBaseInfo(user, workspace, { pageId });

    let updatedRow: IBaseRow | undefined;
    if (hasCells && rawCells) {
      const resolvedCells = this.normalizeCellPatchInputs(
        info.properties,
        rawCells,
      );
      const cellRes = await rowsService.updateCells(
        {
          pageId: info.page.id,
          rowId,
          cells: resolvedCells,
        },
        workspace,
        user,
      );
      updatedRow = cellRes.row;
    }

    let bodyPageId: string | undefined;
    let bodyPageSlugId: string | undefined;
    let bodySpaceSlug: string | undefined = info.page.spaceSlug;

    if (content !== undefined) {
      const ensured = await rowsService.ensureRowPage(
        { pageId: info.page.id, rowId },
        workspace,
        user,
      );
      bodyPageId = ensured.page.id;
      bodyPageSlugId = ensured.page.slugId;
      bodySpaceSlug = ensured.page.spaceSlug ?? bodySpaceSlug;
      if (!updatedRow && ensured.row) {
        updatedRow = ensured.row;
      }

      const bodyPage = await this.pageRepo.findById(ensured.page.id);
      if (
        !bodyPage ||
        bodyPage.deletedAt ||
        bodyPage.workspaceId !== workspace.id
      ) {
        throw new NotFoundException('Row body page not found');
      }
      await this.pageAccessService.validateCanEdit(bodyPage, user);
      await this.pageService.update(
        bodyPage,
        {
          pageId: bodyPage.id,
          content,
          operation,
          format: 'markdown',
        } as UpdatePageDto,
        user,
      );
    }

    const baseUrl = this.getBaseUrl(authContext);
    const lines: string[] = [
      '# Base Row Updated',
      '',
      `- **Row ID**: \`${updatedRow?.id ?? rowId}\``,
      `- **Base Page ID**: \`${info.page.id}\``,
    ];

    if (bodyPageId && bodyPageSlugId) {
      const primaryTitle = updatedRow
        ? this.extractRowPrimaryTitle(info.properties, updatedRow)
        : 'Untitled row';
      lines.push(
        `- **Body Page ID**: \`${bodyPageId}\` (Slug ID: \`${bodyPageSlugId}\`)`,
      );
      lines.push(`- **Operation**: \`${operation}\``);
      lines.push(
        `- **Body Page URL**: ${this.buildPageUrl(baseUrl, { title: primaryTitle, slugId: bodyPageSlugId }, bodySpaceSlug)}`,
      );
    }

    if (updatedRow) {
      lines.push('');
      lines.push('## Properties');
      lines.push('');
      const ctx: RowValueFormatContext = {
        members: info.members,
        pages: info.pages,
      };
      for (const prop of info.properties) {
        const formatted = this.formatRowPropertyValue(prop, updatedRow, ctx);
        lines.push(
          `- **${prop.name}** (\`${prop.id}\`): ${formatted !== '' ? formatted : '_empty_'}`,
        );
      }
    }

    return lines.join('\n').trimEnd();
  }

  private async moveBaseRow(
    args: Record<string, any>,
    authContext: McpAuthContext,
  ): Promise<string> {
    const rawGroupPatch = args.groupPatch as
      | Record<string, BaseCellPatchValue>
      | undefined;
    const hasGroupPatch = Boolean(
      rawGroupPatch && Object.keys(rawGroupPatch).length > 0,
    );

    if (
      args.afterRowId === undefined &&
      args.beforeRowId === undefined &&
      !hasGroupPatch
    ) {
      throw new BadRequestException(
        'At least one of afterRowId, beforeRowId, or groupPatch must be provided',
      );
    }

    if (hasGroupPatch && rawGroupPatch) {
      this.assertNoReservedCellKeys(rawGroupPatch);
    }

    const schemaService = this.getSchemaServiceOrThrow();
    const rowsService = this.getRowsServiceOrThrow();
    const { user, workspace } = authContext;
    const pageId = String(args.pageId).trim();
    const rowId = String(args.rowId).trim();

    const info = await schemaService.getBaseInfo(user, workspace, { pageId });
    const resolvedGroupPatch =
      hasGroupPatch && rawGroupPatch
        ? this.normalizeCellPatchInputs(info.properties, rawGroupPatch)
        : undefined;

    const moved = await rowsService.moveRow(
      {
        pageId: info.page.id,
        rowId,
        ...(args.afterRowId !== undefined
          ? { afterRowId: args.afterRowId }
          : {}),
        ...(args.beforeRowId !== undefined
          ? { beforeRowId: args.beforeRowId }
          : {}),
        ...(resolvedGroupPatch !== undefined
          ? { groupPatch: resolvedGroupPatch }
          : {}),
      },
      workspace,
      user,
    );

    const lines: string[] = [
      '# Base Row Moved',
      '',
      `- **Row ID**: \`${moved.row.id}\``,
      `- **Base Page ID**: \`${info.page.id}\``,
      `- **Position**: \`${moved.row.position}\``,
      '',
      '## Properties',
      '',
    ];

    const ctx: RowValueFormatContext = {
      members: info.members,
      pages: info.pages,
    };
    for (const prop of info.properties) {
      const formatted = this.formatRowPropertyValue(prop, moved.row, ctx);
      lines.push(
        `- **${prop.name}** (\`${prop.id}\`): ${formatted !== '' ? formatted : '_empty_'}`,
      );
    }

    return lines.join('\n').trimEnd();
  }

  // ============================================================================
  // Ergonomic Property & Option Resolution
  // ============================================================================

  private assertNoReservedCellKeys(cells: Record<string, unknown>): void {
    for (const rawKey of Object.keys(cells)) {
      if (
        isReservedBaseCellKey(rawKey) ||
        isReservedBaseCellKey(rawKey.trim())
      ) {
        throw new BadRequestException(
          'Reserved metadata cell key cannot be written directly',
        );
      }
    }
  }

  private resolvePropertyOrThrow(
    properties: readonly IBaseProperty[],
    rawInput: string,
  ): IBaseProperty {
    const trimmed = String(rawInput).trim();
    if (isReservedBaseCellKey(trimmed)) {
      throw new BadRequestException(
        'Reserved metadata cell key cannot be written directly',
      );
    }

    const byId = properties.find((prop) => prop.id === trimmed);
    if (byId) {
      return byId;
    }

    const lower = trimmed.toLowerCase();
    const byName = properties.find(
      (prop) => prop.name.trim().toLowerCase() === lower,
    );
    if (byName) {
      return byName;
    }

    throw new BadRequestException(
      `Unknown property "${trimmed}". Call get_base to inspect available properties.`,
    );
  }

  private normalizeCellPatchInputs(
    properties: readonly IBaseProperty[],
    rawCells: Record<string, BaseCellPatchValue>,
  ): BaseCellPatchMap {
    this.assertNoReservedCellKeys(rawCells);

    const normalized: BaseCellPatchMap = {};
    for (const [rawKey, rawValue] of Object.entries(rawCells)) {
      const property = this.resolvePropertyOrThrow(properties, rawKey);
      normalized[property.id] = this.normalizeSingleCellValue(
        property,
        rawValue,
      );
    }
    return normalized;
  }

  private normalizeSingleCellValue(
    property: IBaseProperty,
    rawValue: BaseCellPatchValue,
  ): BaseCellPatchValue {
    if (rawValue === null) {
      return null;
    }

    if (property.type === 'select' || property.type === 'status') {
      if (typeof rawValue === 'string' && rawValue.trim().length > 0) {
        const options = this.extractChoiceOptions(property);
        return this.resolveChoiceOptionToken(options, rawValue);
      }
      return rawValue;
    }

    if (property.type === 'multi_select') {
      const options = this.extractChoiceOptions(property);
      if (Array.isArray(rawValue)) {
        return rawValue.map((item) =>
          typeof item === 'string'
            ? this.resolveChoiceOptionToken(options, item)
            : String(item),
        );
      }
      if (typeof rawValue === 'string') {
        return rawValue.trim().length === 0
          ? []
          : [this.resolveChoiceOptionToken(options, rawValue)];
      }
      return rawValue;
    }

    return rawValue;
  }

  private extractChoiceOptions(property: IBaseProperty): BaseSelectOption[] {
    if (
      (property.type === 'select' ||
        property.type === 'multi_select' ||
        property.type === 'status') &&
      property.typeOptions &&
      typeof property.typeOptions === 'object' &&
      Array.isArray((property.typeOptions as Record<string, unknown>).options)
    ) {
      return (property.typeOptions as { options: BaseSelectOption[] }).options;
    }
    return [];
  }

  private resolveChoiceOptionToken(
    options: readonly BaseSelectOption[],
    raw: string,
  ): string {
    const trimmed = raw.trim();
    const byId = options.find((opt) => opt.id === trimmed || opt.id === raw);
    if (byId) {
      return byId.id;
    }
    const lower = trimmed.toLowerCase();
    const byName = options.find(
      (opt) => opt.name.trim().toLowerCase() === lower,
    );
    if (byName) {
      return byName.id;
    }
    return raw;
  }

  private resolveFilters(
    properties: readonly IBaseProperty[],
    rawFilters?: Array<{
      id?: string;
      propertyId: string;
      operator: BaseFilterOperator;
      value?: BaseCellPatchValue;
    }>,
  ): BaseFilterCondition[] | undefined {
    if (rawFilters === undefined) {
      return undefined;
    }

    return rawFilters.map((flt) => {
      const prop = this.resolvePropertyOrThrow(properties, flt.propertyId);
      const id =
        typeof flt.id === 'string' && flt.id.trim().length > 0
          ? flt.id.trim()
          : `flt-${randomUUID().slice(0, 8)}`;

      let resolvedValue = flt.value;
      if (
        flt.value !== undefined &&
        flt.value !== null &&
        (prop.type === 'select' ||
          prop.type === 'status' ||
          prop.type === 'multi_select') &&
        CHOICE_FILTER_OPERATORS.has(flt.operator)
      ) {
        const options = this.extractChoiceOptions(prop);
        if (Array.isArray(flt.value)) {
          resolvedValue = flt.value.map((item) =>
            typeof item === 'string'
              ? this.resolveChoiceOptionToken(options, item)
              : String(item),
          );
        } else if (typeof flt.value === 'string') {
          resolvedValue = this.resolveChoiceOptionToken(options, flt.value);
        }
      }

      return {
        id,
        propertyId: prop.id,
        operator: flt.operator,
        ...(flt.value !== undefined ? { value: resolvedValue } : {}),
      };
    });
  }

  private resolveSorts(
    properties: readonly IBaseProperty[],
    rawSorts?: Array<{ propertyId: string; direction: BaseSortDirection }>,
  ): BaseSortRule[] | undefined {
    if (rawSorts === undefined) {
      return undefined;
    }
    return rawSorts.map((rule) => ({
      propertyId: this.resolvePropertyOrThrow(properties, rule.propertyId).id,
      direction: rule.direction,
    }));
  }

  private resolveViewConfig(
    properties: readonly IBaseProperty[],
    rawConfig?: Record<string, any>,
  ): Partial<BaseViewConfig> | undefined {
    if (rawConfig === undefined) {
      return undefined;
    }

    const resolved: Partial<BaseViewConfig> = {};

    if (Array.isArray(rawConfig.columnOrder)) {
      resolved.columnOrder = (rawConfig.columnOrder as string[]).map(
        (p) => this.resolvePropertyOrThrow(properties, p).id,
      );
    }

    if (
      rawConfig.columnWidths &&
      typeof rawConfig.columnWidths === 'object' &&
      !Array.isArray(rawConfig.columnWidths)
    ) {
      const widths: Record<string, number> = {};
      for (const [key, width] of Object.entries(rawConfig.columnWidths)) {
        const prop = this.resolvePropertyOrThrow(properties, key);
        widths[prop.id] = Number(width);
      }
      resolved.columnWidths = widths;
    }

    if (Array.isArray(rawConfig.hiddenPropertyIds)) {
      resolved.hiddenPropertyIds = (
        rawConfig.hiddenPropertyIds as string[]
      ).map((p) => this.resolvePropertyOrThrow(properties, p).id);
    }

    if (Array.isArray(rawConfig.filters)) {
      resolved.filters = this.resolveFilters(properties, rawConfig.filters);
    }

    if (rawConfig.filterConjunction !== undefined) {
      resolved.filterConjunction = rawConfig.filterConjunction;
    }

    if (Array.isArray(rawConfig.sorts)) {
      resolved.sorts = this.resolveSorts(properties, rawConfig.sorts);
    }

    if (rawConfig.groupByPropertyId !== undefined) {
      resolved.groupByPropertyId =
        rawConfig.groupByPropertyId === null
          ? null
          : this.resolvePropertyOrThrow(
              properties,
              String(rawConfig.groupByPropertyId),
            ).id;
    }

    if (Array.isArray(rawConfig.collapsedGroupKeys)) {
      resolved.collapsedGroupKeys = rawConfig.collapsedGroupKeys;
    }

    if (typeof rawConfig.wrapCells === 'boolean') {
      resolved.wrapCells = rawConfig.wrapCells;
    }

    return resolved;
  }

  // ============================================================================
  // Markdown Rendering Helpers
  // ============================================================================

  private renderCreatedOrConvertedBase(
    heading: string,
    payload: IBaseCreateResponse,
    template: BaseTemplateType,
    embeddedInline: boolean | undefined,
    authContext: McpAuthContext,
  ): string {
    const baseUrl = this.getBaseUrl(authContext);
    const pageUrl = this.buildPageUrl(baseUrl, payload);

    const lines: string[] = [
      heading,
      '',
      `- **Base Page ID**: \`${payload.id}\``,
      `- **Slug ID**: \`${payload.slugId}\``,
      `- **Title**: ${payload.title || 'Untitled base'}`,
      `- **Space ID**: \`${payload.spaceId}\``,
      `- **Parent Page ID**: \`${payload.parentPageId ?? 'none'}\``,
      `- **Template**: \`${template}\``,
      `- **Default View ID**: \`${payload.defaultViewId}\``,
    ];
    if (embeddedInline !== undefined) {
      lines.push(`- **Embedded Inline**: ${embeddedInline}`);
    }
    lines.push(`- **URL**: ${pageUrl}`);
    lines.push('');
    lines.push(...this.renderPropertiesSection(payload.properties ?? []));
    lines.push('');
    lines.push(
      ...this.renderViewsSection(payload.views ?? [], payload.properties ?? []),
    );

    return lines.join('\n').trimEnd();
  }

  private renderPropertiesSection(
    properties: readonly IBaseProperty[],
  ): string[] {
    const lines: string[] = [`## Properties (${properties.length})`, ''];
    if (properties.length === 0) {
      lines.push('_No properties defined._');
      return lines;
    }

    properties.forEach((prop, idx) => {
      const primaryBadge = prop.isPrimary ? ' *(primary)*' : '';
      lines.push(
        `${idx + 1}. **${prop.name}** (\`${prop.id}\`) — type: \`${prop.type}\`${primaryBadge}`,
      );
      const optSummary = this.formatPropertyTypeOptions(prop);
      if (optSummary) {
        lines.push(`   - ${optSummary}`);
      }
    });

    return lines;
  }

  private formatPropertyTypeOptions(prop: IBaseProperty): string | null {
    const opts = prop.typeOptions as Record<string, any> | null | undefined;
    if (!opts || typeof opts !== 'object') {
      return null;
    }

    switch (prop.type) {
      case 'select':
      case 'multi_select': {
        const list = Array.isArray(opts.options)
          ? (opts.options as BaseSelectOption[])
          : [];
        if (list.length === 0) return 'Options: none';
        return `Options: ${list
          .map((o) => `${o.name} (\`${o.id}\`, ${o.color})`)
          .join(', ')}`;
      }
      case 'status': {
        const list = Array.isArray(opts.options)
          ? (opts.options as BaseSelectOption[])
          : [];
        const groups = Array.isArray(opts.groups)
          ? (opts.groups as BaseStatusGroup[])
          : [];
        const parts: string[] = [
          `Options: ${
            list.length > 0
              ? list
                  .map((o) => `${o.name} (\`${o.id}\`, ${o.color})`)
                  .join(', ')
              : 'none'
          }`,
        ];
        if (groups.length > 0) {
          parts.push(
            `Groups: ${groups
              .map(
                (g) =>
                  `${g.name} [${g.key}]: ${
                    g.optionIds.map((id) => `\`${id}\``).join(', ') || 'none'
                  }`,
              )
              .join('; ')}`,
          );
        }
        if (opts.defaultOptionId) {
          parts.push(`Default Option ID: \`${opts.defaultOptionId}\``);
        }
        return parts.join(' | ');
      }
      case 'formula': {
        const parts = [`Expression: \`${opts.expression ?? ''}\``];
        if (opts.resultFormat) {
          parts.push(`Result Format: \`${opts.resultFormat}\``);
        }
        return parts.join(' | ');
      }
      case 'number': {
        const parts = [`Format: \`${opts.format ?? 'plain'}\``];
        if (opts.precision !== undefined) {
          parts.push(`Precision: ${opts.precision}`);
        }
        if (opts.currencyCode) {
          parts.push(`Currency: ${opts.currencyCode}`);
        }
        return parts.join(' | ');
      }
      case 'date': {
        const parts = [
          `Date Format: \`${opts.dateFormat ?? 'iso'}\``,
          `Include Time: ${Boolean(opts.includeTime)}`,
        ];
        if (opts.timeFormat) {
          parts.push(`Time Format: \`${opts.timeFormat}\``);
        }
        return parts.join(' | ');
      }
      case 'relation': {
        const parts = [
          `Target Base Page ID: \`${opts.targetPageId}\``,
          `Allow Multiple: ${Boolean(opts.allowMultiple)}`,
        ];
        if (opts.syncedPropertyId) {
          parts.push(`Synced Property ID: \`${opts.syncedPropertyId}\``);
        }
        return parts.join(' | ');
      }
      case 'person':
      case 'page': {
        const parts = [`Allow Multiple: ${Boolean(opts.allowMultiple)}`];
        if (opts.spaceId) {
          parts.push(`Space ID: \`${opts.spaceId}\``);
        }
        return parts.join(' | ');
      }
      default:
        return null;
    }
  }

  private renderViewsSection(
    views: readonly IBaseView[],
    properties: readonly IBaseProperty[],
  ): string[] {
    const lines: string[] = [`## Views (${views.length})`, ''];
    if (views.length === 0) {
      lines.push('_No saved views._');
      return lines;
    }

    views.forEach((view, idx) => {
      lines.push(
        `${idx + 1}. **${view.name}** (\`${view.id}\`) — type: \`${view.type}\``,
      );
      for (const cfgLine of this.renderSingleViewConfigLines(
        view,
        properties,
        '   ',
      )) {
        lines.push(cfgLine);
      }
    });

    return lines;
  }

  private renderSingleViewConfigLines(
    view: IBaseView,
    properties: readonly IBaseProperty[],
    indent = '',
  ): string[] {
    const propById = new Map(properties.map((p) => [p.id, p]));
    const labelProp = (id: string) => {
      const p = propById.get(id);
      return p ? `${p.name} (\`${p.id}\`)` : `\`${id}\``;
    };

    const cfg = view.config ?? {};
    const lines: string[] = [];

    lines.push(
      `${indent}- **Group By**: ${
        cfg.groupByPropertyId ? labelProp(cfg.groupByPropertyId) : 'none'
      }`,
    );

    if (cfg.filters && cfg.filters.length > 0) {
      const conj = (cfg.filterConjunction ?? 'and').toUpperCase();
      const fltDesc = cfg.filters
        .map((f) => {
          const valPart =
            f.value !== undefined ? ` ${JSON.stringify(f.value)}` : '';
          return `${labelProp(f.propertyId)} ${f.operator}${valPart}`;
        })
        .join(` ${conj} `);
      lines.push(`${indent}- **Filters**: ${fltDesc}`);
    } else {
      lines.push(`${indent}- **Filters**: none`);
    }

    if (cfg.sorts && cfg.sorts.length > 0) {
      lines.push(
        `${indent}- **Sorts**: ${cfg.sorts
          .map((s) => `${labelProp(s.propertyId)} ${s.direction.toUpperCase()}`)
          .join(', ')}`,
      );
    } else {
      lines.push(`${indent}- **Sorts**: none`);
    }

    if (cfg.hiddenPropertyIds && cfg.hiddenPropertyIds.length > 0) {
      lines.push(
        `${indent}- **Hidden Properties**: ${cfg.hiddenPropertyIds
          .map(labelProp)
          .join(', ')}`,
      );
    } else {
      lines.push(`${indent}- **Hidden Properties**: none`);
    }

    if (cfg.columnOrder && cfg.columnOrder.length > 0) {
      lines.push(
        `${indent}- **Column Order**: ${cfg.columnOrder
          .map(labelProp)
          .join(', ')}`,
      );
    } else {
      lines.push(`${indent}- **Column Order**: default`);
    }

    return lines;
  }

  private resolveVisibleColumnsForView(
    properties: readonly IBaseProperty[],
    views: readonly IBaseView[],
    viewId?: string,
  ): IBaseProperty[] {
    if (!viewId) {
      return [...properties];
    }
    const view = views.find((v) => v.id === viewId);
    if (!view) {
      return [...properties];
    }

    const hiddenSet = new Set(view.config?.hiddenPropertyIds ?? []);
    const propById = new Map(properties.map((p) => [p.id, p]));
    const ordered: IBaseProperty[] = [];
    const seen = new Set<string>();

    for (const colId of view.config?.columnOrder ?? []) {
      const prop = propById.get(colId);
      if (prop && !hiddenSet.has(prop.id) && !seen.has(prop.id)) {
        seen.add(prop.id);
        ordered.push(prop);
      }
    }

    for (const prop of properties) {
      if (!hiddenSet.has(prop.id) && !seen.has(prop.id)) {
        seen.add(prop.id);
        ordered.push(prop);
      }
    }

    return ordered.length > 0 ? ordered : [...properties];
  }

  private renderRowsMarkdownTable(
    columns: readonly IBaseProperty[],
    rows: readonly IBaseRow[],
    ctx: RowValueFormatContext,
  ): string[] {
    const header = `| Row ID | ${columns
      .map((c) => escapeMarkdownTableCell(c.name))
      .join(' | ')} | Has Body |`;
    const divider = `| --- | ${columns.map(() => '---').join(' | ')} | --- |`;
    const bodyLines = rows.map((row) => {
      const cellValues = columns.map((col) =>
        escapeMarkdownTableCell(this.formatRowPropertyValue(col, row, ctx)),
      );
      return `| \`${row.id}\` | ${cellValues.join(' | ')} | ${Boolean(row.bodyPage?.hasContent)} |`;
    });

    return [header, divider, ...bodyLines];
  }

  private extractRowPrimaryTitle(
    properties: readonly IBaseProperty[],
    row: IBaseRow,
  ): string {
    const primary = properties.find((p) => p.isPrimary);
    if (primary) {
      const raw = row.cells?.[primary.id];
      if (typeof raw === 'string' && raw.trim().length > 0) {
        return raw.trim();
      }
    }
    return 'Untitled row';
  }

  private formatRowPropertyValue(
    prop: IBaseProperty,
    row: IBaseRow,
    ctx: RowValueFormatContext,
  ): string {
    const memberById = new Map((ctx.members ?? []).map((m) => [m.id, m]));
    const pageById = new Map((ctx.pages ?? []).map((p) => [p.id, p]));

    switch (prop.type) {
      case 'formula': {
        const val = row.computedCells?.[prop.id];
        if (val === null || val === undefined) {
          return '';
        }
        if (isFormulaErrorValue(val)) {
          return val.message ? `${val.code} (${val.message})` : val.code;
        }
        if (Array.isArray(val)) {
          return val.join(', ');
        }
        return String(val);
      }
      case 'created_time':
        return this.toIsoString(row.createdAt);
      case 'last_edited_time':
        return this.toIsoString(row.updatedAt);
      case 'created_by':
        return (
          row.creator?.name ||
          (row.creatorId
            ? (memberById.get(row.creatorId)?.name ?? row.creatorId)
            : '')
        );
      case 'last_edited_by':
        return (
          row.lastUpdatedBy?.name ||
          (row.lastUpdatedById
            ? (memberById.get(row.lastUpdatedById)?.name ?? row.lastUpdatedById)
            : '')
        );
      default:
        break;
    }

    const raw = row.cells?.[prop.id];
    if (raw === null || raw === undefined) {
      return '';
    }

    switch (prop.type) {
      case 'select':
      case 'status': {
        const options = this.extractChoiceOptions(prop);
        const matched = options.find((o) => o.id === String(raw));
        return matched ? matched.name : String(raw);
      }
      case 'multi_select': {
        const options = this.extractChoiceOptions(prop);
        const list = Array.isArray(raw) ? raw : [String(raw)];
        return list
          .map((item) => {
            const matched = options.find((o) => o.id === String(item));
            return matched ? matched.name : String(item);
          })
          .join(', ');
      }
      case 'person': {
        const list = Array.isArray(raw) ? raw : [String(raw)];
        return list
          .map((uid) => memberById.get(String(uid))?.name || String(uid))
          .join(', ');
      }
      case 'page': {
        const list = Array.isArray(raw) ? raw : [String(raw)];
        return list
          .map((pid) => pageById.get(String(pid))?.title || String(pid))
          .join(', ');
      }
      case 'relation': {
        const list = Array.isArray(raw) ? raw : [String(raw)];
        return list
          .map((rid) => ctx.relationTitles?.[String(rid)]?.title || String(rid))
          .join(', ');
      }
      case 'checkbox':
        return raw ? 'true' : 'false';
      default:
        return Array.isArray(raw) ? raw.join(', ') : String(raw);
    }
  }

  // ============================================================================
  // Lazy Decoupled Open Base Service Resolution & Common Helpers
  // ============================================================================

  private safeResolveFromModuleRef<T>(token: Type<T>): T | undefined {
    if (!this.moduleRef) {
      return undefined;
    }
    try {
      return this.moduleRef.get(token, { strict: false });
    } catch {
      return undefined;
    }
  }

  private tryGetSchemaService(): OpenBaseSchemaService | undefined {
    return (
      this.baseSchemaService ??
      this.safeResolveFromModuleRef(OpenBaseSchemaService)
    );
  }

  private getSchemaServiceOrThrow(): OpenBaseSchemaService {
    const svc = this.tryGetSchemaService();
    if (!svc) {
      throw new BadRequestException('Open Base module is not available');
    }
    return svc;
  }

  private tryGetViewsService(): OpenBaseViewsService | undefined {
    return (
      this.baseViewsService ??
      this.safeResolveFromModuleRef(OpenBaseViewsService)
    );
  }

  private getViewsServiceOrThrow(): OpenBaseViewsService {
    const svc = this.tryGetViewsService();
    if (!svc) {
      throw new BadRequestException('Open Base module is not available');
    }
    return svc;
  }

  private tryGetRowsService(): OpenBaseRowsService | undefined {
    return (
      this.baseRowsService ?? this.safeResolveFromModuleRef(OpenBaseRowsService)
    );
  }

  private getRowsServiceOrThrow(): OpenBaseRowsService {
    const svc = this.tryGetRowsService();
    if (!svc) {
      throw new BadRequestException('Open Base module is not available');
    }
    return svc;
  }

  private tryGetExportService(): OpenBaseExportService | undefined {
    return (
      this.baseExportService ??
      this.safeResolveFromModuleRef(OpenBaseExportService)
    );
  }

  private getExportServiceOrThrow(): OpenBaseExportService {
    const svc = this.tryGetExportService();
    if (!svc) {
      throw new BadRequestException('Open Base module is not available');
    }
    return svc;
  }

  private async getActiveSpace(spaceId: string, workspaceId: string) {
    const space = await this.spaceService.getSpaceInfo(spaceId, workspaceId);
    if (!space || space.deletedAt) {
      throw new NotFoundException('Space not found');
    }
    return space;
  }

  private getBaseUrl(authContext: McpAuthContext): string {
    return this.domainService
      .getWorkspaceUrl(authContext.workspace)
      .replace(/\/+$/, '');
  }

  private buildPageUrl(
    baseUrl: string,
    page: { title?: string | null; slugId: string },
    spaceSlug?: string | null,
  ): string {
    if (!spaceSlug) {
      return `${baseUrl}/p/${page.slugId}`;
    }
    const truncated = (page.title || 'untitled').substring(0, 70);
    const titleSlug = this.slugifyText(truncated) || 'untitled';
    return `${baseUrl}/s/${spaceSlug}/p/${titleSlug}-${page.slugId}`;
  }

  private slugifyText(input: string): string {
    return removeAccent(input)
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '');
  }

  private toIsoString(value: Date | string | null | undefined): string {
    if (!value) return 'unknown';
    const date = value instanceof Date ? value : new Date(value);
    return Number.isNaN(date.getTime()) ? String(value) : date.toISOString();
  }
}
