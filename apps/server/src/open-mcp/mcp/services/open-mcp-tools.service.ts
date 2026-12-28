import {
  BadRequestException,
  ForbiddenException,
  HttpException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import type { CallToolResult } from '@modelcontextprotocol/server';
import { markdownToHtml } from '@docmost/editor-ext';
import { PaginationOptions } from '@docmost/db/pagination/pagination-options';
import { CommentRepo } from '@docmost/db/repos/comment/comment.repo';
import { PagePermissionRepo } from '@docmost/db/repos/page/page-permission.repo';
import { PageRepo } from '@docmost/db/repos/page/page.repo';
import { SpaceMemberRepo } from '@docmost/db/repos/space/space-member.repo';
import { SpaceRepo } from '@docmost/db/repos/space/space.repo';
import { findHighestUserSpaceRole } from '@docmost/db/repos/space/utils';
import { KyselyDB } from '@docmost/db/types/kysely.types';
import { generateJitteredKeyBetween } from 'fractional-indexing-jittered';
import { sql } from 'kysely';
import { InjectKysely } from 'nestjs-kysely';
import { htmlToJson } from '../../../collaboration/collaboration.util';
import { AuditEvent, AuditResource } from '../../../common/events/audit-events';
import {
  generateRandomSuffixNumbers,
  removeAccent,
} from '../../../common/helpers';
import { AttachmentType } from '../../../core/attachment/attachment.constants';
import SpaceAbilityFactory from '../../../core/casl/abilities/space-ability.factory';
import WorkspaceAbilityFactory from '../../../core/casl/abilities/workspace-ability.factory';
import {
  SpaceCaslAction,
  SpaceCaslSubject,
} from '../../../core/casl/interfaces/space-ability.type';
import {
  WorkspaceCaslAction,
  WorkspaceCaslSubject,
} from '../../../core/casl/interfaces/workspace-ability.type';
import { CommentService } from '../../../core/comment/comment.service';
import { CreateCommentDto } from '../../../core/comment/dto/create-comment.dto';
import { UpdateCommentDto } from '../../../core/comment/dto/update-comment.dto';
import { CreatePageDto } from '../../../core/page/dto/create-page.dto';
import { MovePageDto } from '../../../core/page/dto/move-page.dto';
import { UpdatePageDto } from '../../../core/page/dto/update-page.dto';
import { PageAccessService } from '../../../core/page/page-access/page-access.service';
import { PageService } from '../../../core/page/services/page.service';
import { SearchDTO } from '../../../core/search/dto/search.dto';
import { SearchService } from '../../../core/search/search.service';
import { CreateSpaceDto } from '../../../core/space/dto/create-space.dto';
import { UpdateSpaceDto } from '../../../core/space/dto/update-space.dto';
import { SpaceMemberService } from '../../../core/space/services/space-member.service';
import { SpaceService } from '../../../core/space/services/space.service';
import { WorkspaceService } from '../../../core/workspace/services/workspace.service';
import {
  AUDIT_SERVICE,
  IAuditService,
} from '../../../integrations/audit/audit.service';
import { DomainService } from '../../../integrations/environment/domain.service';
import { McpAuthContext } from '../../open-mcp.interfaces';
import {
  McpToolName,
  OPEN_MCP_TOOL_DEFINITION_MAP,
} from '../tools/open-mcp-tools.schemas';
import {
  isBaseMcpToolName,
  OpenMcpBaseToolsService,
  renderProsemirrorToMarkdownWithBaseEmbeds,
} from './open-mcp-base-tools.service';

// eslint-disable-next-line @typescript-eslint/no-require-imports
const tsquery = require('pg-tsquery')();

@Injectable()
export class OpenMcpToolsService {
  private readonly logger = new Logger(OpenMcpToolsService.name);

  constructor(
    @InjectKysely() private readonly db: KyselyDB,
    private readonly pageService: PageService,
    private readonly pageRepo: PageRepo,
    private readonly pagePermissionRepo: PagePermissionRepo,
    private readonly pageAccessService: PageAccessService,
    private readonly spaceService: SpaceService,
    private readonly spaceMemberService: SpaceMemberService,
    private readonly spaceRepo: SpaceRepo,
    private readonly spaceMemberRepo: SpaceMemberRepo,
    private readonly commentService: CommentService,
    private readonly commentRepo: CommentRepo,
    private readonly searchService: SearchService,
    private readonly workspaceService: WorkspaceService,
    private readonly spaceAbility: SpaceAbilityFactory,
    private readonly workspaceAbility: WorkspaceAbilityFactory,
    private readonly domainService: DomainService,
    @Inject(AUDIT_SERVICE) private readonly auditService: IAuditService,
    @Optional() private readonly baseToolsService?: OpenMcpBaseToolsService,
  ) {}

  async executeTool(
    toolName: McpToolName,
    args: Record<string, any>,
    authContext: McpAuthContext,
  ): Promise<CallToolResult> {
    const def = OPEN_MCP_TOOL_DEFINITION_MAP.get(toolName);
    if (!def) {
      return this.errorResult(`Unknown tool '${toolName}'.`);
    }

    if (
      def.requiredScope === 'write' &&
      !authContext.scopes.includes('write')
    ) {
      return {
        isError: true,
        content: [
          {
            type: 'text',
            text: `Error (insufficient_scope): Tool '${toolName}' requires the 'write' scope, but this connection is authorized in read-only mode.`,
          },
        ],
      };
    }

    if (
      def.requiredScope === 'read' &&
      !authContext.scopes.includes('read') &&
      !authContext.scopes.includes('write')
    ) {
      return {
        isError: true,
        content: [
          {
            type: 'text',
            text: `Error (insufficient_scope): Tool '${toolName}' requires the 'read' scope.`,
          },
        ],
      };
    }

    try {
      const text = await this.dispatchTool(toolName, args ?? {}, authContext);
      return {
        content: [{ type: 'text', text }],
      };
    } catch (err) {
      if (err instanceof HttpException) {
        return this.errorResult(this.extractHttpExceptionMessage(err));
      }
      const message =
        err instanceof Error ? err.message : 'Unexpected tool execution error';
      this.logger.error(`Unexpected error in MCP tool ${toolName}: ${message}`);
      return this.errorResult(message);
    }
  }

  private async dispatchTool(
    toolName: McpToolName,
    args: Record<string, any>,
    authContext: McpAuthContext,
  ): Promise<string> {
    if (isBaseMcpToolName(toolName)) {
      if (!this.baseToolsService) {
        throw new BadRequestException('Open Base module is not available');
      }
      return this.baseToolsService.executeBaseTool(toolName, args, authContext);
    }

    switch (toolName) {
      case 'search_pages':
        return this.searchPages(args, authContext);
      case 'get_page':
        return this.getPage(args, authContext);
      case 'create_page':
        return this.createPage(args, authContext);
      case 'update_page':
        return this.updatePage(args, authContext);
      case 'list_pages':
        return this.listPages(args, authContext);
      case 'list_child_pages':
        return this.listChildPages(args, authContext);
      case 'duplicate_page':
        return this.duplicatePage(args, authContext);
      case 'copy_page_to_space':
        return this.copyPageToSpace(args, authContext);
      case 'move_page':
        return this.movePage(args, authContext);
      case 'move_page_to_space':
        return this.movePageToSpace(args, authContext);
      case 'get_space':
        return this.getSpace(args, authContext);
      case 'list_spaces':
        return this.listSpaces(args, authContext);
      case 'create_space':
        return this.createSpace(args, authContext);
      case 'update_space':
        return this.updateSpace(args, authContext);
      case 'get_comments':
        return this.getComments(args, authContext);
      case 'create_comment':
        return this.createComment(args, authContext);
      case 'update_comment':
        return this.updateComment(args, authContext);
      case 'search_attachments':
        return this.searchAttachments(args, authContext);
      case 'list_workspace_members':
        return this.listWorkspaceMembers(args, authContext);
      case 'get_current_user':
        return this.getCurrentUser(authContext);
    }
  }

  private async searchPages(
    args: Record<string, any>,
    authContext: McpAuthContext,
  ): Promise<string> {
    const { user, workspace } = authContext;
    const query = String(args.query).trim();
    const spaceId = args.spaceId as string | undefined;
    const titleOnly = args.titleOnly as boolean | undefined;
    const limit = (args.limit as number | undefined) ?? 20;

    let scopedSpaceSlug: string | undefined;
    let scopedSpaceName: string | undefined;
    if (spaceId) {
      const space = await this.getActiveSpace(spaceId, workspace.id);
      const ability = await this.spaceAbility.createForUser(user, space.id);
      if (ability.cannot(SpaceCaslAction.Read, SpaceCaslSubject.Page)) {
        throw new ForbiddenException();
      }
      scopedSpaceSlug = space.slug;
      scopedSpaceName = space.name ?? undefined;
    }

    const { items } = await this.searchService.searchPage(
      { query, spaceId, titleOnly, limit } as SearchDTO,
      { userId: user.id, workspaceId: workspace.id },
    );

    if (!items || items.length === 0) {
      return `No pages found matching "${query}".`;
    }

    const idsMissingIsBase = (items as any[])
      .filter(
        (it) => typeof it.isBase !== 'boolean' && typeof it.id === 'string',
      )
      .map((it) => it.id as string);

    const isBaseByPageId = new Map<string, boolean>();
    if (idsMissingIsBase.length > 0) {
      const baseFlagRows = await this.db
        .selectFrom('pages')
        .select(['id', 'isBase'])
        .where('id', 'in', idsMissingIsBase)
        .execute();
      for (const row of baseFlagRows as Array<{
        id: string;
        isBase?: boolean;
      }>) {
        if (row && typeof row.id === 'string') {
          isBaseByPageId.set(row.id, Boolean(row.isBase));
        }
      }
    }

    const baseUrl = this.getBaseUrl(authContext);
    const lines: string[] = [
      `# Search Results for "${query}" (${items.length} found)`,
      '',
    ];

    for (const item of items as any[]) {
      const spaceSlug = item.space?.slug ?? scopedSpaceSlug;
      const spaceName = item.space?.name ?? scopedSpaceName ?? 'Unknown';
      const resolvedSpaceId = item.space?.id ?? spaceId ?? 'unknown';
      const pageUrl = this.buildPageUrl(baseUrl, item, spaceSlug);
      const snippet = this.formatSearchHighlight(item.highlight);
      const isBase =
        typeof item.isBase === 'boolean'
          ? item.isBase
          : Boolean(isBaseByPageId.get(item.id));

      lines.push(`### ${item.title || 'Untitled'}`);
      lines.push(`- **Page ID**: \`${item.id}\` (Slug ID: \`${item.slugId}\`)`);
      if (isBase) {
        lines.push('- **Type**: Base');
        lines.push('- **Is Base**: true');
      }
      lines.push(`- **Space**: ${spaceName} (\`${resolvedSpaceId}\`)`);
      lines.push(`- **URL**: ${pageUrl}`);
      lines.push(`- **Updated**: ${this.toIsoString(item.updatedAt)}`);
      if (snippet) {
        lines.push(`- **Snippet**: ${snippet}`);
      }
      lines.push('');
    }

    return lines.join('\n').trimEnd();
  }

  private async getPage(
    args: Record<string, any>,
    authContext: McpAuthContext,
  ): Promise<string> {
    const { user, workspace } = authContext;
    const page = await this.pageRepo.findById(String(args.pageId).trim(), {
      includeSpace: true,
      includeContent: true,
      includeCreator: true,
      includeLastUpdatedBy: true,
    });

    if (!page || page.deletedAt || page.workspaceId !== workspace.id) {
      throw new NotFoundException('Page not found');
    }

    const { canEdit } =
      await this.pageAccessService.validateCanViewWithPermissions(page, user);

    const baseUrl = this.getBaseUrl(authContext);
    const spaceObj = (page as any).space;
    const pageUrl = this.buildPageUrl(baseUrl, page, spaceObj?.slug);

    if ((page as any).isBase) {
      const overview =
        (await this.baseToolsService?.renderBasePageOverview(
          page.id,
          authContext,
        )) ??
        '_Base page (use get_base and query_base_rows to inspect schema and rows)._';

      return [
        `# ${page.title || 'Untitled'}`,
        '',
        `- **Page ID**: \`${page.id}\``,
        `- **Slug ID**: \`${page.slugId}\``,
        '- **Type**: Base',
        '- **Is Base**: true',
        `- **Space**: ${spaceObj?.name || 'Unknown'} (\`${page.spaceId}\`)`,
        `- **Parent Page ID**: \`${page.parentPageId ?? 'none'}\``,
        `- **URL**: ${pageUrl}`,
        `- **Can Edit**: ${canEdit}`,
        `- **Updated At**: ${this.toIsoString(page.updatedAt)}`,
        '',
        '---',
        '',
        overview,
      ]
        .join('\n')
        .trimEnd();
    }

    const { markdown: markdownBody, embeddedBaseIds } =
      renderProsemirrorToMarkdownWithBaseEmbeds(page.content);
    const rowContext =
      page.parentPageId && this.baseToolsService
        ? await this.baseToolsService.tryRenderLinkedRowContext(
            page.id,
            authContext,
          )
        : null;

    const lines: string[] = [
      `# ${page.title || 'Untitled'}`,
      '',
      `- **Page ID**: \`${page.id}\``,
      `- **Slug ID**: \`${page.slugId}\``,
      `- **Space**: ${spaceObj?.name || 'Unknown'} (\`${page.spaceId}\`)`,
      `- **Parent Page ID**: \`${page.parentPageId ?? 'none'}\``,
    ];

    if (rowContext) {
      lines.push(rowContext.parentBaseLine);
      lines.push(rowContext.baseRowIdLine);
    }
    if (embeddedBaseIds.length > 0) {
      lines.push(
        `- **Embedded Base IDs**: ${embeddedBaseIds.map((id) => `\`${id}\``).join(', ')}`,
      );
    }

    lines.push(`- **URL**: ${pageUrl}`);
    lines.push(`- **Can Edit**: ${canEdit}`);
    lines.push(`- **Updated At**: ${this.toIsoString(page.updatedAt)}`);

    if (rowContext) {
      lines.push('');
      lines.push(rowContext.rowPropertiesMarkdown);
    }

    lines.push('');
    lines.push('---');
    lines.push('');
    lines.push(markdownBody);

    return lines.join('\n').trimEnd();
  }

  private async createPage(
    args: Record<string, any>,
    authContext: McpAuthContext,
  ): Promise<string> {
    const { user, workspace } = authContext;
    const space = await this.getActiveSpace(String(args.spaceId), workspace.id);
    const parentPageIdArg = args.parentPageId as string | undefined;

    let resolvedParentId: string | undefined;
    if (parentPageIdArg) {
      const parentPage = await this.pageRepo.findById(parentPageIdArg.trim());
      if (
        !parentPage ||
        parentPage.deletedAt ||
        parentPage.spaceId !== space.id
      ) {
        throw new NotFoundException('Parent page not found');
      }
      await this.pageAccessService.validateCanEdit(parentPage, user);
      resolvedParentId = parentPage.id;
    } else {
      const ability = await this.spaceAbility.createForUser(user, space.id);
      if (ability.cannot(SpaceCaslAction.Create, SpaceCaslSubject.Page)) {
        throw new ForbiddenException();
      }
    }

    const title = (args.title as string | undefined) ?? 'Untitled';
    const content = args.content as string | undefined;
    const icon = args.icon as string | undefined;

    const page = await this.pageService.create(user.id, workspace.id, {
      spaceId: space.id,
      title,
      content,
      format: content !== undefined ? 'markdown' : undefined,
      parentPageId: resolvedParentId,
      icon,
    } as CreatePageDto);

    this.auditService.log({
      event: AuditEvent.PAGE_CREATED,
      resourceType: AuditResource.PAGE,
      resourceId: page.id,
      spaceId: space.id,
      changes: {
        after: {
          title: page.title || 'Untitled',
          spaceId: space.id,
        },
      },
    });

    const baseUrl = this.getBaseUrl(authContext);
    const pageUrl = this.buildPageUrl(baseUrl, page, space.slug);

    return [
      '# Page Created',
      '',
      `- **Page ID**: \`${page.id}\``,
      `- **Slug ID**: \`${page.slugId}\``,
      `- **Title**: ${page.title || 'Untitled'}`,
      `- **Space ID**: \`${space.id}\``,
      `- **Parent Page ID**: \`${page.parentPageId ?? 'none'}\``,
      `- **URL**: ${pageUrl}`,
    ].join('\n');
  }

  private async updatePage(
    args: Record<string, any>,
    authContext: McpAuthContext,
  ): Promise<string> {
    const { user, workspace } = authContext;
    const title = args.title as string | undefined;
    const content = args.content as string | undefined;
    const icon = args.icon as string | undefined;
    const operation =
      (args.operation as 'replace' | 'append' | 'prepend' | undefined) ??
      'replace';

    if (title === undefined && content === undefined && icon === undefined) {
      throw new BadRequestException(
        'At least one of title, content, or icon must be provided',
      );
    }

    const page = await this.getActiveWorkspacePage(
      String(args.pageId).trim(),
      workspace.id,
    );
    if ((page as any).isBase && content !== undefined) {
      throw new BadRequestException(
        'Cannot update Markdown content on a Base page; use create_base_row, update_base_row, or update_base_property to modify Base data, or omit content to update only title/icon.',
      );
    }
    await this.pageAccessService.validateCanEdit(page, user);

    const updated = await this.pageService.update(
      page,
      {
        pageId: page.id,
        ...(title !== undefined ? { title } : {}),
        ...(icon !== undefined ? { icon } : {}),
        ...(content !== undefined
          ? { content, operation, format: 'markdown' }
          : {}),
      } as UpdatePageDto,
      user,
    );

    const baseUrl = this.getBaseUrl(authContext);
    const spaceSlug = (updated as any)?.space?.slug;
    const pageUrl = this.buildPageUrl(baseUrl, updated, spaceSlug);

    return [
      '# Page Updated',
      '',
      `- **Page ID**: \`${updated.id}\``,
      `- **Slug ID**: \`${updated.slugId}\``,
      `- **Title**: ${updated.title || 'Untitled'}`,
      `- **Space ID**: \`${updated.spaceId}\``,
      `- **Operation**: \`${operation}\``,
      `- **Updated At**: ${this.toIsoString(updated.updatedAt)}`,
      `- **URL**: ${pageUrl}`,
    ].join('\n');
  }

  private async listPages(
    args: Record<string, any>,
    authContext: McpAuthContext,
  ): Promise<string> {
    const { user, workspace } = authContext;
    const space = await this.getActiveSpace(String(args.spaceId), workspace.id);
    const ability = await this.spaceAbility.createForUser(user, space.id);
    if (ability.cannot(SpaceCaslAction.Read, SpaceCaslSubject.Page)) {
      throw new ForbiddenException();
    }

    const limit = (args.limit as number | undefined) ?? 20;
    const cursor = args.cursor as string | undefined;

    const result = await this.pageService.getRecentSpacePages(
      space.id,
      user.id,
      { limit, cursor } as PaginationOptions,
    );

    const baseUrl = this.getBaseUrl(authContext);
    const lines: string[] = [
      `# Pages in "${space.name || space.slug}" (\`${space.id}\`)`,
      '',
    ];

    if (result.items.length === 0) {
      lines.push('No pages found in this space.');
    } else {
      for (const item of result.items) {
        const pageUrl = this.buildPageUrl(baseUrl, item, space.slug);
        lines.push(`### ${item.title || 'Untitled'}`);
        lines.push(`- **Page ID**: \`${item.id}\``);
        lines.push(`- **Slug ID**: \`${item.slugId}\``);
        if ((item as any).isBase) {
          lines.push('- **Type**: Base');
          lines.push('- **Is Base**: true');
        }
        lines.push(`- **Parent Page ID**: \`${item.parentPageId ?? 'none'}\``);
        lines.push(`- **Updated At**: ${this.toIsoString(item.updatedAt)}`);
        lines.push(`- **URL**: ${pageUrl}`);
        lines.push('');
      }
    }

    this.appendPaginationFooter(lines, result.meta);
    return lines.join('\n').trimEnd();
  }

  private async listChildPages(
    args: Record<string, any>,
    authContext: McpAuthContext,
  ): Promise<string> {
    const { user, workspace } = authContext;
    const parentPage = await this.pageRepo.findById(
      String(args.parentPageId).trim(),
    );
    if (
      !parentPage ||
      parentPage.deletedAt ||
      parentPage.workspaceId !== workspace.id
    ) {
      throw new NotFoundException('Parent page not found');
    }

    await this.pageAccessService.validateCanView(parentPage, user);
    const ability = await this.spaceAbility.createForUser(
      user,
      parentPage.spaceId,
    );
    const spaceCanEdit = ability.can(
      SpaceCaslAction.Edit,
      SpaceCaslSubject.Page,
    );

    const limit = (args.limit as number | undefined) ?? 50;
    const cursor = args.cursor as string | undefined;

    const result = await this.pageService.getSidebarPages(
      parentPage.spaceId,
      { limit, cursor } as PaginationOptions,
      parentPage.id,
      user.id,
      spaceCanEdit,
    );

    const lines: string[] = [
      `# Child Pages of "${parentPage.title || 'Untitled'}" (\`${parentPage.id}\`)`,
      '',
    ];

    if (result.items.length === 0) {
      lines.push('No child pages found.');
    } else {
      result.items.forEach((child, idx) => {
        lines.push(`${idx + 1}. **${child.title || 'Untitled'}**`);
        lines.push(`   - **Page ID**: \`${child.id}\``);
        lines.push(`   - **Slug ID**: \`${child.slugId}\``);
        if ((child as any).isBase) {
          lines.push('   - **Type**: Base');
          lines.push('   - **Is Base**: true');
        }
        lines.push(`   - **Has Children**: ${Boolean(child.hasChildren)}`);
        lines.push(`   - **Updated At**: ${this.toIsoString(child.updatedAt)}`);
      });
      lines.push('');
    }

    this.appendPaginationFooter(lines, result.meta);
    return lines.join('\n').trimEnd();
  }

  private async duplicatePage(
    args: Record<string, any>,
    authContext: McpAuthContext,
  ): Promise<string> {
    const { user, workspace } = authContext;
    const page = await this.getActiveWorkspacePage(
      String(args.pageId).trim(),
      workspace.id,
    );
    if ((page as any).isBase) {
      throw new BadRequestException(
        'Duplicating a Base page directly is not supported; use create_base to create a new Base.',
      );
    }

    await this.pageAccessService.validateCanView(page, user);
    const ability = await this.spaceAbility.createForUser(user, page.spaceId);
    if (ability.cannot(SpaceCaslAction.Edit, SpaceCaslSubject.Page)) {
      throw new ForbiddenException();
    }

    const result = await this.pageService.duplicatePage(page, undefined, user);
    const subpagesCount = result.childPageIds?.length ?? 0;

    this.auditService.log({
      event: AuditEvent.PAGE_DUPLICATED,
      resourceType: AuditResource.PAGE,
      resourceId: result.id,
      spaceId: page.spaceId,
      metadata: {
        sourcePageId: page.id,
        title: page.title || 'Untitled',
        ...(subpagesCount > 0 ? { childPageIds: result.childPageIds } : {}),
      },
    });

    const baseUrl = this.getBaseUrl(authContext);
    const spaceSlug = (result as any)?.space?.slug;
    const pageUrl = this.buildPageUrl(baseUrl, result, spaceSlug);

    return [
      '# Page Duplicated',
      '',
      `- **New Page ID**: \`${result.id}\``,
      `- **Slug ID**: \`${result.slugId}\``,
      `- **Title**: ${result.title || 'Untitled'}`,
      `- **Space ID**: \`${result.spaceId ?? page.spaceId}\``,
      `- **Copied Subpages Count**: ${subpagesCount}`,
      `- **URL**: ${pageUrl}`,
    ].join('\n');
  }

  private async copyPageToSpace(
    args: Record<string, any>,
    authContext: McpAuthContext,
  ): Promise<string> {
    const { user, workspace } = authContext;
    const page = await this.getActiveWorkspacePage(
      String(args.pageId).trim(),
      workspace.id,
    );
    const targetSpace = await this.getActiveSpace(
      String(args.targetSpaceId),
      workspace.id,
    );
    if ((page as any).isBase) {
      throw new BadRequestException(
        'Duplicating a Base page directly is not supported; use create_base to create a new Base.',
      );
    }

    await this.pageAccessService.validateCanView(page, user);
    const [sourceAbility, targetAbility] = await Promise.all([
      this.spaceAbility.createForUser(user, page.spaceId),
      this.spaceAbility.createForUser(user, targetSpace.id),
    ]);
    if (
      sourceAbility.cannot(SpaceCaslAction.Edit, SpaceCaslSubject.Page) ||
      targetAbility.cannot(SpaceCaslAction.Edit, SpaceCaslSubject.Page)
    ) {
      throw new ForbiddenException();
    }

    const result = await this.pageService.duplicatePage(
      page,
      targetSpace.id,
      user,
    );
    const subpagesCount = result.childPageIds?.length ?? 0;

    this.auditService.log({
      event: AuditEvent.PAGE_DUPLICATED,
      resourceType: AuditResource.PAGE,
      resourceId: result.id,
      spaceId: targetSpace.id,
      metadata: {
        sourcePageId: page.id,
        title: page.title || 'Untitled',
        sourceSpaceId: page.spaceId,
        targetSpaceId: targetSpace.id,
        ...(subpagesCount > 0 ? { childPageIds: result.childPageIds } : {}),
      },
    });

    const baseUrl = this.getBaseUrl(authContext);
    const spaceSlug = (result as any)?.space?.slug ?? targetSpace.slug;
    const pageUrl = this.buildPageUrl(baseUrl, result, spaceSlug);

    return [
      '# Page Copied to Space',
      '',
      `- **New Page ID**: \`${result.id}\``,
      `- **Slug ID**: \`${result.slugId}\``,
      `- **Title**: ${result.title || 'Untitled'}`,
      `- **Source Space ID**: \`${page.spaceId}\``,
      `- **Target Space ID**: \`${targetSpace.id}\``,
      `- **Copied Subpages Count**: ${subpagesCount}`,
      `- **URL**: ${pageUrl}`,
    ].join('\n');
  }

  private async movePage(
    args: Record<string, any>,
    authContext: McpAuthContext,
  ): Promise<string> {
    const { user, workspace } = authContext;
    const movedPage = await this.getActiveWorkspacePage(
      String(args.pageId).trim(),
      workspace.id,
    );

    const ability = await this.spaceAbility.createForUser(
      user,
      movedPage.spaceId,
    );
    if (ability.cannot(SpaceCaslAction.Edit, SpaceCaslSubject.Page)) {
      throw new ForbiddenException();
    }
    await this.pageAccessService.validateCanEdit(movedPage, user);

    let effectiveParentId: string | null;
    if (args.parentPageId === undefined) {
      effectiveParentId = movedPage.parentPageId ?? null;
    } else if (args.parentPageId === null) {
      effectiveParentId = null;
    } else {
      const targetParent = await this.pageRepo.findById(
        String(args.parentPageId).trim(),
      );
      if (
        !targetParent ||
        targetParent.deletedAt ||
        targetParent.spaceId !== movedPage.spaceId
      ) {
        throw new NotFoundException('Target parent page not found');
      }
      if (targetParent.id === movedPage.id) {
        throw new BadRequestException('A page cannot be its own parent');
      }
      await this.pageAccessService.validateCanEdit(targetParent, user);
      effectiveParentId = targetParent.id;
    }

    const positionArg = args.position as string | undefined;
    const afterPageId = args.afterPageId as string | undefined;
    let computedPosition: string;

    if (afterPageId) {
      const afterSibling = await this.pageRepo.findById(afterPageId.trim());
      if (
        !afterSibling ||
        afterSibling.deletedAt ||
        afterSibling.spaceId !== movedPage.spaceId ||
        (afterSibling.parentPageId ?? null) !== effectiveParentId
      ) {
        throw new BadRequestException(
          'afterPageId must belong to the same space and target parent page',
        );
      }
      if (afterSibling.id === movedPage.id) {
        throw new BadRequestException(
          'afterPageId cannot reference the page being moved',
        );
      }

      let nextQuery = this.db
        .selectFrom('pages')
        .select(['position'])
        .where('spaceId', '=', movedPage.spaceId)
        .where('deletedAt', 'is', null)
        .where('id', '!=', movedPage.id)
        .where(
          sql<boolean>`position collate "C" > ${afterSibling.position} collate "C"`,
        );
      nextQuery = effectiveParentId
        ? nextQuery.where('parentPageId', '=', effectiveParentId)
        : nextQuery.where('parentPageId', 'is', null);

      const nextSibling = await nextQuery
        .orderBy('position', (ob) => ob.collate('C').asc())
        .limit(1)
        .executeTakeFirst();

      computedPosition = generateJitteredKeyBetween(
        afterSibling.position,
        nextSibling?.position ?? null,
      );
    } else if (!positionArg || positionArg === 'last') {
      computedPosition = await this.pageService.nextPagePosition(
        movedPage.spaceId,
        effectiveParentId ?? undefined,
      );
    } else if (positionArg === 'first') {
      let firstQuery = this.db
        .selectFrom('pages')
        .select(['position'])
        .where('spaceId', '=', movedPage.spaceId)
        .where('deletedAt', 'is', null)
        .where('id', '!=', movedPage.id);
      firstQuery = effectiveParentId
        ? firstQuery.where('parentPageId', '=', effectiveParentId)
        : firstQuery.where('parentPageId', 'is', null);

      const firstSibling = await firstQuery
        .orderBy('position', (ob) => ob.collate('C').asc())
        .limit(1)
        .executeTakeFirst();

      computedPosition = generateJitteredKeyBetween(
        null,
        firstSibling?.position ?? null,
      );
    } else {
      computedPosition = positionArg;
    }

    await this.pageService.movePage(
      {
        pageId: movedPage.id,
        position: computedPosition,
        parentPageId: effectiveParentId,
      } as MovePageDto,
      movedPage,
    );

    return [
      '# Page Moved',
      '',
      `- **Page ID**: \`${movedPage.id}\``,
      `- **Title**: ${movedPage.title || 'Untitled'}`,
      `- **Space ID**: \`${movedPage.spaceId}\``,
      `- **New Parent Page ID**: \`${effectiveParentId ?? 'none'}\``,
      `- **Position**: \`${computedPosition}\``,
    ].join('\n');
  }

  private async movePageToSpace(
    args: Record<string, any>,
    authContext: McpAuthContext,
  ): Promise<string> {
    const { user, workspace } = authContext;
    const movedPage = await this.getActiveWorkspacePage(
      String(args.pageId).trim(),
      workspace.id,
    );
    const targetSpace = await this.getActiveSpace(
      String(args.targetSpaceId),
      workspace.id,
    );

    if (movedPage.spaceId === targetSpace.id) {
      throw new BadRequestException('Page is already in this space');
    }

    const [sourceAbility, targetAbility] = await Promise.all([
      this.spaceAbility.createForUser(user, movedPage.spaceId),
      this.spaceAbility.createForUser(user, targetSpace.id),
    ]);
    if (
      sourceAbility.cannot(SpaceCaslAction.Edit, SpaceCaslSubject.Page) ||
      targetAbility.cannot(SpaceCaslAction.Edit, SpaceCaslSubject.Page)
    ) {
      throw new ForbiddenException();
    }

    await this.pageAccessService.validateCanEdit(movedPage, user);

    const { childPageIds } = await this.pageService.movePageToSpace(
      movedPage,
      targetSpace.id,
      user.id,
    );
    const movedSubpagesCount = childPageIds?.length ?? 0;

    this.auditService.log({
      event: AuditEvent.PAGE_MOVED_TO_SPACE,
      resourceType: AuditResource.PAGE,
      resourceId: movedPage.id,
      spaceId: movedPage.spaceId,
      changes: {
        before: { spaceId: movedPage.spaceId },
        after: { spaceId: targetSpace.id },
      },
      metadata: {
        title: movedPage.title || 'Untitled',
        ...(movedSubpagesCount > 0 ? { childPageIds } : {}),
      },
    });

    return [
      '# Page Moved to Space',
      '',
      `- **Page ID**: \`${movedPage.id}\``,
      `- **Title**: ${movedPage.title || 'Untitled'}`,
      `- **From Space ID**: \`${movedPage.spaceId}\``,
      `- **To Space ID**: \`${targetSpace.id}\``,
      `- **Moved Subpages Count**: ${movedSubpagesCount}`,
    ].join('\n');
  }

  private async getSpace(
    args: Record<string, any>,
    authContext: McpAuthContext,
  ): Promise<string> {
    const { user, workspace } = authContext;
    const space = await this.getActiveSpace(
      String(args.spaceId).trim(),
      workspace.id,
    );

    const ability = await this.spaceAbility.createForUser(user, space.id);
    if (ability.cannot(SpaceCaslAction.Read, SpaceCaslSubject.Settings)) {
      throw new ForbiddenException();
    }

    const userRoles = await this.spaceMemberRepo.getUserSpaceRoles(
      user.id,
      space.id,
    );
    const highestRole = findHighestUserSpaceRole(userRoles) ?? 'none';
    const baseUrl = this.getBaseUrl(authContext);

    return [
      `# ${space.name || space.slug}`,
      '',
      `- **Space ID**: \`${space.id}\``,
      `- **Slug**: \`${space.slug}\``,
      `- **Description**: ${space.description || 'None'}`,
      `- **Visibility**: ${space.visibility ?? 'private'}`,
      `- **Member Count**: ${(space as any).memberCount ?? 'unknown'}`,
      `- **Your Role**: \`${highestRole}\``,
      `- **URL**: ${baseUrl}/s/${space.slug}`,
    ].join('\n');
  }

  private async listSpaces(
    args: Record<string, any>,
    authContext: McpAuthContext,
  ): Promise<string> {
    const { user } = authContext;
    const query = args.query as string | undefined;
    const limit = (args.limit as number | undefined) ?? 50;
    const cursor = args.cursor as string | undefined;

    const result = await this.spaceMemberService.getUserSpaces(user.id, {
      query,
      limit,
      cursor,
    } as PaginationOptions);

    const activeSpaces = result.items.filter((space) => !space.deletedAt);
    const spaceIds = activeSpaces.map((space) => space.id);
    const roleRows =
      spaceIds.length > 0
        ? await this.spaceMemberRepo.getUserRolesForSpaces(user.id, spaceIds)
        : [];

    const rolesBySpaceId = new Map<
      string,
      Array<{ userId: string; role: string }>
    >();
    for (const row of roleRows) {
      const existing = rolesBySpaceId.get(row.spaceId) ?? [];
      existing.push({ userId: user.id, role: row.role });
      rolesBySpaceId.set(row.spaceId, existing);
    }

    const baseUrl = this.getBaseUrl(authContext);
    const lines: string[] = ['# Accessible Spaces', ''];

    if (activeSpaces.length === 0) {
      lines.push('No accessible spaces found.');
    } else {
      for (const space of activeSpaces) {
        const role =
          findHighestUserSpaceRole(rolesBySpaceId.get(space.id) as any) ??
          'member';
        lines.push(`### ${space.name || space.slug}`);
        lines.push(`- **Space ID**: \`${space.id}\``);
        lines.push(`- **Slug**: \`${space.slug}\``);
        lines.push(`- **Description**: ${space.description || 'None'}`);
        lines.push(`- **Role**: \`${role}\``);
        lines.push(
          `- **Member Count**: ${(space as any).memberCount ?? 'unknown'}`,
        );
        lines.push(`- **URL**: ${baseUrl}/s/${space.slug}`);
        lines.push('');
      }
    }

    this.appendPaginationFooter(lines, result.meta);
    return lines.join('\n').trimEnd();
  }

  private async createSpace(
    args: Record<string, any>,
    authContext: McpAuthContext,
  ): Promise<string> {
    const { user, workspace } = authContext;
    const ability = this.workspaceAbility.createForUser(user, workspace);
    if (
      ability.cannot(WorkspaceCaslAction.Manage, WorkspaceCaslSubject.Space)
    ) {
      throw new ForbiddenException();
    }

    const name = String(args.name).trim();
    const description = args.description as string | undefined;
    let resolvedSlug = (args.slug as string | undefined)?.trim();

    if (!resolvedSlug) {
      let candidate = this.slugifyText(name)
        .replace(/^[^a-z0-9]+/, '')
        .substring(0, 90);
      if (
        candidate.length < 2 ||
        !/^[a-zA-Z0-9][a-zA-Z0-9_-]*$/.test(candidate)
      ) {
        candidate = `space-${generateRandomSuffixNumbers(4)}`;
      }
      if (await this.spaceRepo.slugExists(candidate, workspace.id)) {
        candidate = `${candidate}-${generateRandomSuffixNumbers(4)}`;
      }
      resolvedSlug = candidate;
    }

    const space = await this.spaceService.createSpace(user, workspace.id, {
      name,
      slug: resolvedSlug,
      description,
    } as CreateSpaceDto);

    const baseUrl = this.getBaseUrl(authContext);
    return [
      '# Space Created',
      '',
      `- **Space ID**: \`${space.id}\``,
      `- **Name**: ${space.name}`,
      `- **Slug**: \`${space.slug}\``,
      `- **Description**: ${space.description || 'None'}`,
      `- **URL**: ${baseUrl}/s/${space.slug}`,
    ].join('\n');
  }

  private async updateSpace(
    args: Record<string, any>,
    authContext: McpAuthContext,
  ): Promise<string> {
    const { user, workspace } = authContext;
    const name = args.name as string | undefined;
    const description = args.description as string | undefined;
    const slug = args.slug as string | undefined;

    if (name === undefined && description === undefined && slug === undefined) {
      throw new BadRequestException(
        'At least one of name, description, or slug must be provided',
      );
    }

    const space = await this.getActiveSpace(String(args.spaceId), workspace.id);
    const ability = await this.spaceAbility.createForUser(user, space.id);
    if (ability.cannot(SpaceCaslAction.Manage, SpaceCaslSubject.Settings)) {
      throw new ForbiddenException();
    }

    const updated = await this.spaceService.updateSpace(
      {
        spaceId: space.id,
        ...(name !== undefined ? { name } : {}),
        ...(description !== undefined ? { description } : {}),
        ...(slug !== undefined ? { slug } : {}),
      } as UpdateSpaceDto,
      workspace.id,
    );

    return [
      '# Space Updated',
      '',
      `- **Space ID**: \`${updated.id}\``,
      `- **Name**: ${updated.name}`,
      `- **Slug**: \`${updated.slug}\``,
      `- **Description**: ${updated.description || 'None'}`,
      `- **Updated At**: ${this.toIsoString(updated.updatedAt)}`,
    ].join('\n');
  }

  private async getComments(
    args: Record<string, any>,
    authContext: McpAuthContext,
  ): Promise<string> {
    const { user, workspace } = authContext;
    const page = await this.getActiveWorkspacePage(
      String(args.pageId).trim(),
      workspace.id,
    );
    await this.pageAccessService.validateCanView(page, user);

    const limit = (args.limit as number | undefined) ?? 50;
    const cursor = args.cursor as string | undefined;

    const result = await this.commentService.findByPageId(page.id, {
      limit,
      cursor,
    } as PaginationOptions);

    const activeComments = result.items.filter((c) => !c.deletedAt);
    const lines: string[] = [
      `# Comments on "${page.title || 'Untitled'}" (\`${page.id}\`)`,
      '',
    ];

    if (activeComments.length === 0) {
      lines.push('No comments found on this page.');
    } else {
      for (const comment of activeComments as any[]) {
        const authorName =
          comment.creator?.name || comment.creatorId || 'Unknown';
        const bodyMd = this.renderProsemirrorToMarkdown(comment.content);

        lines.push(`### Comment \`${comment.id}\``);
        lines.push(`- **Comment ID**: \`${comment.id}\``);
        lines.push(`- **Author**: ${authorName}`);
        lines.push(
          `- **Parent Comment ID**: \`${comment.parentCommentId ?? 'none'}\``,
        );
        if (comment.selection) {
          lines.push(`- **Selection**: > ${comment.selection}`);
        }
        lines.push(`- **Resolved**: ${Boolean(comment.resolvedAt)}`);
        lines.push(`- **Created At**: ${this.toIsoString(comment.createdAt)}`);
        lines.push('');
        lines.push(bodyMd);
        lines.push('');
      }
    }

    this.appendPaginationFooter(lines, result.meta);
    return lines.join('\n').trimEnd();
  }

  private async createComment(
    args: Record<string, any>,
    authContext: McpAuthContext,
  ): Promise<string> {
    const { user, workspace } = authContext;
    const page = await this.getActiveWorkspacePage(
      String(args.pageId).trim(),
      workspace.id,
    );
    await this.pageAccessService.validateCanComment(page, user, workspace.id);

    const contentJson = await this.markdownToProsemirrorJsonString(
      String(args.content),
    );
    const comment = await this.commentService.create(
      { page, workspaceId: workspace.id, user },
      {
        pageId: page.id,
        content: contentJson,
        parentCommentId: args.parentCommentId as string | undefined,
        selection: args.selection as string | undefined,
        type: 'page',
      } as CreateCommentDto,
    );

    this.auditService.log({
      event: AuditEvent.COMMENT_CREATED,
      resourceType: AuditResource.COMMENT,
      resourceId: comment.id,
      spaceId: page.spaceId,
      metadata: {
        pageId: page.id,
        parentCommentId: comment.parentCommentId ?? undefined,
      },
    });

    const renderedMd = this.renderProsemirrorToMarkdown(comment.content);
    return [
      '# Comment Created',
      '',
      `- **Comment ID**: \`${comment.id}\``,
      `- **Page ID**: \`${page.id}\``,
      `- **Parent Comment ID**: \`${comment.parentCommentId ?? 'none'}\``,
      `- **Created At**: ${this.toIsoString(comment.createdAt)}`,
      '',
      renderedMd,
    ]
      .join('\n')
      .trimEnd();
  }

  private async updateComment(
    args: Record<string, any>,
    authContext: McpAuthContext,
  ): Promise<string> {
    const { user, workspace } = authContext;
    const commentId = String(args.commentId);
    const comment = await this.commentRepo.findById(commentId, {
      includeCreator: true,
      includeResolvedBy: true,
    });
    if (!comment || comment.deletedAt) {
      throw new NotFoundException('Comment not found');
    }

    const page = await this.getActiveWorkspacePage(
      comment.pageId,
      workspace.id,
    );
    await this.pageAccessService.validateCanComment(page, user, workspace.id);

    const contentJson = await this.markdownToProsemirrorJsonString(
      String(args.content),
    );
    const updated = await this.commentService.update(
      comment,
      {
        commentId,
        content: contentJson,
      } as UpdateCommentDto,
      user,
    );

    this.auditService.log({
      event: AuditEvent.COMMENT_UPDATED,
      resourceType: AuditResource.COMMENT,
      resourceId: updated.id,
      spaceId: page.spaceId,
      metadata: { pageId: page.id },
    });

    const renderedMd = this.renderProsemirrorToMarkdown(updated.content);
    return [
      '# Comment Updated',
      '',
      `- **Comment ID**: \`${updated.id}\``,
      `- **Page ID**: \`${updated.pageId}\``,
      `- **Edited At**: ${this.toIsoString(updated.editedAt ?? updated.updatedAt)}`,
      '',
      renderedMd,
    ]
      .join('\n')
      .trimEnd();
  }

  private async searchAttachments(
    args: Record<string, any>,
    authContext: McpAuthContext,
  ): Promise<string> {
    const { user, workspace } = authContext;
    const query = String(args.query).trim();
    const spaceId = args.spaceId as string | undefined;
    const limit = (args.limit as number | undefined) ?? 20;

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
        return `No attachments found matching "${query}".`;
      }
    }

    const escapedLikeQuery = query.replace(/[\\%_]/g, '\\$&');
    const tsQueryString = String(tsquery(query + '*') ?? '').trim();

    const candidates = await this.db
      .selectFrom('attachments')
      .innerJoin('pages', 'pages.id', 'attachments.pageId')
      .innerJoin('spaces', 'spaces.id', 'attachments.spaceId')
      .select([
        'attachments.id as id',
        'attachments.fileName as fileName',
        'attachments.mimeType as mimeType',
        'attachments.fileSize as fileSize',
        'attachments.pageId as pageId',
        'attachments.spaceId as spaceId',
        'attachments.updatedAt as updatedAt',
        'pages.title as pageTitle',
        'spaces.name as spaceName',
      ])
      .where('attachments.workspaceId', '=', workspace.id)
      .where('attachments.type', '=', AttachmentType.File)
      .where('attachments.deletedAt', 'is', null)
      .where('pages.deletedAt', 'is', null)
      .where('spaces.deletedAt', 'is', null)
      .where('attachments.spaceId', 'in', allowedSpaceIds)
      .where((eb) =>
        tsQueryString.length > 0
          ? eb.or([
              eb(
                sql`f_unaccent(attachments.file_name)`,
                'ilike',
                sql`f_unaccent(${`%${escapedLikeQuery}%`})`,
              ),
              eb(
                sql`attachments.tsv`,
                '@@',
                sql`to_tsquery('english', f_unaccent(${tsQueryString}))`,
              ),
            ])
          : eb(
              sql`f_unaccent(attachments.file_name)`,
              'ilike',
              sql`f_unaccent(${`%${escapedLikeQuery}%`})`,
            ),
      )
      .orderBy('attachments.updatedAt', 'desc')
      .limit(limit * 2)
      .execute();

    if (candidates.length === 0) {
      return `No attachments found matching "${query}".`;
    }

    const uniquePageIds = [
      ...new Set(
        candidates
          .map((row) => row.pageId)
          .filter((id): id is string => Boolean(id)),
      ),
    ];

    const accessibleIds = await this.pagePermissionRepo.filterAccessiblePageIds(
      {
        pageIds: uniquePageIds,
        userId: user.id,
        spaceId,
      },
    );
    const accessibleSet = new Set(accessibleIds);
    const filtered = candidates
      .filter((row) => row.pageId && accessibleSet.has(row.pageId))
      .slice(0, limit);

    if (filtered.length === 0) {
      return `No attachments found matching "${query}".`;
    }

    const baseUrl = this.getBaseUrl(authContext);
    const lines: string[] = [
      `# Attachment Search Results for "${query}" (${filtered.length} found)`,
      '',
    ];

    for (const row of filtered) {
      const downloadUrl = `${baseUrl}/api/files/${row.id}/${encodeURIComponent(row.fileName)}`;
      lines.push(`### ${row.fileName}`);
      lines.push(`- **Attachment ID**: \`${row.id}\``);
      lines.push(
        `- **MIME Type**: ${row.mimeType || 'application/octet-stream'}`,
      );
      lines.push(`- **Size (bytes)**: ${row.fileSize ?? 0}`);
      lines.push(`- **Download URL**: ${downloadUrl}`);
      lines.push(
        `- **Page**: ${row.pageTitle || 'Untitled'} (\`${row.pageId}\`)`,
      );
      lines.push(
        `- **Space**: ${row.spaceName || 'Unknown'} (\`${row.spaceId}\`)`,
      );
      lines.push('');
    }

    return lines.join('\n').trimEnd();
  }

  private async listWorkspaceMembers(
    args: Record<string, any>,
    authContext: McpAuthContext,
  ): Promise<string> {
    const { user, workspace } = authContext;
    const ability = this.workspaceAbility.createForUser(user, workspace);
    if (ability.cannot(WorkspaceCaslAction.Read, WorkspaceCaslSubject.Member)) {
      throw new ForbiddenException();
    }

    const query = args.query as string | undefined;
    const limit = (args.limit as number | undefined) ?? 50;
    const cursor = args.cursor as string | undefined;

    const result = await this.workspaceService.getWorkspaceUsers(workspace.id, {
      query,
      limit,
      cursor,
    } as PaginationOptions);

    const members = result.items.filter((member) => !member.deletedAt);
    const lines: string[] = [
      `# Workspace Members in "${workspace.name || 'Workspace'}"`,
      '',
    ];

    if (members.length === 0) {
      lines.push('No workspace members found.');
    } else {
      for (const member of members) {
        const status = member.deactivatedAt ? 'deactivated' : 'active';
        lines.push(`### ${member.name || member.email}`);
        lines.push(`- **User ID**: \`${member.id}\``);
        lines.push(`- **Email**: ${member.email}`);
        lines.push(`- **Role**: \`${member.role || 'member'}\``);
        lines.push(`- **Status**: ${status}`);
        lines.push('');
      }
    }

    this.appendPaginationFooter(lines, result.meta);
    return lines.join('\n').trimEnd();
  }

  private getCurrentUser(authContext: McpAuthContext): string {
    const { user, workspace, authType, scopes } = authContext;
    const baseUrl = this.getBaseUrl(authContext);

    return [
      '# Current Authenticated User',
      '',
      '## User',
      `- **User ID**: \`${user.id}\``,
      `- **Name**: ${user.name || 'Unknown'}`,
      `- **Email**: ${user.email}`,
      `- **Role**: \`${user.role || 'member'}\``,
      `- **Locale**: ${user.locale || 'en'}`,
      `- **Timezone**: ${user.timezone || 'UTC'}`,
      '',
      '## Workspace',
      `- **Workspace ID**: \`${workspace.id}\``,
      `- **Name**: ${workspace.name || 'Workspace'}`,
      `- **URL**: ${baseUrl}`,
      '',
      '## MCP Connection',
      `- **Auth Type**: \`${authType}\``,
      `- **Scopes**: ${scopes.join(', ')}`,
    ].join('\n');
  }

  private async getActiveSpace(spaceId: string, workspaceId: string) {
    const space = await this.spaceService.getSpaceInfo(spaceId, workspaceId);
    if (!space || space.deletedAt) {
      throw new NotFoundException('Space not found');
    }
    return space;
  }

  private async getActiveWorkspacePage(pageId: string, workspaceId: string) {
    const page = await this.pageRepo.findById(pageId);
    if (!page || page.deletedAt || page.workspaceId !== workspaceId) {
      throw new NotFoundException('Page not found');
    }
    return page;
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

  private renderProsemirrorToMarkdown(content: any): string {
    return renderProsemirrorToMarkdownWithBaseEmbeds(content).markdown;
  }

  private async markdownToProsemirrorJsonString(
    markdown: string,
  ): Promise<string> {
    const html = await markdownToHtml(markdown);
    const pmJson = htmlToJson(html as string);
    return JSON.stringify(pmJson);
  }

  private formatSearchHighlight(highlight?: string | null): string {
    if (!highlight) return '';
    return highlight.replace(/<b>([^<]*)<\/b>/gi, '**$1**').trim();
  }

  private toIsoString(value: Date | string | null | undefined): string {
    if (!value) return 'unknown';
    const date = value instanceof Date ? value : new Date(value);
    return Number.isNaN(date.getTime()) ? String(value) : date.toISOString();
  }

  private appendPaginationFooter(
    lines: string[],
    meta?: { hasNextPage?: boolean; nextCursor?: string | null },
  ): void {
    lines.push('---');
    lines.push(`- **Has Next Page**: ${Boolean(meta?.hasNextPage)}`);
    lines.push(`- **Next Cursor**: \`${meta?.nextCursor ?? 'none'}\``);
  }

  private extractHttpExceptionMessage(err: HttpException): string {
    const response = err.getResponse();
    if (typeof response === 'string') {
      return response;
    }
    if (response && typeof response === 'object') {
      const msg = (response as Record<string, any>).message;
      if (Array.isArray(msg)) {
        return msg.join('; ');
      }
      if (typeof msg === 'string' && msg.length > 0) {
        return msg;
      }
    }
    return err.message || 'Request failed';
  }

  private errorResult(message: string): CallToolResult {
    return {
      isError: true,
      content: [{ type: 'text', text: `Error: ${message}` }],
    };
  }
}
