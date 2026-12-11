// A business's order search over the API (docs/design/purchasing.md §9.3): two businesses each
// with orders of their own; one's members find theirs by site, status, dates, supplier, category,
// material, purchase order number and order id, a page at a time, with a held payout named; and
// never the other's, whatever id, number, site or path they pass.
import { randomUUID } from 'node:crypto';
import { istDate } from '@platform/kernel';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { commerceCartBuyers, commerceInvoiceMatches } from './schema';
import { SELLER, SITE } from './commerce-fixtures';
import { ORG_T, PRINCIPALS, startHarness, type Harness } from './harness';
import { CONTACT, marketplaceFixtures, SELLER_TWO } from './marketplace-fixtures';
import { DESIGN_FIRM } from './trade-fixtures';

/** A second buying business and its owner. Ids as the routes take them (no I, L, O or U). */
const ORG_T2 = 'org_01M4T0000000000000000000T2';
const SECOND_OWNER = 'trade-two-owner';
PRINCIPALS[SECOND_OWNER] = {
  kind: 'user',
  userId: 'usr_01M4T00000000000000TWNER2',
  sessionId: 'ses_trade_two',
  activeOrg: { id: ORG_T2, kind: 'trade_buyer', role: 'owner' },
  memberships: [{ orgId: ORG_T2, kind: 'trade_buyer', role: 'owner' }],
  permissions: [
    'org:read',
    'org:network:read',
    'org:network:manage',
    'org:purchases:read',
    'org:purchases:prepare',
    'org:purchases:place',
  ],
};
const SECOND_FIRM = {
  ...DESIGN_FIRM,
  legalName: 'Second Builders Private Limited',
  pan: 'AAFCB5678K',
  gstin: '29AAFCB5678K1Z1',
  registeredAddress: { ...DESIGN_FIRM.registeredAddress, line1: '9 Residency Road' },
};
const FIRST_SITE = 'adr_01M4T0000000000000000S1TE1';
const SECOND_SITE = 'adr_01M4T0000000000000000S1TE2';
const DAY_MS = 86_400_000;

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
  await h.service.db.delete(commerceCartBuyers);
  m.reset();
});

type Client = ReturnType<Harness['client']>;
type Query = Record<string, string | number>;
interface Row {
  orderId: string;
  checkoutId: string;
  purchaseOrderId: string | null;
  purchaseOrderNumber: string | null;
  site: { id: string; name: string } | null;
  supplier: { orgId: string; legalName: string | null };
  status: string;
  lineCount: number;
  totalPaise: string;
  createdAt: string;
  wantedBy: string | null;
  promisedDate: string | null;
  dispatchedAt: string | null;
  deliveredAt: string | null;
  hold: { reason: string; findings: string[] } | null;
}
interface Found {
  response: Response;
  error?: unknown;
  data?: { orders: Row[]; next: string | null };
}

const owner = () => h.client('trade-owner');
const member = () => h.client('trade-member');
const secondOwner = () => h.client(SECOND_OWNER);
const seller = () => h.client('seller-owner');
const code = (res: { error?: unknown }) =>
  (res.error as { error?: { code?: string } } | undefined)?.error?.code;
const keyed = () => ({ header: { 'idempotency-key': randomUUID() } });

/** The search, by its template (the route before the contracts are regenerated). */
const search = (who: Client, query: Query = {}, orgId = ORG_T) =>
  (who.GET as unknown as (path: string, options: unknown) => Promise<Found>).call(
    who,
    '/v1/orgs/{orgId}/orders/search',
    { params: { path: { orgId }, query } },
  );
/** A search that must succeed. */
async function found(who: Client, query: Query = {}, orgId = ORG_T) {
  const res = await search(who, query, orgId);
  expect(res.response.status, JSON.stringify(res.error)).toBe(200);
  return res.data!;
}
const idsOf = (rows: Row[]) => rows.map((r) => r.orderId).sort();
/** The first business's member's search: the ids found, sorted. */
const of = async (query: Query) => idsOf((await found(member(), query)).orders);

/** A business verified by Network with the gold tier, so its members may buy for it. */
async function verified(who: Client, orgId: string, firm: object) {
  const at = { params: { path: { orgId } } };
  await who.PUT('/v1/orgs/{orgId}/network', { ...at, body: firm as never });
  await who.POST('/v1/orgs/{orgId}/network/submit', at);
  const approved = await h.client('staff-ops').POST('/admin/network/parties/{orgId}/decision', {
    ...at,
    body: { decision: 'approve', note: 'GST and PAN checked.', tradeTier: 'gold' },
  });
  expect(approved.response.status, JSON.stringify(approved.error)).toBe(200);
}

