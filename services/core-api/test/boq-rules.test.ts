// BOQ imports' pure rules (docs/design/boq.md): words and stop words, sizes, scoring and the
// thresholds (§5), quantity conversion (B4) and its working, the AI's answer (B3) and the machine
// (§3); TD-02's provenance and review (B6, B7): quantities written ambiguously, headings, a
// workbook's number cells, duplicates in one room (not across rooms), corrections, resumable
// batches, and what holds a row out of the cart; B9: a PDF's draft rows as the AI read them.
import { AppError } from '@platform/kernel';
import { describe, expect, it } from 'vitest';
import {
  aiChoices,
  batchStart,
  BOQ,
  BOQ_PDF_EXTRACT_PROMPT,
  pdfDraftRows,
  checkBatch,
  checkBoqRows,
  conversionDetail,
  convert,
  correctRow,
  decide,
  heldBack,
  readQuantity,
  readRowInput,
  withDuplicates,
  sameBatch,
  MAX_ROW_WORDS,
  normaliseSize,
  rank,
  scoreOf,
  sizeOf,
  skuTokens,
  wordsOf,
  type AiRow,
  type BoqRow,
  type BoqVariant,
} from '../src/modules/commerce';

const variant = (over: Partial<BoqVariant> = {}): BoqVariant => ({
  variantId: 'var_1',
  sku: 'TILE-1',
  productId: 'prd_1',
  productSlug: 'tile',
  title: 'Glossy vitrified floor tile',
  brand: 'Kajaria',
  categoryNames: ['Materials', 'Tiles'],
  attributes: { size: '600x600 mm', colour: 'Beige' },
  attributeUnits: {},
  coverage: null,
  packLitres: null,
  ...over,
});

const codeOf = (fn: () => unknown) => {
  try {
    fn();
  } catch (error) {
    return error instanceof AppError ? error.code : String(error);
  }
  return null;
};

describe('words and sizes (§5.2, §5.3)', () => {
  it('keeps words of three letters or more, stemmed, without stop words', () => {
    expect(wordsOf('Supply & fixing of Vitrified tiles, 2 nos, WC and the basins')).toEqual([
      'vitrified',
      'tile',
      'basin',
    ]);
    expect(wordsOf('Wire brushes, 4 boxes')).toEqual(['wire', 'brush']);
  });

  it('searches a row by its first eight significant words only (§5.2)', () => {
    const long = 'alpha bravo charlie delta echo foxtrot golf hotel india juliet kilo';
    expect(wordsOf(long)).toEqual(long.split(' ').slice(0, MAX_ROW_WORDS));
    expect(MAX_ROW_WORDS).toBe(8);
  });

  it('normalises sizes and reads one written in the item', () => {
    expect(normaliseSize('600 × 600 mm')).toBe('600x600mm');
    expect(normaliseSize('20 Ltrs')).toBe('20l');
    expect(sizeOf({ item: 'Floor tile', size: ' 600 X 600 MM ' })).toBe('600x600mm');
    expect(sizeOf({ item: 'Floor tile 800x800mm glossy', size: '' })).toBe('800x800mm');
    expect(sizeOf({ item: 'Basin mixer' })).toBeNull();
  });

  it('finds SKUs among the item words', () => {
    expect(skuTokens('Grey floor tile (TILE-600-GRY), qty 4')).toEqual(['TILE-600-GRY']);
    expect(skuTokens('Basin mixer chrome')).toEqual([]);
  });
});

