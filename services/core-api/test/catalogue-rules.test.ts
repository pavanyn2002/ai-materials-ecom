// Catalogue rules without a database (docs/design/catalogue.md I1–I4, I6, I7).
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  ancestry,
  attributeProblems,
  definitionProblems,
  effectiveCategory,
  isGtin,
  istDate,
  productProblems,
  qualityScore,
  SEED_CATEGORIES,
  valueProblem,
  type AttributeDef,
  type CategoryNode,
  type EffectiveCategory,
  type ProductDraft,
} from '../src/modules/catalogue';

const def = (over: Partial<AttributeDef> & Pick<AttributeDef, 'key'>): AttributeDef => ({
  label: over.key,
  type: 'text',
  level: 'product',
  required: true,
  facet: false,
  ...over,
});

const finish = def({ key: 'finish', type: 'enum', options: ['matt', 'glossy'], level: 'variant' });
const size = def({ key: 'size', level: 'variant' });
const material = def({ key: 'material', type: 'enum', options: ['ceramic', 'vitrified'] });
const room = def({
  key: 'room',
  type: 'multi_enum',
  options: ['bath', 'kitchen'],
  required: false,
});

const node = (over: Partial<CategoryNode> & Pick<CategoryNode, 'id'>): CategoryNode => ({
  parentId: null,
  status: 'active',
  attributes: [],
  legalMetrology: false,
  bisScheme: null,
  bisStandard: null,
  ...over,
});

const tiles: EffectiveCategory = {
  attributes: [material, room, finish, size],
  legalMetrology: false,
  bis: null,
  active: true,
};

const variant = {
  sku: 'KAJ-STAT-600',
  attributes: { finish: 'glossy', size: '600 x 600' },
  gtin: '8901234567890',
  mrpPaise: 150_000n,
  netQuantity: '1.440',
  netQuantityUnit: 'm2' as const,
};

const product: ProductDraft = {
  title: 'Vitrified floor tile, Statuario',
  brand: 'Kajaria',
  description: 'x'.repeat(150),
  hsn: '690721',
  attributes: { material: 'vitrified', room: ['bath'] },
  imageIds: [],
  genericName: 'Floor tile',
  manufacturerName: 'Kajaria Ceramics Ltd',
  manufacturerAddress: 'Plot 1, Industrial Area, Morbi, Gujarat',
  countryOfOrigin: 'IN',
  importerName: null,
  importerAddress: null,
  consumerCare: '1800-000-0000',
  bisNumber: null,
  bisValidUntil: null,
  variants: [variant],
};

const codes = (p: ProductDraft, c: EffectiveCategory = tiles) =>
  productProblems(p, c, '2026-10-14').map((x) => `${x.field}:${x.code}`);

describe('category schemas (I6)', () => {
  it('merge attributes and rules along the ancestry, nearest BIS scheme first', () => {
    const root = node({
      id: 'a',
      attributes: [material],
      bisScheme: 'licence',
      bisStandard: 'IS 303',
    });
    const mid = node({ id: 'b', parentId: 'a', legalMetrology: true });
    const leaf = node({
      id: 'c',
      parentId: 'b',
      attributes: [finish],
      bisScheme: 'registration',
      bisStandard: 'IS 16102',
    });
    const byId = new Map([root, mid, leaf].map((n) => [n.id, n]));
    const chain = ancestry(byId, 'c');
    expect(chain.map((n) => n.id)).toEqual(['a', 'b', 'c']);
    expect(effectiveCategory(chain)).toEqual({
      attributes: [material, finish],
      legalMetrology: true,
      bis: { scheme: 'registration', standard: 'IS 16102' },
      active: true,
    });
    expect(effectiveCategory(ancestry(byId, 'b')).bis).toEqual({
      scheme: 'licence',
      standard: 'IS 303',
    });
    expect(effectiveCategory([{ ...root, status: 'archived' }, mid]).active).toBe(false);
    expect(() => ancestry(byId, 'zz')).toThrow(/not found/);
    const loop = new Map([
      ['x', node({ id: 'x', parentId: 'y' })],
      ['y', node({ id: 'y', parentId: 'x' })],
    ]);
    expect(() => ancestry(loop, 'x')).toThrow(/deeper/);
  });

  it('refuse bad keys, duplicates, inherited keys and malformed options', () => {
    const problems = definitionProblems(
      [
        def({ key: 'Bad Key' }),
        def({ key: 'size' }),
        def({ key: 'size' }),
        def({ key: 'material' }),
        def({ key: 'kind', type: 'enum', options: [] }),
        def({ key: 'tone', type: 'enum', options: ['a', 'a'] }),
        def({ key: 'note', options: ['x'] }),
        def({ key: 'label', unit: 'mm' }),
      ],
      new Set(['material']),
    );
    expect(problems.map((p) => `${p.field}:${p.code}`)).toEqual([
      'attributes.Bad Key:key_invalid',
      'attributes.size:key_duplicate',
      'attributes.material:key_inherited',
      'attributes.kind:options_invalid',
      'attributes.tone:options_invalid',
      'attributes.note:options_invalid',
      'attributes.label:unit_invalid',
    ]);
    const many = Array.from({ length: 61 }, (_, i) => def({ key: `k${i}` }));
    expect(definitionProblems(many, new Set()).map((p) => p.code)).toEqual(['too_many']);
    expect(definitionProblems([material, finish, room], new Set())).toEqual([]);
  });

  it('seed a valid tree', () => {
    for (const category of SEED_CATEGORIES) {
      expect(definitionProblems(category.attributes, new Set()), category.slug).toEqual([]);
    }
  });
});

