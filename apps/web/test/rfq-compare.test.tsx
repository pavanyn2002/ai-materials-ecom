// TD-03 on the web (docs/design/rfqs.md §10): the choice carried in the page's address, the bids
// with their goods with GST, stock and origin (a bid checkout would refuse cannot be chosen), the
// BOQ rows not asked for and why, the landed cost with its order form carrying the bids' versions
// and the amount shown, and the BOQ's form asking for bids.
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { RfqCompareView, RfqQuoteView, RfqView } from '../src/lib/account/types';

vi.mock('../src/app/account/(signed-in)/rfqs/actions', () => {
  const action = async () => undefined;
  return {
    postRfq: action,
    cancelRfq: action,
    orderRfq: action,
    quoteRfq: action,
    askRfqApproval: action,
  };
});
vi.mock('../src/app/account/(signed-in)/boqs/actions', () => ({
  askForBids: async () => undefined,
}));

const compare = await import('../src/lib/account/rfq-compare');
const rfqs = await import('../src/lib/account/rfqs');
const boqs = await import('../src/lib/account/boqs');
const { RfqComparison } = await import('../src/components/account/rfq-view');
const { RfqBoqRows, RfqLanded } = await import('../src/components/account/rfq-landed');
const { BoqAskForBids } = await import('../src/components/account/boq-ask-bids');

const ID = (prefix: string, c: string) => `${prefix}_${c.repeat(26)}`;
const RFQ = ID('rfq', 'R');
const BOQ = ID('boq', 'B');
const ADR = ID('adr', 'A');
const BID = { one: ID('rfb', '1'), two: ID('rfb', '2') };
const NOW = new Date('2026-10-21T06:00:00.000Z');

const answer = (unitPricePaise: string) => ({
  lineNo: 1,
  offerId: ID('cpi', 'O'),
  variantId: ID('var', 'V'),
  unitPricePaise,
  linePaise: String(BigInt(unitPricePaise) * 20n),
  deliveryBy: '2026-11-05',
});

const rfq: RfqView = {
  id: RFQ,
  status: 'open',
  city: 'Bengaluru',
  pincode: '560102',
  wantedBy: '2026-11-10',
  note: null,
  closesAt: '2026-11-04T18:30:00.000Z',
  createdAt: '2026-10-21T05:00:00.000Z',
  checkoutId: null,
  buyerOrgId: null,
  procurementContextId: null,
  boqId: BOQ,
  privateSellerOrgId: null,
  lines: [
    {
      lineNo: 1,
      variantId: ID('var', 'V'),
      categoryId: ID('cat', 'C'),
      description: 'Grey floor tile (TILE-600-GRY)',
      quantity: 20,
      unit: null,
      sources: [
        { boqId: BOQ, rowNo: 1, quantity: 12 },
        { boqId: BOQ, rowNo: 2, quantity: 8 },
      ],
    },
  ],
  bids: [
    {
      id: BID.one,
      version: 3,
      sellerOrgId: ID('org', 'S'),
      sellerName: 'Kaveri Tiles',
      status: 'submitted',
      validUntil: '2026-10-30T12:30:00.000Z',
      expired: false,
      note: null,
      lines: [answer('90000')],
      updatedAt: '2026-10-21T05:00:00.000Z',
    },
    {
      id: BID.two,
      version: 1,
      sellerOrgId: ID('org', 'T'),
      sellerName: 'Deccan Ceramics',
      status: 'submitted',
      validUntil: '2026-10-30T12:30:00.000Z',
      expired: false,
      note: null,
      lines: [answer('88000')],
      updatedAt: '2026-10-21T05:00:00.000Z',
    },
  ],
};

const option = (
  bidId: string,
  over: Partial<RfqCompareView['lines'][number]['options'][number]> = {},
): RfqCompareView['lines'][number]['options'][number] => ({
  bidId,
  bidVersion: 1,
  sellerOrgId: ID('org', 'S'),
  sellerName: 'Kaveri Tiles',
  status: 'submitted',
  validUntil: '2026-10-30T12:30:00.000Z',
  expired: false,
  choosable: true,
  offerId: ID('cpi', 'O'),
  unitPricePaise: '90000',
  taxablePaise: '1800000',
  gstPaise: '324000',
  levyPaise: null,
  goodsPaise: '2124000',
  deliveryBy: '2026-11-05',
  originCity: 'Bengaluru',
  availability: 'in_stock',
  stockFreshness: 'confirmed',
  problems: [],
  ...over,
});