describe('scoring and the thresholds (§5.3, §5.4)', () => {
  it('scores the share of words found, a size bonus or penalty', () => {
    const tile = variant();
    expect(scoreOf(['vitrified', 'tile'], null, tile)).toBe(10_000);
    expect(scoreOf(['vitrified', 'tile', 'beige', 'matt'], null, tile)).toBe(7_500);
    expect(scoreOf(['vitrified', 'tile'], '600x600mm', tile)).toBe(12_500);
    expect(scoreOf(['vitrified', 'tile'], '800x800mm', tile)).toBe(7_500);
    // A size without its unit agrees with the attribute's number and unit.
    const paint = variant({ attributes: { pack_size: 20 }, attributeUnits: { pack_size: 'l' } });
    expect(scoreOf(['tile'], '20l', paint)).toBe(12_500);
  });

  it('matches a clear leader, offers close ones, and leaves the rest unmatched', () => {
    const a = variant({ variantId: 'var_a', attributes: { size: '600x600 mm' } });
    const b = variant({ variantId: 'var_b', attributes: { size: '800x800 mm' } });
    const sized = rank({ item: 'Vitrified floor tile', size: '800 x 800 mm' }, [a, b]);
    expect(decide(sized)).toEqual({
      status: 'matched',
      variantId: 'var_b',
      candidates: ['var_b', 'var_a'],
    });
    const unsized = rank({ item: 'Vitrified floor tile' }, [a, b]);
    expect(decide(unsized)).toMatchObject({ status: 'ambiguous', candidates: ['var_a', 'var_b'] });
    expect(decide(rank({ item: 'Kitchen chimney' }, [a, b]))).toMatchObject({
      status: 'unmatched',
      variantId: null,
    });
    // At 0.6 a leader by 0.15 is matched; a lead of 0.14 is not.
    const at = (score: number) => ({ variant: a, score });
    expect(decide([at(6_000), at(4_500)]).status).toBe('matched');
    expect(decide([at(6_000), { variant: b, score: 4_600 }]).status).toBe('ambiguous');
    expect(decide([at(2_999)]).status).toBe('unmatched');
  });
});

describe('quantity conversion (B4)', () => {
  const tiles = variant({ coverage: { per: '15.5', unit: 'sqft', container: 'box' } });
  const tilesSqm = variant({ coverage: { per: '1.44', unit: 'sqm', container: 'box' } });
  const paint = variant({ packLitres: '4' });

  it('converts sq ft and m² to boxes with 10% wastage', () => {
    // 100 sq ft × 1.1 ÷ 15.5 = 7.1 → 8 boxes.
    expect(convert({ quantity: '100', unit: 'sq.ft' }, tiles)).toEqual({
      cartQuantity: 8,
      conversion: 'converted',
    });
    // 155 sq ft × 1.1 ÷ 15.5 = 11 exactly.
    expect(convert({ quantity: '155', unit: 'sqft' }, tiles).cartQuantity).toBe(11);
    // 10 m² × 1.1 ÷ 1.44 = 7.64 → 8; across units: 10 m² of 15.5 sq ft boxes → 8.
    expect(convert({ quantity: '10', unit: 'm²' }, tilesSqm).cartQuantity).toBe(8);
    expect(convert({ quantity: '10', unit: 'sqm' }, tiles).cartQuantity).toBe(8);
  });

  it('converts litres to packs, takes counts as given, and says when a unit does not convert', () => {
    expect(convert({ quantity: '18', unit: 'Litres' }, paint)).toEqual({
      cartQuantity: 5,
      conversion: 'converted',
    });
    expect(convert({ quantity: '12', unit: 'boxes' }, tiles)).toEqual({
      cartQuantity: 12,
      conversion: 'as_given',
    });
    expect(convert({ quantity: '2.5', unit: 'nos' }, paint).cartQuantity).toBe(3);
    expect(convert({ quantity: '40', unit: 'sqft' }, paint)).toEqual({
      cartQuantity: 40,
      conversion: 'unit_unclear',
    });
    expect(convert({ quantity: '3', unit: 'rft' }, tiles).conversion).toBe('unit_unclear');
  });
});

