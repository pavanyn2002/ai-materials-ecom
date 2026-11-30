// Goods receiving (docs/design/goods-receiving.md; plan TD-10). A seller sends its own
// delivery in parts and may close what it will not send; it proves each part's delivery, and the
// order is delivered (its release scheduled) only once every unit was sent or closed and every
// part delivered. The buying side records what arrived of each part, line by line: counted,
// accepted, damaged, rejected, held for inspection, short, measured; a correction is a new
// version, never an overwrite. Held goods are accepted or rejected by one who approves. What the
// site did not accept opens a shortage with Ops (TD-09's exceptions) and, with held goods, keeps
// the order's money disputed at Payments until it is decided. Every write locks the order, so
// two receipts or a receipt and an inspection never count the same units twice.
import { createHash, randomUUID } from 'node:crypto';
import { AppError, newId, type Clock } from '@platform/kernel';
import type { Db, Tx } from '@platform/outbox';
import { and, asc, eq, exists, inArray, isNotNull, isNull, lte, ne, or, sql } from 'drizzle-orm';
import { ewayBillRequired, ewayThresholdAt } from '../pricing';
import type { SettingsReader } from '../settings';
import type { OrderExceptions } from './order-exceptions';
import type { CommercePorts, OrderPayments } from './ports';
import {
  closureLines,
  decidedByLine,
  heldOf,
  heldRemaining,
  lineTotals,
  normalisedRef,
  partLinesOf,
  partValuePaise,
  receiptLinesOf,
  shortfallOf,
  allAccountedFor,
  type DispatchedPart,
  type InspectionDecision,
  type LineReceived,
  type PartLine,
  type ReceiptLine,
  type ReceiptLineInput,
} from './receiving-rules';
import {
  HOLDS_MONEY,
  PARTS_ENABLED,
  PARTS_MAX,
  RECEIPT_VERSIONS,
  RECEIVING_PROFILE,
  RECEIVING_TOLERANCE,
} from './receiving-settings';
import { materialsOrders, type MaterialsOrder } from './schema';
import { commerceOrderExceptions } from './schema-fulfilment';
import { commerceReturns } from './schema-marketplace';
import {
  commerceGoodsReceipts,
  commerceOrderDispatches,
  commerceOrderReceiving,
  commerceReceiptInspections,
  type GoodsReceipt,
  type OrderDispatch,
  type ReceiptInspection,
} from './schema-receiving';
import { PROOF_PHOTOS } from './settings';
import type { SpecApprovals } from './spec-approvals';
import { orderNotFound, wrongState, type Actor, type OrderStore } from './store';
import type { ReceiverRole, WhereInput } from './handover-rules';
import type { Work } from './work';
import { assertDispatchable } from './balance-gate';
import { commerceInvoiceMatches } from './schema-matching';
import { matchHoldsPayout } from './invoice-match-hold';

const d = commerceOrderDispatches;
const r = commerceGoodsReceipts;
const i = commerceReceiptInspections;
const rv = commerceOrderReceiving;

/** States in which goods may have reached the site. */
const RECEIVABLE = ['dispatched', 'delivered', 'claimed', 'released'] as const;
/** The sweep's batch, and how long a failed clearing waits. */
const SWEEP_BATCH = 50;
const RETRY_AFTER_MS = 15 * 60_000;
/** A receiver's clock may run a little ahead. */
const CLOCK_SKEW_MS = 5 * 60_000;
/** Postgres' unique violation: a concurrent first receipt or correction. */
const UNIQUE = '23505';

const refused = (code: string, status: number, message: string) =>
  new AppError(code, status, message);
const isCode = (error: unknown, ...codes: string[]) =>
  error instanceof AppError && codes.includes(error.code);
const pgCode = (error: unknown): string | undefined => {
  const e = error as { code?: unknown; cause?: { code?: unknown } };
  return typeof e?.code === 'string'
    ? e.code
    : typeof e?.cause?.code === 'string'
      ? e.cause.code
      : undefined;
};
const digest = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
/** An intent to dispute younger than this is another writer's in flight: never cleared (H3). */
const PENDING_MS = 10 * 60_000;
/** A return still holding the order's money with its own dispute (M3). */
const RETURN_HOLDING = ['requested', 'picked_up', 'received', 'refunding', 'replacing'] as const;
const PAID_OUT_NOTE = 'Paid out already: the supplier was paid before this was found.';
/** A weighbridge ticket's number as compared: letters and digits only (L2). */
const ticketKey = (ref: string) => ref.toUpperCase().replace(/[^A-Z0-9]/g, '');
/** A receipt's version nothing replaces (L1, L2). */
const currentOnly = sql`not exists (select 1 from commerce_goods_receipts later where later.supersedes_id = ${commerceGoodsReceipts.id})`;
/** The reference of receiving's dispute on an order's hold, beside a claim's (the order id). */
export const receivingDispute = (orderId: string) => `receiving:${orderId}`;

/** handover.md H1 (TD-19): a part's proof as its handover records it. */
export interface PartProof {
  photoIds: string[];
  receivedBy: string;
  /** own-delivery.md D2 (FG-14): the buyer's delivery code was entered and matched. */
  codeVerified?: boolean | undefined;
  signatureMediaId?: string | null | undefined;
  receiverRole?: ReceiverRole | undefined;
  where?: WhereInput | null | undefined;
}

export interface PartInput {
  lines: PartLine[];
  vehicleNumber?: string | undefined;
  ewayBillNumber?: string | undefined;
}

export interface ReceiptInput {
  /** The part received; omitted for an order that left whole. */
  dispatchId?: string | null | undefined;
  receivedAt: string;
  lines: ReceiptLineInput[];
  photoIds?: readonly string[] | undefined;
}

export interface InspectionInput {
  lineNo: number;
  decision: InspectionDecision;
  quantity: number;
  note: string;
  certificateChecked?: boolean | undefined;
  photoIds?: readonly string[] | undefined;
}

/** Everything known of an order's receiving, read together. */
export interface ReceivingState {
  order: MaterialsOrder;
  parts: OrderDispatch[];
  /** Every version, oldest first. */
  receipts: GoodsReceipt[];
  inspections: ReceiptInspection[];
  totals: LineReceived[];
  disputeOpen: boolean;
  releasedBefore: boolean;
}

/** The versions nothing replaces. */
export const currentReceipts = (receipts: readonly GoodsReceipt[]) => {
  const replaced = new Set(receipts.map((x) => x.supersedesId).filter(Boolean));
  return receipts.filter((x) => !replaced.has(x.id));
};

const asParts = (parts: readonly OrderDispatch[]): DispatchedPart[] =>
  parts.map((p) => ({ kind: p.kind, lines: p.lines }));

