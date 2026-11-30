// Seller Hub's pure rules in the network module (docs/design/seller-hub.md S2–S4): the category
// approval's state machine and coverage, and the bulk upload's matcher (SKU, then GTIN, then brand
// and model narrowed by attributes) and the sync file it writes.
import { describe, expect, it } from 'vitest';
import {
  CATEGORY_APPROVAL,
  coversCategory,
  csvCell,
  DECISION_STATUS,
  gtinOf,
  indexCandidates,
  isOpenOrApproved,
  lookupKeys,
  matchRow,
  narrow,
  normalise,
  syncFile,
  type CanonicalVariant,
  type CategoryApprovalStatus,
  type UploadRow,
} from '../src/modules/network';

const variant = (over: Partial<CanonicalVariant> & { sku: string }): CanonicalVariant => ({
  variantId: `var_${over.sku}`,
  gtin: null,
  productId: 'prd_tile',
  title: 'Eternity Grey',
  brand: 'Kajaria',
  model: null,
  attributes: {},
  categoryId: 'cat_tiles',
  categoryPath: ['cat_tiles', 'cat_materials'],
  available: true,
  ...over,
});

const MATT_600 = variant({
  sku: 'TILE-EG-600',
  gtin: '8901234567890',
  attributes: { size: '600 x 600 mm', finish: 'matt' },
});
const MATT_800 = variant({
  sku: 'TILE-EG-800',
  gtin: '8901234567906',
  attributes: { size: '800 x 800 mm', finish: 'matt' },
});
const GLOSSY_600 = variant({
  sku: 'TILE-EG-600G',
  attributes: { size: '600 x 600 mm', finish: 'glossy' },
});
const ADHESIVE = variant({
  sku: 'ADH-20',
  gtin: '8901234567913',
  productId: 'prd_adh',
  title: 'Tile Adhesive 20 kg',
  brand: 'Roff',
  model: 'NF 21',
  categoryId: 'cat_adhesives',
  categoryPath: ['cat_adhesives', 'cat_materials'],
});
const OLD = variant({ sku: 'OLD-TILE-1', productId: 'prd_old', title: 'Old', available: false });
const index = indexCandidates([MATT_600, MATT_800, GLOSSY_600, ADHESIVE, OLD]);

const row = (over: Partial<UploadRow>): UploadRow => ({
  line: 2,
  attributes: {},
  locationCode: 'BLR-1',
  price: '1200',
  ...over,
});

describe('the category approval (§3)', () => {
  it('lets the seller ask again after a refusal, a withdrawal or a revocation', () => {
    for (const from of ['rejected', 'withdrawn', 'revoked'] as const) {
      expect(CATEGORY_APPROVAL.can(from, 'requested'), from).toBe(true);
    }
  });

  it('moves only as declared', () => {
    const allowed: [CategoryApprovalStatus, CategoryApprovalStatus][] = [
      ['requested', 'approved'],
      ['requested', 'rejected'],
      ['requested', 'withdrawn'],
      ['approved', 'revoked'],
      ['approved', 'withdrawn'],
      ['rejected', 'requested'],
      ['withdrawn', 'requested'],
      ['revoked', 'requested'],
    ];
    for (const from of CATEGORY_APPROVAL.states) {
      for (const to of CATEGORY_APPROVAL.states) {
        const declared = allowed.some(([a, b]) => a === from && b === to);
        expect(CATEGORY_APPROVAL.can(from, to), `${from} → ${to}`).toBe(declared);
      }
    }
    expect(() => CATEGORY_APPROVAL.assert('rejected', 'approved')).toThrow(/Cannot move/);
  });

  it("maps Ops' decisions and knows what asking again leaves alone", () => {
    expect(DECISION_STATUS).toEqual({
      approve: 'approved',
      reject: 'rejected',
      revoke: 'revoked',
    });
    expect(isOpenOrApproved('requested')).toBe(true);
    expect(isOpenOrApproved('approved')).toBe(true);
    expect(isOpenOrApproved('revoked')).toBe(false);
  });

  it('covers a category and everything below it (S2)', () => {
    const approved = new Set(['cat_materials']);
    expect(coversCategory(approved, ['cat_tiles', 'cat_materials'])).toBe(true);
    expect(coversCategory(approved, ['cat_lighting'])).toBe(false);
    expect(coversCategory(new Set(['cat_tiles']), ['cat_adhesives', 'cat_materials'])).toBe(false);
    expect(coversCategory(new Set(), [])).toBe(false);
  });
});