describe('attribute values (I1)', () => {
  it('check each type', () => {
    expect(valueProblem(def({ key: 't' }), '  ')).toMatch(/text/);
    expect(valueProblem(def({ key: 't' }), 'ok')).toBeNull();
    expect(valueProblem(def({ key: 'n', type: 'number' }), '3')).toMatch(/number/);
    expect(valueProblem(def({ key: 'n', type: 'number' }), 3.5)).toBeNull();
    expect(valueProblem(def({ key: 'b', type: 'boolean' }), 'yes')).toMatch(/yes or no/);
    expect(valueProblem(def({ key: 'b', type: 'boolean' }), false)).toBeNull();
    expect(valueProblem(material, 'marble')).toMatch(/ceramic, vitrified/);
    expect(valueProblem(room, ['bath', 'bath'])).toMatch(/one or more/);
    expect(valueProblem(room, [])).toMatch(/one or more/);
    expect(valueProblem(room, ['bath', 'kitchen'])).toBeNull();
  });

  it('report missing, mistyped and unknown keys, naming the level a key belongs to', () => {
    const values = { room: 'bath', size: 'x', foo: 1 };
    const found = attributeProblems(tiles.attributes, 'product', values, 'a.');
    expect(found.map((p) => `${p.field}:${p.code}`)).toEqual([
      'a.material:attribute_missing',
      'a.room:attribute_invalid',
      'a.size:attribute_unknown',
      'a.foo:attribute_unknown',
    ]);
    expect(found[2]?.message).toBe('size is set per variant.');
  });
});

describe('products (I1–I4)', () => {
  it('accept a complete product', () => {
    expect(codes(product)).toEqual([]);
  });

  it('refuse a variant without its required attributes, and duplicate variants', () => {
    const twin = { ...variant, sku: 'KAJ-STAT-601' };
    const bare = { ...variant, sku: 'KAJ-STAT-602', attributes: { finish: 'matt' } };
    expect(codes({ ...product, variants: [variant, twin, bare] })).toEqual([
      'variants.KAJ-STAT-602.attributes.size:attribute_missing',
      'variants.KAJ-STAT-601:variant_duplicate',
    ]);
    expect(codes({ ...product, variants: [] })).toEqual(['variants:variants_missing']);
    expect(codes({ ...product, variants: [{ ...variant, gtin: '8901234567897' }] })).toEqual([
      'variants.KAJ-STAT-600.gtin:gtin_invalid',
    ]);
    expect(codes(product, { ...tiles, active: false })).toEqual(['categoryId:category_archived']);
  });

  it('need the Legal Metrology declarations for packaged goods, and the importer for imports', () => {
    const packaged = { ...tiles, legalMetrology: true };
    expect(codes(product, packaged)).toEqual([]);
    const bare: ProductDraft = {
      ...product,
      genericName: ' ',
      manufacturerName: null,
      manufacturerAddress: null,
      consumerCare: null,
      countryOfOrigin: 'IT',
      variants: [{ ...variant, mrpPaise: null, netQuantity: '0', netQuantityUnit: null }],
    };
    expect(codes(bare, packaged)).toEqual([
      'genericName:declaration_missing',
      'manufacturerName:declaration_missing',
      'manufacturerAddress:declaration_missing',
      'consumerCare:declaration_missing',
      'importerName:declaration_missing',
      'importerAddress:declaration_missing',
      'variants.KAJ-STAT-600.mrpPaise:declaration_missing',
      'variants.KAJ-STAT-600.netQuantity:declaration_missing',
    ]);
    expect(codes({ ...bare, countryOfOrigin: null }, packaged)).toContain(
      'countryOfOrigin:declaration_missing',
    );
  });

  it('need a valid BIS number of the scheme, in date, under a Quality Control Order', () => {
    const qco = { ...tiles, bis: { scheme: 'licence' as const, standard: 'IS 303' } };
    expect(codes(product, qco)).toEqual(['bisNumber:bis_missing']);
    expect(codes({ ...product, bisNumber: 'R-12345678' }, qco)).toEqual(['bisNumber:bis_missing']);
    const licensed = { ...product, bisNumber: 'CM/L-1234567', bisValidUntil: '2026-10-13' };
    expect(codes(licensed, qco)).toEqual(['bisValidUntil:bis_expired']);
    expect(codes({ ...licensed, bisValidUntil: '2026-10-14' }, qco)).toEqual([]);
    const crs = { ...tiles, bis: { scheme: 'registration' as const, standard: 'IS 16102' } };
    const registered = { ...product, bisNumber: 'R-12345678', bisValidUntil: '2027-01-01' };
    expect(codes(registered, crs)).toEqual([]);
  });
});

