// Materials orders (docs/design/materials-orders.md §3, §4): pricing an order from one seller's
// price list (C1, C2), placing it with the whole amount into a Payments hold (C3), Payments'
// events, the seller's confirmation or decline, and cancellation with refunds and, once invoiced,
// the seller's credit note (C7). Payments and Identity are called before any transaction.
import {
  MaterialsOrderCancelledV1,
  MaterialsOrderConfirmedV1,
  MaterialsOrderPaidV2,
  type KnownEvent,
} from '@platform/contracts';
import type { IdempotencyTx } from '@platform/db-kit';
import { AppError, newId, type Clock } from '@platform/kernel';
import type { Db, Tx } from '@platform/outbox';
import {
  and,
  asc,
  desc,
  eq,
  inArray,
  isNotNull,
  isNull,
  lt,
  lte,
  or,
  sql,
  type Column,
  type SQL,
} from 'drizzle-orm';
import { gstStates } from '../pricing';
import { paymentsKey } from '../payments-client';
import type { MaterialsList } from './materials-list';
import type {
  CheckoutPayments,
  CommercePorts,
  OrderIntent,
  OrderInvoices,
  OrderPayments,
  SiteAddress,
  SupplyChain,
} from './ports';
import type { PriceList } from './price-list';
import type { SettingsReader } from '../settings';
import {
  istDate,
  lineTaxRefusal,
  priceOrder,
  SELLER_OPEN,
  SELLER_VISIBLE,
  type LineInput,
  type OrderKind,
  type OrderStatus,
  type PricedOrder,
} from './rules';
import { materialsOrders, type MaterialsOrder } from './schema';
import { LINE_QUANTITY, ORDER_LINES, PROMISE_DAYS } from './settings';
import { orderNotFound, orderStore, wrongState, type Actor } from './store';

export interface OrderRequest {
  sellerOrgId: string;
  lines: { itemId: string; quantity: number }[];
}

export interface PlaceRequest extends OrderRequest {
  wantedBy?: string | undefined;
  siteNote?: string | undefined;
}

/** An order priced before its transaction: the checks, the snapshot and the intent. */
export interface PreparedOrder {
  orderId: string;
  projectId: string;
  customerId: string;
  input: PlaceRequest;
  site: SiteAddress;
  siteStateCode: string;
  sellerStateCode: string;
  interstate: boolean;
  priced: PricedOrder;
  intent: OrderIntent;
}

/** Who cancelled, and what each may cancel (Q7). */
export type CancelledBy = 'customer' | 'seller' | 'staff';

const CANCEL_REFUND_REASON = 'Materials order cancelled';
/**
 * A cancellation's refund or credit note not done this long after is asked for again, and asked
 * no sooner than this after the last time.
 */
const RETRY_AFTER_MS = 15 * 60_000;
const SWEEP_BATCH = 50;
const DAY_MS = 86_400_000;

const refused = (code: string, status: number, message: string) =>
  new AppError(code, status, message);
const sameCity = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/** A frozen line's description: the variant's title, its attribute values and its SKU. */
export const describe = (title: string, sku: string, attributes: Record<string, unknown>) => {
  const values = Object.values(attributes)
    .filter((v) => typeof v === 'string' || typeof v === 'number')
    .join(', ');
  return `${title}${values ? ` (${values})` : ''}, SKU ${sku}`.slice(0, 300);
};

/** What of a hold's `held` is still {Brand}'s contribution: never all of it (P6). */
export function contributionLeft(order: MaterialsOrder, held: bigint): bigint {
  const left = order.contributionPaise - order.contributionReturnedPaise;
  if (left <= 0n) return 0n;
  return left < held ? left : held > 0n ? held - 1n : 0n;
}

