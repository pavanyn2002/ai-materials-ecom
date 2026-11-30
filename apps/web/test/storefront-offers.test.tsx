// Offers in the shop (docs/design/storefront-gaps.md §3): the price, stock and dispatch filters and
// the sort as URL state, the order in words, prices on the cards, the price delivered to a PIN code
// in the buy box (G4), each seller's stock as Commerce judges its count (offers.md §3.1, TD-08b),
// and the site photos sent with a project request. An older Search or Commerce, without the new
// fields, leaves the page as it was.
import { brand as shippedBrand } from '@brand/config';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

vi.mock('../src/app/actions/storefront', () => ({
  setPlace: async () => undefined,
}));

const { BuyBox } = await import('../src/components/storefront/buy-box');
const { Filters, ResultHead } = await import('../src/components/storefront/browse');
const { CardGrid } = await import('../src/components/storefront/product-card');
const buyBoxLib = await import('../src/lib/storefront/buy-box');
const { availabilityOf, availabilityText, deliveredText, deliveredUnit, offerViews } = buyBoxLib;
const { calendarDay } = await import('../src/lib/account/format');
const { CompareStockRow } = await import('../src/components/storefront/compare-stock');
const {
  appliedChips,
  bandChosen,
  filterCount,
  hitCard,
  listsOffers,
  orderText,
  pageHref,
  priceParam,
  priceRange,
  priceRangeText,
  queryParams,
  searchProducts,
  searchRequest,
  shipsInText,
  shipsWithinText,
  sortChoice,
  sortOptions,
  sortShown,
  stockText,
  withoutFilters,
} = await import('../src/lib/storefront/search');
const { MAX_REQUEST_PHOTOS, projectPhotoIds } = await import('../src/lib/account/forms');
type SearchResult = import('../src/lib/storefront/search').SearchResult;

const hit = (slug: string, offer: object = {}) => ({
  id: `prd_${slug}`,
  slug,
  title: slug.toUpperCase(),
  brand: 'Kajaria',
  image: null,
  category: { id: 'cat_1', slug: 'tiles', name: 'Tiles' },
  ...offer,
});

/** An older Search: no offer facts. */
const older: SearchResult = {
  total: 30,
  page: 1,
  size: 24,
  hits: [hit('a')],
  facets: [],
  brands: [],
  ignored: [],
};

/** A Search that lists offers (G1), with its price bands and in-stock count. */
const listed: SearchResult = {
  ...older,
  hits: [
    hit('a', { price: '118000', inStock: true, dispatchDays: 2 }),
    hit('b', { price: '472000', inStock: false, dispatchDays: null }),
  ],
  price: [
    { from: 0, to: 50_000, count: 4 },
    { from: 50_000, to: 200_000, count: 12 },
    { from: 200_000, to: 1_000_000, count: 0 },
    { from: 5_000_000, to: null, count: 1 },
  ],
  inStock: 17,
};

const FILTERED = {
  price: '500-2000',
  inStock: 'true',
  dispatchWithin: '3',
  sort: 'price_asc',
};

