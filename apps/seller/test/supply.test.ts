// Supply-chain forms in Seller Hub (supply-chain.md §4): states, percentages, product pages and
// tiers read into the API's bodies, and the words for them.
import { describe, expect, it } from 'vitest';
import { ERRORS, NOTICES } from '../src/lib/messages';
import {
  bpsFrom,
  listLines,
  percent,
  productLinesFrom,
  slugFrom,
  stateName,
  statesFrom,
  tierFrom,
  tierName,
  tiersFor,
  type B2bListView,
  type ServedDealerView,
} from '../src/lib/supply';

describe('statesFrom', () => {
  it('reads letters and GST codes, sorted, each once', () => {
    expect(statesFrom('KA, tn 29')).toEqual({ ok: true, codes: ['29', '33'] });
    expect(statesFrom('36;37')).toEqual({ ok: true, codes: ['36', '37'] });
    // A code the shipped list does not know yet is core-api's to check against the list in force.
    expect(statesFrom('39 KA')).toEqual({ ok: true, codes: ['29', '39'] });
  });

  it('refuses unknown states and nothing at all', () => {
    expect(statesFrom('KA, XX')).toEqual({ ok: false, error: 'states_invalid' });
    expect(statesFrom('25')).toEqual({ ok: false, error: 'states_invalid' });
    // A place of supply outside India is not a state a brand authorises.
    expect(statesFrom('96')).toEqual({ ok: false, error: 'states_invalid' });
    expect(statesFrom('  ')).toEqual({ ok: false, error: 'states_invalid' });
  });

  it('names a state as people say it', () => {
    expect(stateName('29')).toBe('KA (29)');
    expect(stateName('99')).toBe('99');
  });
});

describe('percentages', () => {
  it.each([
    ['12.5', 1250],
    ['20%', 2000],
    ['0', 0],
    ['100', 10_000],
  ])('reads %s as %i basis points', (typed, bps) => {
    expect(bpsFrom(typed)).toBe(bps);
  });

  it('leaves blank as none and refuses the rest', () => {
    expect(bpsFrom('')).toBeNull();
    expect(bpsFrom('101')).toBeUndefined();
    expect(bpsFrom('-5')).toBeUndefined();
    expect(bpsFrom('1.234')).toBeUndefined();
    expect(percent(1250)).toBe('12.5%');
  });
});

describe('product pages', () => {
  it('reads a page address or a slug', () => {
    expect(slugFrom('https://shop.example/products/grey-floor-tile?quantity=4')).toBe(
      'grey-floor-tile',
    );
    expect(slugFrom('/products/grey-floor-tile')).toBe('grey-floor-tile');
    expect(slugFrom('grey-floor-tile')).toBe('grey-floor-tile');
    expect(slugFrom('Not a page')).toBeNull();
  });

  it('reads a price list’s lines with their percentages, naming bad lines', () => {
    expect(productLinesFrom('grey-floor-tile, 20\n\ntile-adhesive-20kg, 7.5', true)).toEqual({
      ok: true,
      lines: [
        { slug: 'grey-floor-tile', bps: 2000 },
        { slug: 'tile-adhesive-20kg', bps: 750 },
      ],
    });
    expect(productLinesFrom('grey-floor-tile\nbad page, 5', true)).toEqual({
      ok: false,
      error: 'products_invalid',
      lines: [1, 2],
    });
    // Restricted lines take pages only; a product named twice is kept once.
    expect(productLinesFrom('grey-floor-tile\n/products/grey-floor-tile', false)).toEqual({
      ok: true,
      lines: [{ slug: 'grey-floor-tile', bps: null }],
    });
  });
});

describe('tiers', () => {
  it('reads and names a tier', () => {
    expect(tierFrom(' Gold Plus ')).toBe('gold_plus');
    expect(tierFrom('1st')).toBeNull();
    expect(tierName('gold_plus')).toBe('Gold plus');
  });

  it('lists the tiers to price: the dealers’ and the lists kept, each once', () => {
    const dealer = (brandId: string, tier: string | null) =>
      ({ brandId, tier }) as unknown as ServedDealerView;
    const list = (brandId: string, tier: string) =>
      ({ brandId, tier, brandDiscountBps: 1000, products: [] }) as unknown as B2bListView;
    expect(
      tiersFor(
        'brn_A',
        [dealer('brn_A', 'gold'), dealer('brn_A', null), dealer('brn_B', 'silver')],
        [list('brn_A', 'gold'), list('brn_A', 'bronze')],
      ),
    ).toEqual(['bronze', 'gold']);
  });

  it('writes a saved list back into the form', () => {
    const list = {
      brandId: 'brn_A',
      tier: 'gold',
      brandDiscountBps: 1000,
      products: [
        { productId: 'prd_T', discountBps: 2000, slug: 'grey-floor-tile', title: 'Tile' },
        { productId: 'prd_X', discountBps: 500, slug: null, title: null },
      ],
      effectiveFrom: '2026-10-25T00:00:00.000Z',
    } as B2bListView;
    expect(listLines(list)).toBe('grey-floor-tile, 20');
    expect(listLines(undefined)).toBe('');
  });
});

describe('messages', () => {
  it('words every refusal and notice of the supply chain', () => {
    for (const code of [
      'BRAND_TAKEN',
      'BRAND_NOT_VERIFIED',
      'PRODUCT_NOT_OF_BRAND',
      'PARTNER_NOT_FOUND',
      'ALREADY_AUTHORISED',
      'NOT_A_DISTRIBUTOR',
      'B2B_DISCOUNT_TOO_HIGH',
      'states_invalid',
      'products_invalid',
      'product_unknown',
      'tier_invalid',
      'percent_invalid',
    ]) {
      expect(ERRORS[code], code).toBeTruthy();
    }
    expect(NOTICES.b2b_list_saved).toBeTruthy();
  });
});
