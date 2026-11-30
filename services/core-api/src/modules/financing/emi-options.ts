// EMI, pay-later and bank offers as the storefront shows them (docs/design/financing.md §5): the
// aggregator's plans with each one's instalment on a price, which plans a no-cost promotion
// covers, and the offers and pay-later the price qualifies for. Pure, apart from the options and
// the no-cost pricing it is given. Shared (editions.md E-D7): the EMI calculator's estimates in
// every edition, and Commerce's cart and checkout.
import { z } from 'zod';
import { emiEstimate, instalmentPaise, subventionPaise } from '../pricing';
import type { CheckoutOptions } from './lender-plans';

type Plan = CheckoutOptions['emiPlans'][number];

/** What a no-cost plan comes to: {Brand}'s subvention, what the customer finances, monthly. */
export interface NoCostPrice {
  discountPaise: bigint;
  payPaise: bigint;
}

export const EmiOptionsDto = z.object({
  /** The price the plans are for; null while there is nothing to price. */
  payPaise: z.string().nullable(),
  plans: z.array(
    z.object({
      issuer: z.string(),
      issuerName: z.string(),
      tenureMonths: z.number().int(),
      annualRateBps: z.number().int(),
      /** The bank's instalment on `payPaise`, what they add up to and the interest in it. */
      monthlyPaise: z.string(),
      totalPaise: z.string(),
      interestPaise: z.string(),
      /** With a no-cost promotion: {Brand} pays the interest; the customer finances `payPaise`. */
      noCost: z
        .object({ discountPaise: z.string(), payPaise: z.string(), monthlyPaise: z.string() })
        .nullable(),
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
export type EmiOptionsView = z.infer<typeof EmiOptionsDto>;

export const NO_OPTIONS: EmiOptionsView = { payPaise: null, plans: [], payLater: [], offers: [] };

/**
 * The options for a price: plans whose least amount it meets, in issuer then length order;
 * `noCost` answers what a plan comes to under a no-cost promotion, or null where none covers it.
 */
export function emiOptionsFor(
  payPaise: bigint,
  options: CheckoutOptions,
  now: Date,
  noCost: (plan: Plan) => NoCostPrice | null,
): EmiOptionsView {
  if (payPaise <= 0n) return NO_OPTIONS;
  const plans = options.emiPlans
    .filter((p) => p.minAmountPaise <= payPaise)
    .sort((a, b) => a.issuer.localeCompare(b.issuer) || a.tenureMonths - b.tenureMonths)
    .map((plan) => {
      const standard = emiEstimate(payPaise, plan);
      const free = plan.annualRateBps > 0 ? noCost(plan) : null;
      return {
        issuer: plan.issuer,
        issuerName: plan.issuerName,
        tenureMonths: plan.tenureMonths,
        annualRateBps: plan.annualRateBps,
        monthlyPaise: String(standard.monthlyPaise),
        totalPaise: String(standard.totalPaise),
        interestPaise: String(standard.interestPaise),
        noCost: free
          ? {
              discountPaise: String(free.discountPaise),
              payPaise: String(free.payPaise),
              monthlyPaise: String(instalmentPaise(free.payPaise, plan)),
            }
          : null,
      };
    });
  return {
    payPaise: String(payPaise),
    plans,
    payLater: options.payLater
      .filter(
        (p) =>
          p.minAmountPaise <= payPaise && (p.maxAmountPaise === 0n || payPaise <= p.maxAmountPaise),
      )
      .map((p) => ({ provider: p.provider, name: p.name })),
    offers: options.offers
      .filter((o) => o.minAmountPaise <= payPaise && o.validUntil.getTime() > now.getTime())
      .map((o) => ({ ref: o.ref, title: o.title, issuer: o.issuer, method: o.method })),
  };
}

/**
 * A product page's indicative no-cost price (§5): the subvention on the whole price for a plan
 * length a live no-cost promotion covers. The cart decides with the promotion's scope and limits.
 */
export const indicativeNoCost =
  (payPaise: bigint, tenures: readonly number[]) =>
  (plan: Plan): NoCostPrice | null => {
    if (!tenures.includes(plan.tenureMonths)) return null;
    const discountPaise = subventionPaise(payPaise, plan);
    return discountPaise > 0n ? { discountPaise, payPaise: payPaise - discountPaise } : null;
  };
