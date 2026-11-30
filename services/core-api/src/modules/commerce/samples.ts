// Samples (docs/design/samples.md, D22): a seller's sample offer per variant (S1), the sample box
// in the cart (S2: at most five, also under concurrent adds), sample stock taken by a checkout and
// given back when it lapses or is cancelled (S3), and each delivered sample line's fee refunded to
// source by Payments, once, when the same customer's order of the product, paid within 90 days of
// the sample's delivery, is delivered (S5, S6). {Brand} funds the refund (Q5): the seller's sample
// order, invoice and release are untouched, and no balance is ever kept (D12). What one product
// order brings back is capped by its goods' value (S8), and a member of the sample's seller
// neither boxes its samples nor gets their fees back (S9).
import {
  SampleConvertedV1,
  SampleDeliveredV1,
  SampleRefundStartedV1,
  type KnownEvent,
} from '@platform/contracts';
import { sameCity } from '@platform/contracts/cities';
import { AppError, newId, type Clock } from '@platform/kernel';
import type { Db, Tx } from '@platform/outbox';
import { and, asc, eq, gt, inArray, isNotNull, lt, lte, notInArray, sql } from 'drizzle-orm';
import { paymentsKey } from '../payments-client';
import type { SettingsReader } from '../settings';
import { refundExpectedBy } from './checkout-rules';
import type { CheckoutPayments, CommercePorts, PlatformRefund, SellerMembers } from './ports';
import type { OrderStatus } from './rules';
import {
  assertNoPendingSample,
  assertNotOwnSample,
  assertSampleRoom,
  assertSampleTerms,
  cappedRefund,
  isSellerMember,
  MAX_SAMPLE_REFUND_ATTEMPTS,
  qualifies,
  refundWindowEnds,
  SAMPLE_REFUND,
  type SampleRefundClosedReason,
  type SampleRefundStatus,
} from './sample-rules';
import { commercePriceItems, materialsOrders, offerOnSale, type MaterialsOrder } from './schema';
import { commerceCheckouts } from './schema-marketplace';
import {
  commerceCartSamples,
  commerceSampleOffers,
  commerceSampleRefunds,
  type CartSample,
  type SampleOffer,
  type SampleRefund,
} from './schema-samples';
import {
  REFUND_DAYS,
  SAMPLE_EXPIRE_DAYS,
  SAMPLE_MAX_PRICE,
  SAMPLE_REFUND_DAYS,
  SAMPLES_PER_ORDER,
} from './settings';
import { orderStore, type Actor } from './store';

/** A seller's sample terms (S1). */
export interface SampleTerms {
  pricePaise: bigint;
  stock: number;
  nextDay: boolean;
  active: boolean;
}

/** A sample the storefront may offer: the sample offer with its offer's seller and origin. */
export interface AvailableSample {
  sample: SampleOffer;
  sellerOrgId: string;
  locationId: string | null;
  city: string;
}

/** Orders whose goods never reached the customer, or went back: they convert no sample. */
const NOT_DELIVERED: OrderStatus[] = ['pending_payment', 'paid', 'confirmed', 'dispatched'];
const GONE: OrderStatus[] = ['cancelled', 'refunding', 'refunded'];
const SWEEP_BATCH = 50;
const RETRY_AFTER_MS = 15 * 60_000;
/** A refund Payments took but never answered for (its event lost): looked up after this long. */
const CHECK_REQUESTED_AFTER_MS = 6 * 3_600_000;
/** Payments' refund states that will never pay: asked again under the next key. */
const FAILED_REFUND = new Set(['failed', 'rejected']);
/** The refund's reason, with the window this sample was delivered under (C3). */
const refundReason = (row: { deliveredAt: Date; windowEndsAt: Date }) =>
  `Sample fee: the product was ordered within ${Math.round((row.windowEndsAt.getTime() - row.deliveredAt.getTime()) / 86_400_000)} days`;
/** The fee states whose amounts count against a product order's cap (S8). */
const UNDER_CAP: SampleRefundStatus[] = ['due', 'requested', 'refunded'];

const notOffered = () =>
  new AppError('SAMPLE_NOT_OFFERED', 422, 'No seller offers a sample of this item now.');
const boxLock = (customerId: string) =>
  sql`select pg_advisory_xact_lock(hashtext(${`commerce-cart-samples:${customerId}`}))`;
