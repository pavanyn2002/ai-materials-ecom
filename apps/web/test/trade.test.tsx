// Trade accounts in the storefront (docs/design/trade-accounts.md §4, §8): the application read
// from the form into Network's body, its standing in words, the cart's choice of whom it is bought
// for, a line's trade price, and whom a business order is billed to.
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import {
  buyerLabel,
  discountText,
  tierName,
  tradeApplication,
  tradeSaving,
  tradeStanding,
} from '../src/lib/account/trade';
import { shopOrder } from './shop-fixtures';

vi.mock('../src/app/actions/cart', () => ({ chooseCartBuyer: async () => undefined }));
vi.mock('../src/app/account/(signed-in)/orders/actions', () => ({}));

const { BuyerChoice } = await import('../src/components/storefront/buyer-choice');
const { BilledTo } = await import('../src/components/account/shop-order-view');
type Checkout = import('../src/lib/account/orders').Checkout;

const FIRM = `org_${'T'.repeat(26)}`;
const form = (fields: Record<string, string>) => {
  const data = new FormData();
  for (const [k, v] of Object.entries(fields)) data.set(k, v);
  return data;
};
const REGISTERED = {
  legalName: ' Nagu Design Studio Private Limited ',
  businessType: 'private_limited',
  profession: 'interior_designer',
  pan: 'aafcn1234d',
  gstRegistered: 'yes',
  gstin: '29aafcn1234d1z5',
  addressLine1: '7 Lavelle Road',
  addressLine2: '',
  addressCity: 'Bengaluru',
  addressState: 'ka',
  addressPincode: '560001',
};

describe('the trade application', () => {
  it('reads a GST-registered business into Network’s body', () => {
    expect(tradeApplication(form(REGISTERED))).toEqual({
      ok: true,
      body: {
        legalName: 'Nagu Design Studio Private Limited',
        businessType: 'private_limited',
        profession: 'interior_designer',
        pan: 'AAFCN1234D',
        gstClassification: 'registered',
        gstin: '29AAFCN1234D1Z5',
        suppliesMaterials: false,
        trades: [],
        servicePincodes: [],
        registeredAddress: {
          line1: '7 Lavelle Road',
          line2: null,
          city: 'Bengaluru',
          state: 'KA',
          pincode: '560001',
        },
      },
    });
  });

  it('takes an unregistered business without GSTIN or address (T5)', () => {
    const parsed = tradeApplication(form({ ...REGISTERED, gstRegistered: 'no', gstin: '' }));
    expect(parsed).toMatchObject({ ok: true, body: { gstClassification: 'unregistered' } });
    expect(parsed.ok && 'gstin' in parsed.body).toBe(false);
  });

  it('names the first thing to fix', () => {
    const error = (overrides: Record<string, string>) => {
      const parsed = tradeApplication(form({ ...REGISTERED, ...overrides }));
      return parsed.ok ? null : parsed.error;
    };
    expect(error({ legalName: 'N' })).toBe('trade_name');
    expect(error({ businessType: 'society' })).toBe('trade_type');
    expect(error({ profession: 'homeowner' })).toBe('trade_profession');
    expect(error({ pan: '1234' })).toBe('trade_pan');
    expect(error({ gstin: '29AAFCN1234D' })).toBe('trade_gstin');
    expect(error({ addressPincode: '06001' })).toBe('trade_address');
    expect(error({ addressState: 'Karnataka' })).toBe('trade_address');
  });
});