describe('GTIN check digits', () => {
  it('validate EAN-8, UPC-A, EAN-13 and GTIN-14', () => {
    const valid = ['96385074', '036000291452', '8901234567890', '18901234567897'];
    expect(valid.map(isGtin)).toEqual([true, true, true, true]);
    const invalid = ['96385075', '8901234567897', '123', 'abcdefghijklm'];
    expect(invalid.map(isGtin)).toEqual([false, false, false, false]);
  });
});

describe('quality score (I7)', () => {
  it('explains each deduction', () => {
    const shade = def({ key: 'shade', required: false });
    const optional = { ...tiles, attributes: [...tiles.attributes, shade] };
    const weak: ProductDraft = {
      ...product,
      brand: '',
      description: 'short',
      title: 'Tile',
      variants: [{ ...variant, gtin: null }],
    };
    const { score, deductions } = qualityScore(weak, optional, 1);
    expect(deductions.map((d) => [d.code, d.points])).toEqual([
      ['few_images', 10],
      ['short_description', 10],
      ['no_brand', 5],
      ['title_length', 5],
      ['optional_attributes', 3],
      ['no_barcode', 5],
    ]);
    expect(deductions.find((d) => d.code === 'optional_attributes')?.message).toBe(
      'Fill in: shade.',
    );
    expect(score).toBe(62);
    expect(qualityScore(product, tiles, 3)).toEqual({ score: 100, deductions: [] });
    expect(qualityScore(product, tiles, 0).deductions[0]).toMatchObject({
      code: 'no_images',
      points: 30,
    });
    // The thresholds the settings give (configuration.md S3).
    expect(
      qualityScore(product, tiles, 3, { minDescription: 120, goodImages: 5 }).deductions,
    ).toEqual([{ code: 'few_images', points: 10, message: 'Add 2 more photos.' }]);
  });

  it('is 100 minus the sum of its deductions, never below 0, each with a reason', () => {
    const draft = fc.record({
      title: fc.string({ maxLength: 150 }),
      brand: fc.string({ maxLength: 5 }),
      description: fc.string({ maxLength: 200 }),
      images: fc.nat(6),
      optionalCount: fc.nat(12),
      withGtin: fc.boolean(),
    });
    fc.assert(
      fc.property(draft, ({ title, brand, description, images, optionalCount, withGtin }) => {
        const extra = Array.from({ length: optionalCount }, (_, i) =>
          def({ key: `o${i}`, required: false }),
        );
        const category = { ...tiles, attributes: [...tiles.attributes, ...extra] };
        const variants = [{ ...variant, gtin: withGtin ? variant.gtin : null }];
        const { score, deductions } = qualityScore(
          { ...product, title, brand, description, variants },
          category,
          images,
        );
        const total = deductions.reduce((sum, d) => sum + d.points, 0);
        expect(score).toBe(Math.max(0, 100 - total));
        for (const d of deductions) {
          expect(d.points).toBeGreaterThan(0);
          expect(d.message.length).toBeGreaterThan(0);
        }
      }),
    );
  });
});

describe('dates', () => {
  it('uses the date in India', () => {
    expect(istDate(new Date('2026-10-13T18:29:00Z'))).toBe('2026-10-13');
    expect(istDate(new Date('2026-10-13T18:30:00Z'))).toBe('2026-10-14');
  });
});
