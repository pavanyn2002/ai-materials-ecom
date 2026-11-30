// Price watch and the price-variation term over HTTP (docs/design/price-watch.md §4; TP-07). A
// signed-in person reads a variant's index and keeps their own watches and alerts; another
// person's look absent. A contracted project's vendor proposes or withdraws a term through its
// project permissions, organisation-scoped; the project's customer agrees or declines it. Writes
// are limited per person.
import { Paise, type FastifyRequest, type ZodApp } from '@platform/http';
import { z } from 'zod';
import { actorOf, Id } from './dto';
import { MAX_BAND_BPS, MAX_TERM_LINES } from './price-term-rules';
import type { PriceWatchService, TermView } from './price-watch';
import type { IndexPoint } from './price-watch-rules';
import type { PriceAlert, PriceWatch } from './schema-price-watch';

const perPerson = (request: FastifyRequest) => {
  const principal = request.principal as { userId?: string } | null;
  return principal?.userId ? `price-watch:${principal.userId}` : request.ip;
};
const READ = {
  auth: { authenticated: true, kinds: ['user'] },
  rateLimit: { max: 120, timeWindow: '1 minute', keyGenerator: perPerson },
} as const;
const WRITE = {
  auth: { authenticated: true, kinds: ['user'] },
  rateLimit: { max: 30, timeWindow: '1 minute', keyGenerator: perPerson },
} as const;
const VENDOR_READ = { auth: { permission: 'org:projects:read', orgScoped: true } } as const;
const VENDOR_MANAGE = {
  auth: { permission: 'org:projects:manage', orgScoped: true },
  rateLimit: { max: 30, timeWindow: '1 minute', keyGenerator: perPerson },
} as const;
const tags = ['price-watch'];

const City = z.string().trim().min(2).max(100);
const PointDto = z.object({
  week: z.string(),
  shown: z.boolean().describe('Withheld (false) below the sample floors, with no price'),
  medianPaise: Paise.nullable(),
  orders: z.number().int(),
});
const pointOut = (p: IndexPoint) => ({
  week: p.week,
  shown: p.shown,
  medianPaise: p.shown ? String(p.medianPaise) : null,
  orders: p.orders,
});

const WatchDto = z.object({
  id: z.string(),
  variantId: z.string(),
  title: z.string().nullable(),
  city: z.string(),
  thresholdBps: z.number().int(),
  baselinePaise: Paise.nullable(),
  label: z.string().nullable(),
  status: z.enum(['active', 'stopped']).describe('A stopped watch alerts no more'),
  latest: PointDto.nullable(),
  createdAt: z.iso.datetime(),
});
const watchOut = (
  row: PriceWatch,
  title: string | null = null,
  latest: IndexPoint | null = null,
): z.infer<typeof WatchDto> => ({
  id: row.id,
  variantId: row.variantId,
  title,
  city: row.city,
  thresholdBps: row.thresholdBps,
  baselinePaise: row.baselinePaise === null ? null : String(row.baselinePaise),
  label: row.label,
  status: row.status,
  latest: latest ? pointOut(latest) : null,
  createdAt: row.createdAt.toISOString(),
});

const AlertDto = z.object({
  id: z.string(),
  watchId: z.string(),
  week: z.string(),
  fromPaise: Paise,
  toPaise: Paise,
  changeBps: z.number().int(),
  createdAt: z.iso.datetime(),
  readAt: z.iso.datetime().nullable(),
});
const alertOut = (r: PriceAlert): z.infer<typeof AlertDto> => ({
  id: r.id,
  watchId: r.watchId,
  week: r.week,
  fromPaise: String(r.fromPaise),
  toPaise: String(r.toPaise),
  changeBps: r.changeBps,
  createdAt: r.createdAt.toISOString(),
  readAt: r.readAt?.toISOString() ?? null,
});

