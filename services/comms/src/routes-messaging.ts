// SMS and WhatsApp routes (docs/design/messaging.md §4): the signed provider webhook, and Ops'
// template registrations. Inbound messages and receipts for staff replies go to the inbox. With
// provider instances (adaptability.md §8, R3-33) the webhook path names the instance, its own
// secret signs it, and its receipts touch only the messages that instance sent.
import { requirePrincipal } from '@platform/authz';
import type { ZodApp } from '@platform/http';
import { AppError, type Clock } from '@platform/kernel';
import type { Db } from '@platform/outbox';
import { and, eq, inArray } from 'drizzle-orm';
import { z } from 'zod';
import { channelDeliveries } from './db/schema';
import type { MessagingProvider, WebhookItem } from './providers';
import type { Inbox } from './inbox';
import type { Registration, Registrations } from './registrations';
import type { PhoneWebhook, SenderSource } from './senders';
import { sentBy } from './status';

const MAX_BYTES = 256 * 1024;

/** Where a receipt may move a delivery: never backwards (receipts can arrive out of order). */
const FROM: Record<'delivered' | 'read' | 'failed', ('sent' | 'delivered' | 'queued')[]> = {
  delivered: ['sent'],
  read: ['sent', 'delivered'],
  failed: ['sent', 'queued'],
};

export interface MessagingRouteDeps {
  db: Db;
  clock: Clock;
  providers: MessagingProvider[];
  /** The senders in force (§8); unset: the providers above, every message their own. */
  senders?: SenderSource | undefined;
  registrations: Registrations;
  /** Takes inbound messages and receipts for staff replies; without it they are acknowledged only. */
  inbox?: Pick<Inbox, 'receive' | 'applyStatus'>;
}

const RegistrationDto = z.object({
  id: z.string(),
  templateKey: z.string(),
  channel: z.enum(['sms', 'whatsapp']),
  templateVersion: z.number().int(),
  provider: z.string(),
  providerRef: z.string(),
  body: z.string(),
  status: z.enum(['submitted', 'approved', 'rejected']),
  reason: z.string().nullable(),
  updatedAt: z.iso.datetime(),
});

const registrationOut = (r: Registration): z.infer<typeof RegistrationDto> => ({
  id: r.id,
  templateKey: r.templateKey,
  channel: r.channel,
  templateVersion: r.templateVersion,
  provider: r.provider,
  providerRef: r.providerRef,
  body: r.body,
  status: r.status,
  reason: r.reason,
  updatedAt: r.updatedAt.toISOString(),
});

