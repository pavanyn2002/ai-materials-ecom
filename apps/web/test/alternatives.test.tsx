// In-stock alternatives (docs/design/alternatives.md §1, §3, Q2, A4): Commerce's read, briefly
// cached; when the product page asks for them; which cart lines offer them; the cards' price with
// GST per unit, delivery and link at the same quantity; and the sections as they render, with a
// swap form per alternative that works without scripts.
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

vi.mock('../src/app/actions/cart', () => ({ swapCartLine: async () => undefined }));

const {
  ALTERNATIVES_TTL_SECONDS,
  alternativeCards,
  alternativeImage,
  alternativesFor,
  LATE_DAYS,
  lineUnavailable,
  swapLines,
  swapsOfLine,
  wantsAlternatives,
} = await import('../src/lib/storefront/alternatives');
const { Alternatives, SwapChoices } = await import('../src/components/storefront/alternatives');
const { chosenVariant } = await import('../src/lib/storefront/catalogue');
const { productPath } = await import('../src/lib/storefront/paths');

const VAR = (n: number) => `var_01M4T00000000000000000VAR${n}`;
const PLACE = { city: 'Bengaluru', pincode: '560038' };

const offer = (over: Record<string, unknown> = {}) => ({
  offerId: 'cpi_01M4T00000000000000000FFR1',
  sellerOrgId: 'org_01M4T00000000000000000SELL',
  pricePaise: '100000',
  mrpPaise: null,
  unit: 'BOX',
  gstRateBps: 1800,
  minQuantity: 1,
  maxQuantity: null,
  deliveryDays: 2,
  freightPaise: '20000',
  landedPricePaise: '105000',
  // Commerce's figures with GST, for one box.
  unitWithGstPaise: '118000',
  lineGstPaise: '18000',
  lineTotalPaise: '118000',
  ...over,
});
const UNTAXED = {
  gstRateBps: null,
  unitWithGstPaise: null,
  lineGstPaise: null,
  lineTotalPaise: null,
};

const alternative = (n: number, over: Record<string, unknown> = {}) => ({
  variantId: VAR(n),
  productId: `prd_01M4T00000000000000000PRD${n}`,
  slug: `matt-tile-${n}`,
  title: `Matt tile ${n}`,
  brand: 'Kajaria',
  image: {
    url: `https://cdn.test/${n}.jpg`,
    variants: {
      thumb: `https://cdn.test/${n}-320.webp`,
      medium: `https://cdn.test/${n}-1280.webp`,
    },
  },
  offer: offer(),
  ...over,
});

const answering = (status: number, body: unknown) =>
  vi.fn(async () => new Response(JSON.stringify(body), { status }));

describe('reading the alternatives', () => {
  it('asks Commerce at the place and quantity, cached briefly, for the visitor', async () => {
    const fetchImpl = answering(200, { variantId: VAR(1), alternatives: [alternative(2)] });
    const found = await alternativesFor(
      'http://core.test',
      VAR(1),
      PLACE,
      12,
      fetchImpl,
      '1.2.3.4',
    );
    expect(found.map((a) => a.slug)).toEqual(['matt-tile-2']);
    expect(fetchImpl).toHaveBeenCalledWith(
      `http://core.test/v1/commerce/variants/${VAR(1)}/alternatives?city=Bengaluru&pincode=560038&quantity=12`,
      {
        next: { revalidate: ALTERNATIVES_TTL_SECONDS },
        headers: { 'x-forwarded-for': '1.2.3.4' },
      },
    );
  });

  it('leaves the PIN code and the forwarded address out when there are none', async () => {
    const fetchImpl = answering(200, { variantId: VAR(1), alternatives: [] });
    await alternativesFor(
      'http://core.test',
      VAR(1),
      { city: 'Mysuru', pincode: null },
      1,
      fetchImpl,
    );
    expect(fetchImpl).toHaveBeenCalledWith(
      `http://core.test/v1/commerce/variants/${VAR(1)}/alternatives?city=Mysuru&quantity=1`,
      { next: { revalidate: ALTERNATIVES_TTL_SECONDS } },
    );
  });

  it('answers none when the id is not a variant’s, Commerce refuses, fails or answers oddly', async () => {
    const never = vi.fn();
    expect(await alternativesFor('http://core.test', 'var_bad', PLACE, 1, never)).toEqual([]);
    expect(never).not.toHaveBeenCalled();
    expect(await alternativesFor('http://core.test', VAR(1), PLACE, 1, answering(429, {}))).toEqual(
      [],
    );
    expect(
      await alternativesFor('http://core.test', VAR(1), PLACE, 1, answering(200, { odd: true })),
    ).toEqual([]);
    const down = vi.fn(async () => {
      throw new Error('ECONNREFUSED');
    });
    expect(await alternativesFor('http://core.test', VAR(1), PLACE, 1, down)).toEqual([]);
  });
});

