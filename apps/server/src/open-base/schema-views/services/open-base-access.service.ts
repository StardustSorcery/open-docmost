import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PageRepo } from '@docmost/db/repos/page/page.repo';
import { PagePermissionRepo } from '@docmost/db/repos/page/page-permission.repo';
import { ShareRepo } from '@docmost/db/repos/share/share.repo';
import type { Page, User, Workspace } from '@docmost/db/types/entity.types';
import { PageAccessService } from '../../../core/page/page-access/page-access.service';
import { PublicSpaceService } from '../../../core/public-space/public-space.service';
import { ShareService } from '../../../core/share/share.service';
import type {
  BasePublicAccessInput,
  IOpenBaseAccessService,
  ResolvedBaseAccess,
} from '../../open-base.interfaces';
import { OpenBaseSchemaViewsRepo } from '../repos/open-base-schema-views.repo';

function hasNonEmptyString(val: unknown): val is string {
  return typeof val === 'string' && val.trim().length > 0;
}

function docContainsEmbeddedBase(
  node: unknown,
  targetPageId: string,
  targetSlugId: string,
): boolean {
  if (!node || typeof node !== 'object') {
    return false;
  }

  const record = node as Record<string, any>;
  if (record.type === 'base' && record.attrs) {
    const embeddedId = record.attrs.pageId;
    if (embeddedId === targetPageId || embeddedId === targetSlugId) {
      return true;
    }
  }

  if (Array.isArray(record.content)) {
    for (const child of record.content) {
      if (docContainsEmbeddedBase(child, targetPageId, targetSlugId)) {
        return true;
      }
    }
  }

  return false;
}

@Injectable()
export class OpenBaseAccessService implements IOpenBaseAccessService {
  constructor(
    private readonly repo: OpenBaseSchemaViewsRepo,
    private readonly pageAccessService: PageAccessService,
    private readonly pageRepo: PageRepo,
    private readonly pagePermissionRepo: PagePermissionRepo,
    private readonly shareRepo: ShareRepo,
    private readonly shareService: ShareService,
    private readonly publicSpaceService: PublicSpaceService,
  ) {}

  async resolveBasePageOrThrow(
    pageIdOrSlugId: string,
    workspaceId: string,
  ): Promise<Page> {
    const page = await this.repo.findPageByIdOrSlugId(
      pageIdOrSlugId,
      workspaceId,
    );
    if (
      !page ||
      page.deletedAt ||
      page.workspaceId !== workspaceId ||
      !page.isBase
    ) {
      throw new NotFoundException('Base not found');
    }
    return page;
  }

  async requireCreateBaseAccess(
    input: { parentPageId?: string; spaceId?: string },
    workspace: Workspace,
    user: User,
  ): Promise<{ spaceId: string; parentPageId?: string }> {
    if (!user) {
      throw new ForbiddenException();
    }

    const hasParent = hasNonEmptyString(input.parentPageId);
    const hasSpace = hasNonEmptyString(input.spaceId);

    if (!hasParent && !hasSpace) {
      throw new BadRequestException(
        'Either parentPageId or spaceId is required to create a base',
      );
    }

    if (hasParent) {
      const parentPage = await this.repo.findPageByIdOrSlugId(
        input.parentPageId!,
        workspace.id,
      );
      if (
        !parentPage ||
        parentPage.deletedAt ||
        parentPage.workspaceId !== workspace.id
      ) {
        throw new NotFoundException('Parent page not found');
      }

      if (hasSpace && input.spaceId !== parentPage.spaceId) {
        throw new BadRequestException(
          'Parent page does not belong to the specified space',
        );
      }

      await this.pageAccessService.validateCanEdit(parentPage, user);
      return {
        spaceId: parentPage.spaceId,
        parentPageId: parentPage.id,
      };
    }

    const space = await this.repo.findSpaceById(input.spaceId!, workspace.id);
    if (!space || space.deletedAt || space.workspaceId !== workspace.id) {
      throw new NotFoundException('Space not found');
    }

    await this.pageAccessService.validateCanCreate(space.id, user);
    return {
      spaceId: space.id,
      parentPageId: undefined,
    };
  }

  async requireEditAccess(
    pageIdOrSlugId: string,
    workspace: Workspace,
    user: User,
  ): Promise<{ page: Page; hasRestriction: boolean }> {
    if (!user) {
      throw new ForbiddenException();
    }

    const page = await this.resolveBasePageOrThrow(
      pageIdOrSlugId,
      workspace.id,
    );

    if (page.isLocked) {
      throw new ForbiddenException('Base page is locked');
    }

    const { hasRestriction } = await this.pageAccessService.validateCanEdit(
      page,
      user,
    );

    return { page, hasRestriction };
  }

