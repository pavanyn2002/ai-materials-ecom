import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  AppError,
  assertFeatureOn,
  featureOn,
  featuresOf,
  OPERATOR_OF,
  parsePlatformMode,
  PLATFORM_FEATURE_NAMES,
  PLATFORM_MODES,
} from '../src/index';

describe('parsePlatformMode (platform-mode.md M1)', () => {
  it('reads unset and empty as saas', () => {
    expect(parsePlatformMode(undefined)).toBe('saas');
    expect(parsePlatformMode('')).toBe('saas');
    expect(parsePlatformMode('  ')).toBe('saas');
  });

  it('reads each mode, trimmed', () => {
    expect(parsePlatformMode('saas')).toBe('saas');
    expect(parsePlatformMode(' company ')).toBe('company');
  });

  it('refuses anything else rather than falling back', () => {
    for (const bad of ['Company', 'SAAS', 'enterprise', 'on', '1']) {
      expect(() => parsePlatformMode(bad)).toThrow(/PLATFORM_MODE must be one of saas, company/);
    }
  });

  it('never accepts a value that is not a mode (property)', () => {
    fc.assert(
      fc.property(fc.string(), (value) => {
        const trimmed = value.trim();
        let parsed: string | null;
        try {
          parsed = parsePlatformMode(value);
        } catch {
          parsed = null;
        }
        if (trimmed === '') return parsed === 'saas';
        return (PLATFORM_MODES as readonly string[]).includes(trimmed)
          ? parsed === trimmed
          : parsed === null;
      }),
    );
  });
});

describe('the feature table (platform-mode.md §2)', () => {
  it('turns vendor billing, the directory and self-onboarding off for a company', () => {
    expect(featuresOf('company')).toEqual({
      partnerSelfOnboarding: false,
      proPlans: false,
      projectBilling: false,
      publicDirectory: false,
      operatorMatching: true,
      vendorWorkspaces: true,
      materialsMarketplace: true,
    });
  });

  it('turns every feature on for saas', () => {
    expect(Object.values(featuresOf('saas')).every(Boolean)).toBe(true);
  });

  it('a company never has a feature saas lacks (M2: company is saas with things hidden)', () => {
    for (const feature of PLATFORM_FEATURE_NAMES) {
      if (featureOn('company', feature)) expect(featureOn('saas', feature)).toBe(true);
    }
  });

  it('names the operator', () => {
    expect(OPERATOR_OF).toEqual({ saas: 'marketplace', company: 'company' });
  });

  it('refuses a feature turned off with FEATURE_OFF and allows one turned on', () => {
    expect(() => assertFeatureOn('company', 'proPlans')).toThrow(AppError);
    try {
      assertFeatureOn('company', 'publicDirectory');
    } catch (error) {
      expect(error).toMatchObject({
        code: 'FEATURE_OFF',
        status: 403,
        details: { feature: 'publicDirectory' },
      });
    }
    expect(() => assertFeatureOn('saas', 'proPlans')).not.toThrow();
    expect(() => assertFeatureOn('company', 'vendorWorkspaces')).not.toThrow();
  });
});
