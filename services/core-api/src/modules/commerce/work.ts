// The seller's work and the money after it (docs/design/materials-orders.md §3, §4, Q4–Q6): the
// goods invoice at dispatch, the e-way bill rule (C4), delivery with proof and the release seven
// days on (C5, D14), the customer's confirmation that the goods arrived (SVC-5), claims that
// dispute the hold until Ops decide (claim-decisions.ts) and Finance refunds, the settled claim's
// credit note (C7) and the net release (C6). Payments calls are idempotent at Payments. Those that
// keep money where it is (the invoice, disputing a hold for a new claim) come before the
// transactions; those that let it move (clearing a dispute, scheduling a release) come after the
// decision commits, so a lost race or a failed commit never leaves a hold payable while a claim is
// live. If one fails after the commit it is audited, and the overdue sweep finishes it.
import type { KnownEvent } from '@platform/contracts';
import { AppError, formatInr, Money, newId, type Clock } from '@platform/kernel';
import type { Db, Tx } from '@platform/outbox';
import { and, asc, eq, inArray, isNotNull, isNull, lte, ne, or, sql } from 'drizzle-orm';
import { GstServicesUnavailableError, type GstServices } from '../gst';
import { paymentsKey } from '../payments-client';
import { ewayThresholdAt, ewayBillRequired, FREIGHT_SAC, taxParamsAt } from '../pricing';
import type { ApprovalGate } from '../customise';
import type { SettingsReader } from '../settings';
import { ewayInvoice, FREIGHT_DESCRIPTION } from './checkout-rules';
import { createClaimDecisions } from './claim-decisions';
import { orderEvents } from './order-events';
import type { Orders } from './orders';
import type {
  CheckoutPayments,
  CommercePorts,
  OrderInvoices,
  OrderPayments,
  ReleasedSale,
} from './ports';
import {
  claimDeadline,
  CLAIM_WINDOW_MS,
  commissionScopes,
  contributionOf,
  istDate,
  priceOrderRelease,
  refundLines,
  type ClaimLine,
  type OrderBreakdown,
  type RefundLine,
} from './rules';
import { mergeRefundLines } from './return-rules';
import { CLAIM_HOURS, PROOF_PHOTOS, RELEASE_DAYS } from './settings';
import {
  commerceLocations,
  materialsOrderClaims,
  materialsOrders,
  type Claim,
  type MaterialsOrder,
} from './schema';
import { commerceCheckouts, commerceReturns } from './schema-marketplace';
import { assertBalancePaid, assertDispatchable, owedBalance } from './balance-gate';
import { debitedForRelease } from './debit-note-gate';
import { pricePartRelease, type PricedPart } from './money-edge-rules';
import { commerceOrderPartReleases } from './schema-payments';
import { wrongState, type Actor } from './store';

/** The sweep picks up releases Payments could not make within this long of their time. */
const DAY_MS = 86_400_000;
const OVERDUE_GRACE_MS = 15 * 60_000;
/** A sweep's row is not tried again for this long, released or refused. */
const RETRY_AFTER_MS = 15 * 60_000;
const SWEEP_BATCH = 50;

const isCode = (error: unknown, ...codes: string[]) =>
  error instanceof AppError && codes.includes(error.code);
/**
 * The reference of the dispute a claim puts on the order's hold: the order id, as since R1-11, so
 * disputes raised before R1-52 are still this order's own to clear.
 */
const claimDispute = (order: MaterialsOrder) => order.id;
const refused = (code: string, status: number, message: string) =>
  new AppError(code, status, message);

export type PhotoOwner = { kind: 'org'; id: string } | { kind: 'platform' };

