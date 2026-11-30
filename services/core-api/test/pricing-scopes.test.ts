// Commission scopes (docs/design/pricing.md §6; TP-02): one builder for every caller, read most
// specific first, so a release, a checkout and a preview find the same rule. The resolution here
// is `ruleAt`, the in-memory `resolveRule` previews price with.
import { describe, expect, it } from 'vitest';
import { commissionScopes } from '../src/modules/commerce';
import { ruleAt, ruleScopes, type RuleRow } from '../src/modules/pricing';

const AT = new Date('2026-10-29T06:30:00.000Z');
const commission = (scope: string, rateBps: number): RuleRow => ({
  kind: 'commission',
  scope,
  rateBps,
  amountPaise: null,
  effectiveFrom: new Date('2026-10-01T00:00:00.000Z'),
});
const DEFAULT = commission('default', 1000);
const CATEGORY = commission('category:energy', 800);
const SERVICE = commission('service:solar_rooftop', 600);
const PARTY = commission('party:org_a', 400);

/** A vendor's release for rooftop solar, in the Energy group. */
const scopes = ruleScopes({
  partyOrgId: 'org_a',
  serviceCode: 'solar_rooftop',
  categoryPath: ['energy'],
});
const rateOf = (rows: readonly RuleRow[]) => ruleAt(rows, 'commission', scopes, AT)?.rateBps;

describe('commission scopes (pricing.md §6)', () => {
  it('reads the party, the service, its categories nearest first, then default', () => {
    expect(scopes).toEqual(['party:org_a', 'service:solar_rooftop', 'category:energy', 'default']);
    const deeper = ruleScopes({ serviceCode: 'tiling', categoryPath: ['leaf', 'root'] });
    expect(deeper).toEqual(['service:tiling', 'category:leaf', 'category:root', 'default']);
  });

  it('leaves out what a release does not have', () => {
    // A service with no group, as every service was before TP-02: the chain it always had.
    const ungrouped = ruleScopes({ partyOrgId: 'org_a', serviceCode: 'tiling', categoryPath: [] });
    expect(ungrouped).toEqual(['party:org_a', 'service:tiling', 'default']);
    // A quick job not yet assigned, as a preview prices it: no vendor.
    const unassigned = ruleScopes({ partyOrgId: null, serviceCode: 'tiling' });
    expect(unassigned).toEqual(['service:tiling', 'default']);
    expect(ruleScopes({})).toEqual(['default']);
  });

  it('keeps a goods line’s chain: the seller, its category upwards, then default', () => {
    expect(commissionScopes('org_s', ['cat_leaf', 'cat_root'])).toEqual([
      'party:org_s',
      'category:cat_leaf',
      'category:cat_root',
      'default',
    ]);
  });

  it('takes the category’s rule over default', () => {
    expect(rateOf([DEFAULT])).toBe(1000);
    expect(rateOf([DEFAULT, CATEGORY])).toBe(800);
  });

  it('takes the service’s rule over its category’s, and the vendor’s over both', () => {
    expect(rateOf([DEFAULT, CATEGORY, SERVICE])).toBe(600);
    expect(rateOf([DEFAULT, CATEGORY, SERVICE, PARTY])).toBe(400);
    expect(rateOf([CATEGORY, PARTY])).toBe(400);
  });

  it('ignores another group’s or another service’s rule', () => {
    const others = [
      DEFAULT,
      commission('category:repairs', 300),
      commission('service:tiling', 200),
      commission('party:org_b', 100),
    ];
    expect(rateOf(others)).toBe(1000);
  });
});