/** A site of the business, at one of its own addresses. */
async function site(who: Client, orgId: string, addressId: string, name: string) {
  h.addresses.set(addressId, {
    id: addressId,
    ownerId: orgId,
    line1: '4 Site Road',
    line2: null,
    landmark: null,
    city: 'Bengaluru',
    stateCode: 'KA',
    pincode: '560038',
    contactName: null,
  });
  const made = await who.POST('/v1/orgs/{orgId}/procurement-contexts', {
    params: { path: { orgId } },
    body: { name, siteAddressId: addressId } as never,
  });
  expect(made.response.status, JSON.stringify(made.error)).toBe(201);
  return made.data!.id;
}

async function addLine(who: Client, variantId: string, quantity: number, offerId?: string) {
  const res = await who.PUT('/v1/cart/lines/{variantId}', {
    params: { path: { variantId } },
    body: { quantity, ...(offerId ? { offerId } : { city: 'Bengaluru' }) },
  });
  expect(res.response.status, JSON.stringify(res.error)).toBe(200);
}

/** The cart checked out for the business: for its site, or to the member's own address. */
async function checkOut(who: Client, orgId: string, where: { siteId: string } | 'own-address') {
  const chosen = await who.PUT('/v1/cart/buyer', { body: { orgId } });
  expect(chosen.response.status, JSON.stringify(chosen.error)).toBe(200);
  const placed = await who.POST('/v1/checkouts', {
    params: keyed(),
    body: (where === 'own-address'
      ? { addressId: SITE, contact: CONTACT }
      : { contact: CONTACT, procurementContextId: where.siteId }) as never,
  });
  expect(placed.response.status, JSON.stringify(placed.error)).toBe(201);
  return placed.data!.checkout;
}

/**
 * Two businesses and their orders, a day apart:
 * - the first: tiles (accepted for 20 October and dispatched) and adhesive (paid) for its site;
 *   a day on, tiles to a member's address, paid, its payout held by the invoice match; a day
 *   on, tiles for its site, not yet paid;
 * - the second: tiles for its own site, paid.
 */
async function world() {
  const set = await m.market();
  const tier = await m.admin().POST('/admin/pricing/trade-tiers', {
    body: {
      tier: 'gold',
      scope: 'default',
      discountBps: 1000,
      effectiveFrom: h.clock.now().toISOString(),
    },
  });
  expect(tier.response.status, JSON.stringify(tier.error)).toBe(201);
  await verified(owner(), ORG_T, DESIGN_FIRM);
  await verified(secondOwner(), ORG_T2, SECOND_FIRM);
  const firstSite = await site(owner(), ORG_T, FIRST_SITE, 'Villa E');
  const secondSite = await site(secondOwner(), ORG_T2, SECOND_SITE, 'Tower B');
  const bySeller = async (orders: { id: string }[]) =>
    Object.fromEntries(
      await Promise.all(orders.map(async (x) => [(await m.order(x.id)).sellerOrgId, x.id])),
    ) as Record<string, string>;

  // Day one: two suppliers' orders for the first business's site.
  const dayOne = istDate(h.clock.now());
  await addLine(owner(), set.tiles, 10);
  await addLine(owner(), set.adhesive, 5, set.adhesiveOffer);
  const first = await checkOut(owner(), ORG_T, { siteId: firstSite });
  await m.pay(first);
  const firstOrders = await bySeller(first.orders);
  const dispatched = firstOrders[SELLER]!;
  const adhesive = firstOrders[SELLER_TWO]!;
  const at = { params: { path: { orgId: SELLER, id: dispatched } } };
  const accepted = await seller().POST('/v1/orgs/{orgId}/seller-orders/{id}/accept', {
    ...at,
    body: { promisedDate: '2026-10-20' },
  });
  expect(accepted.response.status, JSON.stringify(accepted.error)).toBe(200);
  const sent = await seller().POST('/v1/orgs/{orgId}/seller-orders/{id}/dispatch', {
    ...at,
    body: { vehicleNumber: 'KA01AB1234' },
  });
  expect(sent.response.status, JSON.stringify(sent.error)).toBe(200);

  // Day two: an order to a member's address, its payout held by the invoice match.
  h.clock.advance(DAY_MS);
  const dayTwo = istDate(h.clock.now());
  await addLine(owner(), set.tiles, 4);
  const second = await checkOut(owner(), ORG_T, 'own-address');
  await m.pay(second);
  const held = second.orders[0]!.id;
  const now = h.clock.now();
  await h.service.db.insert(commerceInvoiceMatches).values({
    orderId: held,
    status: 'exceptions',
    // One blocking finding stands; another was overridden and holds nothing.
    findings: [
      {
        key: 'line:1:qty_over_ordered',
        code: 'qty_over_ordered',
        blocks: true,
        overridden: null,
        fingerprint: 'f1',
        firstSeen: now.toISOString(),
      },
      {
        key: 'line:1:qty_over_received',
        code: 'qty_over_received',
        blocks: true,
        overridden: { side: 'ops', by: 'stf_x', at: now.toISOString() },
        fingerprint: 'f2',
        firstSeen: now.toISOString(),
      },
    ] as never,
    holdsPayout: true,
    remedy: 'hold_payout',
    checkedAt: now,
    version: 1,
    updatedAt: now,
  });

  // Day three: an order for the site, not yet paid.
  h.clock.advance(DAY_MS);
  const dayThree = istDate(h.clock.now());
  await addLine(owner(), set.tiles, 2);
  const third = await checkOut(owner(), ORG_T, { siteId: firstSite });
  const unpaid = third.orders[0]!.id;

  // The second business's own order, the same day.
  await addLine(secondOwner(), set.tiles, 3);
  const other = await checkOut(secondOwner(), ORG_T2, { siteId: secondSite });
  await m.pay(other);
  const others = other.orders[0]!.id;

  return {
    set,
    firstSite,
    secondSite,
    dispatched,
    adhesive,
    held,
    unpaid,
    others,
    dayOne,
    dayTwo,
    dayThree,
  };
}

