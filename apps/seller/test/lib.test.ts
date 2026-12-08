// Seller Hub's small rules: money and counts in Indian grouping, where a seller may be sent back
// to, messages by code, the offer form read into R1-12's body, stock and its count's freshness in
// words (TD-08b), an offer our team took down, and the categories page's tree with what an
// approval above covers.
import { describe, expect, it } from 'vitest';
import { categoryRows, templateChoices } from '../src/lib/categories';
import { readEnv } from '../src/lib/config';
import {
  count,
  day,
  moment,
  paiseFromRupees,
  plural,
  rupees,
  rupeesField,
} from '../src/lib/format';
import { errorCode, errorText, GENERIC_ERROR, noticeText } from '../src/lib/messages';
import {
  filterOffers,
  freshnessState,
  needsCount,
  offerBody,
  onSale,
  stockState,
  takenDownText,
  toCountAgain,
} from '../src/lib/offers';
import { safeNext, withQuery } from '../src/lib/paths';
import type { CatalogueCategory, SellerCategoryView } from '../src/lib/types';

describe('money and counts', () => {
  it('say rupees and counts in Indian grouping, exactly', () => {
    expect(rupees('12000000')).toBe('₹1,20,000');
    expect(rupees(531050n)).toBe('₹5,310.50');
    expect(rupees('-5')).toBe('−₹0.05');
    expect(rupees('99999999999999999')).toBe('₹99,99,99,99,99,99,999.99');
    expect(count(100000)).toBe('1,00,000');
    expect(count(-1234)).toBe('−1,234');
    expect(plural(1, 'row')).toBe('1 row');
    expect(plural(1200, 'row')).toBe('1,200 rows');
    expect(plural(2, 'pickup address', 'pickup addresses')).toBe('2 pickup addresses');
  });

  it('read and write rupees in form fields', () => {
    expect(paiseFromRupees('1,500')).toBe('150000');
    expect(paiseFromRupees('₹ 1199.5')).toBe('119950');
    expect(paiseFromRupees('0')).toBeNull();
    expect(paiseFromRupees('1.234')).toBeNull();
    expect(paiseFromRupees('abc')).toBeNull();
    expect(rupeesField('120000')).toBe('1200');
    expect(rupeesField('119950')).toBe('1199.50');
    expect(rupeesField(null)).toBe('');
  });

  it('say dates in India', () => {
    expect(day('2026-10-16T20:00:00.000Z')).toBe('17 Oct 2026');
    expect(moment('2026-10-17T06:00:00.000Z')).toMatch(/17 Oct.*11:30/);
  });
});

describe('paths and messages', () => {
  it('send a seller back only inside Seller Hub', () => {
    expect(safeNext('/offers/cpi_1')).toBe('/offers/cpi_1');
    // A page's own short query comes back with it (the payout month, a filter).
    expect(safeNext('/payouts?month=2026-10')).toBe('/payouts?month=2026-10');
    expect(safeNext('/offers?status=active&page=2')).toBe('/offers?status=active&page=2');
    for (const bad of [
      '//evil.example',
      '/\\evil',
      '/\\evil.example',
      '\\\\evil.example',
      'https://evil.example',
      '/x?next=http://evil',
      '/x?next=//evil.example',
      '/x?next=\\evil',
      '/x//y',
      '/x?a=b#c',
      '/x?a=b?c',
      '/x?a=<script>',
      '/x?a=b c',
      '/x@evil.example',
      `/x?a=${'b'.repeat(301)}`,
      '/sign-in',
      '/sign-in?next=/offers',
      'offers',
      null,
      '',
    ]) {
      expect(safeNext(bad), String(bad)).toBe('/');
    }
    expect(withQuery('/offers', { notice: 'offer_saved', error: undefined })).toBe(
      '/offers?notice=offer_saved',
    );
    expect(withQuery('/offers', {})).toBe('/offers');
  });

  it('say only what we wrote, by code', () => {
    expect(noticeText('offer_saved')).toBe('Offer saved.');
    expect(noticeText('<b>hi</b>')).toBeUndefined();
    expect(noticeText(undefined)).toBeUndefined();
    expect(errorText('PAN_INVALID')).toBe('That PAN could not be verified.');
    expect(errorText('SOMETHING_NEW')).toBe(GENERIC_ERROR);
    expect(errorText(undefined)).toBeUndefined();
    expect(errorCode({ error: { code: 'OFFER_INVALID' } })).toBe('OFFER_INVALID');
    expect(errorCode({ error: { code: 'not a code' } })).toBe('failed');
    expect(errorCode(undefined)).toBe('failed');
  });

  it('read the environment, naming what is missing', () => {
    const env = readEnv({
      SELLER_URL: 'http://localhost:3002',
      WEB_URL: 'http://localhost:3000',
      CORE_API_URL: 'http://localhost:4002',
      IDENTITY_URL: 'http://localhost:4001',
      COMMS_URL: 'http://localhost:4003',
    });
    expect(env.APP_ENV).toBe('development');
    expect(() => readEnv({ SELLER_URL: 'x' })).toThrow(
      /SELLER_URL, WEB_URL, CORE_API_URL, IDENTITY_URL/,
    );
  });
});

