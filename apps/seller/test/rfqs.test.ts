// RFQs in Seller Hub (rfqs.md R2–R4, §4): each RFQ's and bid's state in words, the offers that may
// answer a line, the bid form read into core-api's body, each line's problem carried in the URL,
// and the owner's bid and withdraw actions with core-api's answers. The session, core-api and
// Next's redirect are faked.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { submitBid, withdrawBid } from '../src/app/(hub)/rfqs/actions';
import { errorText, noticeText } from '../src/lib/messages';
import {
  bidBody,
  bidDefaults,
  bidRefusal,
  bidStateText,
  canWithdrawBid,
  istToday,
  linesSummary,
  offerLabel,
  offersForLine,
  PROBLEM_TEXT,
  problemsFrom,
  problemsQuery,
  quantityText,
  rfqStateText,
  toBid,
  validityBounds,
} from '../src/lib/rfqs';
import type { OfferView, RfqBidView, SellerRfqView } from '../src/lib/types';

const fake = vi.hoisted(() => ({ owner: vi.fn(), put: vi.fn(), post: vi.fn() }));

vi.mock('next/navigation', () => ({
  redirect: (url: string) => {
    throw new Error(`REDIRECT ${url}`);
  },
}));
vi.mock('../src/lib/session', () => ({
  requireOwner: fake.owner,
  coreApi: () => ({ PUT: fake.put, POST: fake.post }),
}));

const ID = '0123456789ABCDEFGHJKMNPQRS';
const ORG = `org_${ID}`;
const RFQ = `rfq_${ID}`;
const OFFER = `cpi_${ID}`;
const OTHER = `cpi_${ID.slice(0, -1)}T`;
const owner = {
  token: 't',
  userId: 'usr_1',
  displayName: null,
  org: { id: ORG, name: 'Kaveri Tiles', role: 'owner' },
  isOwner: true,
};
/** 12:00 IST on 21 Oct 2026. */
const NOW = new Date('2026-10-21T06:30:00.000Z');

const bid = (over: Partial<RfqBidView> = {}): RfqBidView => ({
  id: `rfb_${ID}`,
  version: 1,
  sellerOrgId: ORG,
  sellerName: 'Kaveri Tiles',
  status: 'submitted',
  validUntil: '2026-10-30T12:30:00.000Z',
  expired: false,
  note: 'Loaded on a truck.',
  lines: [
    {
      lineNo: 2,
      offerId: OFFER,
      variantId: `var_${ID}`,
      unitPricePaise: '119950',
      linePaise: '2399000',
      deliveryBy: '2026-11-02',
    },
  ],
  updatedAt: '2026-10-20T06:30:00.000Z',
  ...over,
});

const rfq = (over: Partial<SellerRfqView> = {}): SellerRfqView => ({
  id: RFQ,
  status: 'open',
  city: 'Bengaluru',
  pincode: '560001',
  wantedBy: '2026-11-05',
  note: null,
  closesAt: '2026-11-04T18:30:00.000Z',
  createdAt: '2026-10-20T06:30:00.000Z',
  open: true,
  private: false,
  lines: [
    {
      lineNo: 1,
      variantId: null,
      categoryId: `cat_${ID}`,
      description: 'Cement, 53 grade',
      quantity: 200,
      unit: 'bags',
    },
    {
      lineNo: 2,
      variantId: `var_${ID}`,
      categoryId: `cat_${ID}`,
      description: 'Vitrified tile 600×600',
      quantity: 20,
      unit: null,
    },
  ],
  bid: null,
  ...over,
});

const offer = (over: Partial<OfferView> = {}) =>
  ({
    id: OFFER,
    variantId: `var_${ID}`,
    sku: 'VT-600',
    title: 'Vitrified tile 600×600',
    locationCode: 'WH1',
    city: 'Bengaluru',
    pricePaise: '120000',
    unit: 'BOX',
    status: 'active',
    blocked: null,
    ...over,
  }) as OfferView;

const form = (fields: Record<string, string>) => {
  const data = new FormData();
  for (const [name, value] of Object.entries(fields)) data.set(name, value);
  return data;
};

