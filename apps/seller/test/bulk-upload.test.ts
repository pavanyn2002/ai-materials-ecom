// The bulk upload in the browser (seller-hub.md §4.1, S5): reading the seller's file into rows,
// every problem it can see without the catalogue, the report joining core-api's answer to the
// seller's own lines, its CSV, and the template per category.
import { describe, expect, it } from 'vitest';
import {
  buildReport,
  cells,
  columnKey,
  hasChanges,
  MAX_ROWS,
  readUpload,
  reportCell,
  reportCsv,
  sendable,
  type UploadResult,
} from '../src/lib/bulk-upload';
import {
  attributeGuide,
  templateColumns,
  templateCsv,
  templateFileName,
} from '../src/lib/template';

const HEADER = 'seller_sku,sku,gtin,brand,model,size,location_code,price,mrp,stock';

describe('reading the file', () => {
  it('reads a CSV row by row onto its own line numbers, blank lines skipped', () => {
    const file = readUpload(
      [
        HEADER,
        'K-1,TILE-EG-600,,,,600 x 600 mm,BLR-1,"1,200",1500,40',
        '',
        'K-2,,8901234567890,,,,BLR-1,1500,,',
        'K-3,,,Kajaria,Eternity Grey,600x600,blr-1,1100,,',
      ].join('\r\n'),
    );
    expect(file.problems).toEqual([]);
    expect(file.attributeColumns).toEqual(['size']);
    expect(sendable(file)).toEqual([
      {
        line: 2,
        sellerSku: 'K-1',
        sku: 'TILE-EG-600',
        attributes: { size: '600 x 600 mm' },
        locationCode: 'BLR-1',
        price: '1,200',
        mrp: '1500',
        stock: '40',
      },
      {
        line: 4,
        sellerSku: 'K-2',
        gtin: '8901234567890',
        attributes: {},
        locationCode: 'BLR-1',
        price: '1500',
      },
      {
        line: 5,
        sellerSku: 'K-3',
        brand: 'Kajaria',
        model: 'Eternity Grey',
        attributes: { size: '600x600' },
        locationCode: 'blr-1',
        price: '1100',
      },
    ]);
    expect(file.rows.map((r) => r.label)).toEqual([
      'TILE-EG-600',
      '8901234567890',
      'Kajaria Eternity Grey',
    ]);
  });

  it('reads tab-separated text pasted from a spreadsheet, headers in any case, with aliases', () => {
    const file = readUpload(
      `${String.fromCharCode(0xfeff)}Barcode\tLocation\tPrice\tLow stock\n8901234567890\tBLR-1\t99.5\t5\n`,
    );
    expect(file.problems).toEqual([]);
    expect(sendable(file)).toEqual([
      {
        line: 2,
        gtin: '8901234567890',
        attributes: {},
        locationCode: 'BLR-1',
        price: '99.5',
        lowStockAt: '5',
      },
    ]);
  });

  it('names each row’s own problems and does not send that row', () => {
    const file = readUpload(
      [
        'sku,location_code,price',
        'TILE-1,,1200',
        'TILE-2,BLR-1,',
        `${'X'.repeat(41)},BLR-1,1`,
        'TILE-4,BLR-1,1,extra',
        'TILE-5,BLR-1,1,',
      ].join('\n'),
    );
    expect(file.rows.map((r) => [r.line, r.problems.map((p) => p.code)])).toEqual([
      [2, ['location_missing']],
      [3, ['price_missing']],
      [4, ['too_long']],
      [5, ['row_too_long']],
      [6, []],
    ]);
    expect(sendable(file).map((r) => r.line)).toEqual([6]);
  });

  it('refuses a file it cannot use, whole, with the reason', () => {
    const code = (text: string) => readUpload(text).problems.map((p) => p.code);
    expect(code('')).toEqual(['empty']);
    expect(code('sku,location_code,price')).toEqual(['no_rows']);
    expect(code('sku,price\nA,1')).toEqual(['missing_column']);
    expect(code('location_code,price,size\nBLR,1,2')).toEqual(['missing_column']);
    expect(code('brand,location_code,price\nX,BLR,1')).toEqual(['missing_column']);
    expect(code('sku,sku,location_code,price\nA,A,B,1')).toEqual(['duplicate_column']);
    expect(code('sku,1st,location_code,price\nA,1,B,1')).toEqual(['column_invalid']);
    expect(code('sku,,location_code,price\nA,1,B,1')).toEqual(['column_invalid']);
    const many = `sku,location_code,price,${Array.from({ length: 61 }, (_, i) => `a${i}`).join(',')}\nA,B,1`;
    expect(code(many)).toEqual(['too_many_columns']);
    const rows = Array.from({ length: MAX_ROWS + 1 }, (_, i) => `S-${i},BLR,1`);
    expect(code(['sku,location_code,price', ...rows].join('\n'))).toEqual(['too_many_rows']);
    expect(code(`sku,location_code,price\n${'A'.repeat(300 * 1024)}`)).toEqual(['too_large']);
  });

  it('splits cells honouring quotes and names columns as keys', () => {
    expect(cells('a,"b, c","say ""hi""" , d', ',')).toEqual(['a', 'b, c', 'say "hi"', 'd']);
    expect(columnKey(' Low Stock At ')).toBe('low_stock_at');
    expect(columnKey('EAN')).toBe('gtin');
    expect(columnKey('Size (mm)')).toBe('size_mm');
    expect(columnKey('your SKU')).toBe('seller_sku');
  });
});