describe('the rows (B1) and the AI answer (B3)', () => {
  it('takes 1 to 200 rows with an item and a positive quantity', () => {
    expect(codeOf(() => checkBoqRows([{ item: 'Tile', quantity: '4' }]))).toBeNull();
    expect(codeOf(() => checkBoqRows([]))).toBe('BOQ_INVALID');
    expect(codeOf(() => checkBoqRows([{ item: 'Tile', quantity: '0' }]))).toBe('BOQ_INVALID');
    expect(codeOf(() => checkBoqRows([{ item: ' ', quantity: '1' }]))).toBe('BOQ_INVALID');
    const many = Array.from({ length: 201 }, () => ({ item: 'Tile', quantity: '1' }));
    expect(codeOf(() => checkBoqRows(many))).toBe('BOQ_INVALID');
  });

  it('accepts only candidates each row was offered, or none', () => {
    const asked: AiRow[] = [
      {
        rowNo: 2,
        item: 'Mixer',
        size: null,
        unit: 'nos',
        candidates: [{ key: 'c1', title: 'Mixer', brand: 'Jaquar', size: null }],
      },
      { rowNo: 5, item: 'Sink', size: null, unit: 'nos', candidates: [] },
    ];
    expect(
      aiChoices(asked, {
        rows: [
          { rowNo: 2, candidate: 'c1' },
          { rowNo: 5, candidate: null },
        ],
      }),
    ).toEqual(
      new Map([
        [2, 'c1'],
        [5, null],
      ]),
    );
    expect(aiChoices(asked, { rows: [{ rowNo: 2, candidate: 'c2' }] })).toBeNull();
    expect(aiChoices(asked, { rows: [{ rowNo: 5, candidate: 'c1' }] })).toBeNull();
    expect(aiChoices(asked, { rows: [{ rowNo: 9, candidate: null }] })).toBeNull();
    expect(
      aiChoices(asked, {
        rows: [
          { rowNo: 2, candidate: 'c1' },
          { rowNo: 2, candidate: null },
        ],
      }),
    ).toBeNull();
  });
});

describe('the machine (§3)', () => {
  it('carts from review, reviews again after a change, and ends when discarded', () => {
    expect(BOQ.can('review', 'carted')).toBe(true);
    expect(BOQ.can('carted', 'review')).toBe(true);
    expect(BOQ.can('carted', 'discarded')).toBe(true);
    expect(BOQ.can('discarded', 'review')).toBe(false);
  });
});

describe('the working shown with a conversion (B4, TD-02)', () => {
  const tiles = variant({ coverage: { per: '15.5', unit: 'sqft', container: 'box' } });
  const paint = variant({ packLitres: '4' });

  it('says the basis, wastage, coverage or pack, and the exact count before rounding up', () => {
    // 100 sq ft × 1.1 ÷ 15.5 = 7.0968 → 7.10 shown, 8 boxes carted.
    expect(conversionDetail({ quantity: '100', unit: 'sqft' }, tiles)).toEqual({
      basis: 'area',
      wastageBps: 1000,
      per: '15.5',
      perUnit: 'sqft',
      container: 'box',
      exact: '7.10',
    });
    expect(conversionDetail({ quantity: '18', unit: 'L' }, paint)).toMatchObject({
      basis: 'litres',
      wastageBps: 0,
      per: '4',
      container: 'pack',
      exact: '4.50',
    });
    expect(conversionDetail({ quantity: '12', unit: 'boxes' }, tiles)).toMatchObject({
      basis: 'count',
      exact: '12.00',
    });
    expect(conversionDetail({ quantity: '3', unit: 'rft' }, tiles).basis).toBe('unknown');
    // The wastage in force, not the calculators' constant: 100 × 1.05 ÷ 15.5 = 6.774 → 6.78.
    expect(
      conversionDetail({ quantity: '100', unit: 'sqft' }, tiles, { tileBps: 500, paintBps: 0 }),
    ).toMatchObject({ wastageBps: 500, exact: '6.78' });
  });
});

