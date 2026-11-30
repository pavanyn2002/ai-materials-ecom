// The insights page as the server renders it (seller-analytics.md §8): a member sees counts and is
// told the owners see the money, and its page never asks core-api for the sales (A2); an owner's
// asks for both at once; a period refused here never reaches core-api (A6), and core-api's own
// refusal is shown in its words. The session and core-api are faked.
import type { ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { InsightSalesView, InsightsView } from '../src/lib/types';

const fake = vi.hoisted(() => ({ requireSeller: vi.fn(), get: vi.fn() }));

vi.mock('server-only', () => ({}));
vi.mock('../src/lib/config', () => ({ env: () => ({ CORE_API_URL: 'http://core' }) }));
vi.mock('../src/lib/session', () => ({
  requireSeller: fake.requireSeller,
  coreApi: () => ({ GET: fake.get }),
}));

const { default: InsightsPage } = await import('../src/app/(hub)/insights/page');

const ORG = 'org_0123456789ABCDEFGHJKMNPQRS';
const OFFER = 'cpi_0123456789ABCDEFGHJKMNPQRS';
const member = { token: 't', org: { id: ORG, name: 'Kaveri', role: 'member' }, isOwner: false };
const owner = { ...member, org: { ...member.org, role: 'owner' }, isOwner: true };

const counts = (): InsightsView => ({
  period: { from: '2026-10-12', to: '2026-10-18' },
  totals: {
    listed: 300,
    searched: 90,
    viewed: 120,
    shown: 80,
    carted: 12,
    cartedUnits: 30,
    orders: 4,
    units: 40,
    cancelled: 1,
    returns: 0,
    returnedUnits: 0,
    stockoutViews: 6,
    refusedShoppers: 2,
    refusedUnits: 9,
    conversionBps: 500,
  },
  days: [
    { day: '2026-10-17', viewed: 50, shown: 30, carted: 5, orders: 1, units: 10 },
    { day: '2026-10-18', viewed: 70, shown: 50, carted: 7, orders: 3, units: 30 },
  ],
  products: [
    {
      productId: 'prd_1',
      title: 'Vitrified tile 600x600',
      listed: 300,
      searched: 90,
      viewed: 120,
      shown: 80,
      carted: 12,
      cartedUnits: 30,
      stockoutViews: 6,
      orders: 4,
      units: 40,
      cancelled: 1,
      returns: 0,
      returnedUnits: 0,
      conversionBps: 500,
    },
  ],
  areas: [{ stateCode: '29', city: 'Bengaluru', orders: 4, units: 40 }],
  fulfilment: {
    acceptDue: 3,
    accepted: 2,
    acceptedOnTime: 2,
    acceptedOnTimeBps: 6667,
    delivered: 2,
    deliveredPromised: 2,
    deliveredOnTime: 2,
    deliveredOnTimeBps: 10_000,
    cancelledUnaccepted: 1,
    cancelledBySeller: 0,
    cancelledByCustomer: 0,
  },
  lostSales: [
    {
      offerId: OFFER,
      productId: 'prd_1',
      title: 'Vitrified tile 600x600',
      sku: 'TILE-600',
      city: 'Bengaluru',
      stockoutViews: 6,
      refusedShoppers: 2,
      refusedUnits: 9,
      availableNow: 0,
    },
  ],
  prices: [
    {
      offerId: OFFER,
      productId: 'prd_1',
      title: 'Vitrified tile 600x600',
      sku: 'TILE-600',
      city: 'Bengaluru',
      pricePaise: '135000',
      lowestOtherPaise: '120000',
      otherSellers: 2,
      cheapest: false,
      gapBps: 1250,
    },
  ],
});

const sales = (): InsightSalesView => ({
  period: { from: '2026-10-12', to: '2026-10-18' },
  totals: {
    grossPaise: '5310000',
    cancelledPaise: '118000',
    refundedPaise: '0',
    netPaise: '5192000',
    lostPaise: '1080000',
  },
  days: [],
  products: [
    {
      productId: 'prd_1',
      title: 'Vitrified tile 600x600',
      grossPaise: '5310000',
      netPaise: '5192000',
    },
  ],
  areas: [{ stateCode: '29', city: 'Bengaluru', grossPaise: '5310000' }],
});

const ok = (data: unknown) => ({ data, response: new Response(null, { status: 200 }) });
const answer = (salesBody = sales()) =>
  fake.get.mockImplementation(async (path: string) =>
    path.endsWith('/insights/sales') ? ok(salesBody) : ok(counts()),
  );

const render = async (searchParams: Record<string, string> = {}) =>
  renderToStaticMarkup(
    (await InsightsPage({ searchParams: Promise.resolve(searchParams) })) as ReactElement,
  );
const paths = () => fake.get.mock.calls.map((call) => call[0] as string);

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-10-18T06:00:00.000Z'));
  for (const fn of Object.values(fake)) fn.mockReset();
});
afterEach(() => vi.useRealTimers());

