// The storefront's data (docs/design/storefront.md §4–§7): Catalogue's reads and their values in
// words (SF3), Search's request and answer (SF8), the buy box and the price with GST (SF1, SF2),
// the place and Logistics' promise, the Product JSON-LD, analytics with consent (SF9), safe paths
// and the sitemap's shop entries.
import { describe, expect, it, vi } from 'vitest';
import {
  belowReferenceText,
  buyBox,
  deliveryDaysText,
  gstRateText,
  limitsText,
  offerView,
  offerViews,
  quantityFrom,
  unitPriceText,
  type BuyBox,
} from '../src/lib/storefront/buy-box';
import {
  analyticsAllowed,
  compared,
  saved,
  searched,
  sendEvents,
  viewed,
} from '../src/lib/storefront/analytics';
import {
  bisText,
  categoryList,
  categoryTree,
  chosenVariant,
  declarationRows,
  listCard,
  productPage,
  specRows,
  treeIndex,
  variantLabel,
  type Category,
  type Product,
} from '../src/lib/storefront/catalogue';
import { productPath, shopReturnPath, withQuery } from '../src/lib/storefront/paths';
import {
  decodePlace,
  deliveryQuote,
  encodePlace,
  placeFrom,
  promiseOf,
  promiseText,
} from '../src/lib/storefront/place';
import {
  appliedChips,
  facetValueText,
  hitCard,
  hitCategories,
  pageHref,
  pages,
  queryParams,
  rangeText,
  searchProducts,
  searchRequest,
  toggleBrand,
  toggleFacet,
  type SearchResult,
} from '../src/lib/storefront/search';
import { priceText, productLd } from '../src/lib/storefront/structured-data';
import { sitemapEntries } from '../src/lib/sitemap';

const answer = (status: number, body: unknown) =>
  vi.fn(async () => new Response(JSON.stringify(body), { status }));

const VARIANT = 'var_01M4T00000000000000000VAR1';
const SELLER = 'org_01M4T00000000000000000SELL';

const product: Product = {
  id: 'prd_01M4T00000000000000000PRD1',
  slug: 'statuario-600',
  title: 'Vitrified floor tile, Statuario',
  brand: 'Kajaria',
  description: 'A large-format glazed vitrified tile.',
  path: [
    { slug: 'tiles', name: 'Tiles' },
    { slug: 'floor-tiles', name: 'Floor tiles' },
  ],
  attributes: { material: 'natural_stone', room: ['bathroom', 'kitchen'], water_resistant: true },
  attributeDefs: [
    { key: 'material', label: 'Material', type: 'enum', level: 'product' },
    { key: 'room', label: 'Room', type: 'multi_enum', level: 'product' },
    { key: 'water_resistant', label: 'Water resistant', type: 'boolean', level: 'product' },
    { key: 'finish', label: 'Finish', type: 'enum', level: 'variant' },
    { key: 'size', label: 'Size (mm)', type: 'text', level: 'variant' },
    {
      key: 'coverage_per_box',
      label: 'Coverage per box',
      type: 'number',
      unit: 'sqft',
      level: 'variant',
    },
  ],
  images: [
    {
      id: 'med_1',
      url: 'https://cdn.example/1.jpg',
      thumb: 'https://cdn.example/1.thumb.webp',
      medium: 'https://cdn.example/1.medium.webp',
    },
  ],
  variants: [
    {
      id: VARIANT,
      sku: 'KAJ-STAT-600',
      attributes: { finish: 'glossy', size: '600 x 600', coverage_per_box: 15.5 },
      gtin: '8901234567893',
      mrpPaise: '150000',
      netQuantity: '1.440',
      netQuantityUnit: 'm2',
    },
    {
      id: 'var_01M4T00000000000000000VAR2',
      sku: 'KAJ-STAT-800',
      attributes: { finish: 'matt', size: '800 x 800' },
      gtin: null,
      mrpPaise: null,
      netQuantity: null,
      netQuantityUnit: null,
    },
  ],
  declarations: {
    genericName: 'Floor tile',
    manufacturerName: 'Kajaria Ceramics Ltd',
    manufacturerAddress: 'Morbi, Gujarat 363642',
    countryOfOrigin: 'IN',
    importerName: null,
    importerAddress: null,
    consumerCare: 'care@example.com',
  },
  bis: {
    scheme: 'licence',
    standard: 'IS 15622',
    number: 'CM/L-1234567',
    validUntil: '2027-10-12',
  },
};

