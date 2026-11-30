// Sellers' price levels in the cart and at checkout (docs/design/price-levels.md L4, L7,
// TD-28): the line's one price in words, in English, Hindi and Kannada, and the next level by
// quantity with what it saves; nothing said at list price, an agreed price or a sample.
import { describe, expect, it } from 'vitest';
import { basisText, nextLevelText, type LineBasis } from '../src/lib/account/price-levels';

const basis = (over: Partial<LineBasis>): LineBasis => ({
  kind: 'price_level',
  name: 'Bulk 100+',
  discountBps: 500,
  spend: null,
  ...over,
});

describe('basisText (L4)', () => {
  it("says the seller's level, with the spend it read when there is one", () => {
    expect(basisText({ tierDiscountBps: 500, priceBasis: basis({}) }, 'en')).toBe(
      'Bulk 100+, the seller’s price level: 5% off',
    );
    expect(
      basisText(
        {
          tierDiscountBps: 350,
          priceBasis: basis({
            name: 'Regular',
            discountBps: 350,
            spend: { spendPaise: '20000000', days: 90 },
          }),
        },
        'en',
      ),
    ).toBe('Regular, the seller’s price level for ₹2,00,000 bought from them in 90 days: 3.5% off');
  });

  it('says the trade tier and the dealer price', () => {
    expect(
      basisText(
        {
          tierDiscountBps: 1500,
          priceBasis: basis({ kind: 'trade_tier', name: 'gold', discountBps: 1500 }),
        },
        'en',
      ),
    ).toBe('Trade price, 15% off');
    expect(
      basisText(
        {
          tierDiscountBps: 800,
          priceBasis: basis({ kind: 'b2b_list', name: null, discountBps: 800 }),
        },
        'en',
      ),
    ).toBe('Your dealer price, 8% off');
    // An older answer without a basis: its discount is the trade tier's.
    expect(basisText({ tierDiscountBps: 1000 }, 'en')).toBe('Trade price, 10% off');
  });

  it('says nothing at list price, for an agreed price or a sample', () => {
    for (const kind of ['list', 'agreed', 'sample'] as const) {
      expect(
        basisText({ tierDiscountBps: 0, priceBasis: basis({ kind, discountBps: 0 }) }, 'en'),
      ).toBeNull();
    }
    expect(basisText({ tierDiscountBps: 0 }, 'en')).toBeNull();
  });

  it('speaks Hindi and Kannada', () => {
    const line = { tierDiscountBps: 500, priceBasis: basis({}) };
    expect(basisText(line, 'hi')).toBe('Bulk 100+, विक्रेता का मूल्य स्तर: 5% छूट');
    expect(basisText(line, 'kn')).toBe('Bulk 100+, ಮಾರಾಟಗಾರರ ಬೆಲೆ ಮಟ್ಟ: 5% ರಿಯಾಯಿತಿ');
  });
});

describe('nextLevelText (L7)', () => {
  const next = { moreQuantity: 20, name: 'Bulk 100+', discountBps: 500, savingPaise: '118000' };

  it('says how many more, the level and what it saves', () => {
    expect(nextLevelText(next, 'en')).toBe('Buy 20 more for Bulk 100+ (5% off): save ₹1,180');
    expect(nextLevelText(next, 'hi')).toBe('Bulk 100+ (5% छूट) के लिए 20 और खरीदें: ₹1,180 बचाएँ');
  });

  it('says nothing without a next level or a saving', () => {
    expect(nextLevelText(null, 'en')).toBeNull();
    expect(nextLevelText(undefined, 'en')).toBeNull();
    expect(nextLevelText({ ...next, savingPaise: '0' }, 'en')).toBeNull();
  });
});