describe('a quantity as written (B7)', () => {
  it('reads one reading only, and leaves the rest ambiguous for the buyer', () => {
    expect(readQuantity('120.5')).toEqual({ kind: 'decimal', value: '120.5' });
    expect(readQuantity('0.500')).toEqual({ kind: 'decimal', value: '0.500' });
    // A grouping that says which mark is which.
    expect(readQuantity('1,200.5')).toEqual({ kind: 'decimal', value: '1200.5' });
    expect(readQuantity('1,200,000')).toEqual({ kind: 'decimal', value: '1200000' });
    expect(readQuantity('12,00,000')).toEqual({ kind: 'decimal', value: '1200000' });
    expect(readQuantity('1,20,000')).toEqual({ kind: 'decimal', value: '120000' });
    // One separator that a sheet from another locale writes the other way.
    for (const written of ['1,200', '1.200', '100.000', '1,5', '1.200,50', '1.200.000']) {
      expect(readQuantity(written), written).toEqual({ kind: 'ambiguous' });
    }
    expect(readQuantity('ten')).toEqual({ kind: 'invalid' });
    expect(readQuantity('0')).toEqual({ kind: 'invalid' });
  });
});

describe('a row as read (B6, B7)', () => {
  const at = (cells: Record<string, string>, extra: Record<string, unknown> = {}) => ({
    sheet: 'Ground floor',
    line: 7,
    page: null,
    cells,
    ...extra,
  });

  it('keeps its source; never trusts a guessed quantity over an ambiguous written one', () => {
    const guessed = readRowInput(
      { item: 'Wall tile', quantity: '1200', unit: 'sqft', source: at({ quantity: '1,200' }) },
      4,
    );
    expect(guessed).toMatchObject({
      quantity: null,
      review: ['ambiguous_decimal'],
      source: { sheet: 'Ground floor', line: 7, cells: { quantity: '1,200' } },
    });
    // A workbook's number cell has no separator to misread.
    const numberCell = at({ quantity: '1.25' }, { quantityIsNumber: true });
    expect(
      readRowInput({ item: 'Wall tile', quantity: '1.25', source: numberCell }, 4),
    ).toMatchObject({ quantity: '1.25', review: [] });
    // The written quantity is read when none is sent.
    expect(readRowInput({ item: 'Putty', source: at({ quantity: '12,00,000' }) }, 4)).toMatchObject(
      { quantity: '1200000', review: [] },
    );
  });

  it('keeps a heading for review; refuses a row without a quantity unless read from a file', () => {
    expect(
      readRowInput({ item: 'GROUND FLOOR', source: at({ item: 'GROUND FLOOR' }) }, 1),
    ).toMatchObject({ quantity: null, review: ['heading'] });
    expect(codeOf(() => readRowInput({ item: 'Tile' }, 1))).toBe('BOQ_INVALID');
    expect(codeOf(() => readRowInput({ item: 'Tile', source: at({ quantity: 'ten' }) }, 1))).toBe(
      'BOQ_INVALID',
    );
    expect(codeOf(() => checkBoqRows([{ item: 'Heading', source: at({}) }]))).toBeNull();
    expect(codeOf(() => checkBoqRows([{ item: 'Heading' }]))).toBe('BOQ_INVALID');
    // A PDF draft row waits for the buyer's look (B9).
    const page = { ...at({}), page: 2, line: null };
    expect(readRowInput({ item: 'Tile', quantity: '4', source: page }, 1).review).toEqual([
      'pdf_draft',
    ]);
  });
});

const keptRow = (over: Partial<BoqRow> = {}): BoqRow => ({
  rowNo: 1,
  item: 'Floor tile',
  size: '600x600 mm',
  quantity: '120',
  unit: 'sqft',
  room: 'Bathroom',
  source: null,
  review: [],
  match: {
    status: 'matched',
    variantId: 'var_1',
    source: 'rules',
    confirmed: false,
    candidates: ['var_1'],
    ai: null,
  },
  cartQuantity: 9,
  conversion: 'converted',
  conversionDetail: null,
  ...over,
});