const result = (over: Partial<UploadResult> & { line: number }): UploadResult => ({
  matchedBy: 'sku',
  sku: 'TILE-1',
  title: 'Tile',
  outcome: 'create',
  offerId: null,
  problems: [],
  ...over,
});

describe('the report', () => {
  const file = readUpload(
    [
      'seller_sku,sku,location_code,price',
      'A,TILE-1,BLR-1,1',
      'B,TILE-2,,1',
      'C,NOPE,BLR-1,1',
      'D,TILE-3,BLR-1,1',
      'E,TILE-4,BLR-1,1',
      'F,TILE-5,BLR-1,1',
    ].join('\n'),
  );

  it("keeps every row on its line, with core-api's answer or its own problems", () => {
    const report = buildReport(file, [
      result({ line: 2 }),
      result({
        line: 4,
        outcome: 'unmatched',
        matchedBy: null,
        sku: null,
        title: null,
        problems: [{ field: 'sku', code: 'sku_unknown', message: 'NOPE is not our SKU.' }],
      }),
      result({ line: 5, outcome: 'update' }),
      result({ line: 6, outcome: 'unchanged' }),
      result({
        line: 7,
        outcome: 'failed',
        problems: [{ field: 'price', code: 'price_invalid', message: 'Bad.' }],
      }),
    ]);
    expect(report.rows.map((r) => [r.line, r.sellerSku, r.outcome])).toEqual([
      [2, 'A', 'create'],
      [3, 'B', 'not_sent'],
      [4, 'C', 'unmatched'],
      [5, 'D', 'update'],
      [6, 'E', 'unchanged'],
      [7, 'F', 'failed'],
    ]);
    expect(report.rows[1]?.problems.map((p) => p.code)).toEqual(['location_missing']);
    expect(report.counts).toEqual({ create: 1, update: 1, unchanged: 1, failed: 2, unmatched: 1 });
    expect(hasChanges(report)).toBe(true);
    const applied = buildReport(file, [
      result({ line: 2, outcome: 'created' }),
      result({ line: 5, outcome: 'updated' }),
    ]);
    expect(applied.counts).toMatchObject({ create: 1, update: 1 });
  });

  it('has nothing to apply when every row is unchanged or refused', () => {
    const report = buildReport(file, [result({ line: 2, outcome: 'unchanged' })]);
    expect(hasChanges(report)).toBe(false);
  });

  it('downloads as a CSV a spreadsheet cannot run as formulas', () => {
    const report = buildReport(readUpload('sku,location_code,price\nTILE-1,BLR-1,1'), [
      result({
        line: 2,
        title: '=HYPERLINK("x")',
        problems: [
          { field: 'a', code: 'a', message: 'One, two.' },
          { field: 'b', code: 'b', message: 'Three.' },
        ],
      }),
    ]);
    expect(reportCsv(report).split('\r\n')).toEqual([
      'line,seller_sku,you_gave,outcome,matched_by,sku,product,problems',
      `2,,TILE-1,create,sku,TILE-1,"'=HYPERLINK(""x"")","One, two. | Three."`,
    ]);
    expect(reportCell('+1')).toBe("'+1");
    expect(reportCell('-2')).toBe("'-2");
    expect(reportCell('@a')).toBe("'@a");
    expect(reportCell('line\nbreak')).toBe('"line\nbreak"');
    expect(reportCell('plain')).toBe('plain');
  });
});

describe('the template', () => {
  const template = {
    category: { id: 'cat_1', name: 'Tiles & Stone', slug: 'tiles', active: true, leaf: true },
    attributes: [
      { key: 'size', label: 'Size', type: 'text', unit: 'mm', options: null, required: true },
      {
        key: 'finish',
        label: 'Finish',
        type: 'enum',
        unit: null,
        options: ['matt', 'glossy'],
        required: true,
      },
    ],
  };

  it('puts the keys first, the attributes next and the offer last', () => {
    expect(templateColumns(template)).toEqual([
      'seller_sku', 'sku', 'gtin', 'brand', 'model', 'size', 'finish',
      'location_code', 'price', 'mrp', 'stock', 'lead_days', 'min_quantity', 'max_quantity',
      'unit', 'low_stock_at', 'status',
    ]); // prettier-ignore
    expect(templateCsv(template)).toMatch(
      /^seller_sku,sku,gtin,brand,model,size,finish,location_code,.*,status\r\n$/,
    );
    expect(templateFileName(template)).toBe('tiles-template.csv');
    expect(templateFileName({ category: { ...template.category, slug: '' } })).toBe(
      'category-template.csv',
    );
  });

  it('reads back as a file with the attribute columns', () => {
    const file = readUpload(`${templateCsv(template)}S-1,,,,,600,matt,BLR-1,10,,,,,,,,`);
    expect(file.problems).toEqual([]);
    expect(file.attributeColumns).toEqual(['size', 'finish']);
    expect(sendable(file)[0]?.attributes).toEqual({ size: '600', finish: 'matt' });
  });

  it("explains an attribute's unit and choices", () => {
    expect(attributeGuide(template.attributes[0]!)).toMatch(/^Size in mm\. Chooses/);
    expect(attributeGuide(template.attributes[1]!)).toMatch(/^Finish: one of matt, glossy\./);
  });
});
