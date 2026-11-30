// Shared set-up for the materials orders tests (docs/design/materials-orders.md): a catalogue of
// tiles and adhesive, an anchor seller in Network with its Bengaluru price list, commission rules,
// and a contracted project of the customer with its site.
import { randomUUID } from 'node:crypto';
import type { KnownEvent } from '@platform/contracts';
import { createSealer, keyedHash } from '@platform/db-kit';
import { newId } from '@platform/kernel';
import { asc, eq, isNull, sql } from 'drizzle-orm';
import { expect } from 'vitest';
import { coreModules } from '../src/app';
import {
  catalogueCategories,
  materialsOrderClaims,
  materialsOrders,
  networkParties,
  networkSellerCategories,
  outboxEvents,
  projects,
} from './schema';
import { ORG_A, ORG_B, PRINCIPALS, type Harness } from './harness';
import { addPricingRule } from './preview-helpers';

export const CUSTOMER = (PRINCIPALS['household-owner'] as { userId: string }).userId;
export const SELLER = ORG_B;
export const SELLER_GSTIN = '29AAECK1234M1Z2';
export const SITE = 'adr_01M4T000000000000000ADDR01';
export const PROJECT = 'prj_01M4T000000000000000000P01';
/** ₹1,000 a box of tiles, ₹400 a bag of adhesive, both at 18% GST. */
export const TILE_PRICE = 100_000n;
export const ADHESIVE_PRICE = 40_000n;

