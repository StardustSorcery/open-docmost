import { Test, TestingModule } from '@nestjs/testing';
import { Feature } from '../../common/features';
import { EnvironmentService } from './environment.service';
import {
  LicenseCheckService,
  OPEN_SOURCE_FEATURES,
} from './license-check.service';

jest.mock(
  '../../ee/licence/license.service',
  () => ({ LicenseService: class LicenseService {} }),
  { virtual: true },
);

describe('LicenseCheckService', () => {
  let service: LicenseCheckService;
  let isCloudMock: jest.Mock;

  const expectedOpenSourceFeatures = [
    Feature.SSO_CUSTOM,
    Feature.MCP,
    Feature.MCP_CONTROLS,
    Feature.API_KEYS,
    Feature.OAUTH,
    Feature.SECURITY_SETTINGS,
    Feature.BASES,
  ];

  beforeEach(async () => {
    isCloudMock = jest.fn().mockReturnValue(false);

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        LicenseCheckService,
        {
          provide: EnvironmentService,
          useValue: {
            isCloud: isCloudMock,
          },
        },
      ],
    }).compile();

    service = module.get<LicenseCheckService>(LicenseCheckService);
  });

  it('exports OPEN_SOURCE_FEATURES with SSO, MCP, API keys, OAuth, security settings, and bases', () => {
    expect(OPEN_SOURCE_FEATURES).toEqual([
      'sso:custom',
      'mcp',
      'mcp:controls',
      'api:keys',
      'oauth',
      'security:settings',
      'bases',
    ]);
  });

  describe('hasFeature', () => {
    it.each(expectedOpenSourceFeatures)(
      'returns true for open-source feature "%s" in self-hosted mode without license key',
      (feature) => {
        expect(service.hasFeature('', feature)).toBe(true);
      },
    );

    it.each(expectedOpenSourceFeatures)(
      'returns true for open-source feature "%s" even when isCloud() is true',
      (feature) => {
        isCloudMock.mockReturnValue(true);
        expect(service.hasFeature('', feature, 'free')).toBe(true);
      },
    );

    it('returns false for non-open-source EE features when no EE license is present', () => {
      expect(service.hasFeature('', Feature.SCIM)).toBe(false);
      expect(service.hasFeature('', Feature.AUDIT_LOGS)).toBe(false);
      expect(service.hasFeature('', Feature.MFA)).toBe(false);
    });
  });

  describe('getFeatures', () => {
    it('includes all open-source features in baseFeatures when EE module is unavailable', () => {
      const features = service.getFeatures('');
      expect(features).toEqual(
        expect.arrayContaining(expectedOpenSourceFeatures),
      );
      expect(new Set(features).size).toBe(features.length);
    });
  });

  describe('resolveFeatures', () => {
    it('returns all open-source features in self-hosted mode', () => {
      isCloudMock.mockReturnValue(false);
      const features = service.resolveFeatures('', 'free');
      expect(features).toEqual(
        expect.arrayContaining(expectedOpenSourceFeatures),
      );
    });

    it('returns all open-source features in cloud fallback mode', () => {
      isCloudMock.mockReturnValue(true);
      const features = service.resolveFeatures('', 'standard');
      expect(features).toEqual(
        expect.arrayContaining(expectedOpenSourceFeatures),
      );
    });
  });

  describe('resolveTier', () => {
    it('returns "free" in self-hosted mode without an EE license', () => {
      isCloudMock.mockReturnValue(false);
      expect(service.resolveTier('', '')).toBe('free');
    });

    it('returns plan or "standard" in cloud mode', () => {
      isCloudMock.mockReturnValue(true);
      expect(service.resolveTier('', 'business')).toBe('business');
    });
  });
});

describe('LicenseCheckService.getHardSeatLimit', () => {
  it('has no seat limit on cloud', () => {
    const moduleRef = { get: jest.fn() };
    const service = new LicenseCheckService(
      moduleRef as any,
      { isCloud: () => true } as any,
    );
    expect(service.getHardSeatLimit('key')).toBeNull();
    expect(moduleRef.get).not.toHaveBeenCalled();
  });

  it('asks the license service when self-hosted', () => {
    const licenseService = { getHardSeatLimit: jest.fn().mockReturnValue(5) };
    const service = new LicenseCheckService(
      { get: () => licenseService } as any,
      { isCloud: () => false } as any,
    );
    expect(service.getHardSeatLimit('key')).toBe(5);
    expect(licenseService.getHardSeatLimit).toHaveBeenCalledWith('key');
  });
});

describe('LicenseCheckService.refreshSeatUsage', () => {
  it('delegates refreshSeatUsage to the license service', async () => {
    const licenseService = {
      refreshSeatUsage: jest.fn().mockResolvedValue(undefined),
    };
    const service = new LicenseCheckService(
      { get: () => licenseService } as any,
      { isCloud: () => false } as any,
    );
    await service.refreshSeatUsage('key');
    expect(licenseService.refreshSeatUsage).toHaveBeenCalledWith('key');
  });

  it('skips refreshSeatUsage on cloud', async () => {
    const moduleRef = { get: jest.fn() };
    const service = new LicenseCheckService(
      moduleRef as any,
      { isCloud: () => true } as any,
    );
    await service.refreshSeatUsage('key');
    expect(moduleRef.get).not.toHaveBeenCalled();
  });
});
