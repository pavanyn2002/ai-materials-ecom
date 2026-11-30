// A buyer's BOQs (docs/design/boq.md §4, §7, B1, B2, B4, B5): the CSV and tab-separated reader
// (quotes, BOM, header aliases, title rows, the 200-row cap, each refused row in words), a
// workbook's sheet with number and date cells, the match and conversion in words, rows by room, the
// forms read into core-api's bodies, the cart's skipped rows, and the pieces as they render: every
// row in place with a fieldset, unmatched rows included, AI matches labelled until confirmed.
// TD-02 (B6–B8): every sheet read with each row's sheet and line, ambiguous decimals (`1,200`,
// `1.200`) and headings kept for review, never guessed; batches resumed from the server's count;
// the working, the source, review notes, corrections and progress in words; the remainder.
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { WorkbookSheets } from '../src/lib/account/boq-file';
import type { BoqRowView, BoqView } from '../src/lib/account/types';

vi.mock('../src/app/account/(signed-in)/boqs/actions', () => {
  const action = async () => undefined;
  return {
    postBoq: action,
    startBoq: action,
    addBoqBatch: action,
    fixBoqRow: action,
    correctBoqRow: action,
    assistBoq: action,
    cartBoq: action,
    discardBoq: action,
    readBoqPdf: action,
  };
});

const file = await import('../src/lib/account/boq-file');
const boqs = await import('../src/lib/account/boqs');
const {
  BoardBoqForm,
  BoqActions,
  BoqList,
  BoqReview,
  BoqTemplates,
  RemainingRows,
  SkippedRows,
  SourceFileLink,
} = await import('../src/components/account/boq-view');
const { boqWorkbook } = await import('./boq-xlsx-fixture');
const upload = await import('../src/lib/account/boq-upload');
const { BoqPreview, BoqUploader } = await import('../src/components/account/boq-uploader');

const ID = (prefix: string, c: string) => `${prefix}_${c.repeat(26)}`;
const BOQ = ID('boq', 'B');
const TILE = ID('var', 'T');
const OTHER = ID('var', 'R');
const PAINT = ID('var', 'P');

const card = (variantId: string, title: string, sku: string) => ({
  variantId,
  sku,
  title,
  brand: 'Kajaria',
  productSlug: title.toLowerCase().replace(/\s+/g, '-'),
});

const row = (rowNo: number, over: Partial<BoqRowView> = {}): BoqRowView => ({
  rowNo,
  item: 'Floor tile',
  size: '600x600 mm',
  quantity: '186',
  unit: 'sq ft',
  room: 'Bathroom',
  match: {
    status: 'matched',
    variantId: TILE,
    source: 'rules',
    confirmed: false,
    ai: null,
  },
  variant: card(TILE, 'Matt floor tile', 'KAJ-600'),
  candidates: [
    card(TILE, 'Matt floor tile', 'KAJ-600'),
    card(OTHER, 'Gloss floor tile', 'KAJ-601'),
  ],
  cartQuantity: 14,
  conversion: 'converted',
  source: null,
  review: [],
  corrections: [],
  progress: null,
  order: null,
  conversionDetail: null,
  ...over,
});

const unmatched = row(2, {
  item: 'Brass bib cock',
  size: null,
  quantity: '4',
  unit: 'nos',
  room: null,
  match: { status: 'unmatched', variantId: null, source: null, confirmed: false, ai: null },
  variant: null,
  candidates: [],
  cartQuantity: null,
  conversion: null,
});

const byAi = row(3, {
  item: 'Wall paint',
  size: null,
  quantity: '20',
  unit: 'litres',
  room: 'Living room',
  match: {
    status: 'matched',
    variantId: PAINT,
    source: 'ai',
    confirmed: false,
    ai: { callId: 'aic_1', model: 'm', promptVersion: '1' },
  },
  variant: card(PAINT, 'Silk emulsion', 'AP-20'),
  candidates: [card(PAINT, 'Silk emulsion', 'AP-20')],
  cartQuantity: 5,
  conversion: 'converted',
});

const boq = (over: Partial<BoqView> = {}): BoqView => ({
  id: BOQ,
  name: 'Flat 402',
  source: 'upload',
  sourceRef: null,
  status: 'review',
  cartedAt: null,
  createdAt: '2026-10-21T05:00:00.000Z',
  updatedAt: '2026-10-21T05:00:00.000Z',
  expectedRows: null,
  buyerOrgId: null,
  procurementContextId: null,
  sourceMediaId: null,
  rows: [row(1), unmatched, byAi],
  ...over,
});

/** A row as read, without its source: what the older assertions compare. */
const plain = (rows: readonly { source?: unknown }[]) =>
  rows.map(({ source: _source, ...rest }) => rest);

const form = (fields: Record<string, string>) => {
  const data = new FormData();
  for (const [k, v] of Object.entries(fields)) data.append(k, v);
  return data;
};

