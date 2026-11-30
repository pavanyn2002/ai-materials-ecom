// The EMI calculator's amount (TF-UI-10): whole rupees in range, as paise for core-api.
import { describe, expect, it, vi } from 'vitest';
import {
  CALCULATOR_MAX_RUPEES,
  CALCULATOR_MIN_RUPEES,
  calculatorAmount,
} from '../src/lib/calculator';
import { calculatorPlansFor } from '../src/lib/storefront/emi';

describe('the calculator amount', () => {
  it('is none when the form has not been sent', () => {
    expect(calculatorAmount(undefined)).toEqual({ kind: 'none' });
    expect(calculatorAmount('  ')).toEqual({ kind: 'none' });
  });

  it('takes whole rupees, with commas or spaces, as paise', () => {
    expect(calculatorAmount('50000')).toEqual({ kind: 'ok', rupees: 50_000, paise: 5_000_000n });
    expect(calculatorAmount(' 1,50,000 ')).toEqual({
      kind: 'ok',
      rupees: 150_000,
      paise: 15_000_000n,
    });
    expect(calculatorAmount(String(CALCULATOR_MIN_RUPEES))).toMatchObject({ kind: 'ok' });
    expect(calculatorAmount(String(CALCULATOR_MAX_RUPEES))).toMatchObject({ kind: 'ok' });
  });

  it('refuses anything else, and amounts out of range', () => {
    for (const value of ['abc', '12.50', '-5000', '0', '012000', '1e6', '999']) {
      expect(calculatorAmount(value), value).toEqual({ kind: 'invalid' });
    }
    expect(calculatorAmount(String(CALCULATOR_MAX_RUPEES + 1))).toEqual({ kind: 'invalid' });
    expect(calculatorAmount('9'.repeat(30))).toEqual({ kind: 'invalid' });
  });
});

describe('the calculator plans', () => {
  const PLANS = { payPaise: null, plans: [], payLater: [], offers: [] };
  const answer = (status: number, body: unknown) =>
    vi.fn(async () => new Response(JSON.stringify(body), { status }));

  it('reads core-api’s EMI options fresh, for the amount in paise', async () => {
    const fetchImpl = answer(200, PLANS);
    expect(
      await calculatorPlansFor('http://core.test', 5_000_000n, fetchImpl, '203.0.113.9'),
    ).toEqual(PLANS);
    expect(fetchImpl).toHaveBeenCalledWith('http://core.test/v1/emi-options?amountPaise=5000000', {
      cache: 'no-store',
      headers: { 'x-forwarded-for': '203.0.113.9' },
    });
  });

  it('says it failed, never "no plans", when core-api cannot answer', async () => {
    expect(await calculatorPlansFor('http://core.test', 1n, answer(503, {}))).toBe('failed');
    expect(await calculatorPlansFor('http://core.test', 1n, answer(200, { plans: 'x' }))).toBe(
      'failed',
    );
    const down = vi.fn(async () => {
      throw new Error('connect ECONNREFUSED');
    });
    expect(await calculatorPlansFor('http://core.test', 1n, down)).toBe('failed');
  });
});
