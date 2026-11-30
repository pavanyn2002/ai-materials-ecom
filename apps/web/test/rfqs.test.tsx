// A buyer's RFQs (docs/design/rfqs.md §3, §4, R1, R4): states in words, the bids compared line by
// line with those that can be accepted first and cheapest first, expired and withdrawn bids tagged
// and never offered, the request and order forms read into core-api's bodies, the errors in words,
// and the pieces as they render, with labels and a fieldset per line.
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { RfqView } from '../src/lib/account/types';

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

const rfqs = await import('../src/lib/account/rfqs');
const { RfqComparison, RfqFacts, RfqList, RfqNext, RfqRequestForm } =
  await import('../src/components/account/rfq-view');

const ID = (prefix: string, c: string) => `${prefix}_${c.repeat(26)}`;
const RFQ = ID('rfq', 'R');
const ADR = ID('adr', 'A');
const CAT = ID('cat', 'C');
const BID = {
  cheap: ID('rfb', '1'),
  dear: ID('rfb', '2'),
  old: ID('rfb', '3'),
  gone: ID('rfb', '4'),
};
const NOW = new Date('2026-10-21T06:00:00.000Z');

const bid = (
  id: string,
  sellerName: string,
  unitPricePaise: string,
  over: Partial<RfqView['bids'][number]> = {},
): RfqView['bids'][number] => ({
  id,
  version: 1,
  sellerOrgId: ID('org', 'S'),
  sellerName,
  status: 'submitted',
  validUntil: '2026-10-30T12:30:00.000Z',
  expired: false,
  note: null,
  lines: [
    {
      lineNo: 1,
      offerId: ID('cpi', 'O'),
      variantId: ID('var', 'V'),
      unitPricePaise,
      linePaise: String(BigInt(unitPricePaise) * 2000n),
      deliveryBy: '2026-11-05',
    },
  ],
  updatedAt: '2026-10-21T05:00:00.000Z',
  ...over,
});

const rfq = (over: Partial<RfqView> = {}): RfqView => ({
  id: RFQ,
  status: 'open',
  city: 'Bengaluru',
  pincode: '560102',
  wantedBy: '2026-11-10',
  note: 'Unloading by hand',
  closesAt: '2026-11-04T18:30:00.000Z',
  createdAt: '2026-10-21T05:00:00.000Z',
  checkoutId: null,
  buyerOrgId: null,
  procurementContextId: null,
  boqId: null,
  privateSellerOrgId: null,
  lines: [
    {
      lineNo: 1,
      variantId: ID('var', 'V'),
      categoryId: CAT,
      description: 'Glazed vitrified tile 600×600',
      quantity: 2000,
      unit: 'boxes',
      sources: [],
    },
    {
      lineNo: 2,
      variantId: null,
      categoryId: CAT,
      description: 'Tile adhesive, grey',
      quantity: 300,
      unit: null,
      sources: [],
    },
  ],
  bids: [
    bid(BID.dear, 'Kaveri Supplies', '52000'),
    bid(BID.old, 'Old Tiles Co', '30000', { expired: true }),
    bid(BID.cheap, 'Deccan Ceramics', '48000'),
    bid(BID.gone, 'Gone Traders', '40000', { status: 'withdrawn' }),
  ],
  ...over,
});

const form = (fields: Record<string, string | string[]>) => {
  const data = new FormData();
  for (const [k, v] of Object.entries(fields)) {
    for (const value of [v].flat()) data.append(k, value);
  }
  return data;
};