describe('Catalogue’s reads', () => {
  it('reads the tree and a product, cached, and a category’s own list', async () => {
    const tree = {
      categories: [
        { id: 'cat_1', parentId: null, slug: 'tiles', name: 'Tiles', position: 10, facets: [] },
      ],
    };
    const fetchTree = answer(200, tree);
    expect(await categoryTree('http://core.test', fetchTree)).toEqual(tree.categories);
    expect(fetchTree).toHaveBeenCalledWith('http://core.test/v1/catalogue/categories', {
      next: { tags: ['catalogue:tree'], revalidate: 600 },
    });
    expect(await categoryTree('http://core.test', answer(500, {}))).toBeNull();
    expect(await categoryTree('http://core.test', answer(200, { categories: 'x' }))).toBeNull();
    expect(
      await categoryTree(
        'http://core.test',
        vi.fn(async () => Promise.reject(new Error('down'))),
      ),
    ).toBeNull();

    const fetchProduct = answer(200, product);
    expect(await productPage('http://core.test', 'statuario-600', fetchProduct)).toEqual(product);
    expect(fetchProduct).toHaveBeenCalledWith(
      'http://core.test/v1/catalogue/products/statuario-600',
      {
        next: { tags: ['product:statuario-600'], revalidate: 300 },
      },
    );
    expect(await productPage('http://core.test', 'gone', answer(404, {}))).toBeNull();
    const never = answer(200, product);
    expect(await productPage('http://core.test', '../admin', never)).toBeNull();
    expect(never).not.toHaveBeenCalled();
    await expect(productPage('http://core.test', 'statuario-600', answer(503, {}))).rejects.toThrow(
      '503',
    );

    const list = {
      products: [{ id: 'prd_1', slug: 'a', title: 'A', brand: 'B', image: null, variantCount: 1 }],
      next: null,
    };
    const fetchList = answer(200, list);
    expect(
      await categoryList('http://core.test', 'tiles', 'prd_01M4T00000000000000000PRD1', fetchList),
    ).toEqual(list);
    expect((fetchList.mock.calls[0] as unknown as [string])[0]).toBe(
      'http://core.test/v1/catalogue/categories/tiles/products?cursor=prd_01M4T00000000000000000PRD1',
    );
    const ignored = answer(200, list);
    await categoryList('http://core.test', 'tiles', 'not-an-id', ignored);
    expect((ignored.mock.calls[0] as unknown as [string])[0]).toBe(
      'http://core.test/v1/catalogue/categories/tiles/products',
    );
    expect(await categoryList('http://core.test', 'tiles', undefined, answer(503, {}))).toBeNull();
    expect(listCard(list.products[0]!, 'Tiles')).toEqual({
      href: '/products/a',
      title: 'A',
      brand: 'B',
      category: 'Tiles',
      image: null,
    });
  });

  it('indexes the tree by slug and parent, with each category’s trail', () => {
    const c = (id: string, parentId: string | null, slug: string): Category => ({
      id,
      parentId,
      slug,
      name: slug,
      position: 0,
      facets: [],
    });
    const index = treeIndex([
      c('1', null, 'tiles'),
      c('2', '1', 'floor-tiles'),
      c('3', '2', 'outdoor'),
      c('4', null, 'paints'),
    ]);
    expect(index.roots.map((r) => r.slug)).toEqual(['tiles', 'paints']);
    expect(index.children('1').map((r) => r.slug)).toEqual(['floor-tiles']);
    expect(index.ancestry(index.bySlug.get('outdoor')!).map((r) => r.slug)).toEqual([
      'tiles',
      'floor-tiles',
      'outdoor',
    ]);
  });

  it('says values in words, the variant apart from the others, and the declarations (SF3)', () => {
    const chosen = chosenVariant(product, 'KAJ-STAT-600')!;
    expect(chosenVariant(product, 'NOPE')!.sku).toBe('KAJ-STAT-600');
    expect(variantLabel(product, chosen, 'en')).toBe('Glossy · 600 x 600 · 15.5 sq ft');
    // Only what differs between variants names one; a lone variant shows all, else its SKU.
    const alike = {
      ...product,
      variants: product.variants.map((v) => ({
        ...v,
        attributes: { ...v.attributes, size: '600 x 600', coverage_per_box: 15.5 },
      })),
    };
    expect(variantLabel(alike, alike.variants[1]!, 'en')).toBe('Matt');
    expect(variantLabel({ ...product, variants: [chosen] }, chosen, 'en')).toBe(
      'Glossy · 600 x 600 · 15.5 sq ft',
    );
    expect(variantLabel({ ...product, attributeDefs: [] }, chosen, 'en')).toBe('KAJ-STAT-600');
    expect(specRows(product, chosen, 'en')).toEqual([
      { label: 'Material', value: 'Natural stone' },
      { label: 'Room', value: 'Bathroom, Kitchen' },
      { label: 'Water resistant', value: 'Yes' },
      { label: 'Finish', value: 'Glossy' },
      { label: 'Size (mm)', value: '600 x 600' },
      { label: 'Coverage per box', value: '15.5 sq ft' },
    ]);
    expect(declarationRows(product, chosen, (p) => `₹${Number(p) / 100}`, 'en')).toEqual([
      { label: 'Generic name', value: 'Floor tile' },
      { label: 'Manufacturer or packer', value: 'Kajaria Ceramics Ltd, Morbi, Gujarat 363642' },
      { label: 'Country of origin', value: 'India' },
      { label: 'Net quantity', value: '1.44 m²' },
      { label: 'MRP (inclusive of all taxes)', value: '₹1500' },
      { label: 'Consumer care', value: 'care@example.com' },
    ]);
    expect(declarationRows({ ...product, declarations: null }, chosen, String, 'en')).toEqual([]);
    expect(bisText(product.bis, 'en')).toBe('IS 15622, ISI licence CM/L-1234567');
    expect(
      bisText(
        { scheme: 'registration', standard: null, number: 'R-41000001', validUntil: null },
        'en',
      ),
    ).toBe('BIS registration R-41000001');
    expect(bisText(null, 'en')).toBeNull();
  });
});

