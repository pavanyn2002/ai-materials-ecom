// A supplier's performance over a business's own orders on the web (docs/design/
// supplier-statements.md S8, S9; plan TD-18): every figure, formula and reason an order is
// left out has its words in English, Hindi and Kannada; a share shows as a percentage and a
// median as hours or days; "not enough history" is said with the counts instead of a rate.
import { describe, expect, it } from 'vitest';
import { accountSupplierPerformance } from '../src/i18n/messages/account-supplier-performance';
import {
  EXCLUSION_KEYS,
  METRIC_KEYS,
  metricCounts,
  metricValue,
  supplierPerformanceHref,
} from '../src/lib/account/supplier-performance';

const LANGUAGES = ['en', 'hi', 'kn'] as const;
const ORG = 'org_01M4T0000000000000000000T1';
const SUPPLIER = 'org_01M4T0000000000000000000S1';

describe('the figures’ words (S8)', () => {
  it('has a message for every figure, formula, reason, value and count in each language', () => {
    const keys = [
      ...Object.values(METRIC_KEYS).flatMap((k) => [k.title, k.formula]),
      ...Object.values(EXCLUSION_KEYS),
      'valueShare',
      'valueHours',
      'valueDays',
      'notEnough',
      'nothing',
      'countsOrders',
      'countsUnits',
      'countsHours',
      'leftOut',
      'leftOutItem',
      'windowLine',
      'minSample',
      'link',
      'title',
      'lede',
    ] as const;
    for (const key of keys) {
      for (const language of LANGUAGES) {
        expect(accountSupplierPerformance[language][key], `${language} ${key}`).toBeTruthy();
      }
    }
    expect(Object.keys(METRIC_KEYS)).toHaveLength(8);
    expect(Object.keys(EXCLUSION_KEYS)).toHaveLength(11);
  });

  it('says only the business’s own orders are counted, and that there is no overall score', () => {
    expect(accountSupplierPerformance.en.lede).toContain('Only your orders are counted');
    expect(accountSupplierPerformance.en.lede).toContain('no overall score');
  });

  it('links to the supplier for the business in the link', () => {
    expect(supplierPerformanceHref(ORG, SUPPLIER)).toBe(
      `/account/purchases/suppliers/${SUPPLIER}?for=${ORG}`,
    );
  });
});

describe('a figure’s value and counts (I4)', () => {
  const base = { insufficient: false, sample: 40 } as const;

  it('shows a share as a percentage and a median as hours, or days from two days', () => {
    expect(metricValue({ ...base, unit: 'share', value: 9750 }, 5)).toEqual({
      key: 'valueShare',
      values: { value: '97.5' },
    });
    expect(metricValue({ ...base, unit: 'share', value: 10_000 }, 5).values).toEqual({
      value: '100',
    });
    expect(metricValue({ ...base, unit: 'hours', value: 35 }, 5)).toEqual({
      key: 'valueHours',
      values: { value: '3.5' },
    });
    expect(metricValue({ ...base, unit: 'hours', value: 720 }, 5)).toEqual({
      key: 'valueDays',
      values: { value: '3' },
    });
  });

  it('never shows a rate without enough history', () => {
    expect(metricValue({ unit: 'share', value: null, insufficient: true, sample: 2 }, 5)).toEqual({
      key: 'notEnough',
      values: { have: 2, need: 5 },
    });
    expect(metricValue({ unit: 'share', value: null, insufficient: false, sample: 9 }, 5)).toEqual({
      key: 'nothing',
      values: {},
    });
  });

  it('always gives the counts: orders, units, or what was timed', () => {
    expect(
      metricCounts({ unit: 'share', counts: 'orders', numerator: 39, denominator: 40, sample: 40 }),
    ).toEqual({ key: 'countsOrders', values: { numerator: 39, denominator: 40, sample: 40 } });
    expect(
      metricCounts({ unit: 'share', counts: 'units', numerator: 285, denominator: 300, sample: 3 })
        .key,
    ).toBe('countsUnits');
    expect(
      metricCounts({ unit: 'hours', counts: 'disputes', numerator: 2, denominator: 5, sample: 4 }),
    ).toEqual({ key: 'countsHours', values: { sample: 4, timed: 5, waiting: 2 } });
  });
});