describe('the offer filters and the sort as URL state', () => {
  it('reads them from the page’s URL and sends them as Search takes them, in paise', () => {
    const request = searchRequest(FILTERED, 'tiles');
    expect(request).toMatchObject({
      price: { min: 50_000, max: 200_000 },
      inStock: true,
      dispatchWithin: 3,
      sort: 'price_asc',
    });
    expect(queryParams(request, { forService: true }).toString()).toBe(
      'category=tiles&minPrice=50000&maxPrice=200000&inStock=true&dispatchWithin=3&sort=price_asc&size=24',
    );
    expect(pageHref('/categories/tiles', request)).toBe(
      '/categories/tiles?price=500-2000&inStock=true&dispatchWithin=3&sort=price_asc',
    );
    expect(filterCount(request)).toBe(3);
    expect(withoutFilters({ ...request, q: 'grey', page: 3 })).toMatchObject({
      q: 'grey',
      sort: 'price_asc',
      price: null,
      inStock: false,
      dispatchWithin: null,
      page: 1,
    });
  });

  it('leaves out what is malformed, and a sort that is the default', () => {
    expect(
      searchRequest({ price: '2000-500', inStock: 'yes', dispatchWithin: '61', sort: 'cheapest' }),
    ).toMatchObject({ price: null, inStock: false, dispatchWithin: null, sort: null });
    // Any whole days the register could hold go to Search, which ignores one not in force.
    expect(
      ['2', '60', '0', '1.5', 'soon', '007'].map((d) => searchRequest({ dispatchWithin: d })),
    ).toMatchObject([2, 60, null, null, null, null].map((dispatchWithin) => ({ dispatchWithin })));
    expect(['x', '-', '', '1.5-2', '123456789-'].map(priceRange)).toEqual([
      null,
      null,
      null,
      null,
      null,
    ]);
    expect(priceRange(undefined)).toBeNull();
    expect(priceRange('-500')).toEqual({ min: null, max: 50_000 });
    expect(priceRange(' 50000- ')).toEqual({ min: 5_000_000, max: null });
    expect(priceParam({ min: null, max: 50_000 })).toBe('-500');
    expect(priceParam({ min: 5_000_000, max: null })).toBe('50000-');
    // Best match needs words; each default is left out of the URL.
    expect(searchRequest({ sort: 'relevance' }).sort).toBeNull();
    expect(searchRequest({ sort: 'newest' }).sort).toBeNull();
    expect(searchRequest({ q: 'ply', sort: 'relevance' }).sort).toBeNull();
    expect(searchRequest({ q: 'ply', sort: 'newest' }).sort).toBe('newest');
    expect(sortChoice({ q: '' }, 'newest')).toBeNull();
    expect(sortChoice({ q: 'ply' }, 'relevance')).toBeNull();
    expect(sortChoice({ q: '' }, 'dispatch')).toBe('dispatch');
  });

  it('offers the sorts Search can do and says the order it used', () => {
    expect(listsOffers(older)).toBe(false);
    expect(listsOffers(listed)).toBe(true);
    expect(sortOptions({ q: '' }, older)).toEqual(['newest']);
    expect(sortOptions({ q: 'ply' }, older)).toEqual(['relevance', 'newest']);
    expect(sortOptions({ q: '' }, listed)).toEqual([
      'newest',
      'price_asc',
      'price_desc',
      'dispatch',
    ]);
    const cheapest = searchRequest({ sort: 'price_asc' });
    expect(sortShown(cheapest, listed)).toBe('price_asc');
    // An older Search, or one that ignored the sort, used its default.
    expect(sortShown(cheapest, older)).toBe('newest');
    expect(sortShown(cheapest, { ...listed, ignored: ['sort=price_asc'] })).toBe('newest');
    expect(sortShown(searchRequest({ q: 'ply' }), older)).toBe('relevance');
    expect(
      (['relevance', 'newest', 'price_asc', 'price_desc', 'dispatch'] as const).map((sort) =>
        orderText(sort, 'en'),
      ),
    ).toEqual([
      'best match first',
      'newest first',
      'lowest price first',
      'highest price first',
      'soonest to ship first',
    ]);
  });

  it('names the bands and the dispatch in words, and which band is chosen', () => {
    expect(priceRangeText({ min: null, max: 50_000 }, 'en')).toBe('Under ₹500');
    expect(priceRangeText({ min: 0, max: 50_000 }, 'en')).toBe('Under ₹500');
    expect(priceRangeText({ min: 50_000, max: 200_000 }, 'en')).toBe('₹500–₹2,000');
    expect(priceRangeText({ min: 5_000_000, max: null }, 'en')).toBe('₹50,000 and above');
    expect(priceRangeText({ min: null, max: null }, 'en')).toBe('Any price');
    expect(bandChosen(searchRequest({ price: '-500' }), listed.price![0]!)).toBe(true);
    expect(bandChosen(searchRequest({ price: '0-500' }), listed.price![0]!)).toBe(true);
    expect(bandChosen(searchRequest({ price: '500-2000' }), listed.price![0]!)).toBe(false);
    expect(bandChosen(searchRequest({}), listed.price![0]!)).toBe(false);
    expect([1, 3, 7].map((days) => shipsWithinText(days, 'en'))).toEqual([
      'Ships within a day',
      'Ships within 3 days',
      'Ships within 7 days',
    ]);
    expect([0, 1, 4].map((days) => shipsInText(days, 'en'))).toEqual([
      'Ships today',
      'Ships in 1 day',
      'Ships in 4 days',
    ]);
  });

  it('chips only the offer filters Search applied', () => {
    const request = searchRequest(FILTERED, 'tiles');
    expect(appliedChips('/categories/tiles', request, listed, 'en')).toEqual([
      {
        label: 'Price: ₹500–₹2,000',
        href: '/categories/tiles?inStock=true&dispatchWithin=3&sort=price_asc',
      },
      {
        label: 'In stock only',
        href: '/categories/tiles?price=500-2000&dispatchWithin=3&sort=price_asc',
      },
      {
        label: 'Ships within 3 days',
        href: '/categories/tiles?price=500-2000&inStock=true&sort=price_asc',
      },
    ]);
    expect(appliedChips('/categories/tiles', request, older, 'en')).toEqual([]);
    expect(
      appliedChips(
        '/categories/tiles',
        request,
        {
          ...listed,
          ignored: ['dispatchWithin=3', 'minPrice=50000'],
        },
        'en',
      ).map((c) => c.label),
    ).toEqual(['In stock only']);
  });
});

