// The seller API, webhooks and Tally through the API (docs/design/seller-api.md §8), the plan's
// verify: contract tests for every seller API route; a seller's key never reads another seller's
// offers or orders (K2); a webhook retries with backoff and lands in the dead-letter list after its
// last try (W3); a Tally export checked against the fixture of what Tally accepts, and a stock
// summary import previewed and applied once (K5). TD-08a (offers.md §3.1): a replayed batch has
// one stock effect, an older observation is recorded and not applied, and each connector's runs
// show.
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { auditLog } from '@platform/db-kit';
import type { KnownEvent } from '@platform/contracts';
import { asc, eq, like } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { buildApp, coreModules } from '../src/app';
import {
  commercePriceItems,
  commerceStockMovements,
  outboxEvents,
  sellerapiTallyImports,
  sellerapiWebhookAttempts,
  sellerapiWebhookDeliveries,
} from './schema';
import {
  MAX_ATTEMPTS,
  retryDelayMs,
  verifySignature,
  WebhookSendError,
} from '../src/modules/sellerapi';
import { SELLER } from './commerce-fixtures';
import { API_KEYS, startHarness, type Harness } from './harness';
import { marketplaceFixtures, SELLER_TWO } from './marketplace-fixtures';
import { checkTallyImport, fixtureText, tallyFormat } from './tally-fixture';

let h: Harness;
const m = marketplaceFixtures(() => h);

beforeAll(async () => {
  h = await startHarness();
});
afterAll(async () => {
  await h?.close();
});
beforeEach(async () => {
  await h.reset();
  m.reset();
});

const FRIDAY_AFTER_DELIVERY = '2026-10-16T10:30:00.000Z';
const KEY_B = 'sak_01M4T0000000000000000KEYB1';
const key = () => h.client(API_KEYS.seller);
const readOnly = () => h.client(API_KEYS.sellerReadOnly);
const keyTwo = () => h.client(API_KEYS.sellerTwo);
const owner = () => h.client('seller-owner');
const org = { orgId: SELLER };
const code = (res: { error?: unknown }) =>
  (res.error as { error?: { code?: string } } | undefined)?.error?.code;

// ---- The contract (§4.2) ---------------------------------------------------------------------

type Schema = {
  type?: unknown;
  required?: string[];
  properties?: Record<string, Schema>;
  $ref?: string;
  items?: Schema;
};
const DOC = JSON.parse(
  readFileSync(
    new URL('../../../packages/contracts/openapi/core-api.json', import.meta.url),
    'utf8',
  ),
) as {
  paths: Record<
    string,
    Record<
      string,
      {
        security?: unknown;
        responses: Record<string, { content?: Record<string, { schema: Schema }> }>;
      }
    >
  >;
  components?: { schemas?: Record<string, Schema> };
};
const resolve = (schema: Schema): Schema =>
  schema.$ref ? resolve(DOC.components!.schemas![schema.$ref.split('/').at(-1)!]!) : schema;

/** The answer has every property the published contract requires, at every level of objects. */
function expectContract(path: string, method: string, status: string, body: unknown) {
  const op = DOC.paths[path]?.[method];
  expect(op, `${method} ${path} is published`).toBeDefined();
  const check = (schema: Schema, value: unknown, at: string) => {
    const s = resolve(schema);
    if (value === null || value === undefined) return;
    if (s.properties && typeof value === 'object' && !Array.isArray(value)) {
      for (const name of s.required ?? []) {
        expect(value, `${at}.${name}`).toHaveProperty(name);
      }
      for (const [name, sub] of Object.entries(s.properties)) {
        check(sub, (value as Record<string, unknown>)[name], `${at}.${name}`);
      }
    }
    if (s.items && Array.isArray(value)) value.forEach((v, i) => check(s.items!, v, `${at}[${i}]`));
  };
  check(op!.responses[status]!.content!['application/json']!.schema, body, `${method} ${path}`);
}

/** Seller orders' and payouts' events through the consumer, as core-api's queue hands them over. */
async function consume(prefix: string): Promise<number> {
  const rows = await h.service.db
    .select()
    .from(outboxEvents)
    .where(like(outboxEvents.type, `${prefix}%`))
    .orderBy(asc(outboxEvents.createdAt), asc(outboxEvents.id));
  const api = coreModules(h.deps).sellerApi;
  let made = 0;
  for (const row of rows) {
    made += await h.service.db.transaction((tx) => api.handleEvent(row.envelope as KnownEvent, tx));
  }
  return made;
}
const sendDue = () => coreModules(h.deps).sellerApi.sendDue();

