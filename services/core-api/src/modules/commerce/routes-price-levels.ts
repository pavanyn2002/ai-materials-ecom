// Supplier price levels over HTTP (docs/design/price-levels.md §4; TD-28). A seller's own
// ladders, organisation-scoped: its members read them (`org:orders:read`) and those who manage its
// offers set and delete them (`org:offers:manage`). Another seller's ladder is never found (404).
// Reads and writes are limited per person.
import type { FastifyRequest, ZodApp } from '@platform/http';
import { z } from 'zod';
import { actorOf, Id } from './dto';
import { LadderBody, LadderDto, ladderOut, PriceLevelsDto } from './price-level-dto';
import type { PriceLevels } from './price-levels';

const perPerson = (request: FastifyRequest) => {
  const principal = request.principal as { userId?: string } | null;
  return principal?.userId ? `price-levels:${principal.userId}` : request.ip;
};
const READ = {
  auth: { permission: 'org:orders:read', orgScoped: true },
  rateLimit: { max: 120, timeWindow: '1 minute', keyGenerator: perPerson },
} as const;
const MANAGE = {
  auth: { permission: 'org:offers:manage', orgScoped: true },
  rateLimit: { max: 30, timeWindow: '1 minute', keyGenerator: perPerson },
} as const;
const tags = ['price-levels'];

const OrgParams = z.object({ orgId: Id('org') });

export function registerPriceLevelRoutes(app: ZodApp, deps: { priceLevels: PriceLevels }): void {
  const { priceLevels } = deps;

  app.get(
    '/v1/orgs/:orgId/price-levels',
    {
      config: READ,
      schema: {
        operationId: 'sellerPriceLevels',
        tags,
        params: OrgParams,
        response: { 200: PriceLevelsDto },
      },
    },
    async (request) => {
      const { orgId } = request.params;
      const [ladders, offered] = await Promise.all([
        priceLevels.ladders(orgId),
        priceLevels.offered(orgId),
      ]);
      return {
        ladders: ladders.map((l) => ladderOut(l, offered)),
        offered,
        settings: priceLevels.limits(),
      };
    },
  );

  app.put(
    '/v1/orgs/:orgId/price-levels',
    {
      config: MANAGE,
      schema: {
        operationId: 'setSellerPriceLevel',
        tags,
        params: OrgParams,
        body: LadderBody,
        response: { 200: LadderDto },
      },
    },
    async (request) => {
      const { orgId } = request.params;
      const body = request.body;
      const slabs = body.slabs.map((s) => ({ ...s, minSpendPaise: BigInt(s.minSpendPaise) }));
      const saved = await priceLevels.set(
        orgId,
        body.scope === 'product'
          ? { scope: 'product', productId: body.productId, slabs, version: body.version }
          : { scope: 'brand', brand: body.brand, slabs, version: body.version },
        actorOf(request),
      );
      return ladderOut(saved, await priceLevels.offered(orgId));
    },
  );

  app.delete(
    '/v1/orgs/:orgId/price-levels/:ladderId',
    {
      config: MANAGE,
      schema: {
        operationId: 'deleteSellerPriceLevel',
        tags,
        params: OrgParams.extend({ ladderId: Id('plv') }),
        querystring: z.object({ version: z.coerce.number().int().min(1) }),
        response: { 204: z.null() },
      },
    },
    async (request, reply) => {
      await priceLevels.remove(
        request.params.orgId,
        request.params.ladderId,
        request.query.version,
        actorOf(request),
      );
      return reply.code(204).send(null);
    },
  );
}
