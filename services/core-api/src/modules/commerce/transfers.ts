// Branch stock transfers (docs/design/branch-transfers.md; plan TD-21): a supplier sends units
// of one product from one of its pickup addresses to another, records what arrived (with damage
// or a shortfall and why), cancels while they are on the way, or reverses a received one once.
// Every step runs in the caller's transaction (the route's, which keeps an Idempotency-Key's
// answer with it), locks both offers in id order and then the transfer (B8), checks again under
// the locks, and moves on hand only through Stock's own movements, so each offer's movements still
// sum to its counts (O3) and nothing goes below what checkouts hold (O2).
import { AppError, newId, type Clock } from '@platform/kernel';
import type { Db, Tx } from '@platform/outbox';
import { and, desc, eq, or, sql } from 'drizzle-orm';
import type { SettingsReader } from '../settings';
import { commerceLocations, commercePriceItems, type Offer } from './schema';
import { commerceStockTransfers, type StockTransfer } from './schema-transfers';
import type { Stock } from './stock';
import { orderStore, type Actor } from './store';
import {
  isRefusal,
  lockOrder,
  reasonProblem,
  receiptOf,
  reversalProblem,
  reversalUnits,
  sendInputProblem,
  sendProblem,
  TRANSFER,
  TRANSFERS_SHOWN,
  type ReceiptInput,
  type Refusal,
  type TransferStatus,
} from './transfer-rules';
import {
  TRANSFER_OVERDUE_DAYS,
  TRANSFER_RECEIVER_DIFFERS,
  TRANSFER_REVERSE_DAYS,
  TRANSFER_REVERSE_RESTORES,
  TRANSFERS_ENABLED,
  TRANSFERS_INTER_STATE,
} from './transfer-settings';

export interface SendTransfer {
  fromOfferId: string;
  toLocationId: string;
  quantity: number;
  reference?: string | null | undefined;
  note?: string | null | undefined;
}

/** A supplier's settings for its transfers, as Seller Hub shows them. */
export interface TransferTerms {
  enabled: boolean;
  interState: boolean;
  overdueDays: number;
  reverseDays: number;
  receiverMustDiffer: boolean;
  reverseRestoresDiscrepancy: boolean;
}

/** B10: the seller's figures over every transfer it has, not only those listed. */
export interface TransferTotals {
  onTheWay: number;
  units: number;
  overdue: number;
  discrepancies: number;
}

const DAY_MS = 24 * 60 * 60 * 1000;

const t = commerceStockTransfers;
const notFound = () => new AppError('NOT_FOUND', 404, 'No such transfer.');
const thrown = (refusal: Refusal) => new AppError(refusal.code, refusal.status, refusal.message);
const done = (transfer: StockTransfer) =>
  new AppError(
    'TRANSFER_DONE',
    409,
    `This transfer is already ${transfer.status.replace('_', ' ')}.`,
  );
const target = (id: string) => ({ type: 'stock_transfer', id });
const trimmed = (text: string | null | undefined) => text?.trim() || null;