const result: SearchResult = {
  total: 30,
  page: 1,
  size: 24,
  hits: [
    {
      id: 'prd_1',
      slug: 'a',
      title: 'A',
      brand: 'Kajaria',
      image: null,
      category: { id: 'cat_2', slug: 'floor-tiles', name: 'Floor tiles' },
    },
    {
      id: 'prd_2',
      slug: 'b',
      title: 'B',
      brand: 'Somany',
      image: null,
      category: { id: 'cat_2', slug: 'floor-tiles', name: 'Floor tiles' },
    },
    {
      id: 'prd_3',
      slug: 'c',
      title: 'C',
      brand: 'Somany',
      image: null,
      category: { id: 'cat_3', slug: 'wall-tiles', name: 'Wall tiles' },
    },
  ],
  facets: [
    {
      key: 'finish',
      label: 'Finish',
      type: 'enum',
      values: [
        { value: 'matt', count: 12, selected: true },
        { value: 'high_gloss', count: 3, selected: false },
      ],
    },
    {
      key: 'thickness',
      label: 'Thickness',
      type: 'number',
      unit: 'mm',
      values: [{ value: '9', count: 4, selected: false }],
    },
  ],
  brands: [
    { value: 'Kajaria', count: 9, selected: true },
    { value: 'Somany', count: 21, selected: false },
  ],
  ignored: ['f.colour=puce'],
};

