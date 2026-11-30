import { describe, expect, it } from 'vitest';
import { dependents, gateName, stateOf, warningsOf, type FeatureView } from '../src/lib/features';

const feature = (over: Partial<FeatureView>): FeatureView => ({
  key: 'x.y.enabled',
  label: 'X',
  group: 'G',
  does: 'Does X.',
  suits: ['saas', 'company'],
  defaults: { saas: true, company: true },
  value: true,
  gateOn: true,
  gate: null,
  on: true,
  businessOverride: false,
  dependsOn: [],
  missing: [],
  reviewFirst: false,
  immediate: true,
  approval: 'one',
  ...over,
});

describe('the Features page (platform-mode.md §6)', () => {
  it('says on, off, or off because of the mode', () => {
    expect(stateOf(feature({}))).toEqual({ word: 'On', tone: 'success' });
    expect(stateOf(feature({ on: false, value: false })).word).toBe('Off');
    expect(stateOf(feature({ on: false, gateOn: false })).word).toBe('Off in this mode');
  });

  it('warns what a feature needs and that a term waits for review', () => {
    const label = (k: string) => (k === 'a.b.enabled' ? 'Purchase orders' : k);
    expect(warningsOf(feature({ missing: ['a.b.enabled'] }), label)).toEqual([
      'Needs Purchase orders, which is off: it does little until that is on.',
    ]);
    expect(warningsOf(feature({ value: false, missing: ['a.b.enabled'] }), label)).toEqual([
      'Needs Purchase orders on first.',
    ]);
    expect(warningsOf(feature({ reviewFirst: true }), label)[0]).toMatch(/lawyer and CA/);
    expect(warningsOf(feature({}), label)).toEqual([]);
  });

  it('lists what depends on a feature and names the gates', () => {
    const all = [
      feature({ key: 'a.b.enabled' }),
      feature({ key: 'c.d.enabled', dependsOn: ['a.b.enabled'] }),
      feature({ key: 'e.f.enabled', dependsOn: ['a.b.enabled'], on: false }),
    ];
    expect(dependents(all, 'a.b.enabled').map((f) => f.key)).toEqual(['c.d.enabled']);
    expect(gateName('proPlans')).toBe('Vendors buy Pro');
    expect(gateName('unknown')).toBe('unknown');
  });
});