describe('the seller API: contract and isolation (the plan’s verify)', () => {
  it('every route is published under the key scheme, answers its contract, and only the key’s own seller', async () => {
    const set = await m.paidCheckout();
    // A second located offer of the anchor seller, for paging.
    const glue = await m.offer(SELLER, set.adhesive, set.blr1, {
      pricePaise: '41000',
      unit: 'BAG',
      stock: 7,
    });

    const published = Object.entries(DOC.paths).filter(([p]) => p.startsWith('/seller-api/'));
    expect(published.length).toBe(8);
    for (const [path, ops] of published) {
      for (const [method, op] of Object.entries(ops)) {
        expect(op.security, `${method} ${path}`).toEqual([{ sellerApiKey: expect.any(Array) }]);
      }
    }

    const me = await key().GET('/seller-api/v1/me');
    expect(me.data).toEqual({
      keyId: KEY_B,
      orgId: SELLER,
      scopes: expect.arrayContaining(['offers:read', 'stock:write']),
    });
    expectContract('/seller-api/v1/me', 'get', '200', me.data);

    const offers = await key().GET('/seller-api/v1/offers', { params: { query: {} } });
    expect(offers.response.status, JSON.stringify(offers.error)).toBe(200);
    expectContract('/seller-api/v1/offers', 'get', '200', offers.data);
    const ids = offers.data!.offers.map((o) => o.id);
    expect(ids.sort()).toEqual([set.tileOffer, glue].sort());
    expect(ids).not.toContain(set.adhesiveOffer);
    expect(offers.data!.offers.find((o) => o.id === set.tileOffer)).toMatchObject({
      sku: 'TILE-600-GRY',
      locationCode: 'BLR-1',
      pricePaise: '100000',
      stock: { tracked: true, onHand: 50, reserved: 0, available: 50 },
    });

    // Pages of one, by cursor, in change order.
    const first = await key().GET('/seller-api/v1/offers', { params: { query: { limit: 1 } } });
    expect(first.data!.offers).toHaveLength(1);
    const second = await key().GET('/seller-api/v1/offers', {
      params: { query: { limit: 1, cursor: first.data!.nextCursor! } },
    });
    expect(second.data!.offers).toHaveLength(1);
    expect(second.data!.nextCursor).toBeNull();
    expect([first.data!.offers[0]!.id, second.data!.offers[0]!.id].sort()).toEqual(
      [set.tileOffer, glue].sort(),
    );
    const bySku = await key().GET('/seller-api/v1/offers', {
      params: { query: { sku: 'ADH-20', locationCode: 'blr-1' } },
    });
    expect(bySku.data!.offers.map((o) => o.id)).toEqual([glue]);
    const forged = await key().GET('/seller-api/v1/offers', {
      params: { query: { cursor: 'forged' } },
    });
    expect(code(forged)).toBe('CURSOR_INVALID');

    const one = await key().GET('/seller-api/v1/offers/{offerId}', {
      params: { path: { offerId: set.tileOffer } },
    });
    expectContract('/seller-api/v1/offers/{offerId}', 'get', '200', one.data);

    // K2: the other seller's offer and order are absent to this key, and present to their own.
    const theirs = await key().GET('/seller-api/v1/offers/{offerId}', {
      params: { path: { offerId: set.adhesiveOffer } },
    });
    expect(theirs.response.status).toBe(404);
    expect(
      (
        await keyTwo().GET('/seller-api/v1/offers/{offerId}', {
          params: { path: { offerId: set.adhesiveOffer } },
        })
      ).response.status,
    ).toBe(200);

    const orders = await key().GET('/seller-api/v1/orders', { params: { query: {} } });
    expect(orders.response.status, JSON.stringify(orders.error)).toBe(200);
    expectContract('/seller-api/v1/orders', 'get', '200', orders.data);
    expect(orders.data!.orders.map((o) => o.id)).toEqual([set.tileOrder]);
    const order = orders.data!.orders[0]!;
    expect(order).toMatchObject({ status: 'paid', shipTo: { city: 'Bengaluru' } });
    expect(JSON.stringify(order)).not.toMatch(/Asha|9123456780|Indiranagar/);
    expect(
      (
        await key().GET('/seller-api/v1/orders/{orderId}', {
          params: { path: { orderId: set.adhesiveOrder } },
        })
      ).response.status,
    ).toBe(404);
    const mine = await key().GET('/seller-api/v1/orders/{orderId}', {
      params: { path: { orderId: set.tileOrder } },
    });
    expectContract('/seller-api/v1/orders/{orderId}', 'get', '200', mine.data);
    expect(
      (await keyTwo().GET('/seller-api/v1/orders', { params: { query: {} } })).data!.orders.map(
        (o) => o.id,
      ),
    ).toEqual([set.adhesiveOrder]);

    // A write naming the other seller's offer changes nothing of theirs.
    const cross = await key().POST('/seller-api/v1/stock', {
      body: { items: [{ offerId: set.adhesiveOffer, onHand: 1 }] },
    });
    expect(cross.data!.results).toEqual([
      { index: 0, offerId: null, outcome: 'failed', code: 'NOT_FOUND', message: 'No such offer.' },
    ]);
    const accepting = await key().POST('/seller-api/v1/orders/{orderId}/accept', {
      params: { path: { orderId: set.adhesiveOrder } },
      body: {},
    });
    expect(accepting.response.status).toBe(404);
    expect((await m.order(set.adhesiveOrder)).status).toBe('paid');

    // Accepting its own order books the pickup through Commerce (M4).
    const accepted = await key().POST('/seller-api/v1/orders/{orderId}/accept', {
      params: { path: { orderId: set.tileOrder } },
      body: {},
    });
    expect(accepted.response.status, JSON.stringify(accepted.error)).toBe(200);
    expectContract('/seller-api/v1/orders/{orderId}/accept', 'post', '200', accepted.data);
    expect(accepted.data!.status).toBe('confirmed');
    const since = await key().GET('/seller-api/v1/orders', {
      params: { query: { status: 'confirmed', updatedSince: h.clock.now().toISOString() } },
    });
    expect(since.data!.orders.map((o) => o.id)).toEqual([set.tileOrder]);
  });

  it('needs the route’s scope, and a key is nobody anywhere else', async () => {
    const set = await m.paidCheckout();
    const write = await readOnly().POST('/seller-api/v1/stock', {
      body: { items: [{ offerId: set.tileOffer, onHand: 1 }] },
    });
    expect(write.response.status).toBe(403);
    expect(
      (await readOnly().GET('/seller-api/v1/offers', { params: { query: {} } })).response.status,
    ).toBe(200);
    // A person's session on a key route, and a key on a Seller Hub route.
    expect(
      (await owner().GET('/seller-api/v1/offers', { params: { query: {} } })).response.status,
    ).toBe(403);
    const hub = await key().GET('/v1/orgs/{orgId}/offers', { params: { path: org, query: {} } });
    expect(hub.response.status).toBe(401);
    const forged = h.client(`sak_01M4T0000000000000000KEYZZ.${'k'.repeat(43)}`);
    expect((await forged.GET('/seller-api/v1/me')).response.status).toBe(401);
  });
});

describe('stock and prices through Commerce’s save (K5)', () => {
  it('sets stock and prices item by item, with movements and audit rows naming the key', async () => {
    const set = await m.paidCheckout();
    const stock = await key().POST('/seller-api/v1/stock', {
      body: {
        items: [
          { offerId: set.tileOffer, onHand: 75 },
          { sku: 'TILE-600-GRY', locationCode: 'BLR-1', onHand: 75 },
          { sku: 'NOPE', locationCode: 'BLR-1', onHand: 1 },
        ],
      },
    });
    expect(stock.response.status, JSON.stringify(stock.error)).toBe(200);
    expectContract('/seller-api/v1/stock', 'post', '200', stock.data);
    expect(stock.data!.results.map((r) => r.outcome)).toEqual(['updated', 'unchanged', 'failed']);
    const movements = await h.service.db
      .select()
      .from(commerceStockMovements)
      .where(eq(commerceStockMovements.offerId, set.tileOffer))
      .orderBy(asc(commerceStockMovements.id));
    expect(movements.at(-1)).toMatchObject({ kind: 'set', onHandDelta: 25, actorType: 'service' });

    const prices = await key().POST('/seller-api/v1/prices', {
      body: {
        items: [
          { offerId: set.tileOffer, pricePaise: '105000' },
          // O10: with GST above its MRP, Commerce refuses it.
          { offerId: set.tileOffer, pricePaise: '200000', mrpPaise: '150000' },
        ],
      },
    });
    expect(prices.response.status, JSON.stringify(prices.error)).toBe(200);
    expectContract('/seller-api/v1/prices', 'post', '200', prices.data);
    expect(prices.data!.results[0]).toMatchObject({ outcome: 'updated' });
    expect(prices.data!.results[1]).toMatchObject({ outcome: 'failed', code: 'OFFER_INVALID' });
    const now = await key().GET('/seller-api/v1/offers/{offerId}', {
      params: { path: { offerId: set.tileOffer } },
    });
    expect(now.data).toMatchObject({ pricePaise: '105000', mrpPaise: null, stock: { onHand: 75 } });

    const audits = await h.service.db.select().from(auditLog).where(eq(auditLog.actorId, KEY_B));
    expect(audits.length).toBeGreaterThanOrEqual(2);
    expect(audits.every((a) => a.actorType === 'service')).toBe(true);
    expect(audits.map((a) => a.action)).toContain('commerce.offer.saved');

    // Validation: an item names its offer one way.
    const both = await key().POST('/seller-api/v1/stock', {
      body: {
        items: [{ offerId: set.tileOffer, sku: 'TILE-600-GRY', locationCode: 'BLR-1', onHand: 1 }],
      },
    });
    expect(both.response.status).toBe(400);
  });
});