export function createReceiving(deps: {
  db: Db;
  clock: Clock;
  settings: SettingsReader;
  ports: CommercePorts;
  store: OrderStore;
  work: Work;
  payments: OrderPayments;
  exceptions: Pick<OrderExceptions, 'open' | 'clearOpen' | 'noteOpen'>;
  specs: SpecApprovals;
  /**
   * Batch 10 review M1: the rest of an order closed, in the closing transaction, with the lines
   * and units that will not be sent (a call-off gives them back to its agreement).
   */
  onRestClosed?:
    ((tx: Tx, order: MaterialsOrder, lines: readonly PartLine[]) => Promise<void>) | undefined;
  /**
   * handover.md H1 (TD-19): a part delivered, in its transaction, with its proof: the part's
   * handover is recorded (a photo or signature proving another refuses the part).
   */
  onPartDelivered?:
    | ((
        tx: Tx,
        order: MaterialsOrder,
        part: OrderDispatch,
        actor: Actor,
        proof: PartProof,
      ) => Promise<void>)
    | undefined;
  /**
   * site-inventory.md S3 (TD-26): a receipt, correction or inspection written, in its transaction
   * (under the order's lock): a business's site stock takes what its site accepted, once.
   */
  onAccepted?: ((tx: Tx, order: MaterialsOrder, actor: Actor) => Promise<void>) | undefined;
}) {
  const { db, clock, settings, ports, store, work, payments, exceptions, specs } = deps;
  const { lock, audit } = store;
  const target = (type: string, id: string) => ({ type, id });

  // ---- Reading ----

  async function partsOf(orderId: string, exec: Db | Tx = db) {
    return exec.select().from(d).where(eq(d.orderId, orderId)).orderBy(asc(d.seq));
  }

  async function stateOf(order: MaterialsOrder, exec: Db | Tx = db): Promise<ReceivingState> {
    // One query at a time: a transaction's client runs one.
    const parts = await partsOf(order.id, exec);
    const receipts = await exec
      .select()
      .from(r)
      .where(eq(r.orderId, order.id))
      .orderBy(asc(r.recordedAt), asc(r.version));
    const inspections = await exec
      .select()
      .from(i)
      .where(eq(i.orderId, order.id))
      .orderBy(asc(i.decidedAt));
    const [money] = await exec.select().from(rv).where(eq(rv.orderId, order.id));
    const shipments = parts.filter((p) => p.kind === 'shipment');
    const whole = shipments.length === 0 && order.dispatchedAt !== null;
    const totals = lineTotals(
      order.lines,
      asParts(parts),
      whole,
      currentReceipts(receipts).map((x) => ({
        lines: x.lines,
        inspections: inspections.filter((k) => k.receiptRootId === x.rootId),
      })),
    );
    return {
      order,
      parts,
      receipts,
      inspections,
      totals,
      disputeOpen: money?.disputeOpen ?? false,
      releasedBefore: money?.releasedBefore ?? false,
    };
  }

  /** What each line still holds across the order's current receipts. */
  const heldOn = (state: Pick<ReceivingState, 'totals'>) =>
    state.totals.reduce((sum, l) => sum + l.held, 0);

  async function shortageOpen(orderId: string, exec: Db | Tx = db) {
    const [row] = await exec
      .select({ id: commerceOrderExceptions.id })
      .from(commerceOrderExceptions)
      .where(
        and(
          eq(commerceOrderExceptions.orderId, orderId),
          eq(commerceOrderExceptions.kind, 'shortage'),
          eq(commerceOrderExceptions.status, 'open'),
        ),
      );
    return row !== undefined;
  }

  /** The business it was bought for decides whether receiving holds its supplier's money. */
  async function holdsMoney(order: MaterialsOrder, exec: Db | Tx = db) {
    const buyer = await specs.buyerOf(order, exec);
    return settings.at(
      HOLDS_MONEY,
      clock.now(),
      buyer.buyerOrgId ? `party:${buyer.buyerOrgId}` : undefined,
    );
  }

  /**
   * M3: a claim or a customer's return holds the order's money with its own dispute while it is
   * live; receiving's gives way to it, so the return's refund (which clears only its own) is not
   * refused by receiving's.
   */
  async function claimOrReturnLive(order: MaterialsOrder, exec: Db | Tx = db) {
    if (order.status === 'claimed') return true;
    const [live] = await exec
      .select({ id: commerceReturns.id })
      .from(commerceReturns)
      .where(
        and(
          eq(commerceReturns.orderId, order.id),
          // TD-11: a shortfall credit holds the money with its own dispute too.
          inArray(commerceReturns.kind, ['return', 'shortfall']),
          inArray(commerceReturns.status, [...RETURN_HOLDING]),
        ),
      );
    return live !== undefined;
  }

  // ---- The money (R10) ----

  /** Everything about one order's dispute happens one at a time (H3). */
  const lockMoney = (tx: Tx, orderId: string) =>
    tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`commerce.receiving:${orderId}`}))`);
  async function rowOf(tx: Tx, orderId: string) {
    await tx
      .insert(rv)
      .values({ orderId, disputeOpen: false, updatedAt: clock.now() })
      .onConflictDoNothing();
    const [row] = await tx.select().from(rv).where(eq(rv.orderId, orderId));
    return row!;
  }

  /**
   * Whether receiving wants the hold disputed now, read under the order's money lock: goods held
   * or a shortage open (where the business holds money for them), or a blocking finding of the
   * invoice match (invoice-matching.md M10, its own setting folded into `holds_payout`); never
   * while a claim or return holds the money itself.
   */
  async function wantedFor(tx: Tx, orderId: string) {
    const order = await store.get(orderId, tx);
    const state = await stateOf(order, tx);
    const receivingWants =
      (heldOn(state) > 0 || (await shortageOpen(order.id, tx))) && (await holdsMoney(order, tx));
    const wanted =
      (receivingWants || (await matchHoldsPayout(tx, order.id))) &&
      !(await claimOrReturnLive(order, tx));
    return { order, wanted };
  }

  /**
   * M2: Payments refused to dispute the hold. Paid out or refunded in full: nothing is left to
   * stop, noted for good (L4: on the shortage too). Otherwise (a refund under way, which may
   * fail back to held) the sweep tries again.
   */
  async function goneOrLater(tx: Tx, order: MaterialsOrder): Promise<boolean> {
    const released = await payments.releasedWith(order.holdId);
    const held = await payments.heldPaise(order.holdId);
    if (released === null && held > 0n) return false;
    await tx
      .update(rv)
      .set({ releasedBefore: true, disputeOpen: false, updatedAt: clock.now() })
      .where(eq(rv.orderId, order.id));
    await exceptions.noteOpen(tx, order.id, 'shortage', PAID_OUT_NOTE);
    return true;
  }

  /** L4: a shortage opened on an order already paid out says so. */
  async function paidOutNote(tx: Tx, orderId: string) {
    const [row] = await tx.select().from(rv).where(eq(rv.orderId, orderId));
    if (row?.releasedBefore) await exceptions.noteOpen(tx, orderId, 'shortage', PAID_OUT_NOTE);
  }

  /**
   * Before a write that leaves goods unaccepted commits (M1, H3): an intent recorded first under
   * the order's money lock, then the hold disputed, then that recorded. While an intent is fresh,
   * nobody clears the dispute; an intent left behind (a crash between the two) counts as a
   * dispute that may be open, so the sweep clears or keeps it. Payments down refuses the write
   * (503) rather than record goods the supplier could still be paid for. Returns the intent's
   * token, which the writer's own `sync` settles.
   */
  async function disputeFirst(order: MaterialsOrder): Promise<string | null> {
    if (!(await holdsMoney(order))) return null;
    const token = randomUUID();
    const fresh = await db.transaction(async (tx) => {
      await lockMoney(tx, order.id);
      const row = await rowOf(tx, order.id);
      if (row.releasedBefore) return false;
      await tx
        .update(rv)
        .set({ pendingToken: token, pendingAt: clock.now(), updatedAt: clock.now() })
        .where(eq(rv.orderId, order.id));
      return true;
    });
    if (!fresh) return null;
    try {
      await payments.dispute(order.holdId, receivingDispute(order.id));
    } catch (error) {
      if (isCode(error, 'HOLD_INVALID_TRANSITION')) {
        await db.transaction(async (tx) => {
          await lockMoney(tx, order.id);
          await goneOrLater(tx, order);
        });
        return token;
      }
      await db.transaction(async (tx) => {
        await lockMoney(tx, order.id);
        await tx
          .update(rv)
          .set({ pendingToken: null, pendingAt: null, updatedAt: clock.now() })
          .where(and(eq(rv.orderId, order.id), eq(rv.pendingToken, token)));
      });
      throw refused(
        'PAYMENTS_UNAVAILABLE',
        503,
        'The supplier’s payment could not be held right now; try again shortly.',
      );
    }
    await db.transaction(async (tx) => {
      await lockMoney(tx, order.id);
      const now = clock.now();
      await tx
        .update(rv)
        .set({ disputeOpen: true, disputedAt: now, clearedAt: null, updatedAt: now })
        .where(eq(rv.orderId, order.id));
    });
    return token;
  }

  /**
   * After a write commits (with its own intent's token), after Ops close a shortage or hold, and
   * from the sweep: the dispute brought in line with the order under its money lock (H3),
   * re-reading everything there: open while goods are held or a shortage is open (and no claim
   * or return holds the money instead), cleared otherwise, but never cleared while another
   * writer's intent is fresh. Payments' calls are idempotent; a failure leaves the row for the
   * sweep.
   */
  async function sync(orderId: string, mine: string | null = null): Promise<boolean> {
    try {
      return await db.transaction(async (tx) => {
        await lockMoney(tx, orderId);
        const row = await rowOf(tx, orderId);
        const now = clock.now();
        const settleMine = async () => {
          if (mine && row.pendingToken === mine) {
            await tx
              .update(rv)
              .set({ pendingToken: null, pendingAt: null, updatedAt: now })
              .where(eq(rv.orderId, orderId));
          }
        };
        if (row.releasedBefore) {
          await settleMine();
          return false;
        }
        const { order, wanted } = await wantedFor(tx, orderId);
        const otherFresh =
          row.pendingToken !== null &&
          row.pendingToken !== mine &&
          row.pendingAt !== null &&
          row.pendingAt.getTime() > now.getTime() - PENDING_MS;
        const mayBeOpen = row.disputeOpen || (row.pendingToken !== null && !otherFresh);
        let changed = false;
        if (wanted && !row.disputeOpen) {
          try {
            await payments.dispute(order.holdId, receivingDispute(order.id));
          } catch (error) {
            if (!isCode(error, 'HOLD_INVALID_TRANSITION')) throw error;
            await goneOrLater(tx, order);
            await settleMine();
            return false;
          }
          await tx
            .update(rv)
            .set({
              disputeOpen: true,
              disputedAt: now,
              clearedAt: null,
              triedAt: null,
              updatedAt: now,
            })
            .where(eq(rv.orderId, orderId));
          changed = true;
        } else if (!wanted && mayBeOpen && !otherFresh) {
          await payments.clearDispute(order.holdId, receivingDispute(order.id));
          await tx
            .update(rv)
            .set({
              disputeOpen: false,
              clearedAt: now,
              triedAt: null,
              pendingToken: null,
              pendingAt: null,
              updatedAt: now,
            })
            .where(eq(rv.orderId, orderId));
          if (row.disputeOpen) {
            await audit(
              tx,
              null,
              'commerce.goods_receipt.money_freed',
              target('materials_order', order.id),
              {},
            );
          }
          changed = true;
        }
        await settleMine();
        return changed;
      });
    } catch (error) {
      if (isCode(error, 'NOT_FOUND')) throw error;
      // Payments refused or was down: the sweep tries again.
      await db.update(rv).set({ triedAt: clock.now() }).where(eq(rv.orderId, orderId));
      return false;
    }
  }

  // ---- The seller's parts (R1, R2) ----

  async function replayPart(orderId: string, key: string, hash: string) {
    const [row] = await db
      .select()
      .from(d)
      .where(and(eq(d.orderId, orderId), eq(d.requestKey, key)));
    if (!row) return undefined;
    if (row.requestHash !== hash) {
      throw refused('IDEMPOTENCY_MISMATCH', 409, 'This key was used for another request.');
    }
    return row;
  }

  async function insertPart(
    tx: Tx,
    order: MaterialsOrder,
    input: PartInput,
    key: string,
    hash: string,
    actor: Actor,
  ): Promise<OrderDispatch> {
    const parts = await partsOf(order.id, tx);
    if (parts.some((p) => p.kind === 'closure')) {
      throw refused(
        'ORDER_CLOSED',
        409,
        'The rest of this order was closed; nothing more is sent.',
      );
    }
    if (parts.length >= settings.at(PARTS_MAX)) {
      throw refused('PARTS_LIMIT', 409, 'This order was sent in as many parts as allowed.');
    }
    const lines = partLinesOf(order.lines, asParts(parts), input.lines);
    const now = clock.now();
    const [row] = await tx
      .insert(d)
      .values({
        id: newId('odp'),
        orderId: order.id,
        sellerOrgId: order.sellerOrgId,
        seq: parts.length + 1,
        kind: 'shipment',
        lines,
        vehicleNumber: input.vehicleNumber?.toUpperCase() ?? null,
        ewayBillNumber: input.ewayBillNumber ?? null,
        requestKey: key,
        requestHash: hash,
        createdBy: actor.id,
        createdAt: now,
        version: 1,
        updatedAt: now,
      })
      .returning();
    await audit(
      tx,
      actor,
      'commerce.seller_order.part_dispatched',
      target('materials_order', order.id),
      {
        dispatchId: row!.id,
        seq: row!.seq,
        lines: lines.map((l) => ({
          lineNo: l.lineNo,
          quantity: l.quantity,
          batch: l.batch ?? null,
        })),
      },
    );
    return row!;
  }

  const ownDelivery = (order: MaterialsOrder) => {
    if (order.deliveryMode !== 'seller') {
      throw refused(
        'PLATFORM_DELIVERY',
        409,
        'Only the seller’s own deliveries are sent in parts; this one goes whole.',
      );
    }
  };

  /**
   * R1, R2: a part of the seller's own delivery leaves. The first moves the order to dispatched
   * (its tax invoice issued whole, its e-way bill as for the whole order) in the same transaction;
   * a later part above the threshold carries its own e-way bill's number. Each part asks the
   * business's specification approvals for its lines and batches. A replay with the same
   * `Idempotency-Key` returns the part. `vehicle` (handover.md V8): the check of the vehicle it
   * leaves in, after the part's own checks and never on a replay; its record is written with the
   * part.
   */
  async function dispatchPart(
    order: MaterialsOrder,
    input: PartInput,
    key: string,
    actor: Actor,
    vehicle?: (() => Promise<((tx: Tx) => Promise<void>) | null | undefined>) | undefined,
  ): Promise<OrderDispatch> {
    ownDelivery(order);
    const hash = digest({
      lines: input.lines,
      vehicleNumber: input.vehicleNumber?.toUpperCase() ?? null,
      ewayBillNumber: input.ewayBillNumber ?? null,
    });
    const replayed = await replayPart(order.id, key, hash);
    if (replayed) return replayed;
    if (!settings.at(PARTS_ENABLED, clock.now(), `party:${order.sellerOrgId}`)) {
      throw refused('PARTS_OFF', 409, 'This order is sent whole.');
    }
    if (order.status !== 'confirmed' && order.status !== 'dispatched') {
      throw wrongState(order, 'dispatched');
    }
    // partial-payments.md D3 (TD-16): no part leaves while a balance due before dispatch is owed.
    await assertDispatchable(db, order);
    // The lines are checked against what is left before the approvals and the carrier's papers.
    partLinesOf(order.lines, asParts(await partsOf(order.id)), input.lines);
    await specs.gate(order, input.lines);
    const recordVehicle = await vehicle?.();
    if (order.status === 'confirmed') {
      try {
        await work.dispatch(
          order,
          { ewayBillNumber: input.ewayBillNumber, vehicleNumber: input.vehicleNumber },
          actor,
          async (tx, row) => {
            await insertPart(tx, row, input, key, hash, actor);
            await recordVehicle?.(tx);
          },
          true,
        );
      } catch (error) {
        if (pgCode(error) === UNIQUE) {
          const again = await replayPart(order.id, key, hash);
          if (again) return again;
        }
        throw error;
      }
      const made = await replayPart(order.id, key, hash);
      if (made) return made;
      // Another request dispatched the order first: this part follows it as a later one.
    }
    const value = partValuePaise(order.lines, input.lines);
    const threshold = ewayThresholdAt(
      settings,
      clock.now(),
      order.sellerStateCode,
      order.siteStateCode,
    );
    if (ewayBillRequired(value, threshold) && !input.ewayBillNumber) {
      throw refused(
        'EWAY_BILL_REQUIRED',
        422,
        'This part is above the e-way bill threshold: give its e-way bill’s number.',
      );
    }
    try {
      return await db.transaction(async (tx) => {
        const current = await lock(tx, order.id);
        if (current.status !== 'dispatched') throw wrongState(current, 'dispatched in parts');
        const parts = await partsOf(order.id, tx);
        if (!parts.some((p) => p.kind === 'shipment')) {
          throw refused('DISPATCHED_WHOLE', 409, 'This order left whole; it has no parts.');
        }
        const part = await insertPart(tx, current, input, key, hash, actor);
        await recordVehicle?.(tx);
        return part;
      });
    } catch (error) {
      if (pgCode(error) === UNIQUE) {
        const again = await replayPart(order.id, key, hash);
        if (again) return again;
      }
      throw error;
    }
  }

  /** The order is delivered once every unit was sent or closed and every part delivered. */
  async function deliverIfDone(
    order: MaterialsOrder,
    last: { proofPhotoIds: string[]; receivedBy: string; orgId: string },
    actor: Actor | null,
  ) {
    const current = await store.get(order.id);
    if (current.status !== 'dispatched') return current;
    const parts = await partsOf(order.id);
    const done =
      allAccountedFor(current.lines, asParts(parts)) &&
      parts.filter((p) => p.kind === 'shipment').every((p) => p.deliveredAt !== null);
    if (!done) return current;
    return work.deliver(
      current,
      {
        proofPhotoIds: last.proofPhotoIds,
        receivedBy: last.receivedBy,
        owners: [{ kind: 'org', id: last.orgId }],
        lastPart: true,
      },
      actor,
    );
  }

  /**
   * R2: the seller's proof that one part reached the site (its own photos, never shown on
   * another part, and who took it). Logistics evidence only: it accepts nothing.
   */
  async function partDelivered(
    order: MaterialsOrder,
    dispatchId: string,
    input: { proofPhotoIds: string[]; receivedBy: string; proof?: Partial<PartProof> | undefined },
    orgId: string,
    actor: Actor,
  ): Promise<OrderDispatch> {
    ownDelivery(order);
    const ids = [...new Set(input.proofPhotoIds)];
    const owned = await ports.proofPhotos({ kind: 'org', id: orgId }, ids);
    const receivedBy = input.receivedBy.trim();
    if (ids.length === 0 || ids.length > settings.at(PROOF_PHOTOS) || owned.size !== ids.length) {
      throw refused('PROOF_PHOTOS_INVALID', 422, 'Add your own uploaded photos of this delivery.');
    }
    if (receivedBy.length < 2 || receivedBy.length > 120) {
      throw refused('RECEIVED_BY_INVALID', 422, 'Say who took the goods, in 2 to 120 characters.');
    }
    const list = sql`array[${sql.join(
      ids.map((id) => sql`${id}`),
      sql`, `,
    )}]::text[]`;
    const [reused] = await db
      .select({ id: d.id })
      .from(d)
      .where(and(ne(d.id, dispatchId), sql`${d.proofPhotoIds} && ${list}`))
      .limit(1);
    // L5: nor another order's whole delivery.
    const [elsewhere] = await db
      .select({ id: materialsOrders.id })
      .from(materialsOrders)
      .where(
        and(ne(materialsOrders.id, order.id), sql`${materialsOrders.proofPhotoIds} && ${list}`),
      )
      .limit(1);
    if (reused || elsewhere) {
      throw refused('PROOF_PHOTOS_INVALID', 422, 'These photos prove another delivery already.');
    }
    const part = await db.transaction(async (tx) => {
      const current = await lock(tx, order.id);
      const [row] = await tx
        .select()
        .from(d)
        .where(and(eq(d.id, dispatchId), eq(d.orderId, current.id)))
        .for('update');
      if (!row || row.kind !== 'shipment') throw refused('NOT_FOUND', 404, 'No such part.');
      if (row.deliveredAt) return row;
      if (current.status !== 'dispatched') throw wrongState(current, 'delivered in parts');
      const now = clock.now();
      const [next] = await tx
        .update(d)
        .set({
          deliveredAt: now,
          deliveredBy: actor.id,
          proofPhotoIds: ids,
          receivedBy,
          version: row.version + 1,
          updatedAt: now,
        })
        .where(eq(d.id, row.id))
        .returning();
      await deps.onPartDelivered?.(tx, current, next!, actor, {
        ...input.proof,
        photoIds: ids,
        receivedBy,
      });
      await audit(
        tx,
        actor,
        'commerce.seller_order.part_delivered',
        target('materials_order', order.id),
        {
          dispatchId: row.id,
          seq: row.seq,
        },
      );
      return next!;
    });
    await deliverIfDone(order, { proofPhotoIds: ids, receivedBy, orgId }, actor);
    return part;
  }

  /**
   * R2, R5: the seller will not send the rest. What is left is closed (once), a shortage opens
   * with Ops for it to be agreed (credit, or another order), and the order's money waits for it.
   * The order is delivered if every part already was.
   */
  async function closeRest(order: MaterialsOrder, reason: string, actor: Actor) {
    ownDelivery(order);
    const why = reason.trim();
    if (why.length < 3 || why.length > 500) {
      throw refused('REASON_INVALID', 422, 'Say why, in 3 to 500 characters.');
    }
    if (order.status !== 'dispatched') throw wrongState(order, 'closed short');
    const before = await partsOf(order.id);
    if (before.some((p) => p.kind === 'closure')) return order;
    if (!before.some((p) => p.kind === 'shipment')) {
      throw refused('DISPATCHED_WHOLE', 409, 'This order left whole; nothing is left to close.');
    }
    if (closureLines(order.lines, asParts(before)).length === 0) {
      throw refused('NOTHING_LEFT', 409, 'Everything was sent; nothing is left to close.');
    }
    const token = await disputeFirst(order);
    try {
      await db.transaction(async (tx) => {
        const current = await lock(tx, order.id);
        if (current.status !== 'dispatched') throw wrongState(current, 'closed short');
        const parts = await partsOf(order.id, tx);
        if (parts.some((p) => p.kind === 'closure')) return;
        const lines = closureLines(current.lines, asParts(parts));
        if (lines.length === 0) throw refused('NOTHING_LEFT', 409, 'Everything was sent.');
        const now = clock.now();
        const [row] = await tx
          .insert(d)
          .values({
            id: newId('odp'),
            orderId: order.id,
            sellerOrgId: order.sellerOrgId,
            seq: parts.length + 1,
            kind: 'closure',
            lines,
            reason: why,
            createdBy: actor.id,
            createdAt: now,
            version: 1,
            updatedAt: now,
          })
          .returning();
        await deps.onRestClosed?.(tx, current, lines);
        const units = lines.reduce((sum, l) => sum + l.quantity, 0);
        await exceptions.open(tx, {
          order: current,
          kind: 'shortage',
          source: 'reported',
          since: now,
          note: `The seller will not send ${units} unit(s): ${why}`,
          actor,
        });
        await audit(
          tx,
          actor,
          'commerce.seller_order.rest_closed',
          target('materials_order', order.id),
          {
            dispatchId: row!.id,
            lines,
          },
        );
        await paidOutNote(tx, order.id);
      });
    } finally {
      await sync(order.id, token);
    }
    const last = (await partsOf(order.id))
      .filter((p) => p.kind === 'shipment' && p.deliveredAt)
      .at(-1);
    if (last) {
      await deliverIfDone(
        order,
        {
          proofPhotoIds: last.proofPhotoIds,
          receivedBy: last.receivedBy ?? 'As each part',
          orgId: order.sellerOrgId,
        },
        actor,
      );
    }
    return store.get(order.id);
  }

  /** R1: an order sent in parts is delivered part by part, never whole. */
  async function assertWhole(order: MaterialsOrder) {
    const parts = await partsOf(order.id);
    if (parts.length > 0) {
      throw refused(
        'DISPATCHED_IN_PARTS',
        409,
        'This order was sent in parts: mark each part delivered instead.',
      );
    }
  }

  // ---- The buying side's receipts (R3 to R6, R9) ----

  async function replayReceipt(orderId: string, key: string, hash: string) {
    const [row] = await db
      .select()
      .from(r)
      .where(and(eq(r.orderId, orderId), eq(r.requestKey, key)));
    if (!row) return undefined;
    if (row.requestHash !== hash) {
      throw refused('IDEMPOTENCY_MISMATCH', 409, 'This key was used for another request.');
    }
    return row;
  }

  /** Tickets this seller's other receipts quote already (R6): a ticket proves one load once. */
  async function reusedTickets(
    order: MaterialsOrder,
    lines: readonly ReceiptLine[],
    rootId: string | null,
    tx: Tx,
  ): Promise<Set<string>> {
    const tickets = [
      ...new Set(lines.map((l) => l.measurement?.ticketRef).filter((x): x is string => !!x)),
    ];
    const reused = new Set<string>();
    for (const ticket of tickets) {
      // L2: current versions only, the number compared without case, spaces or hyphens.
      const [row] = await tx
        .select({ id: r.id })
        .from(r)
        .where(
          and(
            eq(r.sellerOrgId, order.sellerOrgId),
            rootId ? ne(r.rootId, rootId) : undefined,
            currentOnly,
            sql`exists (select 1 from jsonb_array_elements(${r.lines}) as line where regexp_replace(upper(coalesce(line->'measurement'->>'ticketRef', '')), '[^A-Z0-9]', '', 'g') = ${ticketKey(ticket)})`,
          ),
        )
        .limit(1);
      if (row) reused.add(ticket);
    }
    return reused;
  }

  /** The receipt's lines checked against the order as it stands under its lock. */
  async function validLines(
    tx: Tx,
    order: MaterialsOrder,
    input: ReceiptInput,
    rootId: string | null,
    dispatch: OrderDispatch | null,
  ): Promise<ReceiptLine[]> {
    const state = await stateOf(order, tx);
    const shipped = new Map<number, number>(
      dispatch
        ? dispatch.lines.map((l) => [l.lineNo, l.quantity])
        : order.lines.map((l) => [l.lineNo, l.quantity]),
    );
    const others = currentReceipts(state.receipts).filter((x) => x.rootId !== rootId);
    const acceptedOn = (lineNo: number) =>
      others.reduce((sum, x) => {
        const line = x.lines.find((l) => l.lineNo === lineNo);
        const released = state.inspections
          .filter(
            (k) => k.receiptRootId === x.rootId && k.lineNo === lineNo && k.decision === 'accept',
          )
          .reduce((s, k) => s + k.quantity, 0);
        return sum + (line?.accepted ?? 0) + released;
      }, 0);
    const decided = decidedByLine(state.inspections.filter((k) => k.receiptRootId === rootId));
    // H2: goods this receipt's own earlier versions held and an inspector released stay accepted
    // through a correction, so they count against what the corrected version may accept.
    const releasedHere = (lineNo: number) =>
      state.inspections
        .filter(
          (k) =>
            rootId !== null &&
            k.receiptRootId === rootId &&
            k.lineNo === lineNo &&
            k.decision === 'accept',
        )
        .reduce((sum, k) => sum + k.quantity, 0);
    const verdicts = await specs.verdicts(order, tx);
    const now = clock.now();
    const lines = receiptLinesOf(input.lines, {
      lines: order.lines,
      shipped,
      profileOf: (c) => settings.at(RECEIVING_PROFILE, now, `category:${c}`),
      toleranceBpsOf: (c) => settings.at(RECEIVING_TOLERANCE, now, `category:${c}`),
      acceptedElsewhere: (lineNo) => acceptedOn(lineNo) + releasedHere(lineNo),
      decidedFromHeld: (lineNo) => decided.get(lineNo) ?? 0,
      specMismatch: (line) => {
        const verdict = verdicts.get(line.lineNo);
        if (!verdict || verdict.state === 'none') return false;
        if (verdict.state !== 'approved') return true;
        return verdict.batch !== null && verdict.batch !== normalisedRef(line.batch);
      },
      window: { notBefore: dispatch?.createdAt ?? order.dispatchedAt, notAfter: now },
    });
    const reused = await reusedTickets(order, lines, rootId, tx);
    for (const line of lines) {
      if (
        line.accepted > 0 &&
        line.measurement?.ticketRef &&
        reused.has(line.measurement.ticketRef)
      ) {
        throw refused(
          'TICKET_REUSED',
          422,
          `Line ${line.lineNo}: ticket ${line.measurement.ticketRef} proves another receipt already; hold these goods for inspection.`,
        );
      }
    }
    return lines;
  }

  /** After a receipt or correction is written: Ops' shortage and the inspection hold. */
  async function raise(tx: Tx, order: MaterialsOrder, lines: readonly ReceiptLine[], actor: Actor) {
    const now = clock.now();
    const short = lines.reduce((s, l) => s + l.short, 0);
    const damaged = lines.reduce((s, l) => s + l.damaged, 0);
    const rejected = lines.reduce((s, l) => s + l.rejected, 0);
    if (short + damaged + rejected > 0) {
      await exceptions.open(tx, {
        order,
        kind: 'shortage',
        source: 'reported',
        since: now,
        note: `The site recorded ${short} short, ${damaged} damaged and ${rejected} rejected.`,
        actor,
      });
      await paidOutNote(tx, order.id);
    }
    const state = await stateOf(order, tx);
    if (heldOn(state) > 0) {
      await exceptions.open(tx, {
        order,
        kind: 'quality_hold',
        source: 'reported',
        since: now,
        note: `The site holds ${heldOn(state)} unit(s) for inspection.`,
        actor,
      });
    } else {
      await exceptions.clearOpen(tx, order.id, 'quality_hold');
    }
  }

  async function checkReceivedAt(
    order: MaterialsOrder,
    at: string,
    dispatch: OrderDispatch | null,
  ) {
    const when = new Date(at);
    const from = dispatch?.createdAt ?? order.dispatchedAt;
    if (
      Number.isNaN(when.getTime()) ||
      when.getTime() > clock.now().getTime() + CLOCK_SKEW_MS ||
      (from && when < from)
    ) {
      throw refused(
        'RECEIVED_AT_INVALID',
        422,
        'The goods arrive after they left and no later than now.',
      );
    }
    return when;
  }

  async function checkPhotos(actor: Actor, ids: readonly string[] | undefined) {
    const photos = [...new Set(ids ?? [])];
    if (photos.length === 0) return photos;
    const owned = await ports.sitePhotos(actor.id, photos);
    if (owned.size !== photos.length || photos.length > settings.at(PROOF_PHOTOS)) {
      throw refused('RECEIPT_PHOTOS_INVALID', 422, 'Add your own uploaded photos of what arrived.');
    }
    return photos;
  }

  /** Whether a receipt's lines leave goods unaccepted: the money waits for them (R10). */
  const leavesUnaccepted = (lines: readonly ReceiptLine[]) =>
    heldOf(lines) > 0 || shortfallOf(lines) > 0;

  /**
   * R3 to R6: the buying side records what arrived of a part (or of an order that left whole),
   * by line. One first receipt per part: a second is refused (`RECEIPT_EXISTS`: correct it), a
   * replay with the same `Idempotency-Key` returns it. The order's money is disputed first when
   * anything was not accepted.
   */
  async function record(
    order: MaterialsOrder,
    buyerOrgId: string | null,
    input: ReceiptInput,
    key: string,
    actor: Actor,
  ): Promise<GoodsReceipt> {
    if (!(RECEIVABLE as readonly string[]).includes(order.status) || !order.dispatchedAt) {
      throw wrongState(order, 'received');
    }
    const hash = digest({ ...input, photoIds: [...new Set(input.photoIds ?? [])] });
    const replayed = await replayReceipt(order.id, key, hash);
    if (replayed) return replayed;
    const parts = await partsOf(order.id);
    const shipments = parts.filter((p) => p.kind === 'shipment');
    let dispatch: OrderDispatch | null = null;
    if (shipments.length > 0) {
      if (!input.dispatchId) {
        throw refused(
          'DISPATCH_REQUIRED',
          422,
          'This order came in parts: name the part received.',
        );
      }
      dispatch = shipments.find((p) => p.id === input.dispatchId) ?? null;
      if (!dispatch) throw refused('NOT_FOUND', 404, 'No such part of this order.');
    } else if (input.dispatchId) {
      throw refused('NOT_FOUND', 404, 'This order left whole; it has no parts.');
    }
    // One first receipt per delivery: a second is a correction, whatever its figures.
    const [first] = await db
      .select({ id: r.id })
      .from(r)
      .where(
        and(
          eq(r.orderId, order.id),
          eq(r.version, 1),
          dispatch ? eq(r.dispatchId, dispatch.id) : isNull(r.dispatchId),
        ),
      )
      .limit(1);
    if (first) {
      throw refused(
        'RECEIPT_EXISTS',
        409,
        'This delivery was received already: correct that receipt instead.',
      );
    }
    const receivedAt = await checkReceivedAt(order, input.receivedAt, dispatch);
    const photos = await checkPhotos(actor, input.photoIds);
    // Checked once before the money is held, and again under the lock.
    const preview = await db.transaction((tx) => validLines(tx, order, input, null, dispatch));
    const token = leavesUnaccepted(preview) ? await disputeFirst(order) : null;
    try {
      return await db.transaction(async (tx) => {
        const current = await lock(tx, order.id);
        const lines = await validLines(tx, current, input, null, dispatch);
        const id = newId('grn');
        const now = clock.now();
        const [row] = await tx
          .insert(r)
          .values({
            id,
            orderId: order.id,
            dispatchId: dispatch?.id ?? null,
            rootId: id,
            version: 1,
            buyerOrgId,
            sellerOrgId: order.sellerOrgId,
            recordedBy: actor.id,
            receivedAt,
            recordedAt: now,
            lines,
            photoIds: photos,
            requestKey: key,
            requestHash: hash,
          })
          .returning();
        await raise(tx, current, lines, actor);
        await deps.onAccepted?.(tx, current, actor);
        await audit(tx, actor, 'commerce.goods_receipt.recorded', target('goods_receipt', id), {
          orderId: order.id,
          dispatchId: dispatch?.id ?? null,
          lines: lines.map(
            ({ lineNo, shipped, counted, accepted, damaged, rejected, held, short }) => ({
              lineNo,
              shipped,
              counted,
              accepted,
              damaged,
              rejected,
              held,
              short,
            }),
          ),
        });
        return row!;
      });
    } catch (error) {
      if (pgCode(error) === UNIQUE) {
        const again = await replayReceipt(order.id, key, hash);
        if (again) return again;
        throw refused(
          'RECEIPT_EXISTS',
          409,
          'This delivery was received already: correct that receipt instead.',
        );
      }
      throw error;
    } finally {
      // A dispute taken for a write that did not commit, or no longer needed, is put right.
      await sync(order.id, token);
    }
  }

  /**
   * R4: a correction is a new version of the current one, with its reason; the old stays as it
   * was. Goods already decided from what it held cannot be taken back (`HELD_DECIDED`).
   */
  async function correct(
    order: MaterialsOrder,
    receiptId: string,
    input: ReceiptInput & { reason: string },
    key: string,
    actor: Actor,
  ): Promise<GoodsReceipt> {
    const reason = input.reason.trim();
    if (reason.length < 3 || reason.length > 500) {
      throw refused('REASON_INVALID', 422, 'Say why it is corrected, in 3 to 500 characters.');
    }
    const hash = digest({ ...input, receiptId, photoIds: [...new Set(input.photoIds ?? [])] });
    const replayed = await replayReceipt(order.id, key, hash);
    if (replayed) return replayed;
    const [prior] = await db
      .select()
      .from(r)
      .where(and(eq(r.id, receiptId), eq(r.orderId, order.id)));
    if (!prior) throw refused('NOT_FOUND', 404, 'No such receipt.');
    const dispatch = prior.dispatchId
      ? ((await partsOf(order.id)).find((p) => p.id === prior.dispatchId) ?? null)
      : null;
    const receivedAt = await checkReceivedAt(order, input.receivedAt, dispatch);
    const photos = await checkPhotos(actor, input.photoIds);
    const preview = await db.transaction((tx) =>
      validLines(tx, order, input, prior.rootId, dispatch),
    );
    const token = leavesUnaccepted(preview) ? await disputeFirst(order) : null;
    try {
      return await db.transaction(async (tx) => {
        const current = await lock(tx, order.id);
        const chain = await tx.select().from(r).where(eq(r.rootId, prior.rootId));
        const latest = currentReceipts(chain)[0];
        if (latest?.id !== prior.id) {
          throw refused(
            'RECEIPT_SUPERSEDED',
            409,
            'This receipt was corrected since; read it again.',
          );
        }
        if (chain.length >= settings.at(RECEIPT_VERSIONS)) {
          throw refused('RECEIPT_VERSIONS', 409, 'This receipt was corrected as often as allowed.');
        }
        const lines = await validLines(tx, current, input, prior.rootId, dispatch);
        const id = newId('grn');
        const [row] = await tx
          .insert(r)
          .values({
            id,
            orderId: order.id,
            dispatchId: prior.dispatchId,
            rootId: prior.rootId,
            version: prior.version + 1,
            supersedesId: prior.id,
            buyerOrgId: prior.buyerOrgId,
            sellerOrgId: order.sellerOrgId,
            recordedBy: actor.id,
            receivedAt,
            recordedAt: clock.now(),
            lines,
            photoIds: photos,
            correctionReason: reason,
            requestKey: key,
            requestHash: hash,
          })
          .returning();
        await raise(tx, current, lines, actor);
        await deps.onAccepted?.(tx, current, actor);
        await audit(tx, actor, 'commerce.goods_receipt.corrected', target('goods_receipt', id), {
          orderId: order.id,
          supersedes: prior.id,
          version: prior.version + 1,
          reason,
        });
        return row!;
      });
    } catch (error) {
      if (pgCode(error) === UNIQUE) {
        const again = await replayReceipt(order.id, key, hash);
        if (again) return again;
        throw refused(
          'RECEIPT_SUPERSEDED',
          409,
          'This receipt was corrected since; read it again.',
        );
      }
      throw error;
    } finally {
      await sync(order.id, token);
    }
  }

  /**
   * R7: an inspector accepts or rejects a quantity a receipt holds, once per call; the order's
   * hold for inspection closes when nothing is held, and the money follows (R10). A rejection is a
   * shortage for Ops to agree with the seller.
   */
  async function replayInspection(orderId: string, key: string, hash: string) {
    const [row] = await db
      .select()
      .from(i)
      .where(and(eq(i.orderId, orderId), eq(i.requestKey, key)));
    if (!row) return undefined;
    if (row.requestHash !== hash) {
      throw refused('IDEMPOTENCY_MISMATCH', 409, 'This key was used for another request.');
    }
    return row;
  }

  async function inspect(
    order: MaterialsOrder,
    receiptId: string,
    input: InspectionInput,
    key: string,
    actor: Actor,
  ): Promise<ReceiptInspection> {
    // M5: a decision sent twice is made once.
    const hash = digest({ ...input, receiptId, photoIds: [...new Set(input.photoIds ?? [])] });
    const replayed = await replayInspection(order.id, key, hash);
    if (replayed) return replayed;
    const note = input.note.trim();
    if (note.length < 3 || note.length > 500) {
      throw refused('NOTE_INVALID', 422, 'Say what was checked, in 3 to 500 characters.');
    }
    if (!Number.isInteger(input.quantity) || input.quantity < 1) {
      throw refused('QUANTITY_INVALID', 422, 'Decide a whole quantity of at least 1.');
    }
    const photos = await checkPhotos(actor, input.photoIds);
    const [any] = await db
      .select({ rootId: r.rootId })
      .from(r)
      .where(and(eq(r.id, receiptId), eq(r.orderId, order.id)));
    if (!any) throw refused('NOT_FOUND', 404, 'No such receipt.');
    const token = input.decision === 'reject' ? await disputeFirst(order) : null;
    try {
      return await db.transaction(async (tx) => {
        const current = await lock(tx, order.id);
        const state = await stateOf(current, tx);
        const receipt = currentReceipts(state.receipts).find((x) => x.rootId === any.rootId)!;
        const decisions = state.inspections.filter((x) => x.receiptRootId === any.rootId);
        const left = heldRemaining(receipt.lines, decisions).get(input.lineNo) ?? 0;
        if (input.quantity > left) {
          throw refused('NOT_HELD', 409, `Line ${input.lineNo} holds ${left} for inspection.`);
        }
        if (input.decision === 'accept') {
          const line = state.totals.find((l) => l.lineNo === input.lineNo)!;
          if (line.accepted + input.quantity > line.ordered) {
            throw refused('OVER_ORDERED', 422, 'More would be accepted than was ordered.');
          }
        }
        const [row] = await tx
          .insert(i)
          .values({
            id: newId('gri'),
            receiptRootId: any.rootId,
            orderId: order.id,
            lineNo: input.lineNo,
            decision: input.decision,
            quantity: input.quantity,
            note,
            certificateChecked: input.certificateChecked ?? false,
            photoIds: photos,
            decidedBy: actor.id,
            decidedAt: clock.now(),
            requestKey: key,
            requestHash: hash,
          })
          .returning();
        if (input.decision === 'reject') {
          await exceptions.open(tx, {
            order: current,
            kind: 'shortage',
            source: 'reported',
            since: clock.now(),
            note: `The inspector rejected ${input.quantity} of line ${input.lineNo}.`,
            actor,
          });
          await paidOutNote(tx, order.id);
        }
        if (heldOn(await stateOf(current, tx)) === 0) {
          await exceptions.clearOpen(tx, order.id, 'quality_hold');
        }
        await deps.onAccepted?.(tx, current, actor);
        await audit(
          tx,
          actor,
          `commerce.goods_receipt.inspected`,
          target('goods_receipt', any.rootId),
          {
            orderId: order.id,
            lineNo: input.lineNo,
            decision: input.decision,
            quantity: input.quantity,
            certificateChecked: input.certificateChecked ?? false,
          },
        );
        return row!;
      });
    } catch (error) {
      if (pgCode(error) === UNIQUE) {
        const again = await replayInspection(order.id, key, hash);
        if (again) return again;
      }
      throw error;
    } finally {
      await sync(order.id, token);
    }
  }

  return {
    stateOf,
    partsOf,
    dispatchPart,
    partDelivered,
    closeRest,
    assertWhole,
    record,
    correct,
    inspect,
    sync,

    /**
     * R8, the read API for budgets (TD-14) and matching (TD-15): per seller order, each line's
     * ordered, dispatched, not shipped, counted, accepted (with inspection releases), damaged,
     * rejected, held, short and open quantities, from current receipt versions only. Orders with
     * nothing yet still list their lines (accepted 0). Unknown ids are left out.
     */
    async lineTotals(
      orderIds: readonly string[],
      exec: Db | Tx = db,
    ): Promise<Map<string, LineReceived[]>> {
      const out = new Map<string, LineReceived[]>();
      if (orderIds.length === 0) return out;
      // Batch 10 review M3: on the caller's connection, so budgets read it under their site's
      // lock without a second connection from the pool.
      const orders = await exec
        .select()
        .from(materialsOrders)
        .where(inArray(materialsOrders.id, [...new Set(orderIds)]));
      for (const order of orders) out.set(order.id, (await stateOf(order, exec)).totals);
      return out;
    },

    /** R6: a business's receipts naming a batch, newest first: to trace a suspect batch. */
    async byBatch(buyerOrgId: string, batch: string): Promise<GoodsReceipt[]> {
      const ref = normalisedRef(batch) ?? '';
      const rows = await db
        .select()
        .from(r)
        .where(
          and(
            eq(r.buyerOrgId, buyerOrgId),
            // L1: what a correction replaced is not shown as received.
            currentOnly,
            sql`${r.lines} @> ${JSON.stringify([{ batch: ref }])}::jsonb`,
          ),
        )
        .orderBy(sql`${r.recordedAt} desc`)
        .limit(200);
      return rows;
    },

    /**
     * R10, H1: the sweep: each order whose dispute may be open, whose intent was left behind, or
     * whose shortage or hold is open, brought in line (a shortage Ops closed frees the money; a
     * dispute Payments refused is taken again). Every row looked at is stamped, and those never
     * or least recently looked at come first, so none is starved by rows that need nothing.
     */
    async sweep(): Promise<number> {
      const now = clock.now();
      const due = new Date(now.getTime() - RETRY_AFTER_MS);
      const rows = await db
        .select({ orderId: rv.orderId })
        .from(rv)
        .where(
          and(
            eq(rv.releasedBefore, false),
            or(isNull(rv.checkedAt), lte(rv.checkedAt, due)),
            or(
              eq(rv.disputeOpen, true),
              isNotNull(rv.pendingToken),
              // invoice-matching.md M10: a blocking finding holds the payout too.
              exists(
                db
                  .select({ one: sql`1` })
                  .from(commerceInvoiceMatches)
                  .where(
                    and(
                      eq(commerceInvoiceMatches.orderId, rv.orderId),
                      eq(commerceInvoiceMatches.holdsPayout, true),
                    ),
                  ),
              ),
              exists(
                db
                  .select({ one: sql`1` })
                  .from(commerceOrderExceptions)
                  .where(
                    and(
                      eq(commerceOrderExceptions.orderId, rv.orderId),
                      inArray(commerceOrderExceptions.kind, ['shortage', 'quality_hold']),
                      eq(commerceOrderExceptions.status, 'open'),
                    ),
                  ),
              ),
            ),
          ),
        )
        .orderBy(sql`${rv.checkedAt} asc nulls first`, asc(rv.updatedAt))
        .limit(SWEEP_BATCH);
      if (rows.length === 0) return 0;
      await db
        .update(rv)
        .set({ checkedAt: now })
        .where(
          inArray(
            rv.orderId,
            rows.map((x) => x.orderId),
          ),
        );
      let changed = 0;
      for (const { orderId } of rows) {
        try {
          if (await sync(orderId)) changed += 1;
        } catch (error) {
          if (!(error instanceof AppError) || error.code !== orderNotFound().code) throw error;
        }
      }
      return changed;
    },
  };
}

export type Receiving = ReturnType<typeof createReceiving>;