describe('offer facts on the cards', () => {
  it('shows the price with GST and the stock, and nothing an older Search did not say', () => {
    expect(hitCard(listed.hits[0]!, 'en')).toMatchObject({
      price: '₹1,180',
      stock: 'Ships in 2 days',
      inStock: true,
    });
    expect(hitCard(listed.hits[1]!, 'en')).toMatchObject({
      price: '₹4,720',
      stock: 'Out of stock',
      inStock: false,
    });
    expect(hitCard(older.hits[0]!, 'en')).toMatchObject({
      price: null,
      stock: null,
      inStock: true,
    });
    expect(stockText({ inStock: true, dispatchDays: null }, 'en')).toBeNull();

    const html = renderToStaticMarkup(
      <CardGrid cards={listed.hits.map((hit) => hitCard(hit, 'en'))} label="Tiles" locale="en" />,
    );
    expect(html).toMatch(/₹1,180 <span data-slot="card-tax"[^>]*>incl. GST<\/span>/);
    expect(html).toMatch(/data-slot="card-stock"[^>]*>Ships in 2 days<\/span>/);
    expect(html).toMatch(/data-slot="card-stock" data-out="true"[^>]*>Out of stock/);
    const plain = renderToStaticMarkup(
      <CardGrid cards={older.hits.map((hit) => hitCard(hit, 'en'))} label="Tiles" locale="en" />,
    );
    expect(plain).not.toContain('data-slot="card-price"');
    expect(plain).not.toContain('data-slot="card-stock"');
  });

  it('parses the offer fields, and drops a facet of a kind it does not know', async () => {
    const body = {
      ...listed,
      facets: [
        { key: 'finish', label: 'Finish', type: 'enum', values: [] },
        { key: 'price', label: 'Price', type: 'range', bands: [] },
      ],
    };
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify(body), { status: 200 }));
    const answer = await searchProducts('http://search.test', searchRequest({}), fetchImpl);
    expect(answer).toEqual({
      ok: true,
      result: { ...listed, facets: [{ key: 'finish', label: 'Finish', type: 'enum', values: [] }] },
    });
    const old = vi.fn(async () => new Response(JSON.stringify(older), { status: 200 }));
    expect(await searchProducts('http://search.test', searchRequest({}), old)).toEqual({
      ok: true,
      result: older,
    });
  });
});

