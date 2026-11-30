// A trade account's points in the storefront (docs/design/growth.md G3, G4; R2-02): the balance and
// its worth, each movement in words, the points to redeem from the form, and the section that
// shows them with the person's coupons still to use.
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

vi.mock('../src/app/actions/cart', () => ({ applyCartCoupon: async () => undefined }));
vi.mock('../src/app/account/(signed-in)/trade/actions', () => ({
  redeemTradePoints: async () => undefined,
}));

const {
  canRedeem,
  MOVEMENTS_SHOWN,
  POINT_REASON_CODES,
  pointReason,
  pointsMinGoods,
  pointsText,
  pointsWorth,
  recentMovements,
  redeemQuantity,
  signedPoints,
} = await import('../src/lib/account/points');
const { TradePoints } = await import('../src/components/account/points-view');
type PointsView = import('../src/lib/account/points').PointsView;
type PointMovement = import('../src/lib/account/points').PointMovement;

const COUPON = {
  code: 'PTS7K2M9QX',
  name: 'Trade points (500)',
  amountPaise: '50000',
  minGoodsPaise: '250000',
  endsAt: '2026-11-17T06:00:00.000Z',
};
const movement = (overrides: Partial<PointMovement> = {}): PointMovement => ({
  id: `gpt_${'A'.repeat(26)}`,
  delta: 120,
  reason: 'earned',
  ref: `mto_${'B'.repeat(26)}`,
  expiresAt: '2027-10-15T00:00:00.000Z',
  createdAt: '2026-10-15T00:00:00.000Z',
  ...overrides,
});
const view = (overrides: Partial<PointsView> = {}): PointsView => ({
  balance: 1250,
  pointValuePaise: '100',
  minRedeemPoints: 100,
  nextExpiry: { points: 300, at: '2027-10-15T00:00:00.000Z' },
  movements: [movement()],
  ...overrides,
});

describe('points in words', () => {
  it('names every movement, and anything else as an adjustment', () => {
    expect([...POINT_REASON_CODES]).toEqual([
      'earned',
      'referral',
      'redeemed',
      'expired',
      'reversed',
      'restored',
    ]);
    expect(pointReason('earned', 'en')).toBe('Earned on an order');
    expect(pointReason('reversed', 'en')).toBe('Taken back after a return or refund');
    expect(pointReason('restored', 'en')).toBe('Back from a coupon that was not used');
    expect(pointReason('toString', 'en')).toBe('Adjusted');
    expect(pointReason('bonus', 'en')).toBe('Adjusted');
  });

  it('counts points in Indian grouping, signed in the history', () => {
    expect(pointsText(0, 'en')).toBe('0 points');
    expect(pointsText(1, 'en')).toBe('1 point');
    expect(pointsText(1250, 'en')).toBe('1,250 points');
    expect(pointsText(100000, 'en')).toBe('1,00,000 points');
    expect(signedPoints(120)).toBe('+120');
    expect(signedPoints(-1500)).toBe('−1,500');
  });

  it('values points exactly, and their coupon’s smallest cart at five times (G4)', () => {
    expect(pointsWorth(1250, '100')).toBe(125000n);
    expect(pointsWorth(3, '150')).toBe(450n);
    expect(pointsMinGoods(100, '100')).toBe(50000n);
  });
});

describe('redeeming', () => {
  it('opens at the smallest redemption, never at nothing', () => {
    expect(canRedeem({ balance: 100, minRedeemPoints: 100 })).toBe(true);
    expect(canRedeem({ balance: 99, minRedeemPoints: 100 })).toBe(false);
    expect(canRedeem({ balance: 0, minRedeemPoints: 0 })).toBe(false);
  });

  it('reads whole points from the form, else nothing', () => {
    expect(redeemQuantity('250')).toBe(250);
    expect(redeemQuantity(' 7 ')).toBe(7);
    expect(redeemQuantity('1000000')).toBe(1_000_000);
    for (const bad of [null, undefined, '', '0', '-3', '1.5', '1e3', '1000001', 'ten']) {
      expect(redeemQuantity(bad)).toBeNull();
    }
  });

  it('shows the newest movements first, at most a page of them', () => {
    const many = Array.from({ length: MOVEMENTS_SHOWN + 5 }, (_, i) =>
      movement({
        id: `gpt_${String(i).padStart(26, '0')}`,
        createdAt: new Date(Date.UTC(2026, 0, 1 + i)).toISOString(),
      }),
    );
    const shown = recentMovements(many);
    expect(shown).toHaveLength(MOVEMENTS_SHOWN);
    expect(shown[0]!.id).toBe(many.at(-1)!.id);
    expect(many[0]!.id).toBe(`gpt_${'0'.repeat(26)}`);
  });
});

describe('the points section', () => {
  it('shows the balance, its worth, the next expiry and the form to redeem', () => {
    const html = renderToStaticMarkup(<TradePoints points={view()} coupons={[]} />);
    expect(html).toContain('<span>1,250 points</span>worth ₹1,250 off later orders');
    expect(html).toContain('300 points expire on 15 Oct 2027');
    expect(html).toContain('name="points"');
    expect(html).toContain('min="100" max="1250" step="1" required="" name="points" value="1250"');
    expect(html).toContain('At least 100 points (worth ₹100)');
    expect(html).toContain('need a cart of ₹500 or more');
    expect(html).toContain('It runs 30 days');
    expect(html).toContain('>Make a coupon</button>');
    expect(html).toMatch(/<td[^>]*>Earned on an order<\/td>/);
    expect(html).toContain('data-sign="plus">+120</td>');
    expect(html).toMatch(/<caption[^>]*>Points history<\/caption>/);
    expect(html).not.toContain('Your coupons');
  });

  it('says how many a coupon takes while there are too few, and when there are none', () => {
    const html = renderToStaticMarkup(
      <TradePoints points={view({ balance: 40, nextExpiry: null, movements: [] })} coupons={[]} />,
    );
    expect(html).toContain('You can make a coupon from 100 points; you have 40 points.');
    expect(html).not.toContain('name="points"');
    expect(html).not.toContain('expire on');
    expect(html).toContain('No points yet.');
  });

  it('caps the history and says so', () => {
    const many = Array.from({ length: MOVEMENTS_SHOWN + 1 }, (_, i) =>
      movement({ id: `gpt_${i}`, delta: -10, reason: 'redeemed' }),
    );
    const html = renderToStaticMarkup(
      <TradePoints points={view({ movements: many })} coupons={[]} />,
    );
    expect(html).toContain(`Points history, the latest ${MOVEMENTS_SHOWN}`);
    expect(html).toContain('data-sign="minus">−10</td>');
  });

  it('lists the coupons still to use, a redemption’s among them, one tap from the cart', () => {
    const html = renderToStaticMarkup(<TradePoints points={view()} coupons={[COUPON]} />);
    expect(html).toMatch(/<h3 id="my-coupons-title"[^>]*>Your coupons<\/h3>/);
    expect(html).toMatch(/<strong[^>]*>PTS7K2M9QX<\/strong>/);
    expect(html).toContain('₹500 off a cart of ₹2,500 or more, until 17 Nov 2026');
    expect(html).toContain('<input type="hidden" name="code" value="PTS7K2M9QX"/>');
  });
});