describe('partial changes under the offer’s lock (K5)', () => {
  it('a price-only change keeps a stock change made while it waited', async () => {
    const set = await m.market();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    let locked!: () => void;
    const held = new Promise<void>((resolve) => (locked = resolve));
    // A counter sale's transaction: the row locked and its stock changed, not yet committed.
    const sale = h.service.db.transaction(async (tx) => {
      await tx
        .update(commercePriceItems)
        .set({ stockOnHand: 33 })
        .where(eq(commercePriceItems.id, set.tileOffer));
      locked();
      await gate;
    });
    await held;
    const pricing = key().POST('/seller-api/v1/prices', {
      body: { items: [{ offerId: set.tileOffer, pricePaise: '99000' }] },
    });
    // Let the price change read and reach the lock before the sale commits.
    await new Promise((resolve) => setTimeout(resolve, 300));
    release();
    await sale;
    const priced = await pricing;
    expect(priced.data!.results[0]).toMatchObject({ outcome: 'updated' });
    const [row] = await h.service.db
      .select()
      .from(commercePriceItems)
      .where(eq(commercePriceItems.id, set.tileOffer));
    expect(row).toMatchObject({ pricePaise: 99_000n, stockOnHand: 33 });
  });

  it('a stock-only change keeps the price', async () => {
    const set = await m.market();
    await key().POST('/seller-api/v1/prices', {
      body: { items: [{ offerId: set.tileOffer, pricePaise: '98000' }] },
    });
    await key().POST('/seller-api/v1/stock', {
      body: { items: [{ offerId: set.tileOffer, onHand: 12 }] },
    });
    const offer = await key().GET('/seller-api/v1/offers/{offerId}', {
      params: { path: { offerId: set.tileOffer } },
    });
    expect(offer.data).toMatchObject({ pricePaise: '98000', stock: { onHand: 12 } });
  });
});

