// Supply-chain roles on the storefront (supply-chain.md S8, S9): the authorised badge on the
// product page's offers, and the dealer's upstream catalogue's choices, prices and order form.
import { describe, expect, it } from 'vitest';
import {
  chosenOrg,
  dealerOrgs,
  dealerPriceText,
  tierText,
  upstreamLineFrom,
} from '../src/lib/account/supply';
import { authorisedText, offerViews, type BuyBox } from '../src/lib/storefront/buy-box';
import { cartNotice } from '../src/lib/storefront/cart';

const ORG_A = 'org_01M4T0000000000000000000AA';
const ORG_B = 'org_01M4T0000000000000000000BB';
const orgs = [
  { id: 'org_01M4T0000000000000000000HH', kind: 'household', displayName: 'Home', role: 'owner' },
  { id: ORG_A, kind: 'seller', displayName: 'Second Seller LLP', role: 'owner' },
  { id: ORG_B, kind: 'trade_buyer', displayName: 'Nagu Design', role: 'member' },
];

describe('the authorised badge (S8)', () => {
  const offer = (offerId: string, sellerOrgId: string) => ({
    offerId,
    sellerOrgId,
    pricePaise: '100000',
    mrpPaise: null,
    unit: 'BOX',
    gstRateBps: 1800,
    minQuantity: 1,
    maxQuantity: null,
    deliveryDays: 2,
    unitWithGstPaise: '118000',
    lineGstPaise: '18000',
    lineTotalPaise: '118000',
  });

  it('marks the sellers the brand authorised, and only them', () => {
    const box = {
      variantId: 'var_01M4T0000000000000000000VV',
      city: 'Bengaluru',
      quantity: 1,
      winner: offer('cpi_1', ORG_A),
      others: [offer('cpi_2', ORG_B)],
      sellers: [],
      authorised: [{ sellerOrgId: ORG_A, role: 'distributor', brand: 'Kajaria' }],
    } as BuyBox;
    const [winner, other] = offerViews(box);
    expect(winner?.authorised).toEqual({ role: 'distributor', brand: 'Kajaria' });
    expect(other?.authorised).toBeNull();
    expect(authorisedText(winner!.authorised!, 'en')).toBe('Authorised distributor of Kajaria');
  });
});

describe('the upstream catalogue (S9)', () => {
  it('offers the customer’s sellers and trade accounts, the one asked for first', () => {
    expect(dealerOrgs(orgs).map((o) => o.id)).toEqual([ORG_A, ORG_B]);
    expect(chosenOrg(orgs, null, ORG_B)?.id).toBe(ORG_B);
    expect(chosenOrg(orgs, ORG_B, null)?.id).toBe(ORG_B);
    // Someone else's business, or a household, is never chosen.
    expect(chosenOrg(orgs, null, 'org_01M4T0000000000000000000ZZ')?.id).toBe(ORG_A);
    expect(chosenOrg(orgs, 'org_01M4T0000000000000000000HH', null)?.id).toBe(ORG_A);
    expect(chosenOrg([orgs[0]!], null, null)).toBeNull();
  });

  it('says the dealer’s price against the list price', () => {
    const item = {
      pricePaise: '100000',
      dealerPricePaise: '80000',
      discountBps: 2000,
      unit: 'BOX',
    };
    expect(dealerPriceText(item, 'en')).toBe('₹800 a box before GST, 20% off ₹1,000');
    expect(dealerPriceText({ ...item, discountBps: 0, dealerPricePaise: '100000' }, 'en')).toBe(
      '₹1,000 a box before GST',
    );
    expect(tierText('gold_plus', 'en')).toBe('Gold plus tier');
    expect(tierText(null, 'en')).toBe('No tier: list prices');
  });

  it('reads the order form and refuses a tampered one', () => {
    const form = (over: Record<string, string> = {}) => {
      const data = new FormData();
      const fields = {
        orgId: ORG_A,
        variantId: 'var_01M4T0000000000000000000VV',
        offerId: 'cpi_01M4T0000000000000000000PP',
        quantity: '10',
        ...over,
      };
      for (const [k, v] of Object.entries(fields)) data.set(k, v);
      return data;
    };
    expect(upstreamLineFrom(form())).toEqual({
      orgId: ORG_A,
      variantId: 'var_01M4T0000000000000000000VV',
      offerId: 'cpi_01M4T0000000000000000000PP',
      quantity: 10,
    });
    expect(upstreamLineFrom(form({ quantity: '0' }))).toBeNull();
    expect(upstreamLineFrom(form({ orgId: 'org_bad' }))).toBeNull();
    expect(upstreamLineFrom(form({ offerId: 'x' }))).toBeNull();
    expect(cartNotice('upstream_added', 'en')).toBeTruthy();
  });
});