describe('Search (SF8)', () => {
  it('reads the page’s query as Search takes it, leaving out what is malformed', () => {
    const request = searchRequest(
      {
        q: '  marine plywod ',
        'f.finish': ['matt', 'matt', ' glossy '],
        'f.Bad-Key': 'x',
        'f.size': '',
        brand: ['Kajaria', 'Kajaria'],
        page: '2',
      },
      'floor-tiles',
    );
    expect(request).toEqual({
      q: 'marine plywod',
      category: 'floor-tiles',
      facets: [
        ['finish', 'matt'],
        ['finish', 'glossy'],
      ],
      brands: ['Kajaria'],
      price: null,
      inStock: false,
      dispatchWithin: null,
      sort: null,
      page: 2,
    });
    expect(searchRequest({ page: '101', q: 'x'.repeat(150) }).page).toBe(1);
    expect(searchRequest({ q: 'x'.repeat(150) }).q).toHaveLength(100);
    expect(queryParams(request, { forService: true }).toString()).toBe(
      'q=marine+plywod&category=floor-tiles&f.finish=matt&f.finish=glossy&brand=Kajaria&page=2&size=24',
    );
    expect(pageHref('/categories/floor-tiles', request)).toBe(
      '/categories/floor-tiles?q=marine+plywod&f.finish=matt&f.finish=glossy&brand=Kajaria&page=2',
    );
    expect(pageHref('/search', searchRequest({}))).toBe('/search');
    expect(toggleFacet(request, 'finish', 'matt').facets).toEqual([['finish', 'glossy']]);
    expect(toggleFacet(request, 'thickness', '9')).toMatchObject({
      page: 1,
      facets: [
        ['finish', 'matt'],
        ['finish', 'glossy'],
        ['thickness', '9'],
      ],
    });
    expect(toggleBrand(request, 'Kajaria').brands).toEqual([]);
    expect(toggleBrand(request, 'Somany').brands).toEqual(['Kajaria', 'Somany']);
  });

  it('asks Search with the visitor’s address and says when it cannot answer', async () => {
    const request = searchRequest({ q: 'tile' }, 'floor-tiles');
    const fetchImpl = answer(200, result);
    expect(await searchProducts('http://search.test', request, fetchImpl, '203.0.113.9')).toEqual({
      ok: true,
      result,
    });
    expect(fetchImpl).toHaveBeenCalledWith(
      'http://search.test/v1/search/products?q=tile&category=floor-tiles&size=24',
      {
        next: { tags: ['search'], revalidate: 60 },
        headers: { 'x-forwarded-for': '203.0.113.9' },
      },
    );
    expect(await searchProducts('http://search.test', request, answer(404, {}))).toEqual({
      ok: false,
      reason: 'not_found',
    });
    expect(await searchProducts('http://search.test', request, answer(503, {}))).toEqual({
      ok: false,
      reason: 'unavailable',
    });
    expect(await searchProducts('http://search.test', request, answer(200, { hits: 1 }))).toEqual({
      ok: false,
      reason: 'unavailable',
    });
    expect(
      await searchProducts(
        'http://search.test',
        request,
        vi.fn(async () => Promise.reject(new Error('down'))),
      ),
    ).toEqual({ ok: false, reason: 'unavailable' });
  });

  it('shows only the filters Search applied, each removable, and the pages', () => {
    const request = searchRequest(
      { 'f.finish': 'matt', 'f.colour': 'puce', brand: 'Kajaria' },
      'floor-tiles',
    );
    expect(appliedChips('/categories/floor-tiles', request, result, 'en')).toEqual([
      { label: 'Finish: Matt', href: '/categories/floor-tiles?f.colour=puce&brand=Kajaria' },
      { label: 'Brand: Kajaria', href: '/categories/floor-tiles?f.finish=matt&f.colour=puce' },
    ]);
    expect(facetValueText({ type: 'boolean' }, 'true', 'en')).toBe('Yes');
    expect(facetValueText({ type: 'boolean' }, 'false', 'en')).toBe('No');
    expect(facetValueText({ type: 'number', unit: 'mm' }, '18', 'en')).toBe('18 mm');
    expect(facetValueText({ type: 'number' }, '18', 'en')).toBe('18');
    expect(facetValueText({ type: 'enum' }, 'high_gloss', 'en')).toBe('High gloss');
    expect(facetValueText({ type: 'text' }, '600 x 600', 'en')).toBe('600 x 600');
    expect(rangeText(result, 'en')).toBe('1–24 of 30');
    expect(rangeText({ total: 1234, page: 2, size: 24 }, 'en')).toBe('25–48 of 1,234');
    expect(rangeText({ total: 0, page: 1, size: 24 }, 'en')).toBeNull();
    expect(pages(result)).toEqual({ previous: null, next: 2, last: 2 });
    expect(pages({ total: 30, page: 2, size: 24 })).toEqual({ previous: 1, next: null, last: 2 });
    expect(pages({ total: 100_000, page: 100, size: 24 }).next).toBeNull();
    expect(hitCategories(result.hits).map((c) => c.slug)).toEqual(['floor-tiles', 'wall-tiles']);
    expect(hitCard(result.hits[0]!, 'en')).toEqual({
      href: '/products/a',
      title: 'A',
      brand: 'Kajaria',
      category: 'Floor tiles',
      image: null,
      price: null,
      stock: null,
      inStock: true,
    });
  });
});