describe('replays and older observations (offers.md §3.1, TD-08a)', () => {
  const MINUTE = 60_000;
  const tileRow = async (offerId: string) =>
    (
      await h.service.db.select().from(commercePriceItems).where(eq(commercePriceItems.id, offerId))
    )[0]!;
  const movesOf = (offerId: string) =>
    h.service.db
      .select()
      .from(commerceStockMovements)
      .where(eq(commerceStockMovements.offerId, offerId))
      .orderBy(asc(commerceStockMovements.createdAt), asc(commerceStockMovements.id));
  const adjust = (offerId: string, body: Record<string, unknown>) =>
    owner().POST('/v1/orgs/{orgId}/offers/{offerId}/adjustments', {
      params: { path: { ...org, offerId } },
      body: body as never,
    });
  const syncsOf = async () =>
    (await owner().GET('/v1/orgs/{orgId}/stock/syncs', { params: { path: org } })).data!.syncs;

  it('answers a replayed stock batch from its first result, with one stock effect', async () => {
    const set = await m.market();
    const batchKey = randomUUID();
    const send = (onHand: number) =>
      key().POST('/seller-api/v1/stock', {
        body: { items: [{ offerId: set.tileOffer, onHand }] },
        headers: { 'idempotency-key': batchKey },
      });
    const first = await send(75);
    expect(first.response.status, JSON.stringify(first.error)).toBe(200);
    expect(first.data!.results).toEqual([
      { index: 0, offerId: set.tileOffer, outcome: 'updated', code: null, message: null },
    ]);
    // Five boxes broke in the yard after the batch: the replay must not put them back.
    h.clock.advance(MINUTE);
    const broken = await adjust(set.tileOffer, {
      kind: 'damaged',
      quantity: 5,
      reason: 'Broken in the yard',
    });
    expect(broken.response.status, JSON.stringify(broken.error)).toBe(200);
    h.clock.advance(MINUTE);
    const replay = await send(75);
    expect(replay.data).toEqual(first.data);
    expect((await tileRow(set.tileOffer)).stockOnHand).toBe(70);
    expect((await movesOf(set.tileOffer)).filter((mv) => mv.source === 'api')).toHaveLength(1);
    // The same key for another batch is refused, and changes nothing.
    const reused = await send(80);
    expect(reused.response.status).toBe(422);
    expect(code(reused)).toBe('IDEMPOTENCY_KEY_REUSED');
    expect((await tileRow(set.tileOffer)).stockOnHand).toBe(70);
  });

  it('records a count or a price seen before the offer’s own, and does not apply it', async () => {
    const set = await m.market();
    const seen = new Date(h.clock.now().getTime() + 30 * MINUTE).toISOString();
    h.clock.advance(60 * MINUTE);
    const counted = await adjust(set.tileOffer, {
      kind: 'counted',
      quantity: 55,
      reason: 'Morning shelf count',
    });
    expect(counted.data?.outcome, JSON.stringify(counted.error)).toBe('applied');
    const countedAt = h.clock.now().toISOString();

    h.clock.advance(MINUTE);
    const old = await key().POST('/seller-api/v1/stock', {
      body: { items: [{ offerId: set.tileOffer, onHand: 80, observedAt: seen }] },
    });
    expect(old.response.status, JSON.stringify(old.error)).toBe(200);
    expectContract('/seller-api/v1/stock', 'post', '200', old.data);
    expect(old.data!.results[0]).toMatchObject({
      outcome: 'stale_ignored',
      code: 'STOCK_STALE',
      newerAt: countedAt,
    });
    const row = await tileRow(set.tileOffer);
    expect(row).toMatchObject({ stockOnHand: 55, stockSource: 'manual' });
    expect(row.stockObservedAt?.toISOString()).toBe(countedAt);
    const superseded = (await movesOf(set.tileOffer)).at(-1)!;
    expect(superseded).toMatchObject({
      kind: 'set',
      source: 'api',
      onHandDelta: 0,
      onHandAfter: 55,
      proposedOnHand: 80,
      actorType: 'service',
    });
    expect(superseded.observedAt?.toISOString()).toBe(seen);
    expect(superseded.supersededAt?.toISOString()).toBe(countedAt);

    // Seen after the count, it applies and becomes the offer's count.
    const now = h.clock.now().toISOString();
    const fresh = await key().POST('/seller-api/v1/stock', {
      body: { items: [{ offerId: set.tileOffer, onHand: 80, observedAt: now }] },
    });
    expect(fresh.data!.results[0]).toMatchObject({ outcome: 'updated' });
    expect(await tileRow(set.tileOffer)).toMatchObject({ stockOnHand: 80, stockSource: 'api' });
    const api = await key().GET('/seller-api/v1/offers/{offerId}', {
      params: { path: { offerId: set.tileOffer } },
    });
    expect(api.data!.stock.observedAt).toBe(now);

    // A price: set now, then one seen before it is kept out with both times in the audit.
    h.clock.advance(MINUTE);
    await key().POST('/seller-api/v1/prices', {
      body: { items: [{ offerId: set.tileOffer, pricePaise: '101000' }] },
    });
    const late = await key().POST('/seller-api/v1/prices', {
      body: { items: [{ offerId: set.tileOffer, pricePaise: '99000', observedAt: seen }] },
    });
    expect(late.data!.results[0]).toMatchObject({ outcome: 'stale_ignored', code: 'PRICE_STALE' });
    expect((await tileRow(set.tileOffer)).pricePaise).toBe(101_000n);
    const kept = await h.service.db
      .select()
      .from(auditLog)
      .where(eq(auditLog.action, 'commerce.offer.price_superseded'));
    expect(kept).toHaveLength(1);
    // The price it already has, however old the observation, is simply unchanged.
    const repeat = await key().POST('/seller-api/v1/prices', {
      body: { items: [{ offerId: set.tileOffer, pricePaise: '101000', observedAt: seen }] },
    });
    expect(repeat.data!.results[0]).toMatchObject({ outcome: 'unchanged', code: null });
    // The count kept out is audited with both times, without any free text.
    const countAudits = await h.service.db
      .select()
      .from(auditLog)
      .where(eq(auditLog.action, 'commerce.stock.count_superseded'));
    expect(countAudits).toHaveLength(1);
    expect(countAudits[0]!.after).toMatchObject({
      source: 'api',
      proposedOnHand: 80,
      observedAt: seen,
      newerAt: countedAt,
    });
  });

  it('takes an observation from the future as its arrival, and keeps sellers to their own', async () => {
    const set = await m.market();
    const future = new Date(h.clock.now().getTime() + 60 * MINUTE).toISOString();
    const ahead = await key().POST('/seller-api/v1/stock', {
      body: { items: [{ offerId: set.tileOffer, onHand: 70, observedAt: future }] },
    });
    expect(ahead.data!.results[0]).toMatchObject({ outcome: 'updated' });
    expect((await tileRow(set.tileOffer)).stockObservedAt).toEqual(h.clock.now());
    // A count observed now, after it arrived, still applies: the future time never outranks it.
    h.clock.advance(MINUTE);
    const counted = await adjust(set.tileOffer, {
      kind: 'counted',
      quantity: 65,
      reason: 'Recount',
    });
    expect(counted.data?.outcome).toBe('applied');

    // Another seller's owner is refused on this seller's organisation, and on their own this
    // seller's offer is absent; neither adjustment nor the runs are theirs to see.
    const two = h.client('seller-two-owner');
    const body = { kind: 'damaged', quantity: 1, reason: 'Not mine' } as never;
    const foreign = await two.POST('/v1/orgs/{orgId}/offers/{offerId}/adjustments', {
      params: { path: { orgId: SELLER, offerId: set.tileOffer } },
      body,
    });
    expect(foreign.response.status).toBe(403);
    const absent = await two.POST('/v1/orgs/{orgId}/offers/{offerId}/adjustments', {
      params: { path: { orgId: SELLER_TWO, offerId: set.tileOffer } },
      body,
    });
    expect(absent.response.status).toBe(404);
    const runs = await two.GET('/v1/orgs/{orgId}/stock/syncs', { params: { path: org } });
    expect(runs.response.status).toBe(403);
    expect((await tileRow(set.tileOffer)).stockOnHand).toBe(65);
  });

  it('confirms a matching Tally count, so a daily import keeps the offer confirmed', async () => {
    const set = await m.market();
    await key().POST('/seller-api/v1/stock', {
      body: { items: [{ offerId: set.tileOffer, onHand: 42 }] },
    });
    h.clock.advance(60 * MINUTE);
    const preview = await owner().POST('/v1/orgs/{orgId}/tally/imports', {
      params: { path: org },
      body: { locationId: set.blr1, format: 'xml', content: fixtureText('stock-summary.xml') },
    });
    expect(preview.data!.rows[0]).toMatchObject({ outcome: 'unchanged', newOnHand: 42 });
    const applied = await owner().POST('/v1/orgs/{orgId}/tally/imports/{importId}/apply', {
      params: { path: { ...org, importId: preview.data!.id } },
    });
    expect(applied.data!.results).toEqual([
      { line: 1, offerId: set.tileOffer, outcome: 'unchanged', code: null, message: null },
    ]);
    const row = await tileRow(set.tileOffer);
    expect(row).toMatchObject({ stockOnHand: 42, stockSource: 'tally' });
    expect(row.stockObservedAt).toEqual(h.clock.now());
  });

  it('records each connector’s last clean and failed run', async () => {
    const set = await m.market();
    const ok = await key().POST('/seller-api/v1/stock', {
      body: { items: [{ offerId: set.tileOffer, onHand: 61 }] },
    });
    expect(ok.data!.results[0]!.outcome).toBe('updated');
    const cleanAt = h.clock.now().toISOString();
    expect((await syncsOf()).find((s) => s.connector === 'api')).toEqual({
      connector: 'api',
      lastSuccessAt: cleanAt,
      lastFailureAt: null,
      lastFailureCode: null,
      failures: 0,
    });

    h.clock.advance(MINUTE);
    await key().POST('/seller-api/v1/stock', {
      body: { items: [{ sku: 'NOPE', locationCode: 'BLR-1', onHand: 1 }] },
    });
    const syncs = await syncsOf();
    expect(syncs.map((s) => s.connector)).toEqual(['api', 'tally', 'file', 'pos']);
    expect(syncs.find((s) => s.connector === 'api')).toEqual({
      connector: 'api',
      lastSuccessAt: cleanAt,
      lastFailureAt: h.clock.now().toISOString(),
      lastFailureCode: 'NOT_FOUND',
      failures: 1,
    });
    // Tally never ran: nothing to show yet.
    expect(syncs.find((s) => s.connector === 'tally')).toMatchObject({
      lastSuccessAt: null,
      lastFailureAt: null,
      failures: 0,
    });
  });

  it('keeps out a Tally row taken before the offer’s latest stock change', async () => {
    const set = await m.market();
    const preview = await owner().POST('/v1/orgs/{orgId}/tally/imports', {
      params: { path: org },
      body: { locationId: set.blr1, format: 'xml', content: fixtureText('stock-summary.xml') },
    });
    expect(preview.response.status, JSON.stringify(preview.error)).toBe(201);
    const takenAt = h.clock.now().toISOString();
    expect(preview.data!.observedAt).toBe(takenAt);
    expect(preview.data!.rows[0]).toMatchObject({ outcome: 'update', newOnHand: 42 });

    // Two boxes broke after the summary was taken, before it was applied.
    h.clock.advance(10 * MINUTE);
    await adjust(set.tileOffer, { kind: 'damaged', quantity: 2, reason: 'Dropped by a forklift' });
    const applied = await owner().POST('/v1/orgs/{orgId}/tally/imports/{importId}/apply', {
      params: { path: { ...org, importId: preview.data!.id } },
    });
    expect(applied.response.status, JSON.stringify(applied.error)).toBe(200);
    expect(applied.data!.results).toEqual([
      {
        line: 1,
        offerId: set.tileOffer,
        outcome: 'stale_ignored',
        code: 'STOCK_STALE',
        message: expect.stringContaining('not applied'),
      },
    ]);
    expect((await tileRow(set.tileOffer)).stockOnHand).toBe(58);
    const superseded = (await movesOf(set.tileOffer)).at(-1)!;
    expect(superseded).toMatchObject({ source: 'tally', proposedOnHand: 42, onHandDelta: 0 });
    // Kept out by the rule, not refused: the Tally run is clean.
    expect((await syncsOf()).find((s) => s.connector === 'tally')).toMatchObject({
      lastSuccessAt: h.clock.now().toISOString(),
      failures: 0,
    });
    // A summary the seller dates later than the loss applies.
    const later = await owner().POST('/v1/orgs/{orgId}/tally/imports', {
      params: { path: org },
      body: {
        locationId: set.blr1,
        format: 'xml',
        content: fixtureText('stock-summary.xml'),
        observedAt: h.clock.now().toISOString(),
      },
    });
    const again = await owner().POST('/v1/orgs/{orgId}/tally/imports/{importId}/apply', {
      params: { path: { ...org, importId: later.data!.id } },
    });
    expect(again.data!.results).toEqual([
      { line: 1, offerId: set.tileOffer, outcome: 'updated', code: null, message: null },
    ]);
    expect((await tileRow(set.tileOffer)).stockOnHand).toBe(42);
  });
});