export function createOrders(deps: {
  db: Db;
  clock: Clock;
  ports: CommercePorts;
  payments: OrderPayments;
  invoices: OrderInvoices;
  priceList: PriceList;
  list: MaterialsList;
  /** A promoted seller order's refunds return {Brand}'s contribution (promotions.md P5). */
  checkoutPayments?: Pick<CheckoutPayments, 'refundWithContribution'> | undefined;
  /** Brands' restricted lines (supply-chain.md S5): refused here as at checkout. */
  supply: SupplyChain;
  settings: SettingsReader;
  /** partial-payments.md D8 (TD-16): the order's open balance payment closed at Payments first. */
  beforeCancelRefund?: ((orderId: string) => Promise<void>) | undefined;
}) {
  const { db, clock, ports, payments, invoices, priceList, list, supply, settings } = deps;
  const store = orderStore(db, clock);
  const { get, lock, move, patch, publish, audit } = store;

  /** C1, C2: the project, the site, the seller and its prices, priced by Pricing. */
  async function price(customerId: string, projectId: string, input: OrderRequest) {
    const project = await list.projectFor(projectId, { kind: 'customer', userId: customerId });
    if (project.status !== 'contracted') {
      throw refused(
        'PROJECT_NOT_CONTRACTED',
        409,
        'Materials are ordered for a contracted project.',
      );
    }
    const [site] = await ports.addresses(customerId, [project.addressId]);
    if (!site) throw refused('SITE_NOT_FOUND', 409, 'The project’s site is no longer yours.');
    const siteStateCode = gstStates(settings).gstCode(site.stateCode);
    if (!siteStateCode) throw refused('SITE_STATE_UNKNOWN', 422, 'The site’s state is unknown.');
    if (!sameCity(site.city, project.city)) {
      throw refused('SITE_CHANGED', 409, 'The site changed since the project was contracted.');
    }

    const ids = input.lines.map((l) => l.itemId);
    if (ids.length === 0 || new Set(ids).size !== ids.length) {
      throw refused('ORDER_LINES_INVALID', 422, 'Choose each list line once.');
    }
    const items = new Map((await list.byIds(projectId, ids)).map((i) => [i.id, i]));
    const missing = ids.filter((id) => !items.has(id));
    if (missing.length > 0) {
      throw refused('LIST_ITEM_NOT_FOUND', 422, `Not on the list: ${missing.join(', ')}.`);
    }

    const seller = (await priceList.sellingSellers([input.sellerOrgId])).get(input.sellerOrgId);
    if (!seller) {
      throw refused('SELLER_INELIGIBLE', 422, 'This seller cannot take orders now.');
    }
    const variantIds = [...items.values()].map((i) => i.variantId);
    const offered = await priceList.activeFor(
      input.sellerOrgId,
      input.lines.map((l) => ({ variantId: items.get(l.itemId)!.variantId, quantity: l.quantity })),
      site.city,
    );
    const variants = new Map((await ports.variants(variantIds)).map((v) => [v.id, v]));
    const now = clock.now();
    const lines: LineInput[] = [];
    for (const { itemId, quantity } of input.lines) {
      const item = items.get(itemId)!;
      const variant = variants.get(item.variantId);
      const offer = offered.get(item.variantId);
      if (!variant?.sellable || !offer) {
        throw refused(
          'NOT_OFFERED',
          422,
          `The seller does not offer ${variant?.sku ?? item.variantId} here.`,
        );
      }
      // An offer's own maximum (offers.md §2), never above the line's; a price-list row has none.
      const lineMax = settings.at(LINE_QUANTITY);
      const most = Math.min(offer.maxQuantity ?? lineMax, lineMax);
      if (!Number.isInteger(quantity) || quantity < offer.minQuantity || quantity > most) {
        throw refused(
          'QUANTITY_INVALID',
          422,
          `${variant.sku}: order ${offer.minQuantity} to ${most}.`,
        );
      }
      // Tracked stock is read, not held: the seller still confirms or declines (offers.md Q4).
      const left = offer.stockOnHand - offer.stockReserved;
      if (offer.stockTracked && left < quantity) {
        throw refused('OUT_OF_STOCK', 409, `${variant.sku}: the seller has ${left} available.`);
      }
      const rate = await ports.gstRateBps(variant.hsn, now);
      // R3-15: the levies besides GST on its HSN in the unit sold; none as shipped.
      const levies = ports.levyCharges ? await ports.levyCharges(variant.hsn, offer.unit, now) : [];
      if (rate === undefined || levies === undefined) {
        throw lineTaxRefusal(variant.sku, offer.unit, rate);
      }
      lines.push({
        listItemId: item.id,
        priceItemId: offer.id,
        variantId: variant.id,
        sku: variant.sku,
        description: describe(variant.title, variant.sku, variant.attributes),
        categoryId: variant.categoryId,
        hsn: variant.hsn,
        unit: offer.unit,
        quantity,
        unitPricePaise: offer.pricePaise,
        gstRateBps: rate,
        ...(levies.length ? { levies } : {}),
      });
    }
    // S5: a brand's restricted line only through its authorised channel, as at checkout. The
    // customer buys for themselves (no buyer organisation), at the site's GST state.
    const terms = await supply.terms(
      null,
      siteStateCode,
      lines.map((l) => {
        const variant = variants.get(l.variantId)!;
        return {
          sellerOrgId: input.sellerOrgId,
          productId: variant.productId,
          brand: variant.brand,
        };
      }),
    );
    const restricted = lines.filter((_, i) => terms[i]?.allowed === false).map((l) => l.sku);
    if (restricted.length > 0) {
      throw refused(
        'BRAND_RESTRICTED',
        422,
        `The brand sells ${restricted.join(', ')} only through its authorised distributors.`,
      );
    }
    const interstate = seller.gstStateCode !== siteStateCode;
    // §4.2: its levies are in its amount; its invoice, credit notes and release carry them (R3-16).
    const priced = priceOrder(lines, interstate, settings.at(ORDER_LINES));
    return { project, site, siteStateCode, seller, interstate, priced };
  }

  /** The seller's credit note for every line of a cancelled, invoiced order (C7). */
  async function creditCancelled(order: MaterialsOrder): Promise<void> {
    if (!order.invoiceId || order.creditNoteId) return;
    // FG-05 (gst-documents.md D5): what the seller's debit notes added is credited too, each of
    // their lines as its own credit line at its line's rate, from Payments' own documents.
    const debited = (await invoices.forHold(order.holdId))
      .filter((i) => i.kind === 'debit_note')
      .flatMap((i) => i.lines ?? [])
      .map((l) => ({
        lineNo: l.originalLineNo ?? l.lineNo,
        quantity: l.quantity,
        taxablePaise: BigInt(l.taxablePaise),
        gstPaise: BigInt(l.gstPaise),
      }));
    const note = await invoices.creditNote(
      order.invoiceId,
      {
        reason: 'Order cancelled',
        lines: [
          ...order.lines.map((l) => ({
            lineNo: l.lineNo,
            quantity: String(l.quantity),
            taxablePaise: BigInt(l.taxablePaise),
            gstPaise: BigInt(l.gstPaise),
            // R3-16: every levy of the line, credited with it.
            ...(l.levies?.length
              ? { levies: l.levies.map((v) => ({ code: v.code, amountPaise: v.amountPaise })) }
              : {}),
          })),
          ...debited,
        ],
      },
      paymentsKey(order.id, 'credit'),
    );
    await db.transaction(async (tx) => {
      const current = await lock(tx, order.id);
      if (current.creditNoteId) return;
      await patch(
        tx,
        current,
        null,
        'commerce.materials_order.credited',
        { creditNoteId: note.id },
        {
          creditNote: note.number,
        },
      );
    });
  }

  /**
   * Q7: what the hold still holds goes back to its source, then the invoice is credited. A
   * promoted order's contribution goes back to {Brand} and the customer gets the rest (P5).
   */
  async function refundCancelled(order: MaterialsOrder): Promise<void> {
    await deps.beforeCancelRefund?.(order.id);
    const held = await payments.heldPaise(order.holdId);
    if (held > 0n) {
      const contribution = contributionLeft(order, held);
      if (contribution > 0n && deps.checkoutPayments) {
        await deps.checkoutPayments.refundWithContribution(
          order.holdId,
          held - contribution,
          contribution,
          CANCEL_REFUND_REASON,
          paymentsKey(order.id, 'refund'),
        );
      } else {
        await payments.refund(
          order.holdId,
          held,
          CANCEL_REFUND_REASON,
          paymentsKey(order.id, 'refund'),
        );
      }
    }
    await creditCancelled(order);
  }

  /** The seller's queue and history: paid orders and later (C3), open ones first. */
  async function listForSeller(sellerOrgId: string, status?: OrderStatus) {
    const rows = await db
      .select()
      .from(materialsOrders)
      .where(
        and(
          eq(materialsOrders.kind, 'project'),
          eq(materialsOrders.sellerOrgId, sellerOrgId),
          inArray(materialsOrders.status, status ? [status] : [...SELLER_VISIBLE]),
        ),
      )
      .orderBy(
        sql`case when ${inArray(materialsOrders.status, [...SELLER_OPEN])} then 0 else 1 end`,
        desc(materialsOrders.createdAt),
      )
      .limit(200);
    return rows.filter((o) => SELLER_VISIBLE.includes(o.status));
  }

  async function applyPaymentEvent(tx: Tx, event: KnownEvent): Promise<void> {
    if (event.type === 'payments.refund.failed.v1') {
      const [order] = await tx
        .select()
        .from(materialsOrders)
        .where(eq(materialsOrders.holdId, event.data.holdId))
        .for('update');
      // Payments holds the money again until Finance retries; the order waits as it is.
      if (order) {
        await audit(
          tx,
          null,
          'commerce.materials_order.refund_failed',
          {
            type: 'materials_order',
            id: order.id,
          },
          { failureCode: event.data.failureCode },
        );
      }
      return;
    }
    const data = event.data as { purpose?: unknown; purposeRef?: unknown };
    if (data.purpose !== 'order' || typeof data.purposeRef !== 'string') return;
    if (!data.purposeRef.startsWith('mto_')) return;
    const [order] = await tx
      .select()
      .from(materialsOrders)
      .where(eq(materialsOrders.id, data.purposeRef))
      .for('update');
    if (!order) return;
    // A marketplace order's payment and lapse are its checkout's (checkouts.ts).
    if (order.kind === 'marketplace' && event.type !== 'payments.hold.refunded.v1') return;
    const aggregate = { type: 'materials_order', id: order.id };
    switch (event.type) {
      case 'payments.hold.held.v1':
        if (order.status === 'pending_payment' && order.holdId === event.data.holdId) {
          const row = await move(tx, order, 'paid', null);
          await publish(tx, MaterialsOrderPaidV2, {
            orderId: row.id,
            customerId: row.customerId,
            sellerOrgId: row.sellerOrgId,
            projectId: row.projectId!,
          });
        } else if (order.status === 'cancelled' || order.holdId !== event.data.holdId) {
          // Paid after the order lapsed, or a hold it never asked for: Finance refunds it (§8).
          await audit(tx, null, 'commerce.materials_order.hold_unmatched', aggregate, {
            holdId: event.data.holdId,
          });
        }
        return;
      case 'payments.intent.expired.v1':
        if (order.status === 'pending_payment' && order.intentId === event.data.intentId) {
          const row = await move(tx, order, 'cancelled', null, {
            cancelReason: 'payment_lapsed',
            cancelledBy: 'system',
          });
          await publish(tx, MaterialsOrderCancelledV1, {
            orderId: row.id,
            customerId: row.customerId,
            sellerOrgId: null,
            by: 'system',
          });
        }
        return;
      case 'payments.hold.refunded.v1':
        // A cancellation's refund of everything ends it; claims' refunds are claims.ts's.
        if (
          order.holdId === event.data.holdId &&
          order.status === 'refunding' &&
          event.data.holdStatus === 'refunded'
        ) {
          await move(tx, order, 'refunded', null, { refundedAt: clock.now() });
        }
        return;
      default:
        return;
    }
  }

  return {
    store,
    get,
    price,
    listForSeller,
    /** Q7: what the hold still holds back to its source, then the credit note (C7). */
    refundCancelled,

    /** One order of a kind: R1-11's routes see project orders only (marketplace-orders.md Q1). */
    async ofKind(id: string, kind: OrderKind = 'project'): Promise<MaterialsOrder> {
      const order = await get(id);
      if (order.kind !== kind) throw orderNotFound();
      return order;
    },

    /** A customer sees only their own orders; another's looks absent. */
    async ofCustomer(
      customerId: string,
      id: string,
      kind: OrderKind = 'project',
    ): Promise<MaterialsOrder> {
      const order = await get(id);
      if (order.customerId !== customerId || order.kind !== kind) throw orderNotFound();
      return order;
    },

    /** A seller sees its own orders once paid (C3); others look absent. */
    async ofSeller(
      sellerOrgId: string,
      id: string,
      kind: OrderKind = 'project',
    ): Promise<MaterialsOrder> {
      const order = await get(id);
      if (
        order.sellerOrgId !== sellerOrgId ||
        order.kind !== kind ||
        !SELLER_VISIBLE.includes(order.status)
      ) {
        throw orderNotFound();
      }
      return order;
    },

    listForCustomer: (customerId: string, projectId?: string) =>
      db
        .select()
        .from(materialsOrders)
        .where(
          and(
            eq(materialsOrders.kind, 'project'),
            eq(materialsOrders.customerId, customerId),
            projectId ? eq(materialsOrders.projectId, projectId) : undefined,
          ),
        )
        .orderBy(desc(materialsOrders.createdAt))
        .limit(100),

    /**
     * Ops' queue (R1-41): paid orders waiting for the seller first, then claims, by age. `late`
     * is the projects board's late deliveries: confirmed or dispatched past the promised date in
     * India (ops-operations.md §3).
     */
    async listForOps(
      filter: {
        status?: OrderStatus | undefined;
        customerId?: string | undefined;
        projectId?: string | undefined;
        late?: boolean | undefined;
        /** Project orders unless asked (marketplace-orders.md Q1). */
        kind?: OrderKind | undefined;
        checkoutId?: string | undefined;
        /** Sample orders only, or goods only (samples.md §4); both when unset. */
        sample?: boolean | undefined;
        /** Staff scoped to cities see only theirs (cities.md C7). */
        place?: ((city: Column, pincode: Column) => SQL) | undefined;
      } = {},
    ) {
      const rows = await db
        .select()
        .from(materialsOrders)
        .where(
          and(
            filter.place ? filter.place(materialsOrders.city, materialsOrders.pincode) : undefined,
            eq(materialsOrders.kind, filter.kind ?? 'project'),
            filter.checkoutId ? eq(materialsOrders.checkoutId, filter.checkoutId) : undefined,
            filter.sample === undefined ? undefined : eq(materialsOrders.sample, filter.sample),
            filter.status ? eq(materialsOrders.status, filter.status) : undefined,
            filter.customerId ? eq(materialsOrders.customerId, filter.customerId) : undefined,
            filter.projectId ? eq(materialsOrders.projectId, filter.projectId) : undefined,
            filter.late
              ? and(
                  inArray(materialsOrders.status, ['confirmed', 'dispatched']),
                  lt(materialsOrders.promisedDate, istDate(clock.now())),
                )
              : undefined,
          ),
        )
        .orderBy(
          sql`case ${materialsOrders.status} when 'paid' then 0 when 'claimed' then 1 when 'returning' then 1 else 2 end`,
          sql`case when ${materialsOrders.status} in ('paid', 'claimed', 'returning') then ${materialsOrders.createdAt} end asc nulls last`,
          desc(materialsOrders.createdAt),
        )
        .limit(200);
      return rows;
    },

    /** The network half of placing (ADR-0023): the checks, the snapshot and the intent (C3). */
    async prepare(
      customerId: string,
      projectId: string,
      input: PlaceRequest,
    ): Promise<PreparedOrder> {
      if (input.wantedBy && input.wantedBy < istDate(clock.now())) {
        throw refused('DATE_INVALID', 422, 'A delivery date is today or later.');
      }
      const priced = await price(customerId, projectId, input);
      const orderId = newId('mto');
      const intent = await payments.createIntent(
        {
          customerRef: customerId,
          purpose: 'order',
          purposeRef: orderId,
          amountPaise: priced.priced.amountPaise,
        },
        paymentsKey(orderId, 'pay'),
      );
      return {
        orderId,
        projectId,
        customerId,
        input,
        site: priced.site,
        siteStateCode: priced.siteStateCode,
        sellerStateCode: priced.seller.gstStateCode,
        interstate: priced.interstate,
        priced: priced.priced,
        intent,
      };
    },

    /** The placing's commit: the order and its snapshot, waiting for payment. */
    async commit(tx: Tx | IdempotencyTx, prepared: PreparedOrder, actor: Actor) {
      const now = clock.now();
      const { priced } = prepared;
      const [row] = await (tx as Tx)
        .insert(materialsOrders)
        .values({
          id: prepared.orderId,
          projectId: prepared.projectId,
          customerId: prepared.customerId,
          sellerOrgId: prepared.input.sellerOrgId,
          addressId: prepared.site.id,
          city: prepared.site.city,
          pincode: prepared.site.pincode,
          siteStateCode: prepared.siteStateCode,
          siteNote: prepared.input.siteNote ?? null,
          wantedBy: prepared.input.wantedBy ?? null,
          lines: priced.lines,
          taxablePaise: priced.taxablePaise,
          gstPaise: priced.gstPaise,
          levyPaise: priced.levyPaise ?? 0n,
          amountPaise: priced.amountPaise,
          sellerStateCode: prepared.sellerStateCode,
          interstate: prepared.interstate,
          pricingVersion: priced.pricingVersion,
          pricedAt: now,
          intentId: prepared.intent.intentId,
          holdId: prepared.intent.holdId,
          status: 'pending_payment',
          version: 1,
          createdAt: now,
          updatedAt: now,
        })
        .returning();
      await audit(
        tx as Tx,
        actor,
        'commerce.materials_order.placed',
        {
          type: 'materials_order',
          id: prepared.orderId,
        },
        {
          sellerOrgId: prepared.input.sellerOrgId,
          lines: priced.lines.length,
          amountPaise: String(priced.amountPaise),
        },
      );
      return row!;
    },

    /** The checkout of an unpaid order, again (Payments replays the intent by its key). */
    async checkout(order: MaterialsOrder): Promise<OrderIntent> {
      if (order.status !== 'pending_payment') {
        throw refused('ORDER_NOT_PAYABLE', 409, 'This order is not waiting for payment.');
      }
      const intent = await payments.createIntent(
        {
          customerRef: order.customerId,
          purpose: 'order',
          purposeRef: order.id,
          amountPaise: order.amountPaise,
        },
        paymentsKey(order.id, 'pay'),
      );
      if (intent.status !== 'created' || intent.expiresAt <= clock.now()) {
        throw refused('PAYMENT_LAPSED', 409, 'The payment window closed; order again.');
      }
      return intent;
    },

    /** The seller (or Ops for it, Q3) confirms a paid order with its delivery date. */
    async confirm(order: MaterialsOrder, promisedDate: string, actor: Actor) {
      if (order.status === 'confirmed') return order;
      if (order.status !== 'paid') throw wrongState(order, 'confirmed');
      const today = istDate(clock.now());
      const latest = istDate(new Date(clock.now().getTime() + settings.at(PROMISE_DAYS) * DAY_MS));
      if (promisedDate < today || promisedDate > latest) {
        throw refused('DATE_INVALID', 422, `Promise a date from today to ${latest}.`);
      }
      return db.transaction(async (tx) => {
        const current = await lock(tx, order.id);
        if (current.status === 'confirmed') return current;
        if (current.status !== 'paid') throw wrongState(current, 'confirmed');
        const row = await move(tx, current, 'confirmed', actor, {
          promisedDate,
          confirmedAt: clock.now(),
        });
        await publish(tx, MaterialsOrderConfirmedV1, {
          orderId: row.id,
          customerId: row.customerId,
          sellerOrgId: row.sellerOrgId,
          promisedDate,
        });
        return row;
      });
    },

    /**
     * Q7: cancelling. The order is marked refunding first, then Payments refunds what the hold
     * still holds and, for an invoiced order, the seller's credit note is issued; a failed call
     * is asked again by the sweep. The customer cancels before the seller's invoice; the seller
     * declines only before confirming; Ops cancel until delivery.
     */
    async cancel(
      id: string,
      reason: string,
      actor: Actor,
      by: CancelledBy,
      owner?: { customerId?: string; sellerOrgId?: string },
    ): Promise<MaterialsOrder> {
      const order = await get(id);
      // A marketplace order is cancelled through its own steps (seller-orders.ts).
      if (order.kind !== 'project') throw orderNotFound();
      if (owner?.customerId !== undefined && order.customerId !== owner.customerId) {
        throw orderNotFound();
      }
      if (owner?.sellerOrgId !== undefined && order.sellerOrgId !== owner.sellerOrgId) {
        throw orderNotFound();
      }
      const row = await db.transaction(async (tx) => {
        const current = await lock(tx, id);
        if (current.status === 'refunding' || current.status === 'refunded') return current;
        if (current.status === 'pending_payment') {
          throw refused('PAYMENT_IN_PROGRESS', 409, 'The payment is open; it lapses if not made.');
        }
        const allowed: Record<CancelledBy, readonly OrderStatus[]> = {
          customer: ['paid', 'confirmed'],
          seller: ['paid'],
          staff: ['paid', 'confirmed', 'dispatched'],
        };
        if (!allowed[by].includes(current.status)) {
          throw refused(
            'ORDER_NOT_CANCELLABLE',
            409,
            by === 'seller'
              ? 'A confirmed order is cancelled through Ops.'
              : `A ${current.status} order cannot be cancelled.`,
          );
        }
        if (by === 'customer' && current.invoiceId) {
          throw refused('ORDER_INVOICED', 409, 'The seller has invoiced it; ask us to cancel.');
        }
        const moved = await move(
          tx,
          current,
          'refunding',
          actor,
          {
            cancelReason: reason,
            cancelledBy: by,
          },
          reason,
        );
        await publish(tx, MaterialsOrderCancelledV1, {
          orderId: moved.id,
          customerId: moved.customerId,
          sellerOrgId: moved.sellerOrgId,
          by,
        });
        return moved;
      });
      if (row.status === 'refunding' && row.cancelReason !== null) await refundCancelled(row);
      return get(id);
    },

    /**
     * Q7, behind cancellations: a cancelled order whose refund or credit note call failed
     * (Payments down) is asked again with the same keys; those done replay at Payments. Each is
     * asked once in 15 minutes, taken or not: a refund whose event is late waits like one
     * refused. Those never asked come first, then the least recently asked.
     */
    async retryCancellations(): Promise<number> {
      const now = clock.now();
      const due = new Date(now.getTime() - RETRY_AFTER_MS);
      const stuck = await db
        .select()
        .from(materialsOrders)
        .where(
          and(
            isNotNull(materialsOrders.cancelReason),
            lte(materialsOrders.updatedAt, due),
            or(isNull(materialsOrders.refundTriedAt), lte(materialsOrders.refundTriedAt, due)),
            or(
              eq(materialsOrders.status, 'refunding'),
              and(
                eq(materialsOrders.status, 'refunded'),
                isNotNull(materialsOrders.invoiceId),
                isNull(materialsOrders.creditNoteId),
              ),
            ),
          ),
        )
        .orderBy(
          sql`${materialsOrders.refundTriedAt} asc nulls first`,
          asc(materialsOrders.updatedAt),
        )
        .limit(SWEEP_BATCH);
      if (stuck.length === 0) return 0;
      await db
        .update(materialsOrders)
        .set({ refundTriedAt: now })
        .where(
          inArray(
            materialsOrders.id,
            stuck.map((o) => o.id),
          ),
        );
      let asked = 0;
      for (const order of stuck) {
        try {
          if (order.status === 'refunding') await refundCancelled(order);
          else await creditCancelled(order);
          asked += 1;
        } catch {
          // Payments still down, or Finance's to look at: asked again in 15 minutes, after the
          // orders not asked yet.
        }
      }
      return asked;
    },

    applyPaymentEvent,
    /** For the event consumer: in its transaction, or in one of its own. */
    handleEvent: async (event: KnownEvent, tx?: Tx) =>
      tx ? applyPaymentEvent(tx, event) : db.transaction((t) => applyPaymentEvent(t, event)),
  };
}

export type Orders = ReturnType<typeof createOrders>;