export async function registerMessagingRoutes(
  app: ZodApp,
  deps: MessagingRouteDeps,
): Promise<void> {
  const { db, clock } = deps;

  /** Whose webhooks arrive at `/v1/webhooks/messaging/<name>`, by channel. */
  const webhookOf = (name: string): PhoneWebhook => {
    if (deps.senders) return deps.senders.webhook(name);
    const provider = deps.providers.find((p) => p.name === name);
    return provider
      ? {
          sms: { instance: null, messaging: provider },
          whatsapp: { instance: null, messaging: provider },
        }
      : {};
  };

  async function applyStatus(
    item: Extract<WebhookItem, { kind: 'status' }>,
    instance: string | null,
  ) {
    const now = clock.now();
    const updated = await db
      .update(channelDeliveries)
      .set({
        status: item.status,
        updatedAt: now,
        ...(item.status === 'delivered' ? { deliveredAt: now } : {}),
      })
      .where(
        and(
          eq(channelDeliveries.channel, item.channel),
          eq(channelDeliveries.providerMessageId, item.providerMessageId),
          inArray(channelDeliveries.status, FROM[item.status]),
          // §8: only a message this instance (or the environment's provider) sent.
          sentBy([instance]),
        ),
      )
      .returning({ id: channelDeliveries.id });
    return updated.length > 0;
  }

  await app.register(async (scope) => {
    // The signature covers the exact bytes, so the body is kept as a string (M3).
    scope.removeContentTypeParser(['application/json', 'text/plain']);
    scope.addContentTypeParser(
      ['application/json', 'text/plain'],
      { parseAs: 'string', bodyLimit: MAX_BYTES },
      (_request, body, done) => done(null, body),
    );
    (scope as ZodApp).post(
      '/v1/webhooks/messaging/:provider',
      {
        config: { auth: { public: true } },
        schema: {
          operationId: 'receiveMessagingWebhook',
          tags: ['webhooks'],
          params: z.object({ provider: z.string().regex(/^[a-z0-9-]{2,30}$/) }),
          response: { 200: z.object({ received: z.literal(true), applied: z.number().int() }) },
        },
      },
      async (request) => {
        const found = webhookOf(request.params.provider);
        const signers = Object.values(found).flatMap((f) => (f ? [f.messaging] : []));
        const candidates = [...new Set(signers)];
        if (candidates.length === 0) throw new AppError('NOT_FOUND', 404, 'No such provider.');
        const raw = String(request.body ?? '');
        // Each instance verifies with its own secret: one serving SMS and another WhatsApp under
        // one name are told apart by whose signature fits.
        const provider = candidates.find((p) => p.verifyWebhook(raw, request.headers));
        if (!provider) {
          throw new AppError('WEBHOOK_SIGNATURE_INVALID', 401, 'The signature check failed.');
        }
        let items: WebhookItem[];
        try {
          items = provider.parseWebhook(raw);
        } catch {
          throw new AppError('WEBHOOK_INVALID', 400, 'The webhook body is not valid.');
        }
        let applied = 0;
        for (const item of items) {
          const sender = item.kind === 'template' ? undefined : found[item.channel];
          // A receipt or a message for a channel this signer does not serve here is not its own.
          if (item.kind !== 'template' && sender?.messaging !== provider) continue;
          const done =
            item.kind === 'status'
              ? (await applyStatus(item, sender?.instance ?? null)) ||
                ((await deps.inbox?.applyStatus(item)) ?? false)
              : item.kind === 'template'
                ? await deps.registrations.applyDecision(
                    provider.name,
                    item.providerRef,
                    item.status,
                    item.reason,
                  )
                : ((await deps.inbox?.receive(provider, item)) ?? false);
          if (done) applied += 1;
        }
        return { received: true as const, applied };
      },
    );
  });

  app.get(
    '/admin/provider-templates',
    {
      config: { auth: { permission: 'comms:read', kinds: ['staff'] } },
      schema: {
        operationId: 'listProviderTemplates',
        tags: ['messaging'],
        response: { 200: z.object({ registrations: z.array(RegistrationDto) }) },
      },
    },
    async () => ({ registrations: (await deps.registrations.list()).map(registrationOut) }),
  );

  app.post(
    '/admin/provider-templates',
    {
      config: { auth: { permission: 'comms:templates:submit', kinds: ['staff'] } },
      schema: {
        operationId: 'submitProviderTemplate',
        tags: ['messaging'],
        body: z.object({
          templateKey: z.string().regex(/^[a-z][a-z0-9_.]{1,79}$/),
          channel: z.enum(['sms', 'whatsapp']),
          /**
           * The provider to register it at (adaptability.md §8): an instance in force by its name,
           * e.g. before switching to it; unset, the one taking new messages now. Registrations
           * (DLT, Meta) are each provider account's own.
           */
          provider: z
            .string()
            .regex(/^[a-z0-9-]{2,30}$/)
            .optional(),
        }),
        response: { 201: RegistrationDto },
      },
    },
    async (request, reply) => {
      const staff = requirePrincipal(request) as { userId: string };
      const row = await deps.registrations.submit(
        request.body.templateKey,
        request.body.channel,
        staff.userId,
        request.body.provider,
      );
      return reply.code(201).send(registrationOut(row));
    },
  );
}