describe('the per-key rate limit (Q4)', () => {
  it('refuses a key past its minute’s limit, with its headers, and not the next key', async () => {
    const app = await buildApp({
      ...h.deps,
      webhooks: { ...h.deps.webhooks, requestsPerMinute: 3 },
    });
    try {
      const call = (token: string) =>
        app.inject({
          method: 'GET',
          url: '/seller-api/v1/me',
          headers: { authorization: `Bearer ${token}` },
        });
      const answers = [];
      for (let i = 0; i < 4; i += 1) answers.push(await call(API_KEYS.seller));
      expect(answers.map((a) => a.statusCode)).toEqual([200, 200, 200, 429]);
      expect(answers[0]!.headers['x-ratelimit-limit']).toBe('3');
      expect(answers[2]!.headers['x-ratelimit-remaining']).toBe('0');
      expect(answers[3]!.headers['retry-after']).toBe('60');
      expect(answers[3]!.json()).toMatchObject({ error: { code: 'RATE_LIMITED' } });
      expect((await call(API_KEYS.sellerTwo)).statusCode).toBe(200);
      h.clock.advance(60_000);
      expect((await call(API_KEYS.seller)).statusCode).toBe(200);
    } finally {
      await app.close();
    }
  });

  it('refuses an address sending too many keys before they are verified', async () => {
    const app = await buildApp({
      ...h.deps,
      webhooks: { ...h.deps.webhooks, requestsPerMinutePerAddress: 2 },
    });
    try {
      const made = (n: number) => `sak_01M4T0000000000000000FAKE${n}.${'f'.repeat(43)}`;
      const codes = [];
      for (const n of [1, 2, 3]) {
        const res = await app.inject({
          method: 'GET',
          url: '/seller-api/v1/me',
          headers: { authorization: `Bearer ${made(n)}` },
        });
        codes.push(res.statusCode);
      }
      expect(codes).toEqual([401, 401, 429]);
    } finally {
      await app.close();
    }
  });
});