describe('reading a BOQ file', () => {
  it('splits cells with quotes, and maps headers and their aliases', () => {
    expect(file.cells('"Tile, matt","a ""big"" one",186', ',')).toEqual([
      'Tile, matt',
      'a "big" one',
      '186',
    ]);
    expect(['Description', ' Qty ', 'UOM', 'Area', 'Size'].map(file.columnKey)).toEqual([
      'item',
      'quantity',
      'unit',
      'room',
      'size',
    ]);
  });

  it('reads a CSV with a BOM, quoted commas, ignored columns and refused rows in words', () => {
    const text = [
      '﻿S.No,Description,Size,Qty,UOM,Area,Rate',
      '1,"Floor tile, matt",600x600 mm,"1,200",sq ft,Bathroom,55',
      '2,Wall paint,,20,litres,,400',
      '3,,,5,nos,,',
      '4,Grout,,abc,kg,,',
      ',,,,,,999',
      '5,Sealant,,0,nos,,',
    ].join('\r\n');
    const read = file.readBoqText(text);
    expect(read.problem).toBeNull();
    // B7: "1,200" reads two ways, so it is sent without a quantity, for the buyer to say.
    expect(plain(read.rows)).toEqual([
      { item: 'Floor tile, matt', size: '600x600 mm', unit: 'sq ft', room: 'Bathroom' },
      { item: 'Wall paint', quantity: '20', unit: 'litres' },
    ]);
    expect(read.rows[0]?.source).toEqual({
      sheet: null,
      line: 2,
      page: null,
      cells: {
        item: 'Floor tile, matt',
        size: '600x600 mm',
        quantity: '1,200',
        unit: 'sq ft',
        room: 'Bathroom',
      },
    });
    expect(read.review).toEqual({ ambiguous: 1, headings: 0 });
    expect(read.refused).toEqual([
      { sheet: null, line: 4, problem: 'it does not say what the item is.' },
      {
        sheet: null,
        line: 5,
        problem: 'the quantity “abc” is not a number above zero (at most 4 decimals).',
      },
      {
        sheet: null,
        line: 7,
        problem: 'the quantity “0” is not a number above zero (at most 4 decimals).',
      },
    ]);
  });

  it('reads rows pasted from Excel (tab-separated), passing title rows above the header', () => {
    const read = file.readBoqText(
      'Bill of quantities\t\t\nitem\tquantity\tunit\nGrout\t3\tkg\nTile spacer\t\tpcs\n',
    );
    // B7: an item with no quantity is kept as a heading for review, not refused.
    expect(plain(read.rows)).toEqual([
      { item: 'Grout', quantity: '3', unit: 'kg' },
      { item: 'Tile spacer', unit: 'pcs' },
    ]);
    expect(read.review).toEqual({ ambiguous: 0, headings: 1 });
    expect(read.refused).toEqual([]);
    expect(file.readBoqText('item\tquantity\n' + 'x'.repeat(301) + '\t1').refused[0]?.problem).toBe(
      'the item is longer than 300 characters.',
    );
  });

  it('says what is wrong with the file as a whole', () => {
    expect(file.readBoqText('').problem).toBe('There is nothing in it.');
    expect(file.readBoqText('name,count\nTile,3').problem).toMatch(/^There is no header row/);
    expect(file.readBoqText('item,quantity\n').problem).toBe(
      'There is a header but no rows under it.',
    );
    expect(file.readBoqText('item,qty\n' + 'Tile,1\n'.repeat(201)).problem).toBe(
      'A BOQ has at most 200 rows; this has 201. Split it into two.',
    );
    const full = file.readBoqText('item,qty\n' + 'Tile,1\n'.repeat(200));
    expect(full.problem).toBeNull();
    expect(full.rows).toHaveLength(200);
    expect(file.readBoqText('x'.repeat(file.MAX_BOQ_BYTES + 1)).problem).toBe(
      'A BOQ file is at most 1 MB.',
    );
  });

  it('reads a sheet’s cells: numbers without float noise, dates, booleans and blanks', () => {
    expect(file.cellText(186)).toBe('186');
    expect(file.cellText(0.1 + 0.2)).toBe('0.3');
    expect(file.cellText(new Date('2026-06-04T00:00:00.000Z'))).toBe('2026-06-04');
    expect(file.cellText(new Date(NaN))).toBe('');
    expect(file.cellText(true)).toBe('TRUE');
    expect(file.cellText(null)).toBe('');
    expect(file.cellText(Number.NaN)).toBe('');
    const read = file.readBoqSheet([
      ['Flat 402 BOQ', null, null, null],
      ['Item', 'Size', 'Quantity', 'Unit', 'Room'],
      ['Floor tile', '600x600 mm', 186.5, 'sq ft', 'Bathroom'],
      ['Skirting', new Date('2026-06-04T00:00:00.000Z'), 12, 'nos', null],
      [null, null, null, null, null],
    ]);
    expect(plain(read.rows)).toEqual([
      {
        item: 'Floor tile',
        size: '600x600 mm',
        quantity: '186.5',
        unit: 'sq ft',
        room: 'Bathroom',
      },
      { item: 'Skirting', size: '2026-06-04', quantity: '12', unit: 'nos' },
    ]);
    // A number cell has no separator to misread (B7).
    expect(read.rows[0]?.source).toMatchObject({ line: 3, quantityIsNumber: true });
  });

  it('reads every sheet of a workbook, each row with its sheet; a sheet without columns is passed by', () => {
    const read = file.readBoqWorkbook([
      {
        sheet: 'Ground floor',
        data: [
          ['Flat 402: ground floor', null, null],
          ['Description', 'Qty', 'UOM'],
          ['FLOORING', null, null],
          ['Vitrified tile', '1.200', 'sq ft'],
          ['Tile adhesive', 1.2, 'bags'],
        ],
      },
      { sheet: 'Summary', data: [['Total', 12000]] },
      {
        sheet: 'First floor',
        data: [
          ['item', 'quantity', 'unit'],
          ['Vitrified tile', '1,200.5', 'sq ft'],
        ],
      },
    ]);
    expect(read.problem).toBeNull();
    expect(read.sheets).toEqual([
      { name: 'Ground floor', rows: 3, read: true },
      { name: 'Summary', rows: 0, read: false },
      { name: 'First floor', rows: 1, read: true },
    ]);
    expect(read.rows.map((r) => [r.source.sheet, r.source.line, r.quantity])).toEqual([
      // A merged heading over the rows: kept, without a quantity, for review.
      ['Ground floor', 3, undefined],
      // "1.200" as text reads two ways; 1.2 as a number cell does not.
      ['Ground floor', 4, undefined],
      ['Ground floor', 5, '1.2'],
      ['First floor', 2, '1200.5'],
    ]);
    expect(read.review).toEqual({ ambiguous: 1, headings: 1 });
    // The limit in force is shown; nothing is cut silently.
    expect(
      file.readBoqWorkbook(
        [
          {
            sheet: 'A',
            data: [
              ['item', 'qty'],
              ['T', 1],
              ['U', 2],
            ],
          },
        ],
        'en',
        {
          maxRows: 1,
        },
      ).problem,
    ).toBe('A BOQ has at most 1 rows; this has 2. Split it into two.');
  });

  it('reads a quantity one way only, as core-api does (B7)', () => {
    expect(file.readQuantity('12,00,000')).toEqual({ kind: 'decimal', value: '1200000' });
    expect(file.readQuantity('1,20,000')).toEqual({ kind: 'decimal', value: '120000' });
    expect(file.readQuantity('1,200.5')).toEqual({ kind: 'decimal', value: '1200.5' });
    for (const written of ['1,200', '1.200', '1,5', '1.200,50']) {
      expect(file.readQuantity(written), written).toEqual({ kind: 'ambiguous' });
    }
    expect(file.readQuantity('abc')).toEqual({ kind: 'invalid' });
    expect(file.sourceTypeOf('BOQ.XLSX')).toBe(
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
    expect(file.sourceTypeOf('boq.csv')).toBe('text/csv');
    expect(file.sourceTypeOf('boq.pdf')).toBe('application/pdf');
    expect(file.sourceTypeOf('boq.docx')).toBeNull();
    expect(file.batchesOf([1, 2, 3, 4, 5], 2).map((b) => [b.fromRowNo, b.rows])).toEqual([
      [1, [1, 2]],
      [3, [3, 4]],
      [5, [5]],
    ]);
  });

  it('reads a chosen file by its kind, and says when a workbook cannot be read', async () => {
    const sheet = vi.fn(async () => [
      {
        sheet: 'BOQ',
        data: [
          ['item', 'qty'],
          ['Tile', 2],
        ],
      },
    ]);
    const xlsx = Object.assign(new Blob(['zip']), { name: 'BOQ.XLSX' });
    expect(plain((await file.readBoqFile(xlsx, sheet)).rows)).toEqual([
      { item: 'Tile', quantity: '2' },
    ]);
    expect(sheet).toHaveBeenCalledWith(xlsx);
    const csv = Object.assign(new Blob(['item,qty\nGrout,3']), { name: 'boq.csv' });
    expect(plain((await file.readBoqFile(csv, sheet)).rows)).toEqual([
      { item: 'Grout', quantity: '3' },
    ]);
    expect(sheet).toHaveBeenCalledTimes(1);
    const broken = await file.readBoqFile(xlsx, async () => {
      throw new Error('not a zip');
    });
    expect(broken.problem).toMatch(/^This workbook cannot be read/);
    const big = Object.assign(new Blob(['x'.repeat(file.MAX_BOQ_BYTES + 1)]), { name: 'a.xlsx' });
    expect((await file.readBoqFile(big, sheet)).problem).toBe('A BOQ file is at most 1 MB.');
  });
});

describe('a BOQ in words', () => {
  it('says each match, an AI match until confirmed, and the state and counts', () => {
    expect(boqs.matchLabel(row(1), 'en').label).toBe('Matched');
    expect(boqs.matchLabel(byAi, 'en').label).toBe('Matched by AI — check it');
    expect(
      boqs.matchLabel({ ...byAi, match: { ...byAi.match, confirmed: true } }, 'en').label,
    ).toBe('Matched');
    expect(boqs.matchLabel(unmatched, 'en').label).toBe('No match');
    expect(
      boqs.matchLabel(row(4, { match: { ...row(4).match, status: 'ambiguous' } }), 'en').label,
    ).toBe('Choose one');
    expect(
      boqs.matchLabel(row(5, { match: { ...row(5).match, status: 'left_out' } }), 'en').label,
    ).toBe('Left out');
    expect(boqs.boqStatus('carted', 'en').label).toBe('In your cart');
    expect(boqs.boqCounts({ rows: 1, matched: 1 }, 'en')).toBe('1 row · 1 matched');
    expect(boqs.boqCounts(boqs.rowCounts(boq().rows), 'en')).toBe('3 rows · 2 matched');
    expect(boqs.rowText(row(1), 'en')).toBe('186 sq ft of Floor tile, 600x600 mm');
    expect(boqs.rowText(unmatched, 'en')).toBe('4 nos. of Brass bib cock');
    expect(boqs.rowText({ ...unmatched, quantity: '1', unit: 'Nos' }, 'en')).toBe(
      '1 no. of Brass bib cock',
    );
  });

  it('puts the conversion in words (B4)', () => {
    // A row converted before TD-02 kept no working: no wastage figure is guessed.
    expect(boqs.conversionText(row(1), 'en')).toBe('186 sq ft is 14 to buy');
    expect(boqs.conversionText(byAi, 'en')).toBe('20 litres is 5 packs');
    expect(boqs.conversionText({ ...byAi, cartQuantity: 1 }, 'en')).toBe('20 litres is 1 pack');
    expect(
      boqs.conversionText(row(1, { conversion: 'as_given', unit: 'nos', cartQuantity: 4 }), 'en'),
    ).toBe('As given: 4');
    expect(
      boqs.conversionText(
        row(1, { conversion: 'unit_unclear', unit: 'rmt', quantity: '30', cartQuantity: 30 }),
        'en',
      ),
    ).toBe('Unit unclear: 30 rmt is taken as 30. Check the quantity');
    expect(boqs.conversionText(unmatched, 'en')).toBeNull();
  });

  it('groups rows by room in order, rows without one last; lists the newest first', () => {
    const rooms = boqs.byRoom([row(1), unmatched, byAi, row(4)], 'en');
    expect(rooms.map((r) => [r.room, r.rows.map((x) => x.rowNo)])).toEqual([
      ['Bathroom', [1, 4]],
      ['Living room', [3]],
      ['No room given', [2]],
    ]);
    expect(boqs.byRoom([row(1)], 'en').map((r) => r.room)).toEqual(['Bathroom']);
    const counts = { rows: 1, matched: 0, ambiguous: 0, unmatched: 1, leftOut: 0, toReview: 0 };
    const summary = (id: string, createdAt: string, status: BoqView['status']) => ({
      ...boq({ id, createdAt, status }),
      counts,
    });
    expect(
      boqs
        .listed([
          summary('a', '2026-10-01T00:00:00.000Z', 'review'),
          summary('b', '2026-10-03T00:00:00.000Z', 'carted'),
          summary('c', '2026-10-04T00:00:00.000Z', 'discarded'),
        ])
        .map((b) => b.id),
    ).toEqual(['b', 'a']);
    expect(boqs.canAssist(boq())).toBe(true);
    expect(boqs.canAssist(boq({ rows: [row(1)] }))).toBe(false);
    expect(boqs.canCart(boq({ rows: [unmatched] }))).toBe(false);
    expect(boqs.canCart(boq({ status: 'discarded' }))).toBe(false);
  });
});

describe('the BOQ forms', () => {
  it('reads rows, a template or a board, checking the rows again', () => {
    const rows = [{ item: 'Tile', quantity: '186', unit: 'sq ft' }];
    expect(boqs.parseNewBoq(form({ name: ' Flat 402 ', rows: JSON.stringify(rows) }))).toEqual({
      ok: true,
      value: { name: 'Flat 402', rows },
    });
    expect(boqs.parseNewBoq(form({ name: 'B', templateKey: 'boq.bathroom' }))).toEqual({
      ok: true,
      value: { name: 'B', templateKey: 'boq.bathroom' },
    });
    expect(boqs.parseNewBoq(form({ name: 'B', templateKey: 'Bad Key!' }))).toEqual({
      ok: false,
      error: 'form',
    });
    expect(boqs.parseNewBoq(form({ name: 'B', boardId: ID('brd', 'D') }))).toEqual({
      ok: true,
      value: { name: 'B', boardId: ID('brd', 'D') },
    });
    expect(boqs.parseNewBoq(form({ name: 'B', boardId: 'brd_x' })).ok).toBe(false);
    const refused = (fields: Record<string, string>) => boqs.parseNewBoq(form(fields));
    expect(refused({ name: '', rows: '[]' })).toEqual({ ok: false, error: 'boq_name' });
    expect(refused({ name: 'x'.repeat(81), rows: '[]' })).toEqual({ ok: false, error: 'boq_name' });
    expect(refused({ name: 'B', rows: 'not json' })).toEqual({ ok: false, error: 'boq_rows' });
    expect(refused({ name: 'B', rows: '[]' })).toEqual({ ok: false, error: 'boq_rows' });
    expect(refused({ name: 'B', rows: JSON.stringify(Array(1001).fill(rows[0])) }).ok).toBe(false);
    // B6, B7: a row read from a file may wait for its quantity; one typed in may not.
    const sourced = { item: 'Heading', source: { sheet: 'A', line: 3, page: null, cells: {} } };
    expect(refused({ name: 'B', rows: JSON.stringify([sourced]), expectedRows: '250' })).toEqual({
      ok: true,
      value: { name: 'B', rows: [sourced], expectedRows: 250 },
    });
    expect(refused({ name: 'B', rows: JSON.stringify([{ item: 'Heading' }]) }).ok).toBe(false);
    expect(refused({ name: 'B', rows: JSON.stringify(rows), sourceMediaId: 'x' }).ok).toBe(false);
    expect(refused({ name: 'B', rows: JSON.stringify([{ item: 'T', quantity: 'ten' }]) }).ok).toBe(
      false,
    );
    expect(
      refused({ name: 'B', rows: JSON.stringify([{ item: 'x'.repeat(301), quantity: '1' }]) }).ok,
    ).toBe(false);
    expect(refused({ name: 'B', rows: JSON.stringify([{ ...rows[0], price: '1' }]) }).ok).toBe(
      false,
    );
  });

  it('reads a row’s fix: a candidate, a confirmation, leaving it out, a quantity', () => {
    expect(boqs.parseRowFix(form({ rowNo: '3', choice: OTHER, quantity: '20' }))).toEqual({
      ok: true,
      value: { rowNo: 3, body: { variantId: OTHER, quantity: 20 } },
    });
    expect(boqs.parseRowFix(form({ rowNo: '3', choice: TILE, confirm: PAINT }))).toEqual({
      ok: true,
      value: { rowNo: 3, body: { variantId: PAINT } },
    });
    expect(boqs.parseRowFix(form({ rowNo: '1', choice: 'leave', quantity: '5' }))).toEqual({
      ok: true,
      value: { rowNo: 1, body: { leftOut: true } },
    });
    expect(boqs.parseRowFix(form({ rowNo: '1', quantity: '7' }))).toEqual({
      ok: true,
      value: { rowNo: 1, body: { quantity: 7 } },
    });
    expect(boqs.parseRowFix(form({ rowNo: '1' }))).toEqual({ ok: false, error: 'boq_choice' });
    expect(boqs.parseRowFix(form({ rowNo: '0', choice: TILE }))).toEqual({
      ok: false,
      error: 'form',
    });
    expect(boqs.parseRowFix(form({ rowNo: '1', choice: TILE, quantity: '0' }))).toEqual({
      ok: false,
      error: 'boq_quantity',
    });
    expect(boqs.parseRowFix(form({ rowNo: '1', choice: TILE, quantity: '2.5' })).ok).toBe(false);
  });

  it('carries the cart’s skipped rows in the URL and says each in words (B5)', () => {
    const skipped = [
      { rowNo: 3, code: 'CART_FULL' },
      { rowNo: 5, code: 'variant_unavailable' },
      { rowNo: 6, code: 'bad code!' },
    ];
    const param = boqs.skippedParam(skipped);
    expect(param).toBe('3.CART_FULL,5.variant_unavailable');
    expect(boqs.readSkipped(param)).toEqual(skipped.slice(0, 2));
    expect(boqs.readSkipped('0.CART_FULL,x.y,7.<b>,1001.CART_FULL')).toEqual([]);
    expect(boqs.readRemaining(boqs.remainingParam([7, 8, 250]))).toEqual([7, 8, 250]);
    expect(boqs.readRemaining('0,x,1001,3')).toEqual([3]);
    expect(boqs.readSkipped(undefined)).toEqual([]);
    expect(boqs.skipText('variant_unavailable', 'en')).toMatch(/^it is no longer on sale/);
    expect(boqs.skipText('SOMETHING_NEW', 'en')).toBe('the cart could not take it');
  });

  it('says why the AI could not help, and the errors in words', () => {
    expect(boqs.assistError('quota')).toBe('assist_quota');
    expect(boqs.assistError('disabled')).toBe('assist_disabled');
    expect(boqs.assistError('failed')).toBe('assist_failed');
    expect(boqs.assistError('invalid_output')).toBe('assist_refused');
    expect(boqs.boqErrorText('assist_quota', 'en')).toMatch(/used a lot today/);
    expect(boqs.boqErrorText('NOTHING_TO_CART', 'en')).toBe(
      'Match at least one row to a product first; rows already ordered are not added again.',
    );
    expect(boqs.boqErrorText('boq_rows', 'en', 300)).toContain('300');
    expect(boqs.boqErrorText('OTP_INVALID', 'en')).toMatch(/^That code is not right/);
    expect(boqs.boqErrorText(undefined, 'en')).toBeUndefined();
  });
});

describe('the BOQ screens', () => {
  it('lists BOQs, or says what a BOQ is for when there are none', () => {
    expect(renderToStaticMarkup(<BoqList boqs={[]} />)).toContain('No BOQs yet');
    const html = renderToStaticMarkup(
      <BoqList
        boqs={[
          {
            ...boq(),
            counts: { rows: 3, matched: 2, ambiguous: 0, unmatched: 1, leftOut: 0, toReview: 0 },
          },
        ]}
      />,
    );
    expect(html).toContain(`href="/account/boqs/${BOQ}"`);
    expect(html).toContain('Flat 402');
    expect(html).toContain('Uploaded · 3 rows · 2 matched · made');
    expect(html).toContain('To review');
  });

  it('renders every row in a fieldset, unmatched rows included, AI matches labelled', () => {
    const html = renderToStaticMarkup(<BoqReview boq={boq()} />);
    expect((html.match(/<legend[^>]*>Row \d: /g) ?? []).length).toBe(3);
    expect(html).toMatch(/<legend[^>]*>Row 2: Brass bib cock<\/legend>/);
    expect(html).toContain('No match');
    expect(html).toContain('We found no product for this row.');
    expect(html).toContain('href="/search?q=Brass%20bib%20cock"');
    expect(html).toContain('Matched by AI — check it');
    expect(html).toMatch(new RegExp(`value="${PAINT}" class="[^"]+" name="confirm"`));
    expect(html).toContain('Confirm this match');
    expect(html).toContain('186 sq ft is 14 to buy. In the cart: 14.');
    expect(html).toContain('href="/products/matt-floor-tile?sku=KAJ-600"');
    expect(html).toContain(`name="choice" checked="" value="${TILE}"`);
    expect(html).toContain(`name="choice" value="${OTHER}"`);
    expect(html).toContain('Leave this row out');
    expect(html).toMatch(/<h3[^>]*>Bathroom<\/h3>/);
    expect(html).toMatch(/<h3[^>]*>No room given<\/h3>/);
    expect((html.match(/Confirm this match/g) ?? []).length).toBe(1);
  });

  it('shows a left-out row with its choice, and a deleted BOQ without forms', () => {
    const left = row(1, { match: { ...row(1).match, status: 'left_out' } });
    const html = renderToStaticMarkup(<BoqReview boq={boq({ rows: [left] })} />);
    expect(html).toContain('Left out');
    expect(html).toContain('Was matched to');
    expect(html).toContain('name="choice" checked="" value="leave"');
    const gone = renderToStaticMarkup(<BoqReview boq={boq({ status: 'discarded' })} />);
    expect(gone).not.toContain('<form');
    expect(gone).toMatch(/<h4[^>]*>Row 2: Brass bib cock<\/h4>/);
    expect(renderToStaticMarkup(<BoqActions boq={boq({ status: 'discarded' })} />)).toBe('');
  });

  it('offers the AI, the cart and deleting while they apply', () => {
    const html = renderToStaticMarkup(<BoqActions boq={boq()} />);
    expect(html).toContain('Ask the AI to match the rest');
    expect(html).toContain('Add to cart');
    expect(html).toContain('Delete this BOQ');
    expect(html).toContain(`name="boqId" value="${BOQ}"`);
    const none = renderToStaticMarkup(<BoqActions boq={boq({ rows: [unmatched] })} />);
    expect(none).not.toContain('Add to cart');
  });

  it('names the rows the cart skipped', () => {
    expect(renderToStaticMarkup(<SkippedRows boq={boq()} skipped={[]} />)).toBe('');
    const html = renderToStaticMarkup(
      <SkippedRows
        boq={boq()}
        skipped={[
          { rowNo: 3, code: 'CART_FULL' },
          { rowNo: 9, code: 'NOT_OFFERED' },
        ]}
      />,
    );
    expect(html).toContain('Row 3 (Wall paint): your cart is full');
    expect(html).toContain('Row 9: no seller offers it where you are now.');
    expect(html).toContain('href="/cart"');
  });

  it('renders templates, the board form and the uploader with labels and keys', () => {
    let n = 0;
    const html = renderToStaticMarkup(
      <BoqTemplates
        templates={[
          {
            key: 'boq.bathroom',
            name: 'Bathroom',
            rooms: [{ room: 'Bathroom', rows: [{ item: 'Tile', quantity: '50', unit: 'sqft' }] }],
          },
          { key: 'boq.kitchen', name: 'Kitchen', rooms: [] },
        ]}
        attempt={() => `key-${++n}`}
      />,
    );
    expect(html).toContain('Bathroom: 1 row');
    expect(html).toContain('name="attempt" value="key-1"');
    expect(html).toContain('name="attempt" value="key-2"');
    expect(html).toContain('name="templateKey" value="boq.kitchen"');
    expect(renderToStaticMarkup(<BoqTemplates templates={[]} attempt={() => 'k'} />)).toContain(
      'No templates are published yet.',
    );
    const board = renderToStaticMarkup(
      <BoardBoqForm board={{ id: ID('brd', 'D'), name: 'Kitchen ideas' }} attempt="key-b" />,
    );
    expect(board).toContain(`name="boardId" value="${ID('brd', 'D')}"`);
    expect(board).toContain('Make a BOQ');
    const uploader = renderToStaticMarkup(
      <BoqUploader attempt="key-u" limits={{ maxRows: 300, batchRows: 100, sourceDays: 365 }} />,
    );
    expect(uploader).toContain('Up to 300 rows.');
    expect(uploader).toContain('for 365 days, for you alone');
    expect(uploader).toContain('name="attempt" value="key-u"');
    expect(uploader).toContain('name="rows" value="[]"');
    expect(uploader).toContain('accept=".xlsx,.csv,.tsv,.txt');
    expect(uploader).toContain('<span>Name this BOQ</span>');
    expect(uploader).toContain('Or paste the rows from Excel');
    expect(uploader).toMatch(/<button type="submit" class="[^"]+" disabled="">/);
  });

  it('previews the rows to send and each refused row', () => {
    const html = renderToStaticMarkup(
      <BoqPreview file={file.readBoqText('item,qty\nTile,2\n,3\nGrout,x')} />,
    );
    expect(html).toContain('1 row ready to send; 2 rows refused.');
    expect(html).toContain('Row 3: it does not say what the item is.');
    const bad = renderToStaticMarkup(<BoqPreview file={file.readBoqText('a,b\n1,2')} />);
    expect(bad).toContain('role="alert"');
    expect(bad).toContain('This cannot be used: There is no header row');
  });
});

describe('the rows the cart holds back (boq.md B5)', () => {
  it('says why in words, and what to do', async () => {
    const { skipText } = await import('../src/lib/account/boqs');
    expect(skipText('unit_unclear', 'en')).toContain('Enter the quantity to buy');
    expect(skipText('unconfirmed', 'en')).toContain('confirm the match');
  });
});

describe('TD-02: provenance, review, corrections and lineage in words (B6–B8)', () => {
  const read = row(7, {
    quantity: null,
    cartQuantity: null,
    conversion: null,
    source: {
      sheet: 'Ground floor',
      line: 4,
      page: null,
      cells: { item: 'Floor tile', quantity: '1,200', unit: 'sq ft' },
      confidenceBps: null,
    },
    review: ['ambiguous_decimal', 'duplicate'],
  });

  it('says where a row was read, as written, and what to review', () => {
    expect(boqs.sourceText(read, 'en')).toBe('sheet “Ground floor”, row 4');
    expect(boqs.sourceText({ source: { ...read.source!, sheet: null } }, 'en')).toBe(
      'row 4 of the file',
    );
    expect(boqs.writtenText(read)).toBe('Floor tile · 1,200 · sq ft');
    expect(boqs.rowText(read, 'en')).toBe('1,200 sq ft of Floor tile, 600x600 mm');
    expect(boqs.reviewTexts(read, 'en')[0]).toMatch(/^The quantity reads two ways/);
    expect(boqs.awaitsReview(read)).toBe(true);
    expect(boqs.awaitsReview(row(1, { review: ['duplicate'] }))).toBe(false);
    expect(boqs.progressLabel(row(1, { progress: 'ordered' }), 'en')).toEqual({
      label: 'Ordered',
      tone: 'done',
    });
    expect(boqs.progressLabel(row(1), 'en')).toBeNull();
    expect(boqs.canCart(boq({ rows: [row(1, { progress: 'ordered' })] }))).toBe(false);
    expect(boqs.importing(boq({ expectedRows: 250 }))).toEqual({ kept: 3, expected: 250 });
    expect(boqs.importing(boq())).toBeNull();
  });

  it('shows the working core-api did, with the wastage in force', () => {
    const worked = row(1, {
      quantity: '220',
      cartQuantity: 13,
      conversionDetail: {
        basis: 'area',
        wastageBps: 1500,
        per: '20.67',
        perUnit: 'sqft',
        container: 'box',
        exact: '12.24',
      },
    });
    expect(boqs.conversionText(worked, 'en')).toBe(
      '220 sq ft with 15% wastage is 12.24 boxes of 20.67 sq ft each, so 13 to buy',
    );
  });

  it('reads a correction form and says each correction kept', () => {
    expect(
      boqs.parseCorrection(
        form({
          rowNo: '7',
          item: ' Floor tile ',
          quantity: '1200',
          unit: 'sq ft',
          size: '',
          room: '',
        }),
      ),
    ).toEqual({
      ok: true,
      value: {
        rowNo: 7,
        body: { item: 'Floor tile', size: null, quantity: '1200', unit: 'sq ft', room: null },
      },
    });
    expect(boqs.parseCorrection(form({ rowNo: '7', item: 'T', quantity: '1,200' })).ok).toBe(false);
    expect(boqs.parseCorrection(form({ rowNo: '7', item: '', quantity: '2' })).ok).toBe(false);
    // Too long is refused, never cut.
    expect(
      boqs.parseCorrection(form({ rowNo: '7', item: 'T', quantity: '2', room: 'x'.repeat(61) })).ok,
    ).toBe(false);
    expect(
      boqs.correctionText(
        {
          before: { quantity: null },
          after: { quantity: '1200' },
          actorId: 'usr_1',
          correctedAt: '2026-11-07T05:00:00.000Z',
        },
        'en',
      ),
    ).toBe('quantity: (blank) → 1200');
  });

  it('renders the source, the review notes, the correction form open, and its history', () => {
    const corrected = {
      ...read,
      corrections: [
        {
          before: { room: 'Bath' },
          after: { room: 'Master bath' },
          actorId: 'usr_1',
          correctedAt: '2026-11-07T05:00:00.000Z',
        },
      ],
    };
    const html = renderToStaticMarkup(<BoqReview boq={boq({ rows: [corrected] })} />);
    expect(html).toContain(
      'Read from sheet “Ground floor”, row 4, written as: Floor tile · 1,200 · sq ft.',
    );
    expect(html).toContain('The quantity reads two ways');
    expect(html).toMatch(/<details[^>]*open=""/);
    expect(html).toContain('Correct row 7 as written');
    expect(html).toContain('room: Bath → Master bath');
    expect(html).toContain('name="quantity" value=""');
    expect(html).toContain('<span>Quantity</span>');
  });

  it('names the rows waiting for the next batch, with the cart’s limit', () => {
    expect(renderToStaticMarkup(<RemainingRows boq={boq()} remaining={[]} cartLimit={50} />)).toBe(
      '',
    );
    const html = renderToStaticMarkup(
      <RemainingRows boq={boq()} remaining={[2, 3]} cartLimit={1} />,
    );
    expect(html).toContain('Your cart holds at most 1 items, so 2 rows wait.');
    expect(html).toContain('Row 3: Wall paint');
  });

  it('sends batches from the server’s count, realigns once on a gap, and stops on a refusal', async () => {
    const rows = Array.from({ length: 5 }, (_, i) => ({
      item: `Row ${i + 1}`,
      quantity: '1',
      source: { sheet: null, line: i + 2, page: null as null, cells: {} },
    }));
    const calls: number[] = [];
    let kept = 2;
    const send = vi.fn(async (b: { fromRowNo: number; rows: unknown[] }) => {
      calls.push(b.fromRowNo);
      if (b.fromRowNo !== kept + 1)
        return { ok: false as const, error: 'BOQ_BATCH_GAP', nextRowNo: kept + 1 };
      kept += b.rows.length;
      return { ok: true as const, id: BOQ, kept };
    });
    expect(await upload.sendBatches(send, BOQ, rows, 2, 2)).toEqual({ ok: true, kept: 5 });
    expect(calls).toEqual([3, 5]);
    // The page's count was behind the server's: one realignment, then on.
    kept = 4;
    calls.length = 0;
    expect(await upload.sendBatches(send, BOQ, rows, 2, 2)).toEqual({ ok: true, kept: 5 });
    expect(calls).toEqual([3, 5]);
    const refuse = vi.fn(async () => ({ ok: false as const, error: 'BOQ_INVALID' }));
    expect(await upload.sendBatches(refuse, BOQ, rows, 0, 2)).toEqual({
      ok: false,
      error: 'BOQ_INVALID',
      kept: 0,
    });
  });
});

describe('TD-02 review: a real workbook, resuming, the kept file', () => {
  it('reads a real two-sheet workbook through read-excel-file, heading and number cell included', async () => {
    // The node build of the same reader: the browser build needs a DOM the unit tests do not have.
    const { default: readAll } = await import('read-excel-file/node');
    const sheets = await readAll(Buffer.from(boqWorkbook()));
    const read = file.readBoqWorkbook(sheets as unknown as WorkbookSheets);
    expect(read.problem).toBeNull();
    expect(read.sheets).toEqual([
      { name: 'Ground floor', rows: 3, read: true },
      { name: 'First floor', rows: 1, read: true },
    ]);
    expect(
      read.rows.map((r) => [
        r.source.sheet,
        r.source.line,
        r.quantity ?? null,
        r.source.quantityIsNumber ?? false,
      ]),
    ).toEqual([
      ['Ground floor', 3, null, false],
      ['Ground floor', 4, null, false],
      ['Ground floor', 5, '12', true],
      ['First floor', 2, null, false],
    ]);
    expect(read.review).toEqual({ ambiguous: 2, headings: 1 });
  });

  it('resumes only from the file the kept rows came from', () => {
    const rows = file.readBoqText('item,qty\nTile,4\nGrout,2\n').rows;
    const kept = rows.slice(0, 1).map((r) => ({ ...r.source, cells: { ...r.source.cells } }));
    expect(file.sameKeptRows(rows, kept)).toBe(true);
    const other = file.readBoqText('item,qty\nTile,5\nGrout,2\n').rows;
    expect(file.sameKeptRows(other, kept)).toBe(false);
    expect(file.sameKeptRows(rows, [null])).toBe(false);
  });

  it('links the kept file as a download while the BOQ is live', () => {
    expect(renderToStaticMarkup(<SourceFileLink boq={boq()} />)).toBe('');
    const med = ID('med', 'M');
    const html = renderToStaticMarkup(<SourceFileLink boq={boq({ sourceMediaId: med })} />);
    expect(html).toContain(`href="/account/boqs/${BOQ}/file"`);
    expect(html).toContain('download=""');
    expect(
      renderToStaticMarkup(
        <SourceFileLink boq={boq({ sourceMediaId: med, status: 'discarded' })} />,
      ),
    ).toBe('');
  });
});
