// Money as staff type it and read it: rupees to paise exactly as strings, never through floats.
import { describe, expect, it } from 'vitest';
import { gstRate, paiseFromRupees, rupees, rupeesInput } from '../src/lib/money';

describe('paiseFromRupees', () => {
  it('turns whole rupees into paise', () => {
    expect(paiseFromRupees('1500')).toBe('150000');
  });

  it('keeps one or two decimals exactly', () => {
    expect(paiseFromRupees('1500.5')).toBe('150050');
    expect(paiseFromRupees('0.07')).toBe('7');
    expect(paiseFromRupees('19.99')).toBe('1999');
  });

  it('is exact where floating point is not', () => {
    // 1.1 * 100 is 110.00000000000001 in floating point.
    expect(paiseFromRupees('1.1')).toBe('110');
    expect(paiseFromRupees('99999999999.99')).toBe('9999999999999');
  });

  it('accepts Indian grouping, a rupee sign and spaces', () => {
    expect(paiseFromRupees(' ₹1,50,000.00 ')).toBe('15000000');
    expect(paiseFromRupees('Rs 250')).toBe('25000');
  });

  it('drops leading zeros', () => {
    expect(paiseFromRupees('007.50')).toBe('750');
  });

  it('refuses what is not a positive amount', () => {
    for (const bad of ['', ' ', '0', '0.00', '-5', '1.234', '1e3', 'abc', '1.', '.5', '12a']) {
      expect(paiseFromRupees(bad), bad).toBeNull();
    }
  });

  it('refuses more than the API takes (13 digits of paise)', () => {
    expect(paiseFromRupees('100000000000')).toBeNull();
  });
});

describe('rupees', () => {
  it('formats paise strings in Indian grouping', () => {
    expect(rupees('15000000')).toBe('₹1,50,000.00');
    expect(rupees(750n)).toBe('₹7.50');
  });
});

describe('rupeesInput', () => {
  it('gives a plain amount to prefill a form', () => {
    expect(rupeesInput('150050')).toBe('1500.50');
    expect(rupeesInput('150000')).toBe('1500');
    expect(rupeesInput('7')).toBe('0.07');
  });
});

describe('gstRate', () => {
  it('reads basis points as a percentage', () => {
    expect(gstRate(1800)).toBe('18%');
    expect(gstRate(250)).toBe('2.5%');
    expect(gstRate(null)).toBe('No rate');
  });
});