describe('when the product page shows them', () => {
  const winner = (deliveryDays: number, gstRateBps: number | null = 1800) => ({
    deliveryDays,
    gstRateBps,
  });

  it('shows them when nobody sells it there in that quantity, or the winner has no price', () => {
    expect(wantsAlternatives([])).toBe(true);
    expect(wantsAlternatives([winner(2, null)])).toBe(true);
  });

  it(`shows them when the winner arrives in more than ${LATE_DAYS} days (Q2)`, () => {
    expect(wantsAlternatives([winner(LATE_DAYS + 1)])).toBe(true);
    expect(wantsAlternatives([winner(LATE_DAYS)])).toBe(false);
    expect(wantsAlternatives([winner(1), winner(9)])).toBe(false);
  });

  it('does not ask when the buy box itself could not answer', () => {
    expect(wantsAlternatives(null)).toBe(false);
  });
});

describe('which cart lines offer them', () => {
  it('offers them for a line that cannot be bought here now', () => {
    for (const problem of [
      'offer_withdrawn',
      'location_closed',
      'seller_ineligible',
      'variant_unavailable',
      'out_of_stock',
      'not_serviceable',
    ] as const) {
      expect(lineUnavailable([problem]), problem).toBe(true);
    }
  });

  it('not for a line the customer fixes themselves, or one without problems', () => {
    expect(lineUnavailable([])).toBe(false);
    expect(lineUnavailable(['below_minimum', 'above_maximum'])).toBe(false);
    expect(lineUnavailable(['below_minimum', 'out_of_stock'])).toBe(true);
  });

  it('never for a sample line, even beside a goods line of the same variant (samples.md)', () => {
    const goods = { variantId: VAR(1), sample: false, problems: ['out_of_stock'] as const };
    const boxed = { variantId: VAR(1), sample: true, problems: ['variant_unavailable'] as const };
    const fine = { variantId: VAR(2), sample: false, problems: [] as const };
    expect(swapLines([goods, boxed, fine])).toEqual([goods]);
    const swaps = new Map([[VAR(1), ['a card']]]);
    expect(swapsOfLine(goods, swaps)).toEqual(['a card']);
    expect(swapsOfLine(boxed, swaps)).toBeUndefined();
    expect(swapsOfLine({ variantId: VAR(1) }, swaps)).toEqual(['a card']);
  });
});

describe('the cards', () => {
  it('say the price with GST per unit, the price delivered to the PIN code and when it arrives', () => {
    const [card] = alternativeCards([alternative(2)], 12, '560038', 'en');
    expect(card).toEqual({
      variantId: VAR(2),
      offerId: 'cpi_01M4T00000000000000000FFR1',
      slug: 'matt-tile-2',
      href: `/products/matt-tile-2?variant=${VAR(2)}&quantity=12`,
      title: 'Matt tile 2',
      brand: 'Kajaria',
      image: {
        id: VAR(2),
        url: 'https://cdn.test/2.jpg',
        thumb: 'https://cdn.test/2-320.webp',
        medium: 'https://cdn.test/2-1280.webp',
      },
      price: '₹1,180 a box',
      delivered: '₹1,230 per box delivered to 560038',
      delivery: 'Delivered in about 2 days',
    });
  });

  it('link at quantity one without it, and leave the delivered price out without a PIN code', () => {
    const [card] = alternativeCards([alternative(2)], 1, null, 'en');
    expect(card?.href).toBe(`/products/matt-tile-2?variant=${VAR(2)}`);
    expect(card?.delivered).toBeNull();
  });

  it('keep Commerce’s order and leave out one without a GST rate (no price, SF1)', () => {
    const cards = alternativeCards(
      [
        alternative(3, { offer: offer({ deliveryDays: 0 }) }),
        alternative(4, { offer: offer(UNTAXED) }),
        alternative(2),
      ],
      1,
      null,
      'en',
    );
    expect(cards.map((c) => [c.slug, c.delivery])).toEqual([
      ['matt-tile-3', 'Delivered the same day'],
      ['matt-tile-2', 'Delivered in about 2 days'],
    ]);
  });

  it('show a product without a photo as such, and one with only resized files by those', () => {
    expect(alternativeImage({ variantId: VAR(2), image: null })).toBeNull();
    expect(alternativeImage({ variantId: VAR(2), image: { url: null, variants: {} } })).toBeNull();
    expect(
      alternativeImage({
        variantId: VAR(2),
        image: { url: null, variants: { thumb: 'https://cdn.test/t.webp' } },
      }),
    ).toEqual({
      id: VAR(2),
      url: 'https://cdn.test/t.webp',
      thumb: 'https://cdn.test/t.webp',
      medium: null,
    });
  });
});

