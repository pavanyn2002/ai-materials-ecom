// EMI, no-cost EMI and project financing in the storefront and the account (docs/design/
// financing.md §5): core-api's options read and worded, the checkout's no-cost choice round-trip,
// and the loan's amount, key facts and next milestone. The shop's EMI line and plans are in
// emi-options.test.tsx.
import { describe, expect, it } from 'vitest';
import { checkoutPath } from '../src/lib/account/checkout';
import {
  kfsRows,
  lenderUrl,
  nextForLender,
  percentText,
  rupeesToPaise,
  tenureMonthsIn,
} from '../src/lib/account/financing';
import {
  emiLine,
  emiOptionsFor,
  lowestMonthly,
  NO_EMI,
  noCostChoice,
  noCostMonths,
  parseNoCostChoice,
  planText,
  rateText,
} from '../src/lib/storefront/emi';

import { OPTIONS } from './emi-fixtures';

describe('EMI options (financing.md §5)', () => {
  it('reads the lowest instalment, the no-cost lengths and the line', () => {
    expect(lowestMonthly(OPTIONS)).toBe(901_003n);
    expect(noCostMonths(OPTIONS)).toEqual([6]);
    expect(emiLine(OPTIONS, 'en')).toBe('EMI from ₹9,010.03/month · No-cost EMI on 6 months');
    expect(emiLine(NO_EMI, 'en')).toBeNull();
    expect(lowestMonthly(NO_EMI)).toBeNull();
  });

  it('words rates and plans, never as the shop’s loan', () => {
    expect(rateText(1500, 'en')).toBe('15% a year');
    expect(rateText(1450, 'en')).toBe('14.5% a year');
    expect(rateText(1499, 'en')).toBe('14.99% a year');
    expect(rateText(0, 'en')).toBe('no interest');
    expect(planText(OPTIONS.plans[0]!, 'Brand', 'en')).toBe(
      '₹16,666.67 a month for 6 months: no-cost, Brand pays the ₹4,233.17 interest',
    );
    expect(planText(OPTIONS.plans[1]!, 'Brand', 'en')).toBe(
      '₹9,010.03 a month for 12 months, ₹8,120.36 interest at 14.5% a year',
    );
  });

  it('round-trips the checkout’s no-cost choice, and refuses anything else', () => {
    const value = noCostChoice(OPTIONS.plans[0]!);
    expect(value).toBe('HDFC|6|9576683');
    expect(parseNoCostChoice(value)).toEqual({
      emiPlan: { issuer: 'HDFC', tenureMonths: 6 },
      expectedPayPaise: '9576683',
    });
    expect(noCostChoice(OPTIONS.plans[1]!)).toBeNull();
    for (const bad of ['', 'HDFC|6', 'hdfc|6|1', 'HDFC|6|-1', null, 'HDFC|600|1']) {
      expect(parseNoCostChoice(bad)).toBeNull();
    }
  });

  it('reads core-api’s public answer, and none on a failure or a malformed answer', async () => {
    const answer = (status: number, body: unknown) =>
      (async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch;
    const asked: string[] = [];
    const ok = (async (url: string) => {
      asked.push(url);
      return new Response(JSON.stringify(OPTIONS), { status: 200 });
    }) as unknown as typeof fetch;
    expect(await emiOptionsFor('http://core.test', 10_000_000n, ok)).toEqual(OPTIONS);
    expect(asked[0]).toBe('http://core.test/v1/emi-options?amountPaise=10000000');
    expect(await emiOptionsFor('http://core.test', null, ok)).toEqual(NO_EMI);
    expect(await emiOptionsFor('http://core.test', 1n, answer(503, {}))).toEqual(NO_EMI);
    expect(await emiOptionsFor('http://core.test', 1n, answer(200, { plans: 'x' }))).toEqual(
      NO_EMI,
    );
    const down = (async () => {
      throw new Error('down');
    }) as unknown as typeof fetch;
    expect(await emiOptionsFor('http://core.test', 1n, down)).toEqual(NO_EMI);
  });

  it('keeps a product page’s options no longer than core-api keeps the no-cost lengths', async () => {
    // core-api keeps the lengths live no-cost promotions cover a minute (M3); a longer page cache
    // on top hid a promotion activated just now for up to six minutes (batch 25a's gate).
    let revalidate: unknown;
    const seen = (async (_url: string, init?: { next?: { revalidate?: unknown } }) => {
      revalidate = init?.next?.revalidate;
      return new Response(JSON.stringify(OPTIONS), { status: 200 });
    }) as unknown as typeof fetch;
    await emiOptionsFor('http://core.test', 10_000_000n, seen);
    expect(revalidate).toBe(60);
  });
});

describe('project financing in the account (financing.md §5)', () => {
  it('reads the amount typed in rupees', () => {
    expect(rupeesToPaise('1,50,000')).toBe(15_000_000n);
    expect(rupeesToPaise('₹ 2,500.5')).toBe(250_050n);
    for (const bad of ['', '0', 'abc', '1.234', -5, null]) expect(rupeesToPaise(bad)).toBeNull();
  });

  it('takes the months within the range in force, not a fixed 3 to 60', () => {
    // A raised range (financing.tenure.max_months at 120, min at 1).
    const raised = { min: 1, max: 120 };
    expect(tenureMonthsIn('120', raised)).toBe(120);
    expect(tenureMonthsIn('1', raised)).toBe(1);
    expect(tenureMonthsIn('121', raised)).toBeNull();
    expect(tenureMonthsIn('12', { min: 3, max: 60 })).toBe(12);
    expect(tenureMonthsIn('2', { min: 3, max: 60 })).toBeNull();
    // Without a range core-api decides; anything but whole months is refused here.
    expect(tenureMonthsIn('240', null)).toBe(240);
    for (const bad of ['', '0', '1.5', 'abc', '-3', null]) {
      expect(tenureMonthsIn(bad, null)).toBeNull();
    }
  });

  it('lays out the lender’s key facts, and links only to an https journey', () => {
    const rows = kfsRows(
      {
        lender: 'Mock Finance Ltd (NBFC)',
        sanctionedPaise: '10000000',
        tenureMonths: 12,
        annualRateBps: 1350,
        aprBps: 1520,
        instalmentPaise: '895582',
        processingFeePaise: '100000',
        processingFeeGstPaise: '18000',
        totalRepayablePaise: '10864984',
        coolingOffDays: 3,
        grievanceOfficer: 'Grievance Officer, Mock Finance',
      },
      'en',
    );
    expect(rows.map((r) => r.label)).toContain('Annual percentage rate (with fees)');
    expect(rows.find((r) => r.label === 'Interest')?.value).toBe('13.5% a year');
    expect(rows.find((r) => r.label === 'Cooling-off')?.value).toContain('3 days');
    expect(percentText(1520)).toBe('15.2%');
    expect(lenderUrl('https://lender.example/apply/1')).toBe('https://lender.example/apply/1');
    expect(lenderUrl('javascript:alert(1)')).toBeNull();
    expect(lenderUrl('http://lender.example')).toBeNull();
    expect(lenderUrl(null)).toBeNull();
  });

  it('offers the lender the next milestone only when none is in money and the loan covers it', () => {
    const ms = (statuses: string[]) =>
      statuses.map((status, i) => ({
        id: `pms_${i}`,
        title: `Milestone ${i + 1}`,
        status,
        amountPaise: '5000000',
      }));
    expect(nextForLender(ms(['released', 'pending']), 5_000_000n)?.id).toBe('pms_1');
    expect(nextForLender(ms(['funded', 'pending']), 5_000_000n)).toBeNull();
    expect(nextForLender(ms(['pending']), 4_999_999n)).toBeNull();
    expect(nextForLender(ms(['released']), 5_000_000n)).toBeNull();
  });
});

describe('the mock payment page for an EMI-only order (financing.md F3)', () => {
  it('carries the plan, so the stand-in pays by it; a malformed plan is left out', () => {
    const emi = checkoutPath(
      {
        provider: 'mock',
        orderRef: 'order_mock_7',
        amountPaise: '957668',
        method: 'emi',
        emiTenureMonths: 6,
        emiIssuer: 'HDFC',
      },
      '/account/orders/x',
    );
    expect(new URL(emi!, 'https://x.test').searchParams.get('emi')).toBe('HDFC:6');
    const odd = checkoutPath(
      { provider: 'mock', orderRef: 'order_mock_7', method: 'emi', emiIssuer: 'hdfc<' },
      '/a',
    );
    expect(new URL(odd!, 'https://x.test').searchParams.get('emi')).toBeNull();
  });
});