const box: BuyBox = {
  variantId: VARIANT,
  city: 'Bengaluru',
  quantity: 10,
  winner: {
    offerId: 'cpi_1',
    sellerOrgId: SELLER,
    pricePaise: '100000',
    mrpPaise: '150000',
    unit: 'BOX',
    gstRateBps: 1800,
    minQuantity: 2,
    maxQuantity: 500,
    deliveryDays: 3,
    // Commerce's figures for the asked quantity (R2-73).
    unitWithGstPaise: '118000',
    lineGstPaise: '180000',
    lineTotalPaise: '1180000',
    // CP6: the MRP as the basis, so it is struck (the behaviour before TC-01).
    referenceBasis: 'mrp',
    referenceWindowDays: 30,
    referenceWithGstPaise: null,
  },
  others: [
    {
      offerId: 'cpi_2',
      sellerOrgId: 'org_other',
      pricePaise: '104999',
      mrpPaise: null,
      unit: 'BOX',
      gstRateBps: null,
      minQuantity: 1,
      maxQuantity: null,
      deliveryDays: 1,
      unitWithGstPaise: null,
      lineGstPaise: null,
      lineTotalPaise: null,
    },
  ],
  sellers: [
    {
      orgId: SELLER,
      legalName: 'Asha Tiles Pvt Ltd',
      gstin: '29ABCDE1234F1Z5',
      address: 'Bengaluru 560038',
      rating: { average: 4.5, count: 12 },
    },
  ],
};

describe('the buy box (SF1, SF2)', () => {
  it('reads the buy box live, at the place and quantity, with the visitor’s address', async () => {
    const fetchImpl = answer(200, box);
    expect(
      await buyBox(
        'http://core.test',
        VARIANT,
        { city: 'Bengaluru', pincode: '560038' },
        10,
        fetchImpl,
        '203.0.113.9',
      ),
    ).toEqual(box);
    expect(fetchImpl).toHaveBeenCalledWith(
      `http://core.test/v1/commerce/variants/${VARIANT}/buy-box?city=Bengaluru&pincode=560038&quantity=10`,
      { cache: 'no-store', headers: { 'x-forwarded-for': '203.0.113.9' } },
    );
    const never = answer(200, box);
    expect(
      await buyBox('http://core.test', 'var_bad', { city: 'Bengaluru', pincode: null }, 1, never),
    ).toBeNull();
    expect(never).not.toHaveBeenCalled();
    expect(
      await buyBox(
        'http://core.test',
        VARIANT,
        { city: 'Bengaluru', pincode: null },
        1,
        answer(500, {}),
      ),
    ).toBeNull();
    expect(
      await buyBox(
        'http://core.test',
        VARIANT,
        { city: 'Bengaluru', pincode: null },
        1,
        answer(200, {}),
      ),
    ).toBeNull();
    expect(
      await buyBox(
        'http://core.test',
        VARIANT,
        { city: 'Bengaluru', pincode: null },
        1,
        vi.fn(async () => Promise.reject(new Error('down'))),
      ),
    ).toBeNull();
  });

  it('shows the price with GST against the MRP, the limits, the delivery and who sells it', () => {
    const [winner, other] = offerViews(box);
    expect(winner).toMatchObject({
      offerId: 'cpi_1',
      sellerOrgId: SELLER,
      unitWithGstPaise: 118_000n,
      mrpPaise: 150_000n,
      reference: { basis: 'mrp', paise: 150_000n },
      line: { totalPaise: 1_180_000n, gstPaise: 180_000n },
      seller: { legalName: 'Asha Tiles Pvt Ltd' },
    });
    expect(unitPriceText(winner!, 'en')).toBe('₹1,180 a box');
    expect(gstRateText(1800, 'en')).toBe('18% GST');
    expect(gstRateText(250, 'en')).toBe('2.5% GST');
    expect(belowReferenceText(winner!, 'en')).toBe('₹320 below MRP');
    expect(limitsText(winner!, 'en')).toBe('Sold at least 2 boxes, at most 500 boxes an order');
    expect(limitsText(other!, 'en')).toBeNull();
    expect(deliveryDaysText(3, 'en')).toBe('Delivered in about 3 days');
    expect(deliveryDaysText(1, 'en')).toBe('Delivered in about a day');
    expect(deliveryDaysText(0, 'en')).toBe('Delivered the same day');
    // SF1: without a GST rate there is no price; a seller Network no longer knows has no card.
    expect(other).toMatchObject({
      unitWithGstPaise: null,
      line: null,
      seller: null,
      mrpPaise: null,
      reference: null,
    });
    expect(unitPriceText(other!, 'en')).toBeNull();
    expect(belowReferenceText(other!, 'en')).toBeNull();
    // The MRP is struck only when above the price; the catalogue's stands in for the offer's.
    const atMrp = offerView({ ...box.winner!, mrpPaise: '118000' }, box.sellers);
    expect(atMrp).toMatchObject({ mrpPaise: 118_000n, reference: null });
    const declared = offerView({ ...box.winner!, mrpPaise: null }, box.sellers, '125000');
    expect(declared).toMatchObject({
      mrpPaise: 125_000n,
      reference: { basis: 'mrp', paise: 125_000n },
    });
    expect(offerViews({ ...box, winner: null, others: [] })).toEqual([]);
    expect([
      quantityFrom('12'),
      quantityFrom('0'),
      quantityFrom('1.5'),
      quantityFrom('x'),
      quantityFrom('100001'),
      quantityFrom(undefined),
    ]).toEqual([12, 1, 1, 1, 1, 1]);
  });
});

