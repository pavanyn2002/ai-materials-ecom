// Price levels in Seller Hub (docs/design/price-levels.md §6; TD-28): the slabs typed one
// per line read into core-api's body and written back the same way; a slab in words; the target
// chosen on the form; and a version read as whole digits only.
import { describe, expect, it } from 'vitest';
import {
  ladderTitle,
  slabLines,
  slabsFrom,
  slabText,
  targetFrom,
  targetOf,
  versionFrom,
  type LadderView,
} from '../src/lib/price-levels';

const PRODUCT = 'prd_0123456789ABCDEFGHJKMNPQRS';

const ladder = (over: Partial<LadderView> = {}): LadderView => ({
  id: 'plv_0123456789ABCDEFGHJKMNPQRS',
  scope: 'product',
  productId: PRODUCT,
  productSlug: 'grey-floor-tile',
  productTitle: 'Grey floor tile',
  brand: null,
  slabs: [
    { name: 'Bulk 100+', minQuantity: 100, minSpendPaise: '0', discountBps: 500 },
    { name: 'Regular buyer', minQuantity: 1, minSpendPaise: '20000000', discountBps: 350 },
  ],
  version: 3,
  updatedAt: '2026-11-25T10:00:00.000Z',
  ...over,
});

describe('slabsFrom', () => {
  it('reads a slab a line, with a spend in Indian grouping and a percent sign', () => {
    expect(slabsFrom('Bulk 100+, 100, 0, 5\n\n  Regular buyer, 1, 2,00,000, 3.5% ')).toEqual([
      { name: 'Bulk 100+', minQuantity: 100, minSpendPaise: '0', discountBps: 500 },
      { name: 'Regular buyer', minQuantity: 1, minSpendPaise: '20000000', discountBps: 350 },
    ]);
  });

  it('takes an empty spend as any buyer, and rupees with paise', () => {
    expect(slabsFrom('Any, 10, , 2')).toEqual([
      { name: 'Any', minQuantity: 10, minSpendPaise: '0', discountBps: 200 },
    ]);
    expect(slabsFrom('Paise, 1, 1500.50, 1')![0]!.minSpendPaise).toBe('150050');
  });

  it('refuses a line it cannot read', () => {
    for (const text of [
      '',
      'Bulk, 100, 5',
      'Bulk, 0, 0, 5',
      'Bulk, ten, 0, 5',
      'Bulk, 10, lots, 5',
      'Bulk, 10, 0, 0',
      'Bulk, 10, 0, 95',
      `${'x'.repeat(41)}, 10, 0, 5`,
      Array.from({ length: 21 }, (_, i) => `S${i}, ${i + 1}, 0, 1`).join('\n'),
    ]) {
      expect(slabsFrom(text), text).toBeNull();
    }
  });

  it('reads back what slabLines writes', () => {
    const lines = slabLines(ladder());
    expect(lines).toBe('Bulk 100+, 100, 0, 5\nRegular buyer, 1, 200000, 3.5');
    expect(slabsFrom(lines)).toEqual(ladder().slabs);
  });
});

describe('the words', () => {
  it('says each slab with its thresholds', () => {
    const [bulk, regular] = ladder().slabs;
    expect(slabText(bulk!, 90)).toBe('Bulk 100+: from 100 units, 5% off');
    expect(slabText(regular!, 90)).toBe(
      'Regular buyer: any quantity and ₹2,00,000 bought from you in 90 days, 3.5% off',
    );
  });

  it('names what a ladder prices', () => {
    expect(ladderTitle(ladder())).toBe('Grey floor tile');
    expect(ladderTitle(ladder({ scope: 'brand', productId: null, brand: 'Kajaria' }))).toBe(
      'All of Kajaria',
    );
  });
});

describe('the form', () => {
  it('reads the target chosen and writes an existing one back', () => {
    expect(targetFrom(`product:${PRODUCT}`)).toEqual({ scope: 'product', productId: PRODUCT });
    expect(targetFrom('brand:Asian Paints')).toEqual({ scope: 'brand', brand: 'Asian Paints' });
    expect(targetFrom('product:nope')).toBeNull();
    expect(targetFrom('')).toBeNull();
    expect(targetOf(ladder())).toBe(`product:${PRODUCT}`);
    expect(targetOf(ladder({ scope: 'brand', productId: null, brand: 'Kajaria' }))).toBe(
      'brand:Kajaria',
    );
  });

  it('reads a version as whole digits only', () => {
    expect(versionFrom('0')).toBe(0);
    expect(versionFrom('12')).toBe(12);
    expect(versionFrom('')).toBeNull();
    expect(versionFrom('1.5')).toBeNull();
  });
});