describe('where a trade account stands', () => {
  const party = { status: 'verified' as const, tradeTier: 'gold', statusNote: null };
  it('says what to do next in each state', () => {
    expect(tradeStanding(party, 'en')).toMatchObject({
      tone: 'done',
      title: 'Verified, on the Gold tier',
    });
    expect(tradeStanding({ ...party, tradeTier: null }, 'en').detail).toMatch(/set your tier/);
    expect(tradeStanding({ ...party, status: 'in_review' }, 'en').tone).toBe('waiting');
    expect(
      tradeStanding({ ...party, status: 'draft', statusNote: 'The PAN is a person’s.' }, 'en'),
    ).toMatchObject({ tone: 'todo', detail: expect.stringContaining('The PAN is a person’s.') });
    expect(
      tradeStanding({ ...party, status: 'suspended', statusNote: 'GSTIN cancelled.' }, 'en'),
    ).toMatchObject({
      tone: 'blocked',
      detail: 'GSTIN cancelled. Until then you buy at list prices.',
    });
    expect(tradeStanding({ ...party, status: 'rejected' }, 'en').tone).toBe('blocked');
  });

  it('names tiers, discounts and savings in words', () => {
    expect(tierName('trade_plus')).toBe('Trade plus');
    expect(discountText(1500, 'en')).toBe('Trade price, 15% off');
    expect(discountText(1250, 'en')).toBe('Trade price, 12.5% off');
    expect(discountText(0, 'en')).toBeNull();
    expect(tradeSaving([{ discountPaise: '150000' }, { discountPaise: '20000' }])).toBe(170000n);
    expect(tradeSaving([{ discountPaise: '0' }, { discountPaise: null }])).toBeNull();
    expect(buyerLabel({ legalName: 'Meera Rao', gstin: null, tier: null }, 'en')).toBe(
      'Meera Rao · not GST-registered · list prices',
    );
  });
});

describe('the cart’s buyer', () => {
  const option = {
    orgId: FIRM,
    kind: 'trade_buyer' as const,
    legalName: 'Nagu Design Studio Private Limited',
    gstin: '29AAFCN1234D1Z5',
    tier: 'gold',
  };

  it('offers oneself and each verified business, the chosen one checked', () => {
    const html = renderToStaticMarkup(
      <BuyerChoice options={[option]} chosen={FIRM} notice={null} />,
    );
    expect(html).toContain('Buying for');
    expect(html).toContain('Myself, at list prices');
    expect(html).toContain(
      'Nagu Design Studio Private Limited · GSTIN 29AAFCN1234D1Z5 · Gold tier',
    );
    expect(html).toContain(`checked="" value="${FIRM}"`);
  });

  it('says why a chosen business prices at list, and is absent with nothing to choose', () => {
    const left = renderToStaticMarkup(
      <BuyerChoice options={[]} chosen={FIRM} notice="not_a_member" />,
    );
    expect(left).toContain('no longer a member');
    expect(left).toContain('href="/account/trade"');
    expect(renderToStaticMarkup(<BuyerChoice options={[]} chosen={null} notice={null} />)).toBe('');
  });
});

describe('a business order', () => {
  const checkout = (buyer: Checkout['buyer']): Checkout => ({
    id: `chk_${'1'.repeat(26)}`,
    status: 'paid',
    city: 'Bengaluru',
    pincode: '560038',
    projectId: null,
    clientLabel: null,
    projectLabel: null,
    pickupLocationIds: [],
    emiPlan: null,
    deposit: null,
    payWith: 'checkout',
    buyer,
    delivery: { contactName: 'Asha', contactPhone: '9123456780', floor: null, note: null },
    totals: {
      taxablePaise: '850000',
      gstPaise: '153000',
      goodsPaise: '1003000',
      freightPaise: '0',
      freightGstPaise: '0',
      totalPaise: '1003000',
      discountPaise: '0',
      installationPaise: '0',
      payPaise: '1003000',
    },
    promotions: [],
    installations: [],
    expiresAt: '2026-10-17T06:30:00.000Z',
    paidAt: '2026-10-17T06:05:00.000Z',
    orders: [shopOrder()],
    createdAt: '2026-10-17T06:00:00.000Z',
  });

  it('is billed to the business, with its GSTIN and address (T3)', () => {
    const html = renderToStaticMarkup(
      <BilledTo
        checkout={checkout({
          orgId: FIRM,
          legalName: 'Nagu Design Studio Private Limited',
          gstin: '29AAFCN1234D1Z5',
          address: '7 Lavelle Road, Bengaluru, KA 560001',
          tier: 'gold',
        })}
      />,
    );
    expect(html).toContain('Billed to');
    expect(html).toContain('GSTIN 29AAFCN1234D1Z5');
    expect(html).toContain('7 Lavelle Road, Bengaluru, KA 560001');
    expect(renderToStaticMarkup(<BilledTo checkout={checkout(null)} />)).toBe('');
  });
});