const compared: RfqCompareView = {
  rfqId: RFQ,
  status: 'open',
  open: true,
  lines: [
    {
      lineNo: 1,
      description: 'Grey floor tile (TILE-600-GRY)',
      variantId: ID('var', 'V'),
      quantity: 20,
      unit: null,
      sources: rfq.lines[0]!.sources,
      options: [
        option(BID.one),
        option(BID.two, {
          choosable: false,
          availability: 'short',
          stockFreshness: 'stale',
          problems: ['out_of_stock'],
        }),
      ],
    },
  ],
  rows: [
    {
      boqId: BOQ,
      rowNo: 1,
      item: 'Grey tile',
      quantity: '12',
      unit: 'boxes',
      room: 'Hall',
      lineNo: 1,
      reason: null,
    },
    {
      boqId: BOQ,
      rowNo: 2,
      item: 'Grey tile',
      quantity: '8',
      unit: 'boxes',
      room: 'Kitchen',
      lineNo: 1,
      reason: null,
    },
    {
      boqId: BOQ,
      rowNo: 3,
      item: 'Cladding',
      quantity: '4',
      unit: 'pcs',
      room: null,
      lineNo: null,
      reason: 'unmatched',
    },
  ],
};

const quote: RfqQuoteView = {
  ready: true,
  problems: [],
  lines: [
    {
      lineNo: 1,
      bidId: BID.one,
      bidVersion: 3,
      sellerOrgId: ID('org', 'S'),
      sellerName: 'Kaveri Tiles',
      offerId: ID('cpi', 'O'),
      quantity: 20,
      unitPricePaise: '90000',
      taxablePaise: '1800000',
      gstPaise: '324000',
      goodsPaise: '2124000',
      freightPaise: '50000',
      freightGstPaise: '9000',
      landedPaise: '2183000',
      unitLandedPaise: '109150',
      consignmentKey: 'k',
      deliveryBy: '2026-11-05',
      validUntil: '2026-10-30T12:30:00.000Z',
      rows: [
        { boqId: BOQ, rowNo: 1, quantity: 12, landedPaise: '1309800' },
        { boqId: BOQ, rowNo: 2, quantity: 8, landedPaise: '873200' },
      ],
    },
  ],
  consignments: [
    {
      key: 'k',
      sellerOrgId: ID('org', 'S'),
      sellerName: 'Kaveri Tiles',
      deliveryMode: 'platform',
      freightPaise: '50000',
      freightGstPaise: '9000',
      promisedDate: '2026-10-24',
      lineNos: [1],
    },
  ],
  totals: {
    taxablePaise: '1800000',
    gstPaise: '324000',
    goodsPaise: '2124000',
    freightPaise: '50000',
    freightGstPaise: '9000',
    totalPaise: '2183000',
  },
  payPaise: '2183000',
};

const form = (fields: Record<string, string>) => {
  const data = new FormData();
  for (const [k, v] of Object.entries(fields)) data.append(k, v);
  return data;
};

describe('the choice in the page’s address', () => {
  it('goes there and back, and anything malformed reads as no choice', () => {
    const picks = [
      { lineNo: 1, bidId: BID.one },
      { lineNo: 2, bidId: BID.two },
    ];
    expect(compare.readPick(compare.pickParam(picks))).toEqual(picks);
    expect(compare.readPick(undefined)).toEqual([]);
    expect(compare.readPick(`1.${BID.one},1.${BID.two}`)).toEqual([]);
    expect(compare.readPick(`0.${BID.one}`)).toEqual([]);
    expect(compare.readPick('1.rfb_nope')).toEqual([]);
  });

  it('reads back the bids as priced and the amount shown, ignoring anything else', () => {
    expect(compare.quotedOrder(quote)).toEqual({
      choices: [{ lineNo: 1, bidId: BID.one, bidVersion: 3 }],
      expectedPayPaise: '2183000',
    });
    const read = compare.readQuoted(
      form({ 'version-1': '3', 'version-2': 'x', expectedPayPaise: '2183000' }),
      [1, 2],
    );
    expect([...read.versions]).toEqual([[1, 3]]);
    expect(read.expectedPayPaise).toBe('2183000');
    expect(
      compare.readQuoted(form({ expectedPayPaise: '-5' }), []).expectedPayPaise,
    ).toBeUndefined();
  });
});

describe('the bids compared (§10.2)', () => {
  it('gives each bid its goods with GST, stock and origin; one checkout would refuse is not offered', () => {
    const [line] = rfqs.comparison(rfq, 'en', compared);
    const byId = new Map(line!.options.map((o) => [o.bidId, o]));
    expect(byId.get(BID.one)).toMatchObject({
      acceptable: true,
      goodsPaise: '2124000',
      stock: 'In stock as last counted (counted recently)',
      originCity: 'Bengaluru',
      problem: null,
    });
    expect(byId.get(BID.two)).toMatchObject({
      acceptable: false,
      problem: 'the seller has too few in stock',
    });
    // Without the comparison the bids show as before.
    expect(rfqs.comparison(rfq, 'en')[0]!.options.every((o) => o.goodsPaise === null)).toBe(true);
    expect(
      compare.stockText({ availability: 'untracked', stockFreshness: 'untracked' }, 'en'),
    ).toBe('Stock not counted online');
  });

  it('chooses the bid priced last again, offers the landed cost, and says each row’s line', () => {
    const html = renderToStaticMarkup(
      <RfqComparison
        rfq={rfq}
        attempt="k"
        compared={compared}
        picked={[{ lineNo: 1, bidId: BID.one }]}
      />,
    );
    const tagOf = (value: string) =>
      html.match(new RegExp(`<input[^>]*name="line-1"[^>]*value="${value}"[^>]*>`))?.[0] ?? '';
    expect(tagOf(BID.one)).toContain('checked=""');
    expect(tagOf('none')).not.toContain('checked=""');
    expect(html).not.toContain(`value="${BID.two}"`);
    expect(html).toContain('See the landed cost');
    expect(html).toContain('formNoValidate=""');
    expect(html).toContain('BOQ rows 1, 2');
    expect(html).toContain('₹21,240');
    expect(html).toContain('From Bengaluru');
  });

  it('lists the BOQ rows not asked for, with why', () => {
    const html = renderToStaticMarkup(<RfqBoqRows compared={compared} />);
    expect(html).toContain('Row 3 (Cladding): it is not matched to a product yet.');
    expect(html).not.toContain('Row 1 (');
    const all = { ...compared, rows: compared.rows.slice(0, 2) };
    expect(renderToStaticMarkup(<RfqBoqRows compared={all} />)).toContain(
      'Every row of the BOQ is asked for here.',
    );
  });
});