describe('duplicates, corrections and what holds a row back (B5, B7)', () => {
  it('flags the same line again in one room, never the same item in another room', () => {
    const rows = withDuplicates([
      keptRow({ rowNo: 1 }),
      keptRow({ rowNo: 2, room: 'Kitchen' }),
      keptRow({ rowNo: 3, item: ' FLOOR  tile ', size: '600 × 600 mm' }),
      keptRow({ rowNo: 4, item: 'Heading', review: ['heading'], quantity: null }),
      keptRow({ rowNo: 5, item: 'Heading', review: ['heading'], quantity: null }),
    ]);
    expect(rows.map((r) => r.review)).toEqual([[], [], ['duplicate'], ['heading'], ['heading']]);
    // Corrected apart, the flag goes.
    expect(withDuplicates([rows[0]!, { ...rows[2]!, room: 'Balcony' }])[1]?.review).toEqual([]);
  });

  it('keeps a correction’s before and after, clears what it answers, and refuses bad values', () => {
    const waiting = keptRow({ quantity: null, review: ['ambiguous_decimal', 'duplicate'] });
    const done = correctRow(waiting, { quantity: '1200', room: 'Bathroom' });
    expect(done?.diff).toEqual({ before: { quantity: null }, after: { quantity: '1200' } });
    expect(done?.values).toMatchObject({ quantity: '1200', review: ['duplicate'] });
    expect(correctRow(keptRow(), { room: 'Bathroom' })).toBeNull();
    expect(correctRow(keptRow(), { size: '' })?.diff.after).toEqual({ size: null });
    expect(codeOf(() => correctRow(keptRow(), { item: ' ' }))).toBe('BOQ_INVALID');
    expect(codeOf(() => correctRow(keptRow(), { quantity: '1,200' }))).toBe('BOQ_INVALID');
    expect(codeOf(() => correctRow(keptRow(), { quantity: '0' }))).toBe('BOQ_INVALID');
    // Saving a PDF draft row, even unchanged, is the buyer's look (B9).
    expect(correctRow(keptRow({ review: ['pdf_draft'] }), {})?.values.review).toEqual([]);
  });

  it('holds back an unconfirmed AI match, a row to review, and a unit that does not convert', () => {
    expect(heldBack(keptRow())).toBeNull();
    expect(heldBack(keptRow({ review: ['duplicate'] }))).toBeNull();
    const ai = { ...keptRow().match, source: 'ai' as const, confirmed: false };
    expect(heldBack(keptRow({ match: ai }))).toBe('unconfirmed');
    expect(heldBack(keptRow({ review: ['heading'] }))).toBe('needs_review');
    expect(heldBack(keptRow({ quantity: null, cartQuantity: null }))).toBe('needs_review');
    expect(heldBack(keptRow({ review: ['pdf_draft'] }))).toBe('unreviewed_draft');
    expect(heldBack(keptRow({ conversion: 'unit_unclear' }))).toBe('unit_unclear');
  });
});

describe('resumable batches (§4, B6)', () => {
  const limits = { maxRows: 300, batchRows: 100 };

  it('appends the next rows, takes a retried batch once, and names the gap', () => {
    expect(batchStart(100, 101, 100)).toBe('append');
    expect(batchStart(200, 101, 100)).toBe('replay');
    expect(batchStart(200, 150, 51)).toBe('replay');
    expect(batchStart(200, 150, 52)).toBe('gap');
    expect(batchStart(200, 250, 10)).toBe('gap');
    expect(batchStart(200, 0, 1)).toBe('gap');
  });

  it('takes a replay only when it is the batch already kept', () => {
    const source = (line: number, quantity: string) => ({
      sheet: 'BOQ',
      line,
      page: null,
      cells: { item: 'Tile', quantity },
    });
    const kept = [
      keptRow({ rowNo: 1, source: source(2, '4') }),
      keptRow({ rowNo: 2, source: source(3, '5') }),
    ];
    expect(sameBatch(kept, 1, [{ item: 'Tile', source: source(2, '4') }])).toBe(true);
    expect(sameBatch(kept, 2, [{ item: 'Tile', source: source(3, '6') }])).toBe(false);
    expect(sameBatch(kept, 2, [{ item: 'Tile', quantity: '5' }])).toBe(false);
    expect(sameBatch(kept, 3, [{ item: 'Tile', source: source(4, '4') }])).toBe(false);
  });

  it('keeps a request to a batch and the rows to the declared total and the limit', () => {
    expect(codeOf(() => checkBatch(0, 100, 250, limits))).toBeNull();
    expect(codeOf(() => checkBatch(0, 101, 250, limits))).toBe('BOQ_INVALID');
    expect(codeOf(() => checkBatch(0, 50, 301, limits))).toBe('BOQ_INVALID');
    expect(codeOf(() => checkBatch(200, 51, 250, limits))).toBe('BOQ_INVALID');
    const small = { maxRows: 50, batchRows: 100 };
    expect(codeOf(() => checkBatch(0, 51, null, small))).toBe('BOQ_INVALID');
  });
});