describe('an RFQ in words', () => {
  it('says each state, and counts items and bids', () => {
    expect(rfqs.rfqStatus('open', 'en').label).toBe('Taking bids');
    expect(rfqs.rfqStatus('ordering', 'en').label).toBe('Waiting for your payment');
    expect(rfqs.rfqStatus('expired', 'en').label).toBe('Closed without an order');
    expect(rfqs.rfqCounts(rfq(), 'en')).toBe('2 items · 4 bids');
    expect(
      rfqs.rfqCounts({ lines: rfq().lines.slice(0, 1), bids: rfq().bids.slice(0, 1) }, 'en'),
    ).toBe('1 item · 1 bid');
    expect(rfqs.lineText(rfq().lines[0]!, 'en')).toBe(
      '2,000 boxes of Glazed vitrified tile 600×600',
    );
    expect(rfqs.lineText(rfq().lines[1]!, 'en')).toBe('300 units of Tile adhesive, grey');
  });

  it('tags bids that cannot be accepted (R4), and lists RFQs newest first', () => {
    expect(rfqs.bidTag({ status: 'submitted', expired: false }, 'en')).toBeNull();
    expect(rfqs.bidTag({ status: 'submitted', expired: true }, 'en')).toBe('Expired');
    expect(rfqs.bidTag({ status: 'expired', expired: false }, 'en')).toBe('Expired');
    expect(rfqs.bidTag({ status: 'withdrawn', expired: false }, 'en')).toBe('Withdrawn');
    expect(rfqs.bidTag({ status: 'accepted', expired: true }, 'en')).toBe('Chosen');
    expect(rfqs.bidTag({ status: 'lost', expired: false }, 'en')).toBe('Not chosen');
    expect(rfqs.standing({ status: 'submitted', expired: false })).toBe(true);
    expect(rfqs.standing({ status: 'submitted', expired: true })).toBe(false);
    const older = { createdAt: '2026-10-01T00:00:00.000Z', n: 1 };
    const newer = { createdAt: '2026-10-20T00:00:00.000Z', n: 2 };
    expect(rfqs.newestFirst([older, newer]).map((r) => r.n)).toEqual([2, 1]);
  });
});

describe('the comparison', () => {
  it('groups bids by line: those that can be accepted first, cheapest first', () => {
    const [first, second] = rfqs.comparison(rfq(), 'en');
    expect(first!.options.map((o) => [o.sellerName, o.acceptable, o.tag])).toEqual([
      ['Deccan Ceramics', true, null],
      ['Kaveri Supplies', true, null],
      ['Old Tiles Co', false, 'Expired'],
      ['Gone Traders', false, 'Withdrawn'],
    ]);
    expect(first!.options[0]!.linePaise).toBe('96000000');
    expect(second!.options).toEqual([]);
  });

  it('takes an order only while open with a bid standing', () => {
    expect(rfqs.canOrder(rfq())).toBe(true);
    expect(rfqs.canOrder(rfq({ status: 'ordering' }))).toBe(false);
    expect(rfqs.canOrder(rfq({ bids: [bid(BID.old, 'Old', '1', { expired: true })] }))).toBe(false);
  });
});

describe('the request form', () => {
  const valid = {
    addressId: ADR,
    wantedBy: '2026-11-10',
    note: '  Unloading by hand ',
    'sku-0': 'E2E-RFQ-1',
    'quantity-0': '2000',
    'unit-0': 'boxes',
    'description-1': 'Tile adhesive, grey',
    'category-1': CAT,
    'quantity-1': '300',
  };

  it('reads SKU rows and described rows, skipping empty ones', () => {
    expect(rfqs.parseRfqRequest(form(valid), NOW)).toEqual({
      ok: true,
      value: {
        addressId: ADR,
        wantedBy: '2026-11-10',
        note: 'Unloading by hand',
        lines: [
          { sku: 'E2E-RFQ-1', quantity: 2000, unit: 'boxes' },
          { description: 'Tile adhesive, grey', categoryId: CAT, quantity: 300 },
        ],
      },
    });
  });

  it('names what to fix', () => {
    const parse = (over: Record<string, string>) =>
      rfqs.parseRfqRequest(form({ ...valid, ...over }), NOW);
    expect(parse({ addressId: 'adr_x' })).toEqual({ ok: false, error: 'ADDRESS_NOT_FOUND' });
    expect(parse({ wantedBy: '2026-10-21' })).toEqual({ ok: false, error: 'rfq_wanted_by' });
    expect(parse({ wantedBy: 'soon' })).toEqual({ ok: false, error: 'rfq_wanted_by' });
    expect(parse({ wantedBy: '2026-10-22' }).ok).toBe(true);
    expect(parse({ note: 'x'.repeat(1001) })).toEqual({ ok: false, error: 'rfq_note' });
    expect(parse({ 'quantity-0': '0' })).toEqual({ ok: false, error: 'rfq_row' });
    expect(parse({ 'quantity-0': '2.5' })).toEqual({ ok: false, error: 'rfq_row' });
    expect(parse({ 'quantity-0': '100001' })).toEqual({ ok: false, error: 'rfq_row' });
    expect(parse({ 'category-1': '' })).toEqual({ ok: false, error: 'rfq_row' });
    expect(rfqs.parseRfqRequest(form({ addressId: ADR, wantedBy: '2026-11-10' }), NOW)).toEqual({
      ok: false,
      error: 'rfq_lines',
    });
  });

  it('shows five rows by default and ten at most', () => {
    expect(rfqs.rowCount(undefined)).toBe(5);
    expect(rfqs.rowCount('8')).toBe(8);
    expect(rfqs.rowCount('99')).toBe(10);
    expect(rfqs.rowCount('2')).toBe(5);
    expect(rfqs.rowCount('lots')).toBe(5);
    expect(rfqs.earliestWantedBy(new Date('2026-10-21T20:00:00.000Z'))).toBe('2026-10-23');
  });
});