describe('offers', () => {
  const offer = { variantId: 'var_1', locationId: 'slo_1' };
  const fields = (over: Record<string, string> = {}) => ({
    price: '1,200',
    mrp: '',
    unit: 'BOX',
    stock: '40',
    leadDays: '',
    minQuantity: '',
    maxQuantity: '',
    lowStockAt: '5',
    status: 'active',
    ...over,
  });

  it('send back the count the form showed and when (offers.md §3.1), or nothing', () => {
    const shownAt = '2026-10-13T06:00:00.000Z';
    expect(offerBody(offer, fields({ stockShown: '40', shownAt }))).toMatchObject({
      body: { stock: 40, stockShown: 40, shownAt },
    });
    expect(offerBody(offer, fields({ stockShown: '', shownAt }))).toMatchObject({
      body: { stockShown: null, shownAt },
    });
    const garbled = offerBody(offer, fields({ stockShown: '40', shownAt: 'yesterday' }));
    expect(garbled).not.toHaveProperty('body.stockShown');
  });

  it('read the edit form into the whole offer, blanks taking their defaults', () => {
    expect(offerBody(offer, fields())).toEqual({
      body: {
        variantId: 'var_1',
        locationId: 'slo_1',
        pricePaise: '120000',
        mrpPaise: null,
        unit: 'BOX',
        leadDays: 1,
        minQuantity: 1,
        maxQuantity: null,
        stock: 40,
        lowStockThreshold: 5,
        status: 'active',
      },
    });
    const untracked = offerBody(
      offer,
      fields({
        stock: '',
        lowStockAt: '',
        status: 'withdrawn',
        mrp: '1500',
        maxQuantity: '10',
        minQuantity: '2',
      }),
    );
    expect(untracked).toMatchObject({
      body: {
        stock: null,
        lowStockThreshold: null,
        status: 'withdrawn',
        mrpPaise: '150000',
        minQuantity: 2,
        maxQuantity: 10,
      },
    });
  });

  it('name the field that is wrong', () => {
    const error = (over: Record<string, string>) => {
      const read = offerBody(offer, fields(over));
      return 'error' in read ? read.error : null;
    };
    expect(error({ price: '' })).toBe('price');
    expect(error({ mrp: 'lots' })).toBe('mrp');
    expect(error({ unit: 'TONNE' })).toBe('unit');
    expect(error({ stock: '-1' })).toBe('stock');
    expect(error({ leadDays: '61' })).toBe('leadDays');
    expect(error({ minQuantity: '0' })).toBe('minQuantity');
    expect(error({ maxQuantity: '0' })).toBe('maxQuantity');
    expect(error({ minQuantity: '5', maxQuantity: '2' })).toBe('maxQuantity');
    expect(error({ lowStockAt: 'x' })).toBe('lowStockAt');
    expect(error({ stock: '', lowStockAt: '3' })).toBe('lowStockAt');
  });

  it('say stock in words', () => {
    const stock = (tracked: boolean, available: number | null, lowStock = false) =>
      stockState({ stock: { tracked, onHand: 0, reserved: 0, available }, lowStock }).label;
    expect(stock(false, null)).toBe('Not tracked');
    expect(stock(true, 0)).toBe('Out of stock');
    expect(stock(true, 3, true)).toBe('Running low');
    expect(stock(true, 30)).toBe('In stock');
  });

  it('say how buyers see a count: counted on a date, or to count again (TD-08b)', () => {
    const counted = {
      observedAt: '2026-11-05T06:00:00.000Z',
      source: 'manual' as const,
      syncedAt: '2026-11-05T06:00:00.000Z',
    };
    expect(freshnessState({ stockFreshness: 'confirmed', stockCounted: counted })).toEqual({
      tone: 'safe',
      label: 'Counted 5 Nov 2026',
    });
    expect(freshnessState({ stockFreshness: 'stale', stockCounted: counted })).toEqual({
      tone: 'you',
      label: 'Count again: last 5 Nov 2026',
    });
    expect(freshnessState({ stockFreshness: 'unconfirmed', stockCounted: null })?.label).toBe(
      'Not counted yet',
    );
    expect(freshnessState({ stockFreshness: 'untracked', stockCounted: null })).toBeNull();
    expect(needsCount({ stockFreshness: 'stale' })).toBe(true);
    expect(needsCount({ stockFreshness: 'unconfirmed' })).toBe(true);
    expect(needsCount({ stockFreshness: 'confirmed' })).toBe(false);
    expect(needsCount({})).toBe(false);
  });

  it('say why an offer our team took down is off sale, and never count it on sale (M2)', () => {
    const blocked = { at: '2026-10-17T06:00:00.000Z', reason: ' MRP on the box differs. ' };
    expect(takenDownText(blocked)).toBe(
      'Taken down by our team on 17 Oct 2026: MRP on the box differs. It is off sale until we restore it; write to us.',
    );
    expect(onSale({ status: 'active', blocked: null })).toBe(true);
    expect(onSale({ status: 'active', blocked })).toBe(false);
    expect(onSale({ status: 'withdrawn', blocked: null })).toBe(false);
  });

  it('filter by address, running low, a count to take again, and SKU or name', () => {
    const row = (
      locationId: string | null,
      sku: string,
      over: Partial<Parameters<typeof toCountAgain>[0]> & { lowStock?: boolean } = {},
    ) => ({
      locationId,
      lowStock: false,
      sku,
      title: sku === 'TILE-1' ? 'Eternity Grey' : 'Tile Adhesive',
      status: 'active' as const,
      blocked: null,
      stockFreshness: 'stale' as const,
      ...over,
    });
    const rows = [
      row('slo_1', 'TILE-1', { lowStock: true, stockFreshness: 'confirmed' }),
      row('slo_2', 'ADH-20'),
    ];
    const open = new Set(['slo_1', 'slo_2']);
    expect(filterOffers(rows, { countAt: open }).map((r) => r.sku)).toEqual(['ADH-20']);
    expect(filterOffers(rows, { locationId: 'slo_2' }).map((r) => r.sku)).toEqual(['ADH-20']);
    expect(filterOffers(rows, { low: true }).map((r) => r.sku)).toEqual(['TILE-1']);
    expect(filterOffers(rows, { q: 'adhesive' }).map((r) => r.sku)).toEqual(['ADH-20']);
    expect(filterOffers(rows, { q: 'tile-1' }).map((r) => r.sku)).toEqual(['TILE-1']);
    expect(filterOffers(rows, {})).toHaveLength(2);
  });

  it('count again only what buyers meet: on sale, at an open address (TD-08b, M2)', () => {
    const open = new Set(['slo_1']);
    const offer = {
      locationId: 'slo_1',
      status: 'active' as const,
      blocked: null,
      stockFreshness: 'unconfirmed' as const,
    };
    expect(toCountAgain(offer, open)).toBe(true);
    expect(toCountAgain({ ...offer, stockFreshness: 'confirmed' }, open)).toBe(false);
    expect(toCountAgain({ ...offer, status: 'withdrawn' }, open)).toBe(false);
    const blocked = { at: '2026-10-17T06:00:00.000Z', reason: 'MRP differs' };
    expect(toCountAgain({ ...offer, blocked }, open)).toBe(false);
    // A closed address's offers, and a city-wide one, are not where buyers meet them.
    expect(toCountAgain({ ...offer, locationId: 'slo_2' }, open)).toBe(false);
    expect(toCountAgain({ ...offer, locationId: null }, open)).toBe(false);
  });
});

