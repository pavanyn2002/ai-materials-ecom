// The anchor sellers' price lists (materials-orders.md §5, D16): one item from a form, or many
// pasted as CSV, checked before they are sent.
import { describe, expect, it } from 'vitest';
import { MAX_PRICE_ITEMS, parsePriceCsv, parsePriceItem, priceCsv } from '../src/lib/price-list';

const V1 = 'var_01J9Z8Y7X6W5V4T3S2R1Q0P9N8';
const V2 = 'var_01J9Z8Y7X6W5V4T3S2R1Q0P9N9';

describe('parsePriceItem', () => {
  it('turns form fields into an API item', () => {
    expect(
      parsePriceItem({
        variantId: ` ${V1} `,
        price: '1,250.50',
        unit: 'box',
        minQuantity: '4',
        status: 'withdrawn',
      }),
    ).toEqual({
      ok: true,
      item: {
        variantId: V1,
        pricePaise: '125050',
        unit: 'BOX',
        minQuantity: 4,
        status: 'withdrawn',
      },
    });
  });

  it('defaults the minimum to 1 and the status to active', () => {
    expect(parsePriceItem({ variantId: V1, price: '80', unit: 'NOS' })).toEqual({
      ok: true,
      item: { variantId: V1, pricePaise: '8000', unit: 'NOS', minQuantity: 1, status: 'active' },
    });
  });

  it('names every problem in words', () => {
    const result = parsePriceItem({
      variantId: 'SKU-1',
      price: '12.345',
      unit: 'dozen',
      minQuantity: '0',
      status: 'gone',
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.problems).toEqual([
      'The variant id looks like var_ followed by 26 letters and digits.',
      'The price is rupees above zero, with at most two decimals.',
      'The unit is one of NOS, PCS, BOX, BAG, ROL, SET, LTR, KGS, SQF, SQM, MTR.',
      'The minimum quantity is a whole number from 1 to 100000.',
      'The status is active or withdrawn.',
    ]);
  });

  it('refuses a fractional minimum', () => {
    const result = parsePriceItem({ variantId: V1, price: '1', unit: 'NOS', minQuantity: '1.5' });
    expect(result.ok).toBe(false);
  });
});

describe('parsePriceCsv', () => {
  it('reads lines with a header row', () => {
    const csv = [
      'variant_id,price_rupees,unit,min_quantity,status',
      `${V1},450,BAG,10,active`,
      `${V2},"1,200.50",sqm,,`,
    ].join('\n');
    expect(parsePriceCsv(csv)).toEqual({
      items: [
        { variantId: V1, pricePaise: '45000', unit: 'BAG', minQuantity: 10, status: 'active' },
        { variantId: V2, pricePaise: '120050', unit: 'SQM', minQuantity: 1, status: 'active' },
      ],
      problems: [],
    });
  });

  it('reads tab-separated lines pasted from a spreadsheet, without a header', () => {
    const result = parsePriceCsv(`${V1}\t450\tBAG\r\n\r\n${V2}\t99.9\tLTR\t2\twithdrawn\r\n`);
    expect(result.problems).toEqual([]);
    expect(result.items.map((i) => i.pricePaise)).toEqual(['45000', '9990']);
    expect(result.items[1]?.status).toBe('withdrawn');
  });

  it('gives each problem its line number', () => {
    const csv = ['variant_id,price_rupees,unit', `${V1},abc,BAG`, `${V2},10`, `${V1},12,NOS`].join(
      '\n',
    );
    expect(parsePriceCsv(csv).problems).toEqual([
      { line: 2, message: 'The price is rupees above zero, with at most two decimals.' },
      {
        line: 3,
        message: 'The unit is one of NOS, PCS, BOX, BAG, ROL, SET, LTR, KGS, SQF, SQM, MTR.',
      },
      { line: 4, message: `${V1} is already on line 2; each variant appears once.` },
    ]);
  });

  it('keeps a quoted field with an escaped quote together', () => {
    const result = parsePriceCsv(`"${V1}","1,000",BOX,"2",""""`);
    expect(result.problems).toEqual([{ line: 1, message: 'The status is active or withdrawn.' }]);
  });

  it('needs at least one line', () => {
    expect(parsePriceCsv(' \n\n').problems).toEqual([
      { line: 0, message: 'Paste at least one line.' },
    ]);
  });

  it(`refuses more than ${MAX_PRICE_ITEMS} lines at once`, () => {
    const many = Array.from(
      { length: MAX_PRICE_ITEMS + 1 },
      (_, i) => `var_${String(i).padStart(26, '0')},10,NOS`,
    ).join('\n');
    expect(parsePriceCsv(many).problems).toEqual([
      { line: 0, message: `Send at most ${MAX_PRICE_ITEMS} lines at once; split the list.` },
    ]);
  });
});

describe('priceCsv', () => {
  it('writes a list back as CSV that parses to the same items', () => {
    const items = [
      {
        variantId: V1,
        pricePaise: '120050',
        unit: 'SQM' as const,
        minQuantity: 3,
        status: 'withdrawn' as const,
      },
    ];
    const csv = priceCsv(items);
    expect(csv).toBe(
      `variant_id,price_rupees,unit,min_quantity,status\n${V1},1200.50,SQM,3,withdrawn\n`,
    );
    expect(parsePriceCsv(csv).items).toEqual(items);
  });
});