describe('the filters and the order on the page', () => {
  it('adds price bands with counts, stock and dispatch to the GET form, keeping the sort', () => {
    const request = searchRequest(FILTERED, 'tiles');
    const html = renderToStaticMarkup(
      <Filters path="/categories/tiles" request={request} result={listed} />,
    );
    expect(html).toContain('Price (GST included)');
    expect(html).toMatch(/name="price"[^>]*value="-500"/);
    expect(html).toMatch(/name="price" checked=""[^>]*value="500-2000"/);
    // A band without results is left out unless it is the one chosen.
    expect(html).not.toContain('value="2000-10000"');
    expect(html).toContain('₹50,000 and above');
    expect(html).toMatch(/data-slot="count"[^>]*>12<\/span>/);
    expect(html).toMatch(/name="inStock" checked=""[^>]*value="true"/);
    expect(html).toMatch(/data-slot="count"[^>]*>17<\/span>/);
    expect(html).toMatch(/name="dispatchWithin" checked=""[^>]*value="3"/);
    expect(html).toContain('Ships within a day');
    expect(html).toContain('type="hidden" name="sort" value="price_asc"');
    expect(html).toContain('(3 on)');
    // An older Search without facets has no form at all.
    expect(
      renderToStaticMarkup(<Filters path="/x" request={searchRequest({})} result={older} />),
    ).toBe('');
    const noCount = renderToStaticMarkup(
      <Filters path="/x" request={searchRequest({})} result={{ ...listed, inStock: undefined }} />,
    );
    expect(noCount).toContain('In stock only');
  });

  it('offers the dispatch windows in force (search.offers.dispatch_windows_days, R2-74)', () => {
    const html = renderToStaticMarkup(
      <Filters
        path="/categories/tiles"
        request={searchRequest({ dispatchWithin: '5' }, 'tiles')}
        result={listed}
        dispatchWindows={[2, 5]}
      />,
    );
    expect(html).toMatch(/name="dispatchWithin" checked=""[^>]*value="5"/);
    expect(html).toMatch(/name="dispatchWithin"[^>]*value="2"/);
    expect(html).not.toMatch(/name="dispatchWithin"[^>]*value="(1|3|7)"/);
    // A window no longer offered reads as any time.
    const gone = renderToStaticMarkup(
      <Filters
        path="/categories/tiles"
        request={searchRequest({ dispatchWithin: '3' }, 'tiles')}
        result={listed}
        dispatchWindows={[2, 5]}
      />,
    );
    expect(gone).toMatch(/name="dispatchWithin" checked=""[^>]*value=""/);
  });

  it('says the order in words and links each sort, keeping the filters', () => {
    const request = searchRequest({ ...FILTERED, page: '2' }, 'tiles');
    const html = renderToStaticMarkup(
      <ResultHead path="/categories/tiles" request={request} result={listed} />,
    );
    expect(html).toContain('1–24 of 30 · lowest price first');
    expect(html).toContain('aria-label="Sort"');
    expect(html).toContain(
      'href="/categories/tiles?price=500-2000&amp;inStock=true&amp;dispatchWithin=3&amp;sort=price_desc"',
    );
    expect(html).toContain(
      'href="/categories/tiles?price=500-2000&amp;inStock=true&amp;dispatchWithin=3"',
    );
    expect(html).toMatch(/aria-current="true"[^>]*>Price low to high</);
    expect(html).not.toContain('Best match');
    // Clear all keeps the order.
    expect(html).toContain('href="/categories/tiles?sort=price_asc"');
    // An older Search: its default order, and only that to choose, so no sort links.
    const plain = renderToStaticMarkup(
      <ResultHead path="/search" request={searchRequest({ sort: 'price_asc' })} result={older} />,
    );
    expect(plain).toContain('1–24 of 30 · newest first');
    expect(plain).not.toContain('aria-label="Sort"');
    const none = renderToStaticMarkup(
      <ResultHead path="/search" request={searchRequest({})} result={{ ...listed, total: 0 }} />,
    );
    expect(none).not.toContain('aria-label="Sort"');
  });
});

const SELLER = 'org_01M4T00000000000000000SELL';
/** With Commerce's figures for ten boxes at 18% GST: per unit, the line's GST and its total. */
const offer = (
  offerId: string,
  pricePaise: string,
  [unitWithGstPaise, lineGstPaise, lineTotalPaise]: [string, string, string],
  landed: object,
) => ({
  offerId,
  sellerOrgId: SELLER,
  pricePaise,
  mrpPaise: null,
  unit: 'BOX',
  gstRateBps: 1800,
  minQuantity: 1,
  maxQuantity: null,
  deliveryDays: 3,
  unitWithGstPaise,
  lineGstPaise,
  lineTotalPaise,
  ...landed,
});
const box = {
  variantId: 'var_01M4T00000000000000000VAR1',
  city: 'Bengaluru',
  quantity: 10,
  // Platform delivery: ₹500 freight over 10 boxes is ₹50 a box on top of ₹1,000.
  winner: offer('cpi_1', '100000', ['118000', '180000', '1180000'], {
    freightPaise: '50000',
    landedPricePaise: '105000',
  }),
  // A seller's own delivery: no freight, delivered at its price.
  others: [
    offer('cpi_2', '110000', ['129800', '198000', '1298000'], {
      freightPaise: '0',
      landedPricePaise: '110000',
    }),
    offer('cpi_3', '120000', ['141600', '216000', '1416000'], {
      freightPaise: null,
      landedPricePaise: null,
    }),
  ],
  sellers: [],
};