describe('the prior price (consumer-protection-2026.md CP6)', () => {
  const winner = box.winner!;

  it('strikes the lowest earlier price in the window and keeps the MRP plain', () => {
    const view = offerView(
      {
        ...winner,
        referenceBasis: 'lowest_in_window',
        referenceWindowDays: 30,
        referenceWithGstPaise: '129800',
      },
      box.sellers,
    );
    expect(view).toMatchObject({
      mrpPaise: 150_000n,
      reference: { basis: 'lowest_in_window', paise: 129_800n, windowDays: 30 },
    });
    expect(belowReferenceText(view, 'en')).toBe('₹118 below it');
  });

  it('strikes nothing when the lowest is none, not above today, or the basis is none', () => {
    const lowest = { ...winner, referenceBasis: 'lowest_in_window' as const };
    for (const offer of [
      { ...lowest, referenceWithGstPaise: null },
      { ...lowest, referenceWithGstPaise: '118000' },
      { ...winner, referenceBasis: 'none' as const },
      { ...winner, unitWithGstPaise: null },
    ]) {
      const view = offerView(offer, box.sellers);
      expect(view.reference).toBeNull();
      expect(belowReferenceText(view, 'en')).toBeNull();
    }
    // An older Commerce without a basis: the MRP is shown, never struck.
    const older = offerView(
      {
        ...winner,
        referenceBasis: undefined,
        referenceWindowDays: undefined,
        referenceWithGstPaise: undefined,
      },
      box.sellers,
    );
    expect(older).toMatchObject({ mrpPaise: 150_000n, reference: null });
  });
});

