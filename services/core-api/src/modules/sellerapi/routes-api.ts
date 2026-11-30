// The seller API (docs/design/seller-api.md §4.2): `/seller-api/v1`, for sellers' API keys only
// (K3). Every route takes the organisation from the key, never from the request (K2), counts
// against the key's rate limit (Q4), and needs its scope. Stock and price batches take an
// Idempotency-Key and each item's observation time (offers.md §3.1, TD-08a).
import { requireApiKey, type Permission } from '@platform/authz';
import { idempotent, storedResult } from '@platform/db-kit';
import {
  IdempotencyHeaders,
  idempotencyKeyOf,
  type FastifyReply,
  type FastifyRequest,
  type ZodApp,
} from '@platform/http';
import { AppError, type Clock } from '@platform/kernel';
import type { Db, Tx } from '@platform/outbox';
import { z } from 'zod';
import {
  BATCH_MAX,
  createRateLimiter,
  decodeCursor,
  DEFAULT_LIMIT,
  MAX_LIMIT,
  pageOf,
  staleMessage,
} from './api-rules';
import {
  ApiOfferDto,
  apiOfferOut,
  ApiOrderDto,
  apiOrderOut,
  Id,
  ItemResultDto,
  PriceItem,
  StockItem,
} from './dto';
import type { Actor, ApiOffer, OfferChange, PreparedSet, SellerApiPorts, SetResult } from './ports';

const tags = ['seller-api'];
const keyRoute = (permission: Permission) => ({ auth: { permission, kinds: ['apiKey'] } }) as const;

const Limit = z.coerce.number().int().min(1).max(MAX_LIMIT).optional();
const Cursor = z.string().max(200).optional();
const UpdatedSince = z.iso.datetime({ offset: true }).optional();
const page = <T extends z.ZodType>(item: T, name: string) =>
  z.object({ [name]: z.array(item), nextCursor: z.string().nullable() });

const notFound = (what: string) => new AppError('NOT_FOUND', 404, `No such ${what}.`);

type ItemResult = z.infer<typeof ItemResultDto>;
const BatchDto = z.object({ results: z.array(ItemResultDto) });
type Batch = z.infer<typeof BatchDto>;

/** A date the request gives, as the services take it. */
const dateOf = (iso: string | undefined) => (iso === undefined ? undefined : new Date(iso));

/** An item's answer from its set: `stale_ignored` names the term kept out and why (§3.1). */
function itemResult(index: number, offerId: string, done: SetResult): ItemResult {
  if (!done.stale) return { index, offerId, outcome: done.outcome, code: null, message: null };
  return {
    index,
    offerId,
    outcome: 'stale_ignored',
    code: done.stale.term === 'stock' ? 'STOCK_STALE' : 'PRICE_STALE',
    message: staleMessage(done.stale, done.outcome === 'updated'),
    newerAt: done.stale.newerAt.toISOString(),
  };
}

/** An item naming its offer by id, or by SKU and location code. */
interface OfferRef {
  offerId?: string | undefined;
  sku?: string | undefined;
  locationCode?: string | undefined;
}

/** An item with its offer's save prepared, or its answer already known. */
type Planned = { index: number; offerId: string; set: PreparedSet };
type Plan = Planned | { index: number; failed: ItemResult };

const notFoundItem = (index: number): ItemResult => ({
  index,
  offerId: null,
  outcome: 'failed',
  code: 'NOT_FOUND',
  message: 'No such offer.',
});

/** Postgres' deadlock and lock-timeout codes: another writer held the offer; retry the item. */
const LOCK_CODES = new Set(['40P01', '55P03']);
const pgCode = (error: unknown) =>
  ((error as { cause?: { code?: string } }).cause ?? (error as { code?: string })).code;

/**
 * An item Commerce refused (its AppError) or whose offer was held by another writer (its savepoint
 * rolled back, the batch goes on: `OFFER_BUSY`); anything else fails the whole batch.
 */
