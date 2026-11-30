// A seller's insights (seller-analytics.md, R1-31): the period checked before core-api is asked
// (A6, Q8) with today in India, shares from basis points, the funnel from shelf to order (Q3), a
// price's standing in words (Q4), GST state names (Q6), the daily chart's columns, and the money
// said exactly from core-api's paise strings (A2).
import { describe, expect, it } from 'vitest';
import {
  addDays,
  anyActivity,
  areaKey,
  barFraction,
  chartSummary,
  dayBars,
  funnelRows,
  istToday,
  MAX_PERIOD_DAYS,
  percentText,
  periodHref,
  periodLength,
  periodOf,
  periodText,
  priceStanding,
  salesFigures,
  shareBps,
  shortDay,
  stateName,
} from '../src/lib/insights';
import { errorText } from '../src/lib/messages';
import type { InsightsView } from '../src/lib/types';

const TODAY = '2026-10-18';

type Totals = InsightsView['totals'];
const totals = (over: Partial<Totals> = {}): Totals => ({
  listed: 0,
  searched: 0,
  viewed: 0,
  shown: 0,
  carted: 0,
  cartedUnits: 0,
  orders: 0,
  units: 0,
  cancelled: 0,
  returns: 0,
  returnedUnits: 0,
  stockoutViews: 0,
  refusedShoppers: 0,
  refusedUnits: 0,
  conversionBps: null,
  ...over,
});