export function commerceFixtures(harness: () => Harness) {
  const h = harness;
  const admin = () => h().client('staff-admin');
  const customer = () => h().client('household-owner');
  const seller = () => h().client('seller-owner');

  async function category(slug: string, parentId?: string) {
    const res = await admin().POST('/admin/catalogue/categories', {
      body: { slug, name: slug, ...(parentId ? { parentId } : {}) } as never,
    });
    expect(res.response.status, JSON.stringify(res.error)).toBe(201);
    return res.data!.id;
  }

  async function product(categoryId: string, slug: string, hsn: string, sku: string) {
    const res = await admin().POST('/admin/catalogue/products', {
      body: {
        categoryId,
        slug,
        title: slug.replace(/-/g, ' '),
        brand: 'Kajaria',
        description: 'For the smoke-tested floor.',
        hsn,
        attributes: {},
        variants: [{ sku, attributes: {} }],
      } as never,
    });
    expect(res.response.status, JSON.stringify(res.error)).toBe(201);
    const published = await admin().POST('/admin/catalogue/products/{id}/status', {
      params: { path: { id: res.data!.product.id } },
      body: { status: 'active' },
    });
    expect(published.response.status, JSON.stringify(published.error)).toBe(200);
    return res.data!.product.variants[0]!.id;
  }

  /**
   * Ops approved these categories (and so everything below them) for the seller (seller-hub.md
   * S2); with none named, every top-level category there is now.
   */
  async function approveCategories(orgId = SELLER, categoryIds?: readonly string[]) {
    const now = h().clock.now();
    const ids =
      categoryIds ??
      (
        await h()
          .service.db.select({ id: catalogueCategories.id })
          .from(catalogueCategories)
          .where(isNull(catalogueCategories.parentId))
      ).map((c) => c.id);
    for (const categoryId of ids) {
      await h()
        .service.db.insert(networkSellerCategories)
        .values({
          orgId,
          categoryId,
          status: 'approved',
          requestedBy: 'usr_ops',
          requestedAt: now,
          decidedBy: 'usr_ops',
          decidedAt: now,
          createdAt: now,
          updatedAt: now,
        })
        .onConflictDoNothing();
    }
  }

  /** The anchor seller as Network holds it once Ops verified it and its payout account opened. */
  async function sellerParty(
    orgId = SELLER,
    extra: Partial<typeof networkParties.$inferInsert> = {},
    options: { approve?: boolean } = {},
  ) {
    const now = h().clock.now();
    await h()
      .service.db.insert(networkParties)
      .values({
        orgId,
        kind: 'seller',
        status: 'verified',
        legalName: 'Kaveri Building Supplies Pvt Ltd',
        businessType: 'private_limited',
        // Sealed with core-api's keys, as Network stores it (SVC-13).
        panEnc: createSealer(h().crm.dataKey).seal('AAECK1234M'),
        panHash: keyedHash(h().crm.hmacKey, 'AAECK1234M'),
        panVerifiedAt: now,
        gstClassification: 'registered',
        gstin: SELLER_GSTIN,
        gstinVerifiedAt: now,
        gstStateCode: '29',
        suppliesMaterials: true,
        trades: [],
        servicePincodes: [],
        registeredAddress: {
          line1: '14 Old Madras Road',
          line2: null,
          city: 'Bengaluru',
          state: 'KA',
          pincode: '560016',
        },
        verifiedAt: now,
        payoutStatus: 'activated',
        createdBy: 'usr_ops',
        createdAt: now,
        updatedAt: now,
        ...extra,
      });
    if (options.approve) await approveCategories(orgId);
  }

  /** A contracted project of the customer at its Bengaluru site, with ORG_A contracted. */
  async function project(status = 'contracted', id = PROJECT) {
    const now = h().clock.now();
    await h()
      .service.db.insert(projects)
      .values({
        id,
        customerId: CUSTOMER,
        serviceCode: 'tiling',
        path: 'quote',
        addressId: SITE,
        city: 'Bengaluru',
        pincode: '560038',
        request: { scope: 'Retile the floor' } as never,
        photoIds: [],
        status: status as never,
        vendorOrgId: ORG_A,
        version: 1,
        createdAt: now,
        updatedAt: now,
      });
  }

  /** Tiles and adhesive on sale, the seller's prices, commission rules and the project. */
  async function setUp(options: { tilePrice?: bigint } = {}) {
    const now = h().clock.now().toISOString();
    for (const code of ['69072100', '3214']) {
      await admin().POST('/admin/pricing/tax-rates', {
        body: { code, rateBps: 1800, effectiveFrom: now },
      });
    }
    const root = await category('materials');
    const tilesId = await category('tiles', root);
    const adhesivesId = await category('adhesives', root);
    const tiles = await product(tilesId, 'grey-floor-tile', '69072100', 'TILE-600-GRY');
    const adhesive = await product(adhesivesId, 'tile-adhesive-20kg', '3214', 'ADH-20');
    // Q9: 5% on materials (tiles inherit it from the parent), 3% on adhesives, 2% otherwise.
    for (const [scope, rateBps] of [
      [`category:${root}`, 500],
      [`category:${adhesivesId}`, 300],
      ['default', 200],
    ] as const) {
      const rule = await addPricingRule(h(), admin(), {
        kind: 'commission',
        scope,
        rateBps,
        effectiveFrom: now,
      });
      expect(rule.response.status, JSON.stringify(rule.error)).toBe(201);
    }
    // The anchor seller sells materials (seller-hub.md S2).
    await sellerParty(SELLER, {}, { approve: true });
    await project();
    h().addresses.set(SITE, {
      id: SITE,
      ownerId: CUSTOMER,
      line1: '12, 4th Cross, Indiranagar',
      line2: null,
      landmark: 'Near the park',
      city: 'Bengaluru',
      stateCode: 'KA',
      pincode: '560038',
      contactName: 'Asha',
    });
    const prices = await admin().PUT('/admin/commerce/price-list', {
      body: {
        sellerOrgId: SELLER,
        city: 'Bengaluru',
        items: [
          { variantId: tiles, pricePaise: String(options.tilePrice ?? TILE_PRICE), unit: 'BOX' },
          { variantId: adhesive, pricePaise: String(ADHESIVE_PRICE), unit: 'BAG', minQuantity: 2 },
        ],
      },
    });
    expect(prices.response.status, JSON.stringify(prices.error)).toBe(200);
    return { tiles, adhesive, root, tilesId, adhesivesId };
  }

  async function listItem(variantId: string, quantity: number) {
    const res = await customer().POST('/v1/projects/{projectId}/materials', {
      params: { path: { projectId: PROJECT } },
      body: { variantId, quantity },
    });
    expect(res.response.status, JSON.stringify(res.error)).toBe(201);
    return res.data!.id;
  }

  /** Places an order for these list lines from the seller; returns the checkout. */
  async function place(lines: { itemId: string; quantity: number }[], extra: object = {}) {
    const res = await customer().POST('/v1/projects/{projectId}/materials-orders', {
      params: { path: { projectId: PROJECT }, header: { 'idempotency-key': randomUUID() } },
      body: { sellerOrgId: SELLER, lines, ...extra },
    });
    expect(res.response.status, JSON.stringify(res.error)).toBe(201);
    return res.data!;
  }

  const row = async (id: string) =>
    (await h().service.db.select().from(materialsOrders).where(eq(materialsOrders.id, id)))[0]!;
  const claimRow = async (orderId: string) =>
    (
      await h()
        .service.db.select()
        .from(materialsOrderClaims)
        .where(eq(materialsOrderClaims.orderId, orderId))
    )[0];

  /** Payments' event about an order's hold, as the consumer would apply it. */
  const paymentEvent = (type: string, data: Record<string, unknown>) =>
    coreModules(h().deps).commerce.handleEvent({
      type,
      data: { purpose: 'order', ...data },
    } as unknown as KnownEvent);

  /** 10 boxes of tiles and 5 bags of adhesive: ₹14,160 with GST; paid into the hold. */
  async function paid(quantities: { tiles?: number; adhesive?: number } = {}) {
    const { tiles, adhesive } = await setUp();
    const tileItem = await listItem(tiles, quantities.tiles ?? 10);
    const adhesiveItem = await listItem(adhesive, quantities.adhesive ?? 5);
    const placed = await place([
      { itemId: tileItem, quantity: quantities.tiles ?? 10 },
      { itemId: adhesiveItem, quantity: quantities.adhesive ?? 5 },
    ]);
    const order = await row(placed.order.id);
    await paymentEvent('payments.hold.held.v1', { holdId: order.holdId, purposeRef: order.id });
    return row(order.id);
  }

  const sellerPath = (id: string) => ({ params: { path: { orgId: SELLER, id } } });

  async function confirmed(quantities: { tiles?: number; adhesive?: number } = {}) {
    const order = await paid(quantities);
    const res = await seller().POST('/v1/orgs/{orgId}/materials-orders/{id}/confirm', {
      ...sellerPath(order.id),
      body: { promisedDate: '2026-10-16' },
    });
    expect(res.response.status, JSON.stringify(res.error)).toBe(200);
    return row(order.id);
  }

  /** A proof photo uploaded by the seller organisation (or, for Ops, the platform). */
  async function proof(
    owner: { kind: 'org'; id: string } | { kind: 'platform' } = {
      kind: 'org',
      id: SELLER,
    },
  ) {
    const id = newId('med');
    const ownerId = owner.kind === 'org' ? owner.id : '';
    await h().service.db.execute(
      sql`insert into media_objects (id, purpose, owner_kind, owner_id, storage_key, content_type, size_bytes, status, created_by, created_at, updated_at) values (${id}, 'proof_photo', ${owner.kind}, ${ownerId}, ${`k/${id}`}, 'image/jpeg', 1, 'ready', 'usr_s', now(), now())`,
    );
    return id;
  }

  /** The customer's own site photo of damage. */
  async function sitePhoto(userId = CUSTOMER) {
    const id = newId('med');
    await h().service.db.execute(
      sql`insert into media_objects (id, purpose, owner_kind, owner_id, storage_key, content_type, size_bytes, status, created_by, created_at, updated_at) values (${id}, 'site_photo', 'user', ${userId}, ${`k/${id}`}, 'image/jpeg', 1, 'ready', ${userId}, now(), now())`,
    );
    return id;
  }

  const events = async (type: string) =>
    (
      await h()
        .service.db.select()
        .from(outboxEvents)
        .where(eq(outboxEvents.type, type))
        .orderBy(asc(outboxEvents.createdAt), asc(outboxEvents.id))
    ).map((e) => (e.envelope as { data: Record<string, unknown> }).data);

  return {
    admin,
    customer,
    seller,
    category,
    product,
    setUp,
    sellerParty,
    approveCategories,
    project,
    listItem,
    place,
    row,
    claimRow,
    paymentEvent,
    paid,
    confirmed,
    sellerPath,
    proof,
    sitePhoto,
    events,
    ORG_A,
  };
}
