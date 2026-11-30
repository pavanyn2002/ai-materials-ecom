// The tablet's bill (seller-pos.md P6, P7): the same goods-line vectors as core-api's rules, the
// checks before a bill can be saved, the seller's UPI link, numbers and years, and the catalogue.
import { describe, expect, it } from 'vitest';
import {
  aboveMrp,
  addToCart,
  billNumber,
  billProblem,
  changeDue,
  financialYear,
  findByCode,
  istDay,
  lineFor,
  percentHalfUp,
  priceLine,
  searchItems,
  syncBody,
  taxByRate,
  totalsOf,
  unitWithGst,
  upiLink,
  type CartLine,
  type PosItem,
} from '../src/lib/pos-bill';

const tile: PosItem = {
  offerId: 'cpi_tile',
  variantId: 'var_tile',
  sku: 'TILE-600-GRY',
  gtin: '8901234567890',
  title: 'Grey floor tile',
  description: 'Grey floor tile (600 x 600), SKU TILE-600-GRY',
  hsn: '69072100',
  unit: 'BOX',
  pricePaise: '100000',
  mrpPaise: '130000',
  gstRateBps: 1800,
  onSale: true,
  stockTracked: true,
  available: 10,
};
const glue: PosItem = {
  ...tile,
  offerId: 'cpi_glue',
  sku: 'ADH-20',
  gtin: null,
  title: 'Tile adhesive 20 kg',
  description: 'Tile adhesive 20 kg, SKU ADH-20',
  hsn: '3214',
  unit: 'BAG',
  pricePaise: '40000',
  mrpPaise: null,
};
const line = (over: Partial<CartLine> = {}): CartLine => ({
  offerId: 'cpi_tile',
  quantity: 1,
  unitPricePaise: 100_000n,
  gstRateBps: 1800,
  mrpPaise: null,
  ...over,
});

describe('GST at the shop (P6)', () => {
  it('matches core-api: half-up per line, the odd paisa to CGST', () => {
    expect(percentHalfUp(1001n, 500)).toBe(50n);
    expect(percentHalfUp(1010n, 500)).toBe(51n);
    expect(priceLine(line({ unitPricePaise: 1020n, gstRateBps: 500 }))).toMatchObject({
      taxablePaise: 1020n,
      cgstPaise: 26n,
      sgstPaise: 25n,
      totalPaise: 1071n,
    });
    expect(unitWithGst(100_000n, 1800)).toBe(118_000n);
    const priced = [
      line({ quantity: 2 }),
      line({ offerId: 'cpi_glue', unitPricePaise: 40_000n, gstRateBps: 500 }),
    ].map(priceLine);
    expect(totalsOf(priced)).toEqual({
      taxablePaise: 240_000n,
      cgstPaise: 19_000n,
      sgstPaise: 19_000n,
      totalPaise: 278_000n,
    });
    expect(taxByRate(priced).map((r) => r.rateBps)).toEqual([500, 1800]);
    expect(taxByRate([...priced, priceLine(line())])[1]).toMatchObject({ taxablePaise: 300_000n });
  });

  it('never sells above the MRP with GST', () => {
    expect(aboveMrp(line({ mrpPaise: 117_999n }))).toBe(true);
    expect(aboveMrp(line({ mrpPaise: 118_000n }))).toBe(false);
    expect(aboveMrp(line())).toBe(false);
  });
});

describe('what stops a bill (P7)', () => {
  const total = 118_000n;
  const cash = [{ method: 'cash' as const, amountPaise: total }];
  it('says why in words, or nothing when it can be saved', () => {
    expect(billProblem([], cash, {})).toMatch(/Add an item/);
    expect(billProblem([line({ quantity: 0 })], cash, {})).toMatch(/at least one unit/);
    expect(billProblem([line({ unitPricePaise: 0n })], cash, {})).toMatch(/needs a price/);
    expect(billProblem([line({ mrpPaise: 100n })], cash, {})).toMatch(/above its MRP/);
    expect(billProblem([line()], cash, { phone: '123' })).toMatch(/10 digits/);
    expect(billProblem([line()], cash, { gstin: 'NOPE' })).toMatch(/right form/);
    expect(billProblem([line()], cash, { gstin: '29AAECK1234M1Z2' })).toMatch(/legal name/);
    expect(billProblem([line()], [], {})).toMatch(/how the customer pays/);
    expect(billProblem([line()], [...cash, { method: 'cash', amountPaise: 0n }], {})).toMatch(
      /how the customer pays/,
    );
    expect(billProblem([line()], [{ method: 'card', amountPaise: 0n }], {})).toMatch(
      /pays something/,
    );
    expect(billProblem([line()], [{ method: 'card', amountPaise: 1n }], {})).toMatch(/add up/);
    expect(billProblem([line()], [{ ...cash[0]!, receivedPaise: 1n }], {})).toMatch(
      /Cash received/,
    );
    expect(
      billProblem([line()], [{ method: 'credit', amountPaise: total }], { name: 'Ravi' }),
    ).toMatch(/name and phone/);
    expect(
      billProblem([line()], [{ method: 'credit', amountPaise: total }], {
        name: 'Ravi',
        phone: '9876543210',
      }),
    ).toBeNull();
    expect(
      billProblem([line()], cash, { gstin: '29AAECK1234M1Z2', legalName: 'Kaveri Builders' }),
    ).toBeNull();
  });

  it('gives change from cash received', () => {
    expect(changeDue({ method: 'cash', amountPaise: 118_000n, receivedPaise: 120_000n })).toBe(
      2_000n,
    );
    expect(changeDue({ method: 'cash', amountPaise: 118_000n })).toBe(0n);
    expect(changeDue(undefined)).toBe(0n);
  });
});

