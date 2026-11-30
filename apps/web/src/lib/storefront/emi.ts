// EMI, pay-later and bank offers on the storefront (docs/design/financing.md §1, §5): the product
// page's "EMI from" line, the cart's plans with their instalments, and the checkout's no-cost EMI
// choice. Every amount comes from core-api (which works it out from the aggregator's plans); this
// only reads and words it. Loans are the banks' and the aggregator's partners', never the shop's.
import { z } from 'zod';
import { translator, type Locale } from '../../i18n/catalogue';
import { libShopEmi } from '../../i18n/messages/lib-shop-emi';
import { rupees } from '../account/format';
import type { Fetch } from '../fetch';

/**
 * A product page's options are kept a minute, as core-api keeps the no-cost plan lengths (M3): a
 * no-cost promotion Ops start shows on product pages within about two minutes, not six.
 */
const EMI_TTL_SECONDS = 60;
const PAISE = /^(0|[1-9]\d{0,14})$/;
const Paise = z.string().regex(PAISE);

export const EmiOptions = z.object({
  payPaise: Paise.nullable(),
  plans: z.array(
    z.object({
      issuer: z.string(),
      issuerName: z.string(),
      tenureMonths: z.number().int(),
      annualRateBps: z.number().int(),
      monthlyPaise: Paise,
      totalPaise: Paise,
      interestPaise: Paise,
      noCost: z.object({ discountPaise: Paise, payPaise: Paise, monthlyPaise: Paise }).nullable(),
    }),
  ),
  payLater: z.array(z.object({ provider: z.string(), name: z.string() })),
  offers: z.array(
    z.object({
      ref: z.string(),
      title: z.string(),
      issuer: z.string(),
      method: z.enum(['card', 'emi', 'upi', 'netbanking']),
    }),
  ),
});
export type EmiOptions = z.infer<typeof EmiOptions>;
export type EmiPlan = EmiOptions['plans'][number];

export const NO_EMI: EmiOptions = { payPaise: null, plans: [], payLater: [], offers: [] };

/** A product page's options for its price (public, indicative); none on any failure. */
export async function emiOptionsFor(
  coreApiUrl: string,
  amountPaise: bigint | null,
  fetchImpl: Fetch = fetch,
  forwardedFor?: string,
): Promise<EmiOptions> {
  if (amountPaise === null || amountPaise <= 0n) return NO_EMI;
  const url = new URL('/v1/emi-options', coreApiUrl);
  url.searchParams.set('amountPaise', amountPaise.toString());
  try {
    const res = await fetchImpl(url.toString(), {
      next: { revalidate: EMI_TTL_SECONDS },
      ...(forwardedFor ? { headers: { 'x-forwarded-for': forwardedFor } } : {}),
    });
    if (!res.ok) return NO_EMI;
    const parsed = EmiOptions.safeParse(await res.json());
    return parsed.success ? parsed.data : NO_EMI;
  } catch {
    return NO_EMI;
  }
}

/**
 * The EMI calculator's plans for any amount a visitor types (TF-UI-10): read fresh, so one cache
 * entry is not kept per amount, and a failure is said as one, never as "no plans".
 */
export async function calculatorPlansFor(
  coreApiUrl: string,
  amountPaise: bigint,
  fetchImpl: Fetch = fetch,
  forwardedFor?: string,
): Promise<EmiOptions | 'failed'> {
  const url = new URL('/v1/emi-options', coreApiUrl);
  url.searchParams.set('amountPaise', amountPaise.toString());
  try {
    const res = await fetchImpl(url.toString(), {
      cache: 'no-store',
      ...(forwardedFor ? { headers: { 'x-forwarded-for': forwardedFor } } : {}),
    });
    if (!res.ok) return 'failed';
    const parsed = EmiOptions.safeParse(await res.json());
    return parsed.success ? parsed.data : 'failed';
  } catch {
    return 'failed';
  }
}

/** The lowest instalment among the plans, no-cost ones at their no-cost instalment. */
export function lowestMonthly(options: EmiOptions): bigint | null {
  const all = options.plans.map((p) => BigInt(p.noCost?.monthlyPaise ?? p.monthlyPaise));
  return all.length === 0 ? null : all.reduce((a, b) => (b < a ? b : a));
}

/** The plan lengths a no-cost promotion covers, shortest first. */
export const noCostMonths = (options: EmiOptions): number[] =>
  [...new Set(options.plans.filter((p) => p.noCost).map((p) => p.tenureMonths))].sort(
    (a, b) => a - b,
  );

/** "EMI from ₹1,740/month · No-cost EMI on 3 and 6 months", or null with no plan. */
export function emiLine(options: EmiOptions, locale: Locale): string | null {
  const t = translator(locale, libShopEmi);
  const lowest = lowestMonthly(options);
  if (lowest === null) return null;
  const months = noCostMonths(options);
  const amount = rupees(lowest);
  if (months.length === 0) return t('emiFrom', { amount });
  const list =
    months.length === 1
      ? String(months[0])
      : t('listAnd', { items: months.slice(0, -1).join(', '), last: months.at(-1) });
  return t('emiFromNoCost', { amount, months: list });
}

/** A yearly rate in basis points as "15% a year" or "14.5% a year"; 0 is "no interest". */
export function rateText(annualRateBps: number, locale: Locale): string {
  const t = translator(locale, libShopEmi);
  if (annualRateBps === 0) return t('noInterest');
  const whole = Math.trunc(annualRateBps / 100);
  const part = annualRateBps % 100;
  const fraction = part === 0 ? '' : `.${String(part).padStart(2, '0').replace(/0$/, '')}`;
  return t('ratePerYear', { rate: `${whole}${fraction}` });
}

/** One plan in words: what is paid a month, for how long, and what the loan costs. */
export function planText(plan: EmiPlan, brandName: string, locale: Locale): string {
  const t = translator(locale, libShopEmi);
  if (plan.noCost) {
    return t('planNoCost', {
      monthly: rupees(plan.noCost.monthlyPaise),
      months: plan.tenureMonths,
      brand: brandName,
      discount: rupees(plan.noCost.discountPaise),
    });
  }
  const base = { monthly: rupees(plan.monthlyPaise), months: plan.tenureMonths };
  return BigInt(plan.interestPaise) > 0n
    ? t('planInterest', {
        ...base,
        interest: rupees(plan.interestPaise),
        rate: rateText(plan.annualRateBps, locale),
      })
    : t('planNoInterest', base);
}

/** The checkout's no-cost choice as its form sends it: issuer, months and the price shown. */
export const noCostChoice = (plan: EmiPlan): string | null =>
  plan.noCost ? `${plan.issuer}|${plan.tenureMonths}|${plan.noCost.payPaise}` : null;

const CHOICE = /^([A-Z0-9_]{2,20})\|([1-9]\d?)\|(0|[1-9]\d{0,14})$/;

/** The checkout form's no-cost choice back: the plan for core-api and the amount shown. */
export function parseNoCostChoice(
  value: unknown,
): { emiPlan: { issuer: string; tenureMonths: number }; expectedPayPaise: string } | null {
  const match = typeof value === 'string' ? CHOICE.exec(value) : null;
  if (!match) return null;
  return {
    emiPlan: { issuer: match[1]!, tenureMonths: Number(match[2]) },
    expectedPayPaise: match[3]!,
  };
}