describe('the period', () => {
  it('is the week ending today in India by default (Q8)', () => {
    expect(periodOf({}, TODAY)).toEqual({
      period: { from: '2026-10-12', to: TODAY, length: 7, preset: 7 },
    });
    // A form sent back empty is no choice at all.
    expect(periodOf({ from: '', to: ' ' }, TODAY)).toEqual(periodOf({}, TODAY));
  });

  it('takes 7, 28 and 90 days ending today from the preset links', () => {
    expect(periodOf({ days: '28' }, TODAY)).toEqual({
      period: { from: '2026-09-21', to: TODAY, length: 28, preset: 28 },
    });
    expect(periodOf({ days: '90' }, TODAY)).toEqual({
      period: { from: '2026-07-21', to: TODAY, length: 90, preset: 90 },
    });
    expect(periodOf({ days: ['28', '7'] }, TODAY)).toMatchObject({ period: { length: 28 } });
    // Any whole number of days up to 92 works from the URL, though only three have links.
    expect(periodOf({ days: '14' }, TODAY)).toMatchObject({ period: { length: 14, preset: null } });
  });

  it('takes any days from the form, and knows a preset when it sees one', () => {
    expect(periodOf({ from: '2026-10-01', to: '2026-10-10' }, TODAY)).toEqual({
      period: { from: '2026-10-01', to: '2026-10-10', length: 10, preset: null },
    });
    expect(periodOf({ from: '2026-09-21', to: TODAY }, TODAY)).toMatchObject({
      period: { preset: 28 },
    });
    expect(periodOf({ from: TODAY, to: TODAY }, TODAY)).toMatchObject({
      period: { length: 1, preset: null },
    });
    // The dates win over a preset link's days.
    expect(periodOf({ from: '2026-10-01', to: '2026-10-02', days: '90' }, TODAY)).toMatchObject({
      period: { length: 2 },
    });
  });

  it('allows 92 days and refuses 93 (A6)', () => {
    expect(periodOf({ from: '2026-07-19', to: TODAY }, TODAY)).toMatchObject({
      period: { length: MAX_PERIOD_DAYS },
    });
    expect(periodOf({ from: '2026-07-18', to: TODAY }, TODAY)).toEqual({
      error: 'Choose at most 92 days; these are 93.',
      from: '2026-07-18',
      to: TODAY,
    });
  });

  it('refuses a period that ends after today, runs backwards or is not dates', () => {
    expect(periodOf({ from: '2026-10-12', to: '2026-10-19' }, TODAY)).toMatchObject({
      error: 'The period cannot end after today.',
    });
    expect(periodOf({ from: '2026-10-12', to: '2026-10-01' }, TODAY)).toMatchObject({
      error: 'The first day is after the last day; swap them.',
    });
    for (const bad of ['2026-02-30', '2026-13-01', '18-10-2026', 'yesterday']) {
      expect(periodOf({ from: bad, to: TODAY }, TODAY)).toEqual({
        error: 'Give each day as a date, like 2026-10-18.',
        from: bad,
        to: TODAY,
      });
    }
  });

  it('asks for both days, echoing the one given', () => {
    expect(periodOf({ from: '2026-10-01' }, TODAY)).toEqual({
      error: 'Choose both the first and the last day.',
      from: '2026-10-01',
      to: '',
    });
    expect(periodOf({ to: '2026-10-01' }, TODAY)).toMatchObject({ from: '', to: '2026-10-01' });
  });

  it('refuses days that are not 1 to 92', () => {
    for (const days of ['0', '93', '-7', 'week', '1000']) {
      expect(periodOf({ days }, TODAY)).toEqual({
        error: 'Choose a period of 1 to 92 days.',
        from: '',
        to: '',
      });
    }
  });

  it('knows today in India, not in UTC', () => {
    expect(istToday(new Date('2026-10-17T18:29:59.999Z'))).toBe('2026-10-17');
    expect(istToday(new Date('2026-10-17T18:30:00.000Z'))).toBe('2026-10-18');
    expect(istToday()).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it('counts days across months and years, both ends counted', () => {
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28');
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(periodLength('2026-10-18', '2026-10-18')).toBe(1);
    expect(periodLength('2025-12-25', '2026-01-03')).toBe(10);
  });

  it('keeps the period in the URL and says it in words', () => {
    expect(periodHref({ from: '2026-09-21', to: TODAY, length: 28, preset: 28 })).toBe(
      '/insights?days=28',
    );
    expect(periodHref({ from: '2026-10-01', to: '2026-10-10', length: 10, preset: null })).toBe(
      '/insights?from=2026-10-01&to=2026-10-10',
    );
    expect(shortDay('2026-10-12')).toBe('12 Oct');
    expect(periodText('2026-10-12', TODAY)).toBe('12 Oct – 18 Oct 2026');
    expect(periodText('2025-12-28', '2026-01-03')).toBe('28 Dec 2025 – 3 Jan 2026');
    expect(periodText(TODAY, TODAY)).toBe('18 Oct 2026');
  });
});

describe('shares', () => {
  it('say basis points as a percentage, exactly', () => {
    expect(percentText(1250)).toBe('12.5%');
    expect(percentText(33)).toBe('0.33%');
    expect(percentText(5)).toBe('0.05%');
    expect(percentText(10_000)).toBe('100%');
    expect(percentText(0)).toBe('0%');
    expect(percentText(-250)).toBe('−2.5%');
    expect(percentText(123_456)).toBe('1,234.56%');
    expect(percentText(null)).toBeNull();
    expect(percentText(undefined)).toBeNull();
    expect(percentText(Number.NaN)).toBeNull();
  });

  it('are counted as core-api counts them, none without a whole', () => {
    expect(shareBps(1, 3)).toBe(3333);
    expect(shareBps(2, 3)).toBe(6667);
    expect(shareBps(0, 0)).toBeNull();
  });
});

describe('the funnel from shelf to order (Q3)', () => {
  it('has six steps, each with its count, a share where it means something, and a bar', () => {
    const rows = funnelRows(
      totals({
        listed: 400,
        searched: 120,
        viewed: 200,
        shown: 160,
        carted: 40,
        orders: 8,
        conversionBps: 500,
      }),
    );
    expect(rows.map((r) => [r.key, r.count, r.share, r.width])).toEqual([
      ['listed', 400, null, 100],
      ['searched', 120, null, 30],
      ['viewed', 200, null, 50],
      ['shown', 160, '80% of page views', 40],
      ['carted', 40, '25% of views with your offer', 10],
      ['orders', 8, '5% of views with your offer', 2],
    ]);
    expect(rows.map((r) => r.label)).toEqual([
      'Listed',
      'In searches',
      'Product page views',
      'Your offer shown',
      'Added to cart',
      'Ordered',
    ]);
  });

  it('gives no share above its base, and a visible bar to the smallest count', () => {
    const rows = funnelRows(totals({ viewed: 10_000, shown: 3, carted: 5, orders: 1 }));
    const by = Object.fromEntries(rows.map((r) => [r.key, r]));
    expect(by.carted!.share).toBeNull();
    expect(by.orders!.share).toBeNull(); // core-api gave no conversion
    expect(by.orders!.width).toBe(1);
    expect(by.shown!.share).toBe('0.03% of page views');
  });

  it('draws nothing and shares nothing when nobody came (no division by zero)', () => {
    const rows = funnelRows(totals());
    expect(rows.every((r) => r.width === 0 && r.share === null && r.count === 0)).toBe(true);
    expect(anyActivity(totals())).toBe(false);
    expect(anyActivity(totals({ searched: 1 }))).toBe(true);
    expect(anyActivity(totals({ refusedShoppers: 3 }))).toBe(false);
  });
});

describe('a price against the other sellers of the item in its city (Q4)', () => {
  const price = (over: Partial<Parameters<typeof priceStanding>[0]> = {}) => ({
    city: 'Bengaluru',
    pricePaise: '120000',
    lowestOtherPaise: '120000' as string | null,
    otherSellers: 2,
    gapBps: 0 as number | null,
    ...over,
  });

  it('is alone when nobody else sells it there', () => {
    expect(priceStanding(price({ lowestOtherPaise: null, otherSellers: 0, gapBps: null }))).toEqual(
      { text: 'Only seller in Bengaluru', tone: 'safe' },
    );
  });

  it('is the lowest, or level with it', () => {
    expect(priceStanding(price({ pricePaise: '110000', gapBps: -833 }))).toEqual({
      text: 'Lowest in Bengaluru',
      tone: 'safe',
    });
    expect(priceStanding(price())).toEqual({
      text: 'Level with the lowest in Bengaluru',
      tone: 'safe',
    });
  });

  it('says how far above the lowest, in rupees and percent', () => {
    expect(priceStanding(price({ pricePaise: '135000', gapBps: 1250 }))).toEqual({
      text: '₹150 (12.5%) above the lowest',
      tone: 'you',
    });
    expect(
      priceStanding(price({ pricePaise: '100000050', lowestOtherPaise: '1', gapBps: null })),
    ).toEqual({ text: '₹10,00,000.49 above the lowest', tone: 'you' });
  });
});

describe('places (Q6)', () => {
  it('name GST state codes, and addresses’ codes too', () => {
    expect(stateName('29')).toBe('Karnataka');
    expect(stateName('KA')).toBe('Karnataka');
    expect(stateName('tn')).toBe('Tamil Nadu');
    expect(stateName('7')).toBe('Delhi');
    expect(stateName('26')).toBe('Dadra and Nagar Haveli and Daman and Diu');
    expect(stateName('99')).toBe('State code 99');
    expect(areaKey({ stateCode: '29', city: 'Bengaluru' })).toBe('29|Bengaluru');
  });
});

describe('the money, owners only (A2)', () => {
  it('is said exactly from core-api’s paise strings', () => {
    expect(
      salesFigures({
        grossPaise: '99999999999999999',
        cancelledPaise: '0',
        refundedPaise: '12345',
        netPaise: '99999999999987654',
        lostPaise: '5000',
      }),
    ).toEqual({
      net: '₹99,99,99,99,99,99,876.54',
      lines: [
        { label: 'goods with GST ordered', value: '₹99,99,99,99,99,99,999.99' },
        { label: 'cancelled', value: '₹0' },
        { label: 'refunded', value: '−₹123.45' },
      ],
    });
  });

  it('falls back to our words when core-api refuses a period without its own', () => {
    expect(errorText('PERIOD_INVALID')).toBe(
      'Choose whole days, at most 92 of them, ending today at the latest.',
    );
  });
});

describe('the daily chart', () => {
  const points = (values: number[]) =>
    values.map((value, i) => ({ day: addDays('2026-10-12', i), value }));

  it('draws nothing for days with nothing, and no division by zero', () => {
    const { max, bars } = dayBars(points([0, 0, 0]), 100);
    expect(max).toBe(0);
    expect(bars.map((b) => b.height)).toEqual([0, 0, 0]);
    expect(bars.every((b) => b.radius === 0)).toBe(true);
    expect(dayBars([], 100)).toEqual({ max: 0, bars: [] });
  });

  it('scales each column to the busiest day, keeping a small day visible', () => {
    const { max, bars } = dayBars(points([0, 5, 10, 1]), 100);
    expect(max).toBe(10);
    expect(bars.map((b) => b.height)).toEqual([0, 50, 100, 10]);
    expect(bars.map((b) => b.radius)).toEqual([0, 4, 4, 4]);
    const tiny = dayBars(points([1, 1000]), 64).bars[0]!;
    expect(tiny.height).toBe(2);
    expect(tiny.radius).toBe(1);
  });

  it('lays one band per day across the width, the column centred in it', () => {
    const { bars } = dayBars(points([1, 2, 3, 4]), 50);
    expect(bars.map((b) => b.slotX)).toEqual([0, 25, 50, 75]);
    expect(bars[0]!.slotWidth).toBe(25);
    expect(bars[0]!.width).toBe(10.5);
    expect(bars[1]!.x).toBe(32.25);
    const last = bars[3]!;
    expect(last.x + last.width).toBeLessThanOrEqual(100);
    expect([barFraction(7), barFraction(28), barFraction(90)]).toEqual([0.42, 0.6, 0.7]);
  });

  it('sums each row up for screen readers', () => {
    expect(chartSummary(points([0, 3, 5, 1]), 'orders')).toBe(
      '9 orders from 12 Oct to 15 Oct; the most, 5, on 14 Oct.',
    );
    expect(chartSummary(points([0, 0]), 'orders')).toBe('No orders from 12 Oct to 13 Oct.');
    expect(chartSummary([], 'orders')).toBe('No days to show orders for.');
  });
});