async function redirectOf(action: Promise<unknown>): Promise<string> {
  const error = await action.then(
    () => null,
    (thrown: unknown) => thrown,
  );
  const match = /^REDIRECT (.*)$/.exec((error as Error | null)?.message ?? '');
  if (!match) throw new Error('the action did not redirect');
  return match[1]!;
}

const refused = (code: string, details?: unknown) => ({
  data: undefined,
  error: { error: { code, message: 'No.', ...(details ? { details } : {}) } },
});

const good = {
  rfqId: RFQ,
  'offer-2': OFFER,
  'price-2': '1,199.50',
  'delivery-2': '2026-11-02',
  'offer-1': '',
  'price-1': '',
  validUntil: '2026-10-28T18:00',
  note: 'Loaded\r\non a truck. ',
};

beforeEach(() => {
  vi.useRealTimers();
  for (const fn of Object.values(fake)) fn.mockReset();
  fake.owner.mockResolvedValue(owner);
  fake.put.mockResolvedValue({ data: rfq({ bid: bid() }), error: undefined });
  fake.post.mockResolvedValue({ data: rfq(), error: undefined });
});

describe('states in words', () => {
  it('says whether the RFQ takes bids, and why not', () => {
    expect(rfqStateText(rfq())).toEqual({ label: 'Taking bids', tone: 'you' });
    expect(rfqStateText(rfq({ open: false })).label).toBe('Bids closed');
    expect(rfqStateText(rfq({ open: false, status: 'ordering' })).tone).toBe('waiting');
    expect(rfqStateText(rfq({ open: false, status: 'ordered' })).label).toBe('Ordered');
    expect(rfqStateText(rfq({ open: false, status: 'cancelled' })).label).toBe(
      'Cancelled by the buyer',
    );
    expect(rfqStateText(rfq({ open: false, status: 'expired' })).label).toBe('Bids closed');
  });

  it('says how the seller’s bid stands, or that it has not bid', () => {
    expect(bidStateText(rfq())).toEqual({ label: 'Not bid yet', tone: 'you' });
    expect(bidStateText(rfq({ open: false }))).toEqual({ label: 'Not bid yet', tone: 'done' });
    expect(bidStateText(rfq({ bid: bid() })).label).toBe('Bid sent');
    expect(bidStateText(rfq({ bid: bid({ expired: true }) }))).toEqual({
      label: 'Past its validity',
      tone: 'problem',
    });
    expect(bidStateText(rfq({ bid: bid({ status: 'accepted' }) })).tone).toBe('safe');
    for (const status of ['withdrawn', 'lost', 'expired'] as const) {
      expect(bidStateText(rfq({ bid: bid({ status }) })).tone).toBe('done');
    }
  });

  it('counts open RFQs not bid on, and withdraws only a sent bid while open', () => {
    expect(toBid([rfq(), rfq({ bid: bid() }), rfq({ open: false })])).toBe(1);
    expect(canWithdrawBid(rfq({ bid: bid() }))).toBe(true);
    expect(canWithdrawBid(rfq())).toBe(false);
    expect(canWithdrawBid(rfq({ bid: bid({ status: 'withdrawn' }) }))).toBe(false);
    expect(canWithdrawBid(rfq({ open: false, bid: bid() }))).toBe(false);
  });

  it('summarises the lines and their quantities', () => {
    expect(linesSummary(rfq().lines)).toBe('Cement, 53 grade and 1 more item');
    expect(linesSummary(rfq().lines.slice(0, 1))).toBe('Cement, 53 grade');
    expect(linesSummary([])).toBe('—');
    expect(quantityText(rfq().lines[0]!)).toBe('200 bags');
    expect(quantityText(rfq().lines[1]!)).toBe('20 units');
    expect(quantityText({ quantity: 1, unit: ' ' })).toBe('1 unit');
  });
});

describe('offers per line', () => {
  const tile = offer();
  const cement = offer({ id: OTHER, variantId: `var_${ID.slice(0, -1)}T` });
  const off = offer({ id: `cpi_${ID.slice(0, -1)}V`, status: 'withdrawn' });
  const down = offer({
    id: `cpi_${ID.slice(0, -1)}W`,
    blocked: { at: NOW.toISOString(), reason: 'x' },
  });

  it('offers the same product for a SKU line, any on sale for a described one', () => {
    expect(offersForLine(rfq().lines[1]!, [tile, cement, off, down])).toEqual([tile]);
    expect(offersForLine(rfq().lines[0]!, [tile, cement, off, down])).toEqual([tile, cement]);
  });

  it('names an offer by product, place and price', () => {
    expect(offerLabel(tile)).toBe('Vitrified tile 600×600 · WH1 · ₹1,200 per box');
    expect(offerLabel(offer({ title: '', locationCode: null }))).toBe(
      'VT-600 · Bengaluru · ₹1,200 per box',
    );
  });
});