describe('a PDF’s draft rows (B9)', () => {
  const read = {
    page: 2,
    item: '  Wall putty ',
    size: null,
    quantity: '1,200',
    unit: 'bags',
    room: 'Kitchen',
    confidence: 73,
  };

  it('keeps the page, the cells as the AI read them and the confidence, never a quantity', () => {
    expect(pdfDraftRows([read])).toEqual([
      {
        item: 'Wall putty',
        size: null,
        unit: 'bags',
        room: 'Kitchen',
        source: {
          sheet: null,
          line: null,
          page: 2,
          cells: { item: 'Wall putty', quantity: '1,200', unit: 'bags', room: 'Kitchen' },
          confidenceBps: 7300,
        },
      },
    ]);
    // B7 reads the written quantity itself: `1,200` waits, a plain one is taken.
    const [row] = pdfDraftRows([read])!;
    expect(readRowInput(row!, 1)).toMatchObject({
      quantity: null,
      review: ['ambiguous_decimal', 'pdf_draft'],
    });
    const [plain] = pdfDraftRows([{ ...read, quantity: '40' }])!;
    expect(readRowInput(plain!, 1)).toMatchObject({ quantity: '40', review: ['pdf_draft'] });
  });

  it('keeps a quantity in words as a line to finish, where a sheet’s is refused', () => {
    const [words] = pdfDraftRows([{ ...read, quantity: 'as reqd' }])!;
    expect(readRowInput(words!, 1)).toMatchObject({
      quantity: null,
      review: ['heading', 'pdf_draft'],
    });
    const [none] = pdfDraftRows([{ ...read, quantity: null }])!;
    expect(readRowInput(none!, 1).review).toEqual(['heading', 'pdf_draft']);
  });

  it('refuses the whole answer for a row naming nothing or a cell over its length', () => {
    expect(pdfDraftRows([read, { ...read, item: '   ' }])).toBeNull();
    expect(pdfDraftRows([{ ...read, unit: 'x'.repeat(31) }])).toBeNull();
    expect(pdfDraftRows([])).toEqual([]);
  });

  it('declares a prompt whose mock and sample hold to its own schema', () => {
    const mocked = BOQ_PDF_EXTRACT_PROMPT.mock(BOQ_PDF_EXTRACT_PROMPT.sample);
    expect(BOQ_PDF_EXTRACT_PROMPT.output.safeParse(mocked).success).toBe(true);
    // Every e2e run shows a quantity that reads two ways.
    expect(mocked.rows.map((r) => r.quantity)).toContain('1,200');
    expect(BOQ_PDF_EXTRACT_PROMPT.render(BOQ_PDF_EXTRACT_PROMPT.sample)).toEqual([
      expect.objectContaining({ kind: 'document', label: 'boq' }),
    ]);
    const answer = (over: Record<string, unknown>) =>
      BOQ_PDF_EXTRACT_PROMPT.output.safeParse({ rows: [{ ...mocked.rows[0], ...over }] }).success;
    expect(answer({ confidence: 101 })).toBe(false);
    expect(answer({ confidence: 50.5 })).toBe(false);
    expect(answer({ page: 0 })).toBe(false);
    expect(answer({ item: '' })).toBe(false);
    expect(answer({ quantity: 12 })).toBe(false);
  });
});