describe('the seller’s own UPI request (D26)', () => {
  it('names the seller’s VPA and the exact amount', () => {
    const link = upiLink({
      upiId: 'kaveri@okaxis',
      upiName: 'Kaveri',
      amountPaise: 118_050n,
      note: 'Bill',
    });
    expect(link).toBe('upi://pay?pa=kaveri%40okaxis&pn=Kaveri&am=1180.50&cu=INR&tn=Bill');
    expect(upiLink({ upiId: null, upiName: null, amountPaise: 1n, note: '' })).toBeNull();
    expect(upiLink({ upiId: 'not-a-vpa', upiName: 'x', amountPaise: 1n, note: '' })).toBeNull();
    expect(upiLink({ upiId: 'a@b.c', upiName: null, amountPaise: 0n, note: '' })).toBeNull();
  });
});

describe('numbers and years (P1)', () => {
  it('reads the year in IST and prints the seller’s number', () => {
    expect(financialYear(new Date('2026-03-31T18:29:59Z'))).toBe('2025-26');
    expect(financialYear(new Date('2026-03-31T18:30:00Z'))).toBe('2026-27');
    expect(istDay(new Date('2026-10-13T20:00:00Z'))).toBe('2026-10-14');
    expect(billNumber('KBS', '2026-27', 7)).toBe('KBS/2627/000007');
  });
});

describe('the bill as core-api takes it', () => {
  it('writes paise as strings, trims the customer and keeps cash received only for cash', () => {
    const body = syncBody({
      clientId: 'c1',
      number: 'KBS/2627/000001',
      billedAt: '2026-10-13T06:00:00.000Z',
      lines: [line({ mrpPaise: 130_000n })],
      customer: { name: '  Ravi ', gstin: '29aaeck1234m1z2', legalName: ' Kaveri ' },
      tenders: [
        { method: 'card', amountPaise: 100_000n, receivedPaise: 5n, reference: ' 1234 ' },
        { method: 'cash', amountPaise: 18_000n, receivedPaise: 20_000n },
      ],
    });
    expect(body).toEqual({
      clientId: 'c1',
      number: 'KBS/2627/000001',
      billedAt: '2026-10-13T06:00:00.000Z',
      lines: [
        {
          offerId: 'cpi_tile',
          quantity: 1,
          unitPricePaise: '100000',
          gstRateBps: 1800,
          mrpPaise: '130000',
        },
      ],
      customer: { name: 'Ravi', phone: undefined, gstin: '29AAECK1234M1Z2', legalName: 'Kaveri' },
      tenders: [
        { method: 'card', amountPaise: '100000', receivedPaise: null, reference: '1234' },
        { method: 'cash', amountPaise: '18000', receivedPaise: '20000', reference: null },
      ],
      totals: {
        taxablePaise: '100000',
        cgstPaise: '9000',
        sgstPaise: '9000',
        totalPaise: '118000',
      },
    });
    expect(
      syncBody({ ...body, lines: [line()], customer: { legalName: 'X' }, tenders: [] }).customer
        .legalName,
    ).toBeUndefined();
  });
});

describe('the shop’s catalogue on the tablet', () => {
  it('finds a scanned barcode or a typed SKU exactly, and searches by every word', () => {
    expect(findByCode([tile, glue], '8901234567890')).toBe(tile);
    expect(findByCode([tile, glue], ' adh-20 ')).toBe(glue);
    expect(findByCode([tile, glue], '')).toBeUndefined();
    expect(findByCode([tile, glue], 'NOPE')).toBeUndefined();
    expect(searchItems([tile, glue], 'tile')).toEqual([tile, glue]);
    expect(searchItems([tile, glue], 'grey tile')).toEqual([tile]);
    expect(searchItems([tile, glue], '  ')).toEqual([]);
    expect(searchItems([tile, glue], 'tile', 1)).toEqual([tile]);
  });

  it('adds one more of an item already on the bill, and nothing without a GST rate', () => {
    const once = addToCart([], tile);
    expect(once).toEqual([
      {
        offerId: 'cpi_tile',
        quantity: 1,
        unitPricePaise: 100_000n,
        gstRateBps: 1800,
        mrpPaise: 130_000n,
      },
    ]);
    expect(addToCart(once, tile)[0]!.quantity).toBe(2);
    expect(addToCart(once, glue)).toHaveLength(2);
    expect(addToCart(once, { ...glue, gstRateBps: null })).toEqual(once);
    expect(lineFor({ ...glue, gstRateBps: null })).toBeNull();
    expect(lineFor(glue, 3)).toMatchObject({ quantity: 3, mrpPaise: null });
  });
});