describe('the order form', () => {
  it('reads one bid per line, leaving out lines with none chosen', () => {
    const data = form({
      'line-1': BID.cheap,
      'line-2': 'none',
      'line-3': 'rfb_bad',
    });
    expect(rfqs.chosenBids(data, [1, 2, 3, 4])).toEqual([{ lineNo: 1, bidId: BID.cheap }]);
  });

  it('says the RFQ errors in words, and the rest as elsewhere', () => {
    expect(rfqs.rfqErrorText('BID_EXPIRED', 'en')).toMatch(/expired since you looked/);
    expect(rfqs.rfqErrorText('BID_WITHDRAWN', 'en')).toMatch(/withdrew a bid you chose/);
    expect(rfqs.rfqErrorText('RFQ_NOT_OPEN', 'en')).toMatch(/no longer takes orders/);
    expect(rfqs.rfqErrorText('PRICE_CHANGED', 'en')).toMatch(/changed their bid/);
    expect(rfqs.rfqErrorText('CHOICE_INVALID', 'en')).toMatch(/one bid for each item/);
    expect(rfqs.rfqErrorText('CART_INVALID', 'en')).toMatch(/choose another bid/);
    expect(rfqs.rfqErrorText('OUT_OF_STOCK', 'en')).toMatch(/run out/);
    expect(rfqs.rfqErrorText('SKU_UNKNOWN', 'en')).toMatch(/do not know one of those SKUs/);
    expect(rfqs.rfqErrorText('RFQ_INVALID', 'en')).toMatch(/not right/);
    expect(rfqs.rfqErrorText('site_contact', 'en')).toMatch(/10-digit mobile/);
    expect(rfqs.rfqErrorText(undefined, 'en')).toBeUndefined();
  });
});

