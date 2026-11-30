// The offers page as the server renders it (seller-hub.md §4.2, offers.md §3.1, plan TD-08b):
// each count said as buyers see it, the "To count again" figure, and `?count=1` showing the same
// set: on sale, at an open pickup address, its count stale or never taken (readiness's
// `stock_unconfirmed`, whose link lands here); and (TD-08c) an owner's one-tap confirmation on
// each stale or uncounted row. The session and core-api's reads are faked.
import type { ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { LocationView, OfferView } from '../src/lib/types';

const fake = vi.hoisted(() => ({
  requireSeller: vi.fn(),
  offers: vi.fn(),
  locations: vi.fn(),
}));

vi.mock('server-only', () => ({}));
vi.mock('../src/lib/session', () => ({ requireSeller: fake.requireSeller }));
vi.mock('../src/lib/api', () => ({ offers: fake.offers, locations: fake.locations }));
vi.mock('../src/lib/brand', () => ({
  runtimeBrand: async () => ({ email: { supportAddress: 'sellers@example.com' } }),
}));

const { default: OffersPage } = await import('../src/app/(hub)/offers/page');

const ORG = 'org_0123456789ABCDEFGHJKMNPQRS';
const OPEN = 'slo_0123456789ABCDEFGHJKMNPQ01';
const CLOSED = 'slo_0123456789ABCDEFGHJKMNPQ02';
const COUNTED = '2026-11-05T06:00:00.000Z';
const seller = { token: 't', org: { id: ORG, name: 'Kaveri', role: 'owner' }, isOwner: true };

const place = (id: string, code: string, status: LocationView['status']): LocationView => ({
  id,
  sellerOrgId: ORG,
  code,
  name: `${code} warehouse`,
  line1: '22 Hosur Road',
  line2: null,
  city: 'Bengaluru',
  stateCode: 'KA',
  pincode: '560068',
  pickupContact: { name: 'Ravi Kumar', phone: '9876543210' },
  status,
  updatedAt: COUNTED,
});

const offer = (sku: string, over: Partial<OfferView> = {}): OfferView => ({
  id: `cpi_0123456789ABCDEFGHJK${sku.padStart(6, '0').slice(-6)}`,
  sellerOrgId: ORG,
  variantId: `var_${sku}`,
  sku,
  title: `Product ${sku}`,
  locationId: OPEN,
  locationCode: 'BLR-1',
  city: 'Bengaluru',
  pricePaise: '100000',
  mrpPaise: null,
  unit: 'BOX',
  leadDays: 1,
  minQuantity: 1,
  maxQuantity: null,
  stock: { tracked: true, onHand: 10, reserved: 0, available: 10 },
  stockCounted: { observedAt: COUNTED, source: 'manual', syncedAt: COUNTED },
  stockFreshness: 'stale',
  lowStockThreshold: null,
  lowStock: false,
  status: 'active',
  blocked: null,
  priceWithGstPaise: '118000',
  problems: [],
  updatedAt: COUNTED,
  ...over,
});

/** Stale on sale at the open address (counts), and four that do not. */
const OFFERS = [
  offer('STALE1'),
  offer('FRESH1', { stockFreshness: 'confirmed' }),
  offer('PAUSED', { status: 'withdrawn' }),
  offer('TAKEN1', { blocked: { at: COUNTED, reason: 'MRP on the box differs' } }),
  offer('SHUT01', { locationId: CLOSED, locationCode: 'OLD-1' }),
];

const render = async (searchParams: Record<string, string> = {}) =>
  renderToStaticMarkup(
    (await OffersPage({ searchParams: Promise.resolve(searchParams) })) as ReactElement,
  );

/** The figure's number, by its label (`data-slot="figure"`, the e2e hook). */
const figure = (html: string, label: string) =>
  html.match(new RegExp(`<dt[^>]*>${label}</dt><dd[^>]*>([^<]+)</dd>`))?.[1];

beforeEach(() => {
  for (const fn of Object.values(fake)) fn.mockReset();
  fake.requireSeller.mockResolvedValue(seller);
  fake.offers.mockResolvedValue(OFFERS);
  fake.locations.mockResolvedValue([
    place(OPEN, 'BLR-1', 'active'),
    place(CLOSED, 'OLD-1', 'closed'),
  ]);
});

describe('the offers page’s counts to take again (TD-08b)', () => {
  it('counts only what buyers meet, and says each count', async () => {
    const html = await render();
    expect(figure(html, 'To count again')).toBe('1');
    expect(html).toContain('Count again: last 5 Nov 2026');
    expect(html).toContain('Counted 5 Nov 2026');
    expect(html).toContain('data-slot="stock-count"');
    // Every offer is listed without the filter.
    for (const sku of ['STALE1', 'FRESH1', 'PAUSED', 'TAKEN1', 'SHUT01']) {
      expect(html).toContain(`>${sku}</code>`);
    }
  });

  it('shows with ?count=1 the same set the figure counts', async () => {
    const html = await render({ count: '1' });
    expect(html).toContain('>STALE1</code>');
    for (const sku of ['FRESH1', 'PAUSED', 'TAKEN1', 'SHUT01']) {
      expect(html).not.toContain(`>${sku}</code>`);
    }
    // The box is ticked, whatever order the attributes render in.
    expect(html).toMatch(/<input(?=[^>]*name="count")(?=[^>]*checked="")[^>]*>/);
    // Readiness's link narrows to its address too.
    const there = await render({ count: '1', location: CLOSED });
    expect(there).toContain('No offer matches.');
  });
});

describe('confirming a count from its row (TD-08c)', () => {
  /** A row's one-tap confirmation, by its accessible name's hidden part. */
  const confirm = (sku: string) => `<span class="sr-only"> of Product ${sku}: 10 on hand</span>`;

  it('offers an owner one tap on each count to take again, and none on a fresh one', async () => {
    const html = await render();
    for (const sku of ['STALE1', 'PAUSED', 'TAKEN1', 'SHUT01']) {
      expect(html).toContain(confirm(sku));
    }
    expect(html).not.toContain(confirm('FRESH1'));
    expect(html).toContain('name="onHand" value="10"');
    expect(html).toContain('name="from" value="list"');
  });

  it('carries the list’s narrowing back, and says what was done', async () => {
    const html = await render({ count: '1', notice: 'stock_confirmed' });
    expect(html).toContain('type="hidden" name="count" value="1"');
    expect(html).toContain('Count confirmed.');
    expect(await render({ error: 'count_stale' })).toContain('kept on record but not applied');
  });

  it('shows a member no confirmation', async () => {
    fake.requireSeller.mockResolvedValue({ ...seller, isOwner: false });
    expect(await render()).not.toContain('Confirm this count');
  });
});