describe('the insights page', () => {
  it('shows a member the counts, and never asks for the money (A2)', async () => {
    fake.requireSeller.mockResolvedValue(member);
    answer();
    const html = await render();
    expect(paths()).toEqual(['/v1/orgs/{orgId}/insights']);
    expect(fake.get.mock.calls[0]![1]).toEqual({
      params: { path: { orgId: ORG }, query: { from: '2026-10-12', to: '2026-10-18' } },
    });
    expect(html).toContain('Only the business’s owners see its money.');
    expect(html).not.toContain('Net sales');
    expect(html).toContain('5% of views with your offer');
    expect(html).toContain('₹150 (12.5%) above the lowest');
    expect(html).toContain('Karnataka');
    expect(html).toContain(`href="/offers/${OFFER}"`);
    expect(html).toContain('Out of stock');
    expect(html).not.toContain('of sales turned away');
    expect(html).toContain('2 of 3 accepted within 24 hours of payment');
    // The chart is labelled, and every day's numbers are in a table.
    expect(html).toContain('aria-label="4 orders from 17 Oct to 18 Oct; the most, 3, on 18 Oct."');
    expect(html).toContain('<th scope="row">18 Oct</th>');
    expect(html).toContain('aria-current="page" href="/insights?days=7">7 days</a>');
  });

  it('shows an owner the money too, read at the same time', async () => {
    fake.requireSeller.mockResolvedValue(owner);
    answer();
    const html = await render({ days: '28' });
    expect(paths().sort()).toEqual([
      '/v1/orgs/{orgId}/insights',
      '/v1/orgs/{orgId}/insights/sales',
    ]);
    expect(fake.get.mock.calls[0]![1].params.query).toEqual({
      from: '2026-09-21',
      to: '2026-10-18',
    });
    expect(html).toContain('Net sales');
    expect(html).toContain('₹51,920');
    expect(html).toContain('−₹1,180');
    expect(html).toContain('₹10,800</strong> of sales turned away');
    expect(html).toContain('₹53,100 ordered');
    expect(html).not.toContain('Only the business’s owners see its money.');
    expect(html).toContain('aria-current="page" href="/insights?days=28">28 days</a>');
  });

  it('keeps the counts when the money fails', async () => {
    fake.requireSeller.mockResolvedValue(owner);
    fake.get.mockImplementation(async (path: string) =>
      path.endsWith('/insights/sales')
        ? { error: { error: { code: 'X' } }, response: new Response(null, { status: 503 }) }
        : ok(counts()),
    );
    const html = await render();
    expect(html).toContain('Sales are unavailable for a moment; refresh to try again.');
    expect(html).toContain('Vitrified tile 600x600');
  });

  it('refuses a bad period itself, without asking core-api (A6)', async () => {
    fake.requireSeller.mockResolvedValue(owner);
    const html = await render({ from: '2026-10-12', to: '2026-10-19' });
    expect(fake.get).not.toHaveBeenCalled();
    expect(html).toContain('role="alert"');
    expect(html).toContain('The period cannot end after today.');
    expect(html).toContain('value="2026-10-19"');
  });

  it('shows core-api’s own words when it refuses the period, and says when it is down', async () => {
    fake.requireSeller.mockResolvedValue(member);
    fake.get.mockResolvedValue({
      error: { error: { code: 'PERIOD_INVALID', message: 'Choose at most 92 days.' } },
      response: new Response(null, { status: 422 }),
    });
    expect(await render()).toContain('Choose at most 92 days.');

    fake.get.mockReset();
    fake.get.mockResolvedValue({ response: new Response(null, { status: 502 }) });
    expect(await render()).toContain(
      'Insights are unavailable for a moment; refresh to try again.',
    );
  });

  it('says in words what each section will show when nothing happened yet', async () => {
    fake.requireSeller.mockResolvedValue(member);
    const none = counts();
    fake.get.mockResolvedValue(
      ok({
        ...none,
        totals: {
          ...Object.fromEntries(Object.keys(none.totals).map((k) => [k, 0])),
          conversionBps: null,
        },
        days: none.days.map((d) => ({ ...d, viewed: 0, shown: 0, carted: 0, orders: 0, units: 0 })),
        products: [],
        areas: [],
        lostSales: [],
        prices: [],
        fulfilment: {
          ...none.fulfilment,
          acceptDue: 0,
          accepted: 0,
          acceptedOnTime: 0,
          acceptedOnTimeBps: null,
          delivered: 0,
          deliveredPromised: 0,
          deliveredOnTime: 0,
          deliveredOnTimeBps: null,
          cancelledUnaccepted: 0,
        },
      }),
    );
    const html = await render();
    for (const words of [
      'Nothing to chart yet',
      'No shopper met your products in these days.',
      'None of your products was listed, viewed or ordered in these days.',
      'None of your offers is on sale right now',
      'No sale was lost for want of stock in these days.',
      'No orders were paid in these days.',
      'None of these days’ orders has been accepted, delivered or cancelled yet.',
      'Shows once a shopper sees your offer on a product page',
    ]) {
      expect(html).toContain(words);
    }
    expect(html).not.toContain('data-slot="day-chart"');
  });
});
