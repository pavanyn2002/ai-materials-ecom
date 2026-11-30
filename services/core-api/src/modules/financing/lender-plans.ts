// The lenders' plans at the payment aggregator (docs/design/financing.md §5): EMI plans with their
// rates, pay-later and the bank offers, read from Payments' checkout options with core-api's
// service token. Shared (editions.md E-D7): the EMI calculator reads them in every edition, and
// Commerce's checkout prices its EMI and no-cost EMI on the same read. Kept a few minutes; a
// failed read is answered as failed for a while, so an outage is not hammered (M3).
import type { createPaymentsClient } from '@platform/contracts/clients/payments';
import { AppError, systemClock, wallTime, type Clock } from '@platform/kernel';

/** The aggregator's checkout options, as Payments answers them. */
export interface CheckoutOptions {
  emiPlans: {
    issuer: string;
    issuerName: string;
    tenureMonths: number;
    annualRateBps: number;
    minAmountPaise: bigint;
  }[];
  payLater: { provider: string; name: string; minAmountPaise: bigint; maxAmountPaise: bigint }[];
  offers: {
    ref: string;
    title: string;
    issuer: string;
    method: 'card' | 'emi' | 'upi' | 'netbanking';
    percentBps: number | null;
    flatPaise: bigint | null;
    maxDiscountPaise: bigint | null;
    minAmountPaise: bigint;
    validUntil: Date;
  }[];
}

/** Where the lenders' plans are read: Payments, or a test's stand-in. */
export interface LenderPlans {
  checkoutOptions(): Promise<CheckoutOptions>;
}

/** How long the aggregator's checkout options are kept before Payments is asked again. */
const OPTIONS_TTL_MS = 5 * 60_000;
/** A failed read is answered as failed for this long. */
const OPTIONS_FAILURE_TTL_MS = 30_000;

const paymentsDown = () =>
  new AppError('PAYMENTS_UNAVAILABLE', 503, 'Payments are unavailable; try again shortly.');

/** The plans read from Payments' `GET /v1/checkout-options`, kept for a few minutes. */
export function paymentsLenderPlans(
  payments: ReturnType<typeof createPaymentsClient>,
  clock: Clock = systemClock,
): LenderPlans {
  const fail = (res: { response: Response; error?: unknown }) => {
    const error = (res.error as { error?: { code?: string; message?: string } } | undefined)?.error;
    if (res.response.status >= 500 || !error?.code) return paymentsDown();
    return new AppError(error.code, res.response.status, error.message ?? 'Payments refused.');
  };
  let options: { at: number; value: CheckoutOptions } | undefined;
  let failed: { at: number; error: AppError } | undefined;
  return {
    async checkoutOptions() {
      // Kept for every request: the real time, never a moved staging request's (ADR-0021).
      const now = wallTime(clock).getTime();
      if (options && now - options.at < OPTIONS_TTL_MS) return options.value;
      if (failed && now - failed.at < OPTIONS_FAILURE_TTL_MS) throw failed.error;
      const res = await payments.GET('/v1/checkout-options').catch(() => {
        failed = { at: now, error: paymentsDown() };
        throw failed.error;
      });
      if (!res.data) {
        failed = { at: now, error: fail(res) };
        throw failed.error;
      }
      const value: CheckoutOptions = {
        emiPlans: res.data.emiPlans.map((p) => ({
          ...p,
          minAmountPaise: BigInt(p.minAmountPaise),
        })),
        payLater: res.data.payLater.map((p) => ({
          ...p,
          minAmountPaise: BigInt(p.minAmountPaise),
          maxAmountPaise: BigInt(p.maxAmountPaise),
        })),
        offers: res.data.offers.map((o) => ({
          ...o,
          flatPaise: o.flatPaise === null ? null : BigInt(o.flatPaise),
          maxDiscountPaise: o.maxDiscountPaise === null ? null : BigInt(o.maxDiscountPaise),
          minAmountPaise: BigInt(o.minAmountPaise),
          validUntil: new Date(o.validUntil),
        })),
      };
      options = { at: now, value };
      return value;
    },
  };
}