describe('the price delivered to a PIN code (G4)', () => {
  it('adds the freight per unit to the price with GST', () => {
    const [winner, own, unquoted] = offerViews(box);
    expect(winner!.deliveredUnitPaise).toBe(123_000n);
    expect(own!.deliveredUnitPaise).toBe(129_800n);
    expect(unquoted!.deliveredUnitPaise).toBeNull();
    expect(deliveredText(winner!, '560038', 'en')).toBe('₹1,230 per box delivered to 560038');
    expect(deliveredText(winner!, null, 'en')).toBeNull();
    expect(deliveredText(unquoted!, '560038', 'en')).toBeNull();
    // An older Commerce, a price without GST, or a landed price below the price: none shown.
    expect(deliveredUnit({ pricePaise: '100000' }, 118_000n)).toBeNull();
    expect(deliveredUnit({ pricePaise: '100000', landedPricePaise: '105000' }, null)).toBeNull();
    expect(deliveredUnit({ pricePaise: '100000', landedPricePaise: '90000' }, 118_000n)).toBeNull();
  });

  it('shows it beside the winner’s price and each other seller’s', () => {
    const props = {
      path: '/products/statuario-600?quantity=10',
      sku: 'KAJ-STAT-600',
      cities: ['Bengaluru'],
      quantity: 10,
      views: offerViews(box),
      promise: null,
      placeError: null,
    };
    const html = renderToStaticMarkup(
      <BuyBox brand={shippedBrand} {...props} place={{ city: 'Bengaluru', pincode: '560038' }} />,
    );
    expect(html).toMatch(/data-slot="buy-amount"[^>]*>₹1,180 a box<\/p>/);
    expect(html).toMatch(/data-slot="buy-delivered"[^>]*>₹1,230 per box delivered to 560038<\/p>/);
    expect(html).toMatch(/data-slot="buy-delivered"[^>]*>₹1,298 per box delivered to 560038<\/p>/);
    expect(html.match(/data-slot="buy-delivered"/g)).toHaveLength(2);
    const noPin = renderToStaticMarkup(
      <BuyBox brand={shippedBrand} {...props} place={{ city: 'Bengaluru', pincode: null }} />,
    );
    expect(noPin).not.toContain('data-slot="buy-delivered"');
  });
});

