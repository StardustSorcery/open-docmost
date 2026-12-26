import { Test, TestingModule } from '@nestjs/testing';
import { PublicSpaceRepo } from '@docmost/db/repos/public-space/public-space.repo';
import { SpaceRepo } from '@docmost/db/repos/space/space.repo';
import { Workspace } from '@docmost/db/types/entity.types';
import { Feature } from '../../common/features';
import { AUDIT_SERVICE } from '../../integrations/audit/audit.service';
import { EnvironmentService } from '../../integrations/environment/environment.service';
import {
  LicenseCheckService,
  OPEN_SOURCE_FEATURES,
} from '../../integrations/environment/license-check.service';
import SpaceAbilityFactory from '../casl/abilities/space-ability.factory';
import { PublicSpaceController } from './public-space.controller';
import { PublicSpaceService } from './public-space.service';

describe('PublicSpaceController', () => {
  let controller: PublicSpaceController;
  let resolveFeaturesMock: jest.Mock;
  let publicSpaceServiceMock: {
    getPublicSpaceInfo: jest.Mock;
    getPublicSpaceDirectory: jest.Mock;
    getPublicSpaceTree: jest.Mock;
    getPublicPage: jest.Mock;
    lookupTransclusionForPublicSpace: jest.Mock;
    publish: jest.Mock;
  };

  const mockWorkspace = {
    id: 'ws-1',
    licenseKey: '',
    plan: 'free',
  } as unknown as Workspace;

  beforeEach(async () => {
    resolveFeaturesMock = jest.fn().mockReturnValue([...OPEN_SOURCE_FEATURES]);

    publicSpaceServiceMock = {
      getPublicSpaceInfo: jest.fn().mockResolvedValue({
        space: { id: 'sp-1', slug: 'eng', name: 'Engineering' },
        searchIndexing: false,
      }),
      getPublicSpaceDirectory: jest.fn().mockResolvedValue({
        spaces: [{ slug: 'eng', name: 'Engineering' }],
      }),
      getPublicSpaceTree: jest.fn().mockResolvedValue({
        space: { id: 'sp-1', slug: 'eng', name: 'Engineering' },
        pageTree: [],
      }),
      getPublicPage: jest.fn().mockResolvedValue({
        page: { id: 'pg-1', slugId: 'abc1234567', isBase: true },
        space: { id: 'sp-1', slug: 'eng', name: 'Engineering' },
        searchIndexing: false,
      }),
      lookupTransclusionForPublicSpace: jest.fn(),
      publish: jest.fn(),
    };

    const module: TestingModule = await Test.createTestingModule({
      controllers: [PublicSpaceController],
      providers: [
        { provide: PublicSpaceService, useValue: publicSpaceServiceMock },
        { provide: PublicSpaceRepo, useValue: {} },
        { provide: SpaceRepo, useValue: {} },
        { provide: SpaceAbilityFactory, useValue: {} },
        {
          provide: LicenseCheckService,
          useValue: {
            resolveFeatures: resolveFeaturesMock,
          },
        },
        {
          provide: EnvironmentService,
          useValue: {
            isBetaPublicSpaces: jest.fn().mockReturnValue(true),
          },
        },
        {
          provide: AUDIT_SERVICE,
          useValue: { log: jest.fn() },
        },
      ],
    }).compile();

    controller = module.get<PublicSpaceController>(PublicSpaceController);
  });

  it('exposes Feature.BASES in public space features for open-source self-hosted workspaces', async () => {
    resolveFeaturesMock.mockReturnValue([
      Feature.SSO_CUSTOM,
      Feature.MCP,
      Feature.BASES,
    ]);

    const info = await controller.getInfo(
      { spaceSlug: 'eng' } as any,
      mockWorkspace,
    );
    const tree = await controller.getTree(
      { spaceSlug: 'eng' } as any,
      mockWorkspace,
    );
    const pageInfo = await controller.getPageInfo(
      { spaceSlug: 'eng', pageSlugId: 'abc1234567' } as any,
      mockWorkspace,
    );
    const directory = await controller.getDirectory(mockWorkspace);

    expect(info.features).toEqual([Feature.BASES]);
    expect(tree.features).toEqual([Feature.BASES]);
    expect(pageInfo.features).toEqual([Feature.BASES]);
    expect(directory.features).toEqual([Feature.BASES]);
  });

  it('exposes both public-space:appearance and bases when both features are resolved', async () => {
    resolveFeaturesMock.mockReturnValue([
      Feature.PUBLIC_SPACE_APPEARANCE,
      Feature.BASES,
      Feature.MCP,
    ]);

    const pageInfo = await controller.getPageInfo(
      { spaceSlug: 'eng', pageSlugId: 'abc1234567' } as any,
      mockWorkspace,
    );

    expect(pageInfo.features).toEqual([
      Feature.PUBLIC_SPACE_APPEARANCE,
      Feature.BASES,
    ]);
  });
});