describe('the place and the promise', () => {
  const cities = ['Bengaluru', 'Mysuru'];
  it('keeps a served city and a PIN code in one cookie; anything else reads as nothing', () => {
    expect(encodePlace({ city: 'Mysuru', pincode: '570001' })).toBe('Mysuru|570001');
    expect(decodePlace('Mysuru|570001', cities, 'Bengaluru')).toEqual({
      city: 'Mysuru',
      pincode: '570001',
    });
    expect(decodePlace('Atlantis|012345', cities, 'Bengaluru')).toEqual({
      city: 'Bengaluru',
      pincode: null,
    });
    expect(decodePlace(undefined, cities, 'Bengaluru')).toEqual({
      city: 'Bengaluru',
      pincode: null,
    });
    expect(placeFrom({ city: 'Mysuru', pincode: ' 570 001 ' }, cities)).toEqual({
      ok: true,
      place: { city: 'Mysuru', pincode: '570001' },
    });
    expect(placeFrom({ city: 'Mysuru', pincode: '' }, cities)).toEqual({
      ok: true,
      place: { city: 'Mysuru', pincode: null },
    });
    expect(placeFrom({ city: 'Atlantis', pincode: '' }, cities)).toEqual({
      ok: false,
      error: 'place_city',
    });
    expect(placeFrom({ city: 'Mysuru', pincode: '1234' }, cities)).toEqual({
      ok: false,
      error: 'place_pincode',
    });
  });

  it('asks Logistics for the promise and says it in words, confirmed at checkout', async () => {
    const quote = {
      deliveryPincode: '560038',
      serviceable: true,
      freightTotalPaise: '23600',
      consignments: [
        {
          sellerOrgId: SELLER,
          serviceable: true,
          pickupDate: '2026-10-19',
          promisedDate: '2026-10-22',
          transitDays: 2,
          freightTotalPaise: '23600',
        },
      ],
    };
    const fetchImpl = answer(200, quote);
    const got = await deliveryQuote(
      'http://core.test',
      { pincode: '560038', sellerOrgId: SELLER, variantId: VARIANT, quantity: 10 },
      fetchImpl,
      '203.0.113.9',
    );
    expect(got).toEqual({ ok: true, quote });
    const [url, init] = fetchImpl.mock.calls[0]! as unknown as [string, RequestInit];
    expect(url).toBe('http://core.test/v1/logistics/quote');
    expect(init).toMatchObject({
      method: 'POST',
      cache: 'no-store',
      headers: { 'x-forwarded-for': '203.0.113.9' },
    });
    expect(JSON.parse(String(init.body))).toEqual({
      deliveryPincode: '560038',
      items: [{ sellerOrgId: SELLER, variantId: VARIANT, quantity: 10 }],
    });

    const promise = promiseOf(got, SELLER);
    expect(promise).toEqual({ kind: 'promise', date: '2026-10-22', freightPaise: 23_600n });
    expect(promiseText(promise, '560038', 'en')).toBe(
      'Arrives at 560038 by 22 Oct 2026. Delivery ₹236 with GST, confirmed at checkout.',
    );
    expect(
      promiseText({ kind: 'promise', date: '2026-10-22', freightPaise: 0n }, '560038', 'en'),
    ).toContain('Delivery free');

    const refused = await deliveryQuote(
      'http://core.test',
      { pincode: '110001', sellerOrgId: SELLER, variantId: VARIANT, quantity: 1 },
      answer(422, { error: { code: 'NOT_SERVICEABLE' } }),
    );
    expect(refused).toEqual({ ok: false, code: 'NOT_SERVICEABLE' });
    expect(promiseText(promiseOf(refused, SELLER), '110001', 'en')).toBe(
      'We cannot deliver this to 110001 yet.',
    );
    for (const failing of [
      answer(503, { error: { code: 'LOGISTICS_UNAVAILABLE' } }),
      answer(500, 'nope'),
      answer(200, { odd: true }),
      vi.fn(async () => Promise.reject(new Error('down'))),
    ]) {
      const a = await deliveryQuote(
        'http://core.test',
        { pincode: '560038', sellerOrgId: SELLER, variantId: VARIANT, quantity: 1 },
        failing,
      );
      expect(promiseText(promiseOf(a, SELLER), '560038', 'en')).toBe(
        'Delivery to 560038: the date and charge show at checkout.',
      );
    }
    const notThis = { ...quote, consignments: [{ ...quote.consignments[0]!, serviceable: false }] };
    expect(promiseOf({ ok: true, quote: notThis }, SELLER)).toEqual({ kind: 'not_serviceable' });
    expect(promiseOf({ ok: true, quote }, 'org_someone_else')).toEqual({ kind: 'not_serviceable' });
    const undated = { ...quote, consignments: [{ ...quote.consignments[0]!, promisedDate: null }] };
    expect(promiseOf({ ok: true, quote: undated }, SELLER)).toEqual({ kind: 'at_checkout' });
  });
});

describe('structured data', () => {
  it('describes the product with an Offer per seller at the price with GST', () => {
    const ld = productLd('https://brand.example', {
      product,
      variant: product.variants[0],
      path: '/products/statuario-600',
      variantName: 'Glossy · 600 x 600',
      offers: offerViews(box),
    });
    expect(ld).toEqual({
      '@context': 'https://schema.org',
      '@type': 'Product',
      name: 'Vitrified floor tile, Statuario, Glossy · 600 x 600',
      url: 'https://brand.example/products/statuario-600',
      description: 'A large-format glazed vitrified tile.',
      brand: { '@type': 'Brand', name: 'Kajaria' },
      sku: 'KAJ-STAT-600',
      gtin13: '8901234567893',
      image: ['https://cdn.example/1.medium.webp'],
      category: 'Tiles > Floor tiles',
      offers: [
        {
          '@type': 'Offer',
          url: 'https://brand.example/products/statuario-600',
          price: '1180.00',
          priceCurrency: 'INR',
          availability: 'https://schema.org/InStock',
          itemCondition: 'https://schema.org/NewCondition',
          seller: { '@type': 'Organization', name: 'Asha Tiles Pvt Ltd' },
        },
      ],
    });
    const bare = productLd('https://brand.example', {
      product: { ...product, description: '', brand: '', images: [], path: [] },
      variant: undefined,
      path: '/products/x',
      variantName: null,
      offers: [],
    });
    expect(bare).toEqual({
      '@context': 'https://schema.org',
      '@type': 'Product',
      name: product.title,
      url: 'https://brand.example/products/x',
    });
    expect(priceText(5n)).toBe('0.05');
  });
});

