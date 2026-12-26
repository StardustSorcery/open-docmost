import { Injectable } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { EnvironmentService } from './environment.service';

export const OPEN_SOURCE_FEATURES = [
  'sso:custom',
  'mcp',
  'mcp:controls',
  'api:keys',
  'oauth',
  'security:settings',
  'bases',
] as const;

@Injectable()
export class LicenseCheckService {
  constructor(
    private moduleRef: ModuleRef,
    private environmentService: EnvironmentService,
  ) {}

  isValidEELicense(licenseKey: string): boolean {
    if (this.environmentService.isCloud()) {
      return true;
    }

    try {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const LicenseModule = require('../../ee/licence/license.service');
      const licenseService = this.moduleRef.get(LicenseModule.LicenseService, {
        strict: false,
      });
      return licenseService.isValidEELicense(licenseKey);
    } catch {
      return false;
    }
  }

  hasFeature(licenseKey: string, feature: string, plan?: string): boolean {
    if ((OPEN_SOURCE_FEATURES as readonly string[]).includes(feature)) {
      return true;
    }

    if (this.environmentService.isCloud()) {
      try {
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        const featureRegistry = require('../../ee/licence/feature-registry');
        return featureRegistry.getFeaturesForCloudPlan(plan).has(feature);
      } catch {
        return false;
      }
    }

    try {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const LicenseModule = require('../../ee/licence/license.service');
      const licenseService = this.moduleRef.get(LicenseModule.LicenseService, {
        strict: false,
      });
      return licenseService.hasFeature(licenseKey, feature);
    } catch {
      return false;
    }
  }

  getHardSeatLimit(licenseKey: string): number | null {
    if (this.environmentService.isCloud()) {
      return null;
    }

    try {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const LicenseModule = require('../../ee/licence/license.service');
      const licenseService = this.moduleRef.get(LicenseModule.LicenseService, {
        strict: false,
      });
      return licenseService.getHardSeatLimit(licenseKey);
    } catch {
      return null;
    }
  }

  async refreshSeatUsage(licenseKey: string): Promise<void> {
    if (this.environmentService.isCloud()) {
      return;
    }

    try {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const LicenseModule = require('../../ee/licence/license.service');
      const licenseService = this.moduleRef.get(LicenseModule.LicenseService, {
        strict: false,
      });
      await licenseService.refreshSeatUsage(licenseKey);
    } catch {
      return;
    }
  }

  getFeatures(licenseKey: string): string[] {
    const baseFeatures: string[] = [...OPEN_SOURCE_FEATURES];
    try {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const LicenseModule = require('../../ee/licence/license.service');
      const licenseService = this.moduleRef.get(LicenseModule.LicenseService, {
        strict: false,
      });
      const features = licenseService.getFeatures(licenseKey) || [];
      return Array.from(new Set([...features, ...baseFeatures]));
    } catch {
      return baseFeatures;
    }
  }

  resolveFeatures(licenseKey: string, plan: string): string[] {
    const baseFeatures: string[] = [...OPEN_SOURCE_FEATURES];
    if (this.environmentService.isCloud()) {
      try {
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        const featureRegistry = require('../../ee/licence/feature-registry');
        return Array.from(
          new Set([
            ...featureRegistry.getFeaturesForCloudPlan(plan),
            ...baseFeatures,
          ]),
        );
      } catch {
        return baseFeatures;
      }
    }

    return this.getFeatures(licenseKey);
  }

  resolveTier(licenseKey: string, plan: string): string {
    if (this.environmentService.isCloud()) {
      return plan ?? 'standard';
    }

    return this.getLicenseType(licenseKey) ?? 'free';
  }

  private getLicenseType(licenseKey: string): string | null {
    try {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const LicenseModule = require('../../ee/licence/license.service');
      const licenseService = this.moduleRef.get(LicenseModule.LicenseService, {
        strict: false,
      });
      return licenseService.getLicenseType(licenseKey);
    } catch {
      return null;
    }
  }
}
