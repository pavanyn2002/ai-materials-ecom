// EMI arithmetic (docs/design/financing.md §4, F1, F2): a bank's instalment on a principal, the
// estimate shown on product pages and in the cart, and no-cost EMI's interest subvention. Integer
// only: rates in basis points, money in paise, powers in 10^18 fixed point. Pure; property-tested.

/** The fixed point the powers and the annuity factor are kept in. */
const SCALE = 10n ** 18n;
/** Basis points a year to a monthly rate: 10,000 bps × 12 months. */
const BPS_MONTHS = 120_000n;

export interface EmiPlanRate {
  tenureMonths: number;
  /** Yearly interest in basis points (1,500 = 15%). */
  annualRateBps: number;
}

const ceilDiv = (a: bigint, b: bigint) => (a + b - 1n) / b;

function assertPlan(plan: EmiPlanRate): void {
  if (!Number.isInteger(plan.tenureMonths) || plan.tenureMonths < 1 || plan.tenureMonths > 120) {
    throw new RangeError('An EMI plan runs 1 to 120 months.');
  }
  if (
    !Number.isInteger(plan.annualRateBps) ||
    plan.annualRateBps < 0 ||
    plan.annualRateBps > 10_000
  ) {
    throw new RangeError('An EMI rate is 0 to 100% a year, in whole basis points.');
  }
}

/**
 * The annuity factor a(n) = (1 − (1+r)^−n) / r, scaled by 10^18: what one paisa a month for n
 * months is worth today at the plan's rate. n at 0%.
 */
function annuity(plan: EmiPlanRate): bigint {
  assertPlan(plan);
  const n = BigInt(plan.tenureMonths);
  const monthly = (BigInt(plan.annualRateBps) * SCALE) / BPS_MONTHS;
  if (monthly === 0n) return n * SCALE;
  let growth = SCALE;
  for (let i = 0; i < plan.tenureMonths; i += 1) growth = (growth * (SCALE + monthly)) / SCALE;
  return ((growth - SCALE) * SCALE * SCALE) / (monthly * growth);
}

/** The bank's monthly instalment on `principalPaise`, rounded up to the paisa. */
export function instalmentPaise(principalPaise: bigint, plan: EmiPlanRate): bigint {
  if (principalPaise <= 0n) return 0n;
  return ceilDiv(principalPaise * SCALE, annuity(plan));
}

/**
 * No-cost EMI's subvention (F1): the interest the bank would charge for the plan on `goodsPaise`,
 * paid by {Brand} upfront so the customer's instalments repay the goods' price and no more. The
 * bank lends L = (E/n)·a(n), floored, so the subvention E − L rounds up. Zero at 0%.
 */
export function subventionPaise(goodsPaise: bigint, plan: EmiPlanRate): bigint {
  if (goodsPaise <= 0n) return 0n;
  const lent = (goodsPaise * annuity(plan)) / (BigInt(plan.tenureMonths) * SCALE);
  const subvention = goodsPaise - lent;
  return subvention > 0n ? subvention : 0n;
}

export interface EmiEstimate {
  tenureMonths: number;
  annualRateBps: number;
  monthlyPaise: bigint;
  /** What the instalments add up to, and how much of it is interest. */
  totalPaise: bigint;
  interestPaise: bigint;
}

/** A plan's instalment, total and interest on `principalPaise`, as product pages show it. */
export function emiEstimate(principalPaise: bigint, plan: EmiPlanRate): EmiEstimate {
  const monthlyPaise = instalmentPaise(principalPaise, plan);
  const totalPaise = monthlyPaise * BigInt(plan.tenureMonths);
  // At 0% what rounding the instalment up adds is not interest.
  const interest = plan.annualRateBps === 0 ? 0n : totalPaise - principalPaise;
  return {
    tenureMonths: plan.tenureMonths,
    annualRateBps: plan.annualRateBps,
    monthlyPaise,
    totalPaise,
    interestPaise: interest > 0n ? interest : 0n,
  };
}