export function createWork(deps: {
  db: Db;
  clock: Clock;
  ports: CommercePorts;
  payments: OrderPayments;
  invoices: OrderInvoices;
  orders: Orders;
  /** Marketplace orders' releases carry the freight (marketplace-orders.md §6). */
  checkout: CheckoutPayments;
  /** Growth hears of each seller order paid out (growth.md G2). */
  onReleased?: ((tx: Tx, sale: ReleasedSale) => Promise<void>) | undefined;
  /** GST services' e-way bills for sellers' own deliveries (gst-services.md). */
  ewayBills?: Pick<GstServices, 'generateEwayBill'> | undefined;
  /** Samples hear of each marketplace delivery, in its transaction (samples.md S5, S6). */
  onDelivered?: ((tx: Tx, order: MaterialsOrder) => Promise<void>) | undefined;
  /** The tax rates, the freight SAC and the e-way bill threshold (configuration.md §5). */
  settings: SettingsReader;
  /** Approval policies (adaptability.md §6.2): more approvers before a claim's refund. */
  approvals?: ApprovalGate | undefined;
  /**
   * goods-receiving.md R9 (TD-10): a business's specification approvals, asked before the
   * seller's own goods leave whole (a platform order's at its acceptance; parts ask their own).
   */
  beforeDispatch?: ((order: MaterialsOrder) => Promise<void>) | undefined;
  /** goods-receiving.md R1 (TD-10): an order sent in parts is delivered part by part. */
  beforeDeliver?: ((order: MaterialsOrder) => Promise<void>) | undefined;
}) {
  const { db, clock, ports, payments, invoices, orders } = deps;
  const { lock, move, patch, publish, audit, claimOf, lockClaim, patchClaim } = orders.store;
  const events = orderEvents(publish);
  /** Who releases a hold: R1-11's primitives, or the checkout's for a seller order's freight. */
  const releaser = (order: MaterialsOrder) =>
    order.kind === 'marketplace' ? deps.checkout : payments;

  /** The seller's facts for its invoice and release; a missing address refuses (C8). */
  async function sellerOf(order: MaterialsOrder) {
    const seller = await ports.seller(order.sellerOrgId);
    if (!seller || seller.kind !== 'seller' || !seller.gstin) {
      throw refused('SELLER_INELIGIBLE', 409, 'The seller is no longer a registered seller.');
    }
    if (!seller.registeredAddress) {
      throw refused(
        'SUPPLIER_ADDRESS_MISSING',
        409,
        'The seller’s registered address is missing in Network; Ops add it first.',
      );
    }
    return { ...seller, registeredAddress: seller.registeredAddress };
  }

  /** Q4: the seller's goods invoice at Payments, once per order, recorded on it. */
  /** The business a marketplace order was bought for, as its checkout froze it (T3). */
  async function buyerOf(order: MaterialsOrder) {
    if (!order.checkoutId) return undefined;
    const [row] = await db
      .select({ buyer: commerceCheckouts.buyer })
      .from(commerceCheckouts)
      .where(eq(commerceCheckouts.id, order.checkoutId));
    const buyer = row?.buyer;
    return buyer
      ? { name: buyer.legalName, gstin: buyer.gstin, address: buyer.address }
      : undefined;
  }

  /** Where the seller's own delivery starts: its offer's location, else its registered address. */
  async function pickupPincode(order: MaterialsOrder, registeredAddress: string) {
    if (order.locationId) {
      const [location] = await db
        .select({ pincode: commerceLocations.pincode })
        .from(commerceLocations)
        .where(eq(commerceLocations.id, order.locationId));
      if (location) return location.pincode;
    }
    // The last six digits written as a PIN (allowing "560 058"), anywhere in the address.
    const pins = [...registeredAddress.matchAll(/\b([1-9]\d{2})\s?(\d{3})\b/g)];
    const last = pins.at(-1);
    const pincode = last ? `${last[1]}${last[2]}` : undefined;
    if (!pincode) {
      throw refused('PICKUP_UNKNOWN', 409, 'The seller’s registered address has no PIN code.');
    }
    return pincode;
  }

  /**
   * G2, G3: the e-way bill of a consignment the seller delivers itself, generated through the GST
   * services once: keyed by the order at the provider, and kept on the order before the dispatch
   * commits, so a retry reuses it.
   */
  async function generatedEwayBill(
    order: MaterialsOrder,
    vehicleNumber: string,
    actor: Actor | null,
  ) {
    // G3: the kept bill is reused while it is valid and names this vehicle; otherwise the goods
    // would move under an expired bill or one whose Part B names another truck.
    const live = (o: MaterialsOrder) =>
      o.ewayBillGenerated &&
      o.ewayBillNumber !== null &&
      o.ewayBillValidUntil !== null &&
      o.ewayBillValidUntil > clock.now() &&
      o.vehicleNumber === vehicleNumber;
    if (live(order)) return order;
    if (!deps.ewayBills) {
      throw refused(
        'GST_SERVICES_UNAVAILABLE',
        503,
        'E-way bills cannot be made right now; try again.',
      );
    }
    const [seller, buyer] = await Promise.all([sellerOf(order), buyerOf(order)]);
    const invoiced = await ensureInvoice(order, actor);
    // The bill quotes the invoice as issued: its own date, and a business buyer's GSTIN (B2B).
    const issued = (await invoices.forHold(invoiced.holdId)).find(
      (i) => i.number === invoiced.invoiceNumber,
    );
    const invoice = {
      ...ewayInvoice({
        number: invoiced.invoiceNumber!,
        date: istDate(issued ? new Date(issued.issuedAt) : clock.now()),
        supplierGstin: seller.gstin,
        interstate: invoiced.interstate,
        lines: invoiced.lines,
      }),
      recipientGstin: buyer?.gstin ?? null,
    };
    let bill: { number: string; validUntil: Date };
    try {
      bill = await deps.ewayBills.generateEwayBill({
        // One bill per order, vehicle and day: a retry reuses it, a new truck or day makes another.
        key: `${order.id}:${vehicleNumber}:${istDate(clock.now())}`,
        invoice,
        fromPincode: await pickupPincode(invoiced, seller.registeredAddress),
        toPincode: invoiced.pincode,
        vehicleNumber,
      });
    } catch (error) {
      if (error instanceof GstServicesUnavailableError) {
        throw refused(
          'GST_SERVICES_UNAVAILABLE',
          503,
          'E-way bills cannot be made right now; try again.',
        );
      }
      throw error;
    }
    return db.transaction(async (tx) => {
      const current = await lock(tx, order.id);
      if (live(current)) return current;
      return patch(
        tx,
        current,
        actor,
        'commerce.materials_order.eway_bill_generated',
        {
          ewayBillNumber: bill.number,
          ewayBillValidUntil: bill.validUntil,
          ewayBillGenerated: true,
          vehicleNumber,
        },
        {
          ewayBillNumber: bill.number,
          validUntil: bill.validUntil.toISOString(),
          vehicleNumber,
        },
      );
    });
  }

  async function ensureInvoice(order: MaterialsOrder, actor: Actor | null) {
    if (order.invoiceId) return order;
    const [seller, buyer] = await Promise.all([sellerOf(order), buyerOf(order)]);
    // FG-06: the seller's written authority first (nothing is invoiced without it), then whether
    // its documents need an IRN (seller-invoicing.md §2.3, §3.3).
    const invoicing = ports.supplierInvoicing
      ? await ports.supplierInvoicing(order.sellerOrgId)
      : { einvoicing: false };
    const invoice = await invoices.issueGoods(order.holdId, {
      ...(invoicing.einvoicing ? { supplierEinvoicing: true as const } : {}),
      payeeRef: order.sellerOrgId,
      supplier: { gstin: seller.gstin, name: seller.legalName, address: seller.registeredAddress },
      // A business buyer's name, address and GSTIN (trade-accounts.md T3); a consumer's none.
      ...(buyer ? { buyer } : {}),
      placeOfSupply: order.siteStateCode,
      lines: order.lines.map((l) => ({
        description: l.description,
        hsnCode: l.hsn,
        quantity: String(l.quantity),
        unit: l.unit,
        taxablePaise: BigInt(l.taxablePaise),
        gstRateBps: l.gstRateBps,
        gstPaise: BigInt(l.gstPaise),
        // S5: a seller's own discount is a pre-supply discount on its invoice.
        ...(l.sellerDiscountPaise ? { discountPaise: BigInt(l.sellerDiscountPaise) } : {}),
        // §4.2 (R3-16): its levies besides GST, as the order priced them.
        ...(l.levies?.length ? { levies: l.levies } : {}),
      })),
    });
    return db.transaction(async (tx) => {
      const current = await lock(tx, order.id);
      if (current.invoiceId) return current;
      return patch(
        tx,
        current,
        actor,
        'commerce.materials_order.invoiced',
        { invoiceId: invoice.id, invoiceNumber: invoice.number },
        { invoiceNumber: invoice.number },
      );
    });
  }

  /**
   * What a settled claim and a marketplace order's refunded returns and credits refunded, merged
   * by line: the release is the rest (C6, M8; TD-11, returns.md R4: several returns, priced so
   * their parts add up to each line exactly).
   */
  async function refundedLines(order: MaterialsOrder): Promise<RefundLine[]> {
    const claim = await claimOf(order.id);
    const claimed =
      claim && ['refunded', 'settled'].includes(claim.status) ? (claim.refundLines ?? []) : [];
    if (order.kind !== 'marketplace') return claimed;
    const returned = await db
      .select()
      .from(commerceReturns)
      .where(
        and(
          eq(commerceReturns.orderId, order.id),
          inArray(commerceReturns.kind, ['return', 'shortfall']),
          eq(commerceReturns.outcome, 'refund'),
          inArray(commerceReturns.status, ['refunded', 'settled']),
        ),
      );
    // A replacement refunds nothing: the seller is paid for what it sent again.
    return mergeRefundLines([claimed, ...returned.map((r) => r.refundLines)]);
  }

  /**
   * FG-12 (money-edges.md M1): the order's part releases. One still asked at Payments holds the
   * release of the rest back (409 `PART_RELEASE_PENDING`): its answer decides what is left.
   */
  async function partsReleased(order: MaterialsOrder) {
    const rows = await db
      .select()
      .from(commerceOrderPartReleases)
      .where(eq(commerceOrderPartReleases.orderId, order.id));
    if (rows.some((r) => r.status === 'asked')) {
      throw refused(
        'PART_RELEASE_PENDING',
        409,
        'A part of this order is being paid out; the rest follows once it is.',
      );
    }
    return rows.filter((r) => r.status === 'released');
  }

  /** The seller's facts, its lines' commission and the freight, as a release prices them. */
  async function pricingInputs(order: MaterialsOrder, now: Date) {
    const seller = await sellerOf(order);
    const paths = new Map<string, string[]>();
    for (const line of order.lines) {
      if (!paths.has(line.categoryId))
        paths.set(line.categoryId, await ports.categoryPath(line.categoryId));
    }
    const commissionBps = new Map<number, bigint>();
    for (const line of order.lines) {
      const scopes = commissionScopes(order.sellerOrgId, paths.get(line.categoryId) ?? []);
      commissionBps.set(line.lineNo, await ports.commissionBps(scopes, now));
    }
    const freight =
      order.freightPaise > 0n
        ? {
            feePaise: order.freightPaise,
            feeGstPaise: order.freightGstPaise,
            sacCode: deps.settings.at(FREIGHT_SAC, order.pricedAt),
            description: FREIGHT_DESCRIPTION,
          }
        : undefined;
    return { seller, commissionBps, freight };
  }

  /** §4: Pricing's release breakdown for what the hold still holds, priced now. */
  async function breakdownFor(order: MaterialsOrder): Promise<OrderBreakdown> {
    const seller = await sellerOf(order);
    const now = clock.now();
    const paths = new Map<string, string[]>();
    for (const line of order.lines) {
      if (!paths.has(line.categoryId))
        paths.set(line.categoryId, await ports.categoryPath(line.categoryId));
    }
    const commissionBps = new Map<number, bigint>();
    for (const line of order.lines) {
      const scopes = commissionScopes(order.sellerOrgId, paths.get(line.categoryId) ?? []);
      commissionBps.set(line.lineNo, await ports.commissionBps(scopes, now));
    }
    const [gross, held, refunded, debited, parts] = await Promise.all([
      payments.grossThisYear(order.sellerOrgId),
      payments.heldPaise(order.holdId),
      refundedLines(order),
      // FG-05 (gst-documents.md D2, D3): issued debit notes add to their lines; one being paid
      // or paid without its document holds the release back.
      debitedForRelease(db, order.id),
      partsReleased(order),
    ]);
    // Q6: a seller order's freight goes to the platform with the release, as its fee, under the
    // SAC it was priced under.
    // FG-12 (M1): the first part carried the freight; then the rest carries none.
    const freight =
      order.freightPaise > 0n && !parts.some((p) => p.feePaise > 0n)
        ? {
            feePaise: order.freightPaise,
            feeGstPaise: order.freightGstPaise,
            sacCode: deps.settings.at(FREIGHT_SAC, order.pricedAt),
            description: FREIGHT_DESCRIPTION,
          }
        : undefined;
    return priceOrderRelease({
      lines: order.lines,
      // FG-12 (M1): what part releases paid out is subtracted as a refund is.
      refunded: parts.length
        ? mergeRefundLines([refunded, ...parts.map((p) => p.lines as RefundLine[])])
        : refunded,
      debited,
      commissionBps,
      seller,
      grossThisYearPaise: gross,
      siteStateCode: order.siteStateCode,
      heldPaise: held,
      fee: freight,
      tax: taxParamsAt(deps.settings, now),
    });
  }

  /**
   * Releases the hold now; a release already made (the auto-release came first) is done too. A
   * delivered order has no live claim (a second claim is refused), so its own claim dispute still
   * on the hold (a claim that never committed, or a rejection or settlement whose clearing failed)
   * goes first. Only that one: a freeze Ops or Finance put on the hold stays, and Payments then
   * refuses the release (R1-52).
   */
  async function release(order: MaterialsOrder) {
    // partial-payments.md P-I3 (TD-16): nothing is released while the order's balance is owed.
    await assertBalancePaid(db, order);
    await payments.clearDispute(order.holdId, claimDispute(order));
    try {
      await releaser(order).release(order.holdId, await breakdownFor(order));
    } catch (error) {
      if (!isCode(error, 'ALREADY_RELEASED')) throw error;
    }
  }

  /** A Payments call after the commit failed: recorded, and the overdue sweep finishes it. */
  async function deferred(order: MaterialsOrder, step: string, error: unknown) {
    await db.transaction((tx) =>
      audit(
        tx,
        null,
        'commerce.materials_order.payments_deferred',
        {
          type: 'materials_order',
          id: order.id,
        },
        { step, code: error instanceof AppError ? error.code : 'UNEXPECTED' },
      ),
    );
  }

  /**
   * After the commit: Payments' auto-release at the order's time (D14), with the hold undisputed
   * first when a settled claim leaves it so. Refused (Payments down, the payout account lapsed),
   * the overdue sweep releases the order at its time instead.
   */
  async function scheduleRelease(order: MaterialsOrder, undispute: boolean) {
    try {
      if (undispute) await payments.clearDispute(order.holdId, claimDispute(order));
      // partial-payments.md P-I3 (TD-16): no release is scheduled while the balance is owed (its
      // breakdown would not match the hold either); the overdue sweep releases it once paid.
      if (await owedBalance(db, order)) return;
      await releaser(order).scheduleAutoRelease(
        order.holdId,
        order.releaseAt!,
        await breakdownFor(order),
      );
    } catch (error) {
      await deferred(order, 'schedule_release', error);
    }
  }

  /** After a rejection commits: the hold is undisputed, so its scheduled release goes ahead. */
  async function undispute(order: MaterialsOrder) {
    try {
      await payments.clearDispute(order.holdId, claimDispute(order));
    } catch (error) {
      await deferred(order, 'clear_dispute', error);
    }
  }

  /** Proof shown on another order already. */
  async function photosElsewhere(orderId: string, ids: readonly string[]) {
    const list = sql`array[${sql.join(
      ids.map((id) => sql`${id}`),
      sql`, `,
    )}]::text[]`;
    const [row] = await db
      .select({ id: materialsOrders.id })
      .from(materialsOrders)
      .where(and(ne(materialsOrders.id, orderId), sql`${materialsOrders.proofPhotoIds} && ${list}`))
      .limit(1);
    return row !== undefined;
  }

  /** The accepted claim's refund is back with the customer: credit, clear, and release the rest. */
  async function settle(claim: Claim): Promise<void> {
    const order = await orders.get(claim.orderId);
    if (!order.invoiceId) throw new Error(`order ${order.id} was never invoiced`);
    const note = claim.creditNoteId
      ? { id: claim.creditNoteId }
      : await invoices.creditNote(
          order.invoiceId,
          {
            reason: 'Damaged or short on delivery',
            lines: (claim.refundLines ?? []).map((l) => ({
              lineNo: l.lineNo,
              quantity: String(l.quantity),
              taxablePaise: BigInt(l.taxablePaise),
              gstPaise: BigInt(l.gstPaise),
              // R3-16: the refunded share of each levy, credited with it.
              ...(l.levies?.length ? { levies: l.levies } : {}),
            })),
          },
          paymentsKey(order.id, 'claim-credit'),
        );
    const releaseAt = new Date(Math.max(order.releaseAt!.getTime(), clock.now().getTime()));
    const delivered = await db.transaction(async (tx) => {
      const current = await lockClaim(tx, order.id);
      if (!current || current.status !== 'refunded') return null;
      await patchClaim(tx, current, null, {
        status: 'settled',
        creditNoteId: note.id,
        settledAt: clock.now(),
      });
      const locked = await lock(tx, order.id);
      // Money remains (a partial refund): back to delivered, released at its time or now.
      return locked.status === 'claimed'
        ? move(tx, locked, 'delivered', null, { releaseAt })
        : null;
    });
    // Until the new schedule lands, the old one no longer matches what the hold holds, so Payments
    // parks it rather than paying the whole order.
    if (delivered) await scheduleRelease(delivered, true);
  }

  const decisions = createClaimDecisions({
    db,
    clock,
    orders,
    undispute,
    approvals: deps.approvals,
  });

  /**
   * A released seller order as Growth sees it: who bought it for whom, and the goods the buyer
   * paid for and kept: the order's goods less what a return or claim refunded, less {Brand}'s
   * contribution on the lines kept (promotions.md P5).
   */
  async function saleOf(tx: Tx, order: MaterialsOrder): Promise<ReleasedSale> {
    const [checkout] = await tx
      .select({ buyerOrgId: commerceCheckouts.buyerOrgId })
      .from(commerceCheckouts)
      .where(eq(commerceCheckouts.id, order.checkoutId!));
    // One query at a time: a transaction's client runs one.
    const returned = await tx
      .select({ lines: commerceReturns.refundLines })
      .from(commerceReturns)
      .where(
        and(
          eq(commerceReturns.orderId, order.id),
          eq(commerceReturns.outcome, 'refund'),
          inArray(commerceReturns.status, ['refunded', 'settled']),
        ),
      );
    const claimed = await tx
      .select({ lines: materialsOrderClaims.refundLines })
      .from(materialsOrderClaims)
      .where(
        and(
          eq(materialsOrderClaims.orderId, order.id),
          inArray(materialsOrderClaims.status, ['refunded', 'settled']),
        ),
      );
    const refunded = [...returned, ...claimed]
      .flatMap((r) => r.lines ?? [])
      .reduce((acc, l) => acc + BigInt(l.totalPaise), 0n);
    const kept = order.amountPaise - refunded;
    const promoted = order.contributionPaise - order.contributionReturnedPaise;
    return {
      orderId: order.id,
      customerId: order.customerId,
      buyerOrgId: checkout?.buyerOrgId ?? null,
      paidGoodsPaise: kept - promoted > 0n ? kept - promoted : 0n,
    };
  }

  async function applyPaymentEvent(tx: Tx, event: KnownEvent): Promise<void> {
    if (event.type !== 'payments.hold.released.v1' && event.type !== 'payments.hold.refunded.v1') {
      return;
    }
    const data = event.data;
    if (data.purpose !== 'order' || !data.purposeRef.startsWith('mto_')) return;
    const [order] = await tx
      .select()
      .from(materialsOrders)
      .where(eq(materialsOrders.id, data.purposeRef))
      .for('update');
    if (!order || order.holdId !== data.holdId) return;
    const aggregate = { type: 'materials_order', id: order.id };
    if (event.type === 'payments.hold.released.v1') {
      if (order.status !== 'delivered') {
        await audit(tx, null, 'commerce.materials_order.release_unmatched', aggregate, {
          status: order.status,
        });
        return;
      }
      const row = await move(tx, order, 'released', null, { releasedAt: clock.now() });
      await events.released(tx, row, event.data.payoutIds);
      if (row.kind === 'marketplace' && deps.onReleased) {
        await deps.onReleased(tx, await saleOf(tx, row));
      }
      return;
    }
    // A refund of an order under claim: Finance's refund of what Ops accepted (Q6).
    // Not Payments' return of a payment that funded nothing (a late or second payment of the
    // balance, partial-payments.md D5): the hold did not move, whatever the amount.
    if (order.status !== 'claimed' || event.data.holdStatus === 'n/a') return;
    const claim = await lockClaim(tx, order.id);
    // A promoted order's claim: {Brand}'s share of the lines goes back with it (promotions.md
    // P5); without it the credit note and the release would not match the hold.
    const contribution = claim ? contributionOf(claim.refundLines) : 0n;
    if (
      claim?.status !== 'accepted' ||
      String(claim.refundPaise) !== event.data.amountPaise ||
      String(contribution) !== (event.data.contributionPaise ?? '0')
    ) {
      await audit(tx, null, 'commerce.materials_order.claim_refund_mismatch', aggregate, {
        refundedPaise: event.data.amountPaise,
        acceptedPaise: claim?.refundPaise === undefined ? null : String(claim.refundPaise),
        contributionPaise: event.data.contributionPaise ?? '0',
        acceptedContributionPaise: String(contribution),
      });
      return;
    }
    await patchClaim(tx, claim, null, { status: 'refunded' });
    if (event.data.holdStatus === 'refunded') {
      // FG-12 review M4: the supplier was paid its accepted part, so the order ends released.
      const [part] = await tx
        .select({ id: commerceOrderPartReleases.id })
        .from(commerceOrderPartReleases)
        .where(
          and(
            eq(commerceOrderPartReleases.orderId, order.id),
            eq(commerceOrderPartReleases.status, 'released'),
          ),
        );
      if (part) {
        // The claim is over (back to delivered), and nothing is left to release.
        const back = await move(tx, order, 'delivered', null);
        await move(tx, back, 'released', null, { releasedAt: clock.now() });
      } else await move(tx, order, 'refunded', null, { refundedAt: clock.now() });
    }
  }

  return {
    breakdownFor,
    /** What a paid order was released with, as Payments stored it (seller-hub.md §4). */
    releasedWith: (order: MaterialsOrder) => payments.releasedWith(order.holdId),
    /**
     * After a return settles or a replacement arrives (marketplace-orders.md §3): the order's own
     * dispute cleared when asked, then the release scheduled at its time; audited when deferred.
     */
    scheduleRelease,
    /** The order's own dispute cleared after a decision commits; audited when deferred. */
    undispute,

    /** Q4: the seller's tax invoice before the goods leave, so the e-way bill can quote it. */
    /**
     * FG-12 (money-edges.md M1): the accepted part of an order priced for its release now: these
     * units, after everything taken from each line before them, with the freight on the first.
     */
    async pricePart(
      order: MaterialsOrder,
      asked: readonly ClaimLine[],
      before: readonly ClaimLine[],
      firstPart: boolean,
    ): Promise<PricedPart> {
      const now = clock.now();
      const [inputs, gross, debited] = await Promise.all([
        pricingInputs(order, now),
        payments.grossThisYear(order.sellerOrgId),
        debitedForRelease(db, order.id),
      ]);
      return pricePartRelease({
        lines: order.lines,
        asked,
        before,
        interstate: order.interstate,
        debited,
        commissionBps: inputs.commissionBps,
        seller: inputs.seller,
        grossThisYearPaise: gross,
        siteStateCode: order.siteStateCode,
        fee: firstPart ? inputs.freight : undefined,
        tax: taxParamsAt(deps.settings, now),
      });
    },

    async invoice(order: MaterialsOrder, actor: Actor) {
      if (order.invoiceId) return order;
      if (order.status !== 'confirmed') throw wrongState(order, 'invoiced');
      return ensureInvoice(order, actor);
    },

    /**
     * marketplace-orders.md M5: a platform-delivered order above ₹50,000 is invoiced when the
     * seller accepts it, before its pickup is booked, so the carrier's e-way bill can quote it.
     */
    async invoiceForBooking(order: MaterialsOrder, actor: Actor | null) {
      if (order.invoiceId) return order;
      if (order.kind !== 'marketplace' || !['paid', 'confirmed'].includes(order.status)) {
        throw wrongState(order, 'invoiced');
      }
      return ensureInvoice(order, actor);
    },

    /**
     * C4: dispatch with the invoice and, above the threshold, the e-way bill number. `within`
     * runs in the dispatching transaction (goods-receiving.md R1: the first part is recorded with
     * it; handover.md V8: the vehicle's check); an order already dispatched does not run it.
     * `gated`: the caller already asked the business's approvals (a part asks for its own lines).
     */
    async dispatch(
      order: MaterialsOrder,
      input: { ewayBillNumber?: string | undefined; vehicleNumber?: string | undefined },
      actor: Actor | null,
      within?: ((tx: Tx, row: MaterialsOrder) => Promise<void>) | undefined,
      gated = false,
    ) {
      if (order.status === 'dispatched') return order;
      if (order.status !== 'confirmed') throw wrongState(order, 'dispatched');
      // partial-payments.md D3: before an invoice or an e-way bill is made for it.
      await assertDispatchable(db, order);
      if (!gated && order.deliveryMode !== 'platform') await deps.beforeDispatch?.(order);
      let ewayBillNumber = input.ewayBillNumber;
      let from = order;
      // G2: above the threshold without the seller's own number, one is generated with its
      // vehicle. A pickup's goods leave the counter in the buyer's vehicle, which it names (E4).
      const threshold = ewayThresholdAt(
        deps.settings,
        clock.now(),
        order.sellerStateCode,
        order.siteStateCode,
      );
      if (ewayBillRequired(order.amountPaise, threshold) && !ewayBillNumber) {
        if (!input.vehicleNumber) {
          throw refused(
            'VEHICLE_REQUIRED',
            422,
            order.deliveryMode === 'pickup'
              ? `Above ${formatInr(Money.ofPaise(threshold))} the goods need an e-way bill: give the buyer’s vehicle number, or the bill’s own number.`
              : 'Give the vehicle number: the e-way bill names it. Or give the bill’s own number.',
          );
        }
        from = await generatedEwayBill(order, input.vehicleNumber.toUpperCase(), actor);
        ewayBillNumber = from.ewayBillNumber!;
      }
      const invoiced = await ensureInvoice(from, actor);
      return db.transaction(async (tx) => {
        const current = await lock(tx, invoiced.id);
        if (current.status === 'dispatched') return current;
        if (current.status !== 'confirmed') throw wrongState(current, 'dispatched');
        const own = input.ewayBillNumber !== undefined;
        const row = await move(tx, current, 'dispatched', actor, {
          // The seller's own number wins; a generated one stays in the audit (gst-services §6).
          ...(own ? { ewayBillGenerated: false, ewayBillValidUntil: null } : {}),
          ewayBillNumber: ewayBillNumber ?? null,
          vehicleNumber: input.vehicleNumber?.toUpperCase() ?? null,
          dispatchedAt: clock.now(),
        });
        await events.dispatched(tx, row);
        await within?.(tx, row);
        return row;
      });
    },

    /**
     * C5, D14: delivered with proof; the hold's release is scheduled seven days on. A platform
     * delivery's proof may be the carrier's verified OTP instead of a photo (M5, logistics.md Q7).
     */
    async deliver(
      order: MaterialsOrder,
      input: {
        proofPhotoIds: string[];
        receivedBy: string;
        owners: PhotoOwner[];
        otpVerified?: boolean | undefined;
        /** The last part of an order sent in parts (goods-receiving.md R2). */
        lastPart?: boolean | undefined;
      },
      actor: Actor | null,
      /** In the delivering transaction: the handover's record (handover.md H3, TD-19). */
      within?: ((tx: Tx, row: MaterialsOrder) => Promise<void>) | undefined,
    ) {
      if (order.status === 'delivered') return order;
      if (order.status !== 'dispatched') throw wrongState(order, 'delivered');
      if (!input.lastPart) await deps.beforeDeliver?.(order);
      const ids = [...new Set(input.proofPhotoIds)];
      const owned = new Set<string>();
      for (const owner of input.owners) {
        for (const id of await ports.proofPhotos(owner, ids)) owned.add(id);
      }
      // The carrier's OTP (M5), or the buyer's code at the counter (trade-extras.md E4).
      const byOtp =
        ids.length === 0 &&
        input.otpVerified === true &&
        (order.deliveryMode === 'platform' || order.deliveryMode === 'pickup');
      if (
        (ids.length === 0 && !byOtp) ||
        ids.length > deps.settings.at(PROOF_PHOTOS) ||
        owned.size !== ids.length ||
        (ids.length > 0 && (await photosElsewhere(order.id, ids)))
      ) {
        throw refused(
          'PROOF_PHOTOS_INVALID',
          422,
          'Add your own uploaded photos of this delivery.',
        );
      }
      const deliveredAt = clock.now();
      // C3: both windows are read at the delivery, and the order keeps them.
      const releaseAt = new Date(
        deliveredAt.getTime() + deps.settings.at(RELEASE_DAYS, deliveredAt) * DAY_MS,
      );
      const claimWindowHours = deps.settings.at(CLAIM_HOURS, deliveredAt);
      const delivered = await db.transaction(async (tx) => {
        const current = await lock(tx, order.id);
        if (current.status === 'delivered') return current;
        if (current.status !== 'dispatched') throw wrongState(current, 'delivered');
        // E4: a pickup is delivered only once the seller entered the buyer's code.
        if (current.deliveryMode === 'pickup' && !current.pickedUpAt) {
          throw refused('PICKUP_CODE_REQUIRED', 409, 'Enter the buyer’s pickup code first.');
        }
        const row = await move(tx, current, 'delivered', actor, {
          proofPhotoIds: ids,
          proofOtpVerified: byOtp,
          receivedBy: input.receivedBy,
          deliveredAt,
          releaseAt,
          claimWindowHours,
        });
        await events.delivered(tx, row, {
          releaseAt: releaseAt.toISOString(),
          // SVC-5: until the customer confirms the goods arrived, claims stay open to the release.
          claimBy: claimDeadline(row)!.toISOString(),
        });
        await deps.onDelivered?.(tx, row);
        await within?.(tx, row);
        return row;
      });
      // A delivery that happened is recorded even when Payments cannot schedule its release yet.
      await scheduleRelease(delivered, false);
      return delivered;
    },

    /**
     * R1-52 SVC-5: the customer confirms the goods arrived. Their claim window (kept from the
     * delivery) runs from now, never past the release; the seller's own delivery note starts no
     * clock. Once only.
     */
    async acknowledge(order: MaterialsOrder, actor: Actor) {
      if (order.acknowledgedAt) return order;
      if (order.status !== 'delivered') throw wrongState(order, 'confirmed as received');
      return db.transaction(async (tx) => {
        const current = await lock(tx, order.id);
        if (current.acknowledgedAt) return current;
        if (current.status !== 'delivered') throw wrongState(current, 'confirmed as received');
        const acknowledgedAt = clock.now();
        return patch(
          tx,
          current,
          actor,
          'commerce.materials_order.acknowledged',
          { acknowledgedAt },
          { claimBy: claimDeadline({ ...current, acknowledgedAt })!.toISOString() },
        );
      });
    },

    /**
     * Q6: a damage claim until the window closes (48 hours after the customer confirms delivery,
     * or the release; SVC-5); the hold is disputed before it is recorded (C5).
     */
    async claim(
      order: MaterialsOrder,
      input: { description: string; photoIds: string[]; lines: ClaimLine[] },
      actor: Actor,
    ) {
      if (order.status === 'claimed') return order;
      if (order.status !== 'delivered' || !order.deliveredAt) throw wrongState(order, 'claimed');
      // partial-payments.md D10 (TD-16): a claim's refund comes from the whole price, once paid.
      await assertBalancePaid(db, order);
      if ((await claimOf(order.id)) !== undefined) {
        throw refused('ORDER_CLAIMED', 409, 'This order already had its claim.');
      }
      // M7: a marketplace order has one return or one claim.
      if (order.kind === 'marketplace') {
        const [returned] = await db
          .select({ id: commerceReturns.id })
          .from(commerceReturns)
          .where(and(eq(commerceReturns.orderId, order.id), eq(commerceReturns.kind, 'return')));
        if (returned) {
          throw refused('ORDER_RETURNED', 409, 'This order already had a return; contact support.');
        }
      }
      if (clock.now().getTime() > claimDeadline(order)!.getTime()) {
        throw refused(
          'CLAIM_WINDOW_CLOSED',
          409,
          `Claims are made within ${order.claimWindowHours ?? CLAIM_WINDOW_MS / 3_600_000} hours of confirming delivery, before the seller is paid; contact support.`,
        );
      }
      refundLines(order.lines, input.lines, order.interstate); // validates lines and quantities
      const photos = [...new Set(input.photoIds)];
      const owned = await ports.sitePhotos(order.customerId, photos);
      if (owned.size !== photos.length || photos.length > deps.settings.at(PROOF_PHOTOS)) {
        throw refused('CLAIM_PHOTOS_INVALID', 422, 'Add your own photos of the damage.');
      }
      try {
        await payments.dispute(order.holdId, claimDispute(order));
      } catch (error) {
        if (isCode(error, 'HOLD_INVALID_TRANSITION')) {
          throw refused('ORDER_RELEASED', 409, 'This order was already paid out; contact support.');
        }
        throw error;
      }
      return db.transaction(async (tx) => {
        const current = await lock(tx, order.id);
        if (current.status !== 'delivered') throw wrongState(current, 'claimed');
        const now = clock.now();
        await tx.insert(materialsOrderClaims).values({
          id: newId('moc'),
          orderId: order.id,
          customerId: order.customerId,
          description: input.description,
          photoIds: photos,
          lines: input.lines,
          status: 'open',
          createdAt: now,
          updatedAt: now,
        });
        const row = await move(tx, current, 'claimed', actor);
        await events.claimRaised(tx, row);
        return row;
      });
    },

    /** Q6, SVC-8: Ops' decisions; a rejection takes a second Ops member (claim-decisions.ts). */
    resolveClaim: decisions.resolve,
    approveClaimReject: decisions.approveReject,
    declineClaimReject: decisions.declineReject,

    /**
     * Behind Payments' auto-release: a delivered order past its time that Payments parked (the
     * payout account lapsed, the 194-O threshold crossed since) is priced afresh and released.
     * Each is tried once in 15 minutes, released or not: one Payments released whose event is
     * late waits like one it refused. Those never tried come first, then the least recently
     * tried, so orders that cannot be released for weeks (a freeze, a lapsed account) take their
     * turn rather than every batch.
     */
    async releaseOverdue(): Promise<number> {
      const now = clock.now();
      const due = await db
        .select()
        .from(materialsOrders)
        .where(
          and(
            eq(materialsOrders.status, 'delivered'),
            isNotNull(materialsOrders.releaseAt),
            lte(materialsOrders.releaseAt, new Date(now.getTime() - OVERDUE_GRACE_MS)),
            or(
              isNull(materialsOrders.releaseTriedAt),
              lte(materialsOrders.releaseTriedAt, new Date(now.getTime() - RETRY_AFTER_MS)),
            ),
          ),
        )
        .orderBy(
          sql`${materialsOrders.releaseTriedAt} asc nulls first`,
          asc(materialsOrders.releaseAt),
        )
        .limit(SWEEP_BATCH);
      if (due.length === 0) return 0;
      await db
        .update(materialsOrders)
        .set({ releaseTriedAt: now })
        .where(
          inArray(
            materialsOrders.id,
            due.map((o) => o.id),
          ),
        );
      let released = 0;
      for (const order of due) {
        try {
          await release(order);
          released += 1;
        } catch {
          // Still not releasable: tried again in 15 minutes, after the orders not tried yet.
        }
      }
      return released;
    },

    /**
     * C7: refunded claims get the seller's credit note and, while money remains, a new release.
     * One that fails is tried again 15 minutes on, after the claims not tried yet.
     */
    async settleClaims(): Promise<number> {
      const refunded = await db
        .select()
        .from(materialsOrderClaims)
        .where(
          and(
            eq(materialsOrderClaims.status, 'refunded'),
            or(
              isNull(materialsOrderClaims.settleTriedAt),
              lte(
                materialsOrderClaims.settleTriedAt,
                new Date(clock.now().getTime() - RETRY_AFTER_MS),
              ),
            ),
          ),
        )
        .orderBy(
          sql`${materialsOrderClaims.settleTriedAt} asc nulls first`,
          asc(materialsOrderClaims.updatedAt),
        )
        .limit(SWEEP_BATCH);
      let settled = 0;
      for (const claim of refunded) {
        try {
          await settle(claim);
          settled += 1;
        } catch {
          // Payments down: tried again with the same keys, after the claims not tried yet.
          await db
            .update(materialsOrderClaims)
            .set({ settleTriedAt: clock.now() })
            .where(eq(materialsOrderClaims.id, claim.id));
        }
      }
      return settled;
    },

    applyPaymentEvent,
  };
}

export type Work = ReturnType<typeof createWork>;
