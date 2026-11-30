// A private quotation over HTTP (docs/design/rate-agreements.md A2; plan TD-27): a member who
// prepares a business's purchases asks one supplier the business joined for a quote. It is an RFQ
// owned by the business (rfqs.md R12: its members read it, compare its bid, ask approval and order
// it as any of its RFQs), seen and bid on by that supplier alone. Carries an Idempotency-Key.
import { idempotent, storedResult } from '@platform/db-kit';
import {
  IdempotencyHeaders,
  idempotencyKeyOf,
  type FastifyRequest,
  type ZodApp,
} from '@platform/http';
import type { Clock } from '@platform/kernel';
import type { Db, Tx } from '@platform/outbox';
import { z } from 'zod';
import type { SettingsReader } from '../settings';
import { actorOf, Id } from './dto';
import { RATE_AGREEMENT_WRITES } from './rate-agreement-settings';
import type { PreparedRfq, Rfqs } from './rfqs';
import type { RfqBody, RfqDto } from './routes-rfqs';
import type { Rfq } from './schema-rfqs';
import type { SupplierLinks } from './supplier-links';

const PREPARE = {
  auth: { permission: 'org:purchases:prepare', kinds: ['user'], orgScoped: true },
} as const;

export function registerPrivateQuoteRoutes(
  app: ZodApp,
  deps: {
    db: Db;
    clock: Clock;
    rfqs: Rfqs;
    links: SupplierLinks;
    settings: SettingsReader;
    newRfqOut: (rfq: Rfq, prepared: PreparedRfq) => z.infer<typeof RfqDto>;
    rfqDto: typeof RfqDto;
    rfqBody: typeof RfqBody;
  },
): void {
  const { db, clock, rfqs, links, settings } = deps;
  const rateLimit = {
    max: () => settings.at(RATE_AGREEMENT_WRITES),
    timeWindow: '1 hour',
    keyGenerator: (request: FastifyRequest) => {
      const principal = request.principal as { userId?: string } | null;
      return principal?.userId ? `rate-agreements:${principal.userId}` : request.ip;
    },
  };

  app.post(
    '/v1/orgs/:orgId/suppliers/:linkId/quote-requests',
    {
      config: { ...PREPARE, rateLimit },
      schema: {
        operationId: 'askSupplierQuote',
        tags: ['rfqs', 'suppliers'],
        params: z.object({ orgId: Id('org'), linkId: Id('csl') }),
        headers: IdempotencyHeaders,
        /**
         * A2: an RFQ of the business asked of this supplier alone (`privateSellerOrgId`). 409
         * `SUPPLIER_NOT_ACTIVE` while it has not joined or the link ended; 422 `RFQ_INVALID`,
         * `SKU_UNKNOWN` as any RFQ.
         */
        body: deps.rfqBody,
        response: { 201: deps.rfqDto },
      },
    },
    async (request, reply) => {
      const { orgId, linkId } = request.params;
      const actor = actorOf(request);
      const scope = `askSupplierQuote:${actor.id}:${linkId}`;
      const key = idempotencyKeyOf(request);
      const replayed = await storedResult<z.infer<typeof RfqDto>>(db, {
        scope,
        key,
        request: request.body,
      });
      if (replayed) return reply.code(201).send(replayed.body);
      const link = await links.activeOf(orgId, linkId);
      const prepared = await rfqs.preparePrivate(actor.id, orgId, link.sellerOrgId, request.body);
      const result = await idempotent(
        db,
        { scope, key, request: request.body, clock },
        async (tx) => {
          // A2: the link may have ended since it was read; its end closes open private quotes.
          await links.assertActiveIn(tx as Tx, orgId, linkId);
          const rfq = await rfqs.commit(tx, prepared, actor);
          return { status: 201, body: deps.newRfqOut(rfq, prepared) };
        },
      );
      return reply.code(201).send(result.body);
    },
  );
}
