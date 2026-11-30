// Installation's pure rules (docs/design/installation.md N1, Q2): a line's installed quantity in
// its package's unit, rounded up, at least the minimum, refused past the maximum or across units.
import { describe, expect, it } from 'vitest';
import { installedQuantity } from '../src/modules/commerce';

const SQFT = { unit: 'sqft', minQuantity: '20', maxQuantity: '2000' };

describe('installedQuantity (Q2)', () => {
  it('converts boxes of tiles in square metres to square feet, rounded up', () => {
    // 12 boxes × 1.44 m² = 17.28 m² = 186.0004… sq ft.
    expect(
      installedQuantity({ quantity: 12, netQuantity: '1.440', netQuantityUnit: 'm2' }, SQFT),
    ).toEqual({ quantity: '186.01' });
    expect(
      installedQuantity(
        { quantity: 10, netQuantity: '1.000', netQuantityUnit: 'm2' },
        { ...SQFT, unit: 'sqm', minQuantity: '1' },
      ),
    ).toEqual({ quantity: '10' });
  });

  it('charges the minimum for a small line and refuses one past the maximum', () => {
    expect(
      installedQuantity({ quantity: 1, netQuantity: '1.44', netQuantityUnit: 'm2' }, SQFT),
    ).toEqual({ quantity: '20' });
    expect(
      installedQuantity({ quantity: 200, netQuantity: '1.44', netQuantityUnit: 'm2' }, SQFT),
    ).toEqual({ unavailable: 'too_large' });
  });

  it('converts lengths, volumes, weights and pieces', () => {
    const per = (unit: string) => ({ unit, minQuantity: '0.01', maxQuantity: '9999' });
    expect(
      installedQuantity({ quantity: 3, netQuantity: '2.5', netQuantityUnit: 'm' }, per('rft')),
    ).toEqual({ quantity: '24.61' });
    expect(
      installedQuantity({ quantity: 4, netQuantity: '250', netQuantityUnit: 'cm' }, per('rmt')),
    ).toEqual({ quantity: '10' });
    expect(
      installedQuantity({ quantity: 2, netQuantity: '500', netQuantityUnit: 'ml' }, per('litre')),
    ).toEqual({ quantity: '1' });
    expect(
      installedQuantity({ quantity: 3, netQuantity: '750', netQuantityUnit: 'g' }, per('kg')),
    ).toEqual({ quantity: '2.25' });
    expect(
      installedQuantity({ quantity: 2, netQuantity: '6', netQuantityUnit: 'pcs' }, per('nos')),
    ).toEqual({ quantity: '12' });
  });

  it('takes pieces as nos without a net quantity, and refuses units that do not convert', () => {
    const nos = { unit: 'nos', minQuantity: '1', maxQuantity: '50' };
    expect(
      installedQuantity({ quantity: 3, netQuantity: null, netQuantityUnit: null }, nos),
    ).toEqual({ quantity: '3' });
    expect(
      installedQuantity({ quantity: 3, netQuantity: null, netQuantityUnit: null }, SQFT),
    ).toEqual({ unavailable: 'unit_mismatch' });
    expect(
      installedQuantity({ quantity: 3, netQuantity: '2', netQuantityUnit: 'kg' }, SQFT),
    ).toEqual({ unavailable: 'unit_mismatch' });
  });
});
