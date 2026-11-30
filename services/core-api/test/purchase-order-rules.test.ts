// A purchase order's rules (docs/design/purchasing.md §9; plan TD-06): its number in the
// business's series, what the first revision records, what an amendment may change, and when the
// supplier still owes an acknowledgment; and where its goods stand, read from its fulfilment
// order.
import { describe, expect, it } from 'vitest';
import {
  amendedBody,
  awaitsAcknowledgment,
  cancelledBody,
  firstRevisionOf,
  PO_NUMBER_FORMAT,
  PO_NUMBER_FORMAT_PATTERN,
  progressOf,
  purchaseOrderNumber,
  seriesPeriod,
  type OrderLine,
  type PoRevisionBody,
} from '../src/modules/commerce';

const FY = '2026-27';

const line: OrderLine = {
  lineNo: 1,
  listItemId: null,
  priceItemId: 'cpi_01M4T000000000000000000001',
  variantId: 'var_01M4T000000000000000000001',
  sku: 'TILE-600',
  description: 'Vitrified tile 600 × 600 mm, ivory, matt',
  categoryId: 'cat_01M4T000000000000000000001',
  hsn: '6907',
  unit: 'BOX',
  quantity: 12,
  unitPricePaise: '100000',
  taxablePaise: '1200000',
  gstRateBps: 1800,
  gstPaise: '216000',
  totalPaise: '1416000',
};

function first(): PoRevisionBody {
  return firstRevisionOf({
    order: {
      sellerOrgId: 'org_01M4T00000000000000000000B',
      locationId: 'slo_01M4T000000000000000000001',
      deliveryMode: 'platform',
      interstate: false,
      addressId: 'adr_01M4T0000000000000000S1TE1',
      city: 'Bengaluru',
      pincode: '560001',
      siteStateCode: '29',
      wantedBy: '2026-10-20',
      promisedDate: '2026-10-16',
      lines: [line],
      taxablePaise: 1_200_000n,
      gstPaise: 216_000n,
      levyPaise: 0n,
      amountPaise: 1_416_000n,
      freightPaise: 50_000n,
      freightGstRateBps: 1800,
      freightGstPaise: 9_000n,
    },
    checkout: {
      buyerOrgId: 'org_01M4T00000000000000000000T',
      buyer: { legalName: 'Nagu Design Studio Private Limited', gstin: null, address: null },
      procurementContextId: null,
      payWith: 'trade_credit',
      emi: false,
    },
    placement: {
      supplier: {
        orgId: 'org_01M4T00000000000000000000B',
        legalName: 'Kaveri Tiles Private Limited',
        gstin: '29AAECK1234M1Z2',
        address: '1 Industrial Area, Bengaluru, KA 560058',
        stateCode: '29',
      },
      packs: { [line.variantId]: { netQuantity: '1.44', netQuantityUnit: 'sqm' } },
    },
    approvalId: 'pap_01M4T000000000000000000001',
    paidAt: new Date('2026-10-13T06:00:00.000Z'),
  });
}

describe('a purchase order’s number (P16)', () => {
  it('fills the year and the padded running number into the format', () => {
    expect(purchaseOrderNumber(PO_NUMBER_FORMAT, 5, FY, 1)).toBe('PO/2627/00001');
    expect(purchaseOrderNumber('TPO-{seq}', 3, FY, 42)).toBe('TPO-042');
    // A number longer than the padding is written in full.
    expect(purchaseOrderNumber('{fy}-{seq}', 2, FY, 12345)).toBe('2627-12345');
  });

  it('draws from the year’s series only when the format names the year', () => {
    expect(seriesPeriod(PO_NUMBER_FORMAT, FY)).toBe(FY);
    expect(seriesPeriod('TPO-{seq}', FY)).toBe('');
  });

  it('takes a format with one running number, at most one year, and plain characters', () => {
    const ok = (format: string) => new RegExp(PO_NUMBER_FORMAT_PATTERN).test(format);
    expect(ok(PO_NUMBER_FORMAT)).toBe(true);
    expect(ok('{seq}')).toBe(true);
    expect(ok('A-{seq}/{fy}')).toBe(true);
    expect(ok('PO/{fy}')).toBe(false);
    expect(ok('PO/{seq}/{seq}')).toBe(false);
    expect(ok('{fy}{fy}{seq}')).toBe(false);
    expect(ok('po/{seq}')).toBe(false);
    expect(ok('PO {seq}')).toBe(false);
    expect(ok('PO/{year}/{seq}')).toBe(false);
  });
});