describe('the seller’s stock as Commerce judges its count (TD-08b)', () => {
  const COUNTED = '2026-11-05';
  const PRICES: [string, string, string] = ['118000', '180000', '1180000'];
  const stocked = {
    ...box,
    winner: offer('cpi_1', '100000', PRICES, {
      stockFreshness: 'confirmed',
      stockCountedOn: COUNTED,
    }),
    others: [
      offer('cpi_2', '110000', PRICES, { stockFreshness: 'stale', stockCountedOn: COUNTED }),
      offer('cpi_3', '120000', PRICES, { stockFreshness: 'untracked', stockCountedOn: null }),
      offer('cpi_4', '120000', PRICES, { stockFreshness: 'unconfirmed', stockCountedOn: null }),
    ],
  };

  it('says counted, last counted or not counted, and nothing from an older Commerce', () => {
    const [confirmed, stale, untracked, unconfirmed] = offerViews(stocked);
    expect(confirmed!.availability).toEqual({ state: 'confirmed', countedOn: COUNTED });
    expect(stale!.availability).toEqual({ state: 'stale', countedOn: COUNTED });
    expect(untracked!.availability).toEqual({ state: 'not_counted', countedOn: null });
    expect(unconfirmed!.availability).toEqual({ state: 'not_counted', countedOn: null });
    const date = calendarDay(COUNTED);
    expect(availabilityText(confirmed!.availability, 'en')).toBe(
      `Stock counted by the seller on ${date}`,
    );
    expect(availabilityText(stale!.availability, 'en')).toBe(
      `Stock last counted on ${date}; the seller confirms it when accepting your order`,
    );
    expect(availabilityText(untracked!.availability, 'en')).toBe(
      'Stock not counted online; the seller confirms it when accepting your order',
    );
    // A count with no date is not shown as counted.
    expect(availabilityOf({ stockFreshness: 'stale', stockCountedOn: null })).toEqual({
      state: 'not_counted',
      countedOn: null,
    });
    expect(availabilityOf({})).toBeNull();
    expect(offerViews(box)[0]!.availability).toBeNull();
    expect(availabilityText(null, 'en')).toBeNull();
  });

  it('shows it in the winner’s facts and under each other seller’s price', () => {
    const html = renderToStaticMarkup(
      <BuyBox
        brand={shippedBrand}
        path="/products/statuario-600"
        sku="KAJ-STAT-600"
        cities={['Bengaluru']}
        quantity={1}
        views={offerViews(stocked)}
        promise={null}
        placeError={null}
        place={{ city: 'Bengaluru', pincode: null }}
      />,
    );
    // Counted in time: ticked like the other facts, in the winner's list.
    expect(html).toMatch(
      /<li data-slot="buy-stock" data-state="confirmed"[^>]*><span aria-hidden="true"[^>]*>✓<\/span>/,
    );
    expect(html).toContain(`Stock counted by the seller on ${calendarDay(COUNTED)}</span></li>`);
    // Stale or uncounted: a caution mark, under each other seller's price.
    expect(html).toMatch(
      /<p data-slot="buy-stock" data-state="stale"[^>]*><span aria-hidden="true">!<\/span>/,
    );
    expect(html.match(/data-slot="buy-stock" data-state="not_counted"/g)).toHaveLength(2);
    // An older Commerce: no stock line at all.
    const older = renderToStaticMarkup(
      <BuyBox
        brand={shippedBrand}
        path="/products/statuario-600"
        sku="KAJ-STAT-600"
        cities={['Bengaluru']}
        quantity={1}
        views={offerViews(box)}
        promise={null}
        placeError={null}
        place={{ city: 'Bengaluru', pincode: null }}
      />,
    );
    expect(older).not.toContain('data-slot="buy-stock"');
  });
});

describe('the compare page’s Stock row (TD-08b)', () => {
  const row = (cells: Parameters<typeof CompareStockRow>[0]['cells']) =>
    renderToStaticMarkup(
      <table>
        <tbody>
          <CompareStockRow label="Stock" cells={cells} />
        </tbody>
      </table>,
    );

  it('says each column’s winner’s stock, a stale one in the caution colour', () => {
    const html = row([
      { stock: 'Stock counted by the seller on 5 Nov 2026', state: 'confirmed' },
      { stock: 'Stock last counted on 1 Nov 2026; …', state: 'stale' },
      { stock: null },
    ]);
    expect(html).toMatch(/<tr data-slot="compare-stock"><th scope="row"[^>]*>Stock<\/th>/);
    expect(html).toMatch(/<td data-state="confirmed" class="(?![^"]*text-warning-fg)[^"]*">Stock/);
    expect(html).toMatch(/<td data-state="stale" class="[^"]*text-warning-fg[^"]*">/);
    // A column with no winner says nothing of stock.
    expect(html).toMatch(/<td class="[^"]*">—<\/td><\/tr>/);
  });

  it('is left out when Commerce said nothing of stock', () => {
    expect(row([{ stock: null }, { stock: null }])).not.toContain('compare-stock');
  });
});

describe('site photos on a project request', () => {
  const id = (c: string) => `med_${c.repeat(26)}`;
  const form = (ids: string[]) => {
    const data = new FormData();
    for (const value of ids) data.append('photoIds', value);
    return data;
  };

  it('sends the uploaded ids, each once, and refuses more than 20', () => {
    expect(projectPhotoIds(form([]))).toEqual({ ok: true, value: [] });
    expect(projectPhotoIds(form([id('A'), 'med_bad', id('A'), id('B')]))).toEqual({
      ok: true,
      value: [id('A'), id('B')],
    });
    const many = '0123456789ABCDEFGHJKM'.split('').map(id);
    expect(many).toHaveLength(MAX_REQUEST_PHOTOS + 1);
    expect(projectPhotoIds(form(many.slice(0, MAX_REQUEST_PHOTOS)))).toMatchObject({ ok: true });
    expect(projectPhotoIds(form(many))).toEqual({ ok: false, error: 'project_photos' });
  });
});