describe('the landed cost (§10.3)', () => {
  it('shows each line’s landed cost and its rows’ parts, and orders the bids as priced', () => {
    const html = renderToStaticMarkup(
      <RfqLanded rfq={rfq} quote={quote} compared={compared} attempt="key-9" />,
    );
    expect(html).toContain('₹21,830');
    expect(html).toContain('₹590');
    expect(html).toContain('₹1,091.50');
    expect(html).toContain('Row 1 (Grey tile, Hall): ₹13,098');
    expect(html).toContain('Row 2 (Grey tile, Kitchen): ₹8,732');
    expect(html).toContain('Kaveri Tiles: freight ₹590 with GST, delivered by');
    expect(html).toContain('name="expectedPayPaise" value="2183000"');
    expect(html).toContain(`name="line-1" value="${BID.one}"`);
    expect(html).toContain('name="version-1" value="3"');
    expect(html).toContain('name="attempt" value="key-9"');
    expect(html).toContain('Order these bids for ₹21,830');
  });

  it('says why a choice cannot be priced, and offers no order', () => {
    const html = renderToStaticMarkup(
      <RfqLanded
        rfq={rfq}
        quote={{
          ...quote,
          ready: false,
          lines: [],
          consignments: [],
          totals: null,
          payPaise: null,
          problems: [{ lineNo: 1, bidId: BID.two, problems: ['not_serviceable'] }],
        }}
        compared={compared}
        attempt="k"
      />,
    );
    expect(html).toContain('Item 1: it is not delivered to your site.');
    expect(html).not.toContain('expectedPayPaise');
  });
});

describe('asking for bids from a BOQ (§10.1)', () => {
  it('reads the form, and is offered while a matched row is free', () => {
    expect(
      rfqs.parseBidsAsk(form({ addressId: ADR, wantedBy: '2026-11-10', note: ' Lift ' }), NOW),
    ).toEqual({
      ok: true,
      value: { addressId: ADR, wantedBy: '2026-11-10', note: 'Lift' },
    });
    expect(rfqs.parseBidsAsk(form({ addressId: 'x', wantedBy: '2026-11-10' }), NOW)).toEqual({
      ok: false,
      error: 'ADDRESS_NOT_FOUND',
    });
    expect(rfqs.parseBidsAsk(form({ addressId: ADR, wantedBy: '2026-10-21' }), NOW)).toEqual({
      ok: false,
      error: 'rfq_wanted_by',
    });
    const row = (progress: 'in_cart' | 'in_rfq' | 'ordered' | null) =>
      ({ match: { status: 'matched' }, progress }) as never;
    expect(boqs.canAskForBids({ status: 'review', rows: [row(null), row('in_rfq')] })).toBe(true);
    expect(boqs.canAskForBids({ status: 'review', rows: [row('in_cart'), row('ordered')] })).toBe(
      false,
    );
    expect(boqs.canAskForBids({ status: 'discarded', rows: [row(null)] })).toBe(false);
  });

  it('renders the form with the address chosen, and the business’s list for its BOQ', () => {
    const address = {
      id: ADR,
      label: 'Site',
      line1: '9, 2nd Cross',
      city: 'Bengaluru',
      pincode: '560102',
      isDefault: true,
    };
    const html = renderToStaticMarkup(
      <BoqAskForBids
        boq={{ id: BOQ, buyerOrgId: ID('org', 'F') }}
        addresses={[address]}
        attempt="a-1"
        now={NOW}
      />,
    );
    expect(html).toContain(`name="boqId" value="${BOQ}"`);
    expect(html).toContain('name="attempt" value="a-1"');
    expect(html).toContain('min="2026-10-22"');
    expect(html).toContain('Ask for bids');
    expect(html).toContain(`href="/account/rfqs?for=${ID('org', 'F')}"`);
    const none = renderToStaticMarkup(
      <BoqAskForBids boq={{ id: BOQ, buyerOrgId: null }} addresses={[]} attempt="a" now={NOW} />,
    );
    expect(none).toContain('Add your site’s address first to ask for bids');
  });
});