describe('a revision’s terms (P15, P19)', () => {
  it('records both parties, the lines with their packs, the freight, the site and the payment', () => {
    const body = first();
    expect(body.buyer).toEqual({
      orgId: 'org_01M4T00000000000000000000T',
      legalName: 'Nagu Design Studio Private Limited',
      gstin: null,
      address: null,
    });
    expect(body.supplier.gstin).toBe('29AAECK1234M1Z2');
    expect(body.lines).toEqual([
      {
        lineNo: 1,
        variantId: line.variantId,
        sku: 'TILE-600',
        description: line.description,
        hsn: '6907',
        unit: 'BOX',
        quantity: 12,
        pack: { netQuantity: '1.44', netQuantityUnit: 'sqm' },
        unitPricePaise: '100000',
        taxablePaise: '1200000',
        gstRateBps: 1800,
        gstPaise: '216000',
        totalPaise: '1416000',
        sample: false,
      },
    ]);
    expect(body.freight).toEqual({ paise: '50000', gstRateBps: 1800, gstPaise: '9000' });
    expect(body.totals).toEqual({
      taxablePaise: '1200000',
      gstPaise: '216000',
      levyPaise: '0',
      goodsPaise: '1416000',
      totalPaise: '1475000',
    });
    expect(body.site).toMatchObject({ city: 'Bengaluru', pincode: '560001', stateCode: '29' });
    expect(body.payment).toEqual({
      payWith: 'trade_credit',
      emi: false,
      paidAt: '2026-10-13T06:00:00.000Z',
    });
    expect(body).toMatchObject({
      wantedBy: '2026-10-20',
      promisedDate: '2026-10-16',
      approvalId: 'pap_01M4T000000000000000000001',
      termsNote: null,
      cancellation: null,
    });
  });

  it('amends the date wanted and the buyer’s terms, and nothing else', () => {
    const body = first();
    const amended = amendedBody(body, {
      wantedBy: '2026-10-25',
      termsNote: '  Unload at gate 2. ',
    });
    expect(amended.changed).toEqual(['wantedBy', 'termsNote']);
    expect(amended.body).toEqual({
      ...body,
      wantedBy: '2026-10-25',
      termsNote: 'Unload at gate 2.',
    });
    // The same again, or nothing at all, changes nothing; null takes a value off.
    expect(amendedBody(amended.body, { wantedBy: '2026-10-25' }).changed).toEqual([]);
    expect(amendedBody(amended.body, {}).changed).toEqual([]);
    expect(amendedBody(amended.body, { termsNote: '   ' })).toMatchObject({
      changed: ['termsNote'],
      body: { termsNote: null },
    });
    expect(amendedBody(amended.body, { wantedBy: null }).body.wantedBy).toBeNull();
    // The first revision is untouched.
    expect(body.wantedBy).toBe('2026-10-20');
  });

  it('ends with who cancelled it and why, its lines kept as ordered', () => {
    const body = first();
    const ended = cancelledBody(body, 'customer', 'Bought elsewhere.');
    expect(ended.cancellation).toEqual({ by: 'customer', reason: 'Bought elsewhere.' });
    expect(ended.lines).toEqual(body.lines);
    expect(body.cancellation).toBeNull();
  });
});

describe('the supplier’s acknowledgment (P17)', () => {
  it('is owed for the revision in force, never for a draft', () => {
    const po = { status: 'issued' as const, revision: 2, acknowledgedRevision: 1 };
    expect(awaitsAcknowledgment(po)).toBe(true);
    expect(awaitsAcknowledgment({ ...po, acknowledgedRevision: 2 })).toBe(false);
    expect(awaitsAcknowledgment({ ...po, acknowledgedRevision: null })).toBe(true);
    expect(awaitsAcknowledgment({ status: 'draft', revision: 0, acknowledgedRevision: null })).toBe(
      false,
    );
  });
});

describe('where its goods stand (P18)', () => {
  const issued = { status: 'issued' as const, revision: 2, acknowledgedRevision: 1 };
  const waiting = { status: 'paid' as const, dispatchedAt: null, deliveredAt: null };
  const at = new Date('2026-10-15T06:30:00.000Z');

  it('reads the fulfilment order against the purchase order', () => {
    expect(progressOf(issued, waiting)).toBe('issued');
    // An acknowledgment counts for the revision in force only.
    expect(progressOf({ ...issued, acknowledgedRevision: 2 }, waiting)).toBe('acknowledged');
    expect(progressOf(issued, { ...waiting, status: 'confirmed' })).toBe('issued');
    expect(progressOf(issued, { ...waiting, status: 'dispatched', dispatchedAt: at })).toBe(
      'dispatched',
    );
    for (const status of ['delivered', 'claimed', 'returning', 'released'] as const) {
      expect(progressOf(issued, { status, dispatchedAt: at, deliveredAt: at })).toBe('delivered');
    }
  });

  it('says cancelled whatever the order went through before', () => {
    const cancelled = { status: 'cancelled' as const, revision: 3, acknowledgedRevision: 3 };
    expect(progressOf(cancelled, { ...waiting, status: 'refunding' })).toBe('cancelled');
    expect(progressOf(cancelled, { ...waiting, status: 'refunded' })).toBe('cancelled');
  });
});
