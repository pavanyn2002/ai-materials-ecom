// Seller Hub's integration routes (docs/design/seller-api.md §4.3): webhook endpoints, deliveries
// and replays, and the Tally bridge. Owners only (`org:integrations:manage`), organisation-scoped;
// a seller sees only its own (W4).
import { requirePrincipal } from '@platform/authz';
import { IsoDate, type FastifyRequest, type ZodApp } from '@platform/http';
import { AppError, type Clock } from '@platform/kernel';
import { z } from 'zod';
import {
  AttemptDto,
  attemptOut,
  DeliveryDto,
  deliveryOut,
  endpointOut,
  Id,
  TallyImportDto,
  WebhookEndpointDto,
} from './dto';
import type { Actor } from './ports';
import { DELIVERY_STATUSES, ENDPOINT_STATUSES, type TallyImport } from './schema';
import type { Tally } from './tally';
import { EXPORT_PARTS, LedgersBody, type ExportPart } from './tally-vouchers';
import { MAX_IMPORT_CHARS, type PreviewRow } from './tally-import-rules';
import { WEBHOOK_TYPES } from './webhook-rules';
import type { Webhooks } from './webhooks';

const MANAGE = { auth: { permission: 'org:integrations:manage', orgScoped: true } } as const;
/**
 * R2-70 (SEL-1): a test ping or a replay joins every seller's delivery queue, so a seller sends
 * at most 10 a minute of them.
 */
const SEND = {
  ...MANAGE,
  rateLimit: {
    max: 10,
    timeWindow: '1 minute',
    keyGenerator: (request: FastifyRequest) => {
      const { orgId } = (request.params ?? {}) as { orgId?: string };
      return orgId ? `webhook-send:${orgId}` : request.ip;
    },
  },
} as const;
const webhookTags = ['webhooks'];
const tallyTags = ['tally'];

const OrgParams = z.object({ orgId: Id('org') });
const EndpointParams = OrgParams.extend({ endpointId: Id('whe') });
const DeliveryParams = OrgParams.extend({ deliveryId: Id('whd') });
const ImportParams = OrgParams.extend({ importId: Id('tim') });
const Events = z.array(z.enum(WEBHOOK_TYPES)).min(1).max(WEBHOOK_TYPES.length);
const Url = z.string().trim().min(9).max(500);
const Description = z.string().trim().max(100).nullable().optional();

const IssuedDto = z.object({
  endpoint: WebhookEndpointDto,
  /** The signing secret, shown this once (W2). */
  secret: z.string(),
});

function actorOf(request: FastifyRequest): Actor {
  const principal = requirePrincipal(request);
  if (principal.kind !== 'user') throw new AppError('FORBIDDEN', 403, 'People only.');
  return { type: 'user', id: principal.userId, requestId: request.id };
}

const importOut = (row: TallyImport): z.infer<typeof TallyImportDto> => ({
  id: row.id,
  locationId: row.locationId,
  format: row.format,
  applyPrices: row.applyPrices,
  status: row.status,
  observedAt: row.observedAt.toISOString(),
  rows: row.rows as PreviewRow[],
  results: (row.results as z.infer<typeof TallyImportDto>['results']) ?? null,
  createdAt: row.createdAt.toISOString(),
  expiresAt: row.expiresAt.toISOString(),
  appliedAt: row.appliedAt?.toISOString() ?? null,
});