describe('webhooks (W1–W4)', () => {
  async function endpoint(
    events: string[] = ['order.created', 'order.accepted'],
    url = 'https://erp.kaveri.example/hooks',
  ) {
    const res = await owner().POST('/v1/orgs/{orgId}/webhooks', {
      params: { path: org },
      body: { url, events: events as never, description: 'ERP' },
    });
    expect(res.response.status, JSON.stringify(res.error)).toBe(201);
    return res.data!;
  }

  it('signs a seller order’s event to its subscribed endpoint, once, with ids only', async () => {
    const { endpoint: made, secret } = await endpoint();
    expect(secret).toMatch(/^whsec_/);
    expect(JSON.stringify(made)).not.toContain(secret);
    const set = await m.paidCheckout();
    // Only the anchor seller has an endpoint: one delivery, for its own order.
    expect(await consume('commerce.seller_order.')).toBe(1);
    expect(await consume('commerce.seller_order.')).toBe(0);
    expect(await sendDue()).toBe(1);
    const [sent] = h.webhooks.sent;
    expect(sent!.url).toBe('https://erp.kaveri.example/hooks');
    const body = JSON.parse(sent!.body) as {
      id: string;
      type: string;
      data: Record<string, unknown>;
    };
    expect(body).toMatchObject({ type: 'order.created', data: { orderId: set.tileOrder } });
    expect(body.data).not.toHaveProperty('customerId');
    expect(sent!.headers['webhook-id']).toBe(body.id);
    expect(sent!.headers['webhook-event']).toBe('order.created');
    const now = Math.floor(h.clock.now().getTime() / 1000);
    expect(verifySignature(sent!.headers['webhook-signature']!, secret, sent!.body, now)).toBe(
      true,
    );

    const list = await owner().GET('/v1/orgs/{orgId}/webhooks/deliveries', {
      params: { path: org, query: {} },
    });
    expect(list.data!.deliveries).toEqual([
      expect.objectContaining({ type: 'order.created', status: 'delivered', attempts: 1 }),
    ]);
    const detail = await owner().GET('/v1/orgs/{orgId}/webhooks/deliveries/{deliveryId}', {
      params: { path: { ...org, deliveryId: list.data!.deliveries[0]!.id } },
    });
    expect(detail.data!.attempts).toEqual([
      expect.objectContaining({ attempt: 1, statusCode: 200, error: null }),
    ]);
    const endpoints = await owner().GET('/v1/orgs/{orgId}/webhooks', { params: { path: org } });
    expect(endpoints.data!.endpoints[0]!.lastDelivery).toMatchObject({ status: 'delivered' });
  });

  it('retries with backoff, then dead-letters after the last try; a replay keeps the event id', async () => {
    const { endpoint: made, secret } = await endpoint(['order.created']);
    h.webhooks.answer = () => ({ statusCode: 503, snippet: 'maintenance' });
    const ping = await owner().POST('/v1/orgs/{orgId}/webhooks/{endpointId}/test', {
      params: { path: { ...org, endpointId: made.id } },
    });
    expect(ping.response.status, JSON.stringify(ping.error)).toBe(201);
    const id = ping.data!.id;
    const row = async () =>
      (
        await h.service.db
          .select()
          .from(sellerapiWebhookDeliveries)
          .where(eq(sellerapiWebhookDeliveries.id, id))
      )[0]!;

    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1) {
      const tried = h.clock.now();
      expect(await sendDue(), `attempt ${attempt}`).toBe(1);
      const after = await row();
      expect(after.attempts).toBe(attempt);
      if (attempt < MAX_ATTEMPTS) {
        expect(after.status).toBe('pending');
        // The harness fixes the jitter at its middle: 1, 2, 4 … minutes exactly.
        expect(after.nextAttemptAt.getTime() - tried.getTime()).toBe(
          retryDelayMs(attempt, () => 0.5),
        );
        // Not due before its time.
        expect(await sendDue()).toBe(0);
        h.clock.set(after.nextAttemptAt);
      }
    }
    const dead = await row();
    expect(dead).toMatchObject({ status: 'dead', lastStatusCode: 503, lastError: 'http_503' });
    expect(h.webhooks.sent).toHaveLength(MAX_ATTEMPTS);
    const log = await h.service.db
      .select()
      .from(sellerapiWebhookAttempts)
      .where(eq(sellerapiWebhookAttempts.deliveryId, id));
    expect(log).toHaveLength(MAX_ATTEMPTS);
    expect(log.every((a) => a.responseSnippet === 'maintenance')).toBe(true);
    const letters = await owner().GET('/v1/orgs/{orgId}/webhooks/deliveries', {
      params: { path: org, query: { status: 'dead' } },
    });
    expect(letters.data!.deliveries.map((d) => d.id)).toEqual([id]);

    // A replay from Seller Hub: the same event id, signed again, delivered.
    h.webhooks.answer = () => ({ statusCode: 204, snippet: '' });
    const replayed = await owner().POST(
      '/v1/orgs/{orgId}/webhooks/deliveries/{deliveryId}/replay',
      {
        params: { path: { ...org, deliveryId: id } },
      },
    );
    expect(replayed.data).toMatchObject({ status: 'pending', attempts: 0, replays: 1 });
    expect(await sendDue()).toBe(1);
    expect(await row()).toMatchObject({ status: 'delivered', replays: 1 });
    const last = h.webhooks.sent.at(-1)!;
    expect(last.headers['webhook-id']).toBe(h.webhooks.sent[0]!.headers['webhook-id']);
    expect(
      verifySignature(
        last.headers['webhook-signature']!,
        secret,
        last.body,
        Math.floor(h.clock.now().getTime() / 1000),
      ),
    ).toBe(true);
    // A delivered one can be replayed again; a pending one cannot.
    await owner().POST('/v1/orgs/{orgId}/webhooks/deliveries/{deliveryId}/replay', {
      params: { path: { ...org, deliveryId: id } },
    });
    const twice = await owner().POST('/v1/orgs/{orgId}/webhooks/deliveries/{deliveryId}/replay', {
      params: { path: { ...org, deliveryId: id } },
    });
    expect(code(twice)).toBe('INVALID_TRANSITION');
  });

  it('logs network failures, signs with both secrets while rotating, and dead-letters for a disabled endpoint', async () => {
    const { endpoint: made, secret } = await endpoint(['order.created']);
    const test = () =>
      owner().POST('/v1/orgs/{orgId}/webhooks/{endpointId}/test', {
        params: { path: { ...org, endpointId: made.id } },
      });
    h.webhooks.answer = () => {
      throw new WebhookSendError('refused_address');
    };
    await test();
    await sendDue();
    const [failed] = await h.service.db.select().from(sellerapiWebhookAttempts);
    expect(failed).toMatchObject({ statusCode: null, error: 'refused_address' });

    h.webhooks.reset();
    const rotated = await owner().POST('/v1/orgs/{orgId}/webhooks/{endpointId}/rotate-secret', {
      params: { path: { ...org, endpointId: made.id } },
    });
    const fresh = rotated.data!.secret;
    expect(fresh).not.toBe(secret);
    expect(rotated.data!.endpoint.previousSecretUntil).not.toBeNull();
    await test();
    await sendDue();
    const signed = h.webhooks.sent.at(-1)!;
    const now = Math.floor(h.clock.now().getTime() / 1000);
    expect(signed.headers['webhook-signature']!.match(/v1=/g)).toHaveLength(2);
    expect(verifySignature(signed.headers['webhook-signature']!, fresh, signed.body, now)).toBe(
      true,
    );
    expect(verifySignature(signed.headers['webhook-signature']!, secret, signed.body, now)).toBe(
      true,
    );
    // After the overlap, only the new secret signs.
    h.clock.advance(24 * 3_600_000 + 1_000);
    await test();
    await sendDue();
    const later = h.webhooks.sent.at(-1)!;
    expect(later.headers['webhook-signature']!.match(/v1=/g)).toHaveLength(1);

    const pending = await test();
    await owner().PUT('/v1/orgs/{orgId}/webhooks/{endpointId}', {
      params: { path: { ...org, endpointId: made.id } },
      body: { status: 'disabled' },
    });
    const sentBefore = h.webhooks.sent.length;
    await sendDue();
    expect(h.webhooks.sent).toHaveLength(sentBefore);
    const [row] = await h.service.db
      .select()
      .from(sellerapiWebhookDeliveries)
      .where(eq(sellerapiWebhookDeliveries.id, pending.data!.id));
    expect(row).toMatchObject({ status: 'dead', lastError: 'endpoint_disabled' });
  });

  it('refuses URLs that are not public https (W1), at save and again at send', async () => {
    for (const url of [
      'http://erp.kaveri.example/hooks',
      'https://127.0.0.1/hooks',
      'https://localhost/hooks',
      'https://10.0.0.5/hooks',
      'https://[::1]/hooks',
      'https://169.254.169.254/latest',
      'https://user:pw@erp.kaveri.example/hooks',
    ]) {
      const res = await owner().POST('/v1/orgs/{orgId}/webhooks', {
        params: { path: org },
        body: { url, events: ['order.created'] },
      });
      expect(res.response.status, url).toBe(422);
      expect(code(res), url).toBe('URL_REFUSED');
    }
    const { endpoint: made } = await endpoint(['order.created']);
    const moved = await owner().PUT('/v1/orgs/{orgId}/webhooks/{endpointId}', {
      params: { path: { ...org, endpointId: made.id } },
      body: { url: 'https://192.168.1.10/hooks' },
    });
    expect(code(moved)).toBe('URL_REFUSED');
  });

  it('is the owners’ and the seller’s own (W4)', async () => {
    const { endpoint: made } = await endpoint();
    expect(
      (await h.client('seller-member').GET('/v1/orgs/{orgId}/webhooks', { params: { path: org } }))
        .response.status,
    ).toBe(403);
    const two = h.client('seller-two-owner');
    const theirs = { orgId: SELLER_TWO };
    expect(
      (await two.GET('/v1/orgs/{orgId}/webhooks', { params: { path: theirs } })).data!.endpoints,
    ).toEqual([]);
    const poke = await two.POST('/v1/orgs/{orgId}/webhooks/{endpointId}/test', {
      params: { path: { ...theirs, endpointId: made.id } },
    });
    expect(poke.response.status).toBe(404);
    expect(
      (await two.GET('/v1/orgs/{orgId}/webhooks', { params: { path: org } })).response.status,
    ).toBe(403);
    // Five endpoints at most, even when asked for at once; deleting one takes its deliveries.
    const racing = await Promise.all(
      [0, 1, 2, 3, 4, 5].map((i) =>
        owner().POST('/v1/orgs/{orgId}/webhooks', {
          params: { path: org },
          body: { url: `https://erp${i}.kaveri.example/hooks`, events: ['order.created'] },
        }),
      ),
    );
    expect(racing.filter((r) => r.response.status === 201)).toHaveLength(4);
    expect(racing.filter((r) => code(r) === 'TOO_MANY_ENDPOINTS')).toHaveLength(2);
    const removed = await owner().DELETE('/v1/orgs/{orgId}/webhooks/{endpointId}', {
      params: { path: { ...org, endpointId: made.id } },
    });
    expect(removed.response.status).toBe(204);
  });
});