describe('the categories page', () => {
  const node = (id: string, name: string, parentId: string | null = null): CatalogueCategory => ({
    id,
    parentId,
    slug: id,
    name,
    position: 0,
    facets: [],
  });
  const asked = (categoryId: string, status: SellerCategoryView['status']): SellerCategoryView => ({
    orgId: 'org_1',
    categoryId,
    name: categoryId,
    slug: categoryId,
    status,
    note: null,
    decisionNote: null,
    requestedAt: '2026-10-17T06:00:00.000Z',
    decidedAt: null,
    updatedAt: '2026-10-17T06:00:00.000Z',
  });
  const tree = [
    node('materials', 'Materials'),
    node('tiles', 'Tiles', 'materials'),
    node('adhesives', 'Adhesives', 'materials'),
    node('lighting', 'Lighting'),
    node('orphan', 'Orphan', 'archived-parent'),
  ];

  it('lists the tree depth first, with what an approval above covers', () => {
    const rows = categoryRows(tree, [
      asked('materials', 'approved'),
      asked('lighting', 'rejected'),
    ]);
    expect(rows.map((r) => [r.id, r.depth, r.coveredBy, r.canAsk, r.canWithdraw])).toEqual([
      ['materials', 0, null, false, true],
      ['tiles', 1, 'Materials', false, false],
      ['adhesives', 1, 'Materials', false, false],
      ['lighting', 0, null, true, false],
      ['orphan', 0, null, true, false],
    ]);
    expect(rows[3]?.request?.status).toBe('rejected');
  });

  it('offers the approved categories first for the template', () => {
    const rows = categoryRows(tree, [asked('tiles', 'approved'), asked('lighting', 'requested')]);
    expect(templateChoices(rows).map((r) => r.id)).toEqual([
      'tiles',
      'materials',
      'adhesives',
      'lighting',
      'orphan',
    ]);
  });
});
