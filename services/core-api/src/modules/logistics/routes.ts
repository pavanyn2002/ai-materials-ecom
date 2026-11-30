// Logistics' public routes (docs/design/logistics.md §4): the delivery promise and freight shown
// before checkout, and the carrier's tracking webhook, signed over the exact bytes (L7).
import type { ZodApp } from '@platform/http';
import { AppError, type Clock } from '@platform/kernel';
import type { ProviderSet } from '@platform/kernel/providers';
import { z } from 'zod';
import { consignmentOut, QuoteBody, QuoteDto } from './dto';
import type { LogisticsProvider, TrackingEvent } from './provider';
import type { Quotes } from './quotes';
import type { Tracking } from './tracking';

/** No sign-in: guests see the promise on a product page. Rate-limited per client. */
const PUBLIC = {
  auth: { public: true },
  rateLimit: { max: 120, timeWindow: '1 minute' },
} as const;
/** Tracking batches are small; the body is kept as the exact bytes the signature covers. */
const MAX_WEBHOOK_BYTES = 256 * 1024;

export function registerLogisticsPublicRoutes(
  app: ZodApp,
  deps: {
    clock: Clock;
    quotes: Quotes;
    tracking: Tracking;
    /**
     * The carriers (adaptability.md §8): a webhook names its provider instance, or the
     * environment's carrier by its name, and is checked with that one's secret.
     */
    providers: ProviderSet<LogisticsProvider>;
  },
): void {
  app.post(
    '/v1/logistics/quote',
    {
      config: PUBLIC,
      schema: {
        operationId: 'quoteDelivery',
        tags: ['logistics'],
        body: QuoteBody,
        response: { 200: QuoteDto },
      },
    },
    async (request) => {
      const { deliveryPincode, items } = request.body;
      // One consignment per seller, in the order the sellers first appear.
      const bySeller = new Map<string, { variantId: string; quantity: number }[]>();
      for (const item of items) {
        const list = bySeller.get(item.sellerOrgId) ?? [];
        bySeller.set(item.sellerOrgId, [
          ...list,
          { variantId: item.variantId, quantity: item.quantity },
        ]);
      }
      const quote = await deps.quotes.quote({
        deliveryPincode,
        consignments: [...bySeller].map(([sellerOrgId, sellerItems]) => ({
          sellerOrgId,
          items: sellerItems,
        })),
      });
      const promised = new Map(
        quote.consignments.map((c) => [c.sellerOrgId, c.promise?.promisedDate ?? null]),
      );
      return {
        deliveryPincode,
        serviceable: quote.serviceable,
        freightTotalPaise: String(quote.freightTotalPaise),
        consignments: quote.consignments.map(consignmentOut),
        items: items.map((item) => ({
          ...item,
          promisedDate: promised.get(item.sellerOrgId) ?? null,
        })),
      };
    },
  );

  void app.register(async (scope) => {
    scope.removeContentTypeParser(['application/json', 'text/plain']);
    scope.addContentTypeParser(
      ['application/json', 'text/plain'],
      { parseAs: 'string', bodyLimit: MAX_WEBHOOK_BYTES },
      (_request, body, done) => done(null, body),
    );
    (scope as ZodApp).post(
      '/v1/webhooks/logistics/:provider',
      {
        config: { auth: { public: true } },
        schema: {
          operationId: 'receiveLogisticsWebhook',
          tags: ['webhooks'],
          params: z.object({ provider: z.string().regex(/^[a-z0-9-]{2,30}$/) }),
          response: { 200: z.object({ received: z.literal(true), applied: z.number().int() }) },
        },
      },
      async (request) => {
        const found = deps.providers.webhook(request.params.provider);
        if (!found) throw new AppError('NOT_FOUND', 404, 'No such provider.');
        const provider = found.provider;
        const raw = String(request.body ?? '');
        if (!provider.verifyWebhook(raw, request.headers, deps.clock.now())) {
          throw new AppError('WEBHOOK_SIGNATURE_INVALID', 401, 'The signature check failed.');
        }
        let events: TrackingEvent[];
        try {
          events = provider.parseWebhook(raw);
        } catch {
          throw new AppError('WEBHOOK_INVALID', 400, 'The webhook body is not valid.');
        }
        const source = { provider: provider.name, instance: found.instance };
        return {
          received: true as const,
          applied: await deps.tracking.receive(events, 'webhook', source),
        };
      },
    );
  });
}
