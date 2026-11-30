// The public EMI options (docs/design/financing.md §5): the lenders' plans with each one's
// instalment on an amount, for a product page and the EMI calculator. Indicative: Payments down or
// nothing offered answers no options. Shared (editions.md E-D7): served in every edition; the
// plan lengths a no-cost promotion covers are marked only where promotions are part of it.
import { wallTime, type Clock } from '@platform/kernel';
import type { ZodApp } from '@platform/http';
import { z } from 'zod';
import { EmiOptionsDto, emiOptionsFor, indicativeNoCost, NO_OPTIONS } from './emi-options';
import type { LenderPlans } from './lender-plans';

/** The public EMI options' limit per caller (financing.md §5, M3). */
export const EMI_RATE_LIMIT = { max: 120, timeWindow: '1 minute' } as const;
/** How long the live no-cost plan lengths are kept. */
const TENURES_TTL_MS = 60_000;

export function registerEmiOptionRoutes(
  app: ZodApp,
  deps: {
    clock: Clock;
    /** The lenders' plans; none where Payments is not wired. */
    plans: LenderPlans | undefined;
    /** The plan lengths live no-cost promotions cover; none without promotions. */
    noCostTenures: () => Promise<number[]>;
  },
): void {
  const { clock, plans } = deps;
  // Every product page asks: kept a minute, and a read that fails answers none (M3).
  let tenuresKept: { at: number; value: number[] } | undefined;
  async function noCostTenures(): Promise<number[]> {
    // Kept for every request: the real time, never a moved staging request's (ADR-0021).
    const now = wallTime(clock).getTime();
    if (tenuresKept && now - tenuresKept.at < TENURES_TTL_MS) return tenuresKept.value;
    const value = await deps.noCostTenures().catch(() => []);
    tenuresKept = { at: now, value };
    return value;
  }

  app.get(
    '/v1/emi-options',
    {
      // Every product page asks; a caller past this is refused (M3), as other public reads are.
      config: { auth: { public: true }, rateLimit: EMI_RATE_LIMIT },
      schema: {
        operationId: 'emiOptions',
        tags: ['marketplace'],
        /** A product page's price with GST, in paise. */
        querystring: z.object({ amountPaise: z.string().regex(/^[1-9]\d{0,12}$/) }),
        response: { 200: EmiOptionsDto },
      },
    },
    async (request) => {
      const options = await plans?.checkoutOptions().catch(() => null);
      if (!options) return NO_OPTIONS;
      const amount = BigInt(request.query.amountPaise);
      const tenures = await noCostTenures();
      return emiOptionsFor(amount, options, clock.now(), indicativeNoCost(amount, tenures));
    },
  );
}