describe('analytics (SF9)', () => {
  it('builds events of ids, slugs and counts only', () => {
    expect(searched({ category: 'tiles', hasWords: true, filters: 2, results: 30 })).toEqual({
      event: 'products_searched',
      props: { category: 'tiles', has_words: true, filters: 2, results: 30 },
    });
    expect(viewed({ productId: 'prd_1', category: 'tiles', hasOffer: false }).props).toEqual({
      product_id: 'prd_1',
      category: 'tiles',
      has_offer: false,
    });
    expect(compared({ category: 'tiles', items: 3 }).event).toBe('products_compared');
    expect(saved({ productId: 'prd_1', guest: false }).event).toBe('board_item_saved');
  });

  it('sends only with the analytics consent granted, and never throws', async () => {
    expect(analyticsAllowed([{ purpose: 'analytics', granted: true }])).toBe(true);
    expect(
      analyticsAllowed([
        { purpose: 'analytics', granted: false },
        { purpose: 'marketing', granted: true },
      ]),
    ).toBe(false);
    expect(analyticsAllowed(null)).toBe(false);
    const fetchImpl = answer(202, { accepted: 1 });
    const event = viewed({ productId: 'prd_1', category: null, hasOffer: true });
    expect(await sendEvents('http://workers.test', 'tok', [event], fetchImpl)).toBe(true);
    expect(fetchImpl).toHaveBeenCalledWith('http://workers.test/v1/events', {
      method: 'POST',
      cache: 'no-store',
      headers: { authorization: 'Bearer tok', 'content-type': 'application/json' },
      body: JSON.stringify({ events: [event] }),
    });
    expect(await sendEvents('http://workers.test', 'tok', [], fetchImpl)).toBe(true);
    expect(await sendEvents('http://workers.test', 'tok', [event], answer(422, {}))).toBe(false);
    expect(
      await sendEvents(
        'http://workers.test',
        'tok',
        [event],
        vi.fn(async () => Promise.reject(new Error('down'))),
      ),
    ).toBe(false);
  });
});

describe('the shop’s paths (W5) and sitemap', () => {
  it('returns only to the shop’s pages', () => {
    expect(shopReturnPath('/products/statuario-600?sku=KAJ-STAT-600&quantity=4')).toBe(
      '/products/statuario-600?sku=KAJ-STAT-600&quantity=4',
    );
    expect(shopReturnPath('/compare?items=a~A-100,b~B-200')).toBe('/compare?items=a~A-100,b~B-200');
    for (const bad of [
      'https://evil.example',
      '//evil.example',
      '/account/projects',
      '/products/../x',
      '/products/a?x=<script>',
      7,
      null,
    ]) {
      expect(shopReturnPath(bad)).toBe('/products');
    }
    expect(withQuery('/products/a?sku=A-1#buy', 'board', 'saved', 'save')).toBe(
      '/products/a?sku=A-1&board=saved#save',
    );
    expect(withQuery('/boards', 'board', 'removed')).toBe('/boards?board=removed');
    expect(productPath('a', { sku: 'A-1', quantity: 3 })).toBe('/products/a?sku=A-1&quantity=3');
    expect(productPath('a', { quantity: 1 })).toBe('/products/a');
  });

  it('lists the shop, its categories and products', () => {
    const entries = sitemapEntries('https://brand.example', {
      pages: {},
      cities: [],
      localities: [],
      services: [],
      categories: [{ slug: 'tiles' }],
      products: [{ slug: 'statuario-600' }],
    });
    const urls = entries.map((e) => e.url);
    expect(urls).toEqual(
      expect.arrayContaining([
        'https://brand.example/products',
        'https://brand.example/categories/tiles',
        'https://brand.example/products/statuario-600',
      ]),
    );
  });
});