describe('normalising and reading keys', () => {
  it('ignores case, spaces and punctuation, and reads × as x', () => {
    expect(normalise('600 × 600 mm')).toBe('600x600mm');
    expect(normalise('Eternity-Grey')).toBe(normalise('eternity grey'));
    expect(normalise('1.5 mm')).toBe('1.5mm');
  });

  it('reads GTINs of 8, 12, 13 and 14 digits, with spaces or hyphens', () => {
    expect(gtinOf('8901234 567890')).toBe('8901234567890');
    expect(gtinOf('1234-5678')).toBe('12345678');
    expect(gtinOf('123')).toBeNull();
    expect(gtinOf('89012345678901234')).toBeNull();
    expect(gtinOf('ABCDEFGH')).toBeNull();
  });

  it('asks the catalogue for each key once, brands normalised', () => {
    expect(
      lookupKeys([
        row({ sku: ' tile-eg-600 ' }),
        row({ sku: 'TILE-EG-600', gtin: '8901234567890' }),
        row({ gtin: 'bad' }),
        row({ brand: 'Kajaria ', model: 'Eternity Grey' }),
        row({ brand: 'Roff' }),
      ]),
    ).toEqual({ skus: ['TILE-EG-600'], gtins: ['8901234567890'], brands: ['kajaria'] });
  });
});