const TermLineBody = z.object({
  label: z.string().trim().min(2).max(80),
  variantId: Id('var'),
  quantity: z.number().int().min(1).max(1_000_000),
  unit: z.string().regex(/^[A-Z]{3}$/),
  basePaise: Paise,
});
const TermBody = z.object({
  lines: z.array(TermLineBody).min(1).max(MAX_TERM_LINES),
  bandBps: z.number().int().min(0).max(MAX_BAND_BPS),
});
const TermDto = z.object({
  id: z.string(),
  status: z
    .enum(['proposed', 'agreed', 'declined', 'withdrawn', 'replaced'])
    .describe('Proposed by the vendor, then agreed or declined by the customer'),
  bandBps: z.number().int(),
  proposedAt: z.iso.datetime(),
  decidedAt: z.iso.datetime().nullable(),
  lines: z.array(
    z.object({
      label: z.string(),
      variantId: z.string(),
      quantity: z.number().int(),
      unit: z.string(),
      basePaise: Paise,
      indexPaise: Paise.nullable(),
      indexWeek: z.string().nullable(),
      variation: z
        .object({
          perUnitPaise: z.string().describe('Signed paise: positive owed to the vendor'),
          totalPaise: z.string().describe('Signed paise: positive owed to the vendor'),
          edgePaise: Paise.nullable(),
        })
        .nullable(),
    }),
  ),
  totalPaise: z.string().describe('Signed paise: positive owed to the vendor'),
});
const TermsDto = z.object({ enabled: z.boolean(), terms: z.array(TermDto) });
const termOut = (v: TermView): z.infer<typeof TermDto> => ({
  id: v.id,
  status: v.status,
  bandBps: v.bandBps,
  proposedAt: v.proposedAt.toISOString(),
  decidedAt: v.decidedAt?.toISOString() ?? null,
  lines: v.lines.map((l) => ({
    label: l.label,
    variantId: l.variantId,
    quantity: l.quantity,
    unit: l.unit,
    basePaise: String(l.basePaise),
    indexPaise: l.indexPaise === null ? null : String(l.indexPaise),
    indexWeek: l.indexWeek,
    variation: l.variation
      ? {
          perUnitPaise: String(l.variation.perUnitPaise),
          totalPaise: String(l.variation.totalPaise),
          edgePaise: l.variation.edgePaise === null ? null : String(l.variation.edgePaise),
        }
      : null,
  })),
  totalPaise: String(v.totalPaise),
});
const termsOut = (r: { enabled: boolean; terms: TermView[] }) => ({
  enabled: r.enabled,
  terms: r.terms.map(termOut),
});

