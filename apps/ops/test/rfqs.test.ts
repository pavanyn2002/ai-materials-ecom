// Buyers' RFQs as Ops see them (rfqs.md §3, §4): states in words, the list's rows, each bid's
// prices against the RFQ's lines and its total, and when Ops may cancel.
import { describe, expect, it } from 'vitest';
import { errorText, noticeText } from '../src/lib/messages';
import {
  BID_STATUS,
  bidLines,
  bidTotalPaise,
  bidValidity,
  canCancelRfq,
  isRfqStatus,
  RFQ_ID,
  RFQ_STATUS,
  RFQ_VIEWS,
  rfqRow,
  type OpsRfq,
  type RfqBid,
} from '../src/lib/rfqs';

const ULID = '01JZ0000000000000000000000';

const bid = (over: Partial<RfqBid> = {}): RfqBid => ({
  id: `rfb_${ULID}`,
  version: 1,
  sellerOrgId: `org_${ULID}`,
  sellerName: 'Tiles Co',
  status: 'submitted',
  validUntil: '2026-10-30T06:30:00Z',
  expired: false,
  note: null,
  lines: [
    {
      lineNo: 1,
      offerId: `cpi_${ULID}`,
      variantId: `var_${ULID}`,
      unitPricePaise: '12000',
      linePaise: '3600000',
      deliveryBy: '2026-11-05',
    },
  ],
  updatedAt: '2026-10-21T06:30:00Z',
  ...over,
});

const rfq = (over: Partial<OpsRfq> = {}): OpsRfq => ({
  id: `rfq_${ULID}`,
  status: 'open',
  city: 'Bengaluru',
  pincode: '560001',
  wantedBy: '2026-11-10',
  note: null,
  closesAt: '2026-11-04T06:30:00Z',
  createdAt: '2026-10-21T06:30:00Z',
  checkoutId: null,
  buyerOrgId: null,
  procurementContextId: null,
  boqId: null,
  privateSellerOrgId: null,
  customerId: `usr_${ULID}`,
  lines: [
    {
      lineNo: 1,
      variantId: `var_${ULID}`,
      categoryId: `cat_${ULID}`,
      description: 'Floor tile 600x600',
      quantity: 300,
      unit: 'boxes',
      sources: [],
    },
    {
      lineNo: 2,
      variantId: null,
      categoryId: `cat_${ULID}`,
      description: 'Tile adhesive',
      quantity: 40,
      unit: 'bags',
      sources: [],
    },
  ],
  bids: [bid()],
  ...over,
});

describe('rfqs', () => {
  it('puts every state in words, with a tab each', () => {
    expect(RFQ_VIEWS.map((v) => v.key)).toEqual([
      'open',
      'ordering',
      'ordered',
      'cancelled',
      'expired',
    ]);
    expect(RFQ_VIEWS.every((v) => RFQ_STATUS[v.key].label.length > 0)).toBe(true);
    expect(BID_STATUS.withdrawn.label).toMatch(/seller/);
    expect(isRfqStatus('ordering')).toBe(true);
    expect(isRfqStatus('toString')).toBe(false);
    expect(RFQ_ID.test(`rfq_${ULID}`)).toBe(true);
    expect(RFQ_ID.test('rfq_x')).toBe(false);
  });

  it('makes a list row', () => {
    expect(rfqRow(rfq())).toEqual({
      id: `rfq_${ULID}`,
      statusLabel: RFQ_STATUS.open.label,
      tone: 'warning',
      place: 'Bengaluru 560001',
      lines: 2,
      bids: 1,
      wantedBy: '10 Nov 2026',
      closesAt: '4 Nov 2026, 12:00 pm',
      customerId: `usr_${ULID}`,
    });
  });

  it('totals a bid and shows it against every line', () => {
    const two = bid({
      lines: [
        ...bid().lines,
        {
          lineNo: 2,
          offerId: `cpi_${ULID}`,
          variantId: `var_${ULID}`,
          unitPricePaise: '45050',
          linePaise: '1802000',
          deliveryBy: '2026-11-06',
        },
      ],
    });
    expect(bidTotalPaise(two)).toBe('5402000');
    expect(bidTotalPaise(bid({ lines: [] }))).toBe('0');
    expect(bidLines(rfq(), bid())).toEqual([
      { lineNo: 1, price: '₹120.00 × 300 = ₹36,000.00', deliveryBy: '5 Nov 2026' },
      { lineNo: 2, price: 'Not bid', deliveryBy: null },
    ]);
  });

  it('says when a bid lapsed', () => {
    expect(bidValidity(bid())).toBe('Until 30 Oct 2026, 12:00 pm');
    expect(bidValidity(bid({ expired: true }))).toMatch(/^Lapsed /);
  });

  it('lets Ops with commerce:manage cancel only an open RFQ', () => {
    expect(canCancelRfq({ status: 'open' }, true)).toBe(true);
    expect(canCancelRfq({ status: 'open' }, false)).toBe(false);
    expect(canCancelRfq({ status: 'ordering' }, true)).toBe(false);
    expect(canCancelRfq({ status: 'cancelled' }, true)).toBe(false);
  });

  it('words the cancel outcome', () => {
    expect(noticeText('rfq_cancelled')).toMatch(/bids end/);
    expect(errorText('RFQ_NOT_OPEN')).toMatch(/no longer open/);
  });
});
