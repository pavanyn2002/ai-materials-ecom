// The listing quality score (seller-hub.md §4.3, S6): 100 less its listed deductions, never below
// 0, each with its fix and who makes it; off sale is not scored; and the overview's summary.
import { describe, expect, it } from 'vitest';
import {
  bandOf,
  listingQuality,
  qualitySummary,
  type QualityFacts,
  type QualityOffer,
} from '../src/lib/quality';

const offer = (over: Partial<QualityOffer> = {}): QualityOffer => ({
  status: 'active',
  mrpPaise: '150000',
  stock: { tracked: true, onHand: 40, reserved: 0, available: 40 },
  lowStockThreshold: 5,
  lowStock: false,
  leadDays: 1,
  problems: [],
  ...over,
});

const facts = (over: Partial<QualityFacts> = {}): QualityFacts => ({
  categoryApproved: true,
  categoryName: 'Tiles',
  sellable: true,
  productStatus: 'active',
  variantStatus: 'active',
  images: { ready: 4, total: 4 },
  gtin: '8901234567890',
  mrpPaise: null,
  gstRateBps: 1800,
  problems: [],
  ...over,
});

const codes = (o: QualityOffer, f?: QualityFacts) =>
  listingQuality(o, f).deductions.map((d) => d.code);

describe('a listing’s quality', () => {
  it('is 100 with nothing to fix', () => {
    expect(listingQuality(offer(), facts())).toEqual({ score: 100, band: 'good', deductions: [] });
  });

  it('is not scored off sale', () => {
    expect(listingQuality(offer({ status: 'withdrawn' }), facts())).toEqual({
      score: null,
      band: 'off',
      deductions: [],
    });
  });

  it('names each fix the seller makes on the offer', () => {
    expect(
      codes(
        offer({
          stock: { tracked: false, onHand: 0, reserved: 0, available: null },
          lowStockThreshold: null,
        }),
        facts(),
      ),
    ).toEqual(['stock_untracked']);
    expect(
      codes(offer({ stock: { tracked: true, onHand: 3, reserved: 3, available: 0 } }), facts()),
    ).toEqual(['out_of_stock']);
    expect(
      codes(
        offer({ lowStock: true, stock: { tracked: true, onHand: 4, reserved: 0, available: 4 } }),
        facts(),
      ),
    ).toEqual(['low_stock']);
    expect(codes(offer({ lowStockThreshold: null }), facts())).toEqual(['no_low_stock_level']);
    expect(codes(offer({ leadDays: 5 }), facts())).toEqual(['slow_dispatch']);
    expect(codes(offer({ mrpPaise: null }), facts())).toEqual(['no_mrp']);
  });

  it("says when Commerce finds the price with GST above the product's MRP", () => {
    const aboveMrp = offer({ mrpPaise: null, problems: ['above_mrp'] });
    const above = listingQuality(aboveMrp, facts({ mrpPaise: '110000' }));
    expect(above.deductions).toEqual([
      expect.objectContaining({
        code: 'above_mrp',
        points: 25,
        message: 'Your price with GST is above the product’s MRP of ₹1,100.',
        who: 'you',
      }),
    ]);
    expect(listingQuality(aboveMrp, undefined).deductions[0]?.message).toBe(
      'Your price with GST is above the product’s MRP.',
    );
    // The shop never works GST out itself: without Commerce's problem there is none.
    expect(codes(offer({ mrpPaise: null }), facts({ mrpPaise: '110000' }))).toEqual([]);
  });

  it("names the catalogue team's fixes on the product", () => {
    const quality = listingQuality(
      offer(),
      facts({
        images: { ready: 0, total: 2 },
        gtin: null,
        problems: [
          { field: 'attributes.size', code: 'attribute_missing', message: 'Size is required.' },
          {
            field: 'genericName',
            code: 'declaration_missing',
            message: 'Generic name is required.',
          },
          { field: 'hsn', code: 'hsn_rate_missing', message: 'No GST rate.' },
        ],
      }),
    );
    expect(quality.deductions.map((d) => [d.code, d.who])).toEqual([
      ['no_images', 'catalogue'],
      ['attributes_missing', 'catalogue'],
      ['declarations_missing', 'catalogue'],
      ['no_barcode', 'catalogue'],
    ]);
    expect(quality.deductions[1]?.message).toBe('Details missing: Size is required.');
    expect(quality.score).toBe(45);
    expect(codes(offer(), facts({ images: { ready: 2, total: 2 } }))).toEqual(['few_images']);
  });

  it('puts what blocks a sale first, and never goes below 0', () => {
    const worst = listingQuality(
      offer({
        mrpPaise: null,
        stock: { tracked: true, onHand: 0, reserved: 0, available: 0 },
        lowStockThreshold: null,
        leadDays: 9,
      }),
      facts({
        categoryApproved: false,
        sellable: false,
        productStatus: 'draft',
        images: { ready: 0, total: 0 },
        gtin: null,
        problems: [{ field: 'bisNumber', code: 'bis_missing', message: 'A licence is required.' }],
      }),
    );
    expect(worst.score).toBe(0);
    expect(worst.band).toBe('poor');
    expect(worst.deductions[0]).toMatchObject({
      code: 'category_not_approved',
      points: 40,
      fix: 'Ask to sell in Tiles under Categories.',
    });
    expect(worst.deductions[1]?.code).toBe('not_on_sale');
    expect(worst.deductions.find((d) => d.code === 'not_on_sale')?.message).toMatch(
      /not published/,
    );
    const gone = listingQuality(offer(), facts({ sellable: false, variantStatus: 'discontinued' }));
    expect(gone.deductions[0]?.message).toMatch(/discontinued/);
    const unnamed = listingQuality(offer(), facts({ categoryApproved: false, categoryName: '' }));
    expect(unnamed.deductions[0]?.message).toBe('You are not approved to sell in this category.');
  });

  it('scores the offer alone when the product facts did not load', () => {
    expect(listingQuality(offer({ mrpPaise: null }), undefined)).toMatchObject({
      score: 90,
      deductions: [expect.objectContaining({ code: 'no_mrp' })],
    });
  });

  it('bands scores at 80 and 50', () => {
    expect([bandOf(80), bandOf(79), bandOf(50), bandOf(49), bandOf(null)]).toEqual([
      'good',
      'fair',
      'fair',
      'poor',
      'off',
    ]);
  });
});

describe('the summary', () => {
  it('averages the scored listings and names the fixes that lift the most', () => {
    const summary = qualitySummary([
      listingQuality(offer(), facts()),
      listingQuality(offer({ mrpPaise: null }), facts({ gtin: null })),
      listingQuality(
        offer({ mrpPaise: null, leadDays: 6 }),
        facts({ gtin: null, images: { ready: 0, total: 0 } }),
      ),
      listingQuality(offer({ status: 'withdrawn' }), facts()),
    ]);
    expect(summary.scored).toBe(3);
    expect(summary.average).toBe(Math.round((100 + 85 + 60) / 3));
    expect(summary.bands).toEqual({ good: 2, fair: 1, poor: 0, off: 1 });
    expect(summary.topFixes.map((f) => [f.code, f.offers])).toEqual([
      ['no_images', 1],
      ['no_mrp', 2],
      ['no_barcode', 2],
    ]);
  });

  it('has no average with nothing scored', () => {
    expect(qualitySummary([])).toMatchObject({ scored: 0, average: null, topFixes: [] });
  });
});