describe('Tally (§6)', () => {
  const inr = (amountPaise: string) => ({ amountPaise, currency: 'INR' as const });

  it('exports the period’s invoice, deductions and payout as vouchers Tally’s import accepts', async () => {
    const set = await m.paidCheckout();
    await m.accept(set.tileOrder);
    await m.carry(FRIDAY_AFTER_DELIVERY);
    const tile = await m.order(set.tileOrder);
    expect(tile.invoiceNumber).not.toBeNull();
    h.money.statements.set(`${SELLER}:2026-10`, {
      partyRef: SELLER,
      month: '2026-10',
      releases: [
        {
          holdId: tile.holdId,
          purpose: 'order',
          purposeRef: tile.id,
          part: null,
          releasedAt: '2026-10-23T06:30:00.000Z',
          gross: inr(String(tile.amountPaise)),
          commission: inr('50000'),
          commissionGst: inr('9000'),
          tds: inr('11800'),
          tcs: inr('10000'),
          net: inr(String(tile.amountPaise - 80_800n)),
          supplyTaxable: inr(String(tile.taxablePaise)),
          tcsCgst: inr('5000'),
          tcsSgst: inr('5000'),
          tcsIgst: inr('0'),
          tdsExemptReason: null,
          platformFee: inr(String(tile.freightPaise)),
          platformFeeGst: inr(String(tile.freightGstPaise)),
          platformFeeDescription: 'Freight',
          // A release priced before heads (R3-17): TDS and TCS as the two legacy heads.
          withholdings: [
            {
              head: 'ECOM_TDS',
              base: inr(String(tile.taxablePaise)),
              rateBps: null,
              amount: inr('11800'),
              cgst: null,
              sgst: null,
              igst: null,
              exemptReason: null,
            },
            {
              head: 'GST_TCS',
              base: inr(String(tile.taxablePaise)),
              rateBps: null,
              amount: inr('10000'),
              cgst: inr('5000'),
              sgst: inr('5000'),
              igst: inr('0'),
              exemptReason: null,
            },
          ],
        },
      ],
      payouts: [
        {
          id: 'pay_01M4T000000000000000000001',
          holdId: tile.holdId,
          amount: inr(String(tile.amountPaise - 80_800n)),
          status: 'settled',
          transferRef: 'UTR123',
          utr: null,
          createdAt: '2026-10-23T06:30:00.000Z',
          settledAt: '2026-10-23T08:30:00.000Z',
        },
      ],
      totals: {
        gross: inr('0'),
        commission: inr('0'),
        commissionGst: inr('0'),
        tds: inr('0'),
        tcs: inr('0'),
        platformFee: inr('0'),
        withholdings: [],
        net: inr('0'),
        paidOut: inr('0'),
        inTransit: inr('0'),
        failed: inr('0'),
        setOff: inr('0'),
      },
      setOffs: [],
    });
    const saved = await owner().PUT('/v1/orgs/{orgId}/tally/settings', {
      params: { path: org },
      body: {
        companyName: 'Kaveri Tiles Test Company',
        ledgers: { ...(await defaults()), bank: 'HDFC Current' },
      },
    });
    expect(saved.response.status, JSON.stringify(saved.error)).toBe(200);

    const res = await owner().GET('/v1/orgs/{orgId}/tally/export', {
      params: { path: org, query: { from: '2026-10-13', to: '2026-10-31' } },
    });
    expect(res.response.status, JSON.stringify(res.error)).toBe(200);
    expect(res.data!.counts).toEqual({
      sales: 1,
      counter: 0,
      creditNotes: 0,
      deductions: 1,
      payouts: 1,
    });
    expect(res.data!.fileName).toBe('tally-vouchers-2026-10-13-to-2026-10-31.xml');
    const format = tallyFormat();
    const read = checkTallyImport(res.data!.xml, format, [
      ...format.ledgers.filter((l) => l !== 'Bank'),
      'HDFC Current',
    ]);
    expect(read.problems).toEqual([]);
    expect(read.company).toBe('Kaveri Tiles Test Company');
    expect(read.vouchers.map((v) => [v.type, v.number])).toEqual([
      ['Sales', tile.invoiceNumber],
      ['Journal', tile.id],
      ['Receipt', 'pay_01M4T000000000000000000001'],
    ]);
    expect(read.vouchers[0]!.entries[0]).toEqual({
      ledger: 'Marketplace Settlement',
      paise: tile.amountPaise,
    });

    // Only sales: no call to Payments needed.
    h.money.down = true;
    const sales = await owner().GET('/v1/orgs/{orgId}/tally/export', {
      params: {
        path: org,
        query: { from: '2026-10-13', to: '2026-10-31', include: 'sales,counter' },
      },
    });
    expect(sales.data!.counts.sales).toBe(1);
    const down = await owner().GET('/v1/orgs/{orgId}/tally/export', {
      params: { path: org, query: { from: '2026-10-13', to: '2026-10-31' } },
    });
    expect(down.response.status).toBe(503);
    const long = await owner().GET('/v1/orgs/{orgId}/tally/export', {
      params: { path: org, query: { from: '2026-01-01', to: '2026-10-31', include: 'sales' } },
    });
    expect(code(long)).toBe('PERIOD_INVALID');
    expect(
      (
        await h.client('seller-member').GET('/v1/orgs/{orgId}/tally/export', {
          params: { path: org, query: { from: '2026-10-13', to: '2026-10-31' } },
        })
      ).response.status,
    ).toBe(403);
  });

  async function defaults() {
    return (await owner().GET('/v1/orgs/{orgId}/tally/settings', { params: { path: org } })).data!
      .ledgers;
  }

  it('previews a stock summary import, applies it once through Commerce, and refuses it late', async () => {
    const set = await m.market();
    const preview = await owner().POST('/v1/orgs/{orgId}/tally/imports', {
      params: { path: org },
      body: {
        locationId: set.blr1,
        format: 'xml',
        content: fixtureText('stock-summary.xml'),
        applyPrices: true,
      },
    });
    expect(preview.response.status, JSON.stringify(preview.error)).toBe(201);
    expect(preview.data!.rows.map((r) => [r.name, r.outcome])).toEqual([
      ['TILE-600-GRY', 'update'],
      ['Adh-20', 'unmatched'],
      ['Grout & Spacers (loose)', 'unmatched'],
    ]);
    // Nothing changed yet.
    const before = await key().GET('/seller-api/v1/offers/{offerId}', {
      params: { path: { offerId: set.tileOffer } },
    });
    expect(before.data!.stock.onHand).toBe(60);

    const applied = await owner().POST('/v1/orgs/{orgId}/tally/imports/{importId}/apply', {
      params: { path: { ...org, importId: preview.data!.id } },
    });
    expect(applied.response.status, JSON.stringify(applied.error)).toBe(200);
    expect(applied.data!.results).toEqual([
      { line: 1, offerId: set.tileOffer, outcome: 'updated', code: null, message: null },
    ]);
    const after = await key().GET('/seller-api/v1/offers/{offerId}', {
      params: { path: { offerId: set.tileOffer } },
    });
    expect(after.data).toMatchObject({ pricePaise: '105000', stock: { onHand: 42 } });
    const again = await owner().POST('/v1/orgs/{orgId}/tally/imports/{importId}/apply', {
      params: { path: { ...org, importId: preview.data!.id } },
    });
    expect(code(again)).toBe('INVALID_TRANSITION');

    const csv = await owner().POST('/v1/orgs/{orgId}/tally/imports', {
      params: { path: org },
      body: { locationId: set.blr1, format: 'csv', content: fixtureText('stock-summary.csv') },
    });
    expect(csv.data!.rows[0]).toMatchObject({ outcome: 'unchanged', newPricePaise: null });
    h.clock.advance(61 * 60_000);
    const late = await owner().POST('/v1/orgs/{orgId}/tally/imports/{importId}/apply', {
      params: { path: { ...org, importId: csv.data!.id } },
    });
    expect(code(late)).toBe('IMPORT_EXPIRED');

    // An apply cut short after its claim resumes: the rows without a result are saved.
    h.clock.set(new Date('2026-10-14T06:00:00.000Z'));
    const crashed = await owner().POST('/v1/orgs/{orgId}/tally/imports', {
      params: { path: org },
      body: {
        locationId: set.blr1,
        format: 'xml',
        content: fixtureText('stock-summary.xml').replace('42 Box', '17 Box'),
      },
    });
    await h.service.db
      .update(sellerapiTallyImports)
      .set({ status: 'applied', appliedAt: h.clock.now(), appliedBy: 'usr_crashed', results: null })
      .where(eq(sellerapiTallyImports.id, crashed.data!.id));
    const resumed = await owner().POST('/v1/orgs/{orgId}/tally/imports/{importId}/apply', {
      params: { path: { ...org, importId: crashed.data!.id } },
    });
    expect(resumed.response.status, JSON.stringify(resumed.error)).toBe(200);
    expect(resumed.data!.results).toEqual([
      expect.objectContaining({ line: 1, outcome: 'updated' }),
    ]);
    const counted = await key().GET('/seller-api/v1/offers/{offerId}', {
      params: { path: { offerId: set.tileOffer } },
    });
    expect(counted.data!.stock.onHand).toBe(17);
    const finished = await owner().POST('/v1/orgs/{orgId}/tally/imports/{importId}/apply', {
      params: { path: { ...org, importId: crashed.data!.id } },
    });
    expect(code(finished)).toBe('INVALID_TRANSITION');

    // Another seller's location or import is absent; a hostile file is refused whole.
    const two = h.client('seller-two-owner');
    expect(
      (
        await two.GET('/v1/orgs/{orgId}/tally/imports/{importId}', {
          params: { path: { orgId: SELLER_TWO, importId: preview.data!.id } },
        })
      ).response.status,
    ).toBe(404);
    const elsewhere = await owner().POST('/v1/orgs/{orgId}/tally/imports', {
      params: { path: org },
      body: { locationId: set.blr2, format: 'csv', content: fixtureText('stock-summary.csv') },
    });
    expect(elsewhere.response.status).toBe(404);
    const xxe = await owner().POST('/v1/orgs/{orgId}/tally/imports', {
      params: { path: org },
      body: {
        locationId: set.blr1,
        format: 'xml',
        content: '<!DOCTYPE x [<!ENTITY e SYSTEM "file:///etc/passwd">]><ENVELOPE>&e;</ENVELOPE>',
      },
    });
    expect(code(xxe)).toBe('FILE_INVALID');
  });
});

