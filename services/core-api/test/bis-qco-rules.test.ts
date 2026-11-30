// BIS Quality Control Orders without a database (FG-04, bis-rera-listings.md, I4): the settings name
// categories by slug; the nearest category with its own scheme or a named slug decides, for itself
// and below; the shipped list fits its own record type; a proposal's number is checked as a
// product's.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  BIS_NUMBER,
  BIS_QCO_CATEGORIES,
  bisProblems,
  effectiveBis,
  effectiveCategory,
  type CategoryNode,
  type QcoCategory,
} from '../src/modules/catalogue';
import { valueProblems } from '../src/modules/settings';

const node = (over: Partial<CategoryNode> & { id: string }): CategoryNode => ({
  parentId: null,
  status: 'active',
  attributes: [],
  legalMetrology: false,
  bisScheme: null,
  bisStandard: null,
  ...over,
});
const CEMENT: QcoCategory = {
  slug: 'cement',
  scheme: 'licence',
  standard: 'IS 269',
  order: 'Cement (Quality Control) Order, 2003',
};

describe('the BIS rule a category is under (FG-04)', () => {
  it('is a named slug’s Order, for the category and every category below it', () => {
    const root = node({ id: 'a', slug: 'cement' });
    const leaf = node({ id: 'b', slug: 'opc', parentId: 'a' });
    const expected = { scheme: 'licence', standard: 'IS 269', order: CEMENT.order };
    expect(effectiveBis([root], [CEMENT])).toEqual(expected);
    expect(effectiveBis([root, leaf], [CEMENT])).toEqual(expected);
    expect(effectiveCategory([root, leaf], [CEMENT]).bis).toEqual(expected);
    // Without the setting's list, or a slug it does not name: none.
    expect(effectiveBis([root, leaf])).toBeNull();
    expect(effectiveBis([node({ id: 'c', slug: 'tiles' })], [CEMENT])).toBeNull();
  });

  it('takes a category’s own scheme over the setting’s, nearest first', () => {
    const own = node({ id: 'a', slug: 'cement', bisScheme: 'registration', bisStandard: 'IS 1' });
    expect(effectiveBis([own], [CEMENT])).toEqual({ scheme: 'registration', standard: 'IS 1' });
    const parent = node({
      id: 'p',
      slug: 'building',
      bisScheme: 'registration',
      bisStandard: 'IS 2',
    });
    const child = node({ id: 'c', slug: 'cement', parentId: 'p' });
    expect(effectiveBis([parent, child], [CEMENT])).toMatchObject({ scheme: 'licence' });
  });

  it('ships cement, steel bars, wires, plywood and LED lighting, fitting its own type', () => {
    expect(valueProblems(BIS_QCO_CATEGORIES, BIS_QCO_CATEGORIES.default)).toEqual([]);
    const slugs = BIS_QCO_CATEGORIES.default.map((q) => q.slug);
    expect(slugs).toEqual(
      expect.arrayContaining([
        'cement',
        'steel-bars',
        'wires-cables',
        'plywood-boards',
        'lighting',
      ]),
    );
    expect(BIS_QCO_CATEGORIES).toMatchObject({ approval: 'two', public: false });
    expect(BIS_QCO_CATEGORIES.help).toContain('CA/lawyer to confirm');
  });
});

describe('a BIS number (I4)', () => {
  const today = '2026-11-27';
  it('fits its scheme and is in force on the day', () => {
    const ok = { bisNumber: 'CM/L-7600012345', bisValidUntil: '2027-01-01' };
    expect(bisProblems(ok, 'licence', today)).toEqual([]);
    expect(bisProblems(ok, 'registration', today)[0]!.code).toBe('bis_missing');
    expect(bisProblems({ ...ok, bisValidUntil: '2026-11-26' }, 'licence', today)[0]!.code).toBe(
      'bis_expired',
    );
    expect(bisProblems({ ...ok, bisValidUntil: today }, 'licence', today)).toEqual([]);
    expect(bisProblems({ bisNumber: null, bisValidUntil: null }, 'licence', today)).toHaveLength(1);
  });

  it('never takes a number that is not the scheme’s shape (property)', () => {
    fc.assert(
      fc.property(fc.string({ maxLength: 30 }), (number) => {
        const problems = bisProblems(
          { bisNumber: number, bisValidUntil: '2099-01-01' },
          'licence',
          today,
        );
        expect(problems.length === 0).toBe(BIS_NUMBER.licence.test(number));
      }),
    );
  });
});
