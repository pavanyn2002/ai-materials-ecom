// Sellers' offers, locations and file sync as Ops work them (docs/design/offers.md §4): a location
// from a form, stock and quantities in words, the offers as a file to change and send back, and a
// sync's per-row report summed up.
import { describe, expect, it } from 'vitest';
import {
  offersCsv,
  OUTCOMES,
  parseLocation,
  quantityText,
  stockText,
  syncSummary,
  SYNC_COLUMNS,
} from '../src/lib/offers';

describe('parseLocation', () => {
  it('turns form fields into a location', () => {
    expect(
      parseLocation({
        code: ' blr-1 ',
        name: 'Hosur Road warehouse',
        line1: '22 Hosur Road',
        line2: '',
        city: 'Bengaluru',
        stateCode: 'ka',
        pincode: '560068',
      }),
    ).toEqual({
      ok: true,
      location: {
        code: 'BLR-1',
        name: 'Hosur Road warehouse',
        line1: '22 Hosur Road',
        line2: null,
        city: 'Bengaluru',
        stateCode: 'KA',
        pincode: '560068',
      },
    });
  });

  it('names every problem', () => {
    const result = parseLocation({
      code: 'no spaces',
      name: '',
      line1: '',
      city: 'B',
      stateCode: 'Karnataka',
      pincode: '06800',
    });
    expect(result.ok).toBe(false);
    expect(!result.ok && result.problems).toHaveLength(6);
  });
});

describe('stock and quantities in words', () => {
  it('says what is on hand, held and available, or that stock is not tracked', () => {
    expect(stockText({ tracked: true, onHand: 40, reserved: 3, available: 37 })).toBe(
      '37 available (40 on hand, 3 held)',
    );
    expect(stockText({ tracked: true, onHand: 5, reserved: 0, available: 5 })).toBe('5 available');
    expect(stockText({ tracked: false, onHand: 0, reserved: 0, available: null })).toBe(
      'Not tracked',
    );
  });

  it('gives an order’s limits', () => {
    expect(quantityText(1, null)).toBe('1 or more');
    expect(quantityText(2, 50)).toBe('2 to 50');
  });
});

describe('offersCsv', () => {
  it('writes located offers in the sync’s columns, to change and send back', () => {
    const csv = offersCsv([
      {
        sku: 'TILE-600-GRY',
        locationCode: 'BLR-1',
        pricePaise: '95050',
        mrpPaise: '118000',
        unit: 'BOX',
        leadDays: 2,
        minQuantity: 1,
        maxQuantity: null,
        stock: { tracked: true, onHand: 40, reserved: 0, available: 40 },
        lowStockThreshold: 10,
        status: 'active',
      },
      {
        sku: 'ADH-20',
        locationCode: null,
        pricePaise: '40000',
        mrpPaise: null,
        unit: 'BAG',
        leadDays: 1,
        minQuantity: 2,
        maxQuantity: null,
        stock: { tracked: false, onHand: 0, reserved: 0, available: null },
        lowStockThreshold: null,
        status: 'active',
      },
    ]);
    expect(csv).toBe(
      `${SYNC_COLUMNS.join(',')}\nTILE-600-GRY,BLR-1,950.50,1180,40,2,1,,BOX,10,active\n`,
    );
  });
});

describe('syncSummary', () => {
  const row = (outcome: keyof typeof OUTCOMES) => ({ outcome });
  it('sums a dry run and an applied file', () => {
    expect(syncSummary([row('create'), row('update'), row('unchanged'), row('failed')], true)).toBe(
      'Checked 4 rows: 1 to create, 1 to update, 1 unchanged, 1 with problems. Nothing was saved.',
    );
    expect(syncSummary([row('created'), row('created'), row('failed')], false)).toBe(
      'Applied 3 rows: 2 created, 1 with problems (not applied).',
    );
    expect(syncSummary([row('unchanged')], false)).toBe('Applied 1 row: 1 unchanged.');
  });
});