export function registerPriceWatchRoutes(
  app: ZodApp,
  deps: { priceWatch: PriceWatchService },
): void {
  const { priceWatch } = deps;

  app.get(
    '/v1/commerce/price-history',
    {
      config: READ,
      schema: {
        operationId: 'priceHistory',
        tags,
        querystring: z.object({
          variantId: Id('var'),
          city: City,
          weeks: z.coerce.number().int().min(1).max(104).default(26),
        }),
        response: { 200: z.object({ points: z.array(PointDto) }) },
      },
    },
    async (request) => {
      const { variantId, city, weeks } = request.query;
      return { points: (await priceWatch.history(variantId, city, weeks)).map(pointOut) };
    },
  );

  app.get(
    '/v1/price-watches',
    {
      config: READ,
      schema: {
        operationId: 'myPriceWatches',
        tags,
        response: { 200: z.object({ watches: z.array(WatchDto), alerts: z.array(AlertDto) }) },
      },
    },
    async (request) => {
      const userId = actorOf(request).id;
      const [watches, alerts] = await Promise.all([
        priceWatch.watchesOf(userId),
        priceWatch.alertsOf(userId),
      ]);
      return {
        watches: watches.map((x) => watchOut(x.watch, x.title, x.latest)),
        alerts: alerts.map(alertOut),
      };
    },
  );
  app.post(
    '/v1/price-watches',
    {
      config: WRITE,
      schema: {
        operationId: 'startPriceWatch',
        tags,
        /** 409 `PRICE_WATCH_OFF`, `WATCH_EXISTS`, `WATCH_LIMIT`; 422 `WATCH_INVALID`. */
        body: z.object({
          variantId: Id('var'),
          city: City,
          thresholdBps: z.number().int().min(100).max(5000),
          label: z.string().trim().min(1).max(120).nullish(),
        }),
        response: { 201: WatchDto },
      },
    },
    async (request, reply) => {
      const actor = actorOf(request);
      return reply.code(201).send(watchOut(await priceWatch.watch(actor.id, request.body, actor)));
    },
  );
  app.post(
    '/v1/price-watches/:id/stop',
    {
      config: WRITE,
      schema: {
        operationId: 'stopPriceWatch',
        tags,
        params: z.object({ id: Id('pwt') }),
        response: { 200: WatchDto },
      },
    },
    async (request) => {
      const actor = actorOf(request);
      return watchOut(await priceWatch.stop(actor.id, request.params.id, actor));
    },
  );
  app.post(
    '/v1/price-watches/alerts/:id/read',
    {
      config: WRITE,
      schema: {
        operationId: 'readPriceAlert',
        tags,
        params: z.object({ id: Id('pwa') }),
        response: { 200: AlertDto },
      },
    },
    async (request) => alertOut(await priceWatch.markRead(actorOf(request).id, request.params.id)),
  );

  // ---- The price-variation term ----
  const customer = (request: FastifyRequest) => ({
    kind: 'customer' as const,
    userId: actorOf(request).id,
  });
  app.get(
    '/v1/projects/:projectId/price-term',
    {
      config: READ,
      schema: {
        operationId: 'myProjectPriceTerm',
        tags,
        params: z.object({ projectId: Id('prj') }),
        response: { 200: TermsDto },
      },
    },
    async (request) =>
      termsOut(await priceWatch.termsOf(request.params.projectId, customer(request))),
  );
  for (const [path, decision, operationId] of [
    ['agree', 'agreed', 'agreeProjectPriceTerm'],
    ['decline', 'declined', 'declineProjectPriceTerm'],
  ] as const) {
    app.post(
      `/v1/projects/:projectId/price-term/${path}`,
      {
        config: WRITE,
        schema: {
          operationId,
          tags,
          params: z.object({ projectId: Id('prj') }),
          /** 409 `PRICE_TERMS_OFF`, `NO_TERM_OPEN`. */
          response: { 200: TermsDto },
        },
      },
      async (request) => {
        const who = customer(request);
        await priceWatch.decide(request.params.projectId, who, decision, actorOf(request));
        return termsOut(await priceWatch.termsOf(request.params.projectId, who));
      },
    );
  }

  const VendorParams = z.object({ orgId: Id('org'), projectId: Id('prj') });
  app.get(
    '/v1/orgs/:orgId/projects/:projectId/price-term',
    {
      config: VENDOR_READ,
      schema: {
        operationId: 'vendorProjectPriceTerm',
        tags,
        params: VendorParams,
        response: { 200: TermsDto },
      },
    },
    async (request) =>
      termsOut(
        await priceWatch.termsOf(request.params.projectId, {
          kind: 'vendor',
          orgId: request.params.orgId,
        }),
      ),
  );
  app.post(
    '/v1/orgs/:orgId/projects/:projectId/price-term',
    {
      config: VENDOR_MANAGE,
      schema: {
        operationId: 'proposeProjectPriceTerm',
        tags,
        params: VendorParams,
        /** 409 `PRICE_TERMS_OFF`, `PROJECT_NOT_CONTRACTED`, `TERM_OPEN`; 422 `TERM_INVALID`. */
        body: TermBody,
        response: { 200: TermsDto },
      },
    },
    async (request) => {
      const { orgId, projectId } = request.params;
      await priceWatch.propose(
        orgId,
        projectId,
        {
          bandBps: request.body.bandBps,
          lines: request.body.lines.map((l) => ({ ...l, basePaise: BigInt(l.basePaise) })),
        },
        actorOf(request),
      );
      return termsOut(await priceWatch.termsOf(projectId, { kind: 'vendor', orgId }));
    },
  );
  app.post(
    '/v1/orgs/:orgId/projects/:projectId/price-term/withdraw',
    {
      config: VENDOR_MANAGE,
      schema: {
        operationId: 'withdrawProjectPriceTerm',
        tags,
        params: VendorParams,
        /** 409 `PRICE_TERMS_OFF`, `NO_TERM_OPEN`. */
        response: { 200: TermsDto },
      },
    },
    async (request) => {
      const { orgId, projectId } = request.params;
      const who = { kind: 'vendor' as const, orgId };
      await priceWatch.decide(projectId, who, 'withdrawn', actorOf(request));
      return termsOut(await priceWatch.termsOf(projectId, who));
    },
  );
}
