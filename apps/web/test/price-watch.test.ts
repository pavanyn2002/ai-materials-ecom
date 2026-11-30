// Price watch and the price-variation term in the storefront (docs/design/price-watch.md W1–W3,
// V1–V3; TP-07): the watch form's reader, a week of the index (a withheld week shows no price), an
// alert, and a term's line and total in words, in English, Hindi and Kannada.
import { describe, expect, it } from 'vitest';
import {
  alertText,
  pointText,
  termLineText,
  termTotalText,
  watchFrom,
  watchNoticeOf,
  type TermView,
} from '../src/lib/account/price-watch';

const VARIANT = 'var_01M4T000000000000000000V01';
const form = (values: Record<string, string>) => ({ get: (name: string) => values[name] ?? null });

describe('the watch form', () => {
  it('reads the variant, the city, the threshold in percent and a note', () => {
    expect(watchFrom(form({ variantId: VARIANT, city: ' Bengaluru ', threshold: '7.5' }))).toEqual({
      variantId: VARIANT,
      city: 'Bengaluru',
      thresholdBps: 750,
    });
    expect(
      watchFrom(form({ variantId: VARIANT, city: 'Mysuru', threshold: '5', label: 'TMT 12 mm' })),
    ).toMatchObject({ label: 'TMT 12 mm' });
  });

  it('refuses another id, a threshold out of range and no city', () => {
    expect(watchFrom(form({ variantId: 'prd_1', city: 'Mysuru', threshold: '5' }))).toBeNull();
    expect(watchFrom(form({ variantId: VARIANT, city: 'Mysuru', threshold: '0' }))).toBeNull();
    expect(watchFrom(form({ variantId: VARIANT, city: '', threshold: '5' }))).toBeNull();
    expect(watchNoticeOf('WATCH_LIMIT')).toBe('limit');
    expect(watchNoticeOf('WATCH_EXISTS')).toBe('exists');
  });
});

describe('the index and alerts in words', () => {
  it('shows a week’s price, or says it is withheld without one', () => {
    expect(
      pointText({ week: '2026-W47', shown: true, medianPaise: '105000', orders: 3 }, 'en'),
    ).toBe('Week 2026-W47: ₹1,050 a unit (3 orders)');
    const withheld = pointText(
      { week: '2026-W48', shown: false, medianPaise: null, orders: 1 },
      'en',
    );
    expect(withheld).toBe('Week 2026-W48: not enough orders to show');
    expect(withheld).not.toMatch(/₹/);
  });

  it('says which way an alert moved', () => {
    const alert = {
      id: 'pwa_1',
      watchId: 'pwt_1',
      week: '2026-W48',
      fromPaise: '105000',
      toPaise: '120000',
      changeBps: 1428,
      createdAt: '2026-11-26T00:00:00.000Z',
      readAt: null,
    };
    expect(alertText(alert, 'en')).toBe('Week 2026-W48: up 14.28%, from ₹1,050 to ₹1,200 a unit');
    expect(alertText({ ...alert, changeBps: -800 }, 'en')).toMatch(/^Week 2026-W48: down 8%/);
    for (const locale of ['hi', 'kn'] as const) {
      expect(alertText(alert, locale)).not.toMatch(/\{|\}/);
    }
  });
});

describe('a term in words (V2)', () => {
  const term = {
    id: 'ppt_1',
    status: 'agreed',
    bandBps: 500,
    proposedAt: '2026-11-20T00:00:00.000Z',
    decidedAt: '2026-11-21T00:00:00.000Z',
    totalPaise: '300000',
    lines: [
      {
        label: 'Floor tiles',
        variantId: VARIANT,
        quantity: 20,
        unit: 'BOX',
        basePaise: '100000',
        indexPaise: '120000',
        indexWeek: '2026-W48',
        variation: { perUnitPaise: '15000', totalPaise: '300000', edgePaise: '105000' },
      },
    ],
  } as TermView;

  it('says what is fixed, the market price now and who is owed what', () => {
    expect(termLineText(term.lines[0]!, 500, 'en')).toEqual({
      fixed: 'Floor tiles: 20 BOX at ₹1,000 a unit, fixed within ±5%',
      index: 'Market price now: ₹1,200 (week 2026-W48)',
      variation: '₹3,000 more is owed to your contractor',
    });
    expect(termTotalText(term, 'en')).toBe(
      'In all, ₹3,000 more for your contractor, once a change is signed',
    );
    expect(termTotalText({ ...term, totalPaise: '-50000' }, 'en')).toBe(
      'In all, ₹500 less for you, once a change is signed',
    );
    expect(termTotalText({ ...term, totalPaise: '0' }, 'en')).toBeNull();
  });

  it('says so when there is no market price yet, in every language', () => {
    const line = { ...term.lines[0]!, indexPaise: null, indexWeek: null, variation: null };
    expect(termLineText(line, 500, 'en').index).toBe('Market price: not enough orders to show');
    for (const locale of ['hi', 'kn'] as const) {
      const words = termLineText(term.lines[0]!, 500, locale);
      expect(words.fixed).not.toMatch(/\{|\}/);
      expect(words.variation).toBeTruthy();
    }
  });
});