function refusedItem(index: number, offerId: string, error: unknown): ItemResult {
  if (error instanceof AppError && error.status < 500) {
    return { index, offerId, outcome: 'failed', code: error.code, message: error.message };
  }
  if (LOCK_CODES.has(pgCode(error) ?? '')) {
    const message = 'Another change held this offer; send the item again.';
    return { index, offerId, outcome: 'failed', code: 'OFFER_BUSY', message };
  }
  throw error;
}

export function registerSellerApiRoutes(
  app: ZodApp,
  deps: {
    db: Db;
    ports: SellerApiPorts;
    clock: Clock;
    requestsPerMinute?: number | undefined;
  },
): void {
  const { ports, db, clock } = deps;
  const limiter = createRateLimiter({ clock: deps.clock, limit: deps.requestsPerMinute });

  /**
   * Q4: 300 requests a minute per key, its standing in the headers of every answer. After the
   * authz hook (added before any route), so the key is known.
   */
  app.addHook('onRequest', async (request: FastifyRequest, reply: FastifyReply) => {
    const key = request.apiKey;
    if (!key || !request.routeOptions.url?.startsWith('/seller-api/')) return;
    const decision = limiter.take(key.keyId);
    reply.header('x-ratelimit-limit', String(decision.limit));
    reply.header('x-ratelimit-remaining', String(decision.remaining));
    reply.header('x-ratelimit-reset', String(decision.resetSeconds));
    if (!decision.allowed) {
      reply.header('retry-after', String(decision.resetSeconds));
      throw new AppError(
        'RATE_LIMITED',
        429,
        `Too many requests. Try again in ${decision.resetSeconds} seconds.`,
        {
          retryAfterSeconds: decision.resetSeconds,
        },
      );
    }
  });

  const keyOf = (request: FastifyRequest) => {
    const key = requireApiKey(request);
    const actor: Actor = { type: 'service', id: key.keyId, requestId: request.id };
    return { orgId: key.orgId, actor };
  };

  /** An item's offer: by id, or by SKU and location code; another seller's is absent (K2). */
  const offerFor = async (orgId: string, item: OfferRef): Promise<ApiOffer | undefined> =>
    item.offerId
      ? ports.offers.get(orgId, item.offerId)
      : ports.offers.bySku(orgId, item.sku!, item.locationCode!);

  /**
   * Before the batch's transaction (offers.md §3.1): each item's offer found and its save
   * prepared (every read made now, so the transaction never waits on the pool while it holds row
   * locks); an item with no offer, or one Commerce refuses already, is answered here.
   */
  async function planEach<I extends OfferRef>(orgId: string, items: readonly I[]) {
    const plans: Plan[] = [];
    for (const [index, item] of items.entries()) {
      const offer = await offerFor(orgId, item);
      if (!offer) {
        plans.push({ index, failed: notFoundItem(index) });
        continue;
      }
      try {
        const set = await ports.offers.prepareSet(orgId, offer.id, 'api');
        plans.push({ index, offerId: offer.id, set });
      } catch (error) {
        plans.push({ index, failed: refusedItem(index, offer.id, error) });
      }
    }
    return plans;
  }

  /**
   * Each item its own save (K5) under its own savepoint of the batch's transaction, so a refused
   * item rolls back alone. The offers are locked in their id order, as the counter locks a bill's
   * (seller-pos.md P4), so two batches and a bill never wait on each other in a circle; the
   * outcomes are reported by the items' places in the request.
   */
  async function setEach<I extends OfferRef>(
    tx: Tx,
    actor: Actor,
    items: readonly I[],
    plans: readonly Plan[],
    change: (item: I) => OfferChange,
  ): Promise<Batch> {
    const results = new Map<number, ItemResult>();
    for (const plan of plans) if ('failed' in plan) results.set(plan.index, plan.failed);
    const ordered = plans
      .filter((plan): plan is Planned => 'set' in plan)
      .sort((a, b) => a.offerId.localeCompare(b.offerId) || a.index - b.index);
    for (const plan of ordered) {
      try {
        const done = await tx.transaction((sp) =>
          plan.set(sp as Tx, change(items[plan.index]!), actor),
        );
        results.set(plan.index, itemResult(plan.index, plan.offerId, done));
      } catch (error) {
        results.set(plan.index, refusedItem(plan.index, plan.offerId, error));
      }
    }
    return { results: [...results.values()].sort((a, b) => a.index - b.index) };
  }

  /**
   * offers.md §3.1, ADR-0023: a batch once per Idempotency-Key. Its items' saves, the API
   * connector's run and the stored answer commit together; a replay answers the first result and
   * changes nothing again, and the same key with another batch is 422 `IDEMPOTENCY_KEY_REUSED`.
   * `prepare` runs before the transaction (only when the batch is not a replay) and gives the
   * work to do in it.
   */
  async function batchOnce(
    request: FastifyRequest,
    operation: string,
    orgId: string,
    prepare: () => Promise<(tx: Tx) => Promise<Batch>>,
  ): Promise<Batch> {
    const scope = `${operation}:${orgId}`;
    const key = idempotencyKeyOf(request);
    const earlier = await storedResult<Batch>(db, { scope, key, request: request.body });
    if (earlier) return earlier.body;
    const run = await prepare();
    const done = await idempotent(db, { scope, key, request: request.body, clock }, async (tx) => {
      const body = await run(tx);
      const refused = body.results.find((r) => r.outcome === 'failed');
      await ports.syncs.record(tx, orgId, 'api', refused ? { code: refused.code! } : null);
      return { status: 200, body };
    });
    return done.body;
  }

  app.get(
    '/seller-api/v1/me',
    {
      config: { auth: { authenticated: true, kinds: ['apiKey'] } },
      schema: {
        operationId: 'sellerApiMe',
        tags,
        response: {
          200: z.object({ keyId: z.string(), orgId: z.string(), scopes: z.array(z.string()) }),
        },
      },
    },
    async (request) => {
      const key = requireApiKey(request);
      return {
        keyId: key.keyId,
        orgId: key.orgId,
        scopes: key.permissions
          .filter((p) => p.startsWith('sellerapi:'))
          .map((p) => p.slice('sellerapi:'.length)),
      };
    },
  );

  app.get(
    '/seller-api/v1/offers',
    {
      config: keyRoute('sellerapi:offers:read'),
      schema: {
        operationId: 'sellerApiOffers',
        tags,
        querystring: z.object({
          locationCode: z.string().trim().min(1).max(20).optional(),
          sku: z.string().trim().min(1).max(64).optional(),
          updatedSince: UpdatedSince,
          cursor: Cursor,
          limit: Limit,
        }),
        response: { 200: page(ApiOfferDto, 'offers') },
      },
    },
    async (request) => {
      const { orgId } = keyOf(request);
      const limit = request.query.limit ?? DEFAULT_LIMIT;
      const rows = await ports.offers.page(orgId, {
        locationCode: request.query.locationCode,
        sku: request.query.sku,
        updatedSince: request.query.updatedSince ? new Date(request.query.updatedSince) : undefined,
        after: decodeCursor(request.query.cursor),
        limit: limit + 1,
      });
      const { rows: offers, nextCursor } = pageOf(rows, limit);
      return { offers: offers.map(apiOfferOut), nextCursor };
    },
  );

  app.get(
    '/seller-api/v1/offers/:offerId',
    {
      config: keyRoute('sellerapi:offers:read'),
      schema: {
        operationId: 'sellerApiOffer',
        tags,
        params: z.object({ offerId: Id('cpi') }),
        response: { 200: ApiOfferDto },
      },
    },
    async (request) => {
      const { orgId } = keyOf(request);
      const offer = await ports.offers.get(orgId, request.params.offerId);
      if (!offer) throw notFound('offer');
      return apiOfferOut(offer);
    },
  );

  app.post(
    '/seller-api/v1/stock',
    {
      config: keyRoute('sellerapi:stock:write'),
      schema: {
        operationId: 'sellerApiSetStock',
        tags,
        headers: IdempotencyHeaders,
        body: z.object({ items: z.array(StockItem).min(1).max(BATCH_MAX) }),
        response: { 200: BatchDto },
      },
    },
    async (request) => {
      const { orgId, actor } = keyOf(request);
      const { items } = request.body;
      return batchOnce(request, 'sellerApiSetStock', orgId, async () => {
        const plans = await planEach(orgId, items);
        return (tx) =>
          setEach(tx, actor, items, plans, (item) => ({
            onHand: item.onHand,
            observedAt: dateOf(item.observedAt),
          }));
      });
    },
  );

  app.post(
    '/seller-api/v1/prices',
    {
      config: keyRoute('sellerapi:prices:write'),
      schema: {
        operationId: 'sellerApiSetPrices',
        tags,
        headers: IdempotencyHeaders,
        body: z.object({ items: z.array(PriceItem).min(1).max(BATCH_MAX) }),
        response: { 200: BatchDto },
      },
    },
    async (request) => {
      const { orgId, actor } = keyOf(request);
      const { items } = request.body;
      return batchOnce(request, 'sellerApiSetPrices', orgId, async () => {
        const plans = await planEach(orgId, items);
        return (tx) =>
          setEach(tx, actor, items, plans, (item) => ({
            pricePaise: BigInt(item.pricePaise),
            ...(item.mrpPaise !== undefined
              ? { mrpPaise: item.mrpPaise === null ? null : BigInt(item.mrpPaise) }
              : {}),
            observedAt: dateOf(item.observedAt),
          }));
      });
    },
  );

  app.get(
    '/seller-api/v1/orders',
    {
      config: keyRoute('sellerapi:orders:read'),
      schema: {
        operationId: 'sellerApiOrders',
        tags,
        querystring: z.object({
          status: z
            .string()
            .regex(/^[a-z_]{2,30}$/)
            .optional(),
          updatedSince: UpdatedSince,
          cursor: Cursor,
          limit: Limit,
        }),
        response: { 200: page(ApiOrderDto, 'orders') },
      },
    },
    async (request) => {
      const { orgId } = keyOf(request);
      const limit = request.query.limit ?? DEFAULT_LIMIT;
      const rows = await ports.orders.page(orgId, {
        status: request.query.status,
        updatedSince: request.query.updatedSince ? new Date(request.query.updatedSince) : undefined,
        after: decodeCursor(request.query.cursor),
        limit: limit + 1,
      });
      const { rows: orders, nextCursor } = pageOf(rows, limit);
      return { orders: orders.map(apiOrderOut), nextCursor };
    },
  );

  app.get(
    '/seller-api/v1/orders/:orderId',
    {
      config: keyRoute('sellerapi:orders:read'),
      schema: {
        operationId: 'sellerApiOrder',
        tags,
        params: z.object({ orderId: Id('mto') }),
        response: { 200: ApiOrderDto },
      },
    },
    async (request) => {
      const { orgId } = keyOf(request);
      const order = await ports.orders.get(orgId, request.params.orderId);
      if (!order) throw notFound('order');
      return apiOrderOut(order);
    },
  );

  app.post(
    '/seller-api/v1/orders/:orderId/accept',
    {
      config: keyRoute('sellerapi:orders:write'),
      schema: {
        operationId: 'sellerApiAcceptOrder',
        tags,
        params: z.object({ orderId: Id('mto') }),
        body: z.object({ promisedDate: z.iso.date().optional() }).optional(),
        response: { 200: ApiOrderDto },
      },
    },
    async (request) => {
      const { orgId, actor } = keyOf(request);
      if (!(await ports.orders.get(orgId, request.params.orderId))) throw notFound('order');
      return apiOrderOut(
        await ports.orders.accept(orgId, request.params.orderId, request.body?.promisedDate, actor),
      );
    },
  );
}