export function registerSellerHubIntegrationRoutes(
  app: ZodApp,
  deps: { webhooks: Webhooks; tally: Tally; clock: Clock },
): void {
  const { webhooks, tally, clock } = deps;
  const out = async (endpoints: Awaited<ReturnType<Webhooks['endpoints']['list']>>) => {
    const last = await webhooks.endpoints.lastDeliveries(endpoints.map((e) => e.id));
    const now = clock.now();
    return endpoints.map((e) => endpointOut(e, last.get(e.id), now));
  };

  app.get(
    '/v1/orgs/:orgId/webhooks',
    {
      config: MANAGE,
      schema: {
        operationId: 'sellerWebhooks',
        tags: webhookTags,
        params: OrgParams,
        response: {
          200: z.object({ endpoints: z.array(WebhookEndpointDto), types: z.array(z.string()) }),
        },
      },
    },
    async (request) => ({
      endpoints: await out(await webhooks.endpoints.list(request.params.orgId)),
      types: [...WEBHOOK_TYPES],
    }),
  );

  app.post(
    '/v1/orgs/:orgId/webhooks',
    {
      config: MANAGE,
      schema: {
        operationId: 'createSellerWebhook',
        tags: webhookTags,
        params: OrgParams,
        body: z.object({ url: Url, events: Events, description: Description }),
        response: { 201: IssuedDto },
      },
    },
    async (request, reply) => {
      const made = await webhooks.endpoints.create(
        request.params.orgId,
        request.body,
        actorOf(request),
      );
      return reply.code(201).send({
        endpoint: endpointOut(made.endpoint, undefined, clock.now()),
        secret: made.secret,
      });
    },
  );

  app.put(
    '/v1/orgs/:orgId/webhooks/:endpointId',
    {
      config: MANAGE,
      schema: {
        operationId: 'updateSellerWebhook',
        tags: webhookTags,
        params: EndpointParams,
        body: z
          .object({
            url: Url.optional(),
            events: Events.optional(),
            description: Description,
            status: z.enum(ENDPOINT_STATUSES).optional(),
          })
          .refine((b) => Object.keys(b).length > 0, 'Change something.'),
        response: { 200: WebhookEndpointDto },
      },
    },
    async (request) => {
      const row = await webhooks.endpoints.update(
        request.params.orgId,
        request.params.endpointId,
        request.body,
        actorOf(request),
      );
      return (await out([row]))[0]!;
    },
  );

  app.post(
    '/v1/orgs/:orgId/webhooks/:endpointId/rotate-secret',
    {
      config: MANAGE,
      schema: {
        operationId: 'rotateSellerWebhookSecret',
        tags: webhookTags,
        params: EndpointParams,
        response: { 200: IssuedDto },
      },
    },
    async (request) => {
      const made = await webhooks.endpoints.rotateSecret(
        request.params.orgId,
        request.params.endpointId,
        actorOf(request),
      );
      return { endpoint: (await out([made.endpoint]))[0]!, secret: made.secret };
    },
  );

  app.delete(
    '/v1/orgs/:orgId/webhooks/:endpointId',
    {
      config: MANAGE,
      schema: {
        operationId: 'deleteSellerWebhook',
        tags: webhookTags,
        params: EndpointParams,
        response: { 204: z.null() },
      },
    },
    async (request, reply) => {
      await webhooks.endpoints.remove(
        request.params.orgId,
        request.params.endpointId,
        actorOf(request),
      );
      return reply.code(204).send(null);
    },
  );

  app.post(
    '/v1/orgs/:orgId/webhooks/:endpointId/test',
    {
      config: SEND,
      schema: {
        operationId: 'testSellerWebhook',
        tags: webhookTags,
        params: EndpointParams,
        response: { 201: DeliveryDto },
      },
    },
    async (request, reply) =>
      reply
        .code(201)
        .send(
          deliveryOut(
            await webhooks.endpoints.test(
              request.params.orgId,
              request.params.endpointId,
              actorOf(request),
            ),
          ),
        ),
  );

  app.get(
    '/v1/orgs/:orgId/webhooks/deliveries',
    {
      config: MANAGE,
      schema: {
        operationId: 'sellerWebhookDeliveries',
        tags: webhookTags,
        params: OrgParams,
        querystring: z.object({
          endpointId: Id('whe').optional(),
          status: z.enum(DELIVERY_STATUSES).optional(),
        }),
        response: { 200: z.object({ deliveries: z.array(DeliveryDto) }) },
      },
    },
    async (request) => ({
      deliveries: (await webhooks.deliveries.list(request.params.orgId, request.query)).map(
        deliveryOut,
      ),
    }),
  );

  app.get(
    '/v1/orgs/:orgId/webhooks/deliveries/:deliveryId',
    {
      config: MANAGE,
      schema: {
        operationId: 'sellerWebhookDelivery',
        tags: webhookTags,
        params: DeliveryParams,
        response: {
          200: z.object({
            delivery: DeliveryDto,
            payload: z.record(z.string(), z.unknown()),
            attempts: z.array(AttemptDto),
          }),
        },
      },
    },
    async (request) => {
      const { delivery, attempts } = await webhooks.deliveries.get(
        request.params.orgId,
        request.params.deliveryId,
      );
      return {
        delivery: deliveryOut(delivery),
        payload: delivery.payload,
        attempts: attempts.map(attemptOut),
      };
    },
  );

  app.post(
    '/v1/orgs/:orgId/webhooks/deliveries/:deliveryId/replay',
    {
      config: SEND,
      schema: {
        operationId: 'replaySellerWebhookDelivery',
        tags: webhookTags,
        params: DeliveryParams,
        response: { 200: DeliveryDto },
      },
    },
    async (request) =>
      deliveryOut(
        await webhooks.deliveries.replay(
          request.params.orgId,
          request.params.deliveryId,
          actorOf(request),
        ),
      ),
  );

  // ---- Tally ------------------------------------------------------------------------------

  const SettingsDto = z.object({
    companyName: z.string().nullable(),
    ledgers: LedgersBody,
    saved: z.boolean(),
  });

  app.get(
    '/v1/orgs/:orgId/tally/settings',
    {
      config: MANAGE,
      schema: {
        operationId: 'sellerTallySettings',
        tags: tallyTags,
        params: OrgParams,
        response: { 200: SettingsDto },
      },
    },
    async (request) => tally.settings(request.params.orgId),
  );

  app.put(
    '/v1/orgs/:orgId/tally/settings',
    {
      config: MANAGE,
      schema: {
        operationId: 'saveSellerTallySettings',
        tags: tallyTags,
        params: OrgParams,
        body: z.object({
          companyName: z
            .string()
            .trim()
            .max(100)
            .regex(/^[^\p{Cc}]*$/u, 'no control characters')
            .nullable(),
          ledgers: LedgersBody,
        }),
        response: { 200: SettingsDto },
      },
    },
    async (request) =>
      tally.saveSettings(
        request.params.orgId,
        { companyName: request.body.companyName || null, ledgers: request.body.ledgers },
        actorOf(request),
      ),
  );

  app.get(
    '/v1/orgs/:orgId/tally/export',
    {
      config: MANAGE,
      schema: {
        operationId: 'sellerTallyExport',
        tags: tallyTags,
        params: OrgParams,
        querystring: z.object({
          from: IsoDate,
          to: IsoDate,
          /** Comma-separated parts; all of them when left out. */
          include: z
            .string()
            .regex(/^[a-z]+(,[a-z]+)*$/)
            .optional(),
        }),
        response: {
          200: z.object({
            fileName: z.string(),
            xml: z.string(),
            counts: z.object({
              sales: z.number().int(),
              counter: z.number().int(),
              creditNotes: z.number().int(),
              deductions: z.number().int(),
              payouts: z.number().int(),
            }),
            warnings: z.array(z.string()),
          }),
        },
      },
    },
    async (request) => {
      const asked = request.query.include?.split(',') ?? [...EXPORT_PARTS];
      const unknown = asked.filter((p) => !(EXPORT_PARTS as readonly string[]).includes(p));
      if (unknown.length > 0) {
        throw new AppError('PARTS_INVALID', 422, `Unknown parts: ${unknown.join(', ')}.`);
      }
      return tally.export(request.params.orgId, {
        from: request.query.from,
        to: request.query.to,
        include: asked as ExportPart[],
      });
    },
  );

  app.post(
    '/v1/orgs/:orgId/tally/imports',
    {
      config: MANAGE,
      bodyLimit: MAX_IMPORT_CHARS * 3,
      schema: {
        operationId: 'previewSellerTallyImport',
        tags: tallyTags,
        params: OrgParams,
        body: z.object({
          locationId: Id('slo'),
          format: z.enum(['xml', 'csv']),
          content: z.string().min(1).max(MAX_IMPORT_CHARS),
          applyPrices: z.boolean().default(false),
          /**
           * offers.md §3.1: when the stock summary was taken in Tally; the upload's time if left
           * out. A row older than its offer's stock when applied is not applied.
           */
          observedAt: z.iso.datetime({ offset: true }).optional(),
        }),
        response: { 201: TallyImportDto },
      },
    },
    async (request, reply) => {
      const { observedAt, ...input } = request.body;
      const preview = await tally.preview(
        request.params.orgId,
        { ...input, observedAt: observedAt === undefined ? undefined : new Date(observedAt) },
        actorOf(request),
      );
      return reply.code(201).send(importOut(preview));
    },
  );

  app.get(
    '/v1/orgs/:orgId/tally/imports/:importId',
    {
      config: MANAGE,
      schema: {
        operationId: 'sellerTallyImport',
        tags: tallyTags,
        params: ImportParams,
        response: { 200: TallyImportDto },
      },
    },
    async (request) => importOut(await tally.get(request.params.orgId, request.params.importId)),
  );

  app.post(
    '/v1/orgs/:orgId/tally/imports/:importId/apply',
    {
      config: MANAGE,
      schema: {
        operationId: 'applySellerTallyImport',
        tags: tallyTags,
        params: ImportParams,
        response: { 200: TallyImportDto },
      },
    },
    async (request) =>
      importOut(await tally.apply(request.params.orgId, request.params.importId, actorOf(request))),
  );
}