// Last in the file: the limit's window outlives h.reset(), so no test ping may follow it.
describe('test pings and replays (R2-70, SEL-1)', () => {
  it('takes 10 a minute from a seller, then 429, and another seller still has theirs', async () => {
    const made = await owner().POST('/v1/orgs/{orgId}/webhooks', {
      params: { path: org },
      body: { url: 'https://erp.kaveri.example/hooks', events: ['order.created'] },
    });
    expect(made.response.status, JSON.stringify(made.error)).toBe(201);
    const ping = () =>
      owner().POST('/v1/orgs/{orgId}/webhooks/{endpointId}/test', {
        params: { path: { ...org, endpointId: made.data!.endpoint.id } },
      });
    // Earlier tests in this file pinged and replayed a few times within the minute.
    let refused = 0;
    for (let n = 1; n <= 11; n += 1) if ((await ping()).response.status === 429) refused += 1;
    expect(refused).toBeGreaterThan(0);
    expect((await ping()).response.status).toBe(429);
    // Another seller's own allowance: their answer is the endpoint's absence, not the limit.
    const other = await h
      .client('seller-two-owner')
      .POST('/v1/orgs/{orgId}/webhooks/{endpointId}/test', {
        params: { path: { orgId: SELLER_TWO, endpointId: made.data!.endpoint.id } },
      });
    expect(other.response.status).toBe(404);
  });
});
