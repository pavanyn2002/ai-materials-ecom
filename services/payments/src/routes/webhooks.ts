// POST /v1/webhooks/:provider: public, but nothing is parsed until the signature checks out.
// The route lives in its own scope so its JSON parser can hand over the raw bytes.
import type { ZodApp } from '@platform/http';
import { z } from 'zod';
import type { WebhookService } from '../webhooks';

const MAX_WEBHOOK_BYTES = 256 * 1024;

export async function registerWebhookRoutes(app: ZodApp, webhooks: WebhookService): Promise<void> {
  await app.register(async (scope) => {
    scope.removeContentTypeParser('application/json');
    scope.addContentTypeParser(
      'application/json',
      { parseAs: 'buffer', bodyLimit: MAX_WEBHOOK_BYTES },
      (_request, body, done) => done(null, body),
    );
    (scope as ZodApp).post(
      '/v1/webhooks/:provider',
      {
        config: { auth: { public: true } },
        schema: {
          operationId: 'receiveProviderWebhook',
          tags: ['webhooks'],
          params: z.object({ provider: z.string().max(32) }),
          response: {
            200: z.object({ received: z.literal(true), outcome: z.string() }),
          },
        },
      },
      async (request) => {
        const raw = Buffer.isBuffer(request.body) ? request.body : Buffer.alloc(0);
        const outcome = await webhooks.receive(
          request.params.provider,
          raw,
          request.headers as Record<string, unknown>,
        );
        // Parked events are stored and retried, so the aggregator need not resend them.
        return { received: true as const, outcome };
      },
    );
  });
}
