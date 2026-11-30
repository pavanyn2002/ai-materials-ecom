// Trades routes (docs/design/services-and-pages.md §4): the public list for Pro and the site, and
// Ops' screens to add trades and classify them (D38).
import { requirePrincipal } from '@platform/authz';
import type { FastifyRequest, ZodApp } from '@platform/http';
import { AppError } from '@platform/kernel';
import { z } from 'zod';
import type { NetworkService } from './service';
import { TRADE_CODE, type VendorTrade } from './vendor-trades';

const PUBLIC = { auth: { public: true }, rateLimit: { max: 240, timeWindow: '1 minute' } } as const;
const OPS_READ = { auth: { permission: 'network:read', kinds: ['staff'] } } as const;
const OPS_MANAGE = { auth: { permission: 'network:manage', kinds: ['staff'] } } as const;
const OPS_CLASSIFY = { auth: { permission: 'network:trades:classify', kinds: ['staff'] } } as const;

const CodeParams = z.object({ code: z.string().regex(TRADE_CODE, 'a trade code') });
const Name = z.string().trim().min(2).max(60);
const Description = z.string().trim().max(300).nullable();
const Position = z.number().int().min(0).max(10_000);

const PublicTrade = z.object({
  code: z.string(),
  name: z.string(),
  description: z.string().nullable(),
});
const OpsTrade = PublicTrade.extend({
  houseKeeping: z.boolean(),
  classifiedNote: z.string().nullable(),
  status: z.enum(['active', 'archived']),
  position: z.number().int(),
  updatedAt: z.string(),
});

const publicOut = (t: VendorTrade) => ({ code: t.code, name: t.name, description: t.description });
const opsOut = (t: VendorTrade) => ({
  ...publicOut(t),
  houseKeeping: t.houseKeeping,
  classifiedNote: t.classifiedNote,
  status: t.status,
  position: t.position,
  updatedAt: t.updatedAt.toISOString(),
});

const actorOf = (request: FastifyRequest) => {
  const principal = requirePrincipal(request);
  if (principal.kind === 'service') throw new AppError('FORBIDDEN', 403, 'Not for services.');
  return { type: principal.kind, id: principal.userId, requestId: request.id };
};

export function registerTradeRoutes(app: ZodApp, network: NetworkService): void {
  const tags = ['network'];

  app.get(
    '/v1/network/trades',
    {
      config: PUBLIC,
      schema: {
        operationId: 'listTradesPublic',
        tags,
        response: { 200: z.object({ trades: z.array(PublicTrade) }) },
      },
    },
    async () => ({ trades: (await network.trades({ active: true })).map(publicOut) }),
  );

  app.get(
    '/admin/network/trades',
    {
      config: OPS_READ,
      schema: {
        operationId: 'listTrades',
        tags,
        response: { 200: z.object({ trades: z.array(OpsTrade) }) },
      },
    },
    async () => ({ trades: (await network.trades()).map(opsOut) }),
  );

  app.post(
    '/admin/network/trades',
    {
      config: OPS_MANAGE,
      schema: {
        operationId: 'createTrade',
        tags,
        body: z.object({
          code: z.string().regex(TRADE_CODE, 'a trade code'),
          name: Name,
          description: Description.optional(),
          position: Position.optional(),
        }),
        response: { 201: OpsTrade },
      },
    },
    async (request, reply) => {
      reply.code(201);
      return opsOut(await network.createTrade(request.body, actorOf(request)));
    },
  );

  app.patch(
    '/admin/network/trades/:code',
    {
      config: OPS_MANAGE,
      schema: {
        operationId: 'updateTrade',
        tags,
        params: CodeParams,
        body: z.object({
          name: Name.optional(),
          description: Description.optional(),
          position: Position.optional(),
          status: z.enum(['active', 'archived']).optional(),
        }),
        response: { 200: OpsTrade },
      },
    },
    async (request) =>
      opsOut(await network.updateTrade(request.params.code, request.body, actorOf(request))),
  );

  app.post(
    '/admin/network/trades/:code/classify',
    {
      config: OPS_CLASSIFY,
      schema: {
        operationId: 'classifyTrade',
        tags,
        params: CodeParams,
        body: z.object({ houseKeeping: z.boolean(), note: z.string().trim().min(10).max(500) }),
        response: { 200: OpsTrade },
      },
    },
    async (request) =>
      opsOut(await network.classifyTrade(request.params.code, request.body, actorOf(request))),
  );
}