describe('the form', () => {
  it('starts from the current bid, or empty for a week', () => {
    const fresh = bidDefaults(rfq(), NOW);
    expect(fresh).toEqual({ validUntil: '2026-10-28T12:00', note: '', lines: new Map() });
    const current = bidDefaults(rfq({ bid: bid() }), NOW);
    expect(current.validUntil).toBe('2026-10-30T18:00');
    expect(current.note).toBe('Loaded on a truck.');
    expect(current.lines.get(2)).toEqual({
      offerId: OFFER,
      price: '1199.50',
      deliveryBy: '2026-11-02',
    });
    expect(bidDefaults(rfq({ bid: bid({ expired: true, note: null }) }), NOW)).toMatchObject({
      validUntil: '2026-10-28T12:00',
      note: '',
    });
    expect(validityBounds(NOW)).toEqual({ min: '2026-10-21T12:00', max: '2026-12-20T12:00' });
    expect(istToday(new Date('2026-10-21T19:00:00.000Z'))).toBe('2026-10-22');
  });

  it('reads the chosen lines into core-api’s body, in IST', () => {
    expect(bidBody(good, NOW)).toEqual({
      body: {
        validUntil: '2026-10-28T12:30:00.000Z',
        note: 'Loaded\non a truck.',
        lines: [{ lineNo: 2, offerId: OFFER, unitPricePaise: '119950', deliveryBy: '2026-11-02' }],
      },
    });
    const two = bidBody(
      { ...good, 'offer-1': OTHER, 'price-1': '400', 'delivery-1': '2026-10-21', note: '' },
      NOW,
    );
    expect('body' in two && two.body.lines.map((l) => l.lineNo)).toEqual([1, 2]);
    expect('body' in two && 'note' in two.body).toBe(false);
  });

  it('names each line that cannot go, in line order', () => {
    expect(
      bidBody(
        {
          ...good,
          'offer-3': OFFER,
          'price-3': '12',
          'delivery-3': '2026-10-20',
          'offer-2': OFFER,
          'price-2': '0',
          'offer-1': 'cpi_forged',
        },
        NOW,
      ),
    ).toEqual({
      error: 'bid_lines',
      problems: '1:offer_unavailable,2:price_invalid,3:delivery_invalid',
    });
    expect(bidBody({ ...good, 'price-2': '200000000' }, NOW)).toMatchObject({
      problems: '2:price_invalid',
    });
    expect(bidBody({ ...good, 'delivery-2': '' }, NOW)).toMatchObject({
      problems: '2:delivery_invalid',
    });
  });

  it('refuses no lines, a validity out of range, and a long note', () => {
    expect(bidBody({ ...good, 'offer-2': '', 'offer-0': OFFER, 'offer-51': OFFER }, NOW)).toEqual({
      error: 'bid_empty',
    });
    for (const validUntil of ['', '2026-10-21T11:00', '2026-12-21T12:00', '2026-02-31T25:00']) {
      expect(bidBody({ ...good, validUntil }, NOW)).toEqual({ error: 'bid_validity' });
    }
    expect(bidBody({ ...good, note: 'x'.repeat(1001) }, NOW)).toEqual({ error: 'bid_note' });
  });
});