  async resolveReadAccess(
    pageIdOrSlugId: string,
    workspace: Workspace,
    user?: User | null,
    publicAccess?: BasePublicAccessInput,
  ): Promise<ResolvedBaseAccess> {
    const page = await this.resolveBasePageOrThrow(
      pageIdOrSlugId,
      workspace.id,
    );

    if (hasNonEmptyString(publicAccess?.shareId)) {
      return this.resolvePublicShareReadAccess(
        page,
        workspace,
        publicAccess!.shareId.trim(),
      );
    }

    if (hasNonEmptyString(publicAccess?.spaceSlug)) {
      return this.resolvePublicSpaceReadAccess(
        page,
        workspace,
        publicAccess!.spaceSlug.trim(),
      );
    }

    if (!user) {
      throw new ForbiddenException();
    }

    const { canEdit, hasRestriction } =
      await this.pageAccessService.validateCanViewWithPermissions(page, user);

    return {
      page,
      canView: true,
      canEdit: page.isLocked ? false : canEdit,
      hasRestriction,
      isPublicAccess: false,
    };
  }

  private async resolvePublicShareReadAccess(
    page: Page,
    workspace: Workspace,
    shareIdOrKey: string,
  ): Promise<ResolvedBaseAccess> {
    const share = await this.shareRepo.findById(shareIdOrKey);
    if (!share || share.deletedAt || share.workspaceId !== workspace.id) {
      throw new NotFoundException('Share not found');
    }

    const sharingAllowed = await this.shareService.isSharingAllowed(
      workspace.id,
      share.spaceId,
    );
    if (!sharingAllowed) {
      throw new NotFoundException('Share not found');
    }

    if (page.spaceId !== share.spaceId) {
      const baseSpaceSharingAllowed = await this.shareService.isSharingAllowed(
        workspace.id,
        page.spaceId,
      );
      if (!baseSpaceSharingAllowed) {
        throw new ForbiddenException('Base is not accessible via this share');
      }
    }

    const isRestricted = await this.pagePermissionRepo.hasRestrictedAncestor(
      page.id,
    );
    if (isRestricted) {
      throw new ForbiddenException('Base is not accessible via this share');
    }

    if (!share.pageId) {
      throw new ForbiddenException('Base is not accessible via this share');
    }

    let coveredByShare = share.pageId === page.id;

    if (!coveredByShare && share.includeSubPages) {
      coveredByShare = await this.pageRepo.isPageDescendant(
        share.pageId,
        page.id,
      );
    }

    if (!coveredByShare) {
      // Support inline `/base` embeds rendered on a single shared page (`includeSubPages: false`).
      const hostPage = await this.repo.findPageByIdOrSlugId(
        share.pageId,
        workspace.id,
        { includeContent: true },
      );
      if (hostPage && !hostPage.deletedAt) {
        const hostRestricted =
          await this.pagePermissionRepo.hasRestrictedAncestor(hostPage.id);
        if (
          !hostRestricted &&
          docContainsEmbeddedBase(hostPage.content, page.id, page.slugId)
        ) {
          coveredByShare = true;
        }
      }
    }

    if (!coveredByShare) {
      throw new ForbiddenException('Base is not accessible via this share');
    }

    return {
      page,
      canView: true,
      canEdit: false,
      hasRestriction: false,
      isPublicAccess: true,
      share: {
        id: share.id,
        key: share.key,
        pageId: share.pageId,
        includeSubPages: Boolean(share.includeSubPages),
      },
    };
  }

  private async resolvePublicSpaceReadAccess(
    page: Page,
    workspace: Workspace,
    spaceSlug: string,
  ): Promise<ResolvedBaseAccess> {
    const { space, publicSpace } = await this.publicSpaceService.getPublicSpace(
      spaceSlug,
      workspace,
    );

    if (page.spaceId !== space.id) {
      throw new ForbiddenException(
        'Base is not accessible in this public space',
      );
    }

    const isRestricted = await this.pagePermissionRepo.hasRestrictedAncestor(
      page.id,
    );
    if (isRestricted) {
      throw new ForbiddenException(
        'Base is not accessible in this public space',
      );
    }

    return {
      page,
      canView: true,
      canEdit: false,
      hasRestriction: false,
      isPublicAccess: true,
      publicSpaceId: publicSpace.id,
    };
  }
}