describe('the alternative’s own page', () => {
  const product = {
    variants: [
      { id: VAR(1), sku: 'TILE-600' },
      { id: VAR(2), sku: 'TILE-800' },
    ],
  } as unknown as Parameters<typeof chosenVariant>[0];

  it('opens at the variant named by id when no SKU is asked for', () => {
    expect(chosenVariant(product, undefined, VAR(2))?.sku).toBe('TILE-800');
    expect(chosenVariant(product, 'TILE-600', VAR(2))?.sku).toBe('TILE-600');
    expect(chosenVariant(product, undefined, VAR(9))?.sku).toBe('TILE-600');
    expect(chosenVariant(product, undefined)?.sku).toBe('TILE-600');
  });

  it('is linked by SKU when it is known, else by variant id', () => {
    expect(productPath('tile', { sku: 'TILE-800', variant: VAR(2), quantity: 3 })).toBe(
      '/products/tile?sku=TILE-800&quantity=3',
    );
    expect(productPath('tile', { variant: VAR(2) })).toBe(`/products/tile?variant=${VAR(2)}`);
  });
});

describe('the sections', () => {
  const cards = alternativeCards([alternative(2), alternative(3)], 12, '560038', 'en');

  it('render nothing when there are none', () => {
    expect(renderToStaticMarkup(<Alternatives cards={[]} where="Bengaluru" />)).toBe('');
    expect(
      renderToStaticMarkup(
        <SwapChoices line={{ variantId: VAR(1), title: 'Glossy tile', quantity: 12 }} cards={[]} />,
      ),
    ).toBe('');
  });

  it('show the product page’s cards, each linking to its product at the same quantity', () => {
    const html = renderToStaticMarkup(<Alternatives cards={cards} where="560038, Bengaluru" />);
    expect(html).toContain('In-stock alternatives');
    expect(html).toContain('offered now for delivery to 560038, Bengaluru');
    expect(html).toContain(`href="/products/matt-tile-2?variant=${VAR(2)}&amp;quantity=12"`);
    expect(html).toMatch(/₹1,180 a box <span data-slot="alt-tax"[^>]*>incl. GST<\/span>/);
    expect(html).toContain('₹1,230 per box delivered to 560038');
    expect(html).toContain('Delivered in about 2 days');
    expect(html.match(/data-slot="alternative"/g)).toHaveLength(2);
  });

  it('give each cart alternative a swap form at the line’s quantity with its offer', () => {
    const html = renderToStaticMarkup(
      <SwapChoices
        line={{ variantId: VAR(1), title: 'Glossy tile', quantity: 12 }}
        cards={cards}
      />,
    );
    expect(html.match(/<form/g)).toHaveLength(2);
    expect(html).toContain(`name="fromVariantId" value="${VAR(1)}"`);
    expect(html).toContain(`name="variantId" value="${VAR(2)}"`);
    expect(html).toContain('name="productSlug" value="matt-tile-2"');
    expect(html).toContain('name="offerId" value="cpi_01M4T00000000000000000FFR1"');
    expect(html).toContain('name="quantity" value="12"');
    expect(html).toContain('aria-label="Swap Glossy tile for Matt tile 2"');
  });
});
