// The shop's components as they render (docs/design/storefront.md §4): the buy box in each state
// (SF1, SF2), the filters and pages (SF8), cards and images (SF10), the product's parts (SF3), the
// calculator (SF4), saving to a board and the compare button before scripts run.
import { brand as shippedBrand } from '@brand/config';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { renderAsync } from './render-async';

vi.mock('../src/app/actions/storefront', () => ({
  setPlace: async () => undefined,
  saveToBoard: async () => undefined,
  removeFromGuestBoard: async () => undefined,
  moveGuestBoard: async () => undefined,
}));

const { BuyBox } = await import('../src/components/storefront/buy-box');
const { Filters, Pager, ResultHead, SearchBox } =
  await import('../src/components/storefront/browse');
const { CardGrid, ProductImage } = await import('../src/components/storefront/product-card');
const { Declarations, Gallery, SpecList, VariantPicker } =
  await import('../src/components/storefront/product-parts');
const { Calculator } = await import('../src/components/storefront/calculator');
const { SaveToBoard } = await import('../src/components/storefront/save-to-board');
const { CompareButton } = await import('../src/components/storefront/compare-button');
const { CompareSync, PrintButton } = await import('../src/components/storefront/client-bits');
const { ShopFrame } = await import('../src/components/storefront/shop-frame');
const { offerViews } = await import('../src/lib/storefront/buy-box');
const { calculatorState } = await import('../src/lib/storefront/calculators');
const { searchRequest } = await import('../src/lib/storefront/search');