describe('problems in the URL', () => {
  it('round-trips each line’s problem in words, dropping codes we did not write', () => {
    const raw = problemsQuery([
      { lineNo: 1, problem: 'offer_mismatch' },
      { lineNo: 4, problem: 'not_serviceable' },
    ]);
    expect(raw).toBe('1:offer_mismatch,4:not_serviceable');
    expect(problemsFrom(`${raw},2:constructor,3:<b>,x`)).toEqual(
      new Map([
        [1, PROBLEM_TEXT.offer_mismatch],
        [4, PROBLEM_TEXT.not_serviceable],
      ]),
    );
    expect(problemsFrom(undefined).size).toBe(0);
  });

  it('reads core-api’s refusal into Seller Hub’s codes', () => {
    const lines = refused('BID_INVALID', {
      problems: [
        { lineNo: 2, problem: 'category_not_approved' },
        { lineNo: 1, problem: 'surprise' },
        null,
      ],
    }).error;
    expect(bidRefusal(lines)).toEqual({ error: 'bid_lines', problems: '2:category_not_approved' });
    expect(bidRefusal(refused('BID_INVALID').error)).toEqual({ error: 'BID_INVALID' });
    expect(bidRefusal(refused('NOT_FOUND').error)).toEqual({ error: 'rfq_gone' });
    expect(bidRefusal(refused('RFQ_NOT_OPEN').error)).toEqual({ error: 'RFQ_NOT_OPEN' });
    for (const code of ['bid_lines', 'bid_empty', 'bid_validity', 'bid_note', 'rfq_gone']) {
      expect(errorText(code)).not.toBe(errorText('surely_unknown'));
    }
  });
});

describe('the actions', () => {
  it('sends the bid as the owner and says so', async () => {
    vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
    const url = await redirectOf(submitBid(form(good)));
    expect(url).toBe(`/rfqs/${RFQ}?notice=bid_sent`);
    expect(noticeText('bid_sent')).toBeDefined();
    expect(fake.owner).toHaveBeenCalledWith(`/rfqs/${RFQ}`);
    expect(fake.put).toHaveBeenCalledWith('/v1/orgs/{orgId}/rfqs/{id}/bid', {
      params: { path: { orgId: ORG, id: RFQ } },
      body: expect.objectContaining({ validUntil: '2026-10-28T12:30:00.000Z' }),
    });
  });

  it('sends nothing for a form that cannot go, or a forged RFQ', async () => {
    vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
    expect(await redirectOf(submitBid(form({ ...good, 'price-2': 'abc' })))).toBe(
      `/rfqs/${RFQ}?error=bid_lines&problems=2%3Aprice_invalid`,
    );
    expect(await redirectOf(submitBid(form({ ...good, rfqId: 'rfq_x' })))).toBe('/rfqs?error=form');
    expect(fake.put).not.toHaveBeenCalled();
    expect(fake.owner).toHaveBeenCalledTimes(1);
  });

  it('brings core-api’s line problems back to the page', async () => {
    vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
    fake.put.mockResolvedValue(
      refused('BID_INVALID', { problems: [{ lineNo: 2, problem: 'not_serviceable' }] }),
    );
    expect(await redirectOf(submitBid(form(good)))).toBe(
      `/rfqs/${RFQ}?error=bid_lines&problems=2%3Anot_serviceable`,
    );
  });

  it('leaves a member out', async () => {
    fake.owner.mockRejectedValue(new Error(`REDIRECT /rfqs/${RFQ}?error=owners_only`));
    expect(await redirectOf(submitBid(form(good)))).toBe(`/rfqs/${RFQ}?error=owners_only`);
    expect(await redirectOf(withdrawBid(form({ rfqId: RFQ })))).toBe(
      `/rfqs/${RFQ}?error=owners_only`,
    );
    expect(fake.put).not.toHaveBeenCalled();
    expect(fake.post).not.toHaveBeenCalled();
  });

  it('withdraws the bid, with core-api’s refusals in words', async () => {
    expect(await redirectOf(withdrawBid(form({ rfqId: RFQ })))).toBe(
      `/rfqs/${RFQ}?notice=bid_withdrawn`,
    );
    expect(fake.post).toHaveBeenCalledWith('/v1/orgs/{orgId}/rfqs/{id}/bid/withdraw', {
      params: { path: { orgId: ORG, id: RFQ } },
    });
    fake.post.mockResolvedValue(refused('RFQ_NOT_OPEN'));
    expect(await redirectOf(withdrawBid(form({ rfqId: RFQ })))).toBe(
      `/rfqs/${RFQ}?error=RFQ_NOT_OPEN`,
    );
    fake.post.mockResolvedValue(refused('NOT_FOUND'));
    expect(await redirectOf(withdrawBid(form({ rfqId: RFQ })))).toBe(`/rfqs/${RFQ}?error=rfq_gone`);
  });
});
