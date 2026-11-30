// The person's own coupons (docs/design/growth.md G2, G4; `/v1/me/coupons`): referral rewards and
// points coupons still to use, in words with their minimum cart and end date, and "Your coupons"
// with one tap each to the cart's coupon box, on Refer a friend, the Trade page and in the cart.
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

vi.mock('../src/app/actions/cart', () => ({ applyCartCoupon: async () => undefined }));

const { couponTerms, couponsToOffer } = await import('../src/lib/account/coupons');
const { MyCoupons } = await import('../src/components/account/my-coupons');

const REWARD = {
  code: 'RWD4K7MPQX',
  name: 'Referral reward',
  amountPaise: '25000',
  minGoodsPaise: '200000',
  endsAt: '2026-11-01T06:00:00.000Z',
};
const POINTS = {
  code: 'PTS7K2M9QX',
  name: 'Trade points (500)',
  amountPaise: '50000',
  minGoodsPaise: '0',
  endsAt: '2026-11-17T06:00:00.000Z',
};

describe('a coupon in words', () => {
  it('says what it takes off, the cart it needs and when it ends (in IST)', () => {
    expect(couponTerms(REWARD, 'en')).toBe('₹250 off a cart of ₹2,000 or more, until 1 Nov 2026');
    expect(couponTerms(POINTS, 'en')).toBe('₹500 off, until 17 Nov 2026');
    expect(couponTerms({ ...REWARD, endsAt: '2026-10-31T20:00:00.000Z' }, 'en')).toContain(
      'until 1 Nov 2026',
    );
  });

  it('offers every coupon but the one already on the cart, in core-api’s order', () => {
    const list = [REWARD, POINTS];
    expect(couponsToOffer(list)).toEqual(list);
    expect(couponsToOffer(list, 'RWD4K7MPQX')).toEqual([POINTS]);
    expect(couponsToOffer(list, 'OTHER')).toEqual(list);
    expect(list).toHaveLength(2);
  });
});

describe('your coupons', () => {
  it('lists each with its code, terms and an Apply button to the cart’s coupon box', () => {
    const html = renderToStaticMarkup(<MyCoupons coupons={[REWARD, POINTS]} />);
    expect(html).toMatch(/<h2 id="my-coupons-title"[^>]*>Your coupons<\/h2>/);
    expect(html).toMatch(/Referral reward <strong[^>]*>RWD4K7MPQX<\/strong>/);
    expect(html).toContain('₹250 off a cart of ₹2,000 or more, until 1 Nov 2026');
    expect(html).toContain('<input type="hidden" name="code" value="PTS7K2M9QX"/>');
    expect(html.match(/>Apply<span class="sr-only">/g)).toHaveLength(2);
    expect(html).toContain('<span class="sr-only"> RWD4K7MPQX to your cart</span>');
    expect(html.indexOf('RWD4K7MPQX')).toBeLessThan(html.indexOf('PTS7K2M9QX'));
  });

  it('sits under the cart’s coupon box as a smaller heading', () => {
    const html = renderToStaticMarkup(<MyCoupons coupons={[REWARD]} level={3} />);
    expect(html).toContain('data-level="3"');
    expect(html).toContain('<h3 id="my-coupons-title"');
  });

  it('shows nothing without coupons, unless the page says what to expect', () => {
    expect(renderToStaticMarkup(<MyCoupons coupons={[]} />)).toBe('');
    const html = renderToStaticMarkup(<MyCoupons coupons={[]} empty="None yet." />);
    expect(html).toMatch(/<p[^>]*>None yet\.<\/p>/);
    expect(html).not.toContain('<ul');
  });
});