describe('matching a row (S4)', () => {
  it('matches by SKU first, whatever its case', () => {
    expect(matchRow(row({ sku: 'tile-eg-600' }), index)).toMatchObject({
      kind: 'matched',
      by: 'sku',
      variant: { sku: 'TILE-EG-600' },
    });
  });

  it('falls back to the GTIN when the SKU is not ours', () => {
    expect(matchRow(row({ sku: 'MY-OWN-CODE', gtin: '8901234567906' }), index)).toMatchObject({
      kind: 'matched',
      by: 'gtin',
      variant: { sku: 'TILE-EG-800' },
    });
  });

  it('matches by brand and model, narrowed by the attribute cells', () => {
    const glossy = row({
      brand: 'KAJARIA',
      model: 'eternity-grey',
      attributes: { size: '600x600 mm', finish: 'Glossy' },
    });
    expect(matchRow(glossy, index)).toMatchObject({
      kind: 'matched',
      by: 'brand_model',
      variant: { sku: 'TILE-EG-600G' },
    });
    // The model attribute, or the title with the brand in front, name the product too.
    expect(matchRow(row({ brand: 'Roff', model: 'NF-21' }), index)).toMatchObject({
      variant: { sku: 'ADH-20' },
    });
    expect(matchRow(row({ brand: 'Roff', model: 'Roff Tile Adhesive 20kg' }), index)).toMatchObject(
      { variant: { sku: 'ADH-20' } },
    );
  });

  it('reports several variants with the cells that would choose one', () => {
    const outcome = matchRow(
      row({ brand: 'Kajaria', model: 'Eternity Grey', attributes: { size: '600 x 600 mm' } }),
      index,
    );
    expect(outcome).toEqual({
      kind: 'unmatched',
      problems: [
        {
          field: 'model',
          code: 'ambiguous',
          message:
            'This brand and model name 2 variants of Eternity Grey; fill finish to choose one.',
        },
      ],
    });
    const wide = matchRow(row({ brand: 'Kajaria', model: 'Eternity Grey' }), index);
    expect(wide.kind === 'unmatched' && wide.problems[0]?.message).toMatch(
      /3 variants .* fill finish, size/,
    );
  });

  it('never guesses: unknown keys, no keys and a bad GTIN are reported', () => {
    expect(matchRow(row({ sku: 'NOPE-1' }), index)).toEqual({
      kind: 'unmatched',
      problems: [{ field: 'sku', code: 'sku_unknown', message: 'NOPE-1 is not our SKU.' }],
    });
    expect(matchRow(row({}), index)).toMatchObject({
      kind: 'unmatched',
      problems: [{ code: 'no_keys' }],
    });
    expect(matchRow(row({ gtin: '123' }), index)).toMatchObject({
      kind: 'unmatched',
      problems: [{ code: 'gtin_invalid' }, { code: 'no_keys' }],
    });
    expect(matchRow(row({ gtin: '00000000' }), index)).toMatchObject({
      problems: [{ code: 'gtin_unknown' }],
    });
    expect(matchRow(row({ brand: 'Kajaria', model: 'Nowhere' }), index)).toMatchObject({
      problems: [{ code: 'no_match', message: 'No product of ours is Kajaria Nowhere.' }],
    });
    // Named, but no variant has these details.
    const none = matchRow(
      row({ brand: 'Kajaria', model: 'Eternity Grey', attributes: { size: '300x300' } }),
      index,
    );
    expect(none).toMatchObject({ problems: [{ code: 'no_match' }] });
    expect(none.kind === 'unmatched' && none.problems[0]?.message).toMatch(/with these details/);
  });

  it('refuses a SKU whose barcode names another product, and an unavailable variant', () => {
    expect(matchRow(row({ sku: 'TILE-EG-600', gtin: '8901234567913' }), index)).toMatchObject({
      kind: 'refused',
      by: 'sku',
      problems: [{ code: 'keys_disagree', field: 'gtin' }],
    });
    // A barcode the catalogue does not know cannot disagree.
    expect(matchRow(row({ sku: 'TILE-EG-600', gtin: '00000000' }), index).kind).toBe('matched');
    expect(matchRow(row({ sku: 'OLD-TILE-1' }), index)).toMatchObject({
      kind: 'refused',
      problems: [{ code: 'variant_unavailable' }],
    });
    // Unavailable variants never match by brand and model.
    expect(matchRow(row({ brand: 'Kajaria', model: 'Old' }), index).kind).toBe('unmatched');
  });

  it('narrows only on cells given and attributes the variant has', () => {
    expect(narrow([MATT_600, ADHESIVE], { size: '', colour: 'grey' })).toHaveLength(2);
    expect(narrow([MATT_600, MATT_800], { size: '800×800MM' })).toEqual([MATT_800]);
    const listed = variant({ sku: 'MULTI', attributes: { room: ['kitchen', 'bath'] } });
    expect(narrow([listed], { room: 'Bath' })).toEqual([listed]);
    expect(narrow([listed], { room: 'garden' })).toEqual([]);
  });
});

describe('the sync file', () => {
  it('quotes cells with commas or quotes', () => {
    expect(csvCell('1,200.50')).toBe('"1,200.50"');
    expect(csvCell('say "hi"')).toBe('"say ""hi"""');
    expect(csvCell('BLR-1')).toBe('BLR-1');
  });

  it("writes R1-12's columns with the canonical SKU, one row a line in order", () => {
    const file = syncFile([
      { row: row({ price: ' 1,200 ', stock: '40', status: 'active' }), sku: 'TILE-EG-600' },
      { row: row({ locationCode: 'MYS-1', price: '99.5', mrp: '120' }), sku: 'ADH-20' },
    ]);
    expect(file.split('\n')).toEqual([
      'sku,location_code,price,mrp,stock,lead_days,min_quantity,max_quantity,unit,low_stock_at,status',
      'TILE-EG-600,BLR-1,"1,200",,40,,,,,,active',
      'ADH-20,MYS-1,99.5,120,,,,,,,',
    ]);
  });
});