const paidOf = (line: { totalPaise: string; discountPaise?: string | undefined }) =>
  BigInt(line.totalPaise) - BigInt(line.discountPaise ?? '0');

export function createSamples(deps: {
  db: Db;
  clock: Clock;
  ports: CommercePorts;
  payments: CheckoutPayments;
  sellerMembers?: SellerMembers | undefined;
  settings: SettingsReader;
}) {
  const { db, clock, ports, payments, settings } = deps;
  const { audit, publish } = orderStore(db, clock);

  /** The sample offers on sale now (their offer active and not blocked), with stock. */
  async function available(
    where: { variantId?: string; offerIds?: readonly string[] },
    exec: Db | Tx = db,
  ): Promise<AvailableSample[]> {
    const rows = await exec
      .select({
        sample: commerceSampleOffers,
        sellerOrgId: commercePriceItems.sellerOrgId,
        locationId: commercePriceItems.locationId,
        city: commercePriceItems.city,
        variantId: commercePriceItems.variantId,
      })
      .from(commerceSampleOffers)
      .innerJoin(commercePriceItems, eq(commercePriceItems.id, commerceSampleOffers.offerId))
      .where(
        and(
          eq(commerceSampleOffers.status, 'active'),
          gt(commerceSampleOffers.stock, 0),
          offerOnSale(),
          where.variantId ? eq(commerceSampleOffers.variantId, where.variantId) : undefined,
          where.offerIds ? inArray(commerceSampleOffers.offerId, [...where.offerIds]) : undefined,
        ),
      )
      .orderBy(asc(commerceSampleOffers.pricePaise), asc(commerceSampleOffers.id));
    return rows.filter((r) => r.variantId === r.sample.variantId);
  }

  /** A city-wide offer's sample reaches only its own city (marketplace-orders.md Q12). */
  const servesCity = (s: AvailableSample, city: string | null) =>
    s.locationId !== null || city === null || sameCity(s.city, city);

  async function lockRefund(tx: Tx, id: string): Promise<SampleRefund> {
    const [row] = await tx
      .select()
      .from(commerceSampleRefunds)
      .where(eq(commerceSampleRefunds.id, id))
      .for('update');
    if (!row) throw new AppError('NOT_FOUND', 404, 'No such sample.');
    return row;
  }

  async function moveRefund(
    tx: Tx,
    row: SampleRefund,
    status: SampleRefundStatus,
    set: Partial<SampleRefund>,
  ): Promise<SampleRefund> {
    if (status !== row.status) SAMPLE_REFUND.assert(row.status, status);
    const [updated] = await tx
      .update(commerceSampleRefunds)
      .set({ ...set, status, version: row.version + 1, updatedAt: clock.now() })
      .where(eq(commerceSampleRefunds.id, row.id))
      .returning();
    await audit(
      tx,
      null,
      `commerce.sample_refund.${status}`,
      { type: 'sample_refund', id: row.id },
      { from: row.status, orderId: row.orderId, productOrderId: updated!.productOrderId },
    );
    return updated!;
  }

  /** Each goods line's product, by variant: an order's samples are left out. */
  async function productOfLines(order: MaterialsOrder): Promise<Map<string, string>> {
    const ids = [...new Set(order.lines.filter((l) => !l.sample).map((l) => l.variantId))];
    if (ids.length === 0) return new Map();
    return new Map((await ports.variants(ids)).map((v) => [v.id, v.productId]));
  }

  /** S8: what the customer paid for the product's goods in the order, with GST, not freight. */
  async function goodsPaiseOf(order: MaterialsOrder, productId: string): Promise<bigint> {
    const products = await productOfLines(order);
    return order.lines
      .filter((l) => !l.sample && products.get(l.variantId) === productId)
      .reduce((sum, l) => sum + paidOf(l), 0n);
  }

  /** S8: the fees this product order already brings back for the product. */
  async function underCap(tx: Tx, productOrderId: string, productId: string): Promise<bigint> {
    const [row] = await tx
      .select({ paise: sql<string | null>`sum(${commerceSampleRefunds.refundPaise})` })
      .from(commerceSampleRefunds)
      .where(
        and(
          eq(commerceSampleRefunds.productOrderId, productOrderId),
          eq(commerceSampleRefunds.productId, productId),
          inArray(commerceSampleRefunds.status, UNDER_CAP),
        ),
      );
    return BigInt(row?.paise ?? 0);
  }

  /**
   * S6: the product's order was delivered: the sample's fee is due back, once, as far as that
   * order's goods of the product reach (S8); with no room left, it does not qualify.
   */
  async function markDue(tx: Tx, row: SampleRefund, productOrder: MaterialsOrder) {
    // The cap's lock before the row's, so two deliveries counting one order wait in turn.
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtext(${`commerce-sample-cap:${productOrder.id}:${row.productId}`}))`,
    );
    const locked = await lockRefund(tx, row.id);
    if (locked.status !== 'waiting') return;
    const refundPaise = cappedRefund(
      locked.amountPaise,
      await goodsPaiseOf(productOrder, locked.productId),
      await underCap(tx, productOrder.id, locked.productId),
    );
    const now = clock.now();
    if (refundPaise === 0n) {
      await moveRefund(tx, locked, 'not_qualifying', {
        productOrderId: productOrder.id,
        closedReason: 'over_cap',
        closedAt: now,
      });
      return;
    }
    const due = await moveRefund(tx, locked, 'due', {
      productOrderId: productOrder.id,
      dueAt: now,
      refundPaise,
    });
    await publish(tx, SampleConvertedV1, {
      sampleRefundId: due.id,
      orderId: due.orderId,
      productOrderId: productOrder.id,
      customerId: due.customerId,
      productId: due.productId,
      amountPaise: String(refundPaise),
    });
  }

  /** A fee that will not be refunded, and why (S7, S8, S9); only from `from`. */
  async function close(
    id: string,
    from: SampleRefundStatus,
    status: 'not_qualifying' | 'not_refundable',
    reason: SampleRefundClosedReason,
  ) {
    await db.transaction(async (tx) => {
      const row = await lockRefund(tx, id);
      if (row.status !== from) return;
      await moveRefund(tx, row, status, { closedReason: reason, closedAt: clock.now() });
    });
  }

  const paidAtOf = async (tx: Tx, checkoutId: string | null): Promise<Date | null> => {
    if (!checkoutId) return null;
    const [row] = await tx
      .select({ paidAt: commerceCheckouts.paidAt })
      .from(commerceCheckouts)
      .where(eq(commerceCheckouts.id, checkoutId));
    return row?.paidAt ?? null;
  };

  /** The products an order's goods (not its samples) are of. */
  const productsOf = async (order: MaterialsOrder): Promise<Set<string>> =>
    new Set((await productOfLines(order)).values());

  /**
   * S5: a product order already delivered when the sample arrives (both ordered close together):
   * the customer's goods orders paid in the sample's window, delivered and not sent back.
   */
  async function deliveredProductOrder(tx: Tx, row: SampleRefund): Promise<MaterialsOrder | null> {
    const candidates = await tx
      .select({ order: materialsOrders, paidAt: commerceCheckouts.paidAt })
      .from(materialsOrders)
      .innerJoin(commerceCheckouts, eq(commerceCheckouts.id, materialsOrders.checkoutId))
      .where(
        and(
          eq(materialsOrders.kind, 'marketplace'),
          eq(materialsOrders.customerId, row.customerId),
          eq(materialsOrders.sample, false),
          isNotNull(materialsOrders.deliveredAt),
          notInArray(materialsOrders.status, [...NOT_DELIVERED, ...GONE]),
          gt(commerceCheckouts.paidAt, row.samplePaidAt),
          lte(commerceCheckouts.paidAt, row.windowEndsAt),
        ),
      )
      .orderBy(asc(materialsOrders.deliveredAt), asc(materialsOrders.id))
      .limit(100);
    for (const { order } of candidates) {
      if ((await productsOf(order)).has(row.productId)) return order;
    }
    return null;
  }

  /** S5: a sample order delivered: each line's fee waits 90 days for the product's order. */
  async function sampleDelivered(tx: Tx, order: MaterialsOrder) {
    const samplePaidAt = (await paidAtOf(tx, order.checkoutId)) ?? order.createdAt;
    const deliveredAt = order.deliveredAt ?? clock.now();
    const windowEndsAt = refundWindowEnds(
      deliveredAt,
      deps.settings.at(SAMPLE_REFUND_DAYS, deliveredAt) * 86_400_000,
    );
    const variants = new Map(
      (await ports.variants([...new Set(order.lines.map((l) => l.variantId))])).map((v) => [
        v.id,
        v,
      ]),
    );
    const now = clock.now();
    for (const line of order.lines) {
      const productId = variants.get(line.variantId)?.productId;
      if (!line.sample || !productId) continue;
      const [row] = await tx
        .insert(commerceSampleRefunds)
        .values({
          id: newId('smr'),
          orderId: order.id,
          lineNo: line.lineNo,
          customerId: order.customerId,
          variantId: line.variantId,
          productId,
          holdId: order.holdId,
          amountPaise: paidOf(line),
          samplePaidAt,
          deliveredAt,
          windowEndsAt,
          status: 'waiting',
          version: 1,
          createdAt: now,
          updatedAt: now,
        })
        .onConflictDoNothing()
        .returning();
      if (!row) continue;
      await publish(tx, SampleDeliveredV1, {
        orderId: order.id,
        checkoutId: order.checkoutId!,
        customerId: order.customerId,
        sellerOrgId: order.sellerOrgId,
        sampleRefundId: row.id,
        variantId: row.variantId,
        productId,
        amountPaise: String(row.amountPaise),
        windowEndsAt: windowEndsAt.toISOString(),
      });
      const already = await deliveredProductOrder(tx, row);
      if (already) await markDue(tx, row, already);
    }
  }

  /** S6: a goods order delivered: the customer's samples of its products waiting for it. */
  async function productDelivered(tx: Tx, order: MaterialsOrder) {
    const products = await productsOf(order);
    if (products.size === 0) return;
    const paidAt = await paidAtOf(tx, order.checkoutId);
    const waiting = await tx
      .select()
      .from(commerceSampleRefunds)
      .where(
        and(
          eq(commerceSampleRefunds.customerId, order.customerId),
          inArray(commerceSampleRefunds.productId, [...products]),
          eq(commerceSampleRefunds.status, 'waiting'),
        ),
      )
      .orderBy(asc(commerceSampleRefunds.deliveredAt), asc(commerceSampleRefunds.id));
    for (const row of waiting) {
      if (qualifies(row, paidAt)) await markDue(tx, row, order);
    }
  }

  /**
   * S9: whether the customer belongs to the sample's seller, as Identity says now; null when it
   * cannot be told (Identity down, or not wired), so nothing is asked of Payments yet.
   */
  async function sellerMember(row: SampleRefund): Promise<boolean | null> {
    if (!deps.sellerMembers) return null;
    const [order] = await db
      .select({ sellerOrgId: materialsOrders.sellerOrgId })
      .from(materialsOrders)
      .where(eq(materialsOrders.id, row.orderId));
    if (!order) return null;
    try {
      const members = await deps.sellerMembers([order.sellerOrgId]);
      return isSellerMember(row.customerId, members.get(order.sellerOrgId));
    } catch {
      return null;
    }
  }

  /** A due row tried now; `counted` moves it to the next key. Only if no one moved it since. */
  async function tried(row: SampleRefund, attempts: number, counted: boolean): Promise<boolean> {
    const updated = await db
      .update(commerceSampleRefunds)
      .set({
        triedAt: clock.now(),
        ...(counted ? { attempts: attempts + 1 } : {}),
        updatedAt: clock.now(),
      })
      .where(
        and(
          eq(commerceSampleRefunds.id, row.id),
          eq(commerceSampleRefunds.status, 'due'),
          eq(commerceSampleRefunds.attempts, attempts),
        ),
      )
      .returning({ id: commerceSampleRefunds.id });
    return updated.length > 0;
  }

  /** Payments took the refund (or had, under this key): requested, or refunded already. */
  async function settleAsked(row: SampleRefund, attempts: number, answer: PlatformRefund) {
    return db.transaction(async (tx) => {
      const locked = await lockRefund(tx, row.id);
      if (locked.status !== 'due' || locked.attempts !== attempts) return false;
      const now = clock.now();
      const set = { refundId: answer.refundId, requestedAt: now, refundPaise: answer.amountPaise };
      const moved =
        answer.status === 'completed'
          ? await moveRefund(tx, locked, 'refunded', { ...set, refundedAt: now })
          : await moveRefund(tx, locked, 'requested', set);
      const [order] = await tx
        .select({ checkoutId: materialsOrders.checkoutId })
        .from(materialsOrders)
        .where(eq(materialsOrders.id, moved.orderId));
      await publish(tx, SampleRefundStartedV1, {
        sampleRefundId: moved.id,
        orderId: moved.orderId,
        checkoutId: order!.checkoutId!,
        customerId: moved.customerId,
        amountPaise: String(answer.amountPaise),
        expectedBy: refundExpectedBy(now, deps.settings.at(REFUND_DAYS)),
      });
      return true;
    });
  }

  /**
   * Asks Payments for one due refund; the key is the row's and its failed attempts'. A key whose
   * refund failed since (its event not applied yet) answers `failed`: counted, and the next key
   * asked at once.
   */
  async function request(row: SampleRefund): Promise<boolean> {
    const member = await sellerMember(row);
    if (member === null) {
      await tried(row, row.attempts, false);
      return false;
    }
    if (member) {
      await close(row.id, 'due', 'not_qualifying', 'seller_member');
      return false;
    }
    for (let attempts = row.attempts; attempts < MAX_SAMPLE_REFUND_ATTEMPTS; attempts += 1) {
      let answer: PlatformRefund;
      try {
        answer = await payments.platformRefund(
          row.holdId,
          row.refundPaise ?? row.amountPaise,
          refundReason(row),
          // Payments takes a UUID key: the row's and its attempt's, the same on every replay.
          paymentsKey('sample-refund', row.id, String(attempts)),
        );
      } catch (error) {
        // S7: nothing the customer paid is left in the hold (a claim or cancellation first).
        if (error instanceof AppError && error.code === 'REFUND_NOTHING_LEFT') {
          await close(row.id, 'due', 'not_refundable', 'nothing_left');
          return false;
        }
        // A refusal is final for this key: counted, so the row stops after the last attempt.
        // Down or timed out: the same key next time, so a refund made anyway is never made twice.
        const refused = error instanceof AppError && error.status < 500;
        await tried(row, attempts, refused);
        return false;
      }
      if (!FAILED_REFUND.has(answer.status)) return settleAsked(row, attempts, answer);
      if (!(await tried(row, attempts, true))) return false;
    }
    return false;
  }

  /** A requested refund as Payments holds it now: settled when it completed or failed. */
  async function check(row: SampleRefund): Promise<boolean> {
    let answer: PlatformRefund;
    try {
      answer = await payments.refundOf(row.refundId!);
    } catch {
      answer = { refundId: row.refundId!, status: 'unknown', amountPaise: 0n };
    }
    return db.transaction(async (tx) => {
      const locked = await lockRefund(tx, row.id);
      if (locked.status !== 'requested' || locked.refundId !== row.refundId) return false;
      if (answer.status === 'completed') {
        await moveRefund(tx, locked, 'refunded', { refundedAt: clock.now() });
        return true;
      }
      if (FAILED_REFUND.has(answer.status)) {
        await moveRefund(tx, locked, 'due', {
          refundId: null,
          requestedAt: null,
          attempts: locked.attempts + 1,
          triedAt: clock.now(),
        });
        return true;
      }
      // Still on its way (or Payments did not answer): looked at again later.
      await tx
        .update(commerceSampleRefunds)
        .set({ triedAt: clock.now(), updatedAt: clock.now() })
        .where(eq(commerceSampleRefunds.id, row.id));
      return false;
    });
  }

  const api = {
    // S1: sellers' sample offers.

    /** The seller's sample offers, by offer. */
    listForSeller: (sellerOrgId: string): Promise<SampleOffer[]> =>
      db
        .select()
        .from(commerceSampleOffers)
        .where(eq(commerceSampleOffers.sellerOrgId, sellerOrgId))
        .orderBy(asc(commerceSampleOffers.createdAt)),

    /** S1: a sample of the variant one of the seller's offers sells: its price, stock, promise. */
    async save(
      sellerOrgId: string,
      offerId: string,
      terms: SampleTerms,
      actor: Actor,
    ): Promise<SampleOffer> {
      assertSampleTerms(terms, BigInt(deps.settings.at(SAMPLE_MAX_PRICE)));
      return db.transaction(async (tx) => {
        const [offer] = await tx
          .select()
          .from(commercePriceItems)
          .where(eq(commercePriceItems.id, offerId))
          .for('update');
        if (!offer || offer.sellerOrgId !== sellerOrgId) {
          throw new AppError('NOT_FOUND', 404, 'No such offer.');
        }
        const now = clock.now();
        const status = terms.active ? ('active' as const) : ('paused' as const);
        const [existing] = await tx
          .select()
          .from(commerceSampleOffers)
          .where(eq(commerceSampleOffers.offerId, offerId));
        const set = {
          pricePaise: terms.pricePaise,
          stock: terms.stock,
          nextDay: terms.nextDay,
          status,
          updatedBy: actor.id,
          updatedAt: now,
        };
        const [row] = existing
          ? await tx
              .update(commerceSampleOffers)
              .set({ ...set, version: existing.version + 1 })
              .where(eq(commerceSampleOffers.id, existing.id))
              .returning()
          : await tx
              .insert(commerceSampleOffers)
              .values({
                id: newId('smo'),
                offerId,
                sellerOrgId,
                variantId: offer.variantId,
                ...set,
                version: 1,
                createdAt: now,
              })
              .returning();
        await audit(
          tx,
          actor,
          'commerce.sample_offer.saved',
          { type: 'sample_offer', id: row!.id },
          {
            offerId,
            pricePaise: String(terms.pricePaise),
            stock: terms.stock,
            nextDay: terms.nextDay,
            status,
          },
        );
        return row!;
      });
    },

    /** The storefront's samples of a variant, cheapest first, reaching `city` when one is given. */
    async forVariant(variantId: string, city: string | null): Promise<AvailableSample[]> {
      return (await available({ variantId })).filter((s) => servesCity(s, city));
    },

    /** Sample offers by their offers, for the cart's pricing (whatever their state). */
    async byOffers(offerIds: readonly string[], exec: Db | Tx = db) {
      if (offerIds.length === 0) return new Map<string, SampleOffer>();
      const rows = await exec
        .select()
        .from(commerceSampleOffers)
        .where(inArray(commerceSampleOffers.offerId, [...offerIds]));
      return new Map(rows.map((r) => [r.offerId, r]));
    },

    // S2: the sample box in the cart.

    cartSamples: (customerId: string, exec: Db | Tx = db): Promise<CartSample[]> =>
      exec
        .select()
        .from(commerceCartSamples)
        .where(eq(commerceCartSamples.customerId, customerId))
        .orderBy(asc(commerceCartSamples.createdAt), asc(commerceCartSamples.id)),

    /**
     * S2: a sample of the variant into the box: the offer named, or the cheapest that reaches the
     * city. At most five, also when two adds race: the customer's box is locked while counted.
     * S9: never a sample of a seller the customer belongs to (`SAMPLE_OWN_SELLER`).
     */
    async addToCart(
      customerId: string,
      variantId: string,
      input: { offerId?: string | undefined; city?: string | undefined },
      memberOrgIds: readonly string[] = [],
    ): Promise<void> {
      const offers = (
        await (input.offerId
          ? available({ offerIds: [input.offerId] })
          : api.forVariant(variantId, input.city ?? null))
      ).filter((s) => s.sample.variantId === variantId);
      const chosen = offers.find((s) => !memberOrgIds.includes(s.sellerOrgId));
      if (!chosen) {
        if (offers[0]) assertNotOwnSample(offers[0].sellerOrgId, memberOrgIds);
        throw notOffered();
      }
      await db.transaction(async (tx) => {
        await tx.execute(boxLock(customerId));
        const held = await api.cartSamples(customerId, tx);
        const same = held.find((s) => s.variantId === variantId);
        if (same) {
          await tx
            .update(commerceCartSamples)
            .set({ offerId: chosen.sample.offerId })
            .where(eq(commerceCartSamples.id, same.id));
          return;
        }
        assertSampleRoom(held.length, settings.at(SAMPLES_PER_ORDER));
        await tx.insert(commerceCartSamples).values({
          id: newId('cts'),
          customerId,
          variantId,
          offerId: chosen.sample.offerId,
          createdAt: clock.now(),
        });
      });
    },

    removeFromCart: (customerId: string, variantId: string) =>
      db
        .delete(commerceCartSamples)
        .where(
          and(
            eq(commerceCartSamples.customerId, customerId),
            eq(commerceCartSamples.variantId, variantId),
          ),
        ),

    /** The box as the checkout's wanted lines: one of each, at its sample price. */
    async wanted(customerId: string) {
      return (await api.cartSamples(customerId)).map((s) => ({
        variantId: s.variantId,
        offerId: s.offerId,
        quantity: 1,
        sample: true as const,
      }));
    },

    /** S9: a checkout refuses a boxed sample of a seller the customer belongs to now. */
    async assertNotOwn(customerId: string, memberOrgIds: readonly string[]) {
      if (memberOrgIds.length === 0) return;
      const boxed = await api.cartSamples(customerId);
      const offers = await api.byOffers(boxed.map((s) => s.offerId));
      for (const offer of offers.values()) assertNotOwnSample(offer.sellerOrgId, memberOrgIds);
    },

    /**
     * S2: a checkout's samples already in another of the customer's checkouts waiting for
     * payment are refused (`SAMPLE_PENDING`), so two open checkouts never buy the same samples.
     * In the commit's transaction, under the box's lock, so two commits count in turn.
     */
    async assertNotPending(tx: Tx, customerId: string, variantIds: readonly string[]) {
      if (variantIds.length === 0) return;
      await tx.execute(boxLock(customerId));
      const open = await tx
        .select({ lines: materialsOrders.lines })
        .from(materialsOrders)
        .where(
          and(
            eq(materialsOrders.customerId, customerId),
            eq(materialsOrders.sample, true),
            eq(materialsOrders.status, 'pending_payment'),
          ),
        );
      const pending = new Set(
        open.flatMap((o) => o.lines.filter((l) => l.sample).map((l) => l.variantId)),
      );
      assertNoPendingSample(pending, variantIds);
    },

    /** A paid checkout's samples leave the box (M3); samples added since stay. */
    async bought(tx: Tx, customerId: string, variantIds: readonly string[]) {
      if (variantIds.length === 0) return;
      await tx
        .delete(commerceCartSamples)
        .where(
          and(
            eq(commerceCartSamples.customerId, customerId),
            inArray(commerceCartSamples.variantId, [...variantIds]),
          ),
        );
    },

    // S3: sample stock.

    /** One sample per line, under the sample offer's row lock; none left is `SAMPLE_OUT_OF_STOCK`. */
    async take(tx: Tx, offerIds: readonly string[]) {
      for (const offerId of [...offerIds].sort()) {
        const [row] = await tx
          .update(commerceSampleOffers)
          .set({ stock: sql`${commerceSampleOffers.stock} - 1`, updatedAt: clock.now() })
          .where(
            and(
              eq(commerceSampleOffers.offerId, offerId),
              eq(commerceSampleOffers.status, 'active'),
              gt(commerceSampleOffers.stock, 0),
            ),
          )
          .returning({ id: commerceSampleOffers.id });
        if (!row) {
          throw new AppError(
            'SAMPLE_OUT_OF_STOCK',
            409,
            'A sample in your box has just run out; remove it and check out again.',
          );
        }
      }
    },

    /** A sample order that lapsed or was cancelled before dispatch: its samples back on hand. */
    async giveBack(tx: Tx, order: MaterialsOrder) {
      if (!order.sample) return;
      for (const line of order.lines) {
        if (!line.sample) continue;
        await tx
          .update(commerceSampleOffers)
          .set({ stock: sql`${commerceSampleOffers.stock} + 1`, updatedAt: clock.now() })
          .where(eq(commerceSampleOffers.offerId, line.priceItemId));
      }
    },

    // S5, S6: the fee refunded.

    /** Work's delivery, in its transaction: a sample order starts its clocks, goods convert. */
    async onDelivered(tx: Tx, order: MaterialsOrder) {
      if (order.kind !== 'marketplace') return;
      if (order.sample) await sampleDelivered(tx, order);
      else await productDelivered(tx, order);
    },

    /** The fees due, asked of Payments (least recently tried last); how many were asked. */
    async requestDue(): Promise<number> {
      const now = clock.now();
      const rows = await db
        .select()
        .from(commerceSampleRefunds)
        .where(
          and(
            eq(commerceSampleRefunds.status, 'due'),
            lt(commerceSampleRefunds.attempts, MAX_SAMPLE_REFUND_ATTEMPTS),
            sql`(${commerceSampleRefunds.triedAt} is null or ${commerceSampleRefunds.triedAt} < ${new Date(now.getTime() - RETRY_AFTER_MS)})`,
          ),
        )
        .orderBy(
          sql`${commerceSampleRefunds.triedAt} asc nulls first`,
          asc(commerceSampleRefunds.dueAt),
        )
        .limit(SWEEP_BATCH);
      let asked = 0;
      for (const row of rows) if (await request(row)) asked += 1;
      return asked;
    },

    /**
     * Refunds Payments took hours ago whose answer never came (an event lost): looked up and
     * settled, completed or failed; how many were settled.
     */
    async settleRequested(): Promise<number> {
      const before = new Date(clock.now().getTime() - CHECK_REQUESTED_AFTER_MS);
      const rows = await db
        .select()
        .from(commerceSampleRefunds)
        .where(
          and(
            eq(commerceSampleRefunds.status, 'requested'),
            sql`greatest(${commerceSampleRefunds.triedAt}, ${commerceSampleRefunds.requestedAt}) < ${before}`,
          ),
        )
        .orderBy(asc(commerceSampleRefunds.requestedAt))
        .limit(SWEEP_BATCH);
      let settled = 0;
      for (const row of rows) if (await check(row)) settled += 1;
      return settled;
    },

    /** Samples whose window closed long enough ago that no paid order can still convert them. */
    async expire(): Promise<number> {
      const before = new Date(
        clock.now().getTime() - deps.settings.at(SAMPLE_EXPIRE_DAYS) * 86_400_000,
      );
      const rows = await db
        .select({ id: commerceSampleRefunds.id })
        .from(commerceSampleRefunds)
        .where(
          and(
            eq(commerceSampleRefunds.status, 'waiting'),
            lt(commerceSampleRefunds.windowEndsAt, before),
          ),
        )
        .limit(SWEEP_BATCH);
      let expired = 0;
      for (const { id } of rows) {
        await db.transaction(async (tx) => {
          const row = await lockRefund(tx, id);
          if (row.status !== 'waiting') return;
          await moveRefund(tx, row, 'expired', { expiredAt: clock.now() });
          expired += 1;
        });
      }
      return expired;
    },

    /** Payments' answers about a sample refund, in the consumer's transaction (each once). */
    async applyPaymentEvent(tx: Tx, event: KnownEvent): Promise<void> {
      if (
        event.type !== 'payments.hold.platform_refunded.v1' &&
        event.type !== 'payments.refund.failed.v1'
      ) {
        return;
      }
      const [found] = await tx
        .select({ id: commerceSampleRefunds.id })
        .from(commerceSampleRefunds)
        .where(eq(commerceSampleRefunds.refundId, event.data.refundId));
      if (!found) return;
      const row = await lockRefund(tx, found.id);
      if (row.status !== 'requested') return;
      if (event.type === 'payments.hold.platform_refunded.v1') {
        await moveRefund(tx, row, 'refunded', { refundedAt: clock.now() });
        return;
      }
      // The aggregator failed it: due again, under the next key.
      await moveRefund(tx, row, 'due', {
        refundId: null,
        requestedAt: null,
        attempts: row.attempts + 1,
        triedAt: clock.now(),
      });
    },

    /** Each order's sample lines' fees, for the order pages. */
    async refundsOf(orderIds: readonly string[]): Promise<Map<string, SampleRefund[]>> {
      const out = new Map<string, SampleRefund[]>();
      if (orderIds.length === 0) return out;
      const rows = await db
        .select()
        .from(commerceSampleRefunds)
        .where(inArray(commerceSampleRefunds.orderId, [...orderIds]))
        .orderBy(asc(commerceSampleRefunds.lineNo));
      for (const row of rows) out.set(row.orderId, [...(out.get(row.orderId) ?? []), row]);
      return out;
    },

    /** The sweep: fees due asked again, unanswered refunds settled, windows long closed expired. */
    sweep: async () =>
      (await api.requestDue()) + (await api.settleRequested()) + (await api.expire()),
  };
  return api;
}

export type Samples = ReturnType<typeof createSamples>;
