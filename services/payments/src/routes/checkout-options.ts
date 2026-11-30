// The aggregator's checkout options (financing.md §5): EMI plans with their rates, pay-later and
// bank offers, for core-api's EMI estimates and no-cost EMI. Read through for each call; core-api
// keeps them a few minutes. Served in every edition: the EMI calculator's plans are shared
// (editions.md E-D7); without the store the bank offers, which only its checkout takes, are none.
import { Paise, type ZodApp } from '@platform/http';
import { AppError } from '@platform/kernel';
import { z } from 'zod';
import { ProviderUnavailableError, type PaymentProvider } from '../providers/types';

const OptionsDto = z.object({
  emiPlans: z.array(
    z.object({
      issuer: z.string(),
      issuerName: z.string(),
      tenureMonths: z.number().int(),
      annualRateBps: z.number().int(),
      minAmountPaise: Paise,
    }),
  ),
  payLater: z.array(
    z.object({
      provider: z.string(),
      name: z.string(),
      minAmountPaise: Paise,
      maxAmountPaise: Paise,
    }),
  ),
  offers: z.array(
    z.object({
      ref: z.string(),
      title: z.string(),
      issuer: z.string(),
      method: z.enum(['card', 'emi', 'upi', 'netbanking']),
      percentBps: z.number().int().nullable(),
      flatPaise: Paise.nullable(),
      maxDiscountPaise: Paise.nullable(),
      minAmountPaise: Paise,
      validUntil: z.iso.datetime(),
    }),
  ),
});

/**
 * `provider`: the aggregator, or (adaptability.md §8) the one taking new work now, whose checkout
 * the next intent opens; none ready is an outage.
 */
export function registerCheckoutOptionRoutes(
  app: ZodApp,
  provider: PaymentProvider | (() => PaymentProvider | null),
  { offers: withOffers = true }: { offers?: boolean } = {},
): void {
  const current = typeof provider === 'function' ? provider : () => provider;
  app.get(
    '/v1/checkout-options',
    {
      // Whoever opens intents may see what their checkout offers (core-api).
      config: { auth: { permission: 'payments:intent:create', kinds: ['service'] } },
      schema: {
        operationId: 'getCheckoutOptions',
        tags: ['holds'],
        response: { 200: OptionsDto },
      },
    },
    async () => {
      let options;
      try {
        const at = current();
        if (!at) throw new ProviderUnavailableError('checkoutOptions');
        options = await at.checkoutOptions();
      } catch (error) {
        if (error instanceof ProviderUnavailableError) {
          throw new AppError('PROVIDER_UNAVAILABLE', 503, 'Payments are briefly unavailable.');
        }
        throw error;
      }
      return {
        emiPlans: options.emiPlans.map((p) => ({
          ...p,
          minAmountPaise: p.minAmountPaise.toString(),
        })),
        payLater: options.payLater.map((p) => ({
          ...p,
          minAmountPaise: p.minAmountPaise.toString(),
          maxAmountPaise: p.maxAmountPaise.toString(),
        })),
        offers: (withOffers ? options.offers : []).map((o) => ({
          ...o,
          flatPaise: o.flatPaise?.toString() ?? null,
          maxDiscountPaise: o.maxDiscountPaise?.toString() ?? null,
          minAmountPaise: o.minAmountPaise.toString(),
          validUntil: o.validUntil.toISOString(),
        })),
      };
    },
  );
}