export function createTransfers(deps: {
  db: Db;
  clock: Clock;
  settings: SettingsReader;
  stock: Stock;
}) {
  const { db, clock, settings, stock } = deps;
  const { audit } = orderStore(db, clock);

  /** The supplier's settings now (B9, B2, B7, B10, B5). */
  function terms(sellerOrgId: string, at = clock.now()): TransferTerms {
    const party = `party:${sellerOrgId}`;
    return {
      enabled: settings.at(TRANSFERS_ENABLED, at, party),
      interState: settings.at(TRANSFERS_INTER_STATE, at, party),
      overdueDays: settings.at(TRANSFER_OVERDUE_DAYS, at, party),
      reverseDays: settings.at(TRANSFER_REVERSE_DAYS, at, party),
      receiverMustDiffer: settings.at(TRANSFER_RECEIVER_DIFFERS, at, party),
      reverseRestoresDiscrepancy: settings.at(TRANSFER_REVERSE_RESTORES, at, party),
    };
  }

  /** The seller's own offer; another seller's is absent. */
  async function ownOffer(exec: Db | Tx, sellerOrgId: string, offerId: string) {
    const [row] = await exec
      .select()
      .from(commercePriceItems)
      .where(
        and(eq(commercePriceItems.id, offerId), eq(commercePriceItems.sellerOrgId, sellerOrgId)),
      );
    if (!row) throw new AppError('NOT_FOUND', 404, 'No such offer.');
    return row;
  }

  async function ownLocation(exec: Db | Tx, sellerOrgId: string, locationId: string) {
    const [row] = await exec
      .select()
      .from(commerceLocations)
      .where(
        and(eq(commerceLocations.id, locationId), eq(commerceLocations.sellerOrgId, sellerOrgId)),
      );
    if (!row) throw new AppError('NOT_FOUND', 404, 'No such pickup address.');
    return row;
  }

  /** The seller's offer of this variant at that address, if it has one. */
  async function offerAt(tx: Tx, sellerOrgId: string, variantId: string, locationId: string) {
    const [row] = await tx
      .select()
      .from(commercePriceItems)
      .where(
        and(
          eq(commercePriceItems.sellerOrgId, sellerOrgId),
          eq(commercePriceItems.variantId, variantId),
          eq(commercePriceItems.locationId, locationId),
        ),
      );
    return row;
  }

  /** B8: both offers' rows, the lower id first, so two steps never wait on each other. */
  async function lockOffers(tx: Tx, a: string, b: string): Promise<Map<string, Offer>> {
    const locked = new Map<string, Offer>();
    for (const id of lockOrder(a, b)) locked.set(id, await stock.lockOffer(tx, id));
    return locked;
  }

  /** A step on a transfer: its offers locked in id order, then the transfer itself. */
  async function lockTransfer(tx: Tx, sellerOrgId: string, transferId: string) {
    const [found] = await tx
      .select()
      .from(t)
      .where(and(eq(t.id, transferId), eq(t.sellerOrgId, sellerOrgId)));
    if (!found) throw notFound();
    const offers = await lockOffers(tx, found.fromOfferId, found.toOfferId);
    const [transfer] = await tx.select().from(t).where(eq(t.id, found.id)).for('update');
    return {
      transfer: transfer!,
      source: offers.get(found.fromOfferId)!,
      destination: offers.get(found.toOfferId)!,
    };
  }

  async function moveTo(
    tx: Tx,
    transfer: StockTransfer,
    status: TransferStatus,
    set: Partial<typeof t.$inferInsert>,
  ): Promise<StockTransfer> {
    TRANSFER.assert(transfer.status, status);
    const [row] = await tx
      .update(t)
      .set({ ...set, status, version: transfer.version + 1, updatedAt: clock.now() })
      .where(eq(t.id, transfer.id))
      .returning();
    return row!;
  }

  /** Units on or off a locked offer's hand for this transfer, with the low-stock step (O7). */
  async function shift(
    tx: Tx,
    offer: Offer,
    kind: 'transfer_out' | 'transfer_in' | 'transfer_cancelled' | 'transfer_reversed',
    onHandDelta: number,
    transferId: string,
    actor: Actor,
  ): Promise<Offer> {
    if (onHandDelta === 0) return offer;
    const after = await stock.move(
      tx,
      offer,
      { kind, source: 'transfer', onHandDelta, reservedDelta: 0, ref: transferId },
      actor,
    );
    return stock.lowStock(tx, after, actor);
  }

  return {
    terms,

    /**
     * The in-transit view and the history (B10): the seller's transfers, those on the way first,
     * then the newest; optionally to or from one address, or in one state.
     */
    async list(
      sellerOrgId: string,
      filter: { status?: TransferStatus | undefined; locationId?: string | undefined } = {},
    ): Promise<StockTransfer[]> {
      return db
        .select()
        .from(t)
        .where(
          and(
            eq(t.sellerOrgId, sellerOrgId),
            filter.status ? eq(t.status, filter.status) : undefined,
            filter.locationId
              ? or(eq(t.fromLocationId, filter.locationId), eq(t.toLocationId, filter.locationId))
              : undefined,
          ),
        )
        .orderBy(
          sql`case when ${t.status} = 'in_transit' then 0 else 1 end`,
          desc(t.dispatchedAt),
          desc(t.id),
        )
        .limit(TRANSFERS_SHOWN);
    },

    /**
     * B10: on the way (transfers and units), overdue past the supplier's days (as `isOverdue`:
     * dispatched more than that long ago), and received with damage or a shortfall, over every
     * transfer of the seller in one count.
     */
    async totals(sellerOrgId: string, overdueDays: number): Promise<TransferTotals> {
      const cutoff = new Date(clock.now().getTime() - overdueDays * DAY_MS).toISOString();
      const [row] = await db
        .select({
          onTheWay: sql<number>`(count(*) filter (where ${t.status} = 'in_transit'))::int`,
          units: sql<number>`(coalesce(sum(${t.quantity}) filter (where ${t.status} = 'in_transit'), 0))::int`,
          overdue: sql<number>`(count(*) filter (where ${t.status} = 'in_transit' and ${t.dispatchedAt} < ${cutoff}::timestamptz))::int`,
          discrepancies: sql<number>`(count(*) filter (where ${t.status} = 'received' and ${t.damagedQuantity} + ${t.shortQuantity} > 0))::int`,
        })
        .from(t)
        .where(eq(t.sellerOrgId, sellerOrgId));
      return {
        onTheWay: Number(row?.onTheWay ?? 0),
        units: Number(row?.units ?? 0),
        overdue: Number(row?.overdue ?? 0),
        discrepancies: Number(row?.discrepancies ?? 0),
      };
    },

    /**
     * B1 to B4: units leave the source's on hand and travel to another address of the same
     * seller, under both offers' locks; a checkout's hold on them is never taken (O2).
     */
    async sendIn(
      tx: Tx,
      sellerOrgId: string,
      input: SendTransfer,
      actor: Actor,
    ): Promise<StockTransfer> {
      const now = clock.now();
      const settingsNow = terms(sellerOrgId, now);
      if (!settingsNow.enabled) {
        throw new AppError(
          'TRANSFERS_OFF',
          409,
          'Branch transfers are not switched on for your business; ask us to switch them on.',
        );
      }
      const wrong = sendInputProblem(input);
      if (wrong) throw thrown(wrong);
      const seen = await ownOffer(tx, sellerOrgId, input.fromOfferId);
      const to = await ownLocation(tx, sellerOrgId, input.toLocationId);
      if (!seen.locationId) {
        // A city-wide price-list row (offers.md §2) is at no address: nothing to send from.
        throw new AppError('TRANSFER_INVALID', 422, 'Send from an offer at one of your addresses.');
      }
      const from = await ownLocation(tx, sellerOrgId, seen.locationId);
      const counterpart = await offerAt(tx, sellerOrgId, seen.variantId, to.id);
      // Locked in id order; read again under the locks before anything moves.
      const locked = counterpart
        ? await lockOffers(tx, seen.id, counterpart.id)
        : new Map([[seen.id, await stock.lockOffer(tx, seen.id)]]);
      const source = locked.get(seen.id)!;
      const destination = counterpart ? locked.get(counterpart.id) : undefined;
      const refused = sendProblem({
        source,
        destination,
        from,
        to,
        quantity: input.quantity,
        interStateAllowed: settingsNow.interState,
      });
      if (refused) throw thrown(refused);
      const [row] = await tx
        .insert(t)
        .values({
          id: newId('sxf'),
          sellerOrgId,
          variantId: source.variantId,
          fromLocationId: from.id,
          toLocationId: to.id,
          fromOfferId: source.id,
          toOfferId: destination!.id,
          quantity: input.quantity,
          status: 'in_transit',
          reference: trimmed(input.reference),
          note: trimmed(input.note),
          dispatchedBy: actor.id,
          dispatchedAt: now,
          version: 1,
          createdAt: now,
          updatedAt: now,
        })
        .returning();
      await shift(tx, source, 'transfer_out', -input.quantity, row!.id, actor);
      await audit(tx, actor, 'commerce.stock_transfer.sent', target(row!.id), {
        fromOfferId: source.id,
        toOfferId: destination!.id,
        quantity: input.quantity,
      });
      return row!;
    },

    /**
     * B5: what arrived at the destination. Received units go on its hand; damaged and short ones
     * stay on the transfer with the reason. Allowed with the switch off (B9), so nothing strands.
     */
    async receiveIn(
      tx: Tx,
      sellerOrgId: string,
      transferId: string,
      input: ReceiptInput,
      actor: Actor,
    ): Promise<StockTransfer> {
      const { transfer, destination } = await lockTransfer(tx, sellerOrgId, transferId);
      if (transfer.status !== 'in_transit') throw done(transfer);
      const now = clock.now();
      if (terms(sellerOrgId, now).receiverMustDiffer && transfer.dispatchedBy === actor.id) {
        throw new AppError(
          'TRANSFER_SAME_PERSON',
          403,
          'Someone other than the sender records what arrived.',
        );
      }
      const receipt = receiptOf(transfer.quantity, input);
      if (isRefusal(receipt)) throw thrown(receipt);
      if (receipt.received > 0 && !destination.stockTracked) {
        throw new AppError(
          'STOCK_UNTRACKED',
          409,
          'Track stock at the destination again before receiving into it.',
        );
      }
      const row = await moveTo(tx, transfer, 'received', {
        receivedQuantity: receipt.received,
        damagedQuantity: receipt.damaged,
        shortQuantity: receipt.short,
        receiptReason: receipt.reason,
        receivedBy: actor.id,
        receivedAt: now,
      });
      await shift(tx, destination, 'transfer_in', receipt.received, transfer.id, actor);
      await audit(tx, actor, 'commerce.stock_transfer.received', target(transfer.id), {
        received: receipt.received,
        damaged: receipt.damaged,
        short: receipt.short,
      });
      return row;
    },

    /** B6: while on the way, the units go back on the source's hand. */
    async cancelIn(
      tx: Tx,
      sellerOrgId: string,
      transferId: string,
      reason: string,
      actor: Actor,
    ): Promise<StockTransfer> {
      const { transfer, source } = await lockTransfer(tx, sellerOrgId, transferId);
      if (transfer.status !== 'in_transit') throw done(transfer);
      const wrong = reasonProblem(reason);
      if (wrong) throw thrown(wrong);
      if (!source.stockTracked) {
        throw new AppError(
          'STOCK_UNTRACKED',
          409,
          'Track stock at the source again before taking the units back.',
        );
      }
      const row = await moveTo(tx, transfer, 'cancelled', {
        cancelReason: reason.trim(),
        cancelledBy: actor.id,
        cancelledAt: clock.now(),
      });
      await shift(tx, source, 'transfer_cancelled', transfer.quantity, transfer.id, actor);
      await audit(tx, actor, 'commerce.stock_transfer.cancelled', target(transfer.id), {
        quantity: transfer.quantity,
      });
      return row;
    },

    /**
     * B7: a received transfer undone once, within the supplier's days: the units received leave
     * the destination (never below what checkouts hold there) and go back to the source; damaged
     * and missing units go back too only under the supplier's `reverse_restores_discrepancy`.
     */
    async reverseIn(
      tx: Tx,
      sellerOrgId: string,
      transferId: string,
      reason: string,
      actor: Actor,
    ): Promise<StockTransfer> {
      const { transfer, source, destination } = await lockTransfer(tx, sellerOrgId, transferId);
      if (transfer.status !== 'received') throw done(transfer);
      const wrong = reasonProblem(reason);
      if (wrong) throw thrown(wrong);
      const now = clock.now();
      const supplier = terms(sellerOrgId, now);
      const refused = reversalProblem(transfer, destination, source, supplier.reverseDays, now);
      if (refused) throw thrown(refused);
      const row = await moveTo(tx, transfer, 'reversed', {
        reverseReason: reason.trim(),
        reversedBy: actor.id,
        reversedAt: now,
      });
      const units = reversalUnits(transfer, supplier.reverseRestoresDiscrepancy);
      await shift(tx, destination, 'transfer_reversed', -units.fromDestination, transfer.id, actor);
      await shift(tx, source, 'transfer_reversed', units.toSource, transfer.id, actor);
      await audit(tx, actor, 'commerce.stock_transfer.reversed', target(transfer.id), units);
      return row;
    },
  };
}

export type Transfers = ReturnType<typeof createTransfers>;
