// The business limits moved out of the database (adaptability.md §7, D-ADAPT-13, R3-31):
// each widened CHECK bound has a setting whose shipped value is today's (C10: nothing changes until
// someone edits), whose registry range reaches exactly the new ceiling, and whose old bound lies
// inside that range, so the console can move past it. Pure.
import { DEFAULT_EDITION } from '@platform/kernel';
import { describe, expect, it } from 'vitest';
import { SETTING_DEFINITIONS } from '../src/app';
import { EMI_TENURES } from '../src/modules/pricing';
import type { SettingDefinition } from '../src/modules/settings';
import { LIMIT_CASES, pastCeiling, pastOld } from './business-limits-cases';

const byKey = new Map<string, SettingDefinition>(SETTING_DEFINITIONS.map((d) => [d.key, d]));

function rangeOf(key: string): { min: number; max: number } {
  const type = byKey.get(key)?.type;
  if (!type || !('min' in type) || !('max' in type))
    throw new Error(`${key}: not a numeric setting`);
  return { min: type.min, max: type.max };
}

/** Every limit in Combined; a product's tree registers its own settings and the shared ones. */
const CASES = LIMIT_CASES.filter((c) => DEFAULT_EDITION === 'combined' || byKey.has(c.key));

describe('business limits (R3-31)', () => {
  it.each(CASES.map((c) => [`${c.key} on ${c.constraint}`, c] as const))(
    '%s: ships today’s value and reaches the ceiling',
    (_, c) => {
      const setting = byKey.get(c.key);
      expect(setting, `${c.key} is declared`).toBeDefined();
      expect(setting!.default).toBe(c.shipped);
      // The shipped value always fitted the old CHECK.
      expect(c.floor ? c.shipped >= c.old : c.shipped <= c.old).toBe(true);
      const range = rangeOf(c.key);
      if (c.floor) {
        expect(range.min).toBe(c.ceiling);
        expect(range.min).toBeLessThan(c.old);
      } else {
        expect(range.max).toBe(c.ceiling);
        expect(range.max).toBeGreaterThan(c.old);
      }
      // A value past the old bound is a value the console accepts; one past the ceiling is not.
      expect(pastOld(c) >= range.min && pastOld(c) <= range.max).toBe(true);
      expect(pastCeiling(c) >= range.min && pastCeiling(c) <= range.max).toBe(false);
    },
  );

  it('caps the plan lengths per no-cost EMI at the lengths there are', () => {
    // A larger value would do nothing: a promotion names each plan length once.
    expect(rangeOf('pricing.promotions.max_emi_tenures')).toEqual({
      min: 1,
      max: EMI_TENURES.length,
    });
    expect(byKey.get('pricing.promotions.max_emi_tenures')!.default).toBe(EMI_TENURES.length);
  });
});