describe('the pieces', () => {
  it('lists RFQs with their state, or says there are none', () => {
    const html = renderToStaticMarkup(<RfqList rfqs={[rfq()]} />);
    expect(html).toContain(`href="/account/rfqs/${RFQ}"`);
    expect(html).toContain('Bengaluru · wanted by 10 Nov 2026');
    expect(html).toContain('2 items · 4 bids');
    expect(html).toContain('Taking bids');
    expect(renderToStaticMarkup(<RfqList rfqs={[]} />)).toContain('No bulk quote requests yet');
  });

  it('asks for an address first, else renders labelled rows with the address chosen', () => {
    const none = renderToStaticMarkup(
      <RfqRequestForm addresses={[]} categories={[]} rows={5} attempt="a" now={NOW} />,
    );
    expect(none).toContain('href="/account/addresses"');
    const html = renderToStaticMarkup(
      <RfqRequestForm
        addresses={[
          {
            id: ADR,
            label: 'Site',
            line1: '9, 2nd Cross',
            city: 'Bengaluru',
            pincode: '560102',
            isDefault: true,
          },
        ]}
        categories={[{ id: CAT, name: 'Tiles' }]}
        rows={5}
        attempt="key-1"
        now={NOW}
      />,
    );
    expect(html).toContain('name="attempt" value="key-1"');
    expect(html).toMatch(/checked="" value="adr_A{26}"/);
    expect(html).toContain('min="2026-10-22"');
    expect((html.match(/<legend[^>]*>Item \d<\/legend>/g) ?? []).length).toBe(5);
    expect(html).toContain('name="quantity-4"');
    expect(html).toContain(`<option value="${CAT}">Tiles</option>`);
    expect(html).toContain('href="/account/rfqs/new?rows=10"');
    const ten = renderToStaticMarkup(
      <RfqRequestForm
        addresses={[
          { id: ADR, label: 'Site', line1: 'x', city: 'y', pincode: '1', isDefault: false },
        ]}
        categories={[]}
        rows={10}
        attempt="a"
        now={NOW}
      />,
    );
    expect(ten).not.toContain('rows=10');
  });

  it('compares bids with a radio per standing bid, a fieldset per line and the order form', () => {
    const html = renderToStaticMarkup(<RfqComparison rfq={rfq()} attempt="key-2" />);
    expect(html).toMatch(
      /<legend[^>]*>Item 1: 2,000 boxes of Glazed vitrified tile 600×600<\/legend>/,
    );
    expect(html).toContain(`name="line-1" value="${BID.cheap}"`);
    expect(html).toContain(`name="line-1" value="${BID.dear}"`);
    expect(html).not.toContain(`value="${BID.old}"`);
    expect(html).not.toContain(`value="${BID.gone}"`);
    expect(html).toContain('aria-label="Choose Deccan Ceramics’s bid for item 1"');
    expect(html).toContain('<em> · Expired</em>');
    expect(html).toContain('<em> · Withdrawn</em>');
    expect(html).toContain('₹480');
    expect(html).toContain('₹9,60,000');
    expect(html).toContain('No bids for this item yet.');
    expect(html).toContain('name="line-2" checked="" value="none"');
    expect(html).toContain('name="rfqId" value="' + RFQ + '"');
    expect(html).toContain('name="attempt" value="key-2"');
    expect(html).toContain('name="contactPhone"');
    expect(html).toContain('Order the chosen bids');
  });

  it('lets the price heads wrap between words, so a phone sees the prices', () => {
    const html = renderToStaticMarkup(<RfqComparison rfq={rfq()} attempt="k" />);
    const heads = [...html.matchAll(/<th scope="col" class="([^"]*)">([^<]*)<\/th>/g)];
    const priced = heads.filter(([, , text]) => /before GST|With GST/.test(text!));
    expect(priced.map(([, , text]) => text)).toEqual([
      'Unit price, before GST',
      'For 2,000, before GST',
      'With GST',
    ]);
    for (const [, cls] of priced) {
      expect(cls).toContain('whitespace-normal');
      expect(cls).not.toContain('whitespace-nowrap');
    }
  });

  it('offers a business’s RFQ its chosen bids for approval, a person’s none (FS-02, TD-05)', () => {
    const org = `org_${'0'.repeat(26)}`;
    const html = renderToStaticMarkup(
      <RfqComparison rfq={rfq({ buyerOrgId: org })} attempt="key-3" />,
    );
    expect(html).toContain('Ask for approval of these bids');
    expect(html).toContain(`name="orgId" value="${org}"`);
    expect(html).toContain('name="approvalNote"');
    expect(html).toContain('formNoValidate=""');
    expect(renderToStaticMarkup(<RfqComparison rfq={rfq()} attempt="k" />)).not.toContain(
      'Ask for approval',
    );
  });

  it('shows the bids without choices once the RFQ is no longer open', () => {
    const html = renderToStaticMarkup(
      <RfqComparison rfq={rfq({ status: 'ordered' })} attempt="k" />,
    );
    expect(html).not.toContain('type="radio"');
    expect(html).not.toContain('Order the chosen bids');
    expect(html).toMatch(/<h3[^>]*>Item 1: 2,000 boxes of Glazed vitrified tile 600×600<\/h3>/);
  });

  it('cancels while open, and links to the order once ordering or ordered', () => {
    expect(renderToStaticMarkup(<RfqNext rfq={rfq()} />)).toContain('Cancel this request');
    const chk = ID('chk', 'K');
    const paying = renderToStaticMarkup(
      <RfqNext rfq={rfq({ status: 'ordering', checkoutId: chk })} />,
    );
    expect(paying).toContain(`href="/account/orders/${chk}"`);
    expect(paying).toContain('Pay for the order');
    expect(
      renderToStaticMarkup(<RfqNext rfq={rfq({ status: 'ordered', checkoutId: chk })} />),
    ).toContain('See the order');
    expect(renderToStaticMarkup(<RfqNext rfq={rfq({ status: 'cancelled' })} />)).toBe('');
    const facts = renderToStaticMarkup(<RfqFacts rfq={rfq()} />);
    expect(facts).toContain('10 Nov 2026');
    expect(facts).toContain('Unloading by hand');
    expect(renderToStaticMarkup(<RfqFacts rfq={rfq({ note: null })} />)).not.toContain('Your note');
  });
});
