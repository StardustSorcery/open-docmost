import {
  BadRequestException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import type { Page, User, Workspace } from '@docmost/db/types/entity.types';
import { OpenBaseAccessService } from './open-base-access.service';

const WORKSPACE_ID = '01950000-0000-7000-8000-000000000001';
const SPACE_ID = '01950000-0000-7000-8000-000000000002';
const BASE_PAGE_ID = '01950000-0000-7000-8000-000000000010';
const PARENT_PAGE_ID = '01950000-0000-7000-8000-000000000011';
const USER_ID = '01950000-0000-7000-8000-000000000099';
const SHARE_ID = '01950000-0000-7000-8000-000000000050';

function makeWorkspace(overrides: Partial<Workspace> = {}): Workspace {
  return {
    id: WORKSPACE_ID,
    name: 'Test Workspace',
    settings: {},
    ...overrides,
  } as unknown as Workspace;
}

function makeUser(overrides: Partial<User> = {}): User {
  return {
    id: USER_ID,
    name: 'Alice',
    email: 'alice@example.com',
    workspaceId: WORKSPACE_ID,
    ...overrides,
  } as unknown as User;
}

function makePage(overrides: Partial<Page> = {}): Page {
  return {
    id: BASE_PAGE_ID,
    slugId: 'baseSlug01',
    title: 'Sprint Tracker',
    icon: null,
    spaceId: SPACE_ID,
    workspaceId: WORKSPACE_ID,
    parentPageId: null,
    isBase: true,
    isLocked: false,
    baseSchemaVersion: 1,
    deletedAt: null,
    createdAt: new Date('2026-06-01T00:00:00.000Z'),
    updatedAt: new Date('2026-06-01T00:00:00.000Z'),
    ...overrides,
  } as unknown as Page;
}

function createSubject() {
  const repo = {
    findPageByIdOrSlugId: jest.fn(),
    findSpaceById: jest.fn(),
  };
  const pageAccessService = {
    validateCanView: jest.fn(),
    validateCanViewWithPermissions: jest.fn(),
    validateCanEdit: jest.fn(),
    validateCanCreate: jest.fn(),
  };
  const pageRepo = {
    isPageDescendant: jest.fn(),
  };
  const pagePermissionRepo = {
    hasRestrictedAncestor: jest.fn(),
  };
  const shareRepo = {
    findById: jest.fn(),
  };
  const shareService = {
    isSharingAllowed: jest.fn(),
  };
  const publicSpaceService = {
    getPublicSpace: jest.fn(),
  };

  const service = new OpenBaseAccessService(
    repo as any,
    pageAccessService as any,
    pageRepo as any,
    pagePermissionRepo as any,
    shareRepo as any,
    shareService as any,
    publicSpaceService as any,
  );

  return {
    service,
    repo,
    pageAccessService,
    pageRepo,
    pagePermissionRepo,
    shareRepo,
    shareService,
    publicSpaceService,
  };
}

describe('OpenBaseAccessService', () => {
  describe('resolveBasePageOrThrow', () => {
    it('returns the base page when found by UUID or slugId and isBase is true', async () => {
      const { service, repo } = createSubject();
      const basePage = makePage();
      repo.findPageByIdOrSlugId.mockResolvedValue(basePage);

      const resolved = await service.resolveBasePageOrThrow(
        'baseSlug01',
        WORKSPACE_ID,
      );

      expect(resolved).toBe(basePage);
      expect(repo.findPageByIdOrSlugId).toHaveBeenCalledWith(
        'baseSlug01',
        WORKSPACE_ID,
      );
    });

    it('throws NotFoundException when page does not exist', async () => {
      const { service, repo } = createSubject();
      repo.findPageByIdOrSlugId.mockResolvedValue(null);

      await expect(
        service.resolveBasePageOrThrow(BASE_PAGE_ID, WORKSPACE_ID),
      ).rejects.toThrow(new NotFoundException('Base not found'));
    });

    it('throws NotFoundException when page has isBase === false', async () => {
      const { service, repo } = createSubject();
      repo.findPageByIdOrSlugId.mockResolvedValue(makePage({ isBase: false }));

      await expect(
        service.resolveBasePageOrThrow(BASE_PAGE_ID, WORKSPACE_ID),
      ).rejects.toThrow(new NotFoundException('Base not found'));
    });
  });

  describe('requireCreateBaseAccess', () => {
    it('throws BadRequestException when neither parentPageId nor spaceId is provided', async () => {
      const { service } = createSubject();

      await expect(
        service.requireCreateBaseAccess({}, makeWorkspace(), makeUser()),
      ).rejects.toThrow(BadRequestException);
    });

    it('validates edit access on parentPage and derives spaceId from parentPage', async () => {
      const { service, repo, pageAccessService } = createSubject();
      const parentPage = makePage({
        id: PARENT_PAGE_ID,
        isBase: false,
        spaceId: SPACE_ID,
      });
      repo.findPageByIdOrSlugId.mockResolvedValue(parentPage);
      pageAccessService.validateCanEdit.mockResolvedValue({
        hasRestriction: false,
      });

      const result = await service.requireCreateBaseAccess(
        { parentPageId: PARENT_PAGE_ID },
        makeWorkspace(),
        makeUser(),
      );

      expect(pageAccessService.validateCanEdit).toHaveBeenCalledWith(
        parentPage,
        expect.objectContaining({ id: USER_ID }),
      );
      expect(result).toEqual({
        spaceId: SPACE_ID,
        parentPageId: PARENT_PAGE_ID,
      });
    });

    it('throws NotFoundException when parentPageId does not exist', async () => {
      const { service, repo } = createSubject();
      repo.findPageByIdOrSlugId.mockResolvedValue(null);

      await expect(
        service.requireCreateBaseAccess(
          { parentPageId: PARENT_PAGE_ID },
          makeWorkspace(),
          makeUser(),
        ),
      ).rejects.toThrow(new NotFoundException('Parent page not found'));
    });

    it('validates root page creation permission on space when only spaceId is provided', async () => {
      const { service, repo, pageAccessService } = createSubject();
      repo.findSpaceById.mockResolvedValue({
        id: SPACE_ID,
        slug: 'eng',
        workspaceId: WORKSPACE_ID,
        deletedAt: null,
      });
      pageAccessService.validateCanCreate.mockResolvedValue(undefined);

      const result = await service.requireCreateBaseAccess(
        { spaceId: SPACE_ID },
        makeWorkspace(),
        makeUser(),
      );

      expect(pageAccessService.validateCanCreate).toHaveBeenCalledWith(
        SPACE_ID,
        expect.objectContaining({ id: USER_ID }),
      );
      expect(result).toEqual({ spaceId: SPACE_ID, parentPageId: undefined });
    });
  });

  describe('requireEditAccess', () => {
    it('validates edit access for an unlocked base page', async () => {
      const { service, repo, pageAccessService } = createSubject();
      const basePage = makePage();
      repo.findPageByIdOrSlugId.mockResolvedValue(basePage);
      pageAccessService.validateCanEdit.mockResolvedValue({
        hasRestriction: true,
      });

      const result = await service.requireEditAccess(
        BASE_PAGE_ID,
        makeWorkspace(),
        makeUser(),
      );

      expect(result).toEqual({ page: basePage, hasRestriction: true });
    });

    it('throws ForbiddenException when the base page is locked', async () => {
      const { service, repo } = createSubject();
      repo.findPageByIdOrSlugId.mockResolvedValue(makePage({ isLocked: true }));

      await expect(
        service.requireEditAccess(BASE_PAGE_ID, makeWorkspace(), makeUser()),
      ).rejects.toThrow(ForbiddenException);
    });
  });

  describe('resolveReadAccess', () => {
    it('resolves authenticated workspace member view/edit permissions', async () => {
      const { service, repo, pageAccessService } = createSubject();
      const basePage = makePage();
      repo.findPageByIdOrSlugId.mockResolvedValue(basePage);
      pageAccessService.validateCanViewWithPermissions.mockResolvedValue({
        canEdit: true,
        hasRestriction: false,
      });

      const access = await service.resolveReadAccess(
        BASE_PAGE_ID,
        makeWorkspace(),
        makeUser(),
      );

      expect(access).toEqual({
        page: basePage,
        canView: true,
        canEdit: true,
        hasRestriction: false,
        isPublicAccess: false,
      });
    });

    it('downgrades canEdit to false when authenticated base page is locked', async () => {
      const { service, repo, pageAccessService } = createSubject();
      const lockedPage = makePage({ isLocked: true });
      repo.findPageByIdOrSlugId.mockResolvedValue(lockedPage);
      pageAccessService.validateCanViewWithPermissions.mockResolvedValue({
        canEdit: true,
        hasRestriction: false,
      });

      const access = await service.resolveReadAccess(
        BASE_PAGE_ID,
        makeWorkspace(),
        makeUser(),
      );

      expect(access.canEdit).toBe(false);
      expect(access.canView).toBe(true);
    });

    it('throws ForbiddenException when unauthenticated and no public context is provided', async () => {
      const { service, repo } = createSubject();
      repo.findPageByIdOrSlugId.mockResolvedValue(makePage());

      await expect(
        service.resolveReadAccess(BASE_PAGE_ID, makeWorkspace(), null),
      ).rejects.toThrow(ForbiddenException);
    });

    it('resolves read-only public access for a directly shared base', async () => {
      const { service, repo, shareRepo, shareService, pagePermissionRepo } =
        createSubject();
      const basePage = makePage();
      repo.findPageByIdOrSlugId.mockResolvedValue(basePage);
      shareRepo.findById.mockResolvedValue({
        id: SHARE_ID,
        key: 'pub_key_1',
        pageId: BASE_PAGE_ID,
        includeSubPages: false,
        spaceId: SPACE_ID,
        workspaceId: WORKSPACE_ID,
        deletedAt: null,
      });
      shareService.isSharingAllowed.mockResolvedValue(true);
      pagePermissionRepo.hasRestrictedAncestor.mockResolvedValue(false);

      const access = await service.resolveReadAccess(
        BASE_PAGE_ID,
        makeWorkspace(),
        null,
        { shareId: 'pub_key_1' },
      );

      expect(access).toEqual({
        page: basePage,
        canView: true,
        canEdit: false,
        hasRestriction: false,
        isPublicAccess: true,
        share: {
          id: SHARE_ID,
          key: 'pub_key_1',
          pageId: BASE_PAGE_ID,
          includeSubPages: false,
        },
      });
    });

    it('resolves read-only public access for a descendant base when share.includeSubPages is true', async () => {
      const {
        service,
        repo,
        shareRepo,
        shareService,
        pageRepo,
        pagePermissionRepo,
      } = createSubject();
      const basePage = makePage({ parentPageId: PARENT_PAGE_ID });
      repo.findPageByIdOrSlugId.mockResolvedValue(basePage);
      shareRepo.findById.mockResolvedValue({
        id: SHARE_ID,
        key: 'pub_tree',
        pageId: PARENT_PAGE_ID,
        includeSubPages: true,
        spaceId: SPACE_ID,
        workspaceId: WORKSPACE_ID,
        deletedAt: null,
      });
      shareService.isSharingAllowed.mockResolvedValue(true);
      pagePermissionRepo.hasRestrictedAncestor.mockResolvedValue(false);
      pageRepo.isPageDescendant.mockResolvedValue(true);

      const access = await service.resolveReadAccess(
        BASE_PAGE_ID,
        makeWorkspace(),
        null,
        { shareId: 'pub_tree' },
      );

      expect(access.isPublicAccess).toBe(true);
      expect(access.canEdit).toBe(false);
      expect(pageRepo.isPageDescendant).toHaveBeenCalledWith(
        PARENT_PAGE_ID,
        BASE_PAGE_ID,
      );
    });

    it('resolves read-only public access when base is embedded inline on a single shared page (includeSubPages = false)', async () => {
      const { service, repo, shareRepo, shareService, pagePermissionRepo } =
        createSubject();
      const basePage = makePage({ parentPageId: PARENT_PAGE_ID });
      const sharedHostPage = makePage({
        id: PARENT_PAGE_ID,
        isBase: false,
        content: {
          type: 'doc',
          content: [{ type: 'base', attrs: { pageId: BASE_PAGE_ID } }],
        } as any,
      });

      repo.findPageByIdOrSlugId.mockImplementation(async (id: string) => {
        if (id === BASE_PAGE_ID) return basePage;
        if (id === PARENT_PAGE_ID) return sharedHostPage;
        return null;
      });
      shareRepo.findById.mockResolvedValue({
        id: SHARE_ID,
        key: 'pub_single',
        pageId: PARENT_PAGE_ID,
        includeSubPages: false,
        spaceId: SPACE_ID,
        workspaceId: WORKSPACE_ID,
        deletedAt: null,
      });
      shareService.isSharingAllowed.mockResolvedValue(true);
      pagePermissionRepo.hasRestrictedAncestor.mockResolvedValue(false);

      const access = await service.resolveReadAccess(
        BASE_PAGE_ID,
        makeWorkspace(),
        null,
        { shareId: 'pub_single' },
      );

      expect(access.isPublicAccess).toBe(true);
      expect(access.canView).toBe(true);
      expect(access.canEdit).toBe(false);
    });

    it('rejects public share access when base is outside a single-page share and not embedded', async () => {
      const { service, repo, shareRepo, shareService, pagePermissionRepo } =
        createSubject();
      const basePage = makePage({ parentPageId: PARENT_PAGE_ID });
      const sharedHostPage = makePage({
        id: PARENT_PAGE_ID,
        isBase: false,
        content: { type: 'doc', content: [{ type: 'paragraph' }] } as any,
      });

      repo.findPageByIdOrSlugId.mockImplementation(async (id: string) => {
        if (id === BASE_PAGE_ID) return basePage;
        if (id === PARENT_PAGE_ID) return sharedHostPage;
        return null;
      });
      shareRepo.findById.mockResolvedValue({
        id: SHARE_ID,
        key: 'pub_single',
        pageId: PARENT_PAGE_ID,
        includeSubPages: false,
        spaceId: SPACE_ID,
        workspaceId: WORKSPACE_ID,
        deletedAt: null,
      });
      shareService.isSharingAllowed.mockResolvedValue(true);
      pagePermissionRepo.hasRestrictedAncestor.mockResolvedValue(false);

      await expect(
        service.resolveReadAccess(BASE_PAGE_ID, makeWorkspace(), null, {
          shareId: 'pub_single',
        }),
      ).rejects.toThrow(ForbiddenException);
    });

    it('rejects public share access when base has a restricted ancestor', async () => {
      const { service, repo, shareRepo, shareService, pagePermissionRepo } =
        createSubject();
      repo.findPageByIdOrSlugId.mockResolvedValue(makePage());
      shareRepo.findById.mockResolvedValue({
        id: SHARE_ID,
        key: 'pub_key_1',
        pageId: BASE_PAGE_ID,
        includeSubPages: true,
        spaceId: SPACE_ID,
        workspaceId: WORKSPACE_ID,
        deletedAt: null,
      });
      shareService.isSharingAllowed.mockResolvedValue(true);
      pagePermissionRepo.hasRestrictedAncestor.mockResolvedValue(true);

      await expect(
        service.resolveReadAccess(BASE_PAGE_ID, makeWorkspace(), null, {
          shareId: 'pub_key_1',
        }),
      ).rejects.toThrow(ForbiddenException);
    });

    it('resolves read-only public space access when space is published and base is unrestricted', async () => {
      const { service, repo, publicSpaceService, pagePermissionRepo } =
        createSubject();
      const basePage = makePage();
      repo.findPageByIdOrSlugId.mockResolvedValue(basePage);
      publicSpaceService.getPublicSpace.mockResolvedValue({
        space: { id: SPACE_ID, slug: 'docs-space' },
        publicSpace: { id: 'pub-space-1', spaceId: SPACE_ID, enabled: true },
      });
      pagePermissionRepo.hasRestrictedAncestor.mockResolvedValue(false);

      const access = await service.resolveReadAccess(
        BASE_PAGE_ID,
        makeWorkspace(),
        null,
        { spaceSlug: 'docs-space' },
      );

      expect(access).toEqual({
        page: basePage,
        canView: true,
        canEdit: false,
        hasRestriction: false,
        isPublicAccess: true,
        publicSpaceId: 'pub-space-1',
      });
    });

    it('rejects public space access when base belongs to a different space', async () => {
      const { service, repo, publicSpaceService } = createSubject();
      repo.findPageByIdOrSlugId.mockResolvedValue(makePage());
      publicSpaceService.getPublicSpace.mockResolvedValue({
        space: { id: 'other-space-id', slug: 'other-docs' },
        publicSpace: {
          id: 'pub-space-2',
          spaceId: 'other-space-id',
          enabled: true,
        },
      });

      await expect(
        service.resolveReadAccess(BASE_PAGE_ID, makeWorkspace(), null, {
          spaceSlug: 'other-docs',
        }),
      ).rejects.toThrow(ForbiddenException);
    });
  });
});
