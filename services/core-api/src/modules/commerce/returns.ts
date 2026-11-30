// Returns and replacements of marketplace orders (docs/design/marketplace-orders.md §3, M7, M8,
// Q8–Q10, Q14): asked for until the release with the customer's photos, the seller's hold disputed
// first; the goods collected from the site through Logistics (or by a seller who delivers its own);
// once they are back with the seller, a refund to source that clears the order's dispute in
// Payments' own transaction, or a replacement from the same offer. A refunded return gets the
// seller's credit note (C7) and the rest of the hold is released at its time; a replaced one is
// released 7 days after the replacement arrives. Money moves only after the commits that decide it.
import {
  SellerOrderRefundStartedV1,
  SellerOrderReturnRequestedV1,
  type KnownEvent,
} from '@platform/contracts';
import { AppError, istDate, newId, type Clock } from '@platform/kernel';
import type { Db, Tx } from '@platform/outbox';
import {
  and,
  asc,
  desc,
  eq,
  gt,
  inArray,
  isNull,
  lt,
  lte,
  ne,
  notInArray,
  or,
  sql,
} from 'drizzle-orm';
import { LOGISTICS_SYSTEM } from '../logistics';
import { paymentsKey } from '../payments-client';
import {
  ewayInvoice,
  refundExpectedBy,
  RETURN,
  returnDeadline,
  returnRefund,
  type ReturnOutcome,
  type ReturnReason,
  type ReturnStatus,
} from './checkout-rules';
import type { OrderExceptionKind } from './fulfilment-rules';
import type { OrderExceptions } from './order-exceptions';
import type { LineReceived } from './receiving-rules';
import {
  assertReturnable,
  CLOSED_REST_CREDIT,
  closedCredited,
  refundedBefore,
  respondByOf,
  returnableLines,
  returnRefundAfter,
  shortageCredited,
  type ReturnAuthorisedAs,
} from './return-rules';
import {
  CREDIT_CLEARS_SHORTAGE,
  CREDIT_CLOSED_REST,
  CREDIT_SUPPLIER_AUTHORISES,
  INSPECTION_HOURS,
  REFUND_ATTEMPTS,
  REFUND_RETRY_MINUTES,
  RELEASE_AGREEMENT_UNITS,
  RESPONSE_HOURS,
  RETURNS_PER_ORDER,
  SILENCE_AUTHORISES,
  SUPPLIER_AUTHORISES,
} from './returns-settings';
import type { SettingsReader } from '../settings';
import type { Checkouts } from './checkouts';
import type { Locations } from './locations';
import type { MarketplaceLogistics } from './logistics-port';
import type { Orders } from './orders';
import type { CheckoutPayments, CommercePorts, OrderInvoices, OrderPayments } from './ports';
import { contributionOf, needsEwayBill, type ClaimLine } from './rules';
import { PROOF_PHOTOS, REFUND_DAYS, RELEASE_DAYS, SAMPLE_REFUND_DAYS } from './settings';
import { pickupAddress, siteAddress } from './seller-orders';
import {
  commercePriceItems,
  materialsOrderClaims,
  materialsOrders,
  onSale,
  type MaterialsOrder,
} from './schema';
import { commerceCheckouts, commerceReturns, type Return } from './schema-marketplace';
import { commerceOrderPartReleases } from './schema-payments';
import { issuedDebits } from './debit-note-gate';
import { commerceOrderDispatches } from './schema-receiving';
import type { Stock } from './stock';
import { orderNotFound, wrongState, type Actor } from './store';
import type { PhotoOwner, Work } from './work';

/** Aftersales' hooks (warranties.md W1, W5), each in the caller's transaction. */
export interface WarrantyHooks {
  delivered(tx: Tx, order: MaterialsOrder): Promise<void>;
  /** A return's refund started: these lines came back (a line returned in full voids it). */
  returned(tx: Tx, order: MaterialsOrder, lines: readonly ClaimLine[]): Promise<void>;
  /** A warranty return's replacement arrived: its service request is resolved (W6). */
  replaced?(tx: Tx, serviceRequestId: string): Promise<void>;
}

/** A seller's warranty return of an accepted claim (warranties.md W6). */
export interface WarrantyReturnRequest {
  serviceRequestId: string;
  lineNo: number;
  quantity: number;
  /** The customer's own photos filed with the claim. */
  photoIds: string[];
  description: string;
}

export interface ReturnRequest {
  reason: ReturnReason;
  description: string;
  photoIds: string[];
  lines: ClaimLine[];
  outcome: ReturnOutcome;
}

/**
 * A refund or a replacement not asked for this long after the goods arrived is asked again; a
 * return the sweep failed on waits this long too.
 */
const RETRY_AFTER_MS = 15 * 60_000;
const SWEEP_BATCH = 50;

/** A new return's TD-11 columns before anything happened to them (returns.md §3). */
const UNAUTHORISED = {
  authorisedAt: null,
  authorisedAs: null,
  authorisedBy: null,
  respondBy: null,
  supplierResponse: null,
  supplierRespondedBy: null,
  supplierRespondedAt: null,
  supplierNote: null,
  opsDecision: null,
  decidedBy: null,
  decidedAt: null,
  decisionNote: null,
  inspectBy: null,
  inspection: null,
  inspectedBy: null,
  inspectedAt: null,
  inspectionNote: null,
  objection: false,
  objectionDecidedAt: null,
  restocked: false,
  refundAttempt: 0,
  refundFailedAt: null,
  refundFailureCode: null,
  refundId: null,
} satisfies Partial<Return>;

/** R3: authorised at `at` as `as` (by a person's id, or the system's when null). */
const authorisedBy = (as: ReturnAuthorisedAs, by: string | null, at: Date) => ({
  ...UNAUTHORISED,
  authorisedAt: at,
  authorisedAs: as,
  authorisedBy: by,
});

/** R3: a TD-11 return still waiting for the supplier's (or Ops') authorisation. */
const awaitsAuthorisation = (row: Return) =>
  row.kind !== 'warranty' && row.authorisedAt === null && row.respondBy !== null;

/** R7: a return refund Payments refused because the supplier was already paid out. */
export const PAID_OUT = 'PAID_OUT';

/**
 * TD-12 review: whether a refund event (or a handed-back failure) is of the return's current
 * attempt. Its refund's id is kept since migration 0186; a return asked before it, or an event
 * without an id, is matched by its amount alone, as before.
 */
const isCurrentAttempt = (row: Pick<Return, 'refundId'>, refundId: string | undefined) =>
  !row.refundId || !refundId || row.refundId === refundId;

const refused = (code: string, status: number, message: string) =>
  new AppError(code, status, message);
const isCode = (error: unknown, ...codes: string[]) =>
  error instanceof AppError && codes.includes(error.code);
const changed = () =>
  refused('RETURN_CHANGED', 409, 'The order’s returns changed meanwhile; look again and retry.');
const returnOpen = () =>
  refused('RETURN_OPEN', 409, 'A return or credit of this order is under way; finish it first.');