describe('a business’s order search', () => {
  it('lists the business’s own orders, the latest first, each with what a list needs', async () => {
    const w = await world();
    const { orders, next } = await found(member());
    expect(next).toBeNull();
    expect(idsOf(orders)).toEqual([w.dispatched, w.adhesive, w.held, w.unpaid].sort());
    expect(orders[0]!.orderId).toBe(w.unpaid);
    expect(orders[1]!.orderId).toBe(w.held);
    const times = orders.map((r) => r.createdAt);
    expect(times).toEqual([...times].sort().reverse());

    const row = orders.find((r) => r.orderId === w.dispatched)!;
    const order = await m.order(w.dispatched);
    expect(row).toMatchObject({
      checkoutId: order.checkoutId,
      purchaseOrderNumber: expect.stringMatching(/^PO\//),
      site: { id: w.firstSite, name: 'Villa E' },
      supplier: { orgId: SELLER, legalName: expect.any(String) },
      status: 'dispatched',
      lineCount: 1,
      totalPaise: String(order.amountPaise + order.freightPaise + order.freightGstPaise),
      promisedDate: '2026-10-20',
      deliveredAt: null,
      hold: null,
    });
    expect(row.dispatchedAt).not.toBeNull();
    expect(row.purchaseOrderId).toMatch(/^cpo_/);

    // Not paid yet: its purchase order has no number. Bought to a member's address: no site.
    expect(orders.find((r) => r.orderId === w.unpaid)).toMatchObject({
      status: 'pending_payment',
      purchaseOrderNumber: null,
    });
    expect(orders.find((r) => r.orderId === w.held)!.site).toBeNull();
  });

  it('names why a payout is held: the blocking findings not overridden', async () => {
    const w = await world();
    const { orders } = await found(member(), { q: w.held });
    expect(orders).toHaveLength(1);
    expect(orders[0]!.hold).toEqual({ reason: 'invoice_mismatch', findings: ['qty_over_ordered'] });
  });

  it('filters by status, site, supplier, category, material and variant', async () => {
    const w = await world();
    expect(await of({ status: 'dispatched' })).toEqual([w.dispatched]);
    expect(await of({ status: 'paid,pending_payment' })).toEqual(
      [w.adhesive, w.held, w.unpaid].sort(),
    );
    expect(await of({ status: 'released' })).toEqual([]);
    expect(await of({ siteId: w.firstSite })).toEqual([w.dispatched, w.adhesive, w.unpaid].sort());
    expect(await of({ supplierOrgId: SELLER_TWO })).toEqual([w.adhesive]);
    expect(await of({ categoryId: w.set.tilesId })).toEqual(
      [w.dispatched, w.held, w.unpaid].sort(),
    );
    expect(await of({ variantId: w.set.adhesive })).toEqual([w.adhesive]);
    const { sku } = (await m.order(w.adhesive)).lines[0]!;
    expect(await of({ material: sku.toLowerCase() })).toEqual([w.adhesive]);
    // A wildcard is the caller's own character, not a pattern.
    expect(await of({ material: '%%' })).toEqual([]);
    // Filters narrow together.
    expect(await of({ siteId: w.firstSite, status: 'paid', supplierOrgId: SELLER_TWO })).toEqual([
      w.adhesive,
    ]);
    expect(
      await of({ siteId: w.firstSite, status: 'dispatched', supplierOrgId: SELLER_TWO }),
    ).toEqual([]);

    const unknownStatus = await search(member(), { status: 'paid,lost' });
    expect([400, 422]).toContain(unknownStatus.response.status);
  });

  it('filters by the day placed and the delivery date expected', async () => {
    const w = await world();
    expect(await of({ createdFrom: w.dayTwo, createdTo: w.dayTwo })).toEqual([w.held]);
    expect(await of({ createdFrom: w.dayTwo })).toEqual([w.held, w.unpaid].sort());
    expect(await of({ createdTo: w.dayOne })).toEqual([w.dispatched, w.adhesive].sort());
    expect(await of({ expectedFrom: '2026-10-20', expectedTo: '2026-10-20' })).toEqual([
      w.dispatched,
    ]);
    expect(await of({ expectedFrom: '2026-10-21' })).toEqual([]);

    const backwards = await search(member(), { createdFrom: w.dayThree, createdTo: w.dayTwo });
    expect(backwards.response.status).toBe(422);
    expect(code(backwards)).toBe('DATE_INVALID');
  });

  it('finds by part of a purchase order’s number or by an order’s id', async () => {
    const w = await world();
    const all = (await found(member())).orders;
    const number = all.find((r) => r.orderId === w.held)!.purchaseOrderNumber!;

    expect(await of({ q: number })).toEqual([w.held]);
    expect(await of({ q: number.toLowerCase().slice(0, 3) })).toEqual(
      [w.dispatched, w.adhesive, w.held].sort(),
    );
    expect(await of({ q: w.adhesive })).toEqual([w.adhesive]);
    expect(await of({ q: 'PO/0000/99999' })).toEqual([]);
  });

  it('pages by cursor, with a capped page', async () => {
    const w = await world();
    const one = await found(member(), { limit: 2 });
    expect(one.orders).toHaveLength(2);
    expect(one.next).not.toBeNull();
    const two = await found(member(), { limit: 2, cursor: one.next! });
    expect(two.orders).toHaveLength(2);
    expect(two.next).toBeNull();
    expect(idsOf([...one.orders, ...two.orders])).toEqual(
      [w.dispatched, w.adhesive, w.held, w.unpaid].sort(),
    );

    // A cursor keeps the filters' meaning: the rest of the same search.
    const filtered = await found(member(), { siteId: w.firstSite, limit: 1 });
    const rest = await found(member(), { siteId: w.firstSite, limit: 2, cursor: filtered.next! });
    expect(idsOf([...filtered.orders, ...rest.orders])).toEqual(
      [w.dispatched, w.adhesive, w.unpaid].sort(),
    );
    expect(rest.next).toBeNull();

    const exact = await found(member(), { limit: 4 });
    expect(exact.orders).toHaveLength(4);
    expect(exact.next).toBeNull();

    for (const limit of [0, 101]) {
      expect([400, 422]).toContain((await search(member(), { limit })).response.status);
    }
    const junk = await search(member(), { cursor: 'junk' });
    expect(junk.response.status).toBe(400);
    expect(code(junk)).toBe('CURSOR_INVALID');
  });

  it('never shows another business’s orders, whatever is passed', async () => {
    const w = await world();
    const theirs = (await found(secondOwner(), {}, ORG_T2)).orders;
    expect(idsOf(theirs)).toEqual([w.others]);
    expect(theirs[0]!.site).toEqual({ id: w.secondSite, name: 'Tower B' });
    const theirNumber = theirs[0]!.purchaseOrderNumber!;

    // The first business's member passes the second's order id, site and purchase order number.
    expect(await of({ q: w.others })).toEqual([]);
    expect(await of({ siteId: w.secondSite })).toEqual([]);
    expect(await of({ q: theirNumber })).not.toContain(w.others);
    const everything = (await found(member(), { limit: 100 })).orders;
    expect(everything.map((r) => r.orderId)).not.toContain(w.others);
    expect(everything.every((r) => r.site?.id !== w.secondSite)).toBe(true);
    // No query parameter names a business.
    const named = await search(member(), { buyerOrgId: ORG_T2 });
    expect([400, 422]).toContain(named.response.status);

    // And the other way round.
    for (const id of [w.dispatched, w.adhesive, w.held, w.unpaid]) {
      expect((await found(secondOwner(), { q: id }, ORG_T2)).orders).toEqual([]);
    }
    expect((await found(secondOwner(), { siteId: w.firstSite }, ORG_T2)).orders).toEqual([]);

    // The organisation is the session's: another's path is refused, not searched.
    expect((await search(member(), {}, ORG_T2)).response.status).toBe(403);
    expect((await search(secondOwner(), {}, ORG_T)).response.status).toBe(403);
    // A vendor, a supplier, Ops and nobody.
    expect((await search(h.client('org-owner'))).response.status).toBe(403);
    expect((await search(seller())).response.status).toBe(403);
    expect((await search(h.client('staff-ops'))).response.status).toBe(403);
    expect((await search(h.client())).response.status).toBe(401);
  });
});