const SELLER = 'org_01M4T00000000000000000SELL';
const box = {
  variantId: 'var_01M4T00000000000000000VAR1',
  city: 'Bengaluru',
  quantity: 4,
  winner: {
    offerId: 'cpi_1',
    sellerOrgId: SELLER,
    pricePaise: '100000',
    mrpPaise: '150000',
    unit: 'BOX',
    gstRateBps: 1800,
    minQuantity: 2,
    maxQuantity: null,
    deliveryDays: 3,
    unitWithGstPaise: '118000',
    lineGstPaise: '72000',
    lineTotalPaise: '472000',
    // CP6: the MRP as the basis, so it is struck as before TC-01.
    referenceBasis: 'mrp' as const,
    referenceWindowDays: 30,
    referenceWithGstPaise: null,
  },
  others: [
    {
      offerId: 'cpi_2',
      sellerOrgId: SELLER,
      pricePaise: '110000',
      mrpPaise: null,
      unit: 'BOX',
      gstRateBps: 1800,
      minQuantity: 1,
      maxQuantity: null,
      deliveryDays: 2,
      unitWithGstPaise: '129800',
      lineGstPaise: '79200',
      lineTotalPaise: '519200',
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
const buyBoxProps = {
  path: '/products/statuario-600?sku=KAJ-STAT-600&quantity=4',
  sku: 'KAJ-STAT-600',
  place: { city: 'Bengaluru', pincode: '560038' },
  cities: ['Bengaluru', 'Mysuru'],
  quantity: 4,
  views: offerViews(box),
  promise: 'Arrives at 560038 by 22 Oct 2026.',
  placeError: null,
};

describe('the buy box (SF1, SF2)', () => {
  it('leads with the price with GST, struck MRP, the line, the promise and who sells it', () => {
    const html = renderToStaticMarkup(<BuyBox brand={shippedBrand} {...buyBoxProps} />);
    expect(html).toContain('₹1,180 a box');
    expect(html).toContain('Inclusive of all taxes (18% GST)');
    expect(html).toContain('MRP <s>₹1,500</s>');
    expect(html).toContain('₹320 below MRP');
    expect(html).toContain('4 boxes: <strong>₹4,720</strong>, of which GST ₹720');
    expect(html).toContain('Sold at least 2 boxes an order');
    expect(html).toContain('Delivered in about 3 days');
    expect(html).toContain('Arrives at 560038 by 22 Oct 2026.');
    expect(html).toContain('Asha Tiles Pvt Ltd');
    expect(html).toContain('GSTIN 29ABCDE1234F1Z5');
    expect(html).toContain('4.5 of 5 from 12 reviews');
    expect(html).toContain('One more seller');
    expect(html).toContain('href="/policies/ranking"');
    expect(html).toContain('Buying online opens soon');
    // The place form goes back to this page; the city picker shows with more than one city.
    expect(html).toContain(
      'name="returnTo" value="/products/statuario-600?sku=KAJ-STAT-600&amp;quantity=4"',
    );
    expect(html).toContain('<option value="Mysuru">Mysuru</option>');
    expect(html).toContain('name="quantity"');
  });

  it('strikes the lowest earlier price and shows the MRP plainly under CP6', () => {
    const views = offerViews({
      ...box,
      winner: {
        ...box.winner,
        referenceBasis: 'lowest_in_window' as const,
        referenceWithGstPaise: '129800',
      },
    });
    const html = renderToStaticMarkup(
      <BuyBox brand={shippedBrand} {...buyBoxProps} views={views} />,
    );
    expect(html).toContain('Lowest earlier price in the last 30 days: <s>₹1,298</s>');
    expect(html).toContain('₹118 below it');
    expect(html).toContain('MRP ₹1,500, inclusive of all taxes');
    expect(html).not.toContain('<s>₹1,500</s>');
    expect(html).not.toContain('below MRP');
  });

  it('with the basis none, shows the MRP plainly and strikes nothing', () => {
    const views = offerViews({
      ...box,
      winner: { ...box.winner, referenceBasis: 'none' as const },
    });
    const html = renderToStaticMarkup(
      <BuyBox brand={shippedBrand} {...buyBoxProps} views={views} />,
    );
    expect(html).toContain('MRP ₹1,500, inclusive of all taxes');
    expect(html).not.toContain('<s>');
    expect(html).not.toContain('Lowest earlier price');
  });

  it('says when prices are unavailable, nothing serves the place, or there is no GST rate', () => {
    const down = renderToStaticMarkup(
      <BuyBox brand={shippedBrand} {...buyBoxProps} views={null} />,
    );
    expect(down).toContain('Prices are unavailable for a moment');
    const none = renderToStaticMarkup(
      <BuyBox brand={shippedBrand} {...buyBoxProps} views={[]} cities={['Bengaluru']} />,
    );
    expect(none).toContain('Not sold for delivery to 560038, Bengaluru in that quantity yet.');
    expect(none).toContain('name="city" value="Bengaluru"');
    const untaxed = offerViews({
      ...box,
      winner: {
        ...box.winner,
        gstRateBps: null,
        unitWithGstPaise: null,
        lineGstPaise: null,
        lineTotalPaise: null,
      },
      others: [],
    });
    const html = renderToStaticMarkup(
      <BuyBox
        brand={shippedBrand}
        {...buyBoxProps}
        views={untaxed}
        placeError="Give a 6-digit PIN code, or leave it empty."
      />,
    );
    expect(html).toContain('This cannot be bought online yet');
    expect(html).toContain('role="alert"');
    expect(html).toContain('aria-describedby="place-error"');
    const slot = renderToStaticMarkup(
      <BuyBox brand={shippedBrand} {...buyBoxProps} buy={<button>Add to cart</button>} />,
    );
    expect(slot).toContain('Add to cart');
    expect(slot).not.toContain('Buying online opens soon');
  });
});

const result = {
  total: 30,
  page: 1,
  size: 24,
  hits: [],
  facets: [
    {
      key: 'finish',
      label: 'Finish',
      type: 'enum' as const,
      values: [
        { value: 'matt', count: 12, selected: true },
        { value: 'glossy', count: 3, selected: false },
      ],
    },
    { key: 'colour', label: 'Colour', type: 'text' as const, values: [] },
  ],
  brands: [{ value: 'Kajaria', count: 9, selected: false }],
  ignored: [],
};

describe('finding things (SF8)', () => {
  it('filters with a plain form, chips that remove themselves, and pages', () => {
    const request = searchRequest({ q: 'grey', 'f.finish': 'matt' }, 'floor-tiles');
    const filters = renderToStaticMarkup(
      <Filters path="/categories/floor-tiles" request={request} result={result} />,
    );
    expect(filters).toContain('action="/categories/floor-tiles" method="get"');
    expect(filters).toContain('name="q" value="grey"');
    expect(filters).toContain('name="f.finish" checked="" value="matt"');
    expect(filters).toContain('(1 on)');
    expect(filters).not.toContain('Colour');
    expect(filters).toContain('name="brand" value="Kajaria"');
    expect(
      renderToStaticMarkup(
        <Filters path="/x" request={request} result={{ ...result, facets: [], brands: [] }} />,
      ),
    ).toBe('');

    const head = renderToStaticMarkup(
      <ResultHead path="/categories/floor-tiles" request={request} result={result} />,
    );
    expect(head).toContain('1–24 of 30 · best match first');
    expect(head).toContain('Finish: Matt');
    expect(head).toContain('href="/categories/floor-tiles?q=grey"');
    expect(head).toContain('Clear all');
    const none = renderToStaticMarkup(
      <ResultHead
        path="/search"
        request={searchRequest({})}
        result={{ ...result, total: 0, facets: [], brands: [] }}
      />,
    );
    expect(none).toContain('Nothing matches yet.');

    const pager = renderToStaticMarkup(
      <Pager path="/search" request={searchRequest({ q: 'ply' })} result={result} />,
    );
    expect(pager).toContain('Page 1 of 2');
    expect(pager).toContain('href="/search?q=ply&amp;page=2"');
    expect(
      renderToStaticMarkup(
        <Pager path="/search" request={searchRequest({})} result={{ ...result, total: 3 }} />,
      ),
    ).toBe('');

    const box = renderToStaticMarkup(<SearchBox value="ply" />);
    expect(box).toContain('role="search"');
    expect(box).toContain('value="ply"');
    expect(box).toMatch(/<label[^>]*for="q-\/search"[^>]*>Search materials<\/label>/);
  });

  it('leads cards with a sized 4:5 image, the first row eager', () => {
    const image = {
      id: 'med_1',
      url: 'https://cdn/x.jpg',
      thumb: 'https://cdn/x.t.webp',
      medium: 'https://cdn/x.m.webp',
    };
    const grid = renderToStaticMarkup(
      <CardGrid
        label="Tiles"
        locale="en"
        cards={[
          { href: '/products/a', title: 'A', brand: 'Kajaria', category: 'Tiles', image },
          { href: '/products/b', title: 'B', brand: '', image: null },
          { href: '/products/c', title: 'C', brand: 'X', image },
        ]}
      />,
    );
    expect(grid).toContain('srcSet="https://cdn/x.t.webp 320w, https://cdn/x.m.webp 1280w"');
    expect(grid).toContain('width="640" height="800"');
    expect(grid.match(/loading="eager"/g)).toHaveLength(1);
    expect(grid).toContain('loading="lazy"');
    expect(grid).toContain('No photo yet');
    const hero = renderToStaticMarkup(
      <ProductImage image={image} alt="Statuario" sizes="100vw" priority locale="en" />,
    );
    expect(hero).toContain('fetchPriority="high"');
    expect(hero).toContain('alt="Statuario"');
    const plain = renderToStaticMarkup(
      <ProductImage
        image={{ ...image, thumb: null, medium: null }}
        alt=""
        sizes="1px"
        locale="en"
      />,
    );
    expect(plain).toContain('src="https://cdn/x.jpg"');
    expect(plain).not.toContain('srcSet');
  });
});

const product = {
  id: 'prd_1',
  slug: 'statuario-600',
  title: 'Statuario',
  brand: 'Kajaria',
  description: '',
  path: [{ slug: 'floor-tiles', name: 'Floor tiles' }],
  attributes: {},
  attributeDefs: [
    { key: 'finish', label: 'Finish', type: 'enum' as const, level: 'variant' as const },
  ],
  images: [
    {
      id: 'med_1',
      url: 'https://cdn/1.jpg',
      thumb: 'https://cdn/1.t.webp',
      medium: 'https://cdn/1.m.webp',
    },
    { id: 'med_2', url: 'https://cdn/2.jpg', thumb: null, medium: null },
  ],
  variants: [
    {
      id: 'var_1',
      sku: 'STAT-M',
      attributes: { finish: 'matt' },
      gtin: null,
      mrpPaise: null,
      netQuantity: null,
      netQuantityUnit: null,
    },
    {
      id: 'var_2',
      sku: 'STAT-G',
      attributes: { finish: 'glossy' },
      gtin: null,
      mrpPaise: null,
      netQuantity: null,
      netQuantityUnit: null,
    },
  ],
  declarations: null,
  bis: {
    scheme: 'licence' as const,
    standard: 'IS 303',
    number: 'CM/L-1234567',
    validUntil: '2030-03-31',
  },
};

describe('the product’s parts (SF3)', () => {
  it('shows the gallery with the first photo first, the variants as links, specs and declarations', () => {
    const gallery = renderToStaticMarkup(<Gallery images={product.images} title="Statuario" />);
    // One high-priority image (React also preloads it); the rest wait their turn.
    expect(gallery.match(/<img[^>]*fetchPriority="high"/g)).toHaveLength(1);
    expect(gallery).toContain('alt="Statuario, photo 2 of 2"');
    expect(gallery).toContain('href="#photo-2"');
    expect(renderToStaticMarkup(<Gallery images={[]} title="X" />)).toContain('No photo yet');

    const picker = renderToStaticMarkup(
      <VariantPicker product={product} chosen={product.variants[1]!} />,
    );
    expect(picker).toContain('href="/products/statuario-600?sku=STAT-M"');
    expect(picker).toContain('aria-current="true"');
    expect(picker).toContain('Glossy');
    expect(
      renderToStaticMarkup(
        <VariantPicker
          product={{ ...product, variants: [product.variants[0]!] }}
          chosen={product.variants[0]!}
        />,
      ),
    ).toBe('');

    expect(
      renderToStaticMarkup(<SpecList rows={[{ label: 'Finish', value: 'Matt' }]} label="Specs" />),
    ).toMatch(/<dt[^>]*>Finish<\/dt><dd[^>]*>Matt<\/dd>/);
    expect(renderToStaticMarkup(<SpecList rows={[]} label="Specs" />)).toBe('');
    const declarations = renderToStaticMarkup(
      <Declarations product={product} rows={[{ label: 'Generic name', value: 'Plywood' }]} />,
    );
    expect(declarations).toContain('Generic name');
    expect(declarations).toContain('IS 303, ISI licence CM/L-1234567, valid until 31 Mar 2030');
    expect(renderToStaticMarkup(<Declarations product={{ bis: null }} rows={[]} />)).toBe('');
  });
});

describe('the calculator (SF4)', () => {
  const tile = {
    ...product,
    attributeDefs: [
      {
        key: 'coverage_per_box',
        label: 'Coverage per box',
        type: 'number' as const,
        unit: 'sqft',
        level: 'variant' as const,
      },
    ],
  };
  const v = { ...product.variants[0]!, attributes: { coverage_per_box: 15.5 } };
  const props = {
    kind: 'tiles' as const,
    title: 'Statuario',
    slug: 'statuario-600',
    sku: 'STAT-M',
    offerUnit: 'BOX',
  };

  it('asks, answers with a count and a link to price it, or explains a mistake', () => {
    const ask = renderToStaticMarkup(<Calculator {...props} inputs={{}} state={{ kind: 'ask' }} />);
    expect(ask).toContain('action="/products/statuario-600#calculate" method="get"');
    expect(ask).toContain('10 if empty, 15 for diagonal or herringbone');
    const inputs = { area: '120', unit: 'sqft' };
    const answered = renderToStaticMarkup(
      <Calculator
        {...props}
        inputs={inputs}
        state={calculatorState('tiles', tile, v, inputs, 'en')}
      />,
    );
    expect(answered).toMatch(/data-slot="calc-count"[^>]*>9 boxes<\/p>/);
    expect(answered).toContain('href="/products/statuario-600?sku=STAT-M&amp;quantity=9#buy"');
    const measured = renderToStaticMarkup(
      <Calculator
        {...props}
        offerUnit="SQF"
        inputs={inputs}
        state={calculatorState('tiles', tile, v, inputs, 'en')}
      />,
    );
    expect(measured).not.toContain('quantity=9');
    const wrong = renderToStaticMarkup(
      <Calculator {...props} inputs={{ area: 'x' }} state={{ kind: 'error', error: 'area' }} />,
    );
    expect(wrong).toContain('role="alert"');
    const paint = renderToStaticMarkup(
      <Calculator {...props} kind="paint" inputs={{}} state={{ kind: 'ask' }} />,
    );
    expect(paint).toContain('name="coats"');
    const grout = renderToStaticMarkup(
      <Calculator {...props} kind="grout" inputs={{}} state={{ kind: 'ask' }} />,
    );
    expect(grout).toContain('name="thickness"');
    expect(grout).toContain('name="joint"');
  });

  it('refuses, naming the missing fact', () => {
    const html = renderToStaticMarkup(
      <Calculator
        {...props}
        inputs={{}}
        state={{ kind: 'missing', missing: ['Coverage per box'] }}
      />,
    );
    expect(html).toContain('the catalogue does not give its coverage per box');
    expect(html).not.toContain('<form');
  });
});

describe('saving and comparing', () => {
  const save = {
    productId: 'prd_1',
    productSlug: 'statuario-600',
    sku: 'STAT-M',
    returnTo: '/products/statuario-600',
  };
  it('saves a guest’s choice on this device and a customer’s to a chosen or new board', () => {
    const guest = renderToStaticMarkup(
      <SaveToBoard {...save} boards={null} notice="saved_guest" />,
    );
    expect(guest).toContain('name="boardId" value="guest"');
    expect(guest).toContain('Saved on this device. Sign in to keep it with your account.');
    expect(guest).toContain('href="/boards"');
    const first = renderToStaticMarkup(<SaveToBoard {...save} boards={[]} notice={undefined} />);
    expect(first).toContain('name="boardId" value="new"');
    const customer = renderToStaticMarkup(
      <SaveToBoard
        {...save}
        boards={[{ id: 'brd_1', name: 'Kitchen', itemCount: 3 }]}
        notice="<b>forged</b>"
      />,
    );
    expect(customer).toContain('Kitchen (3)');
    expect(customer).toContain('<option value="new">A new board…</option>');
    // W5: a code we did not write says nothing.
    expect(customer).not.toContain('forged');
  });

  it('compares from a plain link before scripts run', () => {
    const html = renderToStaticMarkup(
      <CompareButton item={{ slug: 'statuario-600', sku: 'STAT-M' }} category="floor-tiles" />,
    );
    expect(html).toContain('href="/compare?items=statuario-600~STAT-M"');
    expect(html).toContain('Add to compare');
    expect(renderToStaticMarkup(<CompareSync category="floor-tiles" items={[]} />)).toBe('');
    expect(renderToStaticMarkup(<PrintButton />)).toContain('Print or save as PDF');
  });

  it('frames shop pages with the trail and its structured data', async () => {
    const html = await renderAsync(
      <ShopFrame
        siteUrl="https://brand.example"
        crumbs={[
          { name: 'Materials', path: '/products' },
          { name: 'Tiles', path: '/categories/tiles' },
        ]}
        structuredData={[{ '@type': 'Product' }]}
      >
        <p>Inside</p>
      </ShopFrame>,
    );
    expect(html).toContain('aria-label="Breadcrumb"');
    expect(html).toMatch(/<span aria-current="page"[^>]*>Tiles<\/span>/);
    expect(html).toContain('"@type":"BreadcrumbList"');
    expect(html).toContain('{"@type":"Product"}');
    const front = await renderAsync(
      <ShopFrame
        siteUrl="https://brand.example"
        crumbs={[{ name: 'Materials', path: '/products' }]}
      >
        <p>Front</p>
      </ShopFrame>,
    );
    expect(front).not.toContain('aria-label="Breadcrumb"');
  });
});