export function createReturns(deps: {
  db: Db;
  clock: Clock;
  ports: CommercePorts;
  payments: OrderPayments;
  checkoutPayments: CheckoutPayments;
  invoices: OrderInvoices;
  orders: Orders;
  work: Work;
  stock: Stock;
  locations: Locations;
  checkouts: Checkouts;
  logistics?: MarketplaceLogistics | undefined;
  /** The e-way bill threshold (configuration.md §5). */
  settings: SettingsReader;
  warranties?: WarrantyHooks | undefined;
  /**
   * goods-receiving.md R10 (TD-10, M3): before a return's refund, receiving's own dispute gives
   * way to the return's, which holds the money meanwhile; Payments refuses a refund while
   * another dispute is open.
   */
  beforeOwnRefund?: ((orderId: string) => Promise<unknown>) | undefined;
  /** TD-11 (returns.md R1, R2): what each line received, so a return stays within it. */
  receiving?:
    | {
        lineTotals(
          orderIds: readonly string[],
          exec?: Db | Tx,
        ): Promise<Map<string, LineReceived[]>>;
      }
    | undefined;
  /** TD-11 (R3, R7): Ops' exception workspace, for returns refused or unanswered, and refunds. */
  exceptions?: Pick<OrderExceptions, 'open' | 'clearOpen'> | undefined;
  /**
   * TD-11 (R8): in the settling transaction, a call-off's units no longer used (closed unsent,
   * refunded by returns and credits) given back to its agreement, by absolute count, once.
   */
  onUnitsBack?:
    ((tx: Tx, order: MaterialsOrder, units: readonly ClaimLine[]) => Promise<void>) | undefined;
  /**
   * TD-12 (payment-visibility.md Y8): in the transaction that marks a return's refund paid out,
   * what the supplier owes back is recorded once.
   */
  onPaidOut?: ((tx: Tx, order: MaterialsOrder, row: Return) => Promise<void>) | undefined;
  /**
   * site-inventory.md S4 (TD-26): a business's site stock. Checked before the money is disputed
   * (review 4); a customer's return asked, withdrawn or replaced, in its transaction (under the
   * order's lock), gives up or takes back exactly its own units, once (review 1); refused when the
   * site's store no longer has them.
   */
  siteStock?:
    | {
        checkReturn(order: MaterialsOrder, lines: readonly ClaimLine[]): Promise<void>;
        returnAsked(
          tx: Tx,
          order: MaterialsOrder,
          returnId: string,
          actor: Actor | null,
        ): Promise<void>;
        returnEnded(
          tx: Tx,
          order: MaterialsOrder,
          returnId: string,
          actor: Actor | null,
        ): Promise<void>;
        returnReplaced(
          tx: Tx,
          order: MaterialsOrder,
          returnId: string,
          actor: Actor | null,
        ): Promise<void>;
      }
    | undefined;
}) {
  const { db, clock, ports, payments, invoices, orders, work, stock, locations, checkouts } = deps;
  const { lock, move, publish, audit, claimOf } = orders.store;
  const sellerScope = (order: Pick<MaterialsOrder, 'sellerOrgId'>) => `party:${order.sellerOrgId}`;
  const NOT_HOLDING: ReturnStatus[] = ['settled', 'withdrawn'];

  function carrier(): MarketplaceLogistics {
    if (!deps.logistics?.provider) {
      throw refused('LOGISTICS_UNAVAILABLE', 503, 'Delivery is unavailable; try again shortly.');
    }
    return deps.logistics;
  }

  const sellerBase = (row: MaterialsOrder) => ({
    orderId: row.id,
    checkoutId: row.checkoutId!,
    customerId: row.customerId,
    sellerOrgId: row.sellerOrgId,
  });

  /**
   * The order's customer return or credit (TD-11, R1: several, one open at a time): the open one,
   * else the latest.
   */
  async function returnOf(orderId: string, exec: Db | Tx = db): Promise<Return | undefined> {
    const [row] = await exec
      .select()
      .from(commerceReturns)
      .where(
        and(
          eq(commerceReturns.orderId, orderId),
          inArray(commerceReturns.kind, ['return', 'shortfall']),
        ),
      )
      .orderBy(
        sql`case when ${commerceReturns.status} in ('settled', 'withdrawn') then 1 else 0 end`,
        desc(commerceReturns.createdAt),
        desc(commerceReturns.id),
      )
      .limit(1);
    return row;
  }

  /** Every return of the order, oldest first (R1). */
  const historyOf = (orderId: string, exec: Db | Tx = db) =>
    exec
      .select()
      .from(commerceReturns)
      .where(eq(commerceReturns.orderId, orderId))
      .orderBy(asc(commerceReturns.createdAt), asc(commerceReturns.id));

  /** The claim's lines that count against a return: one decided for a refund (C6). */
  async function claimedLines(orderId: string, exec: Db | Tx = db): Promise<ClaimLine[]> {
    const [claim] = await exec
      .select()
      .from(materialsOrderClaims)
      .where(eq(materialsOrderClaims.orderId, orderId));
    if (!claim || claim.status === 'rejected') return [];
    return (claim.refundLines ?? claim.lines).map((l) => ({
      lineNo: l.lineNo,
      quantity: l.quantity,
    }));
  }

  /** R1, R2: what of each line may still come back or be credited, and what was refunded. */
  async function standing(order: MaterialsOrder, exec: Db | Tx = db) {
    const history = await historyOf(order.id, exec);
    const claimed = await claimedLines(order.id, exec);
    const totals = deps.receiving
      ? (await deps.receiving.lineTotals([order.id], exec)).get(order.id)
      : undefined;
    return {
      history,
      claimed,
      totals,
      lines: returnableLines(order.lines, totals, history, claimed),
      before: refundedBefore(history, claimed),
    };
  }

  /** R1: refuses a request beyond the order's returns and credits. */
  function assertRoom(order: MaterialsOrder, history: readonly Return[]) {
    const taken = history.filter((r) => r.kind !== 'warranty').length;
    if (taken >= deps.settings.at(RETURNS_PER_ORDER, clock.now(), sellerScope(order))) {
      throw refused(
        'RETURN_LIMIT',
        409,
        'This order had as many returns and credits as it may; contact support.',
      );
    }
  }

  /**
   * R3, R7: Ops' exception on the order, opened once (TD-09's workspace), in the caller's tx.
   * Always `reported`, the system's too (review H1): Ops' derived board never lists these kinds,
   * so the exceptions' sweep would clear a derived one at its next pass. Each closes with its
   * return: `return_response` once the return is authorised, withdrawn or its objection
   * decided; `refund_failed` once the refund is made (Ops close one paid out).
   */
  async function openException(
    tx: Tx,
    order: MaterialsOrder,
    kind: OrderExceptionKind,
    note: string,
    actor: Actor | null,
  ) {
    await deps.exceptions?.open(tx, {
      order,
      kind,
      source: 'reported',
      since: clock.now(),
      note,
      actor,
    });
  }

  /** The order's warranty return still under way (W6: one at a time). */
  async function warrantyReturnOf(orderId: string, exec: Db | Tx = db) {
    const [row] = await exec
      .select()
      .from(commerceReturns)
      .where(
        and(
          eq(commerceReturns.orderId, orderId),
          eq(commerceReturns.kind, 'warranty'),
          notInArray(commerceReturns.status, ['settled', 'withdrawn']),
        ),
      );
    return row;
  }

  /** The return a seller's own step acts on: the customer's while open, else a warranty one. */
  async function openReturnOf(orderId: string): Promise<Return | undefined> {
    const own = await returnOf(orderId);
    if (own && !['settled', 'withdrawn'].includes(own.status)) return own;
    return (await warrantyReturnOf(orderId)) ?? own;
  }

  async function lockReturn(tx: Tx, id: string): Promise<Return> {
    const [row] = await tx
      .select()
      .from(commerceReturns)
      .where(eq(commerceReturns.id, id))
      .for('update');
    if (!row) throw new AppError('NOT_FOUND', 404, 'No such return.');
    return row;
  }

  /** One step along §3's return machine, audited as `commerce.return.<state>`. */
  async function moveReturn(
    tx: Tx,
    row: Return,
    to: ReturnStatus,
    actor: Actor | null,
    set: Partial<Return> = {},
  ): Promise<Return> {
    RETURN.assert(row.status, to);
    const [updated] = await tx
      .update(commerceReturns)
      .set({ ...set, status: to, version: row.version + 1, updatedAt: clock.now() })
      .where(eq(commerceReturns.id, row.id))
      .returning();
    await audit(
      tx,
      actor,
      `commerce.return.${to}`,
      { type: 'return', id: row.id },
      { from: row.status },
    );
    return updated!;
  }

  /** The returned lines as an e-way bill quotes them, from the original invoice (Q14). */
  async function returnInvoice(order: MaterialsOrder, row: Return) {
    // The goods leave the site for the seller: the site's state is the consignment's origin.
    const value = row.refundLines.reduce((acc, l) => acc + BigInt(l.totalPaise), 0n);
    if (
      !needsEwayBill(deps.settings, value, clock.now(), order.siteStateCode, order.sellerStateCode)
    )
      return undefined;
    const seller = await ports.seller(order.sellerOrgId);
    if (!seller || !order.invoiceNumber) return undefined;
    const lines = row.refundLines.map((r) => {
      const line = order.lines.find((l) => l.lineNo === r.lineNo)!;
      return { ...line, quantity: r.quantity, taxablePaise: r.taxablePaise, gstPaise: r.gstPaise };
    });
    return ewayInvoice({
      number: order.invoiceNumber,
      date: istDate(clock.now()),
      supplierGstin: seller.gstin,
      interstate: order.interstate,
      lines,
    });
  }

  /** The returned lines' items, for a shipment. */
  const itemsOf = (order: MaterialsOrder, lines: readonly ClaimLine[]) =>
    lines.map((l) => ({
      variantId: order.lines.find((o) => o.lineNo === l.lineNo)!.variantId,
      quantity: l.quantity,
    }));

  /** Q8, Q14: the pickup from the site back to the seller's location, booked now. */
  async function bookPickup(
    order: MaterialsOrder,
    row: Return,
    actor: Actor | typeof LOGISTICS_SYSTEM,
  ) {
    const logistics = carrier();
    const goods = row.refundLines.reduce((acc, l) => acc + BigInt(l.totalPaise), 0n);
    const shipment = await logistics.shipments.create(
      {
        referenceKind: 'seller_order_return',
        referenceId: row.id,
        sellerOrgId: order.sellerOrgId,
        pickup: await siteAddress(ports, checkouts, order),
        delivery: { ...(await pickupAddress(locations, order)), floor: null, note: null },
        items: itemsOf(order, row.lines),
        declaredValuePaise: goods,
        leadDays: 0,
      },
      actor,
    );
    const invoice = await returnInvoice(order, row);
    return logistics.shipments.book(shipment.id, invoice ? { invoice } : {}, actor);
  }

  /** Q9: the replacement's stock sold from the same offers; false when it has run out. */
  async function sellReplacement(order: MaterialsOrder, row: Return): Promise<boolean> {
    const taken: string[] = [];
    try {
      for (const claimed of row.lines) {
        const line = order.lines.find((l) => l.lineNo === claimed.lineNo)!;
        const ref = `${row.id}:${line.lineNo}`;
        await stock.reserve(
          { offerId: line.priceItemId, quantity: claimed.quantity, ref },
          { type: 'user', id: order.customerId },
        );
        taken.push(ref);
      }
    } catch (error) {
      if (!isCode(error, 'OUT_OF_STOCK', 'OFFER_WITHDRAWN', 'QUANTITY_INVALID')) throw error;
      for (const ref of taken) await stock.release(ref, null);
      return false;
    }
    for (const ref of taken) await stock.sell(ref, null);
    return true;
  }

  /**
   * The goods are back with the seller: refund to source (Payments clears the order's dispute in
   * the refund's own transaction), or a replacement from the same offer, or a refund when its
   * stock has gone. Safe to repeat: the keys and the states make each step once.
   */
  async function proceed(row: Return): Promise<Return> {
    const order = await orders.get(row.orderId);
    let current = row;
    if (current.outcome === 'replace' && !current.replacementShipmentId) {
      if (!(await sellReplacement(order, current))) {
        // Q4: a warranty return is never a refund; it waits for stock, the seller's own
        // replacement (`.../return/replaced`), or Ops closing its request.
        if (current.kind === 'warranty') {
          throw refused('REPLACEMENT_UNAVAILABLE', 409, 'No stock to replace these yet.');
        }
        current = await db.transaction(async (tx) => {
          const locked = await lockReturn(tx, row.id);
          const [updated] = await tx
            .update(commerceReturns)
            .set({ outcome: 'refund', version: locked.version + 1, updatedAt: clock.now() })
            .where(eq(commerceReturns.id, row.id))
            .returning();
          await audit(
            tx,
            null,
            'commerce.return.replacement_unavailable',
            { type: 'return', id: row.id },
            {},
          );
          return updated!;
        });
      }
    }
    if (current.outcome === 'refund') {
      // R6: the supplier objected to what came back: the refund waits for Ops' decision of the
      // objection itself (review H2: not Ops' authorisation of the pickup).
      if (current.objection && current.objectionDecidedAt === null) {
        throw refused('RETURN_OBJECTED', 409, 'The supplier objected; Ops decide first.');
      }
      await deps.beforeOwnRefund?.(order.id);
      const asked = await deps.checkoutPayments.refundOwnDispute(
        order.holdId,
        current.refundPaise,
        current.kind === 'shortfall' ? 'Goods not delivered' : 'Returned goods',
        // R7: a failed refund is asked again under a new key, never replayed as failed.
        paymentsKey(
          current.id,
          current.refundAttempt === 0 ? 'refund' : `refund-${current.refundAttempt}`,
        ),
        order.id,
        contributionOf(current.refundLines),
      );
      return db.transaction(async (tx) => {
        const locked = await lockReturn(tx, current.id);
        if (locked.status !== 'received') return locked;
        const now = clock.now();
        // TD-12 review: the attempt's own refund, so only its failure or success moves it.
        const moved = await moveReturn(tx, locked, 'refunding', null, {
          refundRequestedAt: now,
          refundId: asked.refundId,
        });
        await publish(tx, SellerOrderRefundStartedV1, {
          ...sellerBase(order),
          amountPaise: String(locked.refundPaise),
          expectedBy: refundExpectedBy(now, deps.settings.at(REFUND_DAYS)),
          cause: 'returned',
        });
        // Once, at the first ask: a refund asked again (R7) does not come back twice.
        if (locked.refundAttempt === 0) await deps.warranties?.returned(tx, order, locked.lines);
        return moved;
      });
    }
    // A replacement: the seller's own delivery needs no shipment; the platform books one.
    const shipment =
      order.deliveryMode === 'platform'
        ? await (async () => {
            const logistics = carrier();
            const created = await logistics.shipments.create(
              {
                referenceKind: 'seller_order_replacement',
                referenceId: current.id,
                sellerOrgId: order.sellerOrgId,
                pickup: await pickupAddress(locations, order),
                delivery: await siteAddress(ports, checkouts, order),
                items: itemsOf(order, current.lines),
                declaredValuePaise: current.refundLines.reduce(
                  (acc, l) => acc + BigInt(l.totalPaise),
                  0n,
                ),
              },
              LOGISTICS_SYSTEM,
            );
            const invoice = await returnInvoice(order, current);
            return logistics.shipments.book(
              created.id,
              invoice ? { invoice } : {},
              LOGISTICS_SYSTEM,
            );
          })()
        : null;
    const result = await db.transaction(async (tx) => {
      const locked = await lockReturn(tx, current.id);
      if (locked.status === 'received') {
        const row = await moveReturn(tx, locked, 'replacing', null, {
          replacementShipmentId: shipment?.id ?? null,
        });
        return { row, undo: false };
      }
      // A warranty return the seller replaced with its own unit (or Ops withdrew) meanwhile: the
      // stock this sold goes back, and its shipment is cancelled below (warranties.md Q4).
      const undo = locked.kind === 'warranty' && !current.replacementShipmentId;
      if (undo) {
        for (const line of current.lines) {
          await stock.restock(tx, `${current.id}:${line.lineNo}`, null);
        }
      }
      return { row: locked, undo };
    });
    if (result.undo && shipment) {
      await carrier()
        .shipments.cancel(shipment.id, 'Replaced by the seller', LOGISTICS_SYSTEM)
        .catch(() => undefined);
    }
    return result.row;
  }

  /** The business a seller order was bought for, or null for a person. */
  async function buyerOrgOf(order: MaterialsOrder, exec: Db | Tx = db) {
    if (!order.checkoutId) return null;
    const [row] = await exec
      .select({ buyerOrgId: commerceCheckouts.buyerOrgId })
      .from(commerceCheckouts)
      .where(eq(commerceCheckouts.id, order.checkoutId));
    return row?.buyerOrgId ?? null;
  }

  /**
   * R2, R8: in the settling transaction (the return's lock taken, once): a call-off's units no
   * longer used go back to its agreement (closed unsent, refunded by returns, credited beyond what
   * was closed; an absolute count, so a repeat gives nothing), and a credit that covers every unit
   * that never arrived closes the order's shortage.
   */
  async function afterSettled(tx: Tx, order: MaterialsOrder, row: Return) {
    const known = await standing(order, tx);
    const buyer = await buyerOrgOf(order, tx);
    const now = clock.now();
    if (
      deps.onUnitsBack &&
      deps.settings.at(RELEASE_AGREEMENT_UNITS, now, buyer ? `party:${buyer}` : undefined)
    ) {
      const settled = known.history.filter(
        (r) => r.outcome === 'refund' && r.status === 'settled' && r.kind !== 'warranty',
      );
      const of = (kind: string, lineNo: number) =>
        settled
          .filter((r) => r.kind === kind)
          .flatMap((r) => r.lines)
          .filter((l) => l.lineNo === lineNo)
          .reduce((acc, l) => acc + l.quantity, 0);
      const closedRest = settled.filter((r) => r.authorisedBy === CLOSED_REST_CREDIT);
      const units = order.lines.flatMap((line) => {
        const t = known.totals?.find((x) => x.lineNo === line.lineNo);
        const notShipped = t?.notShipped ?? 0;
        const credited = of('shortfall', line.lineNo);
        // Review L2: a credit counts beyond the closed rest by the closed units it credited.
        const ofClosed = closedCredited({
          notShipped,
          short: t?.short ?? 0,
          credited,
          closedRestCredited: closedRest
            .flatMap((r) => r.lines)
            .filter((l) => l.lineNo === line.lineNo)
            .reduce((acc, l) => acc + l.quantity, 0),
        });
        const gone = notShipped + of('return', line.lineNo) + (credited - ofClosed);
        const quantity = Math.min(line.quantity, gone);
        return quantity > 0 ? [{ lineNo: line.lineNo, quantity }] : [];
      });
      if (units.length > 0) await deps.onUnitsBack(tx, order, units);
    }
    if (
      row.kind === 'shortfall' &&
      deps.exceptions &&
      deps.settings.at(CREDIT_CLEARS_SHORTAGE, now) &&
      shortageCredited(known.lines, known.totals)
    ) {
      await deps.exceptions.clearOpen(tx, order.id, 'shortage');
    }
  }

  /**
   * R3: a return authorised (by the supplier, Ops or the deadline): its pickup booked (platform
   * delivery), or, for a credit, nothing to collect: received at once and its refund asked. A
   * second authorisation finds it authorised and changes nothing; a pickup booked for a return
   * authorised meanwhile is cancelled.
   */
  async function authorise(
    row: Return,
    as: ReturnAuthorisedAs,
    actor: Actor | null,
    set: Partial<Return> = {},
  ): Promise<Return> {
    const order = await orders.get(row.orderId);
    const pickup =
      row.kind === 'return' && order.deliveryMode === 'platform'
        ? await bookPickup(order, row, actor ?? LOGISTICS_SYSTEM)
        : null;
    const now = clock.now();
    const result = await db.transaction(async (tx) => {
      const locked = await lockReturn(tx, row.id);
      if (locked.status !== 'requested' || locked.authorisedAt) return { row: locked, used: false };
      // R3: Ops' exception on a refused or unanswered return ends once it is authorised.
      await deps.exceptions?.clearOpen(tx, locked.orderId, 'return_response');
      const fields = {
        ...set,
        authorisedAt: now,
        authorisedAs: as,
        authorisedBy: actor?.id ?? null,
        shipmentId: pickup?.id ?? null,
      };
      if (locked.kind === 'shortfall') {
        const moved = await moveReturn(tx, locked, 'received', actor, {
          ...fields,
          receivedAt: now,
        });
        return { row: moved, used: true };
      }
      const [updated] = await tx
        .update(commerceReturns)
        .set({ ...fields, version: locked.version + 1, updatedAt: now })
        .where(eq(commerceReturns.id, locked.id))
        .returning();
      await audit(
        tx,
        actor,
        'commerce.return.authorised',
        { type: 'return', id: row.id },
        {
          as,
        },
      );
      return { row: updated!, used: true };
    });
    if (!result.used && pickup) {
      await carrier()
        .shipments.cancel(pickup.id, 'Authorised meanwhile', LOGISTICS_SYSTEM)
        .catch(() => undefined);
    }
    if (result.used && result.row.status === 'received') {
      // A credit's refund is asked at once; Payments down, the sweep asks again.
      return proceed(result.row).catch(() => result.row);
    }
    return result.row;
  }

  /** M8, C7: a refunded return gets the seller's credit note; the rest is released at its time. */
  async function settleRefunded(row: Return): Promise<void> {
    const order = await orders.get(row.orderId);
    if (!order.invoiceId) throw new Error(`order ${order.id} was never invoiced`);
    const note = row.creditNoteId
      ? { id: row.creditNoteId }
      : await invoices.creditNote(
          order.invoiceId,
          {
            reason: row.kind === 'shortfall' ? 'Goods not delivered' : 'Goods returned',
            lines: row.refundLines.map((l) => ({
              lineNo: l.lineNo,
              quantity: String(l.quantity),
              taxablePaise: BigInt(l.taxablePaise),
              gstPaise: BigInt(l.gstPaise),
              // R3-16: the refunded share of each levy, credited with it.
              ...(l.levies?.length ? { levies: l.levies } : {}),
            })),
          },
          paymentsKey(row.id, 'credit'),
        );
    const releaseAt = new Date(Math.max(order.releaseAt!.getTime(), clock.now().getTime()));
    const delivered = await db.transaction(async (tx) => {
      const locked = await lockReturn(tx, row.id);
      if (locked.status !== 'refunded') return null;
      await moveReturn(tx, locked, 'settled', null, {
        creditNoteId: note.id,
        settledAt: clock.now(),
      });
      const current = await lock(tx, order.id);
      await afterSettled(tx, current, locked);
      // Money remains (a partial return): back to delivered, released at its time or now.
      return current.status === 'returning'
        ? move(tx, current, 'delivered', null, { releaseAt })
        : null;
    });
    // The refund cleared the dispute; the old schedule no longer matches, so Payments parked it.
    if (delivered) await work.scheduleRelease(delivered, false);
  }

  /** Q9: the replacement arrived: the dispute cleared, released 7 days after it (D14). */
  async function replaced(row: Return, actor: Actor | null): Promise<Return> {
    const now = clock.now();
    // W6: a warranty return settles alone; the order's hold and status never move. Its request
    // hears in the same transaction.
    if (row.kind === 'warranty') {
      return db.transaction(async (tx) => {
        const locked = await lockReturn(tx, row.id);
        if (locked.status !== 'replacing') return locked;
        const done = await moveReturn(tx, locked, 'replaced', actor, { replacedAt: now });
        const finished = await moveReturn(tx, done, 'settled', actor, { settledAt: now });
        await deps.warranties?.replaced?.(tx, locked.serviceRequestId!);
        return finished;
      });
    }
    const { settled, delivered } = await db.transaction(async (tx) => {
      const locked = await lockReturn(tx, row.id);
      if (locked.status !== 'replacing') return { settled: locked, delivered: null };
      const done = await moveReturn(tx, locked, 'replaced', actor, { replacedAt: now });
      const finished = await moveReturn(tx, done, 'settled', actor, { settledAt: now });
      const current = await lock(tx, locked.orderId);
      await deps.siteStock?.returnReplaced(tx, current, locked.id, actor);
      const back =
        current.status === 'returning'
          ? await move(tx, current, 'delivered', actor, {
              releaseAt: new Date(now.getTime() + deps.settings.at(RELEASE_DAYS, now) * 86_400_000),
            })
          : null;
      return { settled: finished, delivered: back };
    });
    if (delivered) await work.scheduleRelease(delivered, true);
    return settled;
  }

  /** The goods are back with the seller (the carrier's delivery, or the seller's word). */
  async function received(row: Return, actor: Actor | null): Promise<Return> {
    if (row.kind === 'shortfall') {
      throw refused('NOTHING_TO_COLLECT', 409, 'A shortfall credit has no goods to collect.');
    }
    if (row.status !== 'requested' && row.status !== 'picked_up') return row;
    const moved = await db.transaction(async (tx) => {
      const locked = await lockReturn(tx, row.id);
      if (locked.status !== 'requested' && locked.status !== 'picked_up') return locked;
      // R3: a return waiting for the supplier's authorisation has not been collected.
      if (awaitsAuthorisation(locked)) {
        throw refused('RETURN_NOT_AUTHORISED', 409, 'This return waits for its authorisation.');
      }
      const now = clock.now();
      // R6: the supplier may inspect what came back before the refund, within its hours.
      const order = await orders.store.get(locked.orderId, tx);
      const hours =
        locked.kind === 'return' ? deps.settings.at(INSPECTION_HOURS, now, sellerScope(order)) : 0;
      return moveReturn(tx, locked, 'received', actor, {
        receivedAt: now,
        inspectBy: hours > 0 ? new Date(now.getTime() + hours * 3_600_000) : null,
      });
    });
    if (moved.status !== 'received') return moved;
    if (moved.inspectBy && !moved.inspectedAt) return moved;
    try {
      return await proceed(moved);
    } catch (error) {
      // A warranty return without stock waits in `received` (Q4); the sweep tries again.
      if (moved.kind === 'warranty' && isCode(error, 'REPLACEMENT_UNAVAILABLE')) return moved;
      // partial-payments.md D10 (TD-16): the goods are back and recorded; their refund waits in
      // `received` for the order's balance, and the sweep asks it again.
      if (isCode(error, 'BALANCE_DUE')) return moved;
      throw error;
    }
  }

  /**
   * R7: the aggregator could not make a return's refund: Payments holds the money again, with no
   * dispute. The return goes back to `received` with the failure counted, so the sweep asks again
   * under a new key after `refund_retry_minutes`; the order's dispute is taken again at once (the
   * sweep again if Payments is down), so a release cannot pay the supplier meanwhile. After
   * `refund_attempts` failures Ops' exception opens and the sweep stops asking.
   */
  async function refundFailed(
    tx: Tx,
    data: { holdId: string; amountPaise: string; failureCode: string; refundId?: string },
  ): Promise<void> {
    const [order] = await tx
      .select()
      .from(materialsOrders)
      .where(and(eq(materialsOrders.holdId, data.holdId), eq(materialsOrders.kind, 'marketplace')));
    if (!order || order.status !== 'returning') return;
    const open = await returnOf(order.id, tx);
    if (!open || open.status !== 'refunding' || String(open.refundPaise) !== data.amountPaise)
      return;
    const locked = await lockReturn(tx, open.id);
    if (locked.status !== 'refunding') return;
    // TD-12 review: a failure of an earlier attempt (a late event, after the attempt it belongs
    // to was handed back and asked again) moves nothing: only the current attempt's refund counts.
    if (!isCurrentAttempt(locked, data.refundId)) {
      await audit(
        tx,
        null,
        'commerce.return.refund_failed_stale',
        { type: 'return', id: locked.id },
        {
          refundId: data.refundId ?? null,
        },
      );
      return;
    }
    const now = clock.now();
    const attempt = locked.refundAttempt + 1;
    await moveReturn(tx, locked, 'received', null, {
      refundAttempt: attempt,
      refundFailedAt: now,
      refundFailureCode: data.failureCode.slice(0, 100),
      triedAt: null,
    });
    await audit(
      tx,
      null,
      'commerce.return.refund_failed',
      { type: 'return', id: locked.id },
      {
        attempt,
        failureCode: data.failureCode.slice(0, 100),
      },
    );
    if (attempt >= deps.settings.at(REFUND_ATTEMPTS, now)) {
      await openException(
        tx,
        order,
        'refund_failed',
        `The refund of return ${locked.id} failed ${attempt} times (${data.failureCode.slice(0, 60)}).`,
        null,
      );
    }
    await payments.dispute(order.holdId, order.id).catch(() => undefined);
  }

  /**
   * R2: a credit of goods that never arrived (closed unsent, or short at receipt): no pickup and
   * no photos; the hold disputed first, then the credit recorded and the order `returning`.
   * Authorised at once when the system (the closed rest) or Ops ask it, or when the supplier need
   * not authorise; else it waits for the supplier's answer (R3). Then refunded and credited as a
   * return is. One open return or credit at a time (R1).
   */
  async function requestShortfall(
    order: MaterialsOrder,
    input: { lines: ClaimLine[]; description: string },
    by: { actor: Actor | null; as: 'customer' | 'ops' | 'system' },
  ): Promise<MaterialsOrder> {
    if (order.kind !== 'marketplace' || order.sample) throw orderNotFound();
    if (order.status === 'returning') throw returnOpen();
    if (order.status !== 'delivered' || !order.deliveredAt) {
      throw wrongState(order, 'credited a shortfall');
    }
    const claim = await claimOf(order.id);
    if (claim && claim.status !== 'settled' && claim.status !== 'rejected') {
      throw refused('ORDER_RETURNED', 409, 'This order already had its return or claim.');
    }
    if (by.as === 'customer' && clock.now().getTime() > returnDeadline(order)!.getTime()) {
      throw refused(
        'RETURN_WINDOW_CLOSED',
        409,
        'Shortfalls are credited before the seller is paid; contact support.',
      );
    }
    const known = await standing(order);
    assertRoom(order, known.history);
    assertReturnable('shortfall', input.lines, known.lines);
    // FG-12 (M4): at the price the buyer paid, with issued debit notes' shares.
    const refund = returnRefundAfter(
      order,
      input.lines,
      known.before,
      await issuedDebits(db, order.id),
    );
    const now = clock.now();
    // R2, review: a buyer's credit rests on the buyer's own receipt, so the supplier answers it
    // first unless its setting says otherwise (only `credit_supplier_authorises`; review L1:
    // `supplier_authorises` is for pickups); the closed rest (the supplier's own word) and Ops'
    // credits are authorised at once.
    const waits =
      by.as === 'customer' && deps.settings.at(CREDIT_SUPPLIER_AUTHORISES, now, sellerScope(order));
    try {
      await payments.dispute(order.holdId, order.id);
    } catch (error) {
      if (isCode(error, 'HOLD_INVALID_TRANSITION')) {
        throw refused('ORDER_RELEASED', 409, 'This order was already paid out; contact support.');
      }
      throw error;
    }
    const id = newId('ret');
    const row = await db.transaction(async (tx) => {
      const current = await lock(tx, order.id);
      if (current.status !== 'delivered') throw wrongState(current, 'credited a shortfall');
      const again = await standing(current, tx);
      assertRoom(current, again.history);
      assertReturnable('shortfall', input.lines, again.lines);
      if (JSON.stringify(again.before) !== JSON.stringify(known.before)) throw changed();
      const authorised = waits
        ? {
            ...UNAUTHORISED,
            respondBy: respondByOf(now, deps.settings.at(RESPONSE_HOURS, now, sellerScope(order))),
          }
        : authorisedBy(
            by.as === 'ops' ? 'ops' : 'policy',
            by.as === 'system' ? CLOSED_REST_CREDIT : (by.actor?.id ?? null),
            now,
          );
      const [inserted] = await tx
        .insert(commerceReturns)
        .values({
          id,
          orderId: order.id,
          kind: 'shortfall',
          serviceRequestId: null,
          customerId: order.customerId,
          reason: 'not_delivered',
          description: input.description.slice(0, 2000),
          photoIds: [],
          lines: input.lines,
          outcome: 'refund',
          status: waits ? 'requested' : 'received',
          refundLines: refund.lines,
          refundPaise: refund.refundPaise,
          shipmentId: null,
          replacementShipmentId: null,
          ...authorised,
          receivedAt: waits ? null : now,
          refundRequestedAt: null,
          refundedAt: null,
          replacedAt: null,
          creditNoteId: null,
          settledAt: null,
          withdrawnAt: null,
          triedAt: null,
          version: 1,
          createdAt: now,
          updatedAt: now,
        })
        .returning();
      await audit(
        tx,
        by.actor,
        'commerce.return.requested',
        { type: 'return', id },
        {
          orderId: order.id,
          kind: 'shortfall',
          by: by.as,
          refundPaise: String(refund.refundPaise),
        },
      );
      const moved = await move(tx, current, 'returning', by.actor);
      await publish(tx, SellerOrderReturnRequestedV1, {
        ...sellerBase(moved),
        returnId: id,
        outcome: 'refund',
      });
      return inserted!;
    });
    // Nothing to collect: the refund is asked at once; Payments down, the sweep asks again.
    if (row.status === 'received') await proceed(row).catch(() => undefined);
    return orders.get(order.id);
  }

  /** R7: a refund Payments refused because the supplier was already paid: Ops' exception. */
  async function paidOut(row: Return, error: unknown) {
    if (row.outcome !== 'refund' || !(error instanceof AppError) || error.status !== 409) return;
    const order = await orders.get(row.orderId);
    const released = await payments.releasedWith(order.holdId).catch(() => null);
    if (!released) return;
    await db.transaction(async (tx) => {
      const locked = await lockReturn(tx, row.id);
      if (locked.status !== 'received' || locked.refundFailureCode === PAID_OUT) return;
      await tx
        .update(commerceReturns)
        .set({
          refundFailureCode: PAID_OUT,
          refundFailedAt: clock.now(),
          version: locked.version + 1,
          updatedAt: clock.now(),
        })
        .where(eq(commerceReturns.id, locked.id));
      await audit(tx, null, 'commerce.return.paid_out', { type: 'return', id: locked.id }, {});
      await deps.onPaidOut?.(tx, order, locked);
      await openException(
        tx,
        order,
        'refund_failed',
        `Return ${locked.id} cannot be refunded from the order: its supplier was already paid.`,
        null,
      );
    });
  }

  /**
   * TD-11's turns of the sweep: returns the supplier did not answer in time (authorised, or Ops'
   * exception, by its setting; R3), failed refunds held again at Payments (R7), and credits of
   * units a supplier closed unsent once the order is delivered (R2).
   */
  async function sweepTd11(now: Date, attempts: number, retryDue: Date): Promise<number> {
    let done = 0;
    const due = new Date(now.getTime() - RETRY_AFTER_MS);
    const untried = or(isNull(commerceReturns.triedAt), lte(commerceReturns.triedAt, due));
    const unanswered = await db
      .select()
      .from(commerceReturns)
      .where(
        and(
          eq(commerceReturns.status, 'requested'),
          isNull(commerceReturns.authorisedAt),
          or(isNull(commerceReturns.opsDecision), eq(commerceReturns.opsDecision, 'authorise')),
          or(
            lte(commerceReturns.respondBy, now),
            eq(commerceReturns.opsDecision, 'authorise'),
            eq(commerceReturns.supplierResponse, 'accept'),
          ),
          untried,
        ),
      )
      .orderBy(sql`${commerceReturns.triedAt} asc nulls first`, asc(commerceReturns.respondBy))
      .limit(SWEEP_BATCH);
    for (const row of unanswered) {
      try {
        const order = await orders.get(row.orderId);
        // Ops or the supplier agreed, but the pickup could not be booked then: booked now.
        if (row.opsDecision === 'authorise' || row.supplierResponse === 'accept') {
          await authorise(row, row.opsDecision === 'authorise' ? 'ops' : 'supplier', null);
          done += 1;
          continue;
        }
        const silence =
          row.supplierResponse === null &&
          deps.settings.at(SILENCE_AUTHORISES, now, sellerScope(order));
        if (silence) {
          await authorise(row, 'silence', null);
          done += 1;
          continue;
        }
        await db.transaction(async (tx) => {
          await openException(
            tx,
            order,
            'return_response',
            row.supplierResponse === 'refuse'
              ? `The supplier refused return ${row.id}.`
              : `The supplier did not answer return ${row.id} in time.`,
            null,
          );
          await tx
            .update(commerceReturns)
            .set({ triedAt: now })
            .where(eq(commerceReturns.id, row.id));
        });
      } catch {
        await db
          .update(commerceReturns)
          .set({ triedAt: now })
          .where(eq(commerceReturns.id, row.id));
      }
    }
    // R7: until a failed refund is asked again (or Ops act), the order stays disputed.
    const waiting = await db
      .select()
      .from(commerceReturns)
      .where(
        and(
          eq(commerceReturns.status, 'received'),
          sql`${commerceReturns.refundFailedAt} is not null`,
          or(
            sql`${commerceReturns.refundAttempt} >= ${attempts}`,
            gt(commerceReturns.refundFailedAt, retryDue),
          ),
        ),
      )
      .orderBy(desc(commerceReturns.refundFailedAt))
      .limit(SWEEP_BATCH);
    for (const row of waiting) {
      if (row.refundFailureCode === PAID_OUT) continue;
      await disputeAgain(row).catch(() => undefined);
    }
    // R2: a delivered order whose supplier closed the rest, not yet credited by the system. One
    // looked at (credited, needing nothing, or failed) waits 15 minutes behind those not looked
    // at yet (review M1), so orders needing no credit never starve older ones.
    const closedRest = await db
      .select({ order: materialsOrders, closureId: commerceOrderDispatches.id })
      .from(materialsOrders)
      .innerJoin(
        commerceOrderDispatches,
        and(
          eq(commerceOrderDispatches.orderId, materialsOrders.id),
          eq(commerceOrderDispatches.kind, 'closure'),
        ),
      )
      .where(
        and(
          eq(materialsOrders.kind, 'marketplace'),
          eq(materialsOrders.status, 'delivered'),
          or(
            isNull(commerceOrderDispatches.creditCheckedAt),
            lte(commerceOrderDispatches.creditCheckedAt, due),
          ),
          sql`not exists (select 1 from ${commerceReturns} where ${commerceReturns.orderId} = ${materialsOrders.id} and ${commerceReturns.kind} = 'shortfall' and ${commerceReturns.authorisedBy} = ${CLOSED_REST_CREDIT} and ${commerceReturns.status} <> 'withdrawn')`,
        ),
      )
      .orderBy(
        sql`${commerceOrderDispatches.creditCheckedAt} asc nulls first`,
        asc(materialsOrders.deliveredAt),
      )
      .limit(SWEEP_BATCH);
    for (const { order, closureId } of closedRest) {
      try {
        if (await creditClosedRest(order, now)) done += 1;
      } catch {
        // Payments down, or a return opened meanwhile: looked at again 15 minutes on.
      }
      await db
        .update(commerceOrderDispatches)
        .set({ creditCheckedAt: now })
        .where(eq(commerceOrderDispatches.id, closureId));
    }
    return done;
  }

  /**
   * R2: the units a supplier closed unsent and nobody credited yet, credited by the system once
   * the order is delivered (the buyer's business's `credit_closed_rest`). A buyer's or Ops'
   * credit beside it took units short at receipt first (review L2). Answers whether it credited.
   */
  async function creditClosedRest(order: MaterialsOrder, now: Date): Promise<boolean> {
    const buyer = await buyerOrgOf(order);
    if (!deps.settings.at(CREDIT_CLOSED_REST, now, buyer ? `party:${buyer}` : undefined)) {
      return false;
    }
    const known = await standing(order);
    const credits = known.history.filter((r) => r.kind === 'shortfall' && r.status !== 'withdrawn');
    const lines = known.lines.flatMap((l) => {
      const t = known.totals?.find((x) => x.lineNo === l.lineNo);
      const notShipped = t?.notShipped ?? 0;
      const ofClosed = closedCredited({
        notShipped,
        short: t?.short ?? 0,
        credited: l.credited,
        closedRestCredited: credits
          .filter((r) => r.authorisedBy === CLOSED_REST_CREDIT)
          .flatMap((r) => r.lines)
          .filter((x) => x.lineNo === l.lineNo)
          .reduce((acc, x) => acc + x.quantity, 0),
      });
      const quantity = Math.min(Math.max(0, notShipped - ofClosed), l.creditable);
      return quantity > 0 ? [{ lineNo: l.lineNo, quantity }] : [];
    });
    if (lines.length === 0) return false;
    await requestShortfall(
      order,
      { lines, description: 'Units the supplier closed and did not send.' },
      { actor: null, as: 'system' },
    );
    return true;
  }

  /** R7: a return whose refund failed, held again at Payments (the sweep's, idempotent). */
  async function disputeAgain(row: Return) {
    const order = await orders.get(row.orderId);
    await payments.dispute(order.holdId, order.id);
  }

  const api = {
    returnOf,
    warrantyReturnOf,
    authorise,
    standing,
    historyOf,
    buyerOrgOf,
    openException,
    /** R3: the order's open exception of this kind closed by the system, in the caller's tx. */
    clearException: async (tx: Tx, orderId: string, kind: OrderExceptionKind) => {
      await deps.exceptions?.clearOpen(tx, orderId, kind);
    },
    lockReturn,
    moveReturn,
    proceed,
    received,
    assertRoom,
    requestShortfall,
    /**
     * TD-12 (payment-visibility.md Y7): a refund Payments failed while the return still waits as
     * `refunding` (a failure before migration 0184, or its event lost), handled exactly as its
     * event would have been (R7), in the caller's transaction. Guarded by the return's state and
     * amount: a second call, or the event arriving late, does nothing. True when it moved it.
     */
    async recoverFailedRefund(
      tx: Tx,
      data: { holdId: string; amountPaise: bigint; failureCode: string; refundId: string },
    ): Promise<boolean> {
      const [order] = await tx
        .select()
        .from(materialsOrders)
        .where(eq(materialsOrders.holdId, data.holdId));
      const before = order ? await returnOf(order.id, tx) : undefined;
      if (!before || before.status !== 'refunding') return false;
      await refundFailed(tx, {
        holdId: data.holdId,
        amountPaise: String(data.amountPaise),
        failureCode: data.failureCode,
        refundId: data.refundId,
      });
      const after = await returnOf(order!.id, tx);
      return after?.id === before.id && after.status === 'received';
    },

    /**
     * W6: a seller accepted a warranty claim on a delivered line: the goods collected from the
     * site (platform delivery) or by the seller, and a replacement from the same offer. It never
     * disputes, refunds or reschedules the order's hold and never moves the order. Asked again for
     * the same request, it answers the return already opened.
     */
    async requestWarranty(
      orderId: string,
      input: WarrantyReturnRequest,
      actor: Actor,
    ): Promise<Return> {
      const order = await orders.get(orderId);
      if (order.kind !== 'marketplace' || !order.deliveredAt) {
        throw refused(
          'WARRANTY_RETURN_UNAVAILABLE',
          409,
          'This order’s goods are replaced through Ops; ask them to arrange it.',
        );
      }
      const open = await warrantyReturnOf(order.id);
      if (open) {
        if (open.serviceRequestId === input.serviceRequestId) return open;
        throw refused('WARRANTY_RETURN_OPEN', 409, 'A replacement on this order is under way.');
      }
      const line = order.lines.find((l) => l.lineNo === input.lineNo && !l.sample);
      if (!line || input.quantity < 1 || input.quantity > line.quantity) {
        throw refused('QUANTITY_INVALID', 422, 'Replace at most the quantity delivered.');
      }
      if (input.photoIds.length === 0) {
        throw refused('RETURN_PHOTOS_INVALID', 422, 'The claim needs the customer’s photos.');
      }
      const lines = [{ lineNo: line.lineNo, quantity: input.quantity }];
      // The goods' value as the order priced them: the e-way bill's and the declared value.
      const value = returnRefund(order, lines);
      const now = clock.now();
      const draft: Return = {
        id: newId('ret'),
        orderId: order.id,
        kind: 'warranty',
        serviceRequestId: input.serviceRequestId,
        customerId: order.customerId,
        reason: 'defective',
        description: input.description.slice(0, 2000),
        photoIds: [...new Set(input.photoIds)],
        lines,
        outcome: 'replace',
        status: 'requested',
        refundLines: value.lines,
        refundPaise: value.goodsPaise,
        shipmentId: null,
        replacementShipmentId: null,
        ...UNAUTHORISED,
        receivedAt: null,
        refundRequestedAt: null,
        refundedAt: null,
        replacedAt: null,
        creditNoteId: null,
        settledAt: null,
        withdrawnAt: null,
        triedAt: null,
        version: 1,
        createdAt: now,
        updatedAt: now,
      };
      const pickup =
        order.deliveryMode === 'platform' ? await bookPickup(order, draft, actor) : null;
      try {
        return await db.transaction(async (tx) => {
          const [row] = await tx
            .insert(commerceReturns)
            .values({ ...draft, shipmentId: pickup?.id ?? null })
            .returning();
          await audit(
            tx,
            actor,
            'commerce.return.requested',
            { type: 'return', id: draft.id },
            { orderId: order.id, kind: 'warranty', serviceRequestId: input.serviceRequestId },
          );
          return row!;
        });
      } catch (error) {
        // Raced by the same request: answer the return it opened.
        const raced = await warrantyReturnOf(order.id);
        if (raced?.serviceRequestId === input.serviceRequestId) return raced;
        throw error;
      }
    },

    /**
     * Q8, M7: a return of delivered goods until the release, with the customer's own photos, the
     * lines and quantities, and a refund or a replacement. The hold is disputed first, then the
     * pickup booked (platform delivery), then the return recorded. One per order, none beside a
     * claim.
     */
    async request(order: MaterialsOrder, input: ReturnRequest, actor: Actor) {
      if (order.kind !== 'marketplace') throw orderNotFound();
      // D22, samples.md S3: a sample is never returnable; its fee comes back another way (S6).
      const sampled = new Set(order.lines.filter((l) => l.sample).map((l) => l.lineNo));
      if (order.sample || input.lines.some((l) => sampled.has(l.lineNo))) {
        throw refused(
          'SAMPLE_NOT_RETURNABLE',
          409,
          `Samples cannot be returned. Order the product within ${deps.settings.at(SAMPLE_REFUND_DAYS, order.deliveredAt ?? clock.now())} days and the fee comes back.`,
        );
      }
      // R1: one open return or credit at a time (review L3: refused, not answered unchanged).
      if (order.status === 'returning') throw returnOpen();
      if (order.status !== 'delivered' || !order.deliveredAt) throw wrongState(order, 'returned');
      if (input.reason === 'not_delivered') {
        throw refused(
          'RETURN_REASON_INVALID',
          422,
          'Goods that never arrived are credited, not returned: ask for a shortfall credit.',
        );
      }
      const claim = await claimOf(order.id);
      if (claim && claim.status !== 'settled' && claim.status !== 'rejected') {
        throw refused('ORDER_RETURNED', 409, 'This order already had its return or claim.');
      }
      if (clock.now().getTime() > returnDeadline(order)!.getTime()) {
        throw refused(
          'RETURN_WINDOW_CLOSED',
          409,
          `Returns are asked for within ${Math.round((returnDeadline(order)!.getTime() - order.deliveredAt.getTime()) / 86_400_000)} days of delivery; contact support.`,
        );
      }
      // TD-11 (R1): several returns, each within what is at the site and not yet taken back,
      // priced after what was refunded before (R4).
      const now0 = clock.now();
      const known = await standing(order);
      assertRoom(order, known.history);
      assertReturnable('return', input.lines, known.lines);
      // FG-12 (M4): at the price the buyer paid, with issued debit notes' shares.
      const refund = returnRefundAfter(
        order,
        input.lines,
        known.before,
        await issuedDebits(db, order.id),
      );
      // R3: the supplier authorises the pickup first where its setting says so.
      const waits = deps.settings.at(SUPPLIER_AUTHORISES, now0, sellerScope(order));
      const photos = [...new Set(input.photoIds)];
      const owned = await ports.sitePhotos(order.customerId, photos);
      if (
        photos.length === 0 ||
        photos.length > deps.settings.at(PROOF_PHOTOS) ||
        owned.size !== photos.length
      ) {
        throw refused('RETURN_PHOTOS_INVALID', 422, 'Add your own photos of the goods.');
      }
      if (input.outcome === 'replace') {
        const offers = new Map(
          (
            await db
              .select()
              .from(commercePriceItems)
              .where(
                inArray(
                  commercePriceItems.id,
                  order.lines.map((l) => l.priceItemId),
                ),
              )
          ).map((o) => [o.id, o]),
        );
        const short = input.lines.some((claimed) => {
          const line = order.lines.find((l) => l.lineNo === claimed.lineNo)!;
          const offer = offers.get(line.priceItemId);
          return (
            !offer ||
            !onSale(offer) ||
            (offer.stockTracked && offer.stockOnHand - offer.stockReserved < claimed.quantity)
          );
        });
        if (short) {
          throw refused(
            'REPLACEMENT_UNAVAILABLE',
            409,
            'The seller cannot replace these now; ask for a refund instead.',
          );
        }
      }
      // site-inventory.md S4, review 4: the site's store has what the return takes, before the
      // money is disputed or a pickup booked (checked again under the lock).
      await deps.siteStock?.checkReturn(order, input.lines);
      try {
        await payments.dispute(order.holdId, order.id);
      } catch (error) {
        if (isCode(error, 'HOLD_INVALID_TRANSITION')) {
          throw refused('ORDER_RELEASED', 409, 'This order was already paid out; contact support.');
        }
        throw error;
      }
      const now = clock.now();
      const draft: Return = {
        id: newId('ret'),
        orderId: order.id,
        kind: 'return',
        serviceRequestId: null,
        customerId: order.customerId,
        reason: input.reason,
        description: input.description,
        photoIds: photos,
        lines: input.lines,
        outcome: input.outcome,
        status: 'requested',
        refundLines: refund.lines,
        refundPaise: refund.refundPaise,
        shipmentId: null,
        replacementShipmentId: null,
        ...(waits
          ? {
              ...UNAUTHORISED,
              respondBy: respondByOf(
                now,
                deps.settings.at(RESPONSE_HOURS, now, sellerScope(order)),
              ),
            }
          : authorisedBy('policy', null, now)),
        receivedAt: null,
        refundRequestedAt: null,
        refundedAt: null,
        replacedAt: null,
        creditNoteId: null,
        settledAt: null,
        withdrawnAt: null,
        triedAt: null,
        version: 1,
        createdAt: now,
        updatedAt: now,
      };
      // Booked now unless the supplier authorises it first (then at its answer, R3).
      const pickup =
        order.deliveryMode === 'platform' && !waits ? await bookPickup(order, draft, actor) : null;
      // Refused under the lock: the pickup booked for it is cancelled (best effort; the order's
      // dispute is cleared by the release's own step, work.ts `release`).
      const cancelPickup = async (error: unknown): Promise<never> => {
        if (pickup) {
          await carrier()
            .shipments.cancel(pickup.id, 'Return not recorded', actor)
            .catch(() => undefined);
        }
        throw error;
      };
      return db
        .transaction(async (tx) => {
          const current = await lock(tx, order.id);
          if (current.status !== 'delivered') throw wrongState(current, 'returned');
          // Under the order's lock: what another request took meanwhile counts (R1).
          const again = await standing(current, tx);
          assertRoom(current, again.history);
          assertReturnable('return', input.lines, again.lines);
          if (JSON.stringify(again.before) !== JSON.stringify(known.before)) throw changed();
          await tx.insert(commerceReturns).values({ ...draft, shipmentId: pickup?.id ?? null });
          await deps.siteStock?.returnAsked(tx, current, draft.id, actor);
          await audit(
            tx,
            actor,
            'commerce.return.requested',
            { type: 'return', id: draft.id },
            {
              orderId: order.id,
              reason: input.reason,
              outcome: input.outcome,
              refundPaise: String(refund.refundPaise),
            },
          );
          const row = await move(tx, current, 'returning', actor);
          await publish(tx, SellerOrderReturnRequestedV1, {
            ...sellerBase(row),
            returnId: draft.id,
            outcome: input.outcome,
          });
          return row;
        })
        .catch(cancelPickup);
    },

    /**
     * Q4: the claim a warranty return answers was closed by Ops (or ended before its return
     * opened): a return whose replacement has not left is withdrawn, its pickup cancelled if it
     * has not happened. Goods already back stay with the seller; no money moves (W6). Answers
     * whether a return was withdrawn.
     */
    async withdrawWarranty(serviceRequestId: string, actor: Actor): Promise<boolean> {
      const [row] = await db
        .select()
        .from(commerceReturns)
        .where(
          and(
            eq(commerceReturns.serviceRequestId, serviceRequestId),
            inArray(commerceReturns.status, ['requested', 'picked_up', 'received']),
          ),
        );
      if (!row) return false;
      if (row.status === 'requested' && row.shipmentId) {
        await carrier()
          .shipments.cancel(row.shipmentId, 'Warranty claim closed', actor)
          .catch((error: unknown) => {
            // Collected already: the goods go back to the seller; the return still ends.
            if (!isCode(error, 'SHIPMENT_PICKED_UP')) throw error;
          });
      }
      return db.transaction(async (tx) => {
        const locked = await lockReturn(tx, row.id);
        if (!['requested', 'picked_up', 'received'].includes(locked.status)) return false;
        await moveReturn(tx, locked, 'withdrawn', actor, { withdrawnAt: clock.now() });
        return true;
      });
    },

    /** Before pickup, by the customer or Ops: the pickup cancelled, the dispute cleared. */
    async withdraw(
      order: MaterialsOrder,
      actor: Actor,
      /** Ops' rejection of a return refused or unanswered (R3): its decision, kept with it. */
      set: Partial<Return> = {},
    ): Promise<MaterialsOrder> {
      const row = await returnOf(order.id);
      if (!row) throw wrongState(order, 'withdrawn from a return');
      if (NOT_HOLDING.includes(row.status)) return order;
      if (row.status !== 'requested') {
        throw refused('RETURN_PICKED_UP', 409, 'The goods were collected; the return goes on.');
      }
      if (row.shipmentId) {
        try {
          await carrier().shipments.cancel(row.shipmentId, 'Return withdrawn', actor);
        } catch (error) {
          if (isCode(error, 'SHIPMENT_PICKED_UP')) {
            throw refused('RETURN_PICKED_UP', 409, 'The goods were collected; the return goes on.');
          }
          throw error;
        }
      }
      const back = await db.transaction(async (tx) => {
        const locked = await lockReturn(tx, row.id);
        if (locked.status !== 'requested') return null;
        // Review M3: Ops reject only a return still waiting for its authorisation, and a pickup
        // booked since it was read (the deadline's or the supplier's authorisation) is not left
        // booked: refused, so a second try cancels it.
        if (set.opsDecision && !awaitsAuthorisation(locked)) {
          throw refused('RETURN_DECIDED', 409, 'This return was decided meanwhile.');
        }
        if (locked.shipmentId !== row.shipmentId) throw changed();
        await moveReturn(tx, locked, 'withdrawn', actor, { ...set, withdrawnAt: clock.now() });
        const current = await lock(tx, order.id);
        await deps.siteStock?.returnEnded(tx, current, locked.id, actor);
        // R3: Ops' exception on this return ends with it, whoever withdrew it (review L4).
        await deps.exceptions?.clearOpen(tx, order.id, 'return_response');
        return move(tx, current, 'delivered', actor);
      });
      // The release goes ahead at its time, or at once if that has passed (the overdue sweep).
      if (back) await work.undispute(back);
      return orders.get(order.id);
    },

    /** A seller's own delivery: it collected the goods (or Ops say the carrier did, R1-48). */
    async markReceived(order: MaterialsOrder, actor: Actor) {
      const row = await openReturnOf(order.id);
      if (!row) throw wrongState(order, 'received back');
      await received(row, actor);
      return orders.get(order.id);
    },

    /** A seller's own delivery of the replacement, with its photos (C5). */
    async markReplaced(
      order: MaterialsOrder,
      input: { proofPhotoIds: string[]; receivedBy: string; owners: PhotoOwner[] },
      actor: Actor,
    ) {
      const row = await openReturnOf(order.id);
      // The seller hands it over itself: its own delivery, or at the counter (trade-extras.md E4);
      // or a warranty return waiting for stock, whatever the delivery (warranties.md Q4).
      const waiting = row?.kind === 'warranty' && row.status === 'received';
      if (!row || (!waiting && (row.status !== 'replacing' || order.deliveryMode === 'platform'))) {
        throw wrongState(order, 'replaced');
      }
      const ids = [...new Set(input.proofPhotoIds)];
      const owned = new Set<string>();
      for (const owner of input.owners) {
        for (const id of await ports.proofPhotos(owner, ids)) owned.add(id);
      }
      if (ids.length === 0 || owned.size !== ids.length) {
        throw refused(
          'PROOF_PHOTOS_INVALID',
          422,
          'Add your own uploaded photos of this delivery.',
        );
      }
      const current = await db.transaction(async (tx) => {
        const locked = await lockReturn(tx, row.id);
        await audit(
          tx,
          actor,
          'commerce.return.replacement_delivered',
          { type: 'return', id: row.id },
          { proofPhotoIds: ids },
        );
        // The seller's own unit, outside the platform's stock (Q4).
        return locked.kind === 'warranty' && locked.status === 'received'
          ? moveReturn(tx, locked, 'replacing', actor)
          : locked;
      });
      await replaced(current, actor);
      return orders.get(order.id);
    },

    /** Logistics' events of a return's pickup and of its replacement. */
    async applyShipmentEvent(event: KnownEvent): Promise<void> {
      if (
        event.type !== 'logistics.shipment.picked_up.v1' &&
        event.type !== 'logistics.shipment.delivered.v1' &&
        event.type !== 'logistics.shipment.returned.v1'
      ) {
        return;
      }
      const { referenceKind, referenceId, shipmentId } = event.data;
      if (referenceKind !== 'seller_order_return' && referenceKind !== 'seller_order_replacement') {
        return;
      }
      const [row] = await db
        .select()
        .from(commerceReturns)
        .where(eq(commerceReturns.id, referenceId));
      if (!row) return;
      if (referenceKind === 'seller_order_return' && row.shipmentId === shipmentId) {
        if (event.type === 'logistics.shipment.returned.v1') {
          // The pickup could not reach the seller: Ops' exception (R1-48); the hold stays frozen.
          await db.transaction((tx) =>
            audit(tx, null, 'commerce.return.pickup_failed', { type: 'return', id: row.id }, {}),
          );
          return;
        }
        if (event.type === 'logistics.shipment.picked_up.v1' && row.status === 'requested') {
          await db.transaction(async (tx) => {
            const locked = await lockReturn(tx, row.id);
            if (locked.status === 'requested') await moveReturn(tx, locked, 'picked_up', null);
          });
        }
        if (event.type === 'logistics.shipment.delivered.v1') await received(row, null);
        return;
      }
      if (
        referenceKind === 'seller_order_replacement' &&
        row.replacementShipmentId === shipmentId &&
        event.type === 'logistics.shipment.delivered.v1'
      ) {
        await replaced(row, null);
      }
    },

    /**
     * FG-12 (money-edges.md M2): Payments refunded the buyer from the platform's money for a return
     * whose supplier was already paid (its set-off recovers it from the supplier): the return is
     * being refunded by that refund, its own attempt, and moves on when it completes.
     */
    async setOffOpened(tx: Tx, returnId: string, refundId: string): Promise<boolean> {
      const [row] = await tx
        .select({ id: commerceReturns.id })
        .from(commerceReturns)
        .where(eq(commerceReturns.id, returnId));
      if (!row) return false;
      const locked = await lockReturn(tx, returnId);
      if (locked.status !== 'received' || locked.refundFailureCode !== PAID_OUT) return false;
      await moveReturn(tx, locked, 'refunding', null, {
        refundRequestedAt: clock.now(),
        refundId,
      });
      return true;
    },

    /** M8: Payments refunded the return's amount: refunded, and the order too if nothing is left. */
    async applyPaymentEvent(tx: Tx, event: KnownEvent): Promise<void> {
      if (event.type === 'payments.refund.failed.v1') return refundFailed(tx, event.data);
      // FG-12 (M2): the platform's refund for a return paid out to its supplier reached the buyer.
      if (event.type === 'payments.hold.platform_refunded.v1') {
        const [row] = await tx
          .select()
          .from(commerceReturns)
          .where(eq(commerceReturns.refundId, event.data.refundId));
        if (!row) return;
        const locked = await lockReturn(tx, row.id);
        if (
          locked.status !== 'refunding' ||
          String(locked.refundPaise) !== event.data.amountPaise
        ) {
          return;
        }
        await moveReturn(tx, locked, 'refunded', null, { refundedAt: clock.now() });
        await deps.exceptions?.clearOpen(tx, locked.orderId, 'refund_failed');
        return;
      }
      if (event.type !== 'payments.hold.refunded.v1') return;
      const data = event.data;
      if (data.purpose !== 'order' || !data.purposeRef.startsWith('mto_')) return;
      const order = await orders.store.get(data.purposeRef, tx).catch(() => undefined);
      if (!order || order.kind !== 'marketplace' || order.holdId !== data.holdId) return;
      if (order.status !== 'returning') return;
      // The return whose refund this is: the open one (R1), being refunded.
      const row = await returnOf(order.id, tx);
      if (!row || row.kind === 'warranty') return;
      const locked = await lockReturn(tx, row.id);
      if (
        locked.status !== 'refunding' ||
        String(locked.refundPaise) !== data.amountPaise ||
        // TD-12 review: a success of an earlier attempt's refund is not this attempt's.
        !isCurrentAttempt(locked, data.refundId)
      ) {
        await audit(
          tx,
          null,
          'commerce.return.refund_mismatch',
          { type: 'return', id: row.id },
          {
            refundedPaise: data.amountPaise,
            returnPaise: String(locked.refundPaise),
          },
        );
        return;
      }
      const now = clock.now();
      await moveReturn(tx, locked, 'refunded', null, { refundedAt: now });
      // R7: a refund that failed before is made at last: Ops' exception on it ends.
      if (locked.refundFailedAt) await deps.exceptions?.clearOpen(tx, order.id, 'refund_failed');
      if (data.holdStatus === 'refunded') {
        const current = await lock(tx, order.id);
        // FG-12 (M1): the supplier was paid for its accepted part, so nothing is left to release
        // and the order ends released rather than refunded.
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
          const back = await move(tx, current, 'delivered', null);
          await move(tx, back, 'released', null, { releasedAt: now });
        } else await move(tx, current, 'refunded', null, { refundedAt: now });
      }
    },

    /**
     * The sweep: refunds and replacements not yet asked for, and refunded returns to settle. A
     * return it fails on is tried again 15 minutes on, after those not tried yet, so returns that
     * keep failing (a freeze) cannot hold back newer ones.
     */
    async sweep(): Promise<number> {
      const due = new Date(clock.now().getTime() - RETRY_AFTER_MS);
      const untried = or(isNull(commerceReturns.triedAt), lte(commerceReturns.triedAt, due));
      const turn = [
        sql`${commerceReturns.triedAt} asc nulls first`,
        asc(commerceReturns.updatedAt),
      ];
      const now = clock.now();
      const attempts = deps.settings.at(REFUND_ATTEMPTS, now);
      const retryDue = new Date(
        now.getTime() - deps.settings.at(REFUND_RETRY_MINUTES, now) * 60_000,
      );
      // R6, R7: not while the supplier may still inspect, an objection waits for Ops, or a failed
      // refund waits for its next try (or for Ops, after the last).
      const ready = and(
        or(
          isNull(commerceReturns.inspectBy),
          sql`${commerceReturns.inspectedAt} is not null`,
          lte(commerceReturns.inspectBy, now),
        ),
        or(
          eq(commerceReturns.objection, false),
          sql`${commerceReturns.objectionDecidedAt} is not null`,
        ),
        or(
          isNull(commerceReturns.refundFailureCode),
          ne(commerceReturns.refundFailureCode, PAID_OUT),
        ),
        or(
          isNull(commerceReturns.refundFailedAt),
          and(
            lt(commerceReturns.refundAttempt, attempts),
            lte(commerceReturns.refundFailedAt, retryDue),
          ),
        ),
      );
      const stuck = await db
        .select()
        .from(commerceReturns)
        .where(
          and(
            eq(commerceReturns.status, 'received'),
            lte(commerceReturns.updatedAt, due),
            untried,
            ready,
          ),
        )
        .orderBy(...turn)
        .limit(SWEEP_BATCH);
      const refunded = await db
        .select()
        .from(commerceReturns)
        .where(and(eq(commerceReturns.status, 'refunded'), untried))
        .orderBy(...turn)
        .limit(SWEEP_BATCH);
      const tried = (row: Return) =>
        db
          .update(commerceReturns)
          .set({ triedAt: clock.now() })
          .where(eq(commerceReturns.id, row.id));
      let done = 0;
      for (const row of stuck) {
        try {
          await proceed(row);
          done += 1;
        } catch (error) {
          // Payments or the carrier down, or Finance's freeze: tried again in 15 minutes.
          await tried(row);
          await paidOut(row, error);
        }
      }
      done += await sweepTd11(now, attempts, retryDue);
      for (const row of refunded) {
        try {
          await settleRefunded(row);
          done += 1;
        } catch {
          // Payments down: the same keys in 15 minutes.
          await tried(row);
        }
      }
      return done;
    },
  };
  return api;
}

export type Returns = ReturnType<typeof createReturns>;
